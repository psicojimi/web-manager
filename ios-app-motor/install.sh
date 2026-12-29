#!/bin/sh
# Instala "Open Stomp" (la app nueva) encima de la actual, con una firma nueva de 7 días.
#   ./install.sh                      lista los dispositivos
#   ./install.sh "iPhone de X"        instala la nueva
#   ./install.sh "iPhone de X" atras  vuelve a instalar la anterior (ios-app)
set -e
here=$(cd "$(dirname "$0")" && pwd)
device=$1
[ -n "$device" ] || { xcrun devicectl list devices; exit 0; }
id=io.github.psicojimi.openstomp
if [ "$2" = atras ]; then dir="$here/../ios-app"; name=OpenStomp; else dir="$here"; name=OpenStompMotor; fi

team=$(sed -n 's/^ *DEVELOPMENT_TEAM *= *//p' "$here/Local.xcconfig" 2>/dev/null)
if [ -z "$team" ]; then
  team=$(security find-certificate -c 'Apple Development' -p | openssl x509 -noout -subject | sed -E 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/')
  echo "DEVELOPMENT_TEAM = $team" >> "$here/Local.xcconfig"
fi

# Xcode reutiliza el perfil mientras no caduque: se apartan los de esta app para que pida otro de 7 días
old="$HOME/stomp/perfiles-anteriores"
mkdir -p "$old"
for f in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"/*.mobileprovision \
         "$HOME/Library/MobileDevice/Provisioning Profiles"/*.mobileprovision; do
  [ -f "$f" ] || continue
  case $(security cms -D -i "$f" 2>/dev/null | plutil -extract Entitlements.application-identifier raw -o - - 2>/dev/null) in
    *".$id") mv "$f" "$old/" ;;
  esac
done

out="$here/build/install"
rm -rf "$out"
xcodebuild -project "$dir/$name.xcodeproj" -scheme "$name" -configuration Release -destination generic/platform=iOS \
  -derivedDataPath "$out" -allowProvisioningUpdates -quiet \
  DEVELOPMENT_TEAM="$team" PRODUCT_BUNDLE_IDENTIFIER="$id" 'APP_DISPLAY_NAME=Open Stomp' build
app="$out/Build/Products/Release-iphoneos/$name.app"
xcrun devicectl device install app --device "$device" "$app"
echo
echo "Instalada en $device. La firma caduca (hora UTC):"
security cms -D -i "$app/embedded.mobileprovision" | plutil -extract ExpirationDate raw -o - -
