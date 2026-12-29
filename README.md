# syncplay-mpv

**English** · [Español](README.es.md)

![Node.js 24](https://img.shields.io/badge/node-24-339933) ![mpv](https://img.shields.io/badge/player-mpv-691f69) ![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**Watch together from mpv: every member plays their own copy of the file, a guest joins with just a
link, and the member that can hold sync best becomes the timing reference.**

`syncplay-mpv` is the mpv client of *Hybrid SyncPlay*, a mode added by a personal fork of
[Jellyfin](https://jellyfin.org) to its SyncPlay feature (server and web client branch `hybrid-syncplay`).

- **Bring your own file**: play a local file in mpv instead of streaming from the server; the server
  checks it is the same content (quick hash, or audio alignment for a different release).
- **Guests without an account**: `syncplay-mpv join <invite-link> <file>` creates a temporary user
  that only exists while the invite lasts. Nothing is stored on your machine.
- **Elected leader**: the server picks the member with the best connection and player as the
  timing reference; mpv clients rank high (precise seeking, smooth speed changes).
- **Native player**: mpv's speed control (with `scaletempo2`) does the small corrections; pausing or
  seeking in mpv pauses or seeks the whole group.

> [!WARNING]
> **Experimental.** This client needs a Jellyfin server and jellyfin-web built from the Hybrid
> SyncPlay fork ([server](https://github.com/ZeroCode0c/jellyfin/tree/hybrid-syncplay),
> [web](https://github.com/ZeroCode0c/jellyfin-web/tree/hybrid-syncplay)); it does nothing with a
> stock Jellyfin server. It has been tested end to end on one machine against the fork's server:
> two mpv clients (an account user and an invited guest with a trimmed, re-encoded copy of the file),
> audio alignment, leader election and failover, pause/seek forwarding, and a browser guest. It has
> not been tested over the internet, with real films or with more than three members.

## Requirements

- Node.js 24
- mpv (tested with 0.42) and ffmpeg/ffprobe on `PATH`
- A Jellyfin server running the Hybrid SyncPlay fork
- To build: a checkout of the jellyfin-web fork (it provides the shared sync core)

## Install

```sh
git clone https://github.com/ZeroCode0c/syncplay-mpv.git
git clone --branch hybrid-syncplay https://github.com/ZeroCode0c/jellyfin-web.git   # next to syncplay-mpv
cd syncplay-mpv
npm ci
npm run build
npm link            # optional: puts syncplay-mpv on your PATH
```

The build bundles everything into a single file, `dist/syncplay-mpv.mjs`. If the jellyfin-web
checkout is somewhere else, set `SYNCPLAY_SHARED_DIR` to its `src/plugins/syncPlay/shared` folder.

## Usage

As a guest (someone sent you an invite link):

```sh
syncplay-mpv join 'https://media.example.org/web/#/syncplay/join?invite=TOKEN' --name Ana movie.mkv
```

As a user of the server:

```sh
syncplay-mpv login --server https://media.example.org --user ana
syncplay-mpv create --hybrid "Movie night" --item ITEM_ID --invite movie.mkv
syncplay-mpv invite                       # another link for the last group (from a second terminal)
syncplay-mpv list
syncplay-mpv join --group GROUP_ID        # without a file: stream from the server
```

| Command | What it does |
|---|---|
| `join <invite-url> [--name N] <file>` | Joins as an ephemeral guest with your own file (a file is required). |
| `login --server URL --user U` | Logs in; the password is asked without echo or read from `SYNCPLAY_MPV_PASSWORD`. |
| `logout` | Revokes and forgets the saved token. |
| `create --hybrid NAME [--item ID] [--invite] [<file>]` | Creates a hybrid group, optionally sets its queue to an item and prints an invite link. |
| `join --group ID [<file>]` | Joins a group as a logged-in user. |
| `invite [--group ID] [--expires-minutes N] [--max-uses N]` | Prints an absolute guest link (stdout) for the given or last group. |
| `list` | Lists SyncPlay groups (tab separated). |
| `lang [CODE \| --reset]` | Shows, sets or forgets the interface language. |

Options for every command: `--mpv-args "ARGS"` (repeatable; anything after `--` also goes to mpv),
`--mpv PATH`, `-v/--verbose`, `--no-lang-prompt`, `-h/--help`, `-V/--version`.

In mpv, play/pause and seeking act on the whole group. Extra keys:

| Key | Action |
|---|---|
| `Alt+Left` / `Alt+Right` | Manual offset −/+ 100 ms |
| `Alt+Down` / `Alt+Up` | Manual offset −/+ 1 s |
| `Alt+0` | Reset the manual offset |
| `Alt+s` | Group status: leader, members, source status, your difference |

When you press play, mpv stays paused until the group starts at a common instant.

## From a web room

A Hybrid SyncPlay room in the browser has a **Watch in mpv** button. It opens a
`syncplay-mpv://join?group=…&item=…` link, which this client handles once registered with the
desktop:

```sh
sh scripts/install-url-handler.sh            # per user, no root
sh scripts/install-url-handler.sh --remove    # undo
```

Nothing has to be typed into this client: the room asks the server for a **handover invite** —
single use, ten minutes — and the link carries that. Redeeming it gives this client a session as
*your own account*, not a guest's, which is what lets it ask the server about the file.

The link carries no path. A web page cannot know where you keep your copy of a file, and has no
business knowing, so the client asks at startup — in **your desktop's own file dialog**, opened on
the path the server keeps that item at, so the usual answer is one click and any other copy is a
click away. Cancelling means no local copy: the server streams it.

It opens where there is most chance of the file being: on the very copy the server keeps, so
accepting is one click; failing that in your own media folder, set as `mediaDir` in the config or
`SYNCPLAY_MPV_MEDIA_DIR` in the environment; failing that, wherever the dialog opens on its own.

The dialog is whichever of `zenity`, `qarma`, `kdialog` or `yad` is installed, which is how mpv's
own scripts do this; mpv has no file dialog of its own. With no desktop to put a window on (over
SSH, say) it asks on the terminal instead:

```
The server keeps this item at: /srv/media/series/Show/S01E01.mkv
File to play [Enter for the path above, a path of your own, or "-" for the server stream]:
```

A file given on the command line is not questioned at all:
`syncplay-mpv 'syncplay-mpv://join?group=…' /my/copy.mkv`.

### Being invited straight into mpv

Somebody with no account here does not need the web room at all. The room's invite panel also
shows a link to `#/syncplay/mpv?invite=…`: an ordinary https link, so it survives being pasted
into any chat window. Opening it shows one button and nothing else, and that button opens this
client, redeems the invite as a guest and joins the group — one step from the message to playing.
The display name is asked on that page, not here.

The room's **Watch in mpv** button is for members, who have an account to hand over; a guest is
offered that link instead.

## How it works

```
mpv  <── JSON IPC ──>  MpvSyncPlayer / MpvMediaLoader  ──>  HybridSyncSession (shared core)  <── HTTP + WebSocket ──>  Jellyfin (fork)
```

- `syncplay-mpv` starts `mpv --idle --input-ipc-server=<socket> --keep-open=yes --af=scaletempo2`
  plus your arguments, and observes `time-pos`, `pause`, `paused-for-cache`, `seeking`,
  `eof-reached`, `duration` and `speed`.
- `MpvSyncPlayer` implements the core's `SyncPlayer`. When the core pauses, plays or seeks, it records
  the value it expects mpv to report for a short window; a change that does not match is a user
  action and is sent to the group as a pause, unpause or seek request.
- The sync logic (time sync, drift correction, leader heartbeats, buffering and metrics reports,
  alignment retries) is the same TypeScript core the web client uses, bundled from jellyfin-web.
- Your file is identified with SPQH1 (size plus the first and last 64 KiB, read directly from disk)
  and its ffprobe duration. If the server needs to align a different release, a 30 s audio window is
  decoded with ffmpeg and sent as SPFP1 features.
- Guests use a fresh random device id and are logged out when they leave. Users' credentials live in
  `$XDG_CONFIG_HOME/syncplay-mpv/config.json` (mode 600).

## Environment variables

| Variable | Use |
|---|---|
| `SYNCPLAY_MPV_LANG` | Interface language for this run (`en`, `es`). |
| `SYNCPLAY_MPV_PASSWORD` | Password for `login` (skips the prompt). |
| `SYNCPLAY_MPV_BIN` | mpv binary (same as `--mpv`). |
| `SYNCPLAY_MPV_MEDIA_DIR` | Where your own copies live: the file dialog opens here when the server has no copy (same as `mediaDir` in the config). |
| `SYNCPLAY_MPV_FFMPEG`, `SYNCPLAY_MPV_FFPROBE` | ffmpeg / ffprobe binaries. |
| `SYNCPLAY_SHARED_DIR` | Build only: location of the shared core. |
| `SYNCPLAY_MPV_IT` | Tests only: `1` runs the integration test. |

## Security

- The access token is stored in plain JSON with mode 600; anyone who can read that file can use
  your Jellyfin account. `syncplay-mpv logout` revokes it.
- For server streams mpv receives a URL with `ApiKey=<token>`; it may show up in mpv's logs.
- The mpv IPC socket is created in `$XDG_RUNTIME_DIR` (or the temp folder) and removed when mpv exits.

## Languages

English and Spanish. The language is chosen from `SYNCPLAY_MPV_LANG`, then the saved setting
(`syncplay-mpv lang es`), then `LC_ALL`/`LC_MESSAGES`/`LANG`, then English. On the first interactive
run it asks once and saves the answer (`--no-lang-prompt` skips it).

### Adding a language

Copy `i18n/en.json` to `i18n/<code>.json`, translate the values, register it in `src/i18n.ts`, and
run `npm test`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

```sh
npm ci
make check    # typecheck + unit tests, no jellyfin-web needed
make it       # integration test with a real mpv and ffmpeg
make build
```

## License

[MIT](LICENSE)
