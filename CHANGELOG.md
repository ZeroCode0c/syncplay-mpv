# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- A file that loads but never shows a frame no longer kills the session. mpv signals the first
  frame with playback-restart, and a broken video output never gets there — on Wayland with
  NVIDIA the driver's own colour-management surface collides with mpv's and the compositor drops
  the window (mpv#18868). The group can still be followed by the clock, so this now warns, names
  that workaround, and carries on.
- No group requests before the group answers: mpv starts unpaused, so it reported an unpause
  while the join was still in flight and the server rightly refused it with a 403.
- One step from an invite to watching: the room's invite panel also shows a
  `#/syncplay/mpv?invite=…` link, an ordinary https link that opens a page with one button, which
  opens this client, redeems the invite as a guest and joins. No account, and no web room on the
  way. The display name is asked on that page.
- Handover from a web room: the room's **Watch in mpv** button opens
  `syncplay-mpv://join?invite=…&item=…&handover=1`, and this client joins what the room was
  watching with no credentials typed into it — the invite redeems into a session for that same
  user's own account. The client then asks which copy to play in the desktop's own file dialog
  (`zenity`, `qarma`, `kdialog` or `yad`, as mpv's own scripts do), opened on the path the server
  keeps that item at — or, when the server has no copy, in the folder given by `mediaDir` /
  `SYNCPLAY_MPV_MEDIA_DIR`. Cancelling streams from the server, and with no desktop it asks on the
  terminal instead.
  `scripts/install-url-handler.sh` registers the scheme with the desktop and installs
  `syncplay-mpv-open`, which opens a terminal that exists on this machine (a `Terminal=true`
  entry makes glib fall back to xterm, which is often absent or broken, and then the handover
  dies without a window and without a word).
- `join <invite-url>` no longer requires a file on the command line: it asks for one too.
- The first file somebody brings is what the group watches, whether they create the group or join it
  and whether or not the library has it (`SyncPlay/Hybrid/LocalFile`).
- `syncplay-mpv` CLI: `join <invite-url> <file>` (ephemeral guest), `login`, `logout`,
  `create --hybrid NAME [--item ID] [--invite] [<file>]`, `join --group ID [<file>]`, `invite`, `list`, `lang`.
- mpv JSON IPC client (request ids, events, `observe_property`) and `MpvSyncPlayer`, which tells
  user pause/unpause/seek in mpv apart from the ones the sync core issues and forwards them to the group.
- Media loading in mpv: own local file or the server stream; SPQH1 quick hash over file reads,
  duration with ffprobe, SPFP1 alignment samples decoded with ffmpeg.
- On-screen messages for leader changes, sync actions, members joining/leaving and source status;
  key bindings for manual offset and group status.
- English and Spanish interface (`SYNCPLAY_MPV_LANG`, saved setting, system locale).
- Unit tests with `node:test` and an optional integration test with real mpv and ffmpeg.
