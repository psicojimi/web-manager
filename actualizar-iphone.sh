#!/bin/sh
# Trae los cambios, compila e instala en el iPhone y el iPad (o en uno: ./actualizar-iphone.sh iPad).
# Usa la renovación de firma instalada, así que además deja 7 días nuevos.
{
set -e
cd "$(dirname "$0")"
git pull --autostash
renovar="$HOME/Library/Application Support/OpenStomp Renovar/renovar.sh"
./ios-app-motor/adaptar-renovacion.sh # (no hace nada si ya lo estaba; si no, saldría la app antigua)
"$renovar" "$@"
exit
}
