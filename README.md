# SeparAitor

Separa la voz y la música de una canción directamente en el navegador:
modo **Karaoke** (instrumental) y modo **Acapella** (solo voz). En ambos
modos se obtienen las dos pistas sincronizadas, con volumen, solo y
silencio por pista, y descarga en WAV y MP3 a 320 kbps.

- **Sin servidor de separación**: la canción nunca sale del equipo del visitante.
- **Sin cuentas ni claves**: todo funciona con cuentas gratuitas y sin APIs de pago.
- **Modelo**: MDX-Net de [Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui)
  (UVR-MDX-NET Inst HQ 3 y UVR-MDX-NET Voc FT, licencia MIT con crédito a UVR
  y sus desarrolladores, Anjok07 y aufr33) ejecutado con ONNX Runtime Web:
  WebGPU si está disponible y WASM multihilo en reserva.
- Solo se descarga el modelo del modo que se usa (unos 67 MB la primera vez)
  y queda guardado en la caché del navegador. Cada descarga se verifica
  por tamaño exacto y SHA-256 del archivo oficial (los espejos son de
  terceros); si no coincide, se prueba la URL de reserva. La descarga se
  precarga al acercarse al botón de separar (no en táctil ni con ahorro
  de datos), se puede cancelar y se reanuda donde iba (Range HTTP,
  verificado contra Hugging Face, parcial guardado por fragmentos); hay
  botón para borrar los
  modelos guardados.
- Recorte previo opcional con forma de onda y atajos (completa, 30 s, 1 min),
  tema claro/oscuro según el sistema con botón de cambio, y reproductor con
  ondas vivas (cursor, arrastre para buscar y tiempo al pasar el ratón).

## Desarrollo

```bash
npm install
npm run dev        # servidor de desarrollo con COOP/COEP
npm test           # tests (DSP, audio, configuración)
npm run build      # comprobación de tipos + build en dist/
npm run preview    # previsualizar el build
```

## Despliegue

No hay variables de entorno obligatorias. La única opcional es
`VITE_ORT_WASM_URL` (ver `.env.example`).

La app está desplegada en https://separaitor.vercel.app/ y ese es el
dominio usado en canonical, Open Graph, `robots.txt`, `sitemap.xml` y
`security.txt`. Si algún día cambia el dominio, hay que sustituirlo en
esos mismos archivos.

### Cloudflare Pages (recomendado)

1. Sube el proyecto a un repositorio de GitHub.
2. En Cloudflare: **Workers & Pages → Create → Pages → Connect to Git** y
   elige el repositorio.
3. Configuración de build: comando `npm run build`, directorio de salida
   `dist`. Sin variables de entorno.
4. Despliega. Las cabeceras COOP/COEP y la CSP salen de `public/_headers`
   (imprescindibles para que el WASM de reserva use varios hilos). El COEP
   es `credentialless`, no `require-corp`: el script de seguimiento del
   dashboard no envía cabecera CORP y `require-corp` lo bloquearía en
   silencio, sin registrar visitas.

Ojo con el límite de Cloudflare Pages de **25 MiB por archivo**: por eso ni
los modelos (67 MB) ni el motor ONNX Runtime en `.wasm` (29 MB) van en el
despliegue. El motor se sirve desde jsDelivr fijado a la versión del paquete
npm (`onnxruntime-web@1.31.1`) y los modelos desde Hugging Face (abajo). El
cargador `.mjs` del motor sí va en el despliegue, en `dist/ort/`, porque los
hilos WASM necesitan un script del mismo origen.

### Vercel

1. Importa el repositorio en Vercel; detecta Vite automáticamente
   (build `npm run build`, salida `dist`).
2. Sin variables de entorno obligatorias. Las cabeceras salen de
   `vercel.json`.
3. Opcional: para autoalojar también el motor `.wasm` en vez de usar
   jsDelivr, define la variable de entorno de build
   `VITE_ORT_WASM_URL=/ort/ort-wasm-simd-threaded.asyncify.wasm` y vuelve a
   desplegar; el build copiará el `.wasm` a `dist/ort/`.

