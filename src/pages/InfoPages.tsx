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
      <h2>Todo ocurre en tu equipo</h2>
      <p>
        No hay servidor de separación ni cuentas: tu canción nunca se sube a
        ningún sitio. La primera vez que usas cada modo, tu navegador descarga
        el modelo de inteligencia artificial (unos 67 MB) y lo guarda en su
        caché; a partir de ahí, la separación se calcula en tu tarjeta gráfica
        (WebGPU) o en tu procesador (WebAssembly), trozo a trozo, sin límites
        de uso ni marcas de agua.
      </p>
      <h2>El modelo</h2>
      <p>
        La separación usa los modelos MDX-Net de{' '}
        <a href="https://github.com/Anjok07/ultimatevocalremovergui">
          Ultimate Vocal Remover
        </a>{' '}
        (UVR-MDX-NET Inst HQ 3 para karaoke y UVR-MDX-NET Voc FT para
        acapella), ejecutados con ONNX Runtime Web. El crédito completo está en
        la página de <a href="/licencia/">licencia</a>.
      </p>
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
      <h2>Sin cuentas ni seguimiento</h2>
      <p>
        No hay registro, ni cookies propias, ni analítica de uso en esta
        aplicación. El alojamiento web puede registrar accesos técnicos
        habituales (dirección IP, navegador y página solicitada) como parte de
        su funcionamiento.
      </p>
      <h2>Responsable y contacto</h2>
      <p>
        Responsable: Aitor Sánchez Gutiérrez. Para cualquier duda sobre
        privacidad o para ejercer tus derechos de acceso, rectificación,
        supresión, oposición, limitación y portabilidad, puedes escribir desde{' '}
        <a href="https://aitorsanchez.pages.dev/contacto/">la página de contacto</a>.
        Como no se recogen datos personales en la aplicación, en la práctica no
        hay datos tuyos que consultar o borrar.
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
