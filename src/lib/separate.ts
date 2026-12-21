/**
 * Cliente de separación: descarga y caché del modelo y comunicación con
 * el worker. Solo se descarga el modelo del modo que se usa, y queda en
 * la Cache API del navegador para las siguientes veces.
 */

import type { StereoAudio } from './audio';
import { MODELS, type ModeId, type ModelConfig } from './models';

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
const FRAGMENT_BYTES = 8 * 1024 * 1024;
const modelBytesCache = new Map<ModeId, ArrayBuffer>();

type ProgressListener = NonNullable<SeparationCallbacks['onModelProgress']>;

interface InFlight {
  promise: Promise<ArrayBuffer>;
  loaded: number;
  total: number;
  listeners: Set<ProgressListener>;
}

const inFlight = new Map<ModeId, InFlight>();
const downloadControllers = new Map<ModeId, AbortController>();
/** Sube al borrar modelos: lo que se descargaba antes ya no se guarda. */
let cacheEpoch = 0;

function cacheKey(mode: ModeId): string {
  return `https://separaitor.invalid/modelos/${MODELS[mode].fileName}`;
}

function partialMetaKey(mode: ModeId): string {
  return `https://separaitor.invalid/modelos-parcial/${MODELS[mode].fileName}/meta`;
}

function partialFragmentKey(mode: ModeId, index: number): string {
  return `https://separaitor.invalid/modelos-parcial/${MODELS[mode].fileName}/frag-${index}`;
}

/** Comprueba tamaño exacto y SHA-256: los espejos son de terceros. */
export async function verifyModelBytes(
  bytes: ArrayBuffer,
  cfg: Pick<ModelConfig, 'exactBytes' | 'sha256'>,
): Promise<boolean> {
  if (bytes.byteLength !== cfg.exactBytes) return false;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return hex === cfg.sha256;
}

async function readFromCache(mode: ModeId): Promise<ArrayBuffer | null> {
  try {
    if (!('caches' in window)) return null;
    const cache = await caches.open(CACHE_NAME);
    const response = await cache.match(cacheKey(mode));
    if (!response) return null;
    const bytes = await response.arrayBuffer();
    // Solo se guarda tras verificar el hash; aquí basta el tamaño exacto
    // para detectar una caché corrupta o de una versión anterior.
    if (bytes.byteLength !== MODELS[mode].exactBytes) {
      await cache.delete(cacheKey(mode));
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

async function storeInCache(mode: ModeId, bytes: ArrayBuffer, epoch: number): Promise<void> {
  try {
    if (!('caches' in window) || epoch !== cacheEpoch) return;
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      cacheKey(mode),
      new Response(bytes.slice(0), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-separaitor-size': String(bytes.byteLength),
        },
      }),
    );
  } catch {
    // Sin caché (cuota, modo privado…): la separación sigue funcionando.
  }
}

interface PartialMeta {
  url: string;
  total: number;
  /** Bytes guardados en fragmentos, en orden. */
  stored: number;
  fragments: number;
}

interface PartialDownload extends PartialMeta {
  bytes: Uint8Array;
}

async function readPartialMeta(mode: ModeId): Promise<PartialMeta | null> {
  try {
    if (!('caches' in window)) return null;
    const cache = await caches.open(PARTIAL_CACHE_NAME);
    const response = await cache.match(partialMetaKey(mode));
    if (!response) return null;
    const meta = (await response.json()) as PartialMeta;
    if (!meta.url || meta.stored <= 0 || (meta.total > 0 && meta.stored >= meta.total)) {
      return null;
    }
    return meta;
  } catch {
    return null;
  }
}

async function readPartial(mode: ModeId): Promise<PartialDownload | null> {
  const meta = await readPartialMeta(mode);
  if (!meta) return null;
  try {
    const cache = await caches.open(PARTIAL_CACHE_NAME);
    const bytes = new Uint8Array(meta.stored);
    let offset = 0;
    for (let index = 0; index < meta.fragments; index++) {
      const response = await cache.match(partialFragmentKey(mode, index));
      if (!response) return null;
      const fragment = new Uint8Array(await response.arrayBuffer());
      bytes.set(fragment.subarray(0, meta.stored - offset), offset);
      offset += fragment.byteLength;
    }
    if (offset < meta.stored) return null;
    return { ...meta, bytes };
  } catch {
    return null;
  }
}

/**
 * Guarda un fragmento nuevo de la descarga parcial sin reescribir lo ya
 * guardado (antes cada guardado copiaba todo lo acumulado).
 */
