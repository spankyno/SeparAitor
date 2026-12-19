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
const modelBytesCache = new Map<ModeId, ArrayBuffer>();

function cacheKey(mode: ModeId): string {
  return `https://separaitor.invalid/modelos/${MODELS[mode].fileName}`;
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

async function downloadModel(
  mode: ModeId,
  onProgress?: SeparationCallbacks['onModelProgress'],
): Promise<ArrayBuffer> {
  const cfg = MODELS[mode];
  let lastError: Error | null = null;
  for (const url of cfg.urls) {
    try {
      const response = await fetch(url, { mode: 'cors' });
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`);
      }
      const total = Number(response.headers.get('content-length')) || cfg.approxBytes;
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.(loaded, total, false);
      }
      const bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      // Un modelo ONNX válido pesa decenas de MB; si llega una página de
      // error HTML disfrazada, se prueba la siguiente URL de reserva.
      if (bytes.byteLength < 10_000_000 || bytes[0] === 0x3c /* '<' */) {
        throw new Error('Descarga no válida');
      }
      return bytes.buffer;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw new Error(
    `No se ha podido descargar el modelo (${lastError?.message ?? 'sin conexión'}). Comprueba tu conexión y vuelve a intentarlo.`,
  );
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
  const cached = await readFromCache(mode);
  if (cached) {
    modelBytesCache.set(mode, cached);
    onProgress?.(cached.byteLength, cached.byteLength, true);
    return cached;
  }
  const bytes = await downloadModel(mode, onProgress);
  modelBytesCache.set(mode, bytes);
  await storeInCache(mode, bytes);
  return bytes;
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
