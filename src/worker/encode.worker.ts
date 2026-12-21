/** Worker de codificación WAV y MP3 320 kbps, para no congelar la interfaz. */

import { encodeMp3, encodeWav } from '../lib/audio';

interface EncodeMessage {
  type: 'encode';
  format: 'wav' | 'mp3';
  left: Float32Array;
  right: Float32Array;
}

self.onmessage = (event: MessageEvent<EncodeMessage>) => {
  if (event.data.type !== 'encode') return;
  const { format, left, right } = event.data;
  const work =
    format === 'wav'
      ? Promise.resolve(encodeWav(left, right))
      : encodeMp3(left, right, (fraction) => {
          postMessage({ type: 'progress', fraction });
        });
  work
    .then(async (blob) => {
      const buffer = await blob.arrayBuffer();
      postMessage({ type: 'done', buffer }, { transfer: [buffer] });
    })
    .catch((error: unknown) => {
      postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : 'Error al crear el archivo.',
      });
    });
};
