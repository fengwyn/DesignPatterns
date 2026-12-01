DP.registerPattern({
  id: 'handle',
  name: 'Handle',
  category: 'embedded',
  group: 'memory',
  aka: ['Opaque handle', 'Generational handle', 'Resource manager'],
  intent: 'Give clients an opaque handle instead of a pointer to a resource: the manager translates the handle into the object on every use, and detects handles that are stale, forged or already closed.',
  problem: 'A driver hands out pointers to its internal channel, socket or file structures. Clients poke at fields they should not touch, keep the pointer after closing it, and a later open reuses the same slot, so the old pointer silently reaches somebody else\'s resource.',
  solution: 'Keep the resources in a table owned by a manager module. A handle is a small integer made of the slot index and a generation counter for that slot. Every API call looks the handle up: the slot must be live and its generation must match. Closing a resource increments the slot\'s generation, so every copy of the old handle becomes invalid at once. The resource struct is never visible outside the manager.',
  applicability: [
    'A module hands out references to resources that clients open and close.',
    'Use after close must be detected instead of corrupting another resource.',
    'The internal layout should stay private so it can change without breaking clients.',
    'References cross a boundary where pointers are meaningless: between cores, over IPC, or saved and restored.'
  ],
  participants: [
    ['Handle', 'Opaque value: slot index plus generation. Copyable, comparable, meaningless to clients.'],
    ['Resource table', 'Fixed array of slots with a live flag and a generation counter each.'],
    ['Manager', 'The only code that turns handles into resources; validates every lookup.'],
    ['Client', 'Stores and passes handles; never sees the resource struct.']
  ],
  pros: [
    'Stale and forged handles are detected on every use.',
    'Encapsulation: the resource layout is private to the manager.',
    'Handles are small integers, so they can be stored, logged, sent between cores or over a link.',
    'Works with a fixed table, so no heap is needed.'
  ],
  cons: [
    'Every access pays for a lookup and a check.',
    'The generation counter eventually wraps; a very old handle could alias a new one.',
    'A dangling handle becomes an error to handle at runtime instead of a crash.'
  ],
  related: ['object-pool', 'proxy', 'fixed-block-pool', 'hardware-proxy'],
  keywords: ['handle', 'opaque', 'generation', 'resource manager', 'file descriptor', 'socket', 'stale', 'dangling', 'use after free', 'encapsulation', 'id'],
  embedded: {
    useCases: [
      {
        title: 'Driver channels and sockets',
        text: 'A network stack or a driver framework hands out socket, file or channel handles, like POSIX file descriptors, and rejects calls on closed ones.'
      },
      {
        title: 'Shared resources across cores or tasks',
        text: 'Handles to buffers in shared memory are passed between cores or through IPC, where raw pointers may not even be valid on the other side.'
      },
      {
        title: 'Library APIs',
        text: 'A sensor or storage library exposes `sensor_handle_t` and functions only, so its internal structs can change between versions without breaking clients.'
      }
    ],
    notes: [
      'Reserve the value 0 as the null handle, so zero-initialized variables are invalid rather than pointing at slot 0.',
      'Use a wide enough generation counter for the reuse rate: 16 bits wraps after 65,536 reopenings of the same slot.',
      'Return an error (not a crash) for an invalid handle, and count such errors; they reveal lifetime bugs in testing.',
      'The opaque-pointer variant (a `struct` declared but not defined in the public header) gives encapsulation but no stale-handle detection.'
    ]
  },
  cStyle: 'C has two classic forms. An opaque pointer: the header declares `typedef struct sensor sensor_t;` without defining it, so clients can only pass `sensor_t *` to the API. And an integer handle with index and generation, shown below, which also catches use after close. Wrapping the integer in a one-member struct stops it being mixed up with other integers.',
  templates: {
    cpp: String.raw`
// Handle (index + generation) - generic template (C++17, fixed table, no heap)
#include <cstddef>
#include <cstdint>

// Opaque reference: low 16 bits = slot index + 1, high 16 bits = generation. 0 is the null handle.
struct Handle {
    std::uint32_t value;
    bool valid() const { return value != 0; }
    friend bool operator==(Handle a, Handle b) { return a.value == b.value; }
    friend bool operator!=(Handle a, Handle b) { return a.value != b.value; }
};
constexpr Handle kNullHandle{0};

// The manager's table. T must be default-constructible.
template <typename T, std::size_t N>
class HandleTable {
    static_assert(N > 0 && N < 0xFFFF, "the index must fit in 16 bits");

public:
    // Store a new resource; returns its handle, or kNullHandle when the table is full.
    Handle create(const T& value) {
        for (std::size_t i = 0; i < N; ++i) {
            Entry& e = entries_[i];
            if (e.live) continue;
            e.live = true;
            e.value = value;
            return Handle{(static_cast<std::uint32_t>(e.generation) << 16) | static_cast<std::uint32_t>(i + 1)};
        }
        return kNullHandle;
    }

    // The resource, or nullptr if the handle is null, stale or forged. Never dangles.
    T* get(Handle h) {
        Entry* e = lookup(h);
        return e != nullptr ? &e->value : nullptr;
    }

    // Close the resource. Every copy of the handle becomes stale.
    bool destroy(Handle h) {
        Entry* e = lookup(h);
        if (e == nullptr) return false;
        e->live = false;
        e->value = T{};
        e->generation = static_cast<std::uint16_t>(e->generation + 1);
        return true;
    }

private:
    struct Entry {
        T value;
        std::uint16_t generation;
        bool live;
    };

    Entry* lookup(Handle h) {
        const std::uint32_t index = h.value & 0xFFFFu;
        if (index == 0 || index > N) return nullptr;
        Entry& e = entries_[index - 1];
        if (!e.live || e.generation != (h.value >> 16)) return nullptr;
        return &e;
    }

    Entry entries_[N] = {};
};

// ---- Example: a sensor-channel manager that never exposes its structs ----
struct SensorChannel {
    std::uint8_t bus;
    std::uint8_t address;
    std::int32_t lastValue;
};

static HandleTable<SensorChannel, 8> channels;

Handle sensorOpen(std::uint8_t bus, std::uint8_t address) {
    return channels.create(SensorChannel{bus, address, 0});
}

bool sensorRead(Handle h, std::int32_t& out) {
    SensorChannel* ch = channels.get(h);
    if (ch == nullptr) return false;     // stale or invalid handle: an error, not a crash
    out = ch->lastValue;                 // a real driver would talk to the bus here
    return true;
}

bool sensorClose(Handle h) { return channels.destroy(h); }

// ---- Example usage ----
void exampleUsage() {
    std::int32_t value = 0;
    const Handle temp = sensorOpen(1, 0x48);
    sensorRead(temp, value);             // true
    sensorClose(temp);
    const Handle other = sensorOpen(1, 0x49);    // reuses the same slot...
    sensorRead(temp, value);             // ...but the old handle is stale: returns false
    sensorClose(other);
}
`,
    c: String.raw`
/* Handle in C: an index + generation in a one-member struct, resources private to the manager */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ======== Public header (sensor.h) ======== */
/* Opaque to clients: low 16 bits = slot index + 1, high 16 bits = generation. 0 is null. */
typedef struct {
    uint32_t value;
} sensor_handle_t;

#define SENSOR_NULL_HANDLE ((sensor_handle_t){ 0u })

sensor_handle_t sensor_open(uint8_t bus, uint8_t address);
bool sensor_read(sensor_handle_t h, int32_t *out);
bool sensor_close(sensor_handle_t h);

/* ======== Implementation (sensor.c): nothing below is visible to clients ======== */
#define SENSOR_MAX 8u

typedef struct {
    uint8_t bus;
    uint8_t address;
    int32_t last_value;
    uint16_t generation;
    bool live;
} sensor_slot_t;

static sensor_slot_t slots[SENSOR_MAX];

static sensor_slot_t *lookup(sensor_handle_t h)
{
    uint32_t index = h.value & 0xFFFFu;
    sensor_slot_t *s;
    if (index == 0u || index > SENSOR_MAX) {
        return NULL;
    }
    s = &slots[index - 1u];
    if (!s->live || s->generation != (uint16_t)(h.value >> 16)) {
        return NULL;                    /* closed, reused or forged */
    }
    return s;
}

sensor_handle_t sensor_open(uint8_t bus, uint8_t address)
{
    uint32_t i;
    for (i = 0u; i < SENSOR_MAX; i++) {
        sensor_slot_t *s = &slots[i];
        if (!s->live) {
            sensor_handle_t h;
            s->live = true;
            s->bus = bus;
            s->address = address;
            s->last_value = 0;
            h.value = ((uint32_t)s->generation << 16) | (i + 1u);
            return h;
        }
    }
    return SENSOR_NULL_HANDLE;
}

bool sensor_read(sensor_handle_t h, int32_t *out)
{
    sensor_slot_t *s = lookup(h);
    if (s == NULL) {
        return false;                   /* stale or invalid handle: an error, not a crash */
    }
    *out = s->last_value;               /* a real driver would talk to the bus here */
    return true;
}

bool sensor_close(sensor_handle_t h)
{
    sensor_slot_t *s = lookup(h);
    if (s == NULL) {
        return false;
    }
    s->live = false;
    s->generation++;                    /* every copy of the old handle is now stale */
    return true;
}

/* ======== Example usage (client code) ======== */
void example_usage(void)
{
    int32_t value = 0;
    sensor_handle_t temp = sensor_open(1u, 0x48u);
    sensor_handle_t other;
    (void)sensor_read(temp, &value);    /* true */
    (void)sensor_close(temp);
    other = sensor_open(1u, 0x49u);     /* reuses the same slot... */
    (void)sensor_read(temp, &value);    /* ...but the old handle is stale: false */
    (void)sensor_close(other);
}
`
  }
});
