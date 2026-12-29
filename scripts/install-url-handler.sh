#!/usr/bin/env sh
# Registers syncplay-mpv as the handler for syncplay-mpv:// links, so a web room can hand a
# session over to it. Per user, no root: it writes to ~/.local/share/applications.
#
#   sh scripts/install-url-handler.sh            install
#   sh scripts/install-url-handler.sh --remove   undo
#
# Terminal=true is deliberate: the client asks which file to play, and needs somewhere to ask.
set -eu

dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
name="syncplay-mpv.desktop"
src="$(dirname "$0")/../desktop/$name"

if [ "${1:-}" = "--remove" ]; then
    rm -f "$dir/$name"
    command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$dir" || true
    echo "Removed $dir/$name"
    exit 0
fi

command -v syncplay-mpv >/dev/null 2>&1 || echo "Warning: syncplay-mpv is not on PATH; the handler will not start until it is."

mkdir -p "$dir"
cp "$src" "$dir/$name"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$dir" || true
command -v xdg-mime >/dev/null 2>&1 && xdg-mime default "$name" x-scheme-handler/syncplay-mpv || true
echo "Installed $dir/$name"
echo "Test it with: xdg-open 'syncplay-mpv://join?group=test'"
