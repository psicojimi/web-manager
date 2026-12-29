#!/bin/sh
# Compila e instala en Aplicaciones como "Open Stomp Manager". El Manager original no se borra: queda como
# "Open Stomp Manager (anterior)".
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
"$root/mac-app/build.sh"
new="$root/target/release/bundle/macos/Open Stomp Manager.app"
app="/Applications/Open Stomp Manager.app"
kept="/Applications/Open Stomp Manager (anterior).app"
if pgrep -f "$app/Contents/MacOS" >/dev/null; then echo "Cierra Open Stomp Manager y repite."; exit 1; fi
if [ -d "$app" ]; then
  if [ "$(defaults read "$app/Contents/Info" CFBundleIdentifier)" = io.github.jackmechem.open-stomp-manager ]; then
    [ -e "$kept" ] && { echo "Ya existe $kept: no toco nada."; exit 1; }
    mv "$app" "$kept"
  else
    rm -rf "$app" # (una instalación anterior de esta app)
  fi
fi
ditto "$new" "$app"
# las copias del modelo de cada hueco de usuario que guardó el Manager (sin pisar las de la app nueva)
data="$HOME/Library/Application Support"
from="$data/io.github.jackmechem.open-stomp-manager/user-slots"
to="$data/io.github.psicojimi.openstomp.mac/user-slots"
if [ -d "$from" ]; then
  mkdir -p "$to"
  for f in "$from"/*; do [ -e "$f" ] && [ ! -e "$to/${f##*/}" ] && cp -R "$f" "$to/"; done
fi
echo
echo "Instalada: $app"
