import {
  AudioLines,
  Cpu,
  Download,
  Gauge,
  Mic,
  Music2,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';

export function AcercaDe() {
  return (
    <main className="info-page">
      <h1>Acerca de SeparAitor</h1>
      <p>
        SeparAitor separa la voz y la música de una canción directamente en tu
        navegador: modo karaoke para quedarte con el instrumental y modo
        acapella para quedarte solo con la voz. En ambos casos obtienes las dos
        pistas, sincronizadas, con descarga en WAV y MP3 a 320 kbps.
      </p>
      <img
        className="about-image"
        src="/og-image.png"
        alt="SeparAitor: separa la voz de la música, karaoke o acapella, gratis y sin subir tu canción"
        width={1200}
        height={630}
        loading="lazy"
      />

      <h2>Características</h2>
      <div className="feature-grid">
        <div className="feature-card">
          <Music2 size={22} />
          <h3>Modo Karaoke</h3>
          <p>
            Instrumental limpio para cantar encima, practicar o grabar tu
            versión, con la voz disponible como guía.
          </p>
        </div>
        <div className="feature-card">
          <Mic size={22} />
          <h3>Modo Acapella</h3>
          <p>
            Solo la voz, para remezclas, muestras o estudiar cómo canta el
            artista, con la música como referencia.
          </p>
        </div>
        <div className="feature-card">
          <ShieldCheck size={22} />
          <h3>100 % local</h3>
          <p>
            Tu canción nunca se sube a ningún servidor. Sin cuentas, sin
            registro, sin límites de uso ni marcas de agua.
          </p>
        </div>
        <div className="feature-card">
          <SlidersHorizontal size={22} />
          <h3>Reproductor sincronizado</h3>
          <p>
            Las dos pistas suenan a la vez con formas de onda, volumen, solo y
            silencio por pista para comparar al instante.
          </p>
        </div>
        <div className="feature-card">
          <Download size={22} />
          <h3>Descarga WAV y MP3</h3>
          <p>
            Cada pista en WAV sin pérdida o en MP3 a 320 kbps, generado en tu
            equipo en el momento de descargar.
          </p>
        </div>
        <div className="feature-card">
          <Gauge size={22} />
          <h3>Progreso real</h3>
          <p>
            Estimación antes de empezar según tu equipo, avance trozo a trozo
            con tiempo restante y cancelación cuando quieras.
          </p>
        </div>
      </div>

      <h2>Cómo funciona</h2>
      <ol className="steps-list">
        <li>
          <strong>Eliges modo, canción y recorte.</strong> Karaoke o acapella,
          un archivo de audio de hasta 15 minutos (MP3, WAV, FLAC, OGG, M4A…)
          y, si quieres, solo un fragmento para probar en segundos.
        </li>
        <li>
          <strong>Tu navegador descarga el modelo</strong> de inteligencia
          artificial de ese modo (unos 67 MB) la primera vez y lo guarda en su
          caché. Tu canción no sale de tu equipo en ningún momento.
        </li>
        <li>
          <strong>La separación se calcula en tu equipo</strong>, trozo a
          trozo con solape para que no se noten costuras: con tu tarjeta
          gráfica si WebGPU está disponible o con tu procesador en caso
          contrario. La app te dice cuál está usando y, si no puede usar la
          gráfica, el motivo.
        </li>
        <li>
          <strong>Escuchas y descargas.</strong> La pista que predice el
          modelo y la otra, obtenida por resta exacta de la original, quedan
          en el reproductor sincronizado listas para descargar.
        </li>
      </ol>

      <h2>Stack tecnológico</h2>
      <ul className="stack-list">
        <li>
          <AudioLines size={18} />
          <span>
            <strong>Modelos MDX-Net de Ultimate Vocal Remover</strong>{' '}
            (UVR-MDX-NET Inst HQ 3 y UVR-MDX-NET Voc FT), en formato ONNX,
            descargados desde Hugging Face y cacheados en el navegador.
          </span>
        </li>
        <li>
          <Cpu size={18} />
          <span>
            <strong>ONNX Runtime Web</strong> en un Web Worker: WebGPU con
            adaptador real y reserva WebAssembly multihilo con aislamiento
            COOP/COEP. La interfaz nunca se congela.
          </span>
        </li>
        <li>
          <SlidersHorizontal size={18} />
          <span>
            <strong>DSP propio en TypeScript</strong>: FFT de radix mixto,
            STFT/iSTFT estéreo y unión de trozos con solape del 25 % sin
            costuras. Sin bibliotecas de audio externas para separar.
          </span>
        </li>
        <li>
          <Music2 size={18} />
          <span>
            <strong>React 19 + Vite + TypeScript</strong>, iconos Lucide y CSS
            propio. MP3 a 320 kbps con lamejs en su propio worker; WAV
            generado directamente.
          </span>
        </li>
        <li>
          <ShieldCheck size={18} />
          <span>
            <strong>Hosting estático gratuito</strong> (Cloudflare Pages o
            Vercel), sin backend, sin base de datos y sin claves de API. El
            crédito completo a UVR está en la página de{' '}
            <a href="/licencia/">licencia</a>.
          </span>
        </li>
      </ul>

      <h2>Qué esperar de la calidad</h2>
      <p>
        El resultado depende mucho de la mezcla original. En canciones con la
        voz clara y centrada, la separación suele ser muy limpia; con mucha
        reverberación, coros o efectos pegados a la música pueden quedar
        restos de una pista en la otra. Es la naturaleza de esta tecnología,
        también en los servicios de pago.
      </p>
      <h2>Autor</h2>
      <p>
        SeparAitor es una herramienta gratuita de Aitor Sánchez Gutiérrez,
        parte de su colección de aplicaciones web en{' '}
        <a href="https://aitorhub.vercel.app/">Aitor Hub</a>. Puedes leer sus
        reflexiones sobre sociedad y tecnología en{' '}
        <a href="https://aitorsanchez.pages.dev/">su blog</a> o escribirle desde{' '}
        <a href="https://aitorsanchez.pages.dev/contacto/">contacto</a>.
      </p>
      <p>
        Usa la herramienta solo con canciones que tengas derecho a procesar.
        Separar una pista no concede ningún derecho sobre la obra original.
      </p>
    </main>
  );
}

export function Privacidad() {
  return (
    <main className="info-page">
      <h1>Privacidad</h1>
      <p>
        SeparAitor está diseñada para que tu música no salga de tu equipo. Esta
        página explica, sin letra pequeña, qué ocurre con tus datos.
      </p>
      <h2>Tu canción</h2>
      <p>
        El archivo que eliges se lee y se procesa únicamente en tu navegador.
        No se sube a ningún servidor, no se guarda en ninguna base de datos y
        desaparece de la memoria cuando cierras o recargas la pestaña. Las
        pistas separadas se generan también en tu equipo y solo se descargan
        si tú pulsas el botón de descarga.
      </p>
      <h2>Qué se descarga</h2>
      <p>
        Para funcionar, tu navegador descarga dos cosas la primera vez que
        usas cada modo: el modelo de separación (unos 67 MB) desde un espejo
        público de Hugging Face, y el motor de ejecución ONNX Runtime desde el
        CDN de jsDelivr. Como en cualquier descarga web, esos servicios ven tu
        dirección IP y el archivo solicitado, pero nunca tu canción ni su
        nombre. El modelo queda guardado en la caché de tu navegador para no
        descargarlo de nuevo; puedes borrarlo limpiando los datos del sitio.
      </p>
      <h2>Sin cuentas; conteo de visitas propio</h2>
      <p>
        No hay registro ni cookies de publicidad o de terceros. La aplicación
        incluye un pequeño script propio de conteo de visitas, alojado en la
        infraestructura del autor (Cloudflare), que registra datos técnicos
        de la visita —página, navegador y ubicación aproximada derivada de la
        dirección IP— para saber cuánto se usa la herramienta. Ese script
        nunca ve tu canción, su nombre ni las pistas separadas: el audio no
        sale de tu navegador. El alojamiento web también puede registrar
        accesos técnicos habituales como parte de su funcionamiento.
      </p>
      <h2>Responsable y contacto</h2>
      <p>
        Responsable: Aitor Sánchez Gutiérrez. Para cualquier duda sobre
        privacidad o para ejercer tus derechos de acceso, rectificación,
        supresión, oposición, limitación y portabilidad, puedes escribir desde{' '}
        <a href="https://aitorsanchez.pages.dev/contacto/">la página de contacto</a>.
        Los datos de visita son técnicos y agregados; no se usan para
        identificarte ni se ceden a terceros con fines comerciales.
      </p>
      <p>Última actualización: diciembre de 2026.</p>
    </main>
  );
}

export function Licencia() {
  return (
    <main className="info-page">
      <h1>Licencia y créditos</h1>
      <h2>Esta aplicación</h2>
      <p>
        El código de SeparAitor es de Aitor Sánchez Gutiérrez y se publica bajo
        licencia MIT. El texto completo está en el archivo LICENSE del proyecto.
      </p>
      <h2>Modelos de separación (crédito obligatorio)</h2>
      <p>
        Los modelos UVR-MDX-NET Inst HQ 3 y UVR-MDX-NET Voc FT son obra de{' '}
        <strong>Ultimate Vocal Remover (UVR)</strong> y sus desarrolladores,{' '}
        <strong>Anjok07 y aufr33</strong>, y se utilizan bajo licencia MIT, que
        pide dar crédito a UVR y a sus desarrolladores al usar sus modelos.
        Este es ese crédito: gracias por publicar estos modelos para que
        cualquiera pueda construir herramientas como esta.
      </p>
      <p>
        Proyecto original:{' '}
        <a href="https://github.com/Anjok07/ultimatevocalremovergui">
          github.com/Anjok07/ultimatevocalremovergui
        </a>
        . La arquitectura MDX-Net es de KUIELab (Kim y colaboradores).
      </p>
      <pre className="license-text">{`MIT License

Copyright (c) Ultimate Vocal Remover and its developers (Anjok07, aufr33)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`}</pre>
      <h2>Componentes de terceros</h2>
      <ul>
        <li>
          <strong>ONNX Runtime Web</strong> (Microsoft, licencia MIT): ejecuta el
          modelo en tu navegador.
        </li>
        <li>
          <strong>lamejs</strong> (licencia LGPL-3.0): codifica la descarga en
          MP3. Se usa sin modificar, como biblioteca independiente.
        </li>
        <li>
          <strong>Lucide</strong> (licencia ISC): los iconos de la interfaz.
        </li>
        <li>
          <strong>React</strong> (Meta, licencia MIT): la interfaz de usuario.
        </li>
      </ul>
      <h2>Tu música</h2>
      <p>
        La licencia de la herramienta no concede ningún derecho sobre las
        canciones que proceses. Úsala solo con material que tengas derecho a
        utilizar.
      </p>
    </main>
  );
}
