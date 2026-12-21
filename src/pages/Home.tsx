import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  FileAudio,
  HardDriveDownload,
  Mic,
  Scissors,
  Trash2,
  Music2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import Player from '../components/Player';
import {
  clampTrim,
  computePeaks,
  decodeAudioFile,
  describeEstimate,
  detectDevice,
  hasHardwareWebGpu,
  formatBytes,
  formatDuration,
  sliceAudio,
  type StereoAudio,
  type TrimRange,
} from '../lib/audio';
import { MODELS, type ModeId } from '../lib/models';
import {
  cancelSeparation,
  clearModelCache,
  hasPartialModel,
  isModelCached,
  prefetchModel,
  runSeparation,
  type SeparationResult,
} from '../lib/separate';

type Phase =
  | 'idle'
  | 'decoding'
  | 'ready'
  | 'downloading-model'
  | 'separating'
  | 'done'
  | 'error';

interface FileMeta {
  name: string;
  size: number;
}

function TrimSelector({
  audio,
  trim,
  onChange,
  disabled,
}: {
  audio: StereoAudio;
  trim: TrimRange;
  onChange: (trim: TrimRange) => void;
  disabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peaks = useMemo(
    () => computePeaks(audio.left, audio.right, 220),
    [audio],
  );
  const duration = audio.duration;
  const startFraction = trim.start / duration;
  const endFraction = trim.end / duration;
  const isFull = trim.start <= 0.01 && trim.end >= duration - 0.01;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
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
      const barWidth = width / peaks.length;
      for (let i = 0; i < peaks.length; i++) {
        const fraction = i / peaks.length;
        const selected = fraction >= startFraction && fraction <= endFraction;
        const h = Math.max(2, peaks[i] * (height - 6));
        ctx.fillStyle = selected ? '#a78bfa' : idle;
        ctx.beginPath();
        ctx.roundRect(i * barWidth + 0.5, (height - h) / 2, Math.max(1, barWidth - 1.5), h, 2);
        ctx.fill();
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    const themeObserver = new MutationObserver(draw);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
    };
  }, [peaks, startFraction, endFraction]);

  const setStart = (value: number) =>
    onChange(clampTrim(duration, value <= 0.05 ? 0 : value, trim.end));
  const setEnd = (value: number) =>
    // Cerca del final se ajusta a la duración exacta: con step, el máximo
    // del deslizador puede quedar por debajo y recortar la cola.
    onChange(clampTrim(duration, trim.start, value >= duration - 0.05 ? duration : value));

  return (
    <section className="trim-card" aria-label="Recorte previo opcional">
      <div className="trim-header">
        <span className="trim-title">
          <Scissors size={17} /> Recorte previo
        </span>
        <span className="trim-range">
          {isFull
            ? `Canción completa · ${formatDuration(duration)}`
            : `${formatDuration(trim.start)} – ${formatDuration(trim.end)} · ${formatDuration(trim.end - trim.start)} de ${formatDuration(duration)}`}
        </span>
      </div>
      <canvas ref={canvasRef} className="trim-wave" aria-hidden="true" />
      <div className="trim-sliders">
        <label>
          Inicio {formatDuration(trim.start)}
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={trim.start}
            disabled={disabled}
            onChange={(event) => setStart(Number(event.target.value))}
            aria-label="Inicio del recorte"
          />
        </label>
        <label>
          Fin {formatDuration(trim.end)}
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={trim.end}
            disabled={disabled}
            onChange={(event) => setEnd(Number(event.target.value))}
            aria-label="Fin del recorte"
          />
        </label>
      </div>
      <div className="trim-presets">
        <button type="button" className="chip" disabled={disabled}
          onClick={() => onChange({ start: 0, end: duration })}>
          Completa
        </button>
        <button type="button" className="chip" disabled={disabled}
          onClick={() => onChange(clampTrim(duration, 0, 30))}>
          Primeros 30 s
        </button>
        <button type="button" className="chip" disabled={disabled}
          onClick={() => onChange(clampTrim(duration, 0, 60))}>
          Primer minuto
        </button>
        <span className="trim-hint">
          Separar un fragmento tarda mucho menos; ideal para probar.
        </span>
      </div>
    </section>
  );
}

