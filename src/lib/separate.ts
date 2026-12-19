/**
 * Cliente de separación: descarga y caché del modelo y comunicación con
 * el worker. Solo se descarga el modelo del modo que se usa, y queda en
 * la Cache API del navegador para las siguientes veces.
 */

import type { StereoAudio } from './audio';
import { MODELS, type ModeId } from './models';

export interface SeparationResult {
  vocals: StereoAudio;
  instrumental: StereoAudio;
  provider: 'webgpu' | 'wasm';
  providerDetail?: string;
}

export interface SeparationCallbacks {
  onModelProgress?: (loaded: number, total: number, fromCache: boolean) => void;
  onChunkProgress?: (
    done: number,
    total: number,
    provider: 'webgpu' | 'wasm',
    providerDetail?: string,
  ) => void;
}

const CACHE_NAME = 'separaitor-modelos-v1';
const PARTIAL_CACHE_NAME = 'separaitor-modelos-parcial-v1';
const modelBytesCache = new Map<ModeId, ArrayBuffer>();
const inFlight = new Map<ModeId, Promise<ArrayBuffer>>();
let downloadController: AbortController | null = null;

function cacheKey(mode: ModeId): string {
  return `https://separaitor.invalid/modelos/${MODELS[mode].fileName}`;
}

function partialKey(mode: ModeId): string {
  return `https://separaitor.invalid/modelos-parcial/${MODELS[mode].fileName}`;
}

async function readFromCache(mode: ModeId): Promise<ArrayBuffer | null> {
  try {
    if (!('caches' in window)) return null;
    const cache = await caches.open(CACHE_NAME);
    const response = await cache.match(cacheKey(mode));
    if (!response) return null;
    const bytes = await response.arrayBuffer();
    return bytes.byteLength > 10_000_000 ? bytes : null;
  } catch {
    return null;
  }
}

async function storeInCache(mode: ModeId, bytes: ArrayBuffer): Promise<void> {
  try {
    if (!('caches' in window)) return;
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      cacheKey(mode),
      new Response(bytes.slice(0), {
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
  } catch {
    // Sin caché (cuota, modo privado…): la separación sigue funcionando.
  }
}

interface PartialDownload {
  url: string;
  total: number;
  bytes: Uint8Array;
}

async function readPartial(mode: ModeId): Promise<PartialDownload | null> {
  try {
    if (!('caches' in window)) return null;
    const cache = await caches.open(PARTIAL_CACHE_NAME);
    const response = await cache.match(partialKey(mode));
    if (!response) return null;
    const url = response.headers.get('x-separaitor-url') ?? '';
    const total = Number(response.headers.get('x-separaitor-total')) || 0;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!url || bytes.byteLength === 0 || (total > 0 && bytes.byteLength >= total)) {
      return null;
    }
    return { url, total, bytes };
  } catch {
    return null;
  }
}

async function storePartial(mode: ModeId, partial: PartialDownload): Promise<void> {
  try {
    if (!('caches' in window) || partial.bytes.byteLength === 0) return;
    const cache = await caches.open(PARTIAL_CACHE_NAME);
    await cache.put(
      partialKey(mode),
      new Response(partial.bytes.slice().buffer, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-separaitor-url': partial.url,
          'x-separaitor-total': String(partial.total),
        },
      }),
    );
  } catch {
    // Si no cabe, la reanudación simplemente empezará de cero.
  }
}

async function deletePartial(mode: ModeId): Promise<void> {
  try {
    if (!('caches' in window)) return;
    const cache = await caches.open(PARTIAL_CACHE_NAME);
    await cache.delete(partialKey(mode));
  } catch {
    // Nada que hacer.
  }
}

/** ¿Hay una descarga a medias guardada que se puede reanudar? */
export async function hasPartialModel(mode: ModeId): Promise<boolean> {
  return (await readPartial(mode)) !== null;
}

