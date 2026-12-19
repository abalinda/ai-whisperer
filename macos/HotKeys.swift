// SPDX-License-Identifier: MIT
import Carbon.HIToolbox
import Foundation

// Register only these two chords. No system-wide keyboard monitoring or Accessibility permission.
@MainActor
final class HotKeys {
    enum Key: UInt32 { case toggle = 1, voice }
    private static let signature: OSType = 0x5744534b // WDSK
    private var handler: EventHandlerRef?
    private var registrations = [EventHotKeyRef]()
    private var pressed = Set<Key>()
    var onKey: ((Key, Bool) -> Void)?

    func start() -> Bool {
        stop()
        var types = [
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))
        ]
        let result = InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let context, let event else { return OSStatus(eventNotHandledErr) }
            return MainActor.assumeIsolated {
                Unmanaged<HotKeys>.fromOpaque(context).takeUnretainedValue().handle(event)
            }
        }, 2, &types, Unmanaged.passUnretained(self).toOpaque(), &handler)
        guard result == noErr else { return false }

        for (key, code) in [(Key.toggle, kVK_Space), (Key.voice, kVK_ANSI_V)] {
            let id = EventHotKeyID(signature: Self.signature, id: key.rawValue)
            var ref: EventHotKeyRef?
            guard RegisterEventHotKey(UInt32(code), UInt32(controlKey | optionKey), id,
                                      GetApplicationEventTarget(), 0, &ref) == noErr, let ref else {
                stop()
                return false
            }
            registrations.append(ref)
        }
        return true
    }

    private func handle(_ event: EventRef) -> OSStatus {
        var id = EventHotKeyID()
        let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                       nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
        guard status == noErr, id.signature == Self.signature, let key = Key(rawValue: id.id) else {
            return OSStatus(eventNotHandledErr)
        }
        let down = GetEventKind(event) == UInt32(kEventHotKeyPressed)
        if down ? pressed.insert(key).inserted : pressed.remove(key) != nil { onKey?(key, down) }
        return noErr
    }

    func stop() {
        for ref in registrations { UnregisterEventHotKey(ref) }
        registrations.removeAll()
        pressed.removeAll()
        if let handler { RemoveEventHandler(handler) }
        handler = nil
    }
}
