#!/bin/sh
# Cambia la renovación instalada (renovar.sh) para que compile la app nueva. Guarda la de antes como renovar.sh.anterior.
# Volver atrás: copiar renovar.sh.anterior sobre renovar.sh y ejecutarlo.
set -e
repo=$(cd "$(dirname "$0")/.." && pwd)
s="${1:-$HOME/Library/Application Support/OpenStomp Renovar/renovar.sh}"
if grep -q 'OpenStompMotor' "$s"; then echo "Ya estaba adaptado."; exit 0; fi
new=$(mktemp)
sed -e "s|^PROYECTO=.*|PROYECTO=\"$repo/ios-app-motor/OpenStompMotor.xcodeproj\"|" \
  -e 's/-scheme OpenStomp /-scheme OpenStompMotor /' \
  -e 's/-configuration Debug /-configuration Release /' \
  -e 's/Debug-iphoneos/Release-iphoneos/' \
  -e 's|OpenStomp\.app/OpenStomp\([^A-Za-z]\)|OpenStompMotor.app/OpenStompMotor\1|g' \
  -e 's|/OpenStomp\.app"|/OpenStompMotor.app"|' "$s" > "$new"
if [ "$(grep -c 'OpenStompMotor' "$new")" -lt 4 ]; then echo "El script no es como esperaba: no cambio nada."; exit 1; fi
cp -p "$s" "$s.anterior"
cat "$new" > "$s"
rm "$new"
echo "Adaptado. Cambios:"
diff "$s.anterior" "$s" || true
