# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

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
