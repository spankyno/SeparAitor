/** Descarga de pistas en WAV o MP3 320 kbps, codificadas en un worker. */

import type { StereoAudio } from './audio';

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || 'cancion';
}

function encodeInWorker(
  audio: StereoAudio,
  format: 'wav' | 'mp3',
  fileName: string,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../worker/encode.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as {
        type: string;
        fraction?: number;
        buffer?: ArrayBuffer;
        message?: string;
      };
      if (data.type === 'progress') {
        onProgress?.(data.fraction ?? 0);
      } else if (data.type === 'done' && data.buffer) {
        downloadBlob(
          new Blob([data.buffer], {
            type: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
          }),
          fileName,
        );
        worker.terminate();
        resolve();
      } else if (data.type === 'error') {
        worker.terminate();
        reject(new Error(data.message ?? 'Error al crear el archivo.'));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'Error al crear el archivo.'));
    };
    const left = audio.left.slice();
    const right = audio.right.slice();
    worker.postMessage({ type: 'encode', format, left, right }, [
      left.buffer,
      right.buffer,
    ]);
  });
}

export function downloadWav(audio: StereoAudio, fileName: string): Promise<void> {
  return encodeInWorker(audio, 'wav', fileName);
}

export function downloadMp3(
  audio: StereoAudio,
  fileName: string,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return encodeInWorker(audio, 'mp3', fileName, onProgress);
}
