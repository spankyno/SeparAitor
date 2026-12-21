/**
 * DSP propio para los modelos MDX-Net: FFT de radix mixto, STFT/iSTFT
 * estéreo empaquetada y troceado con solape y unión sin costuras.
 *
 * Contrato del modelo (el mismo que usa Ultimate Vocal Remover):
 * audio estéreo a 44,1 kHz, STFT centrada con ventana Hann periódica,
 * hop 1024, se conservan los primeros `dimF` bins y se apilan las partes
 * real e imaginaria de cada canal en 4 planos [L_re, L_im, R_re, R_im]
 * con forma [1, 4, dimF, dimT]. La salida tiene la misma forma y es el
 * espectrograma de la pista principal; la otra pista es la resta.
 */

import { CHUNK_SAMPLES, OVERLAP_SAMPLES, STEP_SAMPLES, type ModelConfig } from './models';

/* ------------------------------------------------------------------ */
/* FFT de radix mixto (2, 3 y 5)                                       */
/* ------------------------------------------------------------------ */

function factorize(n: number): number[] {
  const factors: number[] = [];
  let rest = n;
  for (const p of [2, 3, 5]) {
    while (rest % p === 0) {
      factors.push(p);
      rest /= p;
    }
  }
  if (rest !== 1) throw new Error(`Tamaño FFT no soportado: ${n}`);
  return factors;
}

interface Stage {
  radix: number;
  /** Tamaño de cada subtransformada que se combina en esta etapa. */
  m: number;
  /** Twiddles exp(sign * 2πi * k / (m*radix)), k = 0..m*radix-1. */
  twRe: Float64Array;
  twIm: Float64Array;
  /** Matriz DFT del radix: dftRe[t*radix+s] = cos(sign*2π*t*s/radix). */
  dftRe: Float64Array;
  dftIm: Float64Array;
}

export class FftPlan {
  readonly n: number;
  private readonly inverse: boolean;
  private readonly perm: Uint32Array;
  private readonly stages: Stage[] = [];
  private readonly visited: Uint8Array;
  private readonly tmpRe = new Float64Array(5);
  private readonly tmpIm = new Float64Array(5);

  constructor(n: number, inverse = false) {
    this.n = n;
    this.inverse = inverse;
    this.visited = new Uint8Array(n);
    const sign = inverse ? 1 : -1;
    const factors = factorize(n);

    // Permutación de inversión de dígitos en radix mixto.
    this.perm = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let x = i;
      let rev = 0;
      let place = n;
      for (const p of factors) {
        place /= p;
        rev += (x % p) * place;
        x = Math.floor(x / p);
      }
      this.perm[i] = rev;
    }