async function downloadModel(
  mode: ModeId,
  onProgress?: SeparationCallbacks['onModelProgress'],
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const cfg = MODELS[mode];
  let lastError: Error | null = null;
  const partial = await readPartial(mode);
  // La URL de la descarga parcial va primero para poder reanudarla.
  const urls = partial
    ? [partial.url, ...cfg.urls.filter((url) => url !== partial.url)]
    : cfg.urls;
  for (const url of urls) {
    const resume =
      partial && partial.url === url ? partial.bytes : new Uint8Array(0);
    const chunks: Uint8Array[] = resume.byteLength > 0 ? [resume] : [];
    let loaded = resume.byteLength;
    let total = partial && partial.url === url ? partial.total : cfg.approxBytes;
    let lastSaved = loaded;
    try {
      const headers: Record<string, string> = {};
      if (loaded > 0) headers.Range = `bytes=${loaded}-`;
      const response = await fetch(url, { mode: 'cors', headers, signal });
      if (loaded > 0 && response.status === 200) {
        // El servidor ignora Range: se empieza de cero con esta respuesta.
        chunks.length = 0;
        loaded = 0;
        lastSaved = 0;
      } else if (loaded > 0 && response.status !== 206) {
        throw new Error(`HTTP ${response.status}`);
      }
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentRange = response.headers.get('content-range');
      const rangeTotal = contentRange
        ? Number(contentRange.split('/')[1])
        : Number(response.headers.get('content-length')) || 0;
      if (rangeTotal > 0) {
        total = response.status === 206 ? rangeTotal : loaded + rangeTotal;
      }
      if (loaded > 0) onProgress?.(loaded, total, false);
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.(loaded, total, false);
        if (loaded - lastSaved >= 8 * 1024 * 1024) {
          lastSaved = loaded;
          await storePartial(mode, { url, total, bytes: joinChunks(chunks, loaded) });
        }
      }
      const bytes = joinChunks(chunks, loaded);
      // Un modelo ONNX válido pesa decenas de MB; si llega una página de
      // error HTML disfrazada, se prueba la siguiente URL de reserva.
      if (bytes.byteLength < 10_000_000 || bytes[0] === 0x3c /* '<' */) {
        throw new Error('Descarga no válida');
      }
      await deletePartial(mode);
      return bytes.buffer as ArrayBuffer;
    } catch (error) {
      if (loaded > 0) {
        await storePartial(mode, { url, total, bytes: joinChunks(chunks, loaded) });
      }
      if (signal?.aborted) {
        throw new Error(
          'Descarga cancelada. Lo descargado queda guardado y se reanudará donde iba.',
        );
      }
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw new Error(
    `No se ha podido descargar el modelo (${lastError?.message ?? 'sin conexión'}). Comprueba tu conexión y vuelve a intentarlo.`,
  );
}

function joinChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function getModelBytes(
  mode: ModeId,
  onProgress?: SeparationCallbacks['onModelProgress'],
): Promise<ArrayBuffer> {
  const inMemory = modelBytesCache.get(mode);
  if (inMemory) {
    onProgress?.(inMemory.byteLength, inMemory.byteLength, true);
    return inMemory;
  }
  const pending = inFlight.get(mode);
  if (pending) {
    // Precarga en curso: se espera a la misma descarga.
    const bytes = await pending;
    onProgress?.(bytes.byteLength, bytes.byteLength, true);
    return bytes;
  }
  const task = (async () => {
    const cached = await readFromCache(mode);
    if (cached) {
      modelBytesCache.set(mode, cached);
      onProgress?.(cached.byteLength, cached.byteLength, true);
      return cached;
    }
    downloadController = new AbortController();
    try {
      const bytes = await downloadModel(mode, onProgress, downloadController.signal);
      modelBytesCache.set(mode, bytes);
      await storeInCache(mode, bytes);
      return bytes;
    } finally {
      downloadController = null;
    }
  })();
  inFlight.set(mode, task);
  try {
    return await task;
  } finally {
    inFlight.delete(mode);
  }
}

/**
 * Precarga el modelo en segundo plano (al acercarse al botón de separar).
 * Si luego se separa, se aprovecha esta misma descarga.
 */
export function prefetchModel(mode: ModeId): void {
  if (modelBytesCache.has(mode) || inFlight.has(mode)) return;
  void getModelBytes(mode).catch(() => {
    // La precarga es opcional; el error saldrá si se intenta separar.
  });
}

/** Cancela la descarga del modelo en curso guardando lo bajado. */
export function cancelModelDownload(): void {
  downloadController?.abort();
}

/** Borra los modelos guardados (completos y parciales) de este navegador. */
export async function clearModelCache(): Promise<void> {
  cancelModelDownload();
  modelBytesCache.clear();
  try {
    if ('caches' in window) {
      await caches.delete(CACHE_NAME);
      await caches.delete(PARTIAL_CACHE_NAME);
    }
  } catch {
    // Sin acceso a la caché: nada que borrar.
  }
}

/** ¿Está ya el modelo en el equipo? Para avisar de la descarga inicial. */
export async function isModelCached(mode: ModeId): Promise<boolean> {
  if (modelBytesCache.has(mode)) return true;
  return (await readFromCache(mode)) !== null;
}

let worker: Worker | null = null;
const workerHasModel = new Set<ModeId>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../worker/separator.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerHasModel.clear();
  }
  return worker;
}

