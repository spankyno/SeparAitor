/**
 * Utilidades de audio: decodificación a 44,1 kHz estéreo, codificación
 * WAV/MP3, picos para la forma de onda y estimaciones de tiempo.
 */

import { MAX_DURATION_SECONDS, SAMPLE_RATE } from './models';

export interface StereoAudio {
  left: Float32Array;
  right: Float32Array;
  duration: number;
}

export class AudioError extends Error {}

/**
 * Decodifica cualquier formato que entienda el navegador (MP3, WAV, FLAC,
 * OGG, M4A…) y lo deja en estéreo a 44,1 kHz, que es lo que espera el modelo.
 */
export async function decodeAudioFile(file: File): Promise<StereoAudio> {
  const bytes = await file.arrayBuffer();
  let decoded: AudioBuffer;
  try {
    const probe = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    decoded = await probe.decodeAudioData(bytes);
  } catch {
    throw new AudioError(
      'No se ha podido leer el audio. Prueba con un MP3, WAV, FLAC, OGG o M4A.',
    );
  }
  if (decoded.duration > MAX_DURATION_SECONDS) {
    throw new AudioError(
      `La canción dura ${formatDuration(decoded.duration)} y el máximo es ${formatDuration(MAX_DURATION_SECONDS)}. Recórtala antes de separarla.`,
    );
  }
  if (decoded.duration < 1) {
    throw new AudioError('El audio es demasiado corto (menos de un segundo).');
  }

  // Re-muestrear / convertir a estéreo renderizando en un contexto offline.
  const frames = Math.ceil(decoded.duration * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(2, frames, SAMPLE_RATE);
  const source = ctx.createBufferSource();
  source.buffer = decoded;
  source.connect(ctx.destination);
  source.start();
  const rendered = await ctx.startRendering();
  return {
    left: rendered.getChannelData(0).slice(),
    right: rendered.getChannelData(1).slice(),
    duration: rendered.duration,
  };
}

/** WAV PCM de 16 bits estéreo. */
export function encodeWav(left: Float32Array, right: Float32Array): Blob {
  const frames = left.length;
  const buffer = new ArrayBuffer(44 + frames * 4);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + frames * 4, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // estéreo
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, frames * 4, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    view.setInt16(offset, floatToInt16(left[i]), true);
    view.setInt16(offset + 2, floatToInt16(right[i]), true);
    offset += 4;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function floatToInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return Math.round(clamped * 32767);
}

/**
 * MP3 a 320 kbps con lamejs (LGPL-3.0, ver /licencia/). Se importa de
 * forma perezosa y se ejecuta en un worker para no congelar la interfaz.
 */
export async function encodeMp3(
  left: Float32Array,
  right: Float32Array,
  onProgress?: (fraction: number) => void,
): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(2, SAMPLE_RATE, 320);
  const block = 1152;
  const parts: Uint8Array[] = [];
  const leftBlock = new Int16Array(block);
  const rightBlock = new Int16Array(block);
  for (let start = 0; start < left.length; start += block) {
    const count = Math.min(block, left.length - start);
    for (let i = 0; i < count; i++) {
      leftBlock[i] = floatToInt16(left[start + i]);
      rightBlock[i] = floatToInt16(right[start + i]);
    }
    const encoded = encoder.encodeBuffer(
      leftBlock.subarray(0, count),
      rightBlock.subarray(0, count),
    );
    if (encoded.length > 0) parts.push(encoded.slice());
    if (onProgress && start % (block * 200) === 0) {
      onProgress(start / left.length);
      // Ceder el hilo de vez en cuando si se llama desde la interfaz.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const tail = encoder.flush();
  if (tail.length > 0) parts.push(tail.slice());
  return new Blob(parts as BlobPart[], { type: 'audio/mpeg' });
}

export interface TrimRange {
  start: number;
  end: number;
}

/** Recorte válido: dentro de la canción y de al menos 3 segundos. */
export function clampTrim(duration: number, start: number, end: number): TrimRange {
  const minLength = Math.min(3, duration);
  let s = Math.min(Math.max(0, start), Math.max(0, duration - minLength));
  let e = Math.min(Math.max(end, s + minLength), duration);
  if (e - s < minLength) s = Math.max(0, e - minLength);
  return { start: s, end: e };
}

/** Devuelve solo el fragmento elegido, con fundidos cortos en los bordes. */
export function sliceAudio(audio: StereoAudio, trim: TrimRange): StereoAudio {
  const { start, end } = clampTrim(audio.duration, trim.start, trim.end);
  // Canción completa: sin copia (318 MB en 15 minutos) ni fundidos.
  if (start <= 0 && end >= audio.duration) return audio;
  const from = Math.floor(start * SAMPLE_RATE);
  const to = Math.min(audio.left.length, Math.ceil(end * SAMPLE_RATE));
  const left = audio.left.slice(from, to);
  const right = audio.right.slice(from, to);
  // Fundido de 10 ms para que el corte no haga clic al reproducir/descargar.
  const fade = Math.min(Math.floor(SAMPLE_RATE * 0.01), Math.floor(left.length / 2));
  for (let i = 0; i < fade; i++) {
    const gain = i / fade;
    left[i] *= gain;
    right[i] *= gain;
    left[left.length - 1 - i] *= gain;
    right[right.length - 1 - i] *= gain;
  }
  return { left, right, duration: left.length / SAMPLE_RATE };
}

/** Picos normalizados (0..1) para dibujar la forma de onda. */
export function computePeaks(
  left: Float32Array,
  right: Float32Array,
  buckets = 360,
): Float32Array {
  const peaks = new Float32Array(buckets);
  const per = Math.max(1, Math.floor(left.length / buckets));
  let max = 0;
  for (let b = 0; b < buckets; b++) {
    let peak = 0;
    const start = b * per;
    const end = Math.min(left.length, start + per);
    for (let i = start; i < end; i += 7) {
      const v = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (v > peak) peak = v;
    }
    peaks[b] = peak;
    if (peak > max) max = peak;
  }
  if (max > 0) {
    for (let b = 0; b < buckets; b++) peaks[b] /= max;
  }
  return peaks;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

export type DeviceKind = 'webgpu' | 'cpu' | 'mobile';

/** True solo si WebGPU tiene un adaptador de hardware de verdad. */
export async function hasHardwareWebGpu(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    const adapter = (await gpu.requestAdapter()) as {
      info?: { vendor?: string; architecture?: string; description?: string };
    } | null;
    if (!adapter) return false;
    const description =
      `${adapter.info?.vendor ?? ''} ${adapter.info?.architecture ?? ''} ${adapter.info?.description ?? ''}`.toLowerCase();
    return !/swiftshader|llvmpipe|software|basic render/.test(description);
  } catch {
    return false;
  }
}

export function detectDevice(): DeviceKind {
  const ua = navigator.userAgent;
  const isMobile =
    /Android|iPhone|iPad|iPod/i.test(ua) ||
    (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 820);
  if (isMobile) return 'mobile';
  if ('gpu' in navigator) return 'webgpu';
  return 'cpu';
}

/**
 * Estimación orientativa del tiempo de separación según el dispositivo.
 * Son órdenes de magnitud medidos para este tipo de modelo, no promesas.
 */
export function estimateSeconds(duration: number, device: DeviceKind): [number, number] {
  const perMinute: Record<DeviceKind, [number, number]> = {
    webgpu: [12, 25],
    cpu: [50, 110],
    mobile: [120, 300],
  };
  const [low, high] = perMinute[device];
  const minutes = duration / 60;
  return [Math.max(5, low * minutes), Math.max(10, high * minutes)];
}

export function describeEstimate(duration: number, device: DeviceKind): string {
  const [low, high] = estimateSeconds(duration, device);
  const fmt = (s: number) =>
    s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1).replace('.', ',')} min`;
  const deviceText =
    device === 'webgpu'
      ? 'con la tarjeta gráfica (WebGPU)'
      : device === 'cpu'
        ? 'con el procesador (este navegador no ofrece WebGPU)'
        : 'en este móvil o tableta';
  return `Tiempo estimado ${deviceText}: entre ${fmt(low)} y ${fmt(high)}.`;
}
