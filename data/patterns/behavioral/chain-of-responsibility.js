DP.registerPattern({
  id: 'chain-of-responsibility',
  name: 'Chain of Responsibility',
  category: 'behavioral',
  aka: [],
  intent: 'Avoid coupling the sender of a request to its receiver by giving more than one object a chance to handle it. Chain the receivers and pass the request along until one handles it.',
  problem: 'A request, such as an incoming command, an interrupt or an error, may be handled by one of several objects, and which one is only known at runtime. A giant `switch` in one place couples the sender to every possible handler.',
  solution: 'Link handlers into a chain. Each handler either processes the request or passes it to the next one. The sender only knows the head of the chain, and handlers can be added, removed or reordered without changing it.',
  applicability: [
    'More than one object may handle a request, and the handler is not known in advance.',
    'You want to issue a request without naming the receiver explicitly.',
    'The set of handlers should be configurable or extensible.'
  ],
  participants: [
    ['Handler', 'Interface for handling requests; optionally holds the link to the next handler.'],
    ['ConcreteHandler', 'Handles the requests it is responsible for and forwards the rest.'],
    ['Client', 'Sends the request to the first handler in the chain.']
  ],
  pros: [
    'Sender and receivers are decoupled.',
    'Handlers can be ordered and combined freely.',
    'Each handler has a single responsibility.'
  ],
  cons: [
    'A request may go unhandled unless the chain ends with a default handler.',
    'Long chains are hard to debug.',
    'Latency grows with the length of the chain.'
  ],
  related: ['composite', 'command', 'decorator', 'observer'],
  keywords: ['dispatch', 'handler', 'pipeline', 'shared irq', 'interrupt', 'escalation', 'fallback', 'middleware'],
  embedded: {
    useCases: [
      {
        title: 'Command and packet dispatch',
        text: 'An incoming serial or CAN message passes through handlers for system commands, then application commands, and finally an "unknown command" responder.'
      },
      {
        title: 'Shared interrupt lines',
        text: 'When several devices share one IRQ, each driver checks its own status register and either claims the interrupt or passes it on, as Linux shared IRQ handlers do.'
      },
      {
        title: 'Fault escalation',
        text: 'An error goes first to the local module (retry), then the subsystem (reset the peripheral), then the system supervisor (safe state or watchdog reset).'
      }
    ],
    notes: [
      'Build the chain statically at init time with intrusive `next` pointers; no allocation is needed.',
      'Bound the chain length so worst-case timing can be analyzed, especially in an ISR.',
      'Always end the chain with a default handler.'
    ]
  },
  cStyle: 'In C, use an array of function pointers that is iterated until one returns "handled", or a linked list of handler structs with `next` pointers.',
  templates: {
    cpp: String.raw`
// Chain of Responsibility - generic template (C++17, intrusive links, no heap)
#include <cstdint>

struct Request {
    std::uint8_t id;
    std::uint16_t payload;
};

// ---- Handler base: handles the request or passes it on ----
class Handler {
public:
    virtual ~Handler() = default;

    // Returns the next handler so chains read naturally: a.setNext(b).setNext(c)
    Handler& setNext(Handler& next) { next_ = &next; return next; }

    // Iterative walk: bounded stack use, even for long chains.
    bool handle(const Request& req) {
        for (Handler* h = this; h != nullptr; h = h->next_) {
            if (h->canHandle(req)) {
                h->process(req);
                return true;
            }
        }
        return false;                                // nobody handled it
    }

protected:
    virtual bool canHandle(const Request& req) const = 0;
    virtual void process(const Request& req) = 0;

private:
    Handler* next_ = nullptr;
};

// ---- Concrete handlers ----
class HandlerA final : public Handler {              // e.g. system commands
protected:
    bool canHandle(const Request& r) const override { return r.id < 0x10; }
    void process(const Request&) override { /* ... */ }
};

class HandlerB final : public Handler {              // e.g. application commands
protected:
    bool canHandle(const Request& r) const override { return r.id < 0x80; }
    void process(const Request&) override { /* ... */ }
};

class DefaultHandler final : public Handler {        // always terminate the chain
protected:
    bool canHandle(const Request&) const override { return true; }
    void process(const Request&) override { /* reply "unknown command" */ }
};

// ---- Example usage ----
void exampleUsage() {
    static HandlerA system;
    static HandlerB application;
    static DefaultHandler fallback;
    system.setNext(application).setNext(fallback);

    system.handle(Request{0x42, 0});                 // handled by HandlerB
}
`,
    c: String.raw`
/* Chain of Responsibility in C: linked handler structs */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint8_t  id;
    uint16_t payload;
} request_t;

typedef struct handler handler_t;
struct handler {
    bool (*handle)(const request_t *req);   /* returns true if handled */
    const handler_t *next;
};

bool chain_dispatch(const handler_t *head, const request_t *req)
{
    for (const handler_t *h = head; h != NULL; h = h->next) {
        if (h->handle(req)) {
            return true;
        }
    }
    return false;
}

/* ---- Concrete handlers ---- */
static bool handle_system(const request_t *r)
{
    if (r->id >= 0x10u) { return false; }
    /* ... */
    return true;
}

static bool handle_app(const request_t *r)
{
    if (r->id >= 0x80u) { return false; }
    /* ... */
    return true;
}

static bool handle_default(const request_t *r)
{
    (void)r;                                 /* reply "unknown command" */
    return true;
}

/* ---- The chain, built statically from back to front ---- */
static const handler_t h_default = { handle_default, NULL };
static const handler_t h_app     = { handle_app, &h_default };
static const handler_t h_system  = { handle_system, &h_app };

void example_usage(void)
{
    const request_t req = { 0x42u, 0u };
    (void)chain_dispatch(&h_system, &req);
}
`,
    python: String.raw`
# Chain of Responsibility in Python: linked handler objects, walked until one accepts
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True)
class Request:
    id: int
    payload: int = 0


# ---- Handler base: handles the request or passes it on ----
class Handler(ABC):
    def __init__(self) -> None:
        self._next: Handler | None = None

    def set_next(self, nxt: Handler) -> Handler:
        """Returns the next handler so chains read naturally: a.set_next(b).set_next(c)."""
        self._next = nxt
        return nxt

    def handle(self, req: Request) -> str | None:
        handler: Handler | None = self
        while handler is not None:          # iterative walk: no recursion limit on long chains
            if handler.can_handle(req):
                return handler.process(req)
            handler = handler._next
        return None                         # nobody handled it

    @abstractmethod
    def can_handle(self, req: Request) -> bool: ...

    @abstractmethod
    def process(self, req: Request) -> str: ...


# ---- Concrete handlers ----
class HandlerA(Handler):                    # e.g. system commands
    def can_handle(self, req: Request) -> bool:
        return req.id < 0x10

    def process(self, req: Request) -> str:
        return "system"


class HandlerB(Handler):                    # e.g. application commands
    def can_handle(self, req: Request) -> bool:
        return req.id < 0x80

    def process(self, req: Request) -> str:
        return "application"


class DefaultHandler(Handler):              # always terminate the chain
    def can_handle(self, req: Request) -> bool:
        return True

    def process(self, req: Request) -> str:
        return "unknown command"


# ---- Example usage ----
if __name__ == "__main__":
    system, application, fallback = HandlerA(), HandlerB(), DefaultHandler()
    system.set_next(application).set_next(fallback)

    assert system.handle(Request(0x42)) == "application"
    assert system.handle(Request(0x05)) == "system"
    assert system.handle(Request(0xF0)) == "unknown command"
`
  }
});
