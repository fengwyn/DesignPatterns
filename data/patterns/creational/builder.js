DP.registerPattern({
  id: 'builder',
  name: 'Builder',
  category: 'creational',
  aka: [],
  intent: 'Separate the construction of a complex object from its representation, so that the same construction process can create different representations.',
  problem: 'An object needs many parameters, several of them optional, or has to be assembled in a strict order: a protocol frame with optional headers and a trailing checksum, or a peripheral configuration with a dozen fields. Telescoping constructors and 12-argument init functions are unreadable, easy to call wrong, and let half-configured objects escape.',
  solution: 'Move construction into a builder with one method per step or part. A Director (or the client) calls the steps in order and then asks the builder for the result. Different builders can turn the same steps into different representations, and the builder can validate everything before handing the product out.',
  applicability: [
    'The algorithm for creating an object should be independent of its parts and how they are assembled.',
    'The same construction steps must produce different representations.',
    'An object has many optional parameters or must be built step by step.',
    'You want to validate a configuration once, before it is used.'
  ],
  participants: [
    ['Builder', 'Interface with one operation per construction step.'],
    ['ConcreteBuilder', 'Implements the steps for one representation and returns the result.'],
    ['Director', 'Calls the builder steps in the right order.'],
    ['Product', 'The complex object being built.']
  ],
  pros: [
    'Readable, self-documenting construction.',
    'Validation and defaults live in one place.',
    'The same steps can produce different outputs (a binary frame, its size, a debug dump).'
  ],
  cons: [
    'More code than a plain constructor.',
    'The builder must be kept in sync with the product.'
  ],
  related: ['abstract-factory', 'composite', 'prototype'],
  keywords: ['fluent', 'configuration', 'frame', 'packet', 'step by step', 'init struct', 'named parameters'],
  embedded: {
    useCases: [
      {
        title: 'Protocol frames',
        text: 'Build a CAN, Modbus or BLE advertising packet step by step (header, payload, checksum). The builder computes length fields and the CRC so callers cannot forget them, and a second builder can compute the frame size first.'
      },
      {
        title: 'Peripheral configuration',
        text: 'A `UartConfigBuilder` with safe defaults (`.baud(115200).parity(None).stopBits(1)`) replaces long init calls. The result is validated once and then written to the registers.'
      },
      {
        title: 'Tables built at startup or compile time',
        text: 'Scheduler tables, menu trees or register init sequences are assembled by a Director, with one ConcreteBuilder targeting a RAM table and another generating a flash image or a test dump.'
      }
    ],
    notes: [
      'Make builder methods `constexpr` and the configuration can be built at compile time and placed in flash, with a `static_assert` on its validity.',
      'Write into a caller-provided buffer instead of allocating; return an error from `build()` instead of throwing.'
    ]
  },
  cStyle: 'In C, a builder is a context struct plus `builder_set_xxx(&b, ...)` functions and a final `builder_build(&b, &out)` that validates and returns an error code. For simple configurations, designated initializers (`.baud = 115200`) do most of the job.',
  templates: {
    cpp: String.raw`
// Builder - generic template (C++17, no heap)
#include <cstddef>
#include <cstdint>

// ---- Builder interface: one method per construction step ----
class Builder {
public:
    virtual ~Builder() = default;
    virtual void reset() = 0;
    virtual void buildPartA(std::uint8_t value) = 0;
    virtual void buildPartB(const std::uint8_t* data, std::size_t len) = 0;
    virtual void buildPartC() = 0;
};

// ---- Director: knows the ORDER of the steps, not the representation ----
class Director {
public:
    void construct(Builder& builder, const std::uint8_t* data, std::size_t len) {
        builder.reset();
        builder.buildPartA(0x01);          // e.g. header
        builder.buildPartB(data, len);     // e.g. payload
        builder.buildPartC();              // e.g. checksum
    }
};

// ---- Concrete builder 1: produces a binary representation ----
class BinaryBuilder final : public Builder {
public:
    void reset() override { size_ = 0; }
    void buildPartA(std::uint8_t value) override { put(value); }
    void buildPartB(const std::uint8_t* data, std::size_t len) override {
        for (std::size_t i = 0; i < len; ++i) put(data[i]);
    }
    void buildPartC() override { put(checksum()); }

    const std::uint8_t* result() const { return buffer_; }
    std::size_t size() const { return size_; }

private:
    void put(std::uint8_t b) { if (size_ < sizeof buffer_) buffer_[size_++] = b; }
    std::uint8_t checksum() const {
        std::uint8_t sum = 0;
        for (std::size_t i = 0; i < size_; ++i) sum = static_cast<std::uint8_t>(sum + buffer_[i]);
        return sum;
    }

    std::uint8_t buffer_[64] = {};
    std::size_t size_ = 0;
};

// ---- Concrete builder 2: same steps, different representation ----
class SizeBuilder final : public Builder {      // e.g. compute the frame length first
public:
    void reset() override { size_ = 0; }
    void buildPartA(std::uint8_t) override { size_ += 1; }
    void buildPartB(const std::uint8_t*, std::size_t len) override { size_ += len; }
    void buildPartC() override { size_ += 1; }
    std::size_t result() const { return size_; }
private:
    std::size_t size_ = 0;
};

// ---- Variant: fluent builder for configuration objects ----
struct Config {
    std::uint32_t speed = 0;
    std::uint8_t mode = 0;
    bool enabled = false;
};

class ConfigBuilder {
public:
    constexpr ConfigBuilder& speed(std::uint32_t v) { cfg_.speed = v; return *this; }
    constexpr ConfigBuilder& mode(std::uint8_t v) { cfg_.mode = v; return *this; }
    constexpr ConfigBuilder& enabled(bool v = true) { cfg_.enabled = v; return *this; }
    constexpr bool valid() const { return cfg_.speed != 0 && cfg_.mode < 4; }
    constexpr Config build() const { return cfg_; }
private:
    Config cfg_{};
};

// ---- Example usage ----
// Built at compile time and placed in read-only memory:
constexpr Config kConfig = ConfigBuilder{}.speed(115200).mode(3).enabled().build();
static_assert(kConfig.speed == 115200, "configuration is built at compile time");

void exampleUsage() {
    const std::uint8_t payload[] = {0xDE, 0xAD};
    Director director;

    SizeBuilder sizer;
    director.construct(sizer, payload, sizeof payload);   // sizer.result() == 4

    BinaryBuilder frame;
    director.construct(frame, payload, sizeof payload);   // frame.result(), frame.size()
}
`
  }
});