/** Cancela la separación en curso terminando el worker. */
export function cancelSeparation(): void {
  cancelModelDownload();
  worker?.terminate();
  worker = null;
  workerHasModel.clear();
}

export async function runSeparation(
  mode: ModeId,
  audio: StereoAudio,
  callbacks: SeparationCallbacks = {},
): Promise<SeparationResult> {
  const cfg = MODELS[mode];
  const modelBytes = await getModelBytes(mode, callbacks.onModelProgress);
  const activeWorker = getWorker();
  const sendModel = !workerHasModel.has(mode);

  const primary = await new Promise<{
    left: Float32Array;
    right: Float32Array;
    provider: 'webgpu' | 'wasm';
    providerDetail?: string;
  }>((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type: string;
        phase?: string;
        done?: number;
        total?: number;
        provider?: 'webgpu' | 'wasm';
        providerDetail?: string;
        primaryLeft?: Float32Array;
        primaryRight?: Float32Array;
        message?: string;
      };
      if (data.type === 'progress' && data.phase === 'chunk') {
        callbacks.onChunkProgress?.(
          data.done ?? 0,
          data.total ?? 1,
          data.provider ?? 'wasm',
          data.providerDetail,
        );
      } else if (data.type === 'done') {
        cleanup();
        resolve({
          left: data.primaryLeft!,
          right: data.primaryRight!,
          provider: data.provider ?? 'wasm',
          providerDetail: data.providerDetail,
        });
      } else if (data.type === 'error') {
        cleanup();
        reject(new Error(data.message ?? 'Error al separar la canción.'));
      }
    };
    const onError = (event: ErrorEvent) => {
      cleanup();
      reject(new Error(event.message || 'El motor de separación ha fallado.'));
    };
    const cleanup = () => {
      activeWorker.removeEventListener('message', onMessage);
      activeWorker.removeEventListener('error', onError);
    };
    activeWorker.addEventListener('message', onMessage);
    activeWorker.addEventListener('error', onError);

    const leftCopy = audio.left.slice();
    const rightCopy = audio.right.slice();
    const transfer: Transferable[] = [leftCopy.buffer, rightCopy.buffer];
    let modelCopy: ArrayBuffer | undefined;
    if (sendModel) {
      modelCopy = modelBytes.slice(0);
      transfer.push(modelCopy);
      workerHasModel.add(mode);
    }
    activeWorker.postMessage(
      {
        type: 'separate',
        mode,
        modelBytes: modelCopy,
        left: leftCopy,
        right: rightCopy,
      },
      transfer,
    );
  });

  // La otra pista es la resta exacta: voz + música = canción original.
  const secondaryLeft = new Float32Array(audio.left.length);
  const secondaryRight = new Float32Array(audio.right.length);
  for (let i = 0; i < audio.left.length; i++) {
    secondaryLeft[i] = audio.left[i] - primary.left[i];
    secondaryRight[i] = audio.right[i] - primary.right[i];
  }
  const primaryAudio: StereoAudio = {
    left: primary.left,
    right: primary.right,
    duration: audio.duration,
  };
  const secondaryAudio: StereoAudio = {
    left: secondaryLeft,
    right: secondaryRight,
    duration: audio.duration,
  };
  return cfg.primaryStem === 'instrumental'
    ? {
        instrumental: primaryAudio,
        vocals: secondaryAudio,
        provider: primary.provider,
        providerDetail: primary.providerDetail,
      }
    : {
        vocals: primaryAudio,
        instrumental: secondaryAudio,
        provider: primary.provider,
        providerDetail: primary.providerDetail,
      };
}
