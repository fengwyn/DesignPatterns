DP.registerPattern({
  id: 'observer',
  name: 'Observer',
  category: 'behavioral',
  aka: ['Dependents', 'Publish-Subscribe'],
  intent: 'Define a one-to-many dependency between objects so that when one object changes state, all its dependents are notified and updated automatically.',
  problem: 'Several modules care about the same change (a new sensor reading, a button press, battery low, connection lost), but the producer should not know about the logger, the display, the alarm, and whatever gets added next.',
  solution: 'The subject keeps a list of observers that implement a common notification interface and notifies all of them when its state changes. Observers subscribe and unsubscribe at runtime, and the subject never knows their concrete types.',
  applicability: [
    'A change to one object requires changing others, and you do not know how many.',
    'An object should notify others without making assumptions about who they are.',
    'You want to add listeners without modifying the producer.'
  ],
  participants: [
    ['Subject', 'Knows its observers and provides subscribe and unsubscribe.'],
    ['Observer', 'Defines the notification interface.'],
    ['ConcreteSubject', 'Holds the state of interest and notifies observers when it changes.'],
    ['ConcreteObserver', 'Reacts to notifications.']
  ],
  pros: [
    'Producer and consumers are loosely coupled.',
    'Broadcast to any number of listeners.',
    'New observers need no change to the subject.'
  ],
  cons: [
    'Unexpected cascades of updates.',
    'Notification order is usually not guaranteed.',
    'Observers left registered after they are destroyed cause dangling calls.',
    'Notifying many observers can be too slow for time-critical code.'
  ],
  related: ['mediator', 'singleton', 'command', 'publish-subscribe'],
  keywords: ['publish subscribe', 'pub sub', 'callback', 'listener', 'event', 'notify', 'subscribe', 'signal', 'slot'],
  embedded: {
    useCases: [
      {
        title: 'Distributing sensor data',
        text: 'A sampling module publishes each new reading; the display, data logger, alarm checker and BLE notifier subscribe independently.'
      },
      {
        title: 'System events',
        text: 'Battery-low, USB-connected or entering-sleep events notify the modules that need to save state or reduce power.'
      },
      {
        title: 'Driver callbacks',
        text: 'GPIO, button and timer drivers that offer "register a callback" APIs are the Observer pattern in its simplest form.'
      }
    ],
    notes: [
      'Use a fixed-capacity observer array; avoid `std::vector` and `std::function` if they would allocate.',
      'If the subject changes in an ISR, do not run the observers there. Set a flag or post an event, and notify from task context.',
      'Unsubscribe before an observer is destroyed.'
    ]
  },
  cStyle: 'In C, observers are `{ void (*cb)(void *ctx, const event_t *e); void *ctx; }` entries in a static array. `subject_subscribe()` fills a slot and `subject_notify()` loops over the slots.',
  templates: {
    cpp: String.raw`
// Observer - generic template (C++17, fixed capacity, no heap)
#include <array>
#include <cstddef>
#include <cstdint>

struct Event {
    std::uint8_t id;
    std::int32_t value;
};

// ---- Observer interface ----
class Observer {
public:
    virtual ~Observer() = default;
    virtual void onNotify(const Event& e) = 0;
};

// ---- Subject: keeps a list of observers and notifies them ----
template <std::size_t MaxObservers>
class Subject {
public:
    bool subscribe(Observer& o) {
        for (auto& slot : observers_) {
            if (!slot) { slot = &o; return true; }
        }
        return false;                                   // no free slot
    }

    void unsubscribe(Observer& o) {
        for (auto& slot : observers_) {
            if (slot == &o) slot = nullptr;
        }
    }

protected:
    void notify(const Event& e) {
        for (Observer* o : observers_) {
            if (o) o->onNotify(e);
        }
    }

private:
    std::array<Observer*, MaxObservers> observers_{};
};

// ---- Concrete subject ----
class SensorSubject final : public Subject<4> {
public:
    void newSample(std::int32_t value) {               // call from task context, not from an ISR
        last_ = value;
        notify(Event{1, value});
    }
    std::int32_t last() const { return last_; }
private:
    std::int32_t last_ = 0;
};

// ---- Concrete observers ----
class DisplayObserver final : public Observer {
public:
    void onNotify(const Event& e) override { shown_ = e.value; /* redraw */ }
private:
    std::int32_t shown_ = 0;
};

class AlarmObserver final : public Observer {
public:
    explicit AlarmObserver(std::int32_t limit) : limit_(limit) {}
    void onNotify(const Event& e) override { active_ = e.value > limit_; }
    bool active() const { return active_; }
private:
    std::int32_t limit_;
    bool active_ = false;
};

// ---- Example usage ----
void exampleUsage() {
    static SensorSubject sensor;
    static DisplayObserver display;
    static AlarmObserver alarm(80);

    sensor.subscribe(display);
    sensor.subscribe(alarm);
    sensor.newSample(85);          // both observers are notified; alarm.active() == true
    sensor.unsubscribe(display);
}
`,
    c: String.raw`
/* Observer in C: a callback registry with a fixed number of slots */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint8_t id;
    int32_t value;
} event_t;

typedef void (*observer_fn)(void *ctx, const event_t *e);

typedef struct {
    observer_fn fn;
    void *ctx;
} observer_t;

#define MAX_OBSERVERS 4u
static observer_t s_observers[MAX_OBSERVERS];

bool subject_subscribe(observer_fn fn, void *ctx)
{
    for (size_t i = 0; i < MAX_OBSERVERS; ++i) {
        if (s_observers[i].fn == NULL) {
            s_observers[i].fn = fn;
            s_observers[i].ctx = ctx;
            return true;
        }
    }
    return false;                                   /* no free slot */
}

void subject_unsubscribe(observer_fn fn, void *ctx)
{
    for (size_t i = 0; i < MAX_OBSERVERS; ++i) {
        if (s_observers[i].fn == fn && s_observers[i].ctx == ctx) {
            s_observers[i].fn = NULL;
        }
    }
}

static void subject_notify(const event_t *e)
{
    for (size_t i = 0; i < MAX_OBSERVERS; ++i) {
        if (s_observers[i].fn != NULL) {
            s_observers[i].fn(s_observers[i].ctx, e);
        }
    }
}

/* ---- Producer: called from the main loop after the ISR set a "data ready" flag ---- */
void sensor_process_sample(int32_t value)
{
    const event_t e = { 1u, value };
    subject_notify(&e);
}

/* ---- An observer ---- */
static int32_t s_display_value;

static void display_on_event(void *ctx, const event_t *e)
{
    *(int32_t *)ctx = e->value;                     /* redraw */
}

void example_usage(void)
{
    (void)subject_subscribe(display_on_event, &s_display_value);
    sensor_process_sample(85);
}
`,
    python: String.raw`
# Observer in Python: a subject notifies registered observers; or connect plain callables
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Callable


@dataclass(frozen=True)
class Event:
    id: int
    value: int


# ---- Observer interface ----
class Observer(ABC):
    @abstractmethod
    def on_notify(self, event: Event) -> None: ...


# ---- Subject: keeps a list of observers and notifies them ----
class Subject:
    def __init__(self) -> None:
        self._observers: list[Observer] = []

    def subscribe(self, observer: Observer) -> None:
        if observer not in self._observers:
            self._observers.append(observer)

    def unsubscribe(self, observer: Observer) -> None:
        if observer in self._observers:
            self._observers.remove(observer)

    def notify(self, event: Event) -> None:
        for observer in list(self._observers):  # a copy: observers may unsubscribe meanwhile
            observer.on_notify(event)


# ---- Concrete subject ----
class SensorSubject(Subject):
    def __init__(self) -> None:
        super().__init__()
        self.last = 0

    def new_sample(self, value: int) -> None:
        self.last = value
        self.notify(Event(1, value))


# ---- Concrete observers ----
class DisplayObserver(Observer):
    def __init__(self) -> None:
        self.shown = 0

    def on_notify(self, event: Event) -> None:
        self.shown = event.value            # redraw


class AlarmObserver(Observer):
    def __init__(self, limit: int) -> None:
        self._limit = limit
        self.active = False

    def on_notify(self, event: Event) -> None:
        self.active = event.value > self._limit


# ---- Variant: observers are plain callables (functions, bound methods, lambdas) ----
# Use weakref.WeakMethod if a subscriber may be deleted while still connected.
class Signal:
    def __init__(self) -> None:
        self._slots: list[Callable[[Event], None]] = []

    def connect(self, slot: Callable[[Event], None]) -> None:
        self._slots.append(slot)

    def disconnect(self, slot: Callable[[Event], None]) -> None:
        self._slots.remove(slot)

    def emit(self, event: Event) -> None:
        for slot in list(self._slots):
            slot(event)


# ---- Example usage ----
if __name__ == "__main__":
    sensor = SensorSubject()
    display = DisplayObserver()
    alarm = AlarmObserver(80)

    sensor.subscribe(display)
    sensor.subscribe(alarm)
    sensor.new_sample(85)                   # both observers are notified
    assert display.shown == 85 and alarm.active
    sensor.unsubscribe(display)

    received: list[int] = []
    changed = Signal()
    changed.connect(lambda e: received.append(e.value))
    changed.emit(Event(2, 7))
    assert received == [7]
`
  }
});
