#!/bin/sh
# Trae los cambios, compila, instala en Aplicaciones y abre "Open Stomp Manager".
{
set -e
cd "$(dirname "$0")"
git pull --autostash
osascript -e 'if application id "io.github.psicojimi.openstomp.mac" is running then tell application id "io.github.psicojimi.openstomp.mac" to quit' || true
./mac-app/install.sh
open "/Applications/Open Stomp Manager.app"
exit
}