    let m = 1;
    for (const radix of factors) {
      const size = m * radix;
      const twRe = new Float64Array(size);
      const twIm = new Float64Array(size);
      for (let k = 0; k < size; k++) {
        const angle = (sign * 2 * Math.PI * k) / size;
        twRe[k] = Math.cos(angle);
        twIm[k] = Math.sin(angle);
      }
      const dftRe = new Float64Array(radix * radix);
      const dftIm = new Float64Array(radix * radix);
      for (let t = 0; t < radix; t++) {
        for (let s = 0; s < radix; s++) {
          const angle = (sign * 2 * Math.PI * t * s) / radix;
          dftRe[t * radix + s] = Math.cos(angle);
          dftIm[t * radix + s] = Math.sin(angle);
        }
      }
      this.stages.push({ radix, m, twRe, twIm, dftRe, dftIm });
      m = size;
    }
  }

  /** Transformada en el sitio sobre arrays separados real/imaginario. */
  transform(re: Float64Array, im: Float64Array): void {
    const { n, perm } = this;
    // Permutar (copia temporal solo si hace falta: se usa un búfer del llamante
    // mediante permuteInPlace con ciclos).
    permuteInPlace(re, perm, this.visited);
    permuteInPlace(im, perm, this.visited);

    const tmpRe = this.tmpRe;
    const tmpIm = this.tmpIm;

    for (const stage of this.stages) {
      const { radix: p, m, twRe, twIm, dftRe, dftIm } = stage;
      const size = m * p;
      if (p === 2) {
        // Mariposa radix-2 especializada: es la etapa dominante.
        for (let base = 0; base < n; base += size) {
          for (let j = 0; j < m; j++) {
            const i0 = base + j;
            const i1 = i0 + m;
            const wr = twRe[j];
            const wi = twIm[j];
            const xr = re[i1] * wr - im[i1] * wi;
            const xi = re[i1] * wi + im[i1] * wr;
            re[i1] = re[i0] - xr;
            im[i1] = im[i0] - xi;
            re[i0] += xr;
            im[i0] += xi;
          }
        }
        continue;
      }
      for (let base = 0; base < n; base += size) {
        for (let j = 0; j < m; j++) {
          // Recoger las p entradas, aplicar twiddle y mariposa DFT-p.
          for (let t = 0; t < p; t++) {
            const idx = base + j + t * m;
            const tw = (j * t) % size;
            const wr = twRe[tw];
            const wi = twIm[tw];
            const xr = re[idx];
            const xi = im[idx];
            tmpRe[t] = xr * wr - xi * wi;
            tmpIm[t] = xr * wi + xi * wr;
          }
          for (let t = 0; t < p; t++) {
            let sr = 0;
            let si = 0;
            const row = t * p;
            for (let s = 0; s < p; s++) {
              const dr = dftRe[row + s];
              const di = dftIm[row + s];
              sr += tmpRe[s] * dr - tmpIm[s] * di;
              si += tmpRe[s] * di + tmpIm[s] * dr;
            }
            const idx = base + j + t * m;
            re[idx] = sr;
            im[idx] = si;
          }
        }
      }
    }

    if (this.inverse) {
      const scale = 1 / n;
      for (let i = 0; i < n; i++) {
        re[i] *= scale;
        im[i] *= scale;
      }
    }
  }
}

function permuteInPlace(a: Float64Array, perm: Uint32Array, visited: Uint8Array): void {
  const n = a.length;
  visited.fill(0);
  for (let i = 0; i < n; i++) {
    if (visited[i] || perm[i] === i) {
      visited[i] = 1;
      continue;
    }
    // Reordenar como a_nuevo[j] = a_viejo[perm[j]] siguiendo los ciclos.
    let j = i;
    const carry = a[j];
    for (;;) {
      visited[j] = 1;
      const next = perm[j];
      if (next === i) {
        a[j] = carry;
        break;
      }
      a[j] = a[next];
      j = next;
    }
  }
}

/* ------------------------------------------------------------------ */
/* STFT / iSTFT estéreo de un trozo                                    */
/* ------------------------------------------------------------------ */

export class ChunkSpectrogram {
  readonly cfg: ModelConfig;
  private readonly fft: FftPlan;
  private readonly ifft: FftPlan;
  private readonly window: Float64Array;
  private readonly frameRe: Float64Array;
  private readonly frameIm: Float64Array;
  /** Envolvente de ventana al cuadrado para normalizar la iSTFT. */
  private readonly envelope: Float64Array;

