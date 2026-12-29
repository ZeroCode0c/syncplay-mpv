# syncplay-mpv

[English](README.md) · **Español**

![Node.js 24](https://img.shields.io/badge/node-24-339933) ![mpv](https://img.shields.io/badge/player-mpv-691f69) ![Licencia: MIT](https://img.shields.io/badge/license-MIT-blue)

**Ved algo juntos desde mpv: cada miembro reproduce su propia copia del archivo, un invitado se une
solo con un enlace, y el miembro que mejor mantiene la sincronía pasa a ser la referencia de tiempo.**

`syncplay-mpv` es el cliente mpv de *Hybrid SyncPlay*, un modo que un fork personal de
[Jellyfin](https://jellyfin.org) añade a SyncPlay (rama `hybrid-syncplay` del servidor y del cliente web).

- **Trae tu propio archivo**: reproduce un archivo local en mpv en lugar del stream del servidor; el
  servidor comprueba que es el mismo contenido (hash rápido, o alineación de audio si es otra edición).
- **Invitados sin cuenta**: `syncplay-mpv join <enlace> <archivo>` crea un usuario temporal que solo
  existe mientras dura la invitación. No se guarda nada en tu equipo.
- **Líder elegido**: el servidor elige como referencia de tiempo al miembro con mejor conexión y
  reproductor; los clientes mpv puntúan alto (búsqueda precisa, cambios de velocidad suaves).
- **Reproductor nativo**: el control de velocidad de mpv (con `scaletempo2`) hace las correcciones
  pequeñas; pausar o saltar en mpv pausa o salta a todo el grupo.

> [!WARNING]
> **Experimental.** Este cliente necesita un servidor Jellyfin y un jellyfin-web compilados desde el
> fork de Hybrid SyncPlay ([servidor](https://github.com/ZeroCode0c/jellyfin/tree/hybrid-syncplay),
> [web](https://github.com/ZeroCode0c/jellyfin-web/tree/hybrid-syncplay)); con un Jellyfin normal no
> hace nada. Se probó de principio a fin en una sola máquina contra el servidor del fork: dos
> clientes mpv (un usuario con cuenta y un invitado con una copia recortada y recodificada del
> archivo), alineación por audio, elección y relevo del líder, reenvío de pausas y saltos, y un
> invitado en el navegador. No se ha probado por internet, con películas reales ni con más de tres
> miembros.

## Requisitos

- Node.js 24
- mpv (probado con 0.42) y ffmpeg/ffprobe en el `PATH`
- Un servidor Jellyfin con el fork de Hybrid SyncPlay
- Para compilar: una copia del fork de jellyfin-web (aporta el núcleo de sincronía compartido)

## Instalación

```sh
git clone https://github.com/ZeroCode0c/syncplay-mpv.git
git clone --branch hybrid-syncplay https://github.com/ZeroCode0c/jellyfin-web.git   # junto a syncplay-mpv
cd syncplay-mpv
npm ci
npm run build
npm link            # opcional: pone syncplay-mpv en tu PATH
```

La compilación lo junta todo en un único archivo, `dist/syncplay-mpv.mjs`. Si la copia de
jellyfin-web está en otro sitio, apunta `SYNCPLAY_SHARED_DIR` a su carpeta `src/plugins/syncPlay/shared`.

## Uso

Como invitado (alguien te mandó un enlace de invitación):

```sh
syncplay-mpv join 'https://media.example.org/web/#/syncplay/join?invite=TOKEN' --name Ana pelicula.mkv
```

Como usuario del servidor:

```sh
syncplay-mpv login --server https://media.example.org --user ana
syncplay-mpv create --hybrid "Noche de cine" --item ID_ITEM --invite pelicula.mkv
syncplay-mpv invite                       # otro enlace para el último grupo (desde otra terminal)
syncplay-mpv list
syncplay-mpv join --group ID_GRUPO        # sin archivo: stream del servidor
```

| Comando | Qué hace |
|---|---|
| `join <enlace> [--name N] <archivo>` | Se une como invitado efímero con tu propio archivo (el archivo es obligatorio). |
| `login --server URL --user U` | Inicia sesión; la contraseña se pide sin eco o se lee de `SYNCPLAY_MPV_PASSWORD`. |
| `logout` | Revoca y olvida el token guardado. |
| `create --hybrid NOMBRE [--item ID] [--invite] [<archivo>]` | Crea un grupo híbrido, opcionalmente pone un elemento en su cola e imprime un enlace de invitación. |
| `join --group ID [<archivo>]` | Se une a un grupo con tu usuario. |
| `invite [--group ID] [--expires-minutes N] [--max-uses N]` | Imprime un enlace absoluto de invitado (stdout) para el grupo indicado o el último. |
| `list` | Lista los grupos de SyncPlay (separados por tabuladores). |
| `lang [CÓDIGO \| --reset]` | Muestra, cambia u olvida el idioma de la interfaz. |

Opciones de todos los comandos: `--mpv-args "ARGS"` (repetible; lo que va después de `--` también va
a mpv), `--mpv RUTA`, `-v/--verbose`, `--no-lang-prompt`, `-h/--help`, `-V/--version`.

En mpv, reproducir/pausar y saltar actúan sobre todo el grupo. Teclas extra:

| Tecla | Acción |
|---|---|
| `Alt+Izq` / `Alt+Der` | Desfase manual −/+ 100 ms |
| `Alt+Abajo` / `Alt+Arriba` | Desfase manual −/+ 1 s |
| `Alt+0` | Quitar el desfase manual |
| `Alt+s` | Estado del grupo: líder, miembros, estado de la fuente, tu diferencia |

Cuando pulsas reproducir, mpv se queda en pausa hasta que el grupo arranca en un instante común.

## Desde una sala web

Una sala de Hybrid SyncPlay en el navegador tiene un botón **Watch in mpv**. Abre un enlace
`syncplay-mpv://join?group=…&item=…`, que este cliente atiende una vez registrado en el
escritorio:

```sh
sh scripts/install-url-handler.sh            # por usuario, sin root
sh scripts/install-url-handler.sh --remove    # deshacer
```

No hay que escribirle nada a este cliente: la sala le pide al servidor una **invitación de
entrega** —un solo uso, diez minutos— y el enlace la lleva. Al canjearla, este cliente obtiene una
sesión con *tu propia cuenta*, no la de un invitado, que es lo que le permite preguntarle al
servidor por el archivo.

El enlace no lleva ninguna ruta. Una página web no puede saber dónde guardas tu copia de un
archivo, ni le corresponde saberlo, así que el cliente pregunta al arrancar: con el **diálogo de
archivos de tu escritorio**, abierto en la ruta donde el servidor guarda ese contenido, de modo
que lo normal es un clic y cualquier otra copia está a otro clic. Cancelar significa que no hay
copia local: lo transmite el servidor.

Se abre donde más probable es que esté el archivo: en la copia misma que guarda el servidor, de
modo que aceptar es un clic; si no la hay, en tu carpeta de medios, que se indica con `mediaDir`
en la configuración o con `SYNCPLAY_MPV_MEDIA_DIR` en el entorno; y si tampoco, donde el diálogo
se abra por su cuenta.

El diálogo es el primero que haya instalado de `zenity`, `qarma`, `kdialog` o `yad`, que es como
lo hacen los propios scripts de mpv; mpv no trae diálogo de archivos. Si no hay escritorio donde
poner una ventana (por SSH, por ejemplo), pregunta en la terminal:

```
El servidor guarda este contenido en: /srv/media/series/Serie/S01E01.mkv
Archivo que reproducir [Intro para la ruta de arriba, una ruta tuya, o «-» para el flujo del servidor]:
```

Un archivo dado en la línea de órdenes no se pregunta siquiera:
`syncplay-mpv 'syncplay-mpv://join?group=…' /mi/copia.mkv`.

### Entrar directamente en mpv por invitación

Quien no tiene cuenta aquí no necesita la sala web para nada. El panel de invitaciones de la sala
muestra además un enlace a `#/syncplay/mpv?invite=…`: un enlace https normal, que sobrevive a
pegarlo en cualquier chat. Al abrirlo aparece un botón y nada más, y ese botón abre este cliente,
canjea la invitación como invitado y entra al grupo: un solo paso desde el mensaje hasta ver. El
nombre visible se pregunta en esa página, no aquí.

El botón **Watch in mpv** de la sala es para los miembros, que sí tienen cuenta que entregar; a un
invitado se le ofrece ese enlace en su lugar.

## Cómo funciona

```
mpv  <── IPC JSON ──>  MpvSyncPlayer / MpvMediaLoader  ──>  HybridSyncSession (núcleo compartido)  <── HTTP + WebSocket ──>  Jellyfin (fork)
```

- `syncplay-mpv` arranca `mpv --idle --input-ipc-server=<socket> --keep-open=yes --af=scaletempo2`
  más tus argumentos, y observa `time-pos`, `pause`, `paused-for-cache`, `seeking`, `eof-reached`,
  `duration` y `speed`.
- `MpvSyncPlayer` implementa el `SyncPlayer` del núcleo. Cuando el núcleo pausa, reproduce o salta,
  anota el valor que espera que mpv informe durante una ventana corta; un cambio que no coincide es
  una acción del usuario y se envía al grupo como petición de pausa, reanudación o salto.
- La lógica de sincronía (sincronización de reloj, corrección de deriva, latidos del líder, avisos de
  carga y métricas, reintentos de alineación) es el mismo núcleo TypeScript que usa el cliente web,
  empaquetado desde jellyfin-web.
- Tu archivo se identifica con SPQH1 (tamaño más los primeros y últimos 64 KiB, leídos directamente
  del disco) y su duración según ffprobe. Si el servidor necesita alinear otra edición, se decodifica
  con ffmpeg una ventana de 30 s de audio y se envía como características SPFP1.
- Los invitados usan un identificador de dispositivo aleatorio nuevo y cierran sesión al salir. Las
  credenciales de los usuarios viven en `$XDG_CONFIG_HOME/syncplay-mpv/config.json` (modo 600).

## Variables de entorno

| Variable | Uso |
|---|---|
| `SYNCPLAY_MPV_LANG` | Idioma de la interfaz para esta ejecución (`en`, `es`). |
| `SYNCPLAY_MPV_PASSWORD` | Contraseña para `login` (evita la pregunta). |
| `SYNCPLAY_MPV_BIN` | Binario de mpv (igual que `--mpv`). |
| `SYNCPLAY_MPV_MEDIA_DIR` | Dónde guardas tus copias: el diálogo de archivos se abre aquí cuando el servidor no tiene copia (igual que `mediaDir` en la configuración). |
| `SYNCPLAY_MPV_FFMPEG`, `SYNCPLAY_MPV_FFPROBE` | Binarios de ffmpeg / ffprobe. |
| `SYNCPLAY_SHARED_DIR` | Solo al compilar: ubicación del núcleo compartido. |
| `SYNCPLAY_MPV_IT` | Solo en pruebas: `1` ejecuta la prueba de integración. |

## Seguridad

- El token de acceso se guarda en JSON sin cifrar con modo 600; quien pueda leer ese archivo puede
  usar tu cuenta de Jellyfin. `syncplay-mpv logout` lo revoca.
- Para los streams del servidor, mpv recibe una URL con `ApiKey=<token>`; puede aparecer en los logs de mpv.
- El socket IPC de mpv se crea en `$XDG_RUNTIME_DIR` (o en la carpeta temporal) y se borra cuando mpv termina.

## Idiomas

Inglés y español. El idioma se elige según `SYNCPLAY_MPV_LANG`, luego el guardado
(`syncplay-mpv lang es`), luego `LC_ALL`/`LC_MESSAGES`/`LANG`, y si no, inglés. En el primer arranque
interactivo lo pregunta una vez y guarda la respuesta (`--no-lang-prompt` lo evita).

### Añadir un idioma

Copia `i18n/en.json` a `i18n/<código>.json`, traduce los valores, regístralo en `src/i18n.ts` y
ejecuta `npm test`. Consulta [CONTRIBUTING.md](CONTRIBUTING.md).

## Desarrollo

```sh
npm ci
make check    # typecheck + pruebas unitarias, sin necesidad de jellyfin-web
make it       # prueba de integración con un mpv y un ffmpeg reales
make build
```

## Licencia

[MIT](LICENSE)
