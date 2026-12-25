// Run by .github/workflows/ios-app.yml:  swiftc OpenStomp/BleMidi.swift Tests/main.swift -o /tmp/t && /tmp/t
import Foundation

var failed = 0
func expect<T: Equatable>(_ got: T, _ want: T, _ what: String) {
    if got == want { return }
    failed += 1
    print("FAIL \(what): \(got), not \(want)")
}

var d = BleMidiDecoder()
expect(d.feed([0x80, 0x81, 0xB0, 20, 127]), [[0xB0, 20, 127]], "one CC")
expect(d.feed([0x80, 0x81, 0xC0, 5]), [[0xC0, 5]], "one program change")
expect(d.feed([0x80, 0x81, 0xB0, 24, 0, 0x82, 0xB0, 20, 0]), [[0xB0, 24, 0], [0xB0, 20, 0]], "two in a packet")
expect(d.feed([0x80, 0x81, 0xB0, 20, 1, 21, 2, 0x83, 22, 3]), [[0xB0, 20, 1], [0xB0, 21, 2], [0xB0, 22, 3]], "running status")
expect(d.feed([0xBF, 0xF0, 0xB0, 20, 127]), [[0xB0, 20, 127]], "a timestamp that looks like F0")
expect(d.feed([0x80, 0x81, 0xB0, 20, 0x82, 0xF8, 64]), [[0xF8], [0xB0, 20, 64]], "clock inside a message")
expect(d.feed([0x80, 0x81, 0xF0, 1, 2, 3]), [], "SysEx opens")
expect(d.feed([0x80, 4, 5, 0x82, 0xF7, 0x83, 0xC1, 9]), [[0xC1, 9]], "SysEx ends, then a message")
expect(d.feed([0x80]), [], "an empty packet")
expect(d.feed([0x80, 0x80, 7, 8]), [], "data with no status")

let p = [UInt8](BleMidi.packet([0xB0, 20, 127], ms: 0x1FFF + 5))
expect(p, [0x80 | (0x2004 >> 7 & 0x3F), 0x80 | (0x2004 & 0x7F), 0xB0, 20, 127], "encoding")
expect(d.feed(p), [[0xB0, 20, 127]], "there and back")

expect(BleMidi.sysexOpen(after: Data([0x80, 0x80, 0xF0, 0x7D]), was: false), true, "open")
expect(BleMidi.sysexOpen(after: Data([0x80, 1, 2]), was: true), true, "still open")
expect(BleMidi.sysexOpen(after: Data([0x80, 1, 0x80, 0xF7]), was: true), false, "closed")
expect(BleMidi.sysexOpen(after: Data([0x80, 0x80, 0xF0, 1, 0x80, 0xF7]), was: false), false, "whole")

print(failed == 0 ? "All passed" : "\(failed) failed")
exit(failed == 0 ? 0 : 1)
