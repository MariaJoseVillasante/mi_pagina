# Portafolio de María José Villasante

Sitio estático de **mariajosevillasante.cl**, con HTML, SCSS y JavaScript, alojado en GitHub Pages. Las bibliotecas visuales se sirven desde `assets/vendor/`; no se necesita instalar paquetes para ejecutar el sitio. El formulario utiliza FormSubmit y Google Analytics requiere aceptación previa.

## Fuentes y estilos

`assets/scss/main.scss` es el punto de entrada. Importa variables, layouts y secciones mediante `@use`, y al final los ajustes de accesibilidad. **Modificar SCSS, nunca el CSS compilado ni sus mapas.** Las seis páginas de contenido cargan una sola copia de `assets/css/main.min.css`.

| Fuente | Responsabilidad |
| --- | --- |
| `assets/scss/_variables.scss` | Colores y tipografías compartidos mediante variables CSS |
| `assets/scss/layouts/_general.scss` | Reglas generales |
| `assets/scss/layouts/_header.scss`, `_navmenu.scss`, `_footer.scss` | Header, navegación y footer compartidos |
| `assets/scss/layouts/_privacy-consent.scss` | Aviso y controles de preferencias analíticas |
| `assets/scss/layouts/_aos.scss` | Animaciones y contenido utilizable antes de inicializar AOS, también sin JavaScript |
| `assets/scss/layouts/_preloader.scss` | Preloader oculto por defecto; su activación depende de JavaScript |
| `assets/scss/_sections.scss` | Importación y reglas comunes de secciones |
| `assets/scss/sections/_contacto.scss`, `_privacidad.scss` | Formulario y documento de privacidad |
| `assets/scss/sections/_clients-2.scss` | Carrusel de insignias |
| `assets/scss/_accessibility.scss` | Foco visible, estados y desplazamiento bajo la cabecera fija |

Reutilizar los layouts, secciones y variables existentes. No reintroducir `privacy.css`, un navbar exclusivo para privacidad ni otra copia del CSS propio. Los archivos de proveedores en `assets/vendor/` se mantienen separados de esta compilación.

La presentación de la política reutiliza `sections/_privacidad.scss`: índice lateral nativo, tarjeta introductoria y seis apartados numerados. El índice se apila en móvil y funciona sin JavaScript; los estilos incluyen foco, reducción de movimiento e impresión. El ajuste de anclas de `main.js` también respeta reducir movimiento al abrir un enlace directo de la política. Los cambios visuales deben conservar íntegros los textos, enlaces y advertencias aprobados, sin copiar los ejemplos de `referencias-diseno/`.

### Compilar

La compilación existente utiliza **Dart Sass 1.89.2**. Desde la raíz:

```bash
/usr/local/bin/sass --style=compressed assets/scss/main.scss assets/css/main.min.css
```

Genera `assets/css/main.min.css` y `assets/css/main.min.css.map`. El mapa está ignorado por Git; el sitio y sus pruebas funcionan sin conservarlo en el repositorio. En este equipo, `sass` sin ruta encuentra primero un shim de Ruby que falla; también puede utilizarse la instalación existente de Dart Sass con Node.js:

```bash
node /usr/local/lib/node_modules/sass/sass.js --style=compressed assets/scss/main.scss assets/css/main.min.css
```

En otro equipo, localizar primero Dart Sass y comprobar su versión. No se necesita instalar dependencias dentro del proyecto.

## Navegación y accesibilidad

Las seis páginas de contenido comparten la estructura del header, navbar y footer. `privacidad.html` y `thanks.html` adaptan únicamente las rutas a las secciones de la portada. La navegación y las inicializaciones visuales están en `assets/js/main.js`; no mantener una copia `main.min.js` desactualizada. Las bibliotecas opcionales solo se inicializan cuando están disponibles.