async function storePartialFragment(
  mode: ModeId,
  meta: PartialMeta,
  fragment: Uint8Array,
  epoch: number,
): Promise<void> {
  try {
    if (!('caches' in window) || epoch !== cacheEpoch || fragment.byteLength === 0) return;
    const cache = await caches.open(PARTIAL_CACHE_NAME);
    await cache.put(
      partialFragmentKey(mode, meta.fragments - 1),
      new Response(fragment.slice().buffer, {
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    await cache.put(
      partialMetaKey(mode),
      new Response(JSON.stringify(meta), {
        headers: { 'Content-Type': 'application/json' },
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
    const keys = await cache.keys();
    const prefix = `https://separaitor.invalid/modelos-parcial/${MODELS[mode].fileName}/`;
    await Promise.all(
      keys.filter((key) => key.url.startsWith(prefix)).map((key) => cache.delete(key)),
    );
    // Formato antiguo (un solo archivo), por si quedó de una versión previa.
    await cache.delete(`https://separaitor.invalid/modelos-parcial/${MODELS[mode].fileName}`);
  } catch {
    // Nada que hacer.
  }
}

/** ¿Hay una descarga a medias guardada que se puede reanudar? Sin leerla. */
export async function hasPartialModel(mode: ModeId): Promise<boolean> {
  return (await readPartialMeta(mode)) !== null;
}

class InvalidDownloadError extends Error {}

async function downloadModel(
  mode: ModeId,
  onProgress: ProgressListener,
  signal: AbortSignal,
  epoch: number,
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
    let total = partial && partial.url === url ? partial.total : cfg.exactBytes;
    // Fragmentos ya guardados en caché para esta URL.
    let stored = resume.byteLength;
    let fragments = partial && partial.url === url ? partial.fragments : 0;
    const saveFragment = async (upto: number) => {
      if (upto <= stored) return;
      const all = joinChunks(chunks, loaded);
      const fragment = all.subarray(stored, upto);
      fragments += 1;
      stored = upto;
      await storePartialFragment(
        mode,
        { url, total, stored, fragments },
        fragment,
        epoch,
      );
    };
    try {
      const headers: Record<string, string> = {};
      if (loaded > 0) headers.Range = `bytes=${loaded}-`;
      const response = await fetch(url, { mode: 'cors', headers, signal });
      if (loaded > 0 && response.status === 200) {
        // El servidor ignora Range: se empieza de cero con esta respuesta.
        chunks.length = 0;
        loaded = 0;
        stored = 0;
        fragments = 0;
        await deletePartial(mode);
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
      if (loaded > 0) onProgress(loaded, total, false);
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress(loaded, total, false);
        if (loaded - stored >= FRAGMENT_BYTES) {
          await saveFragment(stored + FRAGMENT_BYTES * Math.floor((loaded - stored) / FRAGMENT_BYTES));
        }
      }
      const bytes = joinChunks(chunks, loaded);
      // Tamaño exacto y SHA-256 del archivo oficial: un espejo truncado,
      // alterado o con una página de error disfrazada se descarta y se
      // prueba la siguiente URL de reserva.
      if (!(await verifyModelBytes(bytes.buffer as ArrayBuffer, cfg))) {
        throw new InvalidDownloadError('Descarga no válida');
      }
      await deletePartial(mode);
      return bytes.buffer as ArrayBuffer;
    } catch (error) {
      if (error instanceof InvalidDownloadError) {
        // Bytes que no son el modelo: no se guardan para reanudar.
        await deletePartial(mode);
      } else if (loaded > stored) {
        await saveFragment(loaded);
      }
      if (signal.aborted) {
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
  onProgress?: ProgressListener,
): Promise<ArrayBuffer> {
  const inMemory = modelBytesCache.get(mode);
  if (inMemory) {
    onProgress?.(inMemory.byteLength, inMemory.byteLength, true);
    return inMemory;
  }
  const pending = inFlight.get(mode);
  if (pending) {
    // Precarga en curso: se une a la misma descarga y recibe su progreso,
    // incluido el ya avanzado, en vez de quedarse en 0 %.
    if (onProgress) {
      pending.listeners.add(onProgress);
      if (pending.loaded > 0) onProgress(pending.loaded, pending.total, false);
    }
    try {
      const bytes = await pending.promise;
      onProgress?.(bytes.byteLength, bytes.byteLength, true);
      return bytes;
    } finally {
      if (onProgress) pending.listeners.delete(onProgress);
    }
  }
  const epoch = cacheEpoch;
  const entry: InFlight = {
    promise: Promise.resolve(new ArrayBuffer(0)),
    loaded: 0,
    total: MODELS[mode].exactBytes,
    listeners: new Set(onProgress ? [onProgress] : []),
  };
  const emit: ProgressListener = (loaded, total, fromCache) => {
    entry.loaded = loaded;
    entry.total = total;
    for (const listener of entry.listeners) listener(loaded, total, fromCache);
  };
  entry.promise = (async () => {
    const cached = await readFromCache(mode);
    if (cached) {
      modelBytesCache.set(mode, cached);
      emit(cached.byteLength, cached.byteLength, true);
      return cached;
    }
    const controller = new AbortController();
    downloadControllers.set(mode, controller);
    try {
      const bytes = await downloadModel(mode, emit, controller.signal, epoch);
      modelBytesCache.set(mode, bytes);
      await storeInCache(mode, bytes, epoch);
      return bytes;
    } finally {
      if (downloadControllers.get(mode) === controller) {
        downloadControllers.delete(mode);
      }
    }
  })();
  inFlight.set(mode, entry);
  try {
    return await entry.promise;
  } finally {
    if (inFlight.get(mode) === entry) inFlight.delete(mode);
  }
}

/**
 * Precarga el modelo en segundo plano (al acercarse al botón de separar).
 * Si luego se separa, se aprovecha esta misma descarga. No se precarga
 * con ahorro de datos ni conexión lenta: son 67 MB que nadie pidió aún.
 */
export function prefetchModel(mode: ModeId): void {
  if (modelBytesCache.has(mode) || inFlight.has(mode)) return;
  const connection = (
    navigator as {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (connection?.saveData) return;
  if (connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g') return;
  void getModelBytes(mode).catch(() => {
    // La precarga es opcional; el error saldrá si se intenta separar.
  });
}

/** Cancela la descarga del modelo en curso guardando lo bajado. */
export function cancelModelDownload(mode?: ModeId): void {
  if (mode) {
    downloadControllers.get(mode)?.abort();
  } else {
    for (const controller of downloadControllers.values()) controller.abort();
  }
}

/** Borra los modelos guardados (completos y parciales) de este navegador. */
export async function clearModelCache(): Promise<void> {
  cacheEpoch += 1;
  cancelModelDownload();
  // Esperar a que las descargas se asienten: si no, su bloque de error
  // volvería a guardar el parcial después de vaciar la caché.
  await Promise.allSettled([...inFlight.values()].map((entry) => entry.promise));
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
  try {
    if (!('caches' in window)) return false;
    const cache = await caches.open(CACHE_NAME);
    // Solo existencia, sin cargar los 67 MB en memoria.
    return (await cache.match(cacheKey(mode))) !== undefined;
  } catch {
    return false;
  }
}

let worker: Worker | null = null;
const workerHasModel = new Set<ModeId>();
/** Sube en cada cancelación: lo empezado antes ya no debe seguir. */
let separationEpoch = 0;
let activeReject: ((error: Error) => void) | null = null;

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
  separationEpoch += 1;
  cancelModelDownload();
  worker?.terminate();
  worker = null;
  workerHasModel.clear();
  const reject = activeReject;
  activeReject = null;
  reject?.(new Error('Separación cancelada.'));
}

export async function runSeparation(
  mode: ModeId,
  audio: StereoAudio,
  callbacks: SeparationCallbacks = {},
): Promise<SeparationResult> {
  const cfg = MODELS[mode];
  const epoch = separationEpoch;
  const modelBytes = await getModelBytes(mode, callbacks.onModelProgress);
  if (epoch !== separationEpoch) {
    // Cancelado mientras se leía la caché o descargaba: no lanzar worker.
    throw new Error('Separación cancelada.');
  }
  const activeWorker = getWorker();
  const sendModel = !workerHasModel.has(mode);

  let primary: {
    left: Float32Array;
    right: Float32Array;
    provider: 'webgpu' | 'wasm';
    providerDetail?: string;
  };
  try {
    primary = await new Promise((resolve, reject) => {
      activeReject = reject;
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
        } else if (data.type === 'need-model') {
          // El worker necesita los bytes (p. ej. WebGPU se perdió a mitad
          // y hay que crear la sesión WASM): se le envía una copia.
          const copy = modelBytes.slice(0);
          workerHasModel.add(mode);
          activeWorker.postMessage(
            { type: 'model-bytes', mode, modelBytes: copy },
            [copy],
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
        if (activeReject === reject) activeReject = null;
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
    // Solo ahora consta que el worker tiene el modelo y sesión válida.
    workerHasModel.add(mode);
  } catch (error) {
    // Ante cualquier fallo, worker nuevo en el próximo intento: si no, un
    // worker sin sesión pero marcado con modelo rompía el reintento.
    if (epoch === separationEpoch) {
      worker?.terminate();
      worker = null;
      workerHasModel.clear();
    }
    throw error;
  }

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
