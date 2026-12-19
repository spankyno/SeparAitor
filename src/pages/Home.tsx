import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  FileAudio,
  HardDriveDownload,
  Mic,
  Music2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import Player from '../components/Player';
import {
  decodeAudioFile,
  describeEstimate,
  detectDevice,
  hasHardwareWebGpu,
  formatBytes,
  formatDuration,
  type StereoAudio,
} from '../lib/audio';
import { MODELS, type ModeId } from '../lib/models';
import {
  cancelSeparation,
  isModelCached,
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
  const inputRef = useRef<HTMLInputElement>(null);
  const generationRef = useRef(0);
  const startedAtRef = useRef(0);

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
    let alive = true;
    setModelCached(null);
    void isModelCached(mode).then((cached) => {
      if (alive) setModelCached(cached);
    });
    return () => {
      alive = false;
    };
  }, [mode, phase]);

  useEffect(() => {
    if (phase !== 'separating' && phase !== 'downloading-model') return;
    const timer = setInterval(() => {
      setElapsed((Date.now() - startedAtRef.current) / 1000);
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
    setModelProgress(0);
    setChunkProgress({ done: 0, total: 1 });
    setProvider(null);
    setProviderDetail(null);
    setElapsed(0);
    startedAtRef.current = Date.now();
    setPhase(modelCached ? 'separating' : 'downloading-model');
    try {
      const separation = await runSeparation(mode, audio, {
        onModelProgress: (loaded, total, fromCache) => {
          if (generation !== generationRef.current) return;
          setModelProgress(total > 0 ? loaded / total : 0);
          if (!fromCache && loaded < total) setPhase('downloading-model');
          else setPhase('separating');
        },
        onChunkProgress: (done, total, usedProvider, detail) => {
          if (generation !== generationRef.current) return;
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
    cancelSeparation();
    setPhase(audio ? 'ready' : 'idle');
  };

  const reset = () => {
    generationRef.current++;
    cancelSeparation();
    setAudio(null);
    setFileMeta(null);
    setResult(null);
    setError(null);
    setPhase('idle');
    if (inputRef.current) inputRef.current.value = '';
  };

  const chunkFraction =
    chunkProgress.total > 0 ? chunkProgress.done / chunkProgress.total : 0;
  const etaSeconds =
    chunkProgress.done > 1 && chunkFraction < 1
      ? (elapsed / chunkFraction) * (1 - chunkFraction)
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
              {describeEstimate(audio.duration, device)}
            </p>
            {modelCached === false && phase !== 'done' && (
              <p className="song-model-note">
                <HardDriveDownload size={15} />
                La primera vez se descarga el modelo de {MODELS[mode].label} (unos{' '}
                {formatBytes(MODELS[mode].approxBytes)}); después queda guardado en
                tu navegador.
              </p>
            )}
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

      {audio && (phase === 'ready' || phase === 'error') && (
        <button type="button" className="primary-button primary-large" onClick={() => void startSeparation()}>
          <AudioLines size={20} />
          Separar en modo {MODELS[mode].label}
        </button>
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
                Solo ocurre la primera vez con cada modo. Tu canción no se sube a
                ningún sitio.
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