El control móvil y el despliegue de Mini Soluciones usan botones nativos con `aria-controls` y `aria-expanded`. El enlace a la sección Mini Soluciones permanece separado del botón que muestra sus enlaces. Enter/Espacio activan los botones; Tab/Shift+Tab recorren los enlaces visibles. Escape cierra el submenú y devuelve el foco al botón antes de cerrar el menú principal. La visibilidad, los estados ARIA y el foco se sincronizan también al cambiar de breakpoint.

`main.js` añade `navmenu-enhanced` después de preparar los controles. Sin JavaScript, la navegación móvil y el submenú quedan visibles en el flujo, con el header estático y los botones sin función ocultos. En `layouts/_aos.scss`, `[data-aos]:not(.aos-init)` restaura visibilidad y eventos de puntero: el contenido no depende de que se ejecute la biblioteca de animaciones. Los cálculos de las mini soluciones sí requieren JavaScript.

Los enlaces del footer cambian al lavanda `#DAB9F8` en hover, con transición de `0.3s`; política y preferencias no se subrayan. Sobre el fondo `#4f2361`, el texto normal tiene contraste **11,47:1**, el hover **7,03:1** y los iconos/bordes sociales semitransparentes **5,15:1**. Se conserva un contorno de foco visible de 3 px. Estos ajustes se limitan al footer; no cambian colores globales.

En `thanks.html`, el mensaje de confirmación es un encabezado y no un botón sin función. Se conservan los enlaces de privacidad, las preferencias y `noindex, follow`; la página queda fuera del sitemap.

## Privacidad y formulario

La primera política pública es la **versión 1**, con fecha de vigencia **15 de noviembre de 2026 (Chile)**. Los números anteriores correspondían a borradores internos no publicados. Esta fecha se incorpora al preparar el despliegue autorizado; la ejecución, el commit y la publicación efectivamente comprobada se registran después en la documentación local. `lastmod` del sitemap representa una modificación, no acredita publicación ni vigencia.

El formulario conserva su `POST` nativo a FormSubmit, sus cuatro campos de contacto y la validación HTML. Incluye una casilla `required`, inicialmente desmarcada, con esta declaración:

> Autorizo a María José Villasante — MJVT Estrategia Digital a tratar los datos que envío exclusivamente para responder mi consulta.

El enlace `/privacidad.html#contacto` está fuera de la etiqueta. Con JavaScript, `setCustomValidity()` muestra «Para enviar tu consulta, debes autorizar el tratamiento de tus datos personales». Marcar limpia inmediatamente el error y desmarcar lo restablece. Sin JavaScript se mantiene `required` y el mensaje nativo del navegador. El botón de envío continúa habilitado para permitir que la validación identifique el campo pendiente. Esta autorización es independiente del consentimiento de Analytics.

Además de los cuatro campos y de `_next`/`_subject`, se envían:

| Campo | Valor |
| --- | --- |
| `autorizacion_contacto` | Declaración literal de la casilla, solo si está marcada |
| `version_autorizacion` | `contacto-v1` |
| `version_politica` | `1` |

`_next` apunta a `https://mariajosevillasante.cl/thanks.html`, sin datos en la URL. El código no añade IP, ubicación, huella del navegador ni fecha del dispositivo. La política describe que el formulario **envía** la declaración y las versiones; las pruebas locales no acreditan su recepción por el proveedor.

La validación de navegador se puede eludir mediante un POST directo o modificando el HTML. Los campos pueden alterarse: no acreditan de manera incontrovertible la identidad del remitente ni su consentimiento. No hay un backend propio ni un registro certificado de autorizaciones. La conservación de consultas descrita en la política es un procedimiento de gestión, no un borrado automático implementado por el sitio. Las bases jurídicas y las condiciones, transferencias y conservación de los proveedores mantienen las validaciones externas pendientes; las pruebas técnicas no las resuelven.

### Google Analytics

`assets/js/google-analytics.js` y `assets/js/privacy-consent.js` implementan consentimiento **básico** para GA4, ID `G-W0ETPFC8LH`:

