/** Worker de codificación MP3 320 kbps, para no congelar la interfaz. */

import { encodeMp3 } from '../lib/audio';

interface EncodeMessage {
  type: 'encode-mp3';
  left: Float32Array;
  right: Float32Array;
}

self.onmessage = (event: MessageEvent<EncodeMessage>) => {
  if (event.data.type !== 'encode-mp3') return;
  const { left, right } = event.data;
  encodeMp3(left, right, (fraction) => {
    postMessage({ type: 'progress', fraction });
  })
    .then(async (blob) => {
      const buffer = await blob.arrayBuffer();
      postMessage({ type: 'done', buffer }, { transfer: [buffer] });
    })
    .catch((error: unknown) => {
      postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : 'Error al crear el MP3.',
      });
    });
};