## Los modelos en Hugging Face

Por defecto la app descarga los modelos de un espejo público ya existente
(`Politrees/UVR_resources`, con dos espejos de reserva). Funciona sin hacer
nada, pero si quieres que dependan de tu cuenta —recomendado a medio plazo—:

1. Crea una cuenta gratuita en [huggingface.co](https://huggingface.co) si
   no la tienes.
2. **New → Model**, nombre por ejemplo `separaitor-modelos`, visibilidad
   **Public** (la app descarga sin token; un repo privado no serviría).
3. Descarga los dos modelos oficiales desde la release
   `all_public_uvr_models` de
   [TRvlvr/model_repo](https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models):
   `UVR-MDX-NET-Inst_HQ_3.onnx` y `UVR-MDX-NET-Voc_FT.onnx`.
4. Súbelos a tu repositorio (botón **Files → Add file → Upload files**; son
   67 MB cada uno, Hugging Face los guarda con LFS automáticamente).
5. En el README del repositorio deja el crédito a Ultimate Vocal Remover y
   sus desarrolladores (Anjok07 y aufr33), como pide su licencia MIT.
6. Cambia las URL en `src/lib/models.ts` por
   `https://huggingface.co/TU_USUARIO/separaitor-modelos/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx`
   y la equivalente de `Voc_FT`, dejando los espejos actuales como reserva.
   Si cambias de dominio de descarga, añade el origen a la CSP en
   `public/_headers` y `vercel.json` (los tests comprueban que las
   cabeceras permiten los orígenes usados).

Alternativa de reserva sin Hugging Face: GitHub Releases también sirve los
`.onnx` con CORS abierto
(`https://github.com/TU_USUARIO/TU_REPO/releases/download/v1/UVR-MDX-NET-Inst_HQ_3.onnx`),
añadiendo `https://github.com` y `https://*.githubusercontent.com` a la CSP.

## Cómo está hecho

- `src/lib/dsp.ts` — FFT de radix mixto (6144 = 2¹¹·3, 7680 = 2⁹·3·5),
  STFT/iSTFT estéreo empaquetada y troceado con solape del 25 % y unión
  overlap-add sin costuras. Parámetros por modelo: Inst HQ 3 usa
  `n_fft=6144`, Voc FT usa `n_fft=7680`; ambos hop 1024, `dim_f=3072`,
  `dim_t=256`, con compensación de ganancia 1,022 / 1,021.
- `src/worker/separator.worker.ts` — ONNX Runtime Web en un Web Worker:
  primero WebGPU, reserva WASM multihilo con COOP/COEP. La pista no elegida
  es la resta exacta de la original, así que voz + música = canción.
- `src/lib/separate.ts` — descarga del modelo con progreso, reservas y
  caché en la Cache API del navegador.
- `src/components/Player.tsx` — reproductor con las dos pistas
  sincronizadas, formas de onda, volumen/mute/solo y descargas.
- MP3 a 320 kbps con lamejs (LGPL-3.0) en su propio worker; WAV PCM 16 bits
  propio.

## Límites conocidos

- Canciones de hasta 15 minutos (memoria del navegador).
- En móvil o tableta la separación puede tardar varios minutos; la interfaz
  avisa antes de empezar con una estimación según el dispositivo.
- La calidad depende de la mezcla original, como en cualquier separador.
- Sin conexión la primera vez no hay modelo que descargar; después queda en
  caché, pero la página sigue necesitando cargar el motor desde jsDelivr
  salvo que se autoaloje en Vercel con `VITE_ORT_WASM_URL`.

## Licencia

Código bajo licencia MIT (ver `LICENSE`). Los modelos son de Ultimate Vocal
Remover y sus desarrolladores (Anjok07 y aufr33), también MIT, con el
crédito completo en la página `/licencia/` de la app.