- Sin una aceptación vigente, no se inserta `gtag.js`, no se configura GA y no se envía un ping de consentimiento. El rechazo permite seguir usando el sitio.
- Aceptar y rechazar tienen el mismo estilo. El aviso es una región no modal en el flujo de `main`: no tapa campos ni bloquea el recorrido de teclado.
- El footer permite modificar preferencias; al cerrar se restituye el foco al control de origen.
- `localStorage`, clave `mjvt-privacy`, guarda únicamente `version`, `analytics`, `savedAt` y `expiresAt`, sin identificador de visitante. Aceptación y rechazo duran **180 días**.
- Al detectar un registro vencido, inválido o de otra versión, se bloquea GA, se elimina el registro y se vuelve a solicitar la elección. Se revisa al abrir, recuperar el foco o volver a la página y, como máximo, cada día mientras está abierta; no hay código ejecutándose con el sitio cerrado. Se sincronizan cambios entre pestañas.
- Si falla el almacenamiento, se respeta la elección en memoria en esa página y se informa de manera visible y accesible de que podría repetirse en otra. Los errores automáticos no quitan el foco del formulario.
- Tras aceptar, se carga y configura el SDK una sola vez. Su `config` genera el `page_view` inicial, sin duplicarlo con un evento manual. No se almacenan eventos propios previos para enviarlos después.
- Publicidad y personalización permanecen denegadas, con Google Signals y señales de personalización desactivados. URL y referencia omiten parámetros y fragmentos. No se configuran eventos con valores del formulario o las calculadoras.
- Las cookies de GA se configuran con 180 días y `cookie_update: false`; el navegador puede acortar su duración. Esto no fija la conservación de datos ya recibidos por Google.

La retirada activa sincrónicamente `ga-disable-G-W0ETPFC8LH` y elimina cookies accesibles `_ga` y `_ga_*`, probando dominios y rutas pertinentes. Si el SDK ya se ejecutó, permanece en memoria hasta la siguiente navegación, con mediciones inhibidas. No se fuerza una recarga que pierda un mensaje en edición ni se pueden recuperar solicitudes iniciadas antes de retirar.

La versión de preferencias de Analytics, actualmente **1**, es independiente de la política y de `contacto-v1`. Incrementar `const version` en `privacy-consent.js` solo cuando un cambio del consentimiento exija una nueva elección; editar la política no debe invalidarlo automáticamente. Los ajustes privados de la cuenta de Google no se determinan mediante este código. Rechazar Analytics no bloquea otros recursos del sitio, como Google Fonts o la API de indicadores.

## Swiper

