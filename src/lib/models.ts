/**
 * Configuración de los modelos de separación.
 *
 * Los dos modelos son MDX-Net de Ultimate Vocal Remover (UVR), en formato
 * ONNX, con licencia MIT y crédito obligatorio a UVR y sus desarrolladores
 * (ver la página /licencia/). No se incluyen en el despliegue porque cada
 * uno pesa unos 67 MB y Cloudflare Pages no acepta archivos de más de
 * 25 MiB: se descargan la primera vez desde un espejo público de
 * Hugging Face (CORS abierto) y quedan guardados en la caché del navegador.
 *
 * Si prefieres servirlos desde tu propia cuenta, crea un repositorio
 * público en Hugging Face, sube los dos .onnx oficiales y cambia las URL
 * de `urls` por las de tu repositorio (pasos en el README). La primera URL
 * que responda es la que se usa; el resto son reservas.
 */

export type ModeId = 'karaoke' | 'acapella';

export interface ModelConfig {
  id: ModeId;
  /** Nombre del modo en la interfaz. */
  label: string;
  /** Qué pista predice directamente el modelo. */
  primaryStem: 'instrumental' | 'vocals';
  /** Nombre oficial del modelo UVR. */
  modelName: string;
  fileName: string;
  /** Tamaño aproximado en bytes, para avisar antes de descargar. */
  approxBytes: number;
  /** Tamaño exacto: una descarga que no lo cumpla se descarta. */
  exactBytes: number;
  /** SHA-256 del archivo oficial: los espejos son de terceros. */
  sha256: string;
  /** Parámetros STFT propios de cada modelo (tabla pública de UVR). */
  nFft: number;
  hop: number;
  dimF: number;
  dimT: number;
  /** Ganancia de compensación que aplica UVR a la pista predicha. */
  compensate: number;
  /** URL de descarga en orden de preferencia. */
  urls: string[];
}

const HF_POLITREES =
  'https://huggingface.co/Politrees/UVR_resources/resolve/main/models/MDXNet';
const HF_BLANE187 =
  'https://huggingface.co/Blane187/all_public_uvr_models/resolve/main';
const HF_LEEAERON = 'https://huggingface.co/LeeAeron/uvr_mdx-net/resolve/main';

export const MODELS: Record<ModeId, ModelConfig> = {
  karaoke: {
    id: 'karaoke',
    label: 'Karaoke',
    primaryStem: 'instrumental',
    modelName: 'UVR-MDX-NET Inst HQ 3',
    fileName: 'UVR-MDX-NET-Inst_HQ_3.onnx',
    approxBytes: 66_800_000,
    exactBytes: 66_759_214,
    sha256: '317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc',
    nFft: 6144,
    hop: 1024,
    dimF: 3072,
    dimT: 256,
    compensate: 1.022,
    urls: [
      `${HF_POLITREES}/UVR-MDX-NET-Inst_HQ_3.onnx`,
      `${HF_BLANE187}/UVR-MDX-NET-Inst_HQ_3.onnx`,
      `${HF_LEEAERON}/UVR-MDX-NET-Inst_HQ_3.onnx`,
    ],
  },
  acapella: {
    id: 'acapella',
    label: 'Acapella',
    primaryStem: 'vocals',
    modelName: 'UVR-MDX-NET Voc FT',
    fileName: 'UVR-MDX-NET-Voc_FT.onnx',
    approxBytes: 66_800_000,
    exactBytes: 66_762_490,
    sha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
    nFft: 7680,
    hop: 1024,
    dimF: 3072,
    dimT: 256,
    compensate: 1.021,
    urls: [
      `${HF_POLITREES}/UVR-MDX-NET-Voc_FT.onnx`,
      `${HF_BLANE187}/UVR-MDX-NET-Voc_FT.onnx`,
      `${HF_LEEAERON}/UVR-MDX-NET-Voc_FT.onnx`,
    ],
  },
};

export const SAMPLE_RATE = 44100;
/** Muestras por trozo que consume el modelo: hop * (dimT - 1) = 261120 (~5,92 s). */
export const CHUNK_SAMPLES = 1024 * (256 - 1);
/** Solape entre trozos consecutivos (64 saltos de STFT, ~1,49 s). */
export const OVERLAP_SAMPLES = 64 * 1024;
export const STEP_SAMPLES = CHUNK_SAMPLES - OVERLAP_SAMPLES;

/** Duración máxima aceptada, para no agotar la memoria del navegador. */
export const MAX_DURATION_SECONDS = 15 * 60;
