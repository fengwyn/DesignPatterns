DP.registerPattern({
  id: 'hardware-proxy',
  name: 'Hardware proxy',
  category: 'embedded',
  group: 'hardware',
  aka: ['Hardware abstraction layer', 'HAL', 'Register proxy', 'Device driver'],
  intent: 'Put all access to a peripheral behind one class (or module) that alone knows its register layout, bit encodings and access rules, and let the rest of the code use a small interface that a test fake can also implement.',
  problem: 'Register addresses, bit masks and magic sequences are sprinkled through the application: `GPIOA->ODR |= 1 << 5` here, a copied init sequence there. Moving a pin, changing the MCU or fixing a read-modify-write race means hunting through every file, and none of the logic can run on a PC.',
  solution: 'Describe the peripheral\'s registers once, as a struct of `volatile` fields overlaid on its base address. Write a proxy class that owns a reference to that block and exposes meaningful operations (configure, write, toggle, read), encoding bits and following the hardware\'s access rules internally. Define a small HAL interface for what the application needs, implement it with the proxy on target and with a fake on the host, and pass the interface to application code.',
  applicability: [
    'Application code touches peripheral registers directly.',
    'The same application runs on several MCUs or board revisions.',
    'Hardware access has rules to follow: unlock sequences, write-1-to-clear flags, atomic set and reset registers.',
    'Logic above the driver should be unit-tested on a PC.'
  ],
  participants: [
    ['Register map', 'A struct of `volatile` registers matching the reference manual, placed at the base address.'],
    ['Hardware proxy', 'The only code that reads or writes those registers; turns operations into bit patterns.'],
    ['HAL interface', 'The small abstract interface the application depends on.'],
    ['Fake', 'A host-side implementation of the interface for tests and simulation.']
  ],
  pros: [
    'Register details live in one place, so a pin move or a new MCU touches one file.',
    'Access rules (atomic set and clear, unlock sequences) are enforced once.',
    'Application logic can be tested on the host against a fake.',
    'Readable application code: `led.toggle()` instead of bit manipulation.'
  ],
  cons: [
    'Virtual calls (or function pointers in C) cost a little on every access; templates or link-time selection avoid it.',
    'A HAL that tries to cover every feature of every chip grows large; keep the interface to what the application needs.',
    'Hides timing: a call that looks cheap might wait on hardware.'
  ],
  related: ['adapter', 'proxy', 'bridge', 'facade', 'polling-vs-interrupt'],
  keywords: ['hal', 'hardware abstraction', 'proxy', 'register', 'volatile', 'memory mapped', 'peripheral', 'driver', 'gpio', 'mock', 'fake', 'unit test', 'portability', 'cmsis'],
  embedded: {
    useCases: [
      {
        title: 'Portable application code',
        text: 'Motor control or UI logic talks to `DigitalOut`, `PwmOut` and `AdcIn` interfaces, and each board provides proxies for its own MCU.'
      },
      {
        title: 'Host-side unit tests',
        text: 'A charger state machine is tested on CI against a fake GPIO and a fake ADC, with no hardware in the loop.'
      },
      {
        title: 'Encapsulating tricky peripherals',
        text: 'Flash controllers, watchdogs and RTCs need unlock keys and ordered writes; the proxy makes the safe sequence the only one available.'
      }
    ],
    notes: [
      'Mark every register `volatile`, and check the struct layout with `static_assert(sizeof(...))` or `offsetof` against the reference manual.',
      'Use the hardware\'s atomic set and reset registers (BSRR on STM32) instead of read-modify-write on the output register, which races with ISRs.',
      'Vendor headers (CMSIS) already define register structs; the proxy can wrap those rather than redefine them.',
      'When no runtime swapping is needed, select the implementation at link time or with a template parameter to remove the virtual call.'
    ]
  },
  cStyle: 'In C the register map is a struct of `volatile` fields, and a macro such as `#define GPIOA ((gpio_regs_t *)0x40020000u)` places it. The proxy is a set of functions taking a pin struct, and the HAL interface is a `const` table of function pointers that the pin struct embeds as its first member.',
  templates: {
    cpp: String.raw`
// Hardware proxy - generic template (C++17, register map + proxy + HAL interface + fake, no heap)
#include <cstdint>

// ---- 1. Register map: mirrors the peripheral (check offsets against your reference manual) ----
struct GpioRegs {
    volatile std::uint32_t MODE;    // 2 bits per pin: 00 input, 01 output
    volatile std::uint32_t IN;      // input level, read-only
    volatile std::uint32_t OUT;     // output latch
    volatile std::uint32_t SET;     // write 1 to set a pin: atomic, no read-modify-write
    volatile std::uint32_t CLR;     // write 1 to clear a pin
};
static_assert(sizeof(GpioRegs) == 5 * sizeof(std::uint32_t), "layout must match the hardware");

// On the target, overlay the struct on the peripheral's base address, for example:
//   GpioRegs& GPIOA = *reinterpret_cast<GpioRegs*>(0x40020000u);

// ---- 2. HAL interfaces: all the application depends on ----
class DigitalOut {
public:
    virtual void write(bool on) = 0;
    virtual void toggle() = 0;
protected:
    ~DigitalOut() = default;
};

class DigitalIn {
public:
    virtual bool read() const = 0;
protected:
    ~DigitalIn() = default;
};

// ---- 3. The proxy: the only code that knows registers and bit meanings ----
class GpioPin final : public DigitalOut, public DigitalIn {
public:
    GpioPin(GpioRegs& port, std::uint8_t pin) : regs_(port), mask_(1u << pin), shift_(2u * pin) {}

    // Read-modify-write of MODE: do it during init, before ISRs or tasks use the port.
    void configureOutput() { regs_.MODE = (regs_.MODE & ~(3u << shift_)) | (1u << shift_); }
    void configureInput()  { regs_.MODE = regs_.MODE & ~(3u << shift_); }

    void write(bool on) override {
        if (on) regs_.SET = mask_;
        else    regs_.CLR = mask_;
    }
    void toggle() override { write((regs_.OUT & mask_) == 0); }
    bool read() const override { return (regs_.IN & mask_) != 0; }

private:
    GpioRegs& regs_;
    std::uint32_t mask_;
    std::uint32_t shift_;
};

// ---- 4. A fake for host tests: same interface, no hardware ----
class FakeDigitalOut final : public DigitalOut {
public:
    void write(bool on) override { level = on; ++writes; }
    void toggle() override { write(!level); }

    bool level = false;
    int writes = 0;
};

// ---- 5. Application code: depends on the interface only ----
class StatusLed {
public:
    explicit StatusLed(DigitalOut& out) : out_(out) {}
    void showFault(bool fault) { out_.write(fault); }
    void heartbeat() { out_.toggle(); }

private:
    DigitalOut& out_;
};

// ---- Example usage ----
static GpioRegs simulatedPort{};    // on the target: the real GPIOA reference

void exampleUsage() {
    GpioPin ledPin(simulatedPort, 5);
    ledPin.configureOutput();
    StatusLed onBoard(ledPin);
    onBoard.heartbeat();

    FakeDigitalOut fake;             // the same application class, tested on the host
    StatusLed underTest(fake);
    underTest.showFault(true);       // fake.level == true, fake.writes == 1
}
`,
    c: String.raw`
/* Hardware proxy in C: register map, proxy functions, and a HAL "interface" as an ops table */
#include <stdbool.h>
#include <stdint.h>

/* ---- 1. Register map: mirrors the peripheral (check offsets against your reference manual) ---- */
typedef struct {
    volatile uint32_t MODE;     /* 2 bits per pin: 00 input, 01 output */
    volatile uint32_t IN;       /* input level, read-only */
    volatile uint32_t OUT;      /* output latch */
    volatile uint32_t SET;      /* write 1 to set a pin: atomic, no read-modify-write */
    volatile uint32_t CLR;      /* write 1 to clear a pin */
} gpio_regs_t;

/* On the target, place the struct at the peripheral's base address, for example:
 *   #define GPIOA ((gpio_regs_t *)0x40020000u) */

/* ---- 2. HAL interface: what the application depends on ---- */
typedef struct digital_out digital_out_t;
typedef struct {
    void (*write)(digital_out_t *self, bool on);
    void (*toggle)(digital_out_t *self);
} digital_out_ops_t;

struct digital_out {
    const digital_out_ops_t *ops;
};

/* ---- 3. The proxy: the only code that knows registers and bit meanings ---- */
typedef struct {
    digital_out_t base;         /* must be first: a gpio_pin_t * converts to digital_out_t * */
    gpio_regs_t *regs;
    uint32_t mask;
    uint32_t shift;
} gpio_pin_t;

static void gpio_write(digital_out_t *self, bool on)
{
    gpio_pin_t *p = (gpio_pin_t *)self;
    if (on) {
        p->regs->SET = p->mask;
    } else {
        p->regs->CLR = p->mask;
    }
}

static void gpio_toggle(digital_out_t *self)
{
    gpio_pin_t *p = (gpio_pin_t *)self;
    gpio_write(self, (p->regs->OUT & p->mask) == 0u);
}

static const digital_out_ops_t gpio_out_ops = { gpio_write, gpio_toggle };

/* Read-modify-write of MODE: do it during init, before ISRs or tasks use the port. */
void gpio_pin_init_output(gpio_pin_t *p, gpio_regs_t *regs, uint8_t pin)
{
    p->base.ops = &gpio_out_ops;
    p->regs = regs;
    p->mask = 1uL << pin;
    p->shift = 2u * pin;
    regs->MODE = (regs->MODE & ~(3uL << p->shift)) | (1uL << p->shift);
}

bool gpio_pin_read(const gpio_pin_t *p)
{
    return (p->regs->IN & p->mask) != 0u;
}

/* ---- 4. A fake for host tests: same interface, no hardware ---- */
typedef struct {
    digital_out_t base;         /* must be first */
    bool level;
    int writes;
} fake_out_t;

static void fake_write(digital_out_t *self, bool on)
{
    fake_out_t *f = (fake_out_t *)self;
    f->level = on;
    f->writes++;
}

static void fake_toggle(digital_out_t *self)
{
    fake_write(self, !((fake_out_t *)self)->level);
}

static const digital_out_ops_t fake_out_ops = { fake_write, fake_toggle };

/* ---- 5. Application code: depends on the interface only ---- */
void status_led_show_fault(digital_out_t *led, bool fault) { led->ops->write(led, fault); }
void status_led_heartbeat(digital_out_t *led) { led->ops->toggle(led); }

/* ---- Example usage ---- */
static gpio_regs_t simulated_port;      /* on the target: GPIOA */

void example_usage(void)
{
    static gpio_pin_t led_pin;
    static fake_out_t fake = { { &fake_out_ops }, false, 0 };

    gpio_pin_init_output(&led_pin, &simulated_port, 5u);
    status_led_heartbeat(&led_pin.base);

    status_led_show_fault(&fake.base, true);    /* the same application code, tested on the host */
}
`
  }
});
