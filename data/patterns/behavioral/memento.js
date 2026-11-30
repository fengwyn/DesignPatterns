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
  cStyle: 'In C, the memento is an opaque byte array (`settings_memento_t`) filled by `settings_save(&m)` and checked by `settings_restore(&m)`. The header exposes only its size, so the fields stay private to the module, and a version plus a CRC reject stale or corrupt copies read back from EEPROM.',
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
`,
    c: String.raw`
/* Memento in C: an opaque, versioned, CRC-protected snapshot of a module's state */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

/* ---- settings.h: public API; callers only ever see opaque bytes ---- */
#define SETTINGS_MEMENTO_SIZE 12u
typedef struct {
    uint8_t bytes[SETTINGS_MEMENTO_SIZE];
} settings_memento_t;

/* ---- settings.c: the originator ---- */
#define SETTINGS_VERSION 1u

typedef struct {                              /* private layout of a snapshot */
    uint16_t version;
    uint16_t crc;
    int32_t  setpoint;
    uint8_t  mode;
    uint8_t  reserved[3];
} snapshot_t;

/* Compile-time check (C99 style): the snapshot must fit the public size exactly. */
typedef char snapshot_size_check[(sizeof(snapshot_t) == SETTINGS_MEMENTO_SIZE) ? 1 : -1];
/* On a little-endian MCU these are the same 12 bytes the Python template packs,
 * so host tools can read and write the snapshots this firmware stores. */

static struct {
    int32_t setpoint;
    uint8_t mode;
} s_settings;

static uint16_t crc16(const uint8_t *data, size_t len)    /* CRC-16/CCITT-FALSE */
{
    uint16_t crc = 0xFFFFu;
    for (size_t i = 0; i < len; ++i) {
        crc ^= (uint16_t)(data[i] << 8);
        for (int bit = 0; bit < 8; ++bit) {
            crc = (crc & 0x8000u) ? (uint16_t)((crc << 1) ^ 0x1021u) : (uint16_t)(crc << 1);
        }
    }
    return crc;
}

static uint16_t snapshot_crc(const snapshot_t *s)
{
    snapshot_t tmp = *s;
    tmp.crc = 0u;
    return crc16((const uint8_t *)&tmp, sizeof tmp);
}

void settings_set(int32_t setpoint, uint8_t mode)
{
    s_settings.setpoint = setpoint;
    s_settings.mode = mode;
}

void settings_save(settings_memento_t *m)
{
    snapshot_t s;
    memset(&s, 0, sizeof s);
    s.version = SETTINGS_VERSION;
    s.setpoint = s_settings.setpoint;
    s.mode = s_settings.mode;
    s.crc = snapshot_crc(&s);
    memcpy(m->bytes, &s, sizeof s);
}

bool settings_restore(const settings_memento_t *m)
{
    snapshot_t s;
    memcpy(&s, m->bytes, sizeof s);
    if (s.version != SETTINGS_VERSION || s.crc != snapshot_crc(&s)) {
        return false;                         /* stale or corrupt: keep the current settings */
    }
    s_settings.setpoint = s.setpoint;
    s_settings.mode = s.mode;
    return true;
}

/* ---- Caretaker: an undo stack that never looks inside a memento ---- */
#define UNDO_DEPTH 4u
static settings_memento_t s_undo[UNDO_DEPTH];
static size_t s_top;                          /* total pushes; wraps around the ring */
static size_t s_size;

void undo_push(void)
{
    settings_save(&s_undo[s_top % UNDO_DEPTH]);
    s_top++;
    if (s_size < UNDO_DEPTH) {
        s_size++;                             /* when full, the oldest snapshot is dropped */
    }
}

bool undo_pop(void)
{
    if (s_size == 0u) {
        return false;
    }
    s_top--;
    s_size--;
    return settings_restore(&s_undo[s_top % UNDO_DEPTH]);
}

/* ---- Example usage ---- */
void example_usage(void)
{
    settings_set(100, 1u);
    undo_push();                              /* checkpoint */
    settings_set(250, 2u);                    /* a risky change... */
    (void)undo_pop();                         /* roll back to 100 / 1 */

    /* Persisting: write m.bytes to EEPROM or flash; read it back and settings_restore() on boot. */
}
`,
    python: String.raw`
# Memento in Python: an opaque, versioned, CRC-protected snapshot in a fixed byte layout
from __future__ import annotations

import binascii
import struct
from collections import deque


# ---- Memento: opaque bytes. Only the originator reads them; anyone may store them ----
class Memento:
    __slots__ = ("_data",)

    def __init__(self, data: bytes) -> None:
        self._data = bytes(data)

    def __bytes__(self) -> bytes:           # persist: write bytes(m) to a file or EEPROM image
        return self._data


# ---- Originator: owns the state, creates and restores mementos ----
class Settings:
    VERSION = 1
    # version, crc, setpoint, mode, 3 reserved bytes: 12 bytes, little-endian. The same
    # layout as the C template, so host tools can read and write firmware snapshots.
    _LAYOUT = struct.Struct("<HHiB3x")

    def __init__(self) -> None:
        self.setpoint = 0
        self.mode = 0

    def set(self, setpoint: int, mode: int) -> None:
        self.setpoint = setpoint
        self.mode = mode

    @staticmethod
    def _crc(data: bytes) -> int:           # CRC-16/CCITT-FALSE over the blob, crc field zeroed
        return binascii.crc_hqx(data[:2] + b"\0\0" + data[4:], 0xFFFF)

    def save(self) -> Memento:
        data = self._LAYOUT.pack(self.VERSION, 0, self.setpoint, self.mode)
        return Memento(self._LAYOUT.pack(self.VERSION, self._crc(data), self.setpoint, self.mode))

    def restore(self, memento: Memento) -> bool:
        data = bytes(memento)
        if len(data) != self._LAYOUT.size:
            return False
        version, crc, setpoint, mode = self._LAYOUT.unpack(data)
        if version != self.VERSION or crc != self._crc(data):
            return False                    # stale or corrupt: keep the current settings
        self.setpoint = setpoint
        self.mode = mode
        return True


# ---- Caretaker: an undo stack that never looks inside a memento ----
class Caretaker:
    def __init__(self, depth: int = 4) -> None:
        self._history: deque[Memento] = deque(maxlen=depth)    # when full, the oldest is dropped

    def push(self, memento: Memento) -> None:
        self._history.append(memento)

    def pop(self) -> Memento | None:
        return self._history.pop() if self._history else None


# ---- Example usage ----
if __name__ == "__main__":
    settings = Settings()
    undo = Caretaker()

    settings.set(100, 1)
    undo.push(settings.save())              # checkpoint
    settings.set(250, 2)                    # a risky change...
    memento = undo.pop()
    assert memento is not None and settings.restore(memento)
    assert (settings.setpoint, settings.mode) == (100, 1)

    blob = bytes(settings.save())           # 12 bytes, ready for a file or an EEPROM image
    assert len(blob) == 12
    assert not settings.restore(Memento(blob[:-1] + b"\x01"))   # corrupt: rejected
`
  }
});
