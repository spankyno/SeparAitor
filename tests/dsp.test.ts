import { describe, expect, it } from 'vitest';
import {
  ChunkSpectrogram,
  FftPlan,
  OverlapAdd,
  extractChunk,
  planChunks,
  reflectIndex,
} from '../src/lib/dsp';
import { CHUNK_SAMPLES, MODELS } from '../src/lib/models';

function naiveDft(re: number[], im: number[], inverse = false) {
  const n = re.length;
  const sign = inverse ? 1 : -1;
  const outRe = new Array(n).fill(0);
  const outIm = new Array(n).fill(0);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      const angle = (sign * 2 * Math.PI * k * t) / n;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      outRe[k] += re[t] * c - im[t] * s;
      outIm[k] += re[t] * s + im[t] * c;
    }
    if (inverse) {
      outRe[k] /= n;
      outIm[k] /= n;
    }
  }
  return { outRe, outIm };
}

function randomArray(n: number, seed = 42): Float64Array {
  const a = new Float64Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    a[i] = x / 1073741824 - 1;
  }
  return a;
}

describe('FftPlan', () => {
  it.each([2, 3, 5, 6, 12, 30, 60, 96, 120, 256, 768])(
    'coincide con la DFT ingenua para n=%i',
    (n) => {
      const re = randomArray(n);
      const im = randomArray(n, 7);
      const expected = naiveDft([...re], [...im]);
      new FftPlan(n).transform(re, im);
      for (let k = 0; k < n; k++) {
        expect(re[k]).toBeCloseTo(expected.outRe[k], 8);
        expect(im[k]).toBeCloseTo(expected.outIm[k], 8);
      }
    },
  );

  it.each([6144, 7680])('ida y vuelta exacta para n=%i', (n) => {
    const re = randomArray(n);
    const im = randomArray(n, 99);
    const origRe = Float64Array.from(re);
    const origIm = Float64Array.from(im);
    new FftPlan(n).transform(re, im);
    new FftPlan(n, true).transform(re, im);
    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      maxErr = Math.max(maxErr, Math.abs(re[i] - origRe[i]), Math.abs(im[i] - origIm[i]));
    }
    expect(maxErr).toBeLessThan(1e-9);
  });

  it('rechaza tamaños con factores primos no soportados', () => {
    expect(() => new FftPlan(7)).toThrow();
  });
});

describe('reflectIndex', () => {
  it('refleja sin repetir el extremo', () => {
    expect(reflectIndex(-1, 5)).toBe(1);
    expect(reflectIndex(-4, 5)).toBe(4);
    expect(reflectIndex(5, 5)).toBe(3);
    expect(reflectIndex(8, 5)).toBe(0);
    expect(reflectIndex(2, 5)).toBe(2);
  });
});

describe('ChunkSpectrogram', () => {
  it.each(['karaoke', 'acapella'] as const)(
    'STFT -> iSTFT reconstruye el trozo (%s), salvo los bins truncados',
    (mode) => {
      const cfg = MODELS[mode];
      const spec = new ChunkSpectrogram(cfg);
      // Señal suave por debajo del corte de dimF para que la reconstrucción
      // deba ser casi exacta: suma de senos graves en cada canal.
      const left = new Float32Array(CHUNK_SAMPLES);
      const right = new Float32Array(CHUNK_SAMPLES);
      for (let i = 0; i < CHUNK_SAMPLES; i++) {
        const t = i / 44100;
        left[i] =
          0.4 * Math.sin(2 * Math.PI * 220 * t) +
          0.25 * Math.sin(2 * Math.PI * 554 * t + 0.7) +
          0.15 * Math.sin(2 * Math.PI * 1244 * t + 1.9);
        right[i] =
          0.35 * Math.sin(2 * Math.PI * 330 * t + 0.3) +
          0.2 * Math.sin(2 * Math.PI * 880 * t + 2.1);
      }
      const tensor = new Float32Array(4 * cfg.dimF * cfg.dimT);
      spec.forward(left, right, tensor);
      // Los tres primeros bins van a cero.
      for (let bin = 0; bin < 3; bin++) {
        for (let frame = 0; frame < cfg.dimT; frame += 37) {
          expect(tensor[bin * cfg.dimT + frame]).toBe(0);
        }
      }
      const outL = new Float32Array(CHUNK_SAMPLES);
      const outR = new Float32Array(CHUNK_SAMPLES);
      spec.inverse(tensor, outL, outR);
      let maxErr = 0;
      // Se excluyen los bordes del trozo, donde la envolvente es pequeña y
      // el solape entre trozos pone peso casi cero.
      for (let i = 8192; i < CHUNK_SAMPLES - 8192; i++) {
        maxErr = Math.max(maxErr, Math.abs(outL[i] - left[i]), Math.abs(outR[i] - right[i]));
      }
      expect(maxErr).toBeLessThan(2e-3);
    },
  );
});

describe('troceado con solape', () => {
  it('con modelo identidad reconstruye la señal completa sin costuras', () => {
    const length = 44100 * 17 + 12345; // duración no múltiplo del paso
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / 44100;
      left[i] = 0.5 * Math.sin(2 * Math.PI * 440 * t) * Math.sin(2 * Math.PI * 0.7 * t);
      right[i] = 0.5 * Math.cos(2 * Math.PI * 262 * t) * Math.cos(2 * Math.PI * 0.5 * t);
    }
    const plan = planChunks(length);
    const acc = new OverlapAdd(length, plan);
    const chunkL = new Float32Array(CHUNK_SAMPLES);
    const chunkR = new Float32Array(CHUNK_SAMPLES);
    for (const start of plan.starts) {
      extractChunk(left, start, plan.context, chunkL);
      extractChunk(right, start, plan.context, chunkR);
      acc.add(start, chunkL, chunkR);
    }
    const out = acc.finish();
    let maxErr = 0;
    for (let i = 0; i < length; i++) {
      maxErr = Math.max(maxErr, Math.abs(out.left[i] - left[i]), Math.abs(out.right[i] - right[i]));
    }
    expect(maxErr).toBeLessThan(1e-6);
  });

  it('planifica trozos que cubren señales cortas y largas', () => {
    expect(planChunks(44100).starts.length).toBeGreaterThanOrEqual(1);
    const plan = planChunks(44100 * 240);
    const last = plan.starts[plan.starts.length - 1];
    expect(last + CHUNK_SAMPLES).toBeGreaterThanOrEqual(plan.paddedLength);
    // 4 minutos: unos 54 trozos con solape del 25 %.
    expect(plan.starts.length).toBeGreaterThan(45);
    expect(plan.starts.length).toBeLessThan(65);
  });
});
