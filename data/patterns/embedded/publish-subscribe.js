DP.registerPattern({
  id: 'publish-subscribe',
  name: 'Publish-subscribe',
  category: 'embedded',
  group: 'events',
  aka: ['Event bus', 'Topic-based messaging', 'Software bus'],
  intent: 'Decouple the modules that produce data from the modules that use it: publishers send messages to a topic on a bus, subscribers register for topics, and neither knows the other exists.',
  problem: 'The temperature driver calls the fan controller, the display and the logger directly, so adding a consumer means editing the driver, and the driver cannot be reused or tested without all of them. With Observer the consumers still need a reference to the specific subject they watch.',
  solution: 'Put a bus between them. Messages carry a topic ID and a small payload. Subscribers register a handler for a topic at initialization; a publisher hands a message to the bus, which calls every handler registered for that topic. Publishing from an ISR goes into a small queue instead, and a `pump()` call in task context delivers those messages later.',
  applicability: [
    'Several consumers need the same data, and the set of consumers changes between products or builds.',
    'Drivers should not depend on application modules.',
    'Data comes from ISRs but should be handled in task context.',
    'You want to log or trace all traffic between modules at one point.'
  ],
  participants: [
    ['Topic', 'An ID for a kind of message, known to both sides.'],
    ['Message', 'Topic, timestamp and a small payload, passed by value.'],
    ['Bus', 'Holds the subscription table, delivers messages, queues those published from ISRs.'],
    ['Publisher and subscriber', 'Know only the bus and the topic IDs, never each other.']
  ],
  pros: [
    'Publishers and subscribers are fully decoupled; either side can be replaced or tested alone.',
    'Adding a consumer is one `subscribe()` call, with no change to the producer.',
    'One choke point for tracing, logging and recording traffic.',
    'Static subscriber table and queue: no heap, predictable memory.'
  ],
  cons: [
    'Control flow is indirect, so "who reacts to this?" needs a search or a trace.',
    'Synchronous delivery runs every handler in the publisher\'s context, so one slow handler delays the publisher.',
    'Topics and payload layouts become a shared contract that needs managing.'
  ],
  related: ['observer', 'mediator', 'event-loop', 'active-object'],
  keywords: ['publish', 'subscribe', 'pub sub', 'pubsub', 'event bus', 'topic', 'message', 'broker', 'decouple', 'uorb', 'zbus'],
  embedded: {
    useCases: [
      {
        title: 'Sensor data distribution',
        text: 'The IMU driver publishes attitude samples; the controller, the telemetry link and the logger subscribe, as in PX4 uORB or Zephyr zbus.'
      },
      {
        title: 'System status events',
        text: 'Battery low, USB connected or overtemperature are published once and handled by whichever modules care: display, charger, power manager.'
      },
      {
        title: 'Product variants',
        text: 'The same drivers ship in several products; each product subscribes a different set of application modules without touching driver code.'
      }
    ],
    notes: [
      'Subscribe during initialization, before interrupts and tasks start, so the table never changes while it is being read.',
      'Never call handlers from an ISR: publish into the queue there and deliver with `pump()` in task context.',
      'Keep payloads small and by value. For large data, publish a pointer to a pool block or a double buffer, and define who releases it.',
      'A trace hook in `publish()` that records topic and timestamp is cheap and invaluable in the field.'
    ]
  },
  cStyle: 'In C the bus is a static array of `{topic, handler, context}` structs, and handlers are function pointers that take the message and a `void *` context for the subscriber\'s own data. A topic `enum` and a message struct with a named union payload are shared through one header.',
  templates: {
    cpp: String.raw`
// Publish-subscribe - generic template (C++17, static subscriber table, ISR-safe queued publish, no heap)
#include <cstddef>
#include <cstdint>

// ---- Port: interrupt masking for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
}  // namespace port

// ---- The shared contract: topics and the message format ----
enum class Topic : std::uint8_t { TemperatureC, BatteryLow, ButtonPressed, Count };

struct Message {
    Topic topic;
    std::uint32_t timestamp;
    union Payload {
        std::int32_t i32;
        float f32;
        std::uint8_t bytes[4];
    } data;
};

using Handler = void (*)(const Message& msg, void* context);

// ---- The bus ----
class EventBus {
public:
    static constexpr std::size_t kMaxSubscribers = 16;
    static constexpr std::size_t kQueueDepth = 8;

    // Subscribe during initialization, before interrupts and tasks start.
    bool subscribe(Topic topic, Handler handler, void* context = nullptr) {
        if (count_ == kMaxSubscribers || handler == nullptr) return false;
        subs_[count_++] = Subscription{topic, handler, context};
        return true;
    }

    // Synchronous: every subscriber runs now, in the publisher's context. Not from ISRs.
    void publish(const Message& msg) const {
        for (std::size_t i = 0; i < count_; ++i) {
            if (subs_[i].topic == msg.topic) subs_[i].handler(msg, subs_[i].context);
        }
    }

    // Deferred: safe from an ISR. Delivered later by pump().
    bool publishFromIsr(const Message& msg) {
        const std::uint32_t s = port::irqSave();
        const bool ok = pending_ < kQueueDepth;
        if (ok) {
            queue_[(head_ + pending_) % kQueueDepth] = msg;
            ++pending_;
        } else {
            ++dropped_;
        }
        port::irqRestore(s);
        return ok;
    }

    // Call from the main loop or a task: delivers everything queued by publishFromIsr().
    void pump() {
        Message msg{};
        while (take(msg)) publish(msg);
    }

    std::uint32_t dropped() const { return dropped_; }

private:
    struct Subscription {
        Topic topic;
        Handler handler;
        void* context;
    };

    bool take(Message& msg) {
        const std::uint32_t s = port::irqSave();
        const bool got = pending_ > 0;
        if (got) {
            msg = queue_[head_];
            head_ = (head_ + 1) % kQueueDepth;
            --pending_;
        }
        port::irqRestore(s);
        return got;
    }

    Subscription subs_[kMaxSubscribers] = {};
    std::size_t count_ = 0;
    Message queue_[kQueueDepth] = {};
    std::size_t head_ = 0;
    std::size_t pending_ = 0;
    std::uint32_t dropped_ = 0;
};

static EventBus bus;

// ---- A subscriber: knows the bus and the topic, not the sensor driver ----
class FanController {
public:
    void attach(EventBus& b) { b.subscribe(Topic::TemperatureC, &FanController::onTemperature, this); }
    std::uint8_t duty() const { return duty_; }

private:
    static void onTemperature(const Message& msg, void* self) {
        static_cast<FanController*>(self)->update(msg.data.i32);
    }
    void update(std::int32_t celsius) { duty_ = celsius > 60 ? 100 : celsius > 40 ? 50 : 0; }

    std::uint8_t duty_ = 0;
};

static void logAnything(const Message& msg, void*) { (void)msg; /* write topic, time, payload to the log */ }

static FanController fan;

// ---- Publishers: know the bus and the topic, not who listens ----
static std::uint32_t nowMs() { return 0; /* your millisecond tick */ }

void temperatureTask(std::int32_t celsius) {
    Message m{Topic::TemperatureC, nowMs(), {celsius}};
    bus.publish(m);
}

extern "C" void EXTI0_IRQHandler() {
    Message m{Topic::ButtonPressed, nowMs(), {0}};
    bus.publishFromIsr(m);
}

// ---- Example usage ----
void exampleUsage() {
    fan.attach(bus);
    bus.subscribe(Topic::TemperatureC, logAnything);
    bus.subscribe(Topic::ButtonPressed, logAnything);

    temperatureTask(55);     // fan.duty() == 50, and the logger saw it
    bus.pump();              // in the main loop: delivers messages published from ISRs
}
`,
    c: String.raw`
/* Publish-subscribe in C: a static subscription table, handlers with a context pointer */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }

/* ---- The shared contract (one header): topics and the message format ---- */
typedef enum { TOPIC_TEMPERATURE_C, TOPIC_BATTERY_LOW, TOPIC_BUTTON_PRESSED, TOPIC_COUNT } topic_t;

typedef struct {
    uint8_t topic;
    uint32_t timestamp;
    union {
        int32_t i32;
        float f32;
        uint8_t bytes[4];
    } data;
} message_t;

typedef void (*handler_fn)(const message_t *msg, void *context);

/* ---- The bus ---- */
#define BUS_MAX_SUBSCRIBERS 16u
#define BUS_QUEUE_DEPTH     8u

typedef struct {
    uint8_t topic;
    handler_fn handler;
    void *context;
} subscription_t;

static subscription_t subs[BUS_MAX_SUBSCRIBERS];
static size_t sub_count;
static message_t queue[BUS_QUEUE_DEPTH];
static uint8_t q_head;
static uint8_t q_pending;
static uint32_t q_dropped;

/* Subscribe during initialization, before interrupts and tasks start. */
bool bus_subscribe(topic_t topic, handler_fn handler, void *context)
{
    if (sub_count == BUS_MAX_SUBSCRIBERS || handler == NULL) {
        return false;
    }
    subs[sub_count].topic = (uint8_t)topic;
    subs[sub_count].handler = handler;
    subs[sub_count].context = context;
    sub_count++;
    return true;
}

/* Synchronous: every subscriber runs now, in the publisher's context. Not from ISRs. */
void bus_publish(const message_t *msg)
{
    size_t i;
    for (i = 0; i < sub_count; i++) {
        if (subs[i].topic == msg->topic) {
            subs[i].handler(msg, subs[i].context);
        }
    }
}

/* Deferred: safe from an ISR. Delivered later by bus_pump(). */
bool bus_publish_from_isr(const message_t *msg)
{
    bool ok;
    uint32_t s = irq_save();
    ok = q_pending < BUS_QUEUE_DEPTH;
    if (ok) {
        queue[(q_head + q_pending) % BUS_QUEUE_DEPTH] = *msg;
        q_pending++;
    } else {
        q_dropped++;
    }
    irq_restore(s);
    return ok;
}

/* Call from the main loop or a task: delivers everything queued from ISRs. */
void bus_pump(void)
{
    for (;;) {
        message_t msg;
        bool got;
        uint32_t s = irq_save();
        got = q_pending > 0u;
        if (got) {
            msg = queue[q_head];
            q_head = (uint8_t)((q_head + 1u) % BUS_QUEUE_DEPTH);
            q_pending--;
        }
        irq_restore(s);
        if (!got) {
            return;
        }
        bus_publish(&msg);
    }
}

/* ---- A subscriber: knows the bus and the topic, not the sensor driver ---- */
typedef struct {
    uint8_t duty;
} fan_controller_t;

static void fan_on_temperature(const message_t *msg, void *context)
{
    fan_controller_t *fan = (fan_controller_t *)context;
    int32_t c = msg->data.i32;
    fan->duty = (uint8_t)(c > 60 ? 100 : c > 40 ? 50 : 0);
}

static void log_anything(const message_t *msg, void *context)
{
    (void)msg;
    (void)context;      /* write topic, time and payload to the log */
}

static fan_controller_t fan;

/* ---- Publishers: know the bus and the topic, not who listens ---- */
static uint32_t now_ms(void) { return 0u; /* your millisecond tick */ }

void temperature_task(int32_t celsius)
{
    message_t m;
    m.topic = TOPIC_TEMPERATURE_C;
    m.timestamp = now_ms();
    m.data.i32 = celsius;
    bus_publish(&m);
}

void EXTI0_IRQHandler(void)
{
    message_t m;
    m.topic = TOPIC_BUTTON_PRESSED;
    m.timestamp = now_ms();
    m.data.i32 = 0;
    (void)bus_publish_from_isr(&m);
}

/* ---- Example usage ---- */
void example_usage(void)
{
    (void)bus_subscribe(TOPIC_TEMPERATURE_C, fan_on_temperature, &fan);
    (void)bus_subscribe(TOPIC_TEMPERATURE_C, log_anything, NULL);
    (void)bus_subscribe(TOPIC_BUTTON_PRESSED, log_anything, NULL);

    temperature_task(55);   /* fan.duty == 50, and the logger saw it */
    bus_pump();             /* in the main loop: delivers messages published from ISRs */
}
`
  }
});
