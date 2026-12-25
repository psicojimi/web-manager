import Foundation

/// Takes the MIDI messages out of BLE-MIDI packets. SysEx is left out: on the pedal it carries the Manager's own data.
struct BleMidiDecoder {
    private var status: UInt8 = 0
    private var data: [UInt8] = []
    private var inSysex = false

    mutating func reset() { self = BleMidiDecoder() }

    /// How many data bytes follow a channel message's status byte.
    static func dataCount(_ status: UInt8) -> Int { [0xC0, 0xD0].contains(status & 0xF0) ? 1 : 2 }

    mutating func feed(_ packet: [UInt8]) -> [[UInt8]] {
        guard packet.count >= 3, packet[0] & 0x80 != 0 else { return [] }
        var out: [[UInt8]] = []
        /// After a timestamp a byte with its top bit set is a status; otherwise it is a timestamp.
        var afterTime = false
        data = []
        if !inSysex { status = 0 } // (running status holds inside one packet only)
        for b in packet.dropFirst() {
            if b < 0x80 {
                afterTime = false
                guard !inSysex, status != 0 else { continue }
                data.append(b)
                if data.count == Self.dataCount(status) {
                    out.append([status] + data)
                    data = []
                }
            } else if !afterTime {
                afterTime = true
            } else {
                afterTime = false
                switch b {
                case 0xF8...0xFF: // clock, start, stop: at any point, and nothing else changes
                    if [0xF8, 0xFA, 0xFB, 0xFC].contains(b) { out.append([b]) }
                case 0xF0:
                    inSysex = true
                    status = 0
                case 0xF1...0xF7:
                    inSysex = false
                    status = 0
                    data = []
                default:
                    inSysex = false
                    status = b
                    data = []
                }
            }
        }
        return out
    }
}

enum BleMidi {
    static func packet(_ message: [UInt8], ms: UInt64 = DispatchTime.now().uptimeNanoseconds / 1_000_000) -> Data {
        Data([0x80 | UInt8(ms >> 7 & 0x3F), 0x80 | UInt8(ms & 0x7F)] + message)
    }

    /// Whether a SysEx is still open after this packet of the page (whose timestamps are always 0x80).
    static func sysexOpen(after packet: Data, was open: Bool) -> Bool {
        guard let last = packet.dropFirst().last(where: { $0 == 0xF0 || $0 == 0xF7 }) else { return open }
        return last == 0xF0
    }

    static func describe(_ m: [UInt8]) -> String {
        guard let s = m.first else { return "" }
        let ch = "channel \((s & 15) + 1)"
        switch s & 0xF0 {
        case 0x80: return "Note \(m[1]) off, \(ch)"
        case 0x90: return "Note \(m[1]) \(m[2] == 0 ? "off" : "on"), \(ch)"
        case 0xA0: return "Key pressure \(m[1]), \(ch)"
        case 0xB0: return "CC \(m[1]), value \(m[2]), \(ch)"
        case 0xC0: return "Program change \(m[1]), \(ch)"
        case 0xD0: return "Pressure \(m[1]), \(ch)"
        case 0xE0: return "Pitch bend, \(ch)"
        default: return s == 0xF8 ? "Clock" : s == 0xFC ? "Stop" : "Start"
        }
    }
}