  constructor(cfg: ModelConfig) {
    this.cfg = cfg;
    this.fft = new FftPlan(cfg.nFft, false);
    this.ifft = new FftPlan(cfg.nFft, true);
    this.window = new Float64Array(cfg.nFft);
    for (let i = 0; i < cfg.nFft; i++) {
      // Hann periódica, como torch.hann_window(periodic=True).
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / cfg.nFft);
    }
    this.frameRe = new Float64Array(cfg.nFft);
    this.frameIm = new Float64Array(cfg.nFft);
    this.envelope = new Float64Array(CHUNK_SAMPLES);
    const half = cfg.nFft / 2;
    for (let frame = 0; frame < cfg.dimT; frame++) {
      const center = frame * cfg.hop;
      for (let i = 0; i < cfg.nFft; i++) {
        const pos = center - half + i;
        if (pos >= 0 && pos < CHUNK_SAMPLES) {
          const w = this.window[i];
          this.envelope[pos] += w * w;
        }
      }
    }
  }

  /**
   * STFT de un trozo estéreo -> tensor [4, dimF, dimT] listo para el modelo.
   * Los tres primeros bins se dejan a cero, como hace UVR.
   */
  forward(left: Float32Array, right: Float32Array, out: Float32Array): void {
    const { nFft, hop, dimF, dimT } = this.cfg;
    const half = nFft / 2;
    const plane = dimF * dimT;
    const { frameRe: re, frameIm: im, window } = this;

    for (let frame = 0; frame < dimT; frame++) {
      const start = frame * hop - half;
      for (let i = 0; i < nFft; i++) {
        const pos = start + i;
        const idx =
          pos >= 0 && pos < CHUNK_SAMPLES ? pos : reflectIndex(pos, CHUNK_SAMPLES);
        const w = window[i];
        re[i] = left[idx] * w;
        im[i] = right[idx] * w;
      }
      this.fft.transform(re, im);
      // Desempaquetar: z = L + iR  =>  L[k] = (Z[k] + conj(Z[n-k]))/2,
      // R[k] = (Z[k] - conj(Z[n-k]))/(2i).
      for (let bin = 3; bin < dimF; bin++) {
        const mirror = nFft - bin;
        const zr = re[bin];
        const zi = im[bin];
        const mr = re[mirror];
        const mi = -im[mirror];
        const o = bin * dimT + frame;
        out[o] = 0.5 * (zr + mr);
        out[plane + o] = 0.5 * (zi + mi);
        out[2 * plane + o] = 0.5 * (zi - mi);
        out[3 * plane + o] = 0.5 * (mr - zr);
      }
      for (let bin = 0; bin < 3; bin++) {
        const o = bin * dimT + frame;
        out[o] = 0;
        out[plane + o] = 0;
        out[2 * plane + o] = 0;
        out[3 * plane + o] = 0;
      }
    }
  }

  /**
   * iSTFT de la salida del modelo [4, dimF, dimT] -> trozo estéreo.
   * Los bins por encima de dimF se rellenan con ceros.
   */
  inverse(spec: Float32Array, outLeft: Float32Array, outRight: Float32Array): void {
    const { nFft, hop, dimF, dimT } = this.cfg;
    const half = nFft / 2;
    const plane = dimF * dimT;
    const { frameRe: re, frameIm: im, window, envelope } = this;
    outLeft.fill(0);
    outRight.fill(0);

    for (let frame = 0; frame < dimT; frame++) {
      re.fill(0);
      im.fill(0);
      // Empaquetar Z[k] = L[k] + iR[k] con espectro hermítico completo.
      for (let bin = 0; bin < dimF; bin++) {
        const o = bin * dimT + frame;
        const lr = spec[o];
        const li = spec[plane + o];
        const rr = spec[2 * plane + o];
        const ri = spec[3 * plane + o];
        re[bin] = lr - ri;
        im[bin] = li + rr;
        if (bin > 0) {
          const mirror = nFft - bin;
          // L[n-k] = conj(L[k]), R[n-k] = conj(R[k])
          re[mirror] = lr + ri;
          im[mirror] = rr - li;
        }
      }
      this.ifft.transform(re, im);
      const start = frame * hop - half;
      for (let i = 0; i < nFft; i++) {
        const pos = start + i;
        if (pos < 0 || pos >= CHUNK_SAMPLES) continue;
        const w = window[i];
        outLeft[pos] += re[i] * w;
        outRight[pos] += im[i] * w;
      }
    }

    for (let i = 0; i < CHUNK_SAMPLES; i++) {
      const env = envelope[i];
      if (env > 1e-10) {
        outLeft[i] /= env;
        outRight[i] /= env;
      } else {
        outLeft[i] = 0;
        outRight[i] = 0;
      }
    }
  }
}

