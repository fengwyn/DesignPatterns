DP.registerPattern({
  id: 'mediator',
  name: 'Mediator',
  category: 'behavioral',
  aka: [],
  intent: 'Define an object that encapsulates how a set of objects interact. Mediator promotes loose coupling by keeping objects from referring to each other explicitly.',
  problem: 'Many components react to each other: when the door opens the light turns on, the motor stops and the display shows a warning, unless the machine is in service mode. Direct references form a tangled many-to-many web that is hard to change and to test.',
  solution: 'Introduce a mediator that components notify when something happens. The mediator holds the coordination rules and tells the other components what to do. Each component knows only the mediator.',
  applicability: [
    'A set of objects communicate in well-defined but complex ways.',
    'Reusing an object is hard because it refers to many others.',
    'Behavior spread across several classes should be customisable in one place.'
  ],
  participants: [
    ['Mediator', 'Interface for communicating with colleagues.'],
    ['ConcreteMediator', 'Implements the coordination rules and knows the colleagues.'],
    ['Colleague', 'Each colleague talks to the mediator instead of to other colleagues.']
  ],
  pros: [
    'Replaces many-to-many links with one-to-many.',
    'Interaction rules, including safety interlocks, live in one place.',
    'Colleagues become reusable.'
  ],
  cons: [
    'The mediator can grow into a monolith.',
    'Control flow is less obvious when reading a single colleague.'
  ],
  related: ['facade', 'observer', 'state'],
  keywords: ['coordinator', 'controller', 'supervisor', 'interlock', 'hub', 'many to many', 'wiring', 'ui screen'],
  embedded: {
    useCases: [
      {
        title: 'Appliance and machine control',
        text: 'A `MachineController` coordinates the door switch, motor, heater, pump and UI, so interlocks such as "never heat with the door open" live in one place.'
      },
      {
        title: 'UI screens',
        text: 'A screen mediator coordinates buttons, a rotary encoder, display widgets and settings, so widgets never reference each other.'
      },
      {
        title: 'Vehicle or robot supervisors',
        text: 'Sensors, actuators and operating modes report to a supervisor that resolves conflicts and enforces safety rules.'
      }
    ],
    notes: [
      'Mediator logic is often best written as an explicit state machine (combine it with State).',
      'Keep notifications small (an event enum plus data) so they can be queued when colleagues run in ISRs or other tasks.'
    ]
  },
  cStyle: 'In C, colleagues report events through one `notify` call (a direct call to the mediator module, or a function pointer as in the template), and the mediator is one `switch` statement or state table that calls the other modules\' functions.',
  templates: {
    cpp: String.raw`
// Mediator - generic template (C++17)
#include <cstdint>

enum class Event : std::uint8_t { ButtonPressed, LimitReached, Timeout };

class Mediator;

// ---- Colleague base: knows only the mediator ----
class Colleague {
public:
    explicit Colleague(Mediator& m) : mediator_(m) {}
protected:
    void notify(Event e);
    Mediator& mediator_;
};

// ---- Mediator interface ----
class Mediator {
public:
    virtual ~Mediator() = default;
    virtual void onEvent(Colleague& sender, Event e) = 0;
};

inline void Colleague::notify(Event e) { mediator_.onEvent(*this, e); }

// ---- Concrete colleagues: they never reference each other ----
class Button final : public Colleague {
public:
    using Colleague::Colleague;
    void press() { notify(Event::ButtonPressed); }
};

class Motor final : public Colleague {
public:
    using Colleague::Colleague;
    void start() { running_ = true; }
    void stop() { running_ = false; }
    void limitSwitchHit() { notify(Event::LimitReached); }
    bool running() const { return running_; }
private:
    bool running_ = false;
};

class Indicator final : public Colleague {
public:
    using Colleague::Colleague;
    void set(bool on) { on_ = on; }
    bool on() const { return on_; }
private:
    bool on_ = false;
};

// ---- Concrete mediator: all interaction rules live here ----
class Controller final : public Mediator {
public:
    void attach(Motor& m, Indicator& i) { motor_ = &m; indicator_ = &i; }

    void onEvent(Colleague&, Event e) override {
        if (!motor_ || !indicator_) return;
        switch (e) {
            case Event::ButtonPressed:
                if (motor_->running()) motor_->stop();
                else motor_->start();
                indicator_->set(motor_->running());
                break;
            case Event::LimitReached:
            case Event::Timeout:
                motor_->stop();                  // safety interlock, in one place
                indicator_->set(false);
                break;
        }
    }

private:
    Motor* motor_ = nullptr;
    Indicator* indicator_ = nullptr;
};

// ---- Example usage ----
void exampleUsage() {
    static Controller controller;
    static Button button(controller);
    static Motor motor(controller);
    static Indicator led(controller);
    controller.attach(motor, led);

    button.press();            // motor starts, LED on
    motor.limitSwitchHit();    // motor stops, LED off
}
`,
    c: String.raw`
/* Mediator in C: colleagues hold a pointer to a mediator "interface", never to each other */
#include <stdbool.h>
#include <stddef.h>

typedef enum { EV_BUTTON_PRESSED, EV_LIMIT_REACHED, EV_TIMEOUT } event_t;

/* ---- Mediator interface ---- */
typedef struct mediator mediator_t;
struct mediator {
    void (*notify)(mediator_t *self, event_t ev);
};

/* ---- Colleague base: knows only the mediator ---- */
typedef struct {
    mediator_t *mediator;
} colleague_t;

static void colleague_notify(colleague_t *c, event_t ev)
{
    c->mediator->notify(c->mediator, ev);
}

/* ---- Concrete colleagues ---- */
typedef struct { colleague_t base; } button_t;
typedef struct { colleague_t base; bool running; } motor_t;
typedef struct { colleague_t base; bool on; } indicator_t;

void button_press(button_t *b)              { colleague_notify(&b->base, EV_BUTTON_PRESSED); }
void motor_limit_switch_hit(motor_t *m)     { colleague_notify(&m->base, EV_LIMIT_REACHED); }
static void motor_start(motor_t *m)         { m->running = true; }
static void motor_stop(motor_t *m)          { m->running = false; }
static void indicator_set(indicator_t *i, bool on) { i->on = on; }

/* ---- Concrete mediator: all interaction rules live here ---- */
typedef struct {
    mediator_t base;                         /* first member: usable as a mediator_t */
    motor_t *motor;
    indicator_t *led;
} controller_t;

static void controller_notify(mediator_t *self, event_t ev)
{
    controller_t *c = (controller_t *)self;

    switch (ev) {
    case EV_BUTTON_PRESSED:
        if (c->motor->running) {
            motor_stop(c->motor);
        } else {
            motor_start(c->motor);
        }
        indicator_set(c->led, c->motor->running);
        break;
    case EV_LIMIT_REACHED:
    case EV_TIMEOUT:
        motor_stop(c->motor);                /* safety interlock, in one place */
        indicator_set(c->led, false);
        break;
    default:
        break;
    }
}

void controller_init(controller_t *c, button_t *button, motor_t *motor, indicator_t *led)
{
    c->base.notify = controller_notify;
    c->motor = motor;
    c->led = led;
    button->base.mediator = &c->base;
    motor->base.mediator = &c->base;
    led->base.mediator = &c->base;
}

/* ---- Example usage ---- */
void example_usage(void)
{
    static controller_t controller;
    static button_t button;
    static motor_t motor;
    static indicator_t led;

    controller_init(&controller, &button, &motor, &led);
    button_press(&button);                   /* motor starts, LED on */
    motor_limit_switch_hit(&motor);          /* motor stops, LED off */
}
`,
    python: String.raw`
# Mediator in Python: colleagues report events to one controller; they never call each other
from __future__ import annotations

from abc import ABC, abstractmethod
from enum import Enum, auto


class Event(Enum):
    BUTTON_PRESSED = auto()
    LIMIT_REACHED = auto()
    TIMEOUT = auto()


# ---- Mediator interface ----
class Mediator(ABC):
    @abstractmethod
    def on_event(self, sender: Colleague, event: Event) -> None: ...


# ---- Colleague base: knows only the mediator ----
class Colleague:
    def __init__(self, mediator: Mediator) -> None:
        self._mediator = mediator

    def notify(self, event: Event) -> None:
        self._mediator.on_event(self, event)


# ---- Concrete colleagues: they never reference each other ----
class Button(Colleague):
    def press(self) -> None:
        self.notify(Event.BUTTON_PRESSED)


class Motor(Colleague):
    def __init__(self, mediator: Mediator) -> None:
        super().__init__(mediator)
        self.running = False

    def start(self) -> None:
        self.running = True

    def stop(self) -> None:
        self.running = False

    def limit_switch_hit(self) -> None:
        self.notify(Event.LIMIT_REACHED)


class Indicator(Colleague):
    def __init__(self, mediator: Mediator) -> None:
        super().__init__(mediator)
        self.on = False

    def set(self, on: bool) -> None:
        self.on = on


# ---- Concrete mediator: all interaction rules live here ----
class Controller(Mediator):
    def __init__(self) -> None:
        self._motor: Motor | None = None
        self._indicator: Indicator | None = None

    def attach(self, motor: Motor, indicator: Indicator) -> None:
        self._motor = motor
        self._indicator = indicator

    def on_event(self, sender: Colleague, event: Event) -> None:
        motor, led = self._motor, self._indicator
        if motor is None or led is None:
            return
        if event is Event.BUTTON_PRESSED:
            if motor.running:
                motor.stop()
            else:
                motor.start()
            led.set(motor.running)
        elif event in (Event.LIMIT_REACHED, Event.TIMEOUT):
            motor.stop()                    # safety interlock, in one place
            led.set(False)


# ---- Example usage ----
if __name__ == "__main__":
    controller = Controller()
    button = Button(controller)
    motor = Motor(controller)
    led = Indicator(controller)
    controller.attach(motor, led)

    button.press()                          # motor starts, LED on
    assert motor.running and led.on
    motor.limit_switch_hit()                # motor stops, LED off
    assert not motor.running and not led.on
`
  }
});
