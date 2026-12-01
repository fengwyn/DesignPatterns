DP.registerPattern({
  id: 'safe-state',
  name: 'Safe state',
  category: 'embedded',
  group: 'reliability',
  aka: ['Fail-safe', 'Degraded mode', 'Limp-home mode'],
  intent: 'Define in advance the output configuration that is harmless (heater off, motor braked, valves closed), enter it immediately and from any context when a serious fault is detected, and keep it until the fault is gone and someone acknowledges it; for lesser faults, keep running in a degraded mode.',
  problem: 'Faults show up deep in different modules: an overtemperature in the control loop, a dead sensor in a driver, a brown-out in an ISR, a HardFault anywhere. Each one reacts on its own, some leave outputs energized, and the system can drift straight back into operation while the fault is still there.',
  solution: 'Centralize fault handling in one safety manager. Faults are bits that are latched when raised. A classification decides whether the set of latched faults means normal, degraded or safe operation, and the mode only escalates by itself. Entering the safe state calls one function that drives every output to its safe level with direct register writes, usable even from a fault handler. All output commands pass through the manager, which limits or blocks them by mode. Leaving the safe state needs every active fault to be gone and an explicit acknowledgement.',
  applicability: [
    'Outputs can cause harm or damage if left in the wrong state: heaters, motors, valves, high voltage.',
    'Some faults allow continued, reduced operation while others must stop everything.',
    'Faults can be detected in ISRs and in fault handlers, not just in tasks.',
    'Recovery must be deliberate, not automatic, after a serious fault.'
  ],
  participants: [
    ['Fault set', 'Bits for every detectable fault, latched until acknowledged.'],
    ['Classification', 'Maps the latched faults to normal, degraded or safe.'],
    ['Safe-state routine', 'Drives all outputs to safe levels; no RTOS, locks or allocation.'],
    ['Safety manager', 'Raises, latches and acknowledges faults, and gates every output command.']
  ],
  pros: [
    'One reviewed place defines what "safe" means, which simplifies safety analysis.',
    'The safe-state routine works from any context, including HardFault handlers.',
    'Latching prevents silent oscillation between running and faulted.',
    'Degraded modes keep the product useful when a fault is not dangerous.'
  ],
  cons: [
    'Every output path must go through the manager; one bypass defeats it.',
    'A fault classification that is too strict causes nuisance trips; too loose is unsafe.',
    'Software alone is rarely enough: hardware defaults and interlocks must agree with it.'
  ],
  related: ['watchdog', 'state', 'hierarchical-state-machine', 'mediator', 'retry-backoff'],
  keywords: ['safe state', 'fail safe', 'fault', 'degraded', 'limp home', 'safety', 'iec 61508', 'iso 26262', 'latch', 'acknowledge', 'hardfault', 'interlock', 'emergency stop'],
  embedded: {
    useCases: [
      {
        title: 'Heaters and power electronics',
        text: 'Overtemperature or a supply fault switches PWM off and opens the contactor at once; losing one of two temperature sensors only limits the power.'
      },
      {
        title: 'Motor drives',
        text: 'An overcurrent ISR or a HardFault applies the brake and disables the gate drivers before anything else runs.'
      },
      {
        title: 'Automotive limp-home',
        text: 'A failed throttle sensor puts the controller into a reduced-power mode that still lets the vehicle reach a safe place.'
      }
    ],
    notes: [
      'Make the hardware agree: pull resistors and reset values should put outputs in their safe state during reset and before the firmware starts.',
      'Keep `forceOutputsSafe()` tiny and free of dependencies, and call it from HardFault, NMI and the watchdog early-warning interrupt.',
      'Re-assert the safe outputs every cycle while in the safe state, in case some other code writes them.',
      'Record every raised fault with a timestamp; the fault log is what makes field failures diagnosable.'
    ]
  },
  cStyle: 'In C the manager is a module with `static` fault masks and mode, functions `safety_raise()`, `safety_acknowledge()` and output-gating helpers, and a separate `force_outputs_safe()` written with direct register access so that fault handlers can call it.',
  templates: {
    cpp: String.raw`
// Safe state - generic template (C++17, latched faults, degraded and safe modes, no heap)
#include <cstdint>

// ---- Port (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }

// Drive every output to its safe level with direct register writes. Callable from any context,
// including HardFault: no RTOS calls, no locks, no allocation, nothing that can block.
inline void forceOutputsSafe() { /* heater PWM = 0, motor brake on, valves closed, contactor open */ }
}  // namespace port

enum Fault : std::uint32_t {
    kOverTemperature = 1u << 0,
    kSensorAFailed   = 1u << 1,
    kSensorBFailed   = 1u << 2,
    kSupplyLow       = 1u << 3,
};

enum class Mode : std::uint8_t { Normal = 0, Degraded = 1, Safe = 2 };

class SafetyManager {
public:
    // Which faults stop everything, and which only degrade. Review this with the safety analysis.
    static Mode classify(std::uint32_t faults) {
        constexpr std::uint32_t kAlwaysSafe = kOverTemperature | kSupplyLow;
        constexpr std::uint32_t kBothSensors = kSensorAFailed | kSensorBFailed;
        if ((faults & kAlwaysSafe) != 0) return Mode::Safe;
        if ((faults & kBothSensors) == kBothSensors) return Mode::Safe;   // no temperature at all
        if (faults != 0) return Mode::Degraded;
        return Mode::Normal;
    }

    // Any context, including ISRs. Latches the fault; the mode only ever escalates here.
    void raise(std::uint32_t faults) {
        const std::uint32_t s = port::irqSave();
        active_ |= faults;
        latched_ |= faults;
        const Mode m = classify(latched_);
        if (m > mode_) {
            mode_ = m;
            if (m == Mode::Safe) port::forceOutputsSafe();
        }
        port::irqRestore(s);
    }

    // The condition has gone away (sensor reads again). The fault stays latched until acknowledged.
    void conditionCleared(std::uint32_t faults) {
        const std::uint32_t s = port::irqSave();
        active_ &= ~faults;
        port::irqRestore(s);
    }

    // Explicit acknowledgement (operator, service tool, supervisor). Steps down only as far as
    // the faults that are still active allow. Returns the new mode.
    Mode acknowledge() {
        const std::uint32_t s = port::irqSave();
        latched_ = active_;
        mode_ = classify(latched_);
        port::irqRestore(s);
        return mode_;
    }

    // Every output command goes through the manager.
    std::uint8_t limitHeaterPercent(std::uint8_t requested) const {
        switch (mode_) {
        case Mode::Normal:   return requested;
        case Mode::Degraded: return requested > 50 ? 50 : requested;   // limp-home: half power
        case Mode::Safe:     return 0;
        }
        return 0;
    }

    // Call every control cycle: keeps the outputs safe even if other code writes them.
    void enforce() const {
        if (mode_ == Mode::Safe) port::forceOutputsSafe();
    }

    Mode mode() const { return mode_; }
    std::uint32_t latched() const { return latched_; }

private:
    volatile std::uint32_t active_ = 0;
    volatile std::uint32_t latched_ = 0;
    volatile Mode mode_ = Mode::Normal;
};

static SafetyManager safety;

// The CPU itself failed: make the outputs safe, then let the watchdog reset the MCU.
extern "C" void HardFault_Handler() {
    port::forceOutputsSafe();
    for (;;) {
    }
}

// ---- Example usage: one step of the heater control task ----
static bool sensorValid(std::int16_t celsius) { return celsius > -40 && celsius < 200; }

std::uint8_t heaterControlStep(std::int16_t tempA, std::int16_t tempB, std::uint8_t requestedPercent) {
    const bool aOk = sensorValid(tempA);
    const bool bOk = sensorValid(tempB);
    if (aOk) safety.conditionCleared(kSensorAFailed); else safety.raise(kSensorAFailed);
    if (bOk) safety.conditionCleared(kSensorBFailed); else safety.raise(kSensorBFailed);

    const std::int16_t hottest = !aOk ? tempB : !bOk ? tempA : (tempA > tempB ? tempA : tempB);
    if ((aOk || bOk) && hottest > 90) safety.raise(kOverTemperature);
    else if (aOk || bOk) safety.conditionCleared(kOverTemperature);

    const std::uint8_t power = safety.limitHeaterPercent(requestedPercent);
    // write 'power' to the PWM compare register
    safety.enforce();
    return power;
}
`,
    c: String.raw`
/* Safe state in C: latched faults, degraded and safe modes, one routine that makes outputs safe */
#include <stdbool.h>
#include <stdint.h>

/* ---- Port (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }

/* Drive every output to its safe level with direct register writes. Callable from any context,
 * including HardFault: no RTOS calls, no locks, no allocation, nothing that can block. */
static void force_outputs_safe(void)
{
    /* heater PWM = 0, motor brake on, valves closed, contactor open */
}

#define FAULT_OVER_TEMPERATURE (1uL << 0)
#define FAULT_SENSOR_A         (1uL << 1)
#define FAULT_SENSOR_B         (1uL << 2)
#define FAULT_SUPPLY_LOW       (1uL << 3)

typedef enum { MODE_NORMAL = 0, MODE_DEGRADED = 1, MODE_SAFE = 2 } safety_mode_t;

static volatile uint32_t faults_active;
static volatile uint32_t faults_latched;
static volatile safety_mode_t safety_mode = MODE_NORMAL;

/* Which faults stop everything, and which only degrade. Review this with the safety analysis. */
static safety_mode_t classify(uint32_t faults)
{
    const uint32_t always_safe = FAULT_OVER_TEMPERATURE | FAULT_SUPPLY_LOW;
    const uint32_t both_sensors = FAULT_SENSOR_A | FAULT_SENSOR_B;
    if ((faults & always_safe) != 0u) {
        return MODE_SAFE;
    }
    if ((faults & both_sensors) == both_sensors) {
        return MODE_SAFE;               /* no temperature at all */
    }
    return faults != 0u ? MODE_DEGRADED : MODE_NORMAL;
}

/* Any context, including ISRs. Latches the fault; the mode only ever escalates here. */
void safety_raise(uint32_t faults)
{
    safety_mode_t m;
    uint32_t s = irq_save();
    faults_active |= faults;
    faults_latched |= faults;
    m = classify(faults_latched);
    if (m > safety_mode) {
        safety_mode = m;
        if (m == MODE_SAFE) {
            force_outputs_safe();
        }
    }
    irq_restore(s);
}

/* The condition has gone away. The fault stays latched until acknowledged. */
void safety_condition_cleared(uint32_t faults)
{
    uint32_t s = irq_save();
    faults_active &= ~faults;
    irq_restore(s);
}

/* Explicit acknowledgement. Steps down only as far as the still-active faults allow. */
safety_mode_t safety_acknowledge(void)
{
    uint32_t s = irq_save();
    faults_latched = faults_active;
    safety_mode = classify(faults_latched);
    irq_restore(s);
    return safety_mode;
}

/* Every output command goes through the manager. */
uint8_t safety_limit_heater_percent(uint8_t requested)
{
    switch (safety_mode) {
    case MODE_NORMAL:   return requested;
    case MODE_DEGRADED: return requested > 50u ? 50u : requested;   /* limp-home: half power */
    case MODE_SAFE:     return 0u;
    }
    return 0u;
}

/* Call every control cycle: keeps the outputs safe even if other code writes them. */
void safety_enforce(void)
{
    if (safety_mode == MODE_SAFE) {
        force_outputs_safe();
    }
}

/* The CPU itself failed: make the outputs safe, then let the watchdog reset the MCU. */
void HardFault_Handler(void)
{
    force_outputs_safe();
    for (;;) {
    }
}

/* ---- Example usage: one step of the heater control task ---- */
static bool sensor_valid(int16_t celsius) { return celsius > -40 && celsius < 200; }

uint8_t heater_control_step(int16_t temp_a, int16_t temp_b, uint8_t requested_percent)
{
    bool a_ok = sensor_valid(temp_a);
    bool b_ok = sensor_valid(temp_b);
    int16_t hottest;
    uint8_t power;

    if (a_ok) { safety_condition_cleared(FAULT_SENSOR_A); } else { safety_raise(FAULT_SENSOR_A); }
    if (b_ok) { safety_condition_cleared(FAULT_SENSOR_B); } else { safety_raise(FAULT_SENSOR_B); }

    hottest = !a_ok ? temp_b : !b_ok ? temp_a : (temp_a > temp_b ? temp_a : temp_b);
    if ((a_ok || b_ok) && hottest > 90) {
        safety_raise(FAULT_OVER_TEMPERATURE);
    } else if (a_ok || b_ok) {
        safety_condition_cleared(FAULT_OVER_TEMPERATURE);
    }

    power = safety_limit_heater_percent(requested_percent);
    /* write 'power' to the PWM compare register */
    safety_enforce();
    return power;
}
`
  }
});
