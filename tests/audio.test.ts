import { describe, expect, it } from 'vitest';
import {
  clampTrim,
  computePeaks,
  encodeMp3,
  encodeWav,
  estimateSeconds,
  floatToInt16,
  formatDuration,
  sliceAudio,
} from '../src/lib/audio';
import { readFileSync } from 'node:fs';
import { MODELS } from '../src/lib/models';

describe('encodeWav', () => {
  it('genera una cabecera WAV PCM estéreo válida', async () => {
    const left = new Float32Array([0, 0.5, -0.5, 1]);
    const right = new Float32Array([0, -0.25, 0.25, -1]);
    const blob = encodeWav(left, right);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = (from: number, to: number) =>
      String.fromCharCode(...bytes.slice(from, to));
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 12)).toBe('WAVE');
    expect(text(36, 40)).toBe('data');
    expect(bytes.length).toBe(44 + 4 * 4);
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getInt16(44 + 4, true)).toBe(floatToInt16(0.5));
  });
});

describe('encodeMp3', () => {
  it('produce tramas MP3 con sincronía válida', async () => {
    const frames = 44100;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      left[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / 44100);
      right[i] = 0.4 * Math.sin((2 * Math.PI * 554 * i) / 44100);
    }
    const blob = await encodeMp3(left, right);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(10_000);
    // Sincronía de trama MPEG: 11 bits a 1.
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1] & 0xe0).toBe(0xe0);
  });
});

describe('utilidades', () => {
  it('formatea duraciones', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(600)).toBe('10:00');
  });

  it('calcula picos normalizados', () => {
    const left = new Float32Array(10000).fill(0.1);
    left[5000] = 1;
    const peaks = computePeaks(left, left, 100);
    expect(Math.max(...peaks)).toBeCloseTo(1, 5);
    expect(peaks[0]).toBeCloseTo(0.1, 5);
  });

  it('estima tiempos crecientes según dispositivo', () => {
    const webgpu = estimateSeconds(240, 'webgpu');
    const cpu = estimateSeconds(240, 'cpu');
    const mobile = estimateSeconds(240, 'mobile');
    expect(webgpu[1]).toBeLessThan(cpu[1]);
    expect(cpu[1]).toBeLessThan(mobile[1]);
  });
});

describe('configuración de modelos', () => {
  it('cada modo tiene parámetros MDX-Net coherentes', () => {
    for (const cfg of Object.values(MODELS)) {
      expect(cfg.hop).toBe(1024);
      expect(cfg.dimT).toBe(256);
      expect(cfg.dimF).toBe(3072);
      expect(cfg.dimF).toBeLessThanOrEqual(cfg.nFft / 2 + 1);
      expect(cfg.compensate).toBeGreaterThan(1);
      expect(cfg.compensate).toBeLessThan(1.1);
      expect(cfg.urls.length).toBeGreaterThanOrEqual(2);
      for (const url of cfg.urls) {
        expect(url.startsWith('https://huggingface.co/')).toBe(true);
        expect(url.endsWith(cfg.fileName)).toBe(true);
      }
    }
    expect(MODELS.karaoke.primaryStem).toBe('instrumental');
    expect(MODELS.karaoke.nFft).toBe(6144);
    expect(MODELS.acapella.primaryStem).toBe('vocals');
    expect(MODELS.acapella.nFft).toBe(7680);
  });

  it('las cabeceras de despliegue permiten los orígenes que usa el código', () => {
    const headers = readFileSync('public/_headers', 'utf8');
    const vercel = readFileSync('vercel.json', 'utf8');
    for (const content of [headers, vercel]) {
      expect(content).toContain('Cross-Origin-Opener-Policy');
      expect(content).toContain('Cross-Origin-Embedder-Policy');
      // credentialless, no require-corp: el tracker del dashboard no manda
      // cabecera CORP y require-corp lo bloquearía en silencio.
      expect(content).toContain('credentialless');
      expect(content).not.toContain('require-corp');
      expect(content).toContain('https://huggingface.co');
      expect(content).toContain('https://cdn.jsdelivr.net');
      expect(content).toContain("'wasm-unsafe-eval'");
      expect(content).toContain('https://aitors-hub-dashboard.asanchezgu.workers.dev');
    }
    const index = readFileSync('index.html', 'utf8');
    expect(index).toContain('data-app="separaitor"');
    expect(index).toContain('https://separaitor.vercel.app/og-image.png');
    expect(index).not.toContain('separaitor.pages.dev');
    const sitemap = readFileSync('public/sitemap.xml', 'utf8');
    expect(sitemap).toContain('https://separaitor.vercel.app/acerca-de/');
    expect(sitemap).not.toContain('pages.dev');
  });
});

describe('recorte previo', () => {
  it('clampTrim mantiene un fragmento válido de al menos 3 segundos', () => {
    expect(clampTrim(240, -10, 999)).toEqual({ start: 0, end: 240 });
    const t = clampTrim(240, 238, 239);
    expect(t.end - t.start).toBeGreaterThanOrEqual(3);
    expect(t.end).toBeLessThanOrEqual(240);
  });

  it('sliceAudio devuelve solo el fragmento con fundidos en los bordes', () => {
    const frames = 44100 * 10;
    const left = new Float32Array(frames).fill(0.5);
    const right = new Float32Array(frames).fill(-0.5);
    const out = sliceAudio({ left, right, duration: 10 }, { start: 2, end: 5 });
    expect(out.left.length).toBe(44100 * 3);
    expect(out.duration).toBeCloseTo(3, 5);
    expect(Math.abs(out.left[0])).toBeLessThan(0.01);
    expect(out.left[Math.floor(out.left.length / 2)]).toBeCloseTo(0.5, 5);
  });
});

describe('integridad y versiones', () => {
  it('cada modelo declara tamaño exacto y SHA-256', () => {
    for (const cfg of Object.values(MODELS)) {
      expect(cfg.exactBytes).toBeGreaterThan(60_000_000);
      expect(cfg.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('verifyModelBytes acepta solo tamaño y hash correctos', async () => {
    const { verifyModelBytes } = await import('../src/lib/separate');
    const bytes = new TextEncoder().encode('modelo de prueba').buffer as ArrayBuffer;
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const sha256 = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    await expect(
      verifyModelBytes(bytes, { exactBytes: bytes.byteLength, sha256 }),
    ).resolves.toBe(true);
    await expect(
      verifyModelBytes(bytes, { exactBytes: bytes.byteLength + 1, sha256 }),
    ).resolves.toBe(false);
    await expect(
      verifyModelBytes(bytes, { exactBytes: bytes.byteLength, sha256: '0'.repeat(64) }),
    ).resolves.toBe(false);
  });

  it('la URL del .wasm usa la misma versión que el paquete instalado', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const version = pkg.dependencies['onnxruntime-web'];
    const worker = readFileSync('src/worker/separator.worker.ts', 'utf8');
    expect(worker).toContain(`onnxruntime-web@${version}/dist/`);
  });

  it('la canción completa no se copia al recortar', () => {
    const audio = {
      left: new Float32Array(44100),
      right: new Float32Array(44100),
      duration: 1,
    };
    expect(sliceAudio(audio, { start: 0, end: 1 })).toBe(audio);
  });
});
