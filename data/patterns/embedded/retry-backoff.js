DP.registerPattern({
  id: 'retry-backoff',
  name: 'Retry with backoff',
  category: 'embedded',
  group: 'reliability',
  aka: ['Exponential backoff', 'Retry policy'],
  intent: 'Recover from transient failures by retrying an operation after a delay that grows with each failure, with random jitter and a limit, without blocking the rest of the firmware while waiting.',
  problem: 'An I2C sensor NACKs now and then, a modem refuses to attach for a minute, a server is briefly down. Failing at once loses data; retrying in a tight loop floods the bus or the network, wastes power and, when a thousand devices do it at once after an outage, keeps the server down. A `delay()` between attempts blocks everything else.',
  solution: 'Wrap the operation in a small retry state machine polled from the main loop or a task. After a failure it computes the next delay as the base delay doubled per failure, capped at a maximum, with random jitter so that devices do not retry in lockstep. It schedules the next attempt with a wrap-safe timestamp and returns immediately. It distinguishes transient errors, which are retried, from permanent ones, which are not, and gives up after a maximum number of attempts.',
  applicability: [
    'Failures are often transient: bus glitches, busy peripherals, radio links, servers.',
    'Waiting must not block other work.',
    'Many devices may retry against the same server or bus at the same time.',
    'There must be a clear point where the firmware gives up and reports the failure.'
  ],
  participants: [
    ['Operation', 'One attempt that reports success, a transient error or a permanent error.'],
    ['Retry policy', 'Base delay, maximum delay and maximum number of attempts.'],
    ['Backoff', 'Computes each delay: exponential growth, cap and jitter.'],
    ['Retrier', 'Non-blocking state machine that decides when to try again and when to stop.']
  ],
  pros: [
    'Rides through transient faults without user-visible failures.',
    'Exponential growth limits load on a failing bus, peripheral or server.',
    'Jitter avoids synchronized retry storms across a fleet.',
    'Non-blocking: the rest of the system keeps running while waiting.'
  ],
  cons: [
    'Adds latency before a real failure is reported.',
    'Retrying operations with side effects can duplicate them unless they are idempotent.',
    'The policy needs tuning per operation; one size rarely fits all.'
  ],
  related: ['state', 'safe-state', 'watchdog', 'strategy'],
  keywords: ['retry', 'backoff', 'exponential', 'jitter', 'timeout', 'transient', 'fault tolerance', 'reconnect', 'modem', 'i2c', 'nack', 'network', 'thundering herd'],
  embedded: {
    useCases: [
      {
        title: 'Network and modem connections',
        text: 'Reconnecting to Wi-Fi, LTE or an MQTT broker after an outage, with delays growing from 1 s to 5 minutes and jitter so a whole fleet does not reconnect at once.'
      },
      {
        title: 'Bus transactions',
        text: 'Retrying an I2C read after a NACK or arbitration loss a few times with a short backoff, then flagging the sensor as failed.'
      },
      {
        title: 'Flash and storage operations',
        text: 'Retrying a busy EEPROM write or an SD-card command, and giving up into a degraded mode if the medium stays unavailable.'
      }
    ],
    notes: [
      'Compare times with `(int32_t)(now - deadline) >= 0` so the free-running millisecond counter can wrap safely.',
      'Seed the jitter from something unique per device (the chip UID or an ADC noise reading), not from a constant.',
      'Only retry transient errors. A wrong address, a bad CRC in the configuration or an authentication failure will not fix itself.',
      'Make retried operations idempotent, or use sequence numbers so the receiver can drop duplicates.'
    ]
  },
  cStyle: 'In C the policy is a `const` struct, the retrier is a struct with the attempt count, the next deadline and a PRNG state, and the operation is a function pointer with a context pointer. A `poll()` function called from the main loop drives it.',
  templates: {
    cpp: String.raw`
// Retry with backoff - generic template (C++17, non-blocking, exponential backoff with jitter)
#include <cstdint>

// Wrap-safe comparison for a free-running millisecond counter.
inline bool timeReached(std::uint32_t now, std::uint32_t deadline) {
    return static_cast<std::int32_t>(now - deadline) >= 0;
}

enum class Outcome : std::uint8_t { Ok, TransientError, PermanentError };
enum class Status : std::uint8_t { Idle, Busy, Done, Failed };

struct RetryPolicy {
    std::uint32_t baseDelayMs;     // wait after the first failure
    std::uint32_t maxDelayMs;      // cap for the growing delay
    std::uint8_t maxAttempts;      // total attempts, including the first
};

// ---- Delay calculation: exponential growth, capped, with "equal jitter" ----
class Backoff {
public:
    Backoff(const RetryPolicy& policy, std::uint32_t seed) : policy_(policy), rng_(seed != 0 ? seed : 1u) {}

    void reset() { failures_ = 0; }
    bool exhausted() const { return failures_ >= policy_.maxAttempts; }
    std::uint8_t failures() const { return failures_; }

    // Record a failure and return how long to wait before the next attempt.
    std::uint32_t onFailure() {
        std::uint32_t ceiling = policy_.baseDelayMs;
        for (std::uint8_t i = 0; i < failures_ && ceiling < policy_.maxDelayMs; ++i) ceiling *= 2;
        if (ceiling > policy_.maxDelayMs) ceiling = policy_.maxDelayMs;
        if (failures_ < 0xFF) ++failures_;
        const std::uint32_t half = ceiling / 2;
        return half + random() % (ceiling - half + 1);   // uniform in [ceiling/2, ceiling]
    }

private:
    std::uint32_t random() {                              // xorshift32: small and good enough
        rng_ ^= rng_ << 13;
        rng_ ^= rng_ >> 17;
        rng_ ^= rng_ << 5;
        return rng_;
    }

    RetryPolicy policy_;
    std::uint32_t rng_;
    std::uint8_t failures_ = 0;
};

// ---- Non-blocking retrier: call poll() from the main loop or a task ----
// Operation needs: Outcome attempt();
template <typename Operation>
class Retrier {
public:
    Retrier(Operation& op, const RetryPolicy& policy, std::uint32_t seed) : op_(op), backoff_(policy, seed) {}

    void start(std::uint32_t nowMs) {
        backoff_.reset();
        nextTryMs_ = nowMs;
        status_ = Status::Busy;
    }

    Status poll(std::uint32_t nowMs) {
        if (status_ != Status::Busy || !timeReached(nowMs, nextTryMs_)) return status_;
        const Outcome r = op_.attempt();
        if (r == Outcome::Ok) return status_ = Status::Done;
        if (r == Outcome::PermanentError) return status_ = Status::Failed;    // retrying will not help
        const std::uint32_t delay = backoff_.onFailure();
        if (backoff_.exhausted()) return status_ = Status::Failed;
        nextTryMs_ = nowMs + delay;
        return status_;
    }

    Status status() const { return status_; }
    std::uint8_t failures() const { return backoff_.failures(); }

private:
    Operation& op_;
    Backoff backoff_;
    std::uint32_t nextTryMs_ = 0;
    Status status_ = Status::Idle;
};

// ---- Example: connecting to a broker ----
class BrokerConnect {
public:
    Outcome attempt() {
        // start or check the connection; map errors:
        //   timeout, refused, no network  -> TransientError
        //   bad credentials, bad address  -> PermanentError
        return Outcome::TransientError;
    }
};

static constexpr RetryPolicy kConnectPolicy{1000, 300000, 12};   // 1 s doubling to 5 min, 12 tries
static BrokerConnect connectOp;
static Retrier<BrokerConnect> connector(connectOp, kConnectPolicy, 0x2545F491u /* per-device seed */);

// ---- Example usage: from the main loop ----
void networkTask(std::uint32_t nowMs) {
    if (connector.status() == Status::Idle) connector.start(nowMs);
    switch (connector.poll(nowMs)) {
    case Status::Done:   /* connected: start publishing */ break;
    case Status::Failed: /* give up: report, enter a degraded mode */ break;
    default:             break;          // still waiting or retrying; return to other work
    }
}
`,
    c: String.raw`
/* Retry with backoff in C: non-blocking retrier, exponential delay with jitter */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* Wrap-safe comparison for a free-running millisecond counter. */
static bool time_reached(uint32_t now, uint32_t deadline)
{
    return (int32_t)(now - deadline) >= 0;
}

typedef enum { OUTCOME_OK, OUTCOME_TRANSIENT, OUTCOME_PERMANENT } outcome_t;
typedef enum { RETRY_IDLE, RETRY_BUSY, RETRY_DONE, RETRY_FAILED } retry_status_t;

typedef struct {
    uint32_t base_delay_ms;     /* wait after the first failure */
    uint32_t max_delay_ms;      /* cap for the growing delay */
    uint8_t max_attempts;       /* total attempts, including the first */
} retry_policy_t;

typedef outcome_t (*attempt_fn)(void *context);

typedef struct {
    const retry_policy_t *policy;
    attempt_fn attempt;
    void *context;
    uint32_t rng;
    uint32_t next_try_ms;
    uint8_t failures;
    retry_status_t status;
} retrier_t;

void retrier_init(retrier_t *r, const retry_policy_t *policy, attempt_fn attempt, void *context, uint32_t seed)
{
    r->policy = policy;
    r->attempt = attempt;
    r->context = context;
    r->rng = seed != 0u ? seed : 1u;
    r->next_try_ms = 0u;
    r->failures = 0u;
    r->status = RETRY_IDLE;
}

void retrier_start(retrier_t *r, uint32_t now_ms)
{
    r->failures = 0u;
    r->next_try_ms = now_ms;
    r->status = RETRY_BUSY;
}

static uint32_t xorshift32(uint32_t *s)
{
    *s ^= *s << 13;
    *s ^= *s >> 17;
    *s ^= *s << 5;
    return *s;
}

/* Record a failure and return how long to wait: exponential, capped, "equal jitter". */
static uint32_t backoff_on_failure(retrier_t *r)
{
    uint32_t ceiling = r->policy->base_delay_ms;
    uint32_t half;
    uint8_t i;
    for (i = 0u; i < r->failures && ceiling < r->policy->max_delay_ms; i++) {
        ceiling *= 2u;
    }
    if (ceiling > r->policy->max_delay_ms) {
        ceiling = r->policy->max_delay_ms;
    }
    if (r->failures < 0xFFu) {
        r->failures++;
    }
    half = ceiling / 2u;
    return half + xorshift32(&r->rng) % (ceiling - half + 1u);   /* uniform in [ceiling/2, ceiling] */
}

/* Call from the main loop or a task; never blocks. */
retry_status_t retrier_poll(retrier_t *r, uint32_t now_ms)
{
    outcome_t result;
    uint32_t delay;
    if (r->status != RETRY_BUSY || !time_reached(now_ms, r->next_try_ms)) {
        return r->status;
    }
    result = r->attempt(r->context);
    if (result == OUTCOME_OK) {
        r->status = RETRY_DONE;
    } else if (result == OUTCOME_PERMANENT) {
        r->status = RETRY_FAILED;               /* retrying will not help */
    } else {
        delay = backoff_on_failure(r);
        if (r->failures >= r->policy->max_attempts) {
            r->status = RETRY_FAILED;
        } else {
            r->next_try_ms = now_ms + delay;
        }
    }
    return r->status;
}

/* ---- Example: connecting to a broker ---- */
static outcome_t broker_connect(void *context)
{
    (void)context;
    /* start or check the connection; map errors:
     *   timeout, refused, no network  -> OUTCOME_TRANSIENT
     *   bad credentials, bad address  -> OUTCOME_PERMANENT */
    return OUTCOME_TRANSIENT;
}

static const retry_policy_t connect_policy = { 1000u, 300000u, 12u };   /* 1 s doubling to 5 min */
static retrier_t connector;

void network_init(uint32_t device_seed)
{
    retrier_init(&connector, &connect_policy, broker_connect, NULL, device_seed);
}

/* ---- Example usage: from the main loop ---- */
void network_task(uint32_t now_ms)
{
    if (connector.status == RETRY_IDLE) {
        retrier_start(&connector, now_ms);
    }
    switch (retrier_poll(&connector, now_ms)) {
    case RETRY_DONE:   /* connected: start publishing */ break;
    case RETRY_FAILED: /* give up: report, enter a degraded mode */ break;
    default:           break;   /* still waiting or retrying; return to other work */
    }
}
`
  }
});
