# Open Stomp para iPhone y iPad

Usa el motor Rust del Manager (`../ios-engine`) sobre el mismo Bluetooth en Swift.

En el Mac: Xcode, Node.js, Rust (rustup.rs) y `open-stomp-lib` v0.8.0 clonado junto a este repositorio. Abrir
`OpenStompMotor.xcodeproj` y pulsar **Run**. La interfaz es la de la app
actual (`../web-app`), funcionando sobre el motor.

El equipo de firma va en `Local.xcconfig` (no lo elijas en Xcode, que modificaría el proyecto). Una sola vez:

```
echo "DEVELOPMENT_TEAM = $(security find-certificate -c 'Apple Development' -p | openssl x509 -noout -subject | sed -E 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/')" > Local.xcconfig
```

## Instalarla (sustituye a la actual)

```
./install.sh "nombre del dispositivo"          # la nueva, encima de la actual (conserva los datos)
./install.sh "nombre del dispositivo" atras    # volver a la anterior (ios-app)
```

Después de comprobarla, borrar «Stomp Motor»: dos puentes MIDI a la vez se estorban.
