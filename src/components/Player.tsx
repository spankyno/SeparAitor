import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Mic,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { computePeaks, formatDuration, type StereoAudio } from '../lib/audio';
import { baseName, downloadMp3, downloadWav } from '../lib/download';
import type { SeparationResult } from '../lib/separate';
import { SAMPLE_RATE } from '../lib/models';

type StemId = 'vocals' | 'instrumental';

interface StemState {
  volume: number;
  muted: boolean;
  solo: boolean;
}

const STEM_META: Record<
  StemId,
  { label: string; fileSuffix: string; color: string; icon: typeof Mic }
> = {
  instrumental: {
    label: 'Música (instrumental)',
    fileSuffix: 'instrumental',
    color: '#a78bfa',
    icon: Music2,
  },
  vocals: {
    label: 'Voz (acapella)',
    fileSuffix: 'voz',
    color: '#22d3ee',
    icon: Mic,
  },
};

function Waveform({
  peaks,
  progress,
  color,
  onSeek,
  label,
  duration,
}: {
  peaks: Float32Array;
  progress: number;
  color: string;
  onSeek: (fraction: number) => void;
  label: string;
  duration: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubFraction, setScrubFraction] = useState<number | null>(null);
  const shownProgress = scrubFraction ?? progress;
  const [, setResizeTick] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => setResizeTick((t) => t + 1));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0) return;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    const idle =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--wave-idle')
        .trim() || 'rgba(255,255,255,0.22)';
    const bars = peaks.length;
    const barWidth = width / bars;
    for (let i = 0; i < bars; i++) {
      const played = i / bars <= shownProgress;
      const h = Math.max(2, peaks[i] * (height - 6));
      ctx.fillStyle = played ? color : idle;
      const x = i * barWidth;
      ctx.beginPath();
      ctx.roundRect(x + 0.5, (height - h) / 2, Math.max(1, barWidth - 1.5), h, 2);
      ctx.fill();
    }
    // Cursor de reproducción.
    const playX = Math.min(width - 1, Math.max(0, shownProgress * width));
    ctx.fillStyle = color;
    ctx.fillRect(playX, 0, 2, height);
    ctx.beginPath();
    ctx.arc(playX + 1, height / 2, scrubbing ? 6 : 4, 0, Math.PI * 2);
    ctx.fill();
    // Marca de hover con el tiempo al que saltaría.
    if (hover !== null && !scrubbing) {
      const hoverX = hover * width;
      ctx.fillStyle = idle;
      ctx.fillRect(hoverX, 0, 1, height);
    }
  }, [peaks, shownProgress, color, hover, scrubbing]);

  const fractionFromEvent = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  };

  return (
    <div className="waveform-wrap">
      <canvas
        ref={canvasRef}
        className="waveform"
        role="slider"
        aria-label={`Posición en ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shownProgress * 100)}
        aria-valuetext={`${formatDuration(shownProgress * duration)} de ${formatDuration(duration)}`}
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setScrubbing(true);
          setScrubFraction(fractionFromEvent(event));
        }}
        onPointerMove={(event) => {
          const fraction = fractionFromEvent(event);
          setHover(fraction);
          // Solo vista previa: reiniciar el audio en cada movimiento
          // producía cortes; el salto se hace al soltar.
          if (scrubbing) setScrubFraction(fraction);
        }}
        onPointerUp={(event) => {
          if (scrubbing) onSeek(fractionFromEvent(event));
          setScrubbing(false);
          setScrubFraction(null);
        }}
        onPointerCancel={() => {
          setScrubbing(false);
          setScrubFraction(null);
        }}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(event) => {
          const jumps: Record<string, number> = {
            ArrowRight: Math.min(1, progress + 0.05),
            ArrowLeft: Math.max(0, progress - 0.05),
            PageUp: Math.min(1, progress + 0.1),
            PageDown: Math.max(0, progress - 0.1),
            Home: 0,
            End: 1,
          };
          const target = jumps[event.key];
          if (target !== undefined) {
            event.preventDefault();
            onSeek(target);
          }
        }}
      />
      {(scrubFraction ?? hover) !== null && (
        <span
          className="waveform-hover-time"
          style={{ left: `${(scrubFraction ?? hover)! * 100}%` }}
          aria-hidden="true"
        >
          {formatDuration((scrubFraction ?? hover)! * duration)}
        </span>
      )}
    </div>
  );
}

export default function Player({
  result,
  fileName,
}: {
  result: SeparationResult;
  fileName: string;
}) {
  const duration = result.vocals.duration;
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [stems, setStems] = useState<Record<StemId, StemState>>({
    instrumental: { volume: 0.9, muted: false, solo: false },
    vocals: { volume: 0.9, muted: false, solo: false },
  });
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadFraction, setDownloadFraction] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef<Record<StemId, AudioBuffer> | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const gainsRef = useRef<Partial<Record<StemId, GainNode>>>({});
  const startedAtRef = useRef(0);
  const offsetRef = useRef(0);
  const rafRef = useRef(0);

  const peaks = useMemo(
    () => ({
      instrumental: computePeaks(result.instrumental.left, result.instrumental.right),
      vocals: computePeaks(result.vocals.left, result.vocals.right),
    }),
    [result],
  );

  const ensureContext = useCallback(() => {
    if (!ctxRef.current) {
      const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      ctxRef.current = ctx;
      const makeBuffer = (audio: StereoAudio) => {
        const buffer = ctx.createBuffer(2, audio.left.length, SAMPLE_RATE);
        buffer.copyToChannel(audio.left.slice(), 0);
        buffer.copyToChannel(audio.right.slice(), 1);
        return buffer;
      };
      buffersRef.current = {
        instrumental: makeBuffer(result.instrumental),
        vocals: makeBuffer(result.vocals),
      };
    }
    return ctxRef.current;
  }, [result]);

  const effectiveGain = useCallback(
    (id: StemId, state: Record<StemId, StemState>) => {
      const anySolo = state.instrumental.solo || state.vocals.solo;
      if (state[id].muted) return 0;
      if (anySolo && !state[id].solo) return 0;
      return state[id].volume;
    },
    [],
  );

  const stopSources = useCallback(() => {
    for (const source of sourcesRef.current) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        // Ya estaba parado.
      }
      source.disconnect();
    }
    sourcesRef.current = [];
    cancelAnimationFrame(rafRef.current);
  }, []);

  const tick = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const pos = offsetRef.current + (ctx.currentTime - startedAtRef.current);
    if (pos >= duration) {
      setPosition(duration);
      setPlaying(false);
      offsetRef.current = 0;
      stopSources();
      return;
    }
    setPosition(pos);
    rafRef.current = requestAnimationFrame(tick);
  }, [duration, stopSources]);

  const startAt = useCallback(
    async (offset: number) => {
      const ctx = ensureContext();
      await ctx.resume();
      stopSources();
      const buffers = buffersRef.current!;
      const when = ctx.currentTime + 0.05;
      (Object.keys(buffers) as StemId[]).forEach((id) => {
        const source = ctx.createBufferSource();
        source.buffer = buffers[id];
        const gain = ctx.createGain();
        gain.gain.value = effectiveGain(id, stems);
        source.connect(gain).connect(ctx.destination);
        source.start(when, Math.min(offset, Math.max(0, duration - 0.05)));
        sourcesRef.current.push(source);
        gainsRef.current[id] = gain;
      });
      startedAtRef.current = when;
      offsetRef.current = offset;
      setPosition(offset);
      setPlaying(true);
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [duration, effectiveGain, ensureContext, stems, stopSources, tick],
  );

  const pause = useCallback(() => {
    const ctx = ctxRef.current;
    if (ctx) {
      offsetRef.current = Math.min(
        duration,
        offsetRef.current + (ctx.currentTime - startedAtRef.current),
      );
      setPosition(offsetRef.current);
    }
    stopSources();
    setPlaying(false);
  }, [duration, stopSources]);

  useEffect(() => {
    // Aplicar volumen/mute/solo en caliente sobre los nodos activos.
    (Object.keys(stems) as StemId[]).forEach((id) => {
      const gain = gainsRef.current[id];
      if (gain && ctxRef.current) {
        gain.gain.setTargetAtTime(
          effectiveGain(id, stems),
          ctxRef.current.currentTime,
          0.02,
        );
      }
    });
  }, [stems, effectiveGain]);

  useEffect(
    () => () => {
      stopSources();
      void ctxRef.current?.close();
    },
    [stopSources],
  );

  const seek = (fraction: number) => {
    const target = fraction * duration;
    if (playing) {
      void startAt(target);
    } else {
      offsetRef.current = target;
      setPosition(target);
    }
  };

  const updateStem = (id: StemId, patch: Partial<StemState>) => {
    setStems((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const handleDownload = async (id: StemId, format: 'wav' | 'mp3') => {
    const key = `${id}-${format}`;
    setDownloading(key);
    setDownloadFraction(0);
    setDownloadError(null);
    const name = `${baseName(fileName)}-${STEM_META[id].fileSuffix}.${format}`;
    try {
      if (format === 'wav') {
        await downloadWav(result[id], name);
      } else {
        await downloadMp3(result[id], name, setDownloadFraction);
      }
    } catch (error) {
      setDownloadError(
        error instanceof Error ? error.message : 'No se ha podido crear el archivo.',
      );
    } finally {
      setDownloading(null);
    }
  };

  const progress = duration > 0 ? position / duration : 0;

  return (
    <section className="player" aria-label="Reproductor de pistas separadas">
      <div className="player-transport">
        <button
          type="button"
          className="play-button"
          onClick={() => (playing ? pause() : void startAt(offsetRef.current))}
          aria-label={playing ? 'Pausar' : 'Reproducir'}
        >
          {playing ? <Pause size={26} /> : <Play size={26} />}
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={() => seek(0)}
          aria-label="Volver al principio"
        >
          <RotateCcw size={18} />
        </button>
        <span className="player-time">
          {formatDuration(position)} / {formatDuration(duration)}
        </span>
        <span className="player-hint">Pulsa en una onda para saltar a ese punto</span>
      </div>

      {(Object.keys(STEM_META) as StemId[]).map((id) => {
        const meta = STEM_META[id];
        const state = stems[id];
        const Icon = meta.icon;
        const audible = effectiveGain(id, stems) > 0;
        return (
          <article key={id} className={`track ${audible ? '' : 'track-silent'}`}>
            <header className="track-header">
              <span className="track-icon" style={{ color: meta.color }}>
                <Icon size={20} />
              </span>
              <h3>{meta.label}</h3>
              <div className="track-controls">
                <button
                  type="button"
                  className={`chip ${state.solo ? 'chip-active' : ''}`}
                  onClick={() => updateStem(id, { solo: !state.solo })}
                  aria-pressed={state.solo}
                >
                  Solo
                </button>
                <button
                  type="button"
                  className={`chip ${state.muted ? 'chip-active' : ''}`}
                  onClick={() => updateStem(id, { muted: !state.muted })}
                  aria-pressed={state.muted}
                  aria-label={state.muted ? `Activar ${meta.label}` : `Silenciar ${meta.label}`}
                >
                  {state.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={state.volume}
                  onChange={(event) =>
                    updateStem(id, { volume: Number(event.target.value) })
                  }
                  aria-label={`Volumen de ${meta.label}`}
                  className="volume-slider"
                />
              </div>
            </header>
            <Waveform
              peaks={peaks[id]}
              progress={progress}
              color={meta.color}
              onSeek={seek}
              label={meta.label}
              duration={duration}
            />
            <footer className="track-downloads">
              <button
                type="button"
                className="download-button"
                disabled={downloading !== null}
                onClick={() => void handleDownload(id, 'wav')}
              >
                <Download size={16} />
                {downloading === `${id}-wav` ? 'Creando…' : 'Descargar WAV'}
              </button>
              <button
                type="button"
                className="download-button"
                disabled={downloading !== null}
                onClick={() => void handleDownload(id, 'mp3')}
              >
                <Download size={16} />
                {downloading === `${id}-mp3`
                  ? `Creando MP3… ${Math.round(downloadFraction * 100)} %`
                  : 'Descargar MP3 320'}
              </button>
            </footer>
          </article>
        );
      })}
      {downloadError && (
        <p className="error-text" role="alert">
          {downloadError}
        </p>
      )}
    </section>
  );
}
