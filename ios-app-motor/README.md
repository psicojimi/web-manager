# Stomp Motor (app de prueba, fase 2)

La app actual no se toca. Esta usa el motor Rust del Manager (`../ios-engine`) sobre el mismo Bluetooth en Swift.

En el Mac: Xcode, Node.js, Rust (rustup.rs) y `open-stomp-lib` v0.8.0 clonado junto a este repositorio. Abrir
`OpenStompMotor.xcodeproj` y pulsar **Run**. La interfaz es la de la app
actual (`../web-app`), funcionando sobre el motor.

El equipo de firma va en `Local.xcconfig` (no lo elijas en Xcode, que modificaría el proyecto). Una sola vez:

```
echo "DEVELOPMENT_TEAM = $(security find-certificate -c 'Apple Development' -p | openssl x509 -noout -subject | sed -E 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/')" > Local.xcconfig
```
