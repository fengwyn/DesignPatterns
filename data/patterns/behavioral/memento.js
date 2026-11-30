DP.registerPattern({
  id: 'memento',
  name: 'Memento',
  category: 'behavioral',
  aka: ['Token'],
  intent: 'Without violating encapsulation, capture and externalize an object\'s internal state so that the object can be restored to this state later.',
  problem: 'You need snapshots of an object\'s state, to undo a change, roll back a failed operation, or survive a reset, but making all of its fields public would break encapsulation and let anyone corrupt it.',
  solution: 'The originator creates a memento that holds a copy of its state, and can later restore itself from one. A caretaker stores mementos without looking inside them. Only the originator can read a memento\'s contents.',
  applicability: [
    'A snapshot of an object\'s state must be saved so it can be restored later.',
    'A direct interface to that state would expose implementation details.',
    'You need undo, rollback, or persistence across resets.'
  ],
  participants: [
    ['Memento', 'Stores the originator\'s internal state; opaque to everyone else.'],
    ['Originator', 'Creates mementos of its state and restores from them.'],
    ['Caretaker', 'Keeps mementos safe but never examines them.']
  ],
  pros: [
    'Encapsulation is preserved.',
    'The originator does not have to manage its own history.',
    'Undo and rollback become simple.'
  ],
  cons: [
    'Snapshots cost memory.',
    'The caretaker cannot know how big a memento is.',
    'Stored mementos need versioning when the state layout changes.'
  ],
  related: ['command', 'iterator', 'prototype'],
  keywords: ['snapshot', 'undo', 'rollback', 'restore', 'persist', 'settings', 'eeprom', 'nvm', 'backup ram', 'checkpoint'],
  embedded: {
    useCases: [
      {
        title: 'Persistent configuration',
        text: 'The settings object produces a compact, versioned, CRC-protected memento that is written to EEPROM or flash and restored after power-up.'
      },
      {
        title: 'Transactional updates',
        text: 'Snapshot a controller\'s parameters before applying a new set from the host, and roll back automatically if validation or a watchdog check fails.'
      },
      {
        title: 'State that survives a reset',
        text: 'Store a memento in no-init or backup RAM before a deliberate reset, for example to enter the bootloader or recover from a fault, and restore it on boot.'
      }
    ],
    notes: [
      'Make the memento a trivially copyable struct with a version field and a CRC, so it can be copied byte for byte into non-volatile memory and rejected if stale or corrupt.',
      'Flash wears out: do not write a snapshot on every change. Debounce writes or use a wear-levelled log.'
    ]
  },
  cStyle: 'In C, the memento is a packed struct (`settings_blob_t`) produced by `settings_save(&blob)` and consumed by `settings_restore(&blob)`. Its fields can stay private to the module if the header only exposes its size.',
  templates: {
    cpp: String.raw`
// Memento - generic template (C++17)
#include <cstddef>
#include <cstdint>
#include <type_traits>

// ---- Originator: owns the state, creates and restores mementos ----
class Originator {
public:
    // ---- Memento: an opaque snapshot; only Originator can read it ----
    class Memento {
    public:
        Memento() = default;
    private:
        friend class Originator;
        std::uint16_t version = kVersion;
        std::int32_t setpoint = 0;
        std::uint8_t mode = 0;
        std::uint16_t crc = 0;
    };

    void set(std::int32_t setpoint, std::uint8_t mode) { setpoint_ = setpoint; mode_ = mode; }

    Memento save() const {
        Memento m;
        m.setpoint = setpoint_;
        m.mode = mode_;
        m.crc = checksum(m);
        return m;
    }

    bool restore(const Memento& m) {
        if (m.version != kVersion || m.crc != checksum(m)) return false;   // stale or corrupt
        setpoint_ = m.setpoint;
        mode_ = m.mode;
        return true;
    }

private:
    static constexpr std::uint16_t kVersion = 1;

    // Replace with a real CRC-16 in production code.
    static std::uint16_t checksum(const Memento& m) {
        std::uint32_t x = m.version ^ static_cast<std::uint32_t>(m.setpoint) ^ m.mode ^ 0xA5A5u;
        return static_cast<std::uint16_t>(x ^ (x >> 16));
    }

    std::int32_t setpoint_ = 0;
    std::uint8_t mode_ = 0;
};

// A memento can be copied byte for byte into EEPROM or flash.
static_assert(std::is_trivially_copyable<Originator::Memento>::value, "memento must be trivially copyable");

// ---- Caretaker: stores mementos, never looks inside ----
template <std::size_t Depth>
class Caretaker {
public:
    void push(const Originator::Memento& m) {
        history_[top_ % Depth] = m;
        ++top_;
        if (size_ < Depth) ++size_;
    }

    bool pop(Originator::Memento& out) {
        if (size_ == 0) return false;
        --top_;
        --size_;
        out = history_[top_ % Depth];
        return true;
    }

private:
    Originator::Memento history_[Depth];
    std::size_t top_ = 0;
    std::size_t size_ = 0;
};

// ---- Example usage ----
void exampleUsage() {
    Originator settings;
    Caretaker<4> undo;

    settings.set(100, 1);
    undo.push(settings.save());          // checkpoint
    settings.set(250, 2);                // a risky change...

    Originator::Memento m;
    if (undo.pop(m)) settings.restore(m);   // roll back to 100 / 1

    // Persisting: write &m, sizeof m to EEPROM; read it back and restore() on boot.
}
`
  }
});
