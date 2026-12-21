/**
 * Worker de separación: ejecuta el modelo MDX-Net con ONNX Runtime Web
 * (WebGPU si está disponible, WASM multihilo en reserva) y todo el DSP,
 * para que la interfaz nunca se congele. La canción no sale del equipo.
 */

import * as ort from 'onnxruntime-web/webgpu';
import {
  ChunkSpectrogram,
  OverlapAdd,
  extractChunk,
  planChunks,
} from '../lib/dsp';
import { CHUNK_SAMPLES, MODELS, type ModeId } from '../lib/models';

interface SeparateMessage {
  type: 'separate';
  mode: ModeId;
  /** Bytes del modelo; solo se envían la primera vez por modo. */
  modelBytes?: ArrayBuffer;
  left: Float32Array;
  right: Float32Array;
}

interface ModelBytesMessage {
  type: 'model-bytes';
  mode: ModeId;
  modelBytes: ArrayBuffer;
}

/** Peticiones de bytes al hilo principal, por modo. */
const modelWaiters = new Map<ModeId, (bytes: ArrayBuffer) => void>();

/**
 * Pide los bytes del modelo al hilo principal. Permite crear la sesión
 * WASM de reserva aunque el mensaje de separación no los trajera (segunda
 * canción, o WebGPU perdido a mitad), sin guardar 67 MB por modo aquí.
 */
function requestModelBytes(mode: ModeId): Promise<ArrayBuffer> {
  return new Promise((resolve) => {
    modelWaiters.set(mode, resolve);
    postMessage({ type: 'need-model', mode });
  });
}

type Provider = 'webgpu' | 'wasm';

const sessions = new Map<
  ModeId,
  { session: ort.InferenceSession; provider: Provider; providerDetail?: string }
>();
const spectrograms = new Map<ModeId, ChunkSpectrogram>();

function configureRuntime(): void {
  const base = import.meta.env.BASE_URL || '/';
  const mjsUrl = new URL(
    `${base}ort/ort-wasm-simd-threaded.asyncify.mjs`,
    self.location.origin,
  ).href;
  // El .wasm de ONNX Runtime pesa unos 29 MB, más que el límite de 25 MiB
  // por archivo de Cloudflare Pages, así que por defecto se sirve desde el
  // CDN de jsDelivr fijado a la misma versión que el paquete npm. El
  // cargador .mjs sí va en el propio despliegue (lo copia vite.config.ts)
  // porque los hilos WASM necesitan un script del mismo origen.
  // Para autoalojar también el .wasm (p. ej. en Vercel), define
  // VITE_ORT_WASM_URL=/ort/ort-wasm-simd-threaded.asyncify.wasm al compilar.
  const wasmUrl =
    (import.meta.env.VITE_ORT_WASM_URL as string | undefined) ??
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.wasm';
  ort.env.wasm.wasmPaths = {
    mjs: mjsUrl,
    wasm: wasmUrl.startsWith('http')
      ? wasmUrl
      : new URL(wasmUrl, self.location.origin).href,
  };
  ort.env.wasm.numThreads =
    typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated
      ? Math.min(4, navigator.hardwareConcurrency || 2)
      : 1;
  ort.env.wasm.proxy = false;
  // Si los hilos WASM no pueden arrancar, que falle con error visible
  // en vez de quedarse colgado para siempre.
  ort.env.wasm.initTimeout = 180_000;
}

async function createSession(
  mode: ModeId,
  modelBytes: ArrayBuffer,
): Promise<{ session: ort.InferenceSession; provider: Provider; providerDetail?: string }> {
  configureRuntime();
  const bytes = new Uint8Array(modelBytes);
  // WebGPU solo si hay un adaptador de verdad: con un renderizador por
  // software (SwiftShader, llvmpipe) la inferencia se arrastra y rinde
  // peor que el WASM multihilo, así que en ese caso se va directo a WASM.
  let useWebGpu = false;
  let providerDetail: string | undefined;
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) {
    providerDetail = 'este navegador no ofrece WebGPU';
  } else {
    try {
      const adapter = (await gpu.requestAdapter()) as {
        info?: { vendor?: string; architecture?: string; description?: string };
      } | null;
      if (!adapter) {
        providerDetail =
          'el navegador no ofrece adaptador WebGPU (en Chrome para Linux suele venir desactivado)';
      } else {
        const description =
          `${adapter.info?.vendor ?? ''} ${adapter.info?.architecture ?? ''} ${adapter.info?.description ?? ''}`.toLowerCase();
        useWebGpu = !/swiftshader|llvmpipe|software|basic render/.test(description);
        if (!useWebGpu) {
          providerDetail =
            'el único adaptador WebGPU es por software (SwiftShader/llvmpipe) y rendiría peor que el procesador';
        }
      }
    } catch {
      providerDetail = 'WebGPU falló al pedir el adaptador';
    }
  }
  if (useWebGpu) {
    try {
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['webgpu'],
        graphOptimizationLevel: 'all',
      });
      return { session, provider: 'webgpu' };
    } catch {
      providerDetail = 'WebGPU falló al crear la sesión del modelo';
    }
  }
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return { session, provider: 'wasm', providerDetail };
}

