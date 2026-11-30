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
  cStyle: 'In C, colleagues call `mediator_notify(EVENT_DOOR_OPENED)`, and the mediator module is one `switch` statement or state table that calls the other modules\' functions.',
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
`
  }
});