/** Reflexión sin repetir el extremo, como el pad 'reflect' de PyTorch. */
export function reflectIndex(pos: number, length: number): number {
  if (length <= 1) return 0;
  const period = 2 * (length - 1);
  let x = pos % period;
  if (x < 0) x += period;
  return x < length ? x : period - x;
}

/* ------------------------------------------------------------------ */
/* Troceado con solape                                                 */
/* ------------------------------------------------------------------ */

export interface ChunkPlan {
  /** Posiciones de inicio de cada trozo sobre la señal con contexto. */
  starts: number[];
  /** Muestras de contexto reflejado añadidas a cada lado. */
  context: number;
  /** Longitud de la señal con contexto. */
  paddedLength: number;
}

export function planChunks(length: number): ChunkPlan {
  const context = OVERLAP_SAMPLES;
  const paddedLength = length + 2 * context;
  const starts: number[] = [];
  for (let start = 0; start < paddedLength; start += STEP_SAMPLES) {
    starts.push(start);
    if (start + CHUNK_SAMPLES >= paddedLength) break;
  }
  return { starts, context, paddedLength };
}

/** Peso trapezoidal de un trozo: rampa coseno en los solapes, 1 en el centro. */
export function chunkWeight(indexInChunk: number): number {
  if (indexInChunk < OVERLAP_SAMPLES) {
    const x = indexInChunk / OVERLAP_SAMPLES;
    return 0.5 - 0.5 * Math.cos(Math.PI * x);
  }
  if (indexInChunk >= CHUNK_SAMPLES - OVERLAP_SAMPLES) {
    const x = (CHUNK_SAMPLES - 1 - indexInChunk) / OVERLAP_SAMPLES;
    return 0.5 - 0.5 * Math.cos(Math.PI * x);
  }
  return 1;
}

/**
 * Extrae un trozo de la señal original aplicando el contexto reflejado.
 * `start` es la posición sobre la señal con contexto (ver planChunks).
 */
export function extractChunk(
  signal: Float32Array,
  start: number,
  context: number,
  out: Float32Array,
): void {
  const n = signal.length;
  for (let i = 0; i < CHUNK_SAMPLES; i++) {
    const pos = start + i - context;
    out[i] =
      pos >= 0 && pos < n ? signal[pos] : signal[reflectIndex(pos, n)];
  }
}

/** Acumulador overlap-add con normalización por la suma de pesos. */
export class OverlapAdd {
  // Float32, no Float64: solo se suman dos trozos solapados con pesos, la
  // precisión sobra y en una canción de 15 minutos ahorra ~476 MB.
  private readonly accL: Float32Array;
  private readonly accR: Float32Array;
  private readonly weights: Float32Array;
  private readonly plan: ChunkPlan;
  private readonly length: number;

  constructor(length: number, plan: ChunkPlan) {
    this.length = length;
    this.plan = plan;
    this.accL = new Float32Array(plan.paddedLength);
    this.accR = new Float32Array(plan.paddedLength);
    this.weights = new Float32Array(plan.paddedLength);
  }

  add(start: number, left: Float32Array, right: Float32Array): void {
    const limit = Math.min(CHUNK_SAMPLES, this.plan.paddedLength - start);
    for (let i = 0; i < limit; i++) {
      const w = chunkWeight(i);
      if (w === 0) continue;
      const pos = start + i;
      this.accL[pos] += left[i] * w;
      this.accR[pos] += right[i] * w;
      this.weights[pos] += w;
    }
  }

  finish(): { left: Float32Array; right: Float32Array } {
    const left = new Float32Array(this.length);
    const right = new Float32Array(this.length);
    const { context } = this.plan;
    for (let i = 0; i < this.length; i++) {
      const pos = i + context;
      const w = this.weights[pos];
      if (w > 1e-10) {
        left[i] = this.accL[pos] / w;
        right[i] = this.accR[pos] / w;
      }
    }
    return { left, right };
  }
}
