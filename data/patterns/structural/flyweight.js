DP.registerPattern({
  id: 'flyweight',
  name: 'Flyweight',
  category: 'structural',
  aka: [],
  intent: 'Use sharing to support large numbers of fine-grained objects efficiently.',
  problem: 'You need many similar objects, such as the glyphs on a display, map tiles, register descriptors or identical sensor channels, and duplicating their common data exhausts RAM.',
  solution: 'Split each object\'s state into intrinsic state, which is shared, immutable and independent of context, and extrinsic state, which the client supplies per use. Store the intrinsic part once in flyweight objects handed out by a factory, and pass the extrinsic part into each operation.',
  applicability: [
    'An application uses a large number of similar objects.',
    'Storage costs are high because of the sheer quantity of objects.',
    'Most object state can be made extrinsic.',
    'The application does not depend on object identity.'
  ],
  participants: [
    ['Flyweight', 'Holds intrinsic state and accepts extrinsic state in its operations.'],
    ['ConcreteFlyweight', 'A shareable implementation.'],
    ['FlyweightFactory', 'Creates and manages the shared flyweights.'],
    ['Client', 'Keeps extrinsic state and a reference to a flyweight.']
  ],
  pros: [
    'Large memory savings.',
    'Immutable intrinsic data can live in flash instead of RAM.'
  ],
  cons: [
    'Extrinsic state has to be passed around.',
    'More complex than plain objects; lookups cost a little time.'
  ],
  related: ['composite', 'state', 'strategy', 'singleton', 'object-pool'],
  keywords: ['memory', 'ram', 'sharing', 'font', 'glyph', 'descriptor', 'lookup table', 'intrinsic', 'extrinsic', 'flash'],
  embedded: {
    useCases: [
      {
        title: 'Fonts and icons',
        text: 'Each glyph bitmap is stored once in flash. Rendering text passes position and color as extrinsic state.'
      },
      {
        title: 'Descriptor tables',
        text: 'Hundreds of Modbus registers or CANopen object-dictionary entries share a handful of `const` type descriptors (size, range, access rights); only the value is kept per entry.'
      },
      {
        title: 'Identical channels',
        text: 'Sixty-four LED drivers or thermocouple channels share one calibration curve object instead of copying it into each channel.'
      }
    ],
    notes: [
      'Flyweights should be immutable, which means they can be `constexpr` or `const` and live in flash, often the biggest RAM win available on an MCU.',
      'Refer to flyweights by a small integer index instead of a pointer to save even more RAM.'
    ]
  },
  cStyle: 'In C, flyweights are `static const` tables and each object stores a small index or pointer into the table. This is how fonts, string tables and descriptor tables are normally stored.',
  templates: {
    cpp: String.raw`
// Flyweight - generic template (C++17, shared state in read-only memory)
#include <array>
#include <cstddef>
#include <cstdint>

// ---- Flyweight: intrinsic state (shared, immutable) ----
struct Flyweight {
    const char* name;
    std::uint16_t width;
    std::uint16_t height;
    const std::uint8_t* data;                 // e.g. a glyph bitmap or a lookup table

    // Extrinsic state (position, color, value...) is passed in by the caller.
    void operation(std::int16_t x, std::int16_t y) const { (void)x; (void)y; /* draw or use */ }
};

// ---- Intrinsic data exists once, in flash ----
constexpr std::uint8_t kBitmapA[] = {0x18, 0x24, 0x42, 0x7E};
constexpr std::uint8_t kBitmapB[] = {0x7C, 0x42, 0x7C, 0x42};

// ---- Flyweight factory: hands out shared instances by key ----
class FlyweightFactory {
public:
    static const Flyweight* get(std::size_t key) {
        static constexpr std::array<Flyweight, 2> pool{{
            {"A", 4, 4, kBitmapA},
            {"B", 4, 4, kBitmapB},
        }};
        return key < pool.size() ? &pool[key] : nullptr;
    }
};

// ---- Client objects: small, hold extrinsic state plus a reference ----
struct Instance {
    const Flyweight* shared;                  // could be a uint8_t index to save more RAM
    std::int16_t x;
    std::int16_t y;

    void render() const { if (shared) shared->operation(x, y); }
};

// ---- Example usage ----
void exampleUsage() {
    const Instance items[] = {
        {FlyweightFactory::get(0), 0, 0},
        {FlyweightFactory::get(1), 8, 0},
        {FlyweightFactory::get(0), 16, 0},    // the same flyweight, reused
    };
    for (const auto& item : items) item.render();
}
`,
    c: String.raw`
/* Flyweight in C: shared, immutable data in const tables; each object keeps a small index */
#include <stddef.h>
#include <stdint.h>

/* ---- Flyweight: intrinsic state, stored once in flash ---- */
typedef struct {
    const char *name;
    uint8_t width;
    uint8_t height;
    const uint8_t *bitmap;
} glyph_t;

static const uint8_t bitmap_a[] = { 0x18u, 0x24u, 0x42u, 0x7Eu };
static const uint8_t bitmap_b[] = { 0x7Cu, 0x42u, 0x7Cu, 0x42u };

static const glyph_t s_glyphs[] = {          /* the flyweight pool */
    { "A", 4u, 4u, bitmap_a },
    { "B", 4u, 4u, bitmap_b },
};

#define GLYPH_COUNT (sizeof s_glyphs / sizeof s_glyphs[0])

/* ---- Flyweight factory: hands out shared instances by key ---- */
const glyph_t *glyph_get(uint8_t key)
{
    return (key < GLYPH_COUNT) ? &s_glyphs[key] : NULL;
}

/* ---- Operation: extrinsic state (the position) is passed in ---- */
static void glyph_draw(const glyph_t *g, int16_t x, int16_t y)
{
    (void)g; (void)x; (void)y;               /* blit g->bitmap at (x, y) */
}

/* ---- Client objects: a few bytes each instead of a copy of the bitmap ---- */
typedef struct {
    uint8_t glyph;                           /* index into s_glyphs */
    int16_t x;
    int16_t y;
} text_char_t;

void text_render(const text_char_t *chars, size_t count)
{
    for (size_t i = 0; i < count; ++i) {
        const glyph_t *g = glyph_get(chars[i].glyph);
        if (g != NULL) {
            glyph_draw(g, chars[i].x, chars[i].y);
        }
    }
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static const text_char_t text[] = {      /* "ABA": glyph A is stored once, used twice */
        { 0u, 0, 0 },
        { 1u, 8, 0 },
        { 0u, 16, 0 },
    };
    text_render(text, sizeof text / sizeof text[0]);
}
`,
    python: String.raw`
# Flyweight in Python: a factory shares immutable objects; instances keep only extrinsic state
from __future__ import annotations

from dataclasses import dataclass


# ---- Flyweight: intrinsic state (shared, immutable) ----
@dataclass(frozen=True)
class Flyweight:
    name: str
    width: int
    height: int
    data: bytes                             # e.g. a glyph bitmap or a lookup table

    # Extrinsic state (position, color, value...) is passed in by the caller.
    def operation(self, x: int, y: int) -> str:
        return f"{self.name}@{x},{y}"       # draw or use


_BITMAPS = {
    "A": bytes([0x18, 0x24, 0x42, 0x7E]),
    "B": bytes([0x7C, 0x42, 0x7C, 0x42]),
}


# ---- Flyweight factory: hands out shared instances by key ----
class FlyweightFactory:
    def __init__(self) -> None:
        self._pool: dict[str, Flyweight] = {}

    def get(self, key: str) -> Flyweight:
        shared = self._pool.get(key)
        if shared is None:                  # created once, then reused
            shared = Flyweight(key, 4, 4, _BITMAPS[key])
            self._pool[key] = shared
        return shared

    def __len__(self) -> int:
        return len(self._pool)


# ---- Client objects: small, hold extrinsic state plus a reference ----
class Instance:
    __slots__ = ("shared", "x", "y")        # no per-object __dict__: less memory each

    def __init__(self, shared: Flyweight, x: int, y: int) -> None:
        self.shared = shared
        self.x = x
        self.y = y

    def render(self) -> str:
        return self.shared.operation(self.x, self.y)


# ---- Example usage ----
if __name__ == "__main__":
    factory = FlyweightFactory()
    items = [
        Instance(factory.get("A"), 0, 0),
        Instance(factory.get("B"), 8, 0),
        Instance(factory.get("A"), 16, 0),  # the same flyweight, reused
    ]
    assert items[0].shared is items[2].shared and len(factory) == 2
    assert [item.render() for item in items] == ["A@0,0", "B@8,0", "A@16,0"]
`
  }
});