async function separate(msg: SeparateMessage): Promise<void> {
  const cfg = MODELS[msg.mode];
  let entry = sessions.get(msg.mode);
  if (!entry) {
    const bytes = msg.modelBytes ?? (await requestModelBytes(msg.mode));
    postMessage({ type: 'progress', phase: 'session', done: 0, total: 1 });
    entry = await createSession(msg.mode, bytes);
    sessions.set(msg.mode, entry);
  }
  let { session, provider, providerDetail } = entry;

  let spectrogram = spectrograms.get(msg.mode);
  if (!spectrogram) {
    spectrogram = new ChunkSpectrogram(cfg);
    spectrograms.set(msg.mode, spectrogram);
  }

  const { left, right } = msg;
  const length = left.length;

  // Normalizar el pico a 0,95 antes del modelo y deshacerlo al final:
  // el modelo rinde mejor con niveles parecidos a los de entrenamiento.
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const v = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (v > peak) peak = v;
  }
  const gain = peak > 0.01 ? Math.min(4, 0.95 / peak) : 1;
  if (gain !== 1) {
    for (let i = 0; i < length; i++) {
      left[i] *= gain;
      right[i] *= gain;
    }
  }

  const plan = planChunks(length);
  const acc = new OverlapAdd(length, plan);
  const chunkL = new Float32Array(CHUNK_SAMPLES);
  const chunkR = new Float32Array(CHUNK_SAMPLES);
  const outL = new Float32Array(CHUNK_SAMPLES);
  const outR = new Float32Array(CHUNK_SAMPLES);
  const tensorData = new Float32Array(4 * cfg.dimF * cfg.dimT);
  const inputName = session.inputNames[0];

  postMessage({
    type: 'progress',
    phase: 'chunk',
    done: 0,
    total: plan.starts.length,
    provider,
    providerDetail,
  });

  for (let index = 0; index < plan.starts.length; index++) {
    const start = plan.starts[index];
    extractChunk(left, start, plan.context, chunkL);
    extractChunk(right, start, plan.context, chunkR);
    spectrogram.forward(chunkL, chunkR, tensorData);

    let output: Float32Array;
    try {
      const tensor = new ort.Tensor('float32', tensorData, [1, 4, cfg.dimF, cfg.dimT]);
      const results = await session.run({ [inputName]: tensor });
      output = results[session.outputNames[0]].data as Float32Array;
      tensor.dispose?.();
    } catch (error) {
      if (provider !== 'webgpu') throw error;
      // WebGPU falla al ejecutar (primer trozo o a mitad, p. ej. se pierde
      // el dispositivo): se crea la sesión WASM y se repite este trozo.
      // Los trozos ya hechos con WebGPU se quedan como están.
      const bytes = msg.modelBytes ?? (await requestModelBytes(msg.mode));
      await session.release?.();
      session = await ort.InferenceSession.create(new Uint8Array(bytes), {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      provider = 'wasm';
      providerDetail = 'WebGPU falló y se ha pasado al procesador';
      sessions.set(msg.mode, { session, provider, providerDetail });
      const tensor = new ort.Tensor('float32', tensorData, [1, 4, cfg.dimF, cfg.dimT]);
      const results = await session.run({ [inputName]: tensor });
      output = results[session.outputNames[0]].data as Float32Array;
      tensor.dispose?.();
    }

    spectrogram.inverse(output, outL, outR);
    const scale = cfg.compensate;
    for (let i = 0; i < CHUNK_SAMPLES; i++) {
      outL[i] *= scale;
      outR[i] *= scale;
    }
    acc.add(start, outL, outR);
    postMessage({
      type: 'progress',
      phase: 'chunk',
      done: index + 1,
      total: plan.starts.length,
      provider,
      providerDetail,
    });
  }

  const primary = acc.finish();
  if (gain !== 1) {
    for (let i = 0; i < length; i++) {
      primary.left[i] /= gain;
      primary.right[i] /= gain;
    }
  }
  postMessage(
    {
      type: 'done',
      provider,
      providerDetail,
      primaryLeft: primary.left,
      primaryRight: primary.right,
    },
    { transfer: [primary.left.buffer, primary.right.buffer] },
  );
}

self.onmessage = (event: MessageEvent<SeparateMessage | ModelBytesMessage>) => {
  if (event.data.type === 'model-bytes') {
    const resolve = modelWaiters.get(event.data.mode);
    modelWaiters.delete(event.data.mode);
    resolve?.(event.data.modelBytes);
    return;
  }
  if (event.data.type !== 'separate') return;
  separate(event.data).catch((error: unknown) => {
    postMessage({
      type: 'error',
      message:
        error instanceof Error
          ? error.message
          : 'Ha ocurrido un error al separar la canción.',
    });
  });
};
