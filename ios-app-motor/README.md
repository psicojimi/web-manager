# Stomp Motor (app de prueba, fase 2)

La app actual no se toca. Esta usa el motor Rust del Manager (`../ios-engine`) sobre el mismo Bluetooth en Swift.

En el Mac: Xcode, Rust (rustup.rs) y `open-stomp-lib` v0.8.0 clonado junto a este repositorio. Abrir
`OpenStompMotor.xcodeproj`, elegir tu equipo en *Signing & Capabilities* y pulsar **Run**.

Prueba (con la app actual cerrada): elegir pedal, ver los presets, cargar uno, mover el volumen, apagar y encender el
pedal (reconexión) y usar el puente MIDI con la pantalla bloqueada.
