#!/usr/bin/env sh
# Registers syncplay-mpv as the handler for syncplay-mpv:// links, so a web room can hand a
# session over to it. Per user, no root: it writes to ~/.local/share.
#
#   sh scripts/install-url-handler.sh            install
#   sh scripts/install-url-handler.sh --remove   undo
#
# The client asks which file to play, so it needs a terminal. The desktop entry does not say
# Terminal=true — glib then falls back to xterm, which is often absent or broken — but points at
# syncplay-mpv-open, installed alongside it, which picks a terminal that exists on this machine.
set -eu

data="${XDG_DATA_HOME:-$HOME/.local/share}"
apps="$data/applications"
libexec="$data/syncplay-mpv"
name="syncplay-mpv.desktop"
here="$(dirname "$0")"

if [ "${1:-}" = "--remove" ]; then
    rm -f "$apps/$name" "$libexec/syncplay-mpv-open"
    [ -d "$libexec" ] && rmdir "$libexec" 2>/dev/null || true
    command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" || true
    echo "Removed $apps/$name"
    exit 0
fi

command -v syncplay-mpv >/dev/null 2>&1 \
    || echo "Warning: syncplay-mpv is not on PATH; the handler will not start until it is."

mkdir -p "$apps" "$libexec"
cp "$here/syncplay-mpv-open" "$libexec/syncplay-mpv-open"
chmod +x "$libexec/syncplay-mpv-open"
# Point the entry at the copy just installed, so PATH does not have to include ~/.local/bin.
sed "s|^Exec=syncplay-mpv-open |Exec=$libexec/syncplay-mpv-open |" "$here/../desktop/$name" > "$apps/$name"

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" || true
command -v xdg-mime >/dev/null 2>&1 && xdg-mime default "$name" x-scheme-handler/syncplay-mpv || true
echo "Installed $apps/$name"
echo "Test it with: xdg-open 'syncplay-mpv://join?server=URL&group=GROUP_ID'"
