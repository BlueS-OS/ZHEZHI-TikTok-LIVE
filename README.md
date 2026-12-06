# ZHEZHI · asistente de chat para TikTok, Twitch y Kick

Un estudio local para seguir el chat en vivo, anunciar eventos con voz y crear alertas personalizadas para tus directos en TikTok, Twitch o Kick.

**Chat en vivo · Voz · Alertas · Overlay · Moderación**

Identidad visual inspirada en [Zhezhi2Uploader](https://github.com/BlueS-OS/Zhezhi2Uploader): su sello 折 y su paleta de tinta, malaquita y bermellón, adaptados a un panel oscuro.

Zhezhi muestra comentarios y eventos del directo, anuncia seguidores y suscripciones y lee el chat en voz alta. El asistente funciona en tu PC; no modifica TikTok LIVE Studio. La conexión de lectura de TikTok usa `tiktok-live-connector`, una integración no oficial que puede dejar de funcionar si TikTok cambia su servicio. Twitch se lee por su chat IRC y Kick por su canal en tiempo real; los eventos de las tres plataformas alimentan el mismo panel, la voz, las alertas y el overlay.

## Empezar en Windows

1. Descarga el proyecto con **Code → Download ZIP** en GitHub y extrae la carpeta. Instala [Node.js 20 o posterior](https://nodejs.org/) si aún no lo tienes.
2. Dentro de la carpeta extraída, haz doble clic en **Iniciar Zhezhi.bat**. Si faltan dependencias, las instalará automáticamente (necesitas Internet la primera vez); si ya están, abrirá Zhezhi directamente. También puedes usar **Instalar Zhezhi.bat**: comprueba lo que falta y abre Zhezhi al terminar. No ejecutes el instalador durante un directo.
3. El panel estará en <http://127.0.0.1:5180/>. También puedes iniciar con `node server.js` si ya instalaste las dependencias.
4. Introduce tu usuario de TikTok en **Conexión** (sin `@`) y pulsa **Conectar** cuando estés en directo. Si no estás en vivo, utiliza **Modo demo** para comprobar las alertas y la voz.
   Si sale «No pude encontrar el Room ID», comprueba que `https://www.tiktok.com/@TUUSUARIO/live` se abre en una ventana privada mientras transmites. Si se abre, espera un minuto e inténtalo de nuevo: TikTok puede limitar las consultas de la integración no oficial. Si ya conoces el **Room ID numérico**, puedes introducirlo en Conexión para omitir esa búsqueda; no confundas el Room ID con tu usuario.
   Si aparece un error de firma, pulsa **Diagnosticar conexión** después del intento fallido. Mostrará si este proceso puede acceder a TikTok y a Euler Stream, además del tipo y código del último error, sin exponer tus cookies ni claves. Reinicia Zhezhi tras actualizar sus archivos para que aparezca esta opción.
5. En **Voz**, deja activado **Escuchar también en este panel** para escuchar los mensajes en tu PC. Pulsa **Probar voz**; si el navegador bloquea el audio, haz clic en la página y vuelve a probar. Puedes cambiar el motor a **Windows (local)** si la voz Edge no está disponible.
   Si tienes **VoiceStudio** instalado, ábrelo primero, espera a que cargue su API local y elige **VoiceStudio (local, opcional)** en Motor. Pulsa **Detectar voces de VoiceStudio**, selecciona un perfil o deja la voz predeterminada y usa **Probar voz**. El puerto habitual es `3900`; `tts-1` usa el motor activo de VoiceStudio. Puedes elegir el idioma de pronunciación (sin traducir los mensajes) y ajustar las pasadas de refinamiento entre 16 y 64 (16 por defecto); solo los motores compatibles aplican estos ajustes, y más pasadas pueden retrasar la voz en directo. Debes tener un modelo de voz instalado en VoiceStudio; Zhezhi no descarga modelos automáticamente. Si VoiceStudio falla, se usará la voz de Windows.
   Los audios de voz en `cache/tts` son temporales: Zhezhi revisa la carpeta cada minuto, borra los archivos de más de 10 minutos y limita la caché a 30 archivos o 12 MB. Conserva al menos 2 minutos para que el panel y el overlay terminen de reproducirlos; durante ese margen puede superar los límites temporalmente. No afecta a los audios personalizados de `data/alerts`.
6. En LIVE Studio, habilita la captura de audio del escritorio si quieres que los espectadores oigan a Zhezhi. Si tu versión permite añadir una página web como fuente, puedes copiar la URL del apartado **Overlay**. No captures el audio del panel y del overlay a la vez para evitar duplicados.

### Twitch y Kick

En **Conexión** puedes añadir también un canal de Twitch y otro de Kick. Cada plataforma tiene su propia tarjeta, su estado y su botón de conexión, y puedes mantener varias conectadas a la vez: el chat, la voz, las alertas, el overlay y los contadores funcionan igual que con TikTok. Las respuestas sugeridas indican la plataforma de origen y se envían por el chat correspondiente.

- **Twitch:** escribe el canal sin `@` (o pega su URL) y pulsa **Conectar**. El chat se lee de forma anónima. Para que Zhezhi pueda responder, guarda en **Ajustes → Twitch** el usuario de una cuenta bot y un token OAuth con el permiso `chat:edit`; sin ellos, las respuestas se quedan en sugerencia.
- **Kick:** escribe el canal sin `@` (o pega su URL) y pulsa **Conectar**. Zhezhi usa el chat en tiempo real de Kick y, si no recibe credenciales, lee el historial como respaldo. Para responder, guarda en **Ajustes → Kick** un token de la API con el permiso `chat:write`; sin él, las respuestas se quedan en sugerencia.
- Las casillas **Conectar solo al arrancar** de cada tarjeta permiten recuperar la conexión al abrir Zhezhi. Los tokens se guardan en `config.json`, nunca se muestran en el panel ni se incluyen en la exportación de ajustes.

### Retos creativos: dibuja o modela con tu chat

El menú del panel agrupa las herramientas en **En directo**, **Estudio e interacción**, **Asistente** y **Sistema**. En **Overlay**, usa los apartados **Fuentes y vista previa**, **Diseño y metas**, **Contenido y pruebas**, **Interacción** y **Audio y vídeo** para trabajar sin ver todos los ajustes a la vez. El panel recuerda el último apartado; las fuentes individuales se despliegan bajo la URL principal.

En **Retos creativos**, escoge Dibujo o Blender, una inspiración (Fantasía, WuWa o Cozy) y entre 1 y 180 minutos. Pulsa **Generar y abrir votación** para mostrar dos propuestas originales; no descarga recursos ni necesita IA o conexión con Blender.

El chat de TikTok, Twitch y Kick puede votar con `!a` o `!b`: un voto por usuario y plataforma, con posibilidad de cambiarlo. Los comentarios ocultos no cuentan. Mientras esta votación está abierta, esos comandos no activan la votación habitual ni sus acciones de Minecraft. La pausa general de Zhezhi suspende la recepción de votos; el tiempo del reto tiene su propio botón de pausa.

Pulsa **Elegir más votado** (si hay empate, elige A o B manualmente) y después **Iniciar / continuar**. El temporizador admite pausa y continúa correctamente si recargas el panel. Copia la URL de la sección a una fuente de navegador en OBS o LIVE Studio: `http://127.0.0.1:5180/creative.html` (800 × 500 recomendado). Muestra propuestas, votos, reto elegido y tiempo, sin audio; al limpiar el reto queda invisible.

Los retos y votos viven en memoria: se pierden al cerrar Zhezhi, pero no al reiniciar los contadores o conectar una plataforma. Generar otro reto reemplaza el anterior, previa confirmación. Esta primera versión no incluye historial, imágenes ni sorpresas a mitad del reto.

### Audios opcionales de seguidores, regalos y «me gusta»

En **Overlay → Audios para seguidores, regalos y me gusta**, carga por separado un MP3 o WAV (máximo 12 MB) para cada evento. Activa **Audios personalizados** para que suenen en el panel y el overlay; puedes desactivar cada tipo o ajustar el volumen. Los botones **Escuchar** prueban el archivo aunque la opción esté desactivada; **Seguidor**, **Regalo** y **Me gusta** en Pruebas simulan el evento completo. Los archivos quedan en `data/alerts` en tu PC. Los «me gusta» tienen su propia alerta visual y sonido, como máximo una vez cada 8 segundos para no saturar el directo.

La función está desactivada por defecto. **No sustituye la lectura con voz**: Zhezhi seguirá anunciando seguidores y regalos si **Voz → Anunciar seguidores, subs y regalos** está activado. Si capturas panel y overlay al mismo tiempo, los sonidos se oirán duplicados; usa solo una fuente de audio.

Para ver solo los avisos en pantalla, usa la URL **Solo alertas**. Para ver subtítulos sin chat ni alertas, usa **Solo subtítulos de voz**. Las respuestas al chat son sugerencias por defecto; para enviar mensajes automáticamente necesitas configurar las credenciales indicadas en **Ajustes**. No compartas `config.json`, pues puede contener claves o cookies.

En **Voz → Cuándo hablar** puedes activar por separado la lectura de quien da «me gusta» y la bienvenida «Bienvenido, nombre» al entrar. Ambas opciones vienen apagadas y anuncian como máximo una persona de cada tipo cada 8 segundos para evitar retrasos. **Overlay → Contador de «me gusta»** da una URL independiente y sin audio para añadir como otra fuente de navegador en OBS; muestra el total en tiempo real y el último nombre anunciado. Para ver nombres en las entradas del chat, activa **Mostrar entradas al directo** y actualiza la fuente del overlay en OBS después del directo.

**Overlay → Top me gusta y donadores** ofrece una fuente con ambas tablas y enlaces para cada tabla por separado. Muestran hasta cinco personas con nombre, avatar, posición y su total; el top de donadores suma **diamantes de regalos**, no dinero real. Las tablas se actualizan en vivo, no reproducen sonido y se reinician al comenzar una nueva conexión. El top de likes cuenta los likes de cada persona a partir de los eventos recibidos por esta versión: no asigna el total histórico de la sala a nadie ni recupera eventos pasados.

**Aspecto de los overlays:** en Overlay puedes personalizar acentos y texto, activar un brillo suave y escoger el fondo de las tarjetas: predeterminado, transparente o un color sólido. El modo transparente también quita el relleno de las filas y placas interiores. La fuente de navegador permanece transparente fuera de las tarjetas para no cubrir el juego. Se aplica a alertas, chat, subtítulos, me gusta, metas y tops; en el chat cada nombre conserva su color por usuario y los mensajes son blancos. Los colores originales se conservan por defecto.

**Vídeos personalizados:** opcionalmente carga un MP4 o WebM (hasta 30 MB) para seguidores, regalos o «me gusta». Puedes conservar los audios por separado y la voz; el vídeo se muestra en el overlay hasta ocho segundos, con su propio sonido activado por defecto y una casilla para silenciarlo. Si configuras también un MP3/WAV para el mismo evento, ambos sonarán. El chroma verde o azul se procesa localmente y funciona mejor con iluminación uniforme; prueba el resultado en el panel antes de usarlo en el directo. Si no activas los vídeos, el overlay mantiene el comportamiento anterior.

**Acciones de espectadores:** en Overlay puedes activar de forma independiente una lluvia de corazones cada cierto número de likes, una celebración para regalos a partir de un mínimo de diamantes y una votación por comentarios `!a` / `!b` (nombres de opciones editables). Cada usuario identificado tiene un voto y puede cambiarlo; los comentarios ocultos no votan. Las animaciones por likes y regalos tienen un enfriamiento de ocho segundos por tipo; el sonido adicional es opcional y viene apagado. La votación se reinicia con la sesión y todas las acciones vienen desactivadas por defecto. Zhezhi no ejecuta programas externos: las únicas acciones dentro de un juego son las del puente opcional de Minecraft, que solo actúa en un mundo individual con el mod instalado.

**Prueba con Minecraft Java:** hay puentes Fabric separados para [`1.16.1`](minecraft-1.16.1/README.md) y [`26.3`](minecraft-26.3/README.md), probados en copias de instancias y mundos de Prism. El catálogo incluye más de 40 mobs; cada regla puede generar hasta 20 mobs por evento (hasta 5 si son jefes), con un máximo total de 20 por evento y consulta y enfriamiento editable. La conexión es opcional, solo para un mundo individual; viene desactivada en instalaciones nuevas y no se instala ni ejecuta automáticamente.

El editor también permite TNT encendida y cristales del End (manual o detonación automática), con un límite independiente de 20 por evento y consulta. Son destructivos, empiezan apagados y solo deben probarse en copias de mundos.

Si el puerto 5180 está ocupado, cierra las otras ventanas de Zhezhi antes de volver a abrirlo. El programa no abre una segunda copia en otro puerto para evitar que el navegador quede conectado a una versión anterior.
