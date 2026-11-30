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
  related: ['composite', 'state', 'strategy', 'singleton'],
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
`
  }
});