La distribución local es **Swiper 14.4.0**, obtenida del [paquete oficial](https://registry.npmjs.org/swiper/-/swiper-14.4.0.tgz), con JavaScript, CSS, mapa JavaScript y licencia MIT sin modificar. No se ejecutó `npm install`. Se verificó el SHA-512 contra `dist.integrity` de los [metadatos de la versión](https://registry.npmjs.org/swiper/14.4.0):

```text
sha512-6axnAuBsttFJe0gwsM5tT203/Bts0vcI+FwIX6dqFE4pUFVW6qrdRprNFQVxOYMW7V0S6A/KIqJ6JaPpNN2MCw==
```

Incluye la corrección de [GHSA-hmx5-qpq5-p643](https://github.com/nolimits4web/swiper/security/advisories/GHSA-hmx5-qpq5-p643) y su [variante de parche incompleto](https://github.com/nolimits4web/swiper/issues/8189), corregida en [14.2.0](https://github.com/nolimits4web/swiper/commit/93154fc). La actualización no demuestra que existiera una vía de explotación remota en el sitio, cuya configuración del carrusel es JSON estático.

| Archivo | SHA-256 |
| --- | --- |
| `assets/vendor/swiper/swiper-bundle.min.js` | `2ec62f21a16674b6b3eb3e3509b6307af6b7dc5eb1d48c81708a9e62c4926c7a` |
| `assets/vendor/swiper/swiper-bundle.min.css` | `f8be957d6f58e7a9a77c0d5b60510dc94263af3cd76b9da4305b7b30fc076237` |

El único carrusel activo es Insignias Digitales, `#clients-2` de `index.html`: diez insignias, sin loop/autoplay, velocidad de 600 ms y 2/3/4/6 elementos según los breakpoints 320/480/640/992 px. Se inicializa en `main.js`; los estilos propios están en `sections/_clients-2.scss`. Cinco páginas cargan el bundle local y su CSS; privacidad no lo carga.

Swiper 12 sustituyó flechas por SVG y retiró la distribución LESS/SCSS del proveedor; el carrusel no utiliza esas flechas ni fuentes. La versión 14 requiere Chrome/Edge 110+, Firefox 110+ y Safari/iOS 16.4+. No se añadieron polyfills y la emulación móvil en Chrome no acredita Safari ni equipos físicos.

La paginación conserva la activación de Swiper. Una sola escucha en `main.js` cancela únicamente el desplazamiento predeterminado de Espacio en sus bullets no nativos con `role="button"`; no genera un clic adicional. Enter/Espacio activan una vez, mantienen el foco y no desplazan la página; Espacio fuera de esos controles conserva su comportamiento normal.

## Repositorio, documentación local y publicación

El código fuente, `tests/`, `README.md` y los archivos necesarios para Pages se mantienen en GitHub. `AGENTS.md`, `docs/` y `.DS_Store` son **solo locales**, están ignorados y no son necesarios para servir el sitio. Los archivos de continuidad e historial legal se conservan en esas rutas locales; no estarán disponibles en un clon nuevo. Codex puede leerlos en este equipo mientras se mantengan sus copias. La versión anterior íntegra de este README se conserva localmente en `docs/README-antes-separacion-2026-11-15.md`.

Retirar un archivo con `git rm --cached` conserva su copia local, pero no lo borra de los commits anteriores. **`.gitignore` no es un control de acceso ni un respaldo**: cualquier archivo publicado anteriormente permanece accesible en el historial público y en copias existentes. No se reescribe el historial. Los documentos solo locales requieren un respaldo privado independiente y su actualización después de cambios importantes; no forman parte de un clon del repositorio.

La responsable confirmó la configuración de Pages: **Deploy from a branch → `master` → `/ (root)`**. La [ejecución pública revisada del 4 de noviembre de 2026](https://github.com/MariaJoseVillasante/mi_pagina/actions/runs/41924598595) terminó correctamente mediante el workflow de Pages y **Build with Jekyll**. La configuración privada del panel se conoce por esa confirmación, no por acceso de Codex a Settings.

`_config.yml` utiliza el mecanismo existente de Jekyll para excluir del sitio generado `tests/`, `README.md`, `AGENTS.md`, `docs/`, las fuentes SCSS, el mapa CSS propio y archivos locales, temporales o de herramientas. El código fuente y las pruebas continúan disponibles en el repositorio; `assets/vendor/` y los recursos necesarios para ejecutar el sitio se conservan en la publicación. No se añade un workflow ni se cambia la fuente de despliegue. No añadir `.nojekyll`: impediría aplicar estas exclusiones. La comprobación local del artefacto se describe abajo; cada publicación debe comprobar también las rutas realmente servidas.

Los scripts de privacidad llevan `data-cfasync="false"` antes de `src` como precaución de compatibilidad con Rocket Loader; este atributo no acredita que esté activo. No hay Workers, backend ni `_headers` que Pages deba aplicar. Si se activa un proxy, analítica adicional o transformación externa, repetir las comprobaciones de consentimiento, duplicación y recursos servidos.

## Pruebas reproducibles

Con Node.js 18 o posterior, sin instalar paquetes:

```bash
node tests/privacy.test.cjs
node tests/swiper.test.cjs
node --check assets/js/google-analytics.js
node --check assets/js/privacy-consent.js
node --check assets/js/main.js
git -c core.whitespace=cr-at-eol diff --check
```

La opción de espacios de Git respeta los finales CRLF existentes, por ejemplo en `thanks.html`. Las pruebas públicas de Node comprueban el contrato del formulario, las versiones independientes, el bloqueo/aceptación/retirada de GA, permisos publicitarios, URLs, cookies, almacenamiento, caducidad, foco e integración HTML/SCSS. El historial privado se audita adicionalmente si está presente; su ausencia en un clon nuevo no debe impedir las pruebas del código público. Las pruebas de Swiper comprueban versión, opciones legítimas y resistencia al advisory original y su variante en VM aisladas con marcadores inocuos.

### Chrome

Se utiliza Chrome/Chromium ya instalado y DevTools Protocol, sin descargar navegadores ni añadir bibliotecas. El script busca rutas de macOS/Linux; `CHROME_PATH` permite indicar otra. Ejecutar las baterías por separado:

```bash
node tests/privacy-browser.cjs --screenshots
node tests/privacy-browser.cjs --contact-only --screenshots
node tests/privacy-browser.cjs --policy-only --screenshots
node tests/privacy-browser.cjs --navigation-only --screenshots
node tests/privacy-browser.cjs --swiper-only --screenshots
node tests/privacy-browser.cjs --real-ga --screenshots
```

El script abre un servidor local y un perfil temporal, y los cierra al finalizar. Las capturas se guardan fuera del repositorio en un directorio temporal; `MJVT_SCREENSHOTS` permite elegir otro destino. La batería de Swiper añade `swiper-layout.json` con medidas comparables.

- Contacto a 320, 390 y 1280 px, con/sin JavaScript: casilla inicialmente desmarcada, validación por clic/Enter/`requestSubmit()`, mensaje exacto, limpieza/restauración, foco, etiqueta y enlace independiente. Los POST ficticios se interceptan antes de salir a la red y se comprueban sus nueve campos.
- Política a los tres anchos, con/sin JavaScript: contenido y enlaces, índice/teclado/anclas, contraste, impresión completa y movimiento reducido. Con capturas se genera también un PDF temporal para revisión.
- Privacidad: ausencia de carga previa y tras rechazo en seis páginas, activación única, retirada/cookies, errores de almacenamiento, caducidad/versiones, sincronización y recuperación de foco. El aviso abierto no tapa los controles.
- Navegación y footer: teclado, Enter/Espacio, Escape, estados ARIA, foco de elementos visibles, mouse/toque emulado, resize, navegación sin JavaScript y contraste en normal/hover/foco a los tres anchos.
- Mini soluciones: humo de cálculo de proteínas, recetas y conversión UF, con API económica simulada y analíticas rechazadas; no certifica todos los cálculos ni la disponibilidad del proveedor.
- Swiper: diez insignias, diseño, clic/Enter/Espacio sin scroll ni duplicados, Tab/Shift+Tab, arrastre/toque emulado y resize por sus breakpoints.

La ejecución normal simula proveedores y respuestas externas. `--real-ga` descarga el SDK real **solo tras aceptar**, manteniendo interceptadas todas las mediciones. Ningún modo envía formularios reales ni acredita recepción de correos, reCAPTCHA, informes de GA o conservación en proveedores. Las pruebas con Chrome no sustituyen lectores de pantalla, zoom, Safari/Firefox ni teléfonos físicos. Los resultados históricos detallados se conservan en la documentación local; las nuevas ejecuciones deben distinguirse de esos antecedentes.

### Comprobación técnica del diseño antes de publicar — 15 de noviembre de 2026

- **31/31 pruebas de privacidad y 5/5 de Swiper aprobadas.** En una copia sin documentación interna: **30 aprobadas y una omitida** (solo la auditoría del archivo local), y **5/5 de Swiper**. Los contratos públicos de política, formulario y Analytics se comprueban en ambos casos.
- Dart Sass **1.89.2** compiló el diseño de la política. Se conservaron literalmente los 35 bloques jurídicos originales, sus cinco enlaces y advertencias. El CSS fuera del módulo de privacidad y los scripts de Analytics/consentimiento permanecen idénticos.
- Pasó la batería completa de Chrome `--screenshots` a **320, 390 y 1280 px**: política con/sin JavaScript, índice y teclado, contraste AA, impresión y reducción de movimiento; formulario, navegación/footer, preferencias, caducidad/retirada y mini soluciones. Los enlaces directos respetaron reducir movimiento a 320 y 1280 px. El PDF de cuatro páginas contiene todo el texto original. POST ficticios y mediciones interceptados; sin envíos reales ni excepciones JavaScript. En esta revisión el proveedor analítico fue simulado; no se repitió la descarga del SDK real.
- Pasó también `--swiper-only --screenshots` a los tres anchos: diseño, clic/Enter/Espacio sin scroll ni duplicados, foco, arrastre/toque emulado y resize. Capturas de política y carrusel revisadas.
- Sintaxis, espacios, JSON-LD, XML del sitemap y mapa de Sass aprobados. Jekyll no está instalado localmente y no se generó un artefacto completo: queda por comprobar la aplicación efectiva de las exclusiones tras un despliegue autorizado. Estos resultados corresponden a la revisión del diseño anterior a la autorización de publicación y a la incorporación de la fecha de vigencia.

### Comprobación final previa al primer despliegue — 15 de noviembre de 2026

- **31/31 pruebas de privacidad y 5/5 de Swiper aprobadas** con la fecha de vigencia incorporada. La comparación con el diseño aprobado conserva literalmente los otros 34 bloques, sus enlaces y advertencias. No se alteraron estilos ni funcionalidades en esta preparación.
- Pasó nuevamente `node tests/privacy-browser.cjs --real-ga --screenshots` a **320, 390 y 1280 px**: política con/sin JavaScript, teclado/índice, formulario y versiones, navegación/footer, preferencias, caducidad, almacenamiento y retirada. El SDK real se cargó una sola vez tras aceptar; se comprobó un único `page_view`, cookies de 180 días y bloqueo tras revocar. Todos los POST y mediciones se interceptaron, sin envíos reales ni excepciones JavaScript.
- Se generó un sitio de **182 archivos con Jekyll 3.10.0**, instalado temporalmente fuera del proyecto, sin dependencias añadidas al repositorio. Las exclusiones se aplicaron; los seis HTML y nueve recursos esenciales generados coinciden byte a byte con sus fuentes. Esta comprobación local no sustituye verificar el despliegue de Pages y las URLs públicas.
- Se revisaron los archivos elegibles para el commit: sin documentación privada ni coincidencias en la búsqueda de patrones de secretos. La revisión del índice distingue los CRLF existentes de espacios finales y una línea vacía residual, conservados para no alterar el diseño aprobado; son detalles de formato sin efecto funcional. Los registros de publicación efectiva y sus comprobaciones se mantienen en la documentación local.

### Comprobación manual

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Abrir `http://127.0.0.1:8000/`. Este servidor sirve el árbol local sin aplicar las exclusiones de Pages; utilizarlo solo para desarrollo local. El almacenamiento de localhost es independiente del dominio público.

En Chrome DevTools, borrar datos del origen y activar **Preserve log** y **Disable cache**. Filtrar `gtag/js`, `collect`, `googletagmanager` y `google-analytics`. Antes de elegir y después de rechazar no debe aparecer SDK ni medición. Al aceptar, revisar carga única, eventos, URL/referencia sin parámetros y ausencia de valores del formulario. Una comprobación manual sin interceptar la red puede enviar mediciones reales: usar un entorno de prueba o interceptarlas.

En **Application**, revisar `mjvt-privacy` y cookies `_ga`/`_ga_W0ETPFC8LH`; no basta buscar `Set-Cookie`, porque GA escribe mediante JavaScript. Retirar consentimiento desde el footer, comprobar su eliminación y ausencia de nuevas mediciones, recargar y repetir cambios entre pestañas. Probar teclado, foco, anchos pequeños y tecnologías de asistencia. No enviar formularios reales automáticamente.

Tras una publicación autorizada, verificar versión/fecha de la política, versiones del formulario, enlaces y preferencias, navegación/footer, bloqueo previo de Analytics, sitemap y recursos realmente servidos. Las revisiones jurídicas y las condiciones de proveedores continúan siendo una comprobación separada.