export default function Home() {
  const [mode, setMode] = useState<ModeId>('karaoke');
  const [phase, setPhase] = useState<Phase>('idle');
  const [audio, setAudio] = useState<StereoAudio | null>(null);
  const [fileMeta, setFileMeta] = useState<FileMeta | null>(null);
  const [result, setResult] = useState<SeparationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [modelCached, setModelCached] = useState<boolean | null>(null);
  const [modelProgress, setModelProgress] = useState(0);
  const [chunkProgress, setChunkProgress] = useState({ done: 0, total: 1 });
  const [provider, setProvider] = useState<'webgpu' | 'wasm' | null>(null);
  const [providerDetail, setProviderDetail] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [trim, setTrim] = useState<TrimRange>({ start: 0, end: 0 });
  const [notice, setNotice] = useState<string | null>(null);
  const [partialModel, setPartialModel] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const generationRef = useRef(0);
  const startedAtRef = useRef(0);
  const chunkStartedAtRef = useRef(0);
  const [chunkElapsed, setChunkElapsed] = useState(0);

  const [device, setDevice] = useState(detectDevice);
  useEffect(() => {
    // 'gpu' en navigator no basta: en Chrome para Linux WebGPU suele venir
    // desactivado o con adaptador por software. La estimación debe decir
    // la verdad antes de empezar.
    if (device === 'webgpu') {
      hasHardwareWebGpu().then((real) => {
        if (!real) setDevice('cpu');
      });
    }
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const busy =
    phase === 'decoding' || phase === 'downloading-model' || phase === 'separating';

  useEffect(() => {
    // Soltar un archivo fuera de la zona de arrastre no debe sacar al
    // usuario de la app (el navegador abriría el archivo y se perderían
    // las pistas separadas).
    const prevent = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  useEffect(() => {
    if (!busy && phase !== 'done') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, phase]);

  useEffect(() => {
    let alive = true;
    setModelCached(null);
    void isModelCached(mode).then((cached) => {
      if (alive) setModelCached(cached);
    });
    void hasPartialModel(mode).then((partial) => {
      if (alive) setPartialModel(partial);
    });
    return () => {
      alive = false;
    };
  }, [mode, phase]);

  useEffect(() => {
    if (phase !== 'separating' && phase !== 'downloading-model') return;
    const timer = setInterval(() => {
      setElapsed((Date.now() - startedAtRef.current) / 1000);
      if (chunkStartedAtRef.current > 0) {
        setChunkElapsed((Date.now() - chunkStartedAtRef.current) / 1000);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [phase]);

  const handleFile = async (file: File) => {
    const generation = ++generationRef.current;
    setPhase('decoding');
    setError(null);
    setResult(null);
    try {
      const decoded = await decodeAudioFile(file);
      if (generation !== generationRef.current) return;
      setAudio(decoded);
      setTrim({ start: 0, end: decoded.duration });
      setNotice(null);
      setFileMeta({ name: file.name, size: file.size });
      setPhase('ready');
    } catch (err) {
      if (generation !== generationRef.current) return;
      setError(err instanceof Error ? err.message : 'No se ha podido leer el archivo.');
      setPhase('error');
    }
  };

  const startSeparation = async () => {
    if (!audio) return;
    const generation = ++generationRef.current;
    setError(null);
    setResult(null);
    setNotice(null);
    setModelProgress(0);
    setChunkProgress({ done: 0, total: 1 });
    setProvider(null);
    setProviderDetail(null);
    setElapsed(0);
    setChunkElapsed(0);
    chunkStartedAtRef.current = 0;
    startedAtRef.current = Date.now();
    setPhase(modelCached ? 'separating' : 'downloading-model');
    try {
      const separation = await runSeparation(mode, sliceAudio(audio, trim), {
        onModelProgress: (loaded, total, fromCache) => {
          if (generation !== generationRef.current) return;
          setModelProgress(total > 0 ? loaded / total : 0);
          if (!fromCache && loaded < total) setPhase('downloading-model');
          else setPhase('separating');
        },
        onChunkProgress: (done, total, usedProvider, detail) => {
          if (generation !== generationRef.current) return;
          if (chunkStartedAtRef.current === 0) {
            chunkStartedAtRef.current = Date.now();
          }
          setPhase('separating');
          setChunkProgress({ done, total });
          setProvider(usedProvider);
          setProviderDetail(detail ?? null);
        },
      });
      if (generation !== generationRef.current) return;
      setResult(separation);
      setProvider(separation.provider);
      setProviderDetail(separation.providerDetail ?? null);
      setPhase('done');
    } catch (err) {
      if (generation !== generationRef.current) return;
      setError(
        err instanceof Error ? err.message : 'Ha ocurrido un error al separar la canción.',
      );
      setPhase('error');
    }
  };

  const cancel = () => {
    generationRef.current++;
    const wasDownloading = phase === 'downloading-model';
    cancelSeparation();
    setPhase(audio ? 'ready' : 'idle');
    if (wasDownloading) {
      setNotice(
        'Descarga cancelada. Lo descargado queda guardado y se reanudará donde iba.',
      );
      setPartialModel(true);
    }
  };

  const clearModels = async () => {
    await clearModelCache();
    setConfirmClear(false);
    setModelCached(false);
    setPartialModel(false);
    setNotice('Modelos guardados borrados de este navegador.');
  };

  const reset = () => {
    generationRef.current++;
    cancelSeparation();
    setAudio(null);
    setNotice(null);
    setFileMeta(null);
    setResult(null);
    setError(null);
    setPhase('idle');
    if (inputRef.current) inputRef.current.value = '';
  };

  const chunkFraction =
    chunkProgress.total > 0 ? chunkProgress.done / chunkProgress.total : 0;
  // La ETA se mide desde el primer trozo, sin la descarga del modelo ni
  // la creación de la sesión, que la inflaban la primera vez.
  const etaSeconds =
    chunkProgress.done > 1 && chunkFraction < 1 && chunkElapsed > 0
      ? (chunkElapsed / chunkFraction) * (1 - chunkFraction)
      : null;

  return (
    <main className="home">
      <section className="hero">
        <p className="hero-kicker">
          <Sparkles size={16} /> Gratis, sin registro y sin subir tu canción
        </p>
        <h1>
          Separa la voz
          <br />
          <span className="hero-gradient">de la música</span>
        </h1>
        <p className="hero-subtitle">
          Karaoke instrumental o acapella en unos minutos, con un modelo de IA que
          se ejecuta entero en tu navegador. Tu archivo nunca sale de tu equipo.
        </p>
        <p className="hero-privacy">
          <ShieldCheck size={17} />
          Procesamiento 100 % local: ni servidores, ni cuentas, ni límites de uso.
        </p>
      </section>

      <section className="mode-selector" aria-label="Elige el modo de separación">
        <button
          type="button"
          className={`mode-card ${mode === 'karaoke' ? 'mode-active-karaoke' : ''}`}
          onClick={() => setMode('karaoke')}
          disabled={busy}
          aria-pressed={mode === 'karaoke'}
        >
          <span className="mode-icon mode-icon-karaoke">
            <Music2 size={26} />
          </span>
          <span className="mode-title">Karaoke</span>
          <span className="mode-text">
            Quédate con la música y canta tú encima. Ideal para practicar o grabar
            tu versión.
          </span>
        </button>
        <button
          type="button"
          className={`mode-card ${mode === 'acapella' ? 'mode-active-acapella' : ''}`}
          onClick={() => setMode('acapella')}
          disabled={busy}
          aria-pressed={mode === 'acapella'}
        >
          <span className="mode-icon mode-icon-acapella">
            <Mic size={26} />
          </span>
          <span className="mode-title">Acapella</span>
          <span className="mode-text">
            Quédate solo con la voz. Perfecto para remezclas, muestras y estudiar
            cómo canta.
          </span>
        </button>
      </section>
      <p className="mode-note">
        En ambos modos obtienes las dos pistas: la que elige el modelo y la otra
        por resta exacta.
      </p>

      {!audio && (
        <section
          className={`dropzone ${dragging ? 'dropzone-dragging' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) void handleFile(file);
          }}
        >
          <span className="dropzone-icon">
            <Upload size={30} />
          </span>
          <p className="dropzone-title">
            {phase === 'decoding' ? 'Leyendo tu canción…' : 'Arrastra tu canción aquí'}
          </p>
          <p className="dropzone-text">MP3, WAV, FLAC, OGG o M4A · hasta 15 minutos</p>
          <button
            type="button"
            className="primary-button"
            disabled={phase === 'decoding'}
            onClick={() => inputRef.current?.click()}
          >
            Elegir archivo
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.opus"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void handleFile(file);
            }}
          />
        </section>
      )}

      {audio && fileMeta && (
        <section className="song-card">
          <span className="song-icon">
            <FileAudio size={24} />
          </span>
          <div className="song-meta">
            <p className="song-name">{fileMeta.name}</p>
            <p className="song-details">
              {formatDuration(audio.duration)} · {formatBytes(fileMeta.size)} ·{' '}
              {describeEstimate(Math.max(1, trim.end - trim.start), device)}
            </p>
            {modelCached === false && phase !== 'done' && (
              <p className="song-model-note">
                <HardDriveDownload size={15} />
                La primera vez se descarga el modelo de {MODELS[mode].label} (unos{' '}
                {formatBytes(MODELS[mode].approxBytes)}); después queda guardado en
                tu navegador.
              </p>
            )}
            {partialModel && modelCached === false && phase !== 'done' && (
              <p className="song-model-note">
                <HardDriveDownload size={15} />
                Hay una descarga del modelo a medias guardada: se reanudará
                donde iba, no empieza de cero.
              </p>
            )}
            {notice && phase !== 'done' && <p className="song-notice">{notice}</p>}
            {device === 'mobile' && phase !== 'done' && (
              <p className="song-model-note">
                En móvil o tableta puede tardar bastante y gastar batería. Si
                puedes, usa un ordenador.
              </p>
            )}
          </div>
          {!busy && (
            <button type="button" className="icon-button" onClick={reset} aria-label="Quitar canción">
              <X size={18} />
            </button>
          )}
        </section>
      )}

      {audio && phase !== 'done' && (
        <TrimSelector audio={audio} trim={trim} onChange={setTrim} disabled={busy} />
      )}

      {audio && (phase === 'ready' || phase === 'error') && (
        <>
          <button
            type="button"
            className="primary-button primary-large"
            onClick={() => void startSeparation()}
            onMouseEnter={() => prefetchModel(mode)}
            onFocus={() => prefetchModel(mode)}
          >
            <AudioLines size={20} />
            Separar en modo {MODELS[mode].label}
            {trim.end - trim.start < audio.duration - 0.01 &&
              ` (${formatDuration(trim.end - trim.start)})`}
          </button>
          {(modelCached || partialModel) && (
            <div className="model-cache-row">
              {confirmClear ? (
                <>
                  <span>¿Borrar los modelos guardados en este navegador?</span>
                  <button type="button" className="chip chip-active" onClick={() => void clearModels()}>
                    Sí, borrar
                  </button>
                  <button type="button" className="chip" onClick={() => setConfirmClear(false)}>
                    No
                  </button>
                </>
              ) : (
                <button type="button" className="chip" onClick={() => setConfirmClear(true)}>
                  <Trash2 size={14} /> Borrar modelos guardados
                </button>
              )}
            </div>
          )}
        </>
      )}

      {(phase === 'downloading-model' || phase === 'separating') && (
        <section className="progress-card" aria-live="polite">
          {phase === 'downloading-model' ? (
            <>
              <p className="progress-title">
                Descargando el modelo de {MODELS[mode].label}…{' '}
                {Math.round(modelProgress * 100)} %
              </p>
              <div className="progress-bar">
                <div
                  className="progress-fill progress-fill-model"
                  style={{ width: `${modelProgress * 100}%` }}
                />
              </div>
              <p className="progress-text">
                Solo ocurre la primera vez con cada modo. Si cancelas, lo
                descargado se guarda y la próxima vez se reanuda donde iba. Tu
                canción no se sube a ningún sitio.
              </p>
            </>
          ) : (
            <>
              <p className="progress-title">
                Separando tu canción… {Math.round(chunkFraction * 100)} %
              </p>
              <div className="progress-bar">
                <div
                  className="progress-fill"
                  style={{ width: `${chunkFraction * 100}%` }}
                />
              </div>
              <p className="progress-text">
                Trozo {chunkProgress.done} de {chunkProgress.total}
                {provider === 'webgpu' && ' · usando la tarjeta gráfica (WebGPU)'}
                {provider === 'wasm' &&
                  ` · usando el procesador (WASM)${providerDetail ? `: ${providerDetail}` : ''}`}
                {elapsed > 2 && ` · ${formatDuration(elapsed)} transcurridos`}
                {etaSeconds !== null && ` · quedan unos ${formatDuration(etaSeconds)}`}
              </p>
              <p className="progress-text">
                No cierres esta pestaña. Todo el cálculo ocurre en tu equipo.
              </p>
            </>
          )}
          <button type="button" className="ghost-button" onClick={cancel}>
            Cancelar
          </button>
        </section>
      )}

      {error && (
        <p className="error-card" role="alert">
          {error}
        </p>
      )}

      {phase === 'done' && result && fileMeta && (
        <>
          <p className="done-note">
            <CheckCircle2 size={18} />
            Separación terminada
            {provider === 'webgpu' ? ' con WebGPU' : ' con el procesador'}
            {provider === 'wasm' && providerDetail ? ` (${providerDetail})` : ''} en{' '}
            {formatDuration(elapsed)}. Escucha cada pista, ajusta volúmenes y
            descarga la que quieras.
          </p>
          <Player result={result} fileName={fileMeta.name} />
          <div className="done-actions">
            <button type="button" className="ghost-button" onClick={reset}>
              Separar otra canción
            </button>
          </div>
        </>
      )}

      <section className="how">
        <h2>Cómo funciona</h2>
        <ol>
          <li>
            <strong>Elige modo y canción.</strong> Karaoke para quedarte con la
            música, acapella para quedarte con la voz.
          </li>
          <li>
            <strong>Tu navegador hace el trabajo.</strong> Un modelo MDX-Net de
            Ultimate Vocal Remover analiza la canción trozo a trozo en tu equipo,
            con la tarjeta gráfica si está disponible.
          </li>
          <li>
            <strong>Escucha y descarga.</strong> Las dos pistas sincronizadas, con
            volumen, solo y silencio por pista, en WAV o MP3 a 320 kbps.
          </li>
        </ol>
        <p className="how-note">
          La calidad depende de la mezcla original: las canciones con mucha
          reverberación o coros pegados a la música son las más difíciles de
          separar. Úsalo solo con canciones que tengas derecho a procesar.
        </p>
      </section>
    </main>
  );
}
