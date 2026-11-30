DP.registerPattern({
  id: 'abstract-factory',
  name: 'Abstract Factory',
  category: 'creational',
  aka: ['Kit'],
  intent: 'Provide an interface for creating families of related or dependent objects without specifying their concrete classes.',
  problem: 'Your code creates several objects that belong together, such as the GPIO, SPI and timer drivers for one board, or the widgets of one display type. Hard-coding the concrete classes spreads `if (board == ...)` checks through the codebase and makes it easy to mix parts from incompatible families.',
  solution: 'Declare an abstract factory with one creation method per kind of product. Each concrete factory produces one consistent family. Client code depends only on the abstract factory and the abstract products, so switching families means handing the client a different factory object.',
  applicability: [
    'The system should not depend on how its products are created or represented.',
    'The system is configured with one of several families of products.',
    'Products of a family are designed to be used together and you must enforce that.',
    'You want to expose a library of products through their interfaces only.'
  ],
  participants: [
    ['AbstractFactory', 'Declares one create operation per abstract product.'],
    ['ConcreteFactory', 'Implements the create operations for one family.'],
    ['AbstractProduct', 'Interface for one kind of product.'],
    ['ConcreteProduct', 'A product of a specific family, created by the matching factory.'],
    ['Client', 'Uses only the AbstractFactory and AbstractProduct interfaces.']
  ],
  pros: [
    'Concrete classes are isolated in one place per family.',
    'Swapping a whole family is a one-line change.',
    'Guarantees that products from different families are never mixed.'
  ],
  cons: [
    'Adding a new kind of product means changing every factory.',
    'More interfaces and classes than a direct construction.'
  ],
  related: ['factory-method', 'singleton', 'prototype', 'bridge'],
  keywords: ['board support package', 'bsp', 'hardware revision', 'family', 'kit', 'simulation', 'driver set'],
  embedded: {
    useCases: [
      {
        title: 'Board support packages',
        text: 'One factory per board revision creates the matching GPIO, SPI and ADC drivers. The application is built once, and the factory is chosen at startup by reading a board-ID strap or an EEPROM field.'
      },
      {
        title: 'Simulation vs. target',
        text: 'A `SimFactory` produces fake peripherals for PC-hosted tests and a `TargetFactory` produces register-level drivers, so the same application logic runs in CI and on hardware.'
      },
      {
        title: 'Display or radio variants',
        text: 'A family of widgets for a monochrome OLED vs. a color TFT, or a family of PHY, MAC and link objects for BLE vs. a Sub-GHz radio, chosen per product SKU.'
      }
    ],
    notes: [
      'Concrete factories are usually stateless. Make them `static` or `const` instances and return references to statically allocated products instead of heap objects.',
      'If a binary is only ever built for one board, select the family at compile time (a template parameter or link-time selection of one `.cpp`) and pay no runtime cost.'
    ]
  },
  cStyle: 'In C, the abstract factory is a `const` struct of function pointers in flash, one instance per family. The products are themselves "ops" structs, the same idiom as Linux `struct file_operations`.',
  templates: {
    cpp: String.raw`
// Abstract Factory - generic template (C++17, no heap, no RTTI)
#include <cstdint>

// ---- Abstract products ----
class ProductA {
public:
    virtual ~ProductA() = default;
    virtual void operationA() = 0;
};

class ProductB {
public:
    virtual ~ProductB() = default;
    virtual void operationB(ProductA& collaborator) = 0;  // products of one family work together
};

// ---- Abstract factory: one create method per kind of product ----
class AbstractFactory {
public:
    virtual ~AbstractFactory() = default;
    // Returns a statically owned instance. Use std::unique_ptr if your project allows heap.
    virtual ProductA& createProductA() = 0;
    virtual ProductB& createProductB() = 0;
};

// ---- Family 1 (e.g. board revision A) ----
class ProductA1 final : public ProductA {
public:
    void operationA() override { /* family 1 behavior */ }
};

class ProductB1 final : public ProductB {
public:
    void operationB(ProductA& a) override { a.operationA(); /* ... */ }
};

class Factory1 final : public AbstractFactory {
public:
    ProductA& createProductA() override { return a_; }
    ProductB& createProductB() override { return b_; }
private:
    ProductA1 a_;
    ProductB1 b_;
};

// ---- Family 2 (e.g. board revision B, or a simulator) ----
class ProductA2 final : public ProductA {
public:
    void operationA() override { /* family 2 behavior */ }
};

class ProductB2 final : public ProductB {
public:
    void operationB(ProductA& a) override { a.operationA(); /* ... */ }
};

class Factory2 final : public AbstractFactory {
public:
    ProductA& createProductA() override { return a_; }
    ProductB& createProductB() override { return b_; }
private:
    ProductA2 a_;
    ProductB2 b_;
};

// ---- Client: depends only on the abstractions ----
class Client {
public:
    explicit Client(AbstractFactory& factory)
        : a_(factory.createProductA()), b_(factory.createProductB()) {}

    void run() { b_.operationB(a_); }

private:
    ProductA& a_;
    ProductB& b_;
};

// ---- Example usage ----
static Factory1 g_factory1;
static Factory2 g_factory2;

AbstractFactory& selectFactory(std::uint8_t boardId) {
    return (boardId == 1) ? static_cast<AbstractFactory&>(g_factory1) : g_factory2;
}

void exampleUsage(std::uint8_t boardId) {
    Client app(selectFactory(boardId));   // chosen once, e.g. from a board-ID strap
    app.run();
}
`,
    c: String.raw`
/* Abstract Factory in C: one const table of constructors per product family */
#include <stdint.h>

/* ---- Abstract products: ops tables ---- */
typedef struct {
    void (*init)(void);
    void (*write)(uint8_t channel, uint8_t value);
} product_a_ops_t;                         /* e.g. a GPIO driver */

typedef struct {
    void (*init)(uint32_t speed);
    int  (*send)(const uint8_t *data, uint16_t len);
} product_b_ops_t;                         /* e.g. a UART driver */

/* ---- Abstract factory ---- */
typedef struct {
    const product_a_ops_t *(*create_a)(void);
    const product_b_ops_t *(*create_b)(void);
} factory_t;

/* ---- Family 1 ---- */
static void a1_init(void) { /* ... */ }
static void a1_write(uint8_t ch, uint8_t v) { (void)ch; (void)v; }
static void b1_init(uint32_t speed) { (void)speed; }
static int  b1_send(const uint8_t *d, uint16_t n) { (void)d; return (int)n; }

static const product_a_ops_t a1_ops = { a1_init, a1_write };
static const product_b_ops_t b1_ops = { b1_init, b1_send };

static const product_a_ops_t *f1_create_a(void) { return &a1_ops; }
static const product_b_ops_t *f1_create_b(void) { return &b1_ops; }

const factory_t factory1 = { f1_create_a, f1_create_b };

/* ---- Family 2 would define a2_ops / b2_ops and factory2 the same way ---- */

/* ---- Client: never names a concrete family ---- */
void app_init(const factory_t *factory)
{
    const product_a_ops_t *a = factory->create_a();
    const product_b_ops_t *b = factory->create_b();

    a->init();
    b->init(115200u);
    a->write(0u, 1u);
}

void example_usage(void)
{
    app_init(&factory1);                  /* pick the family once, at startup */
}
`,
    python: String.raw`
# Abstract Factory in Python: one factory class per product family
from __future__ import annotations

from abc import ABC, abstractmethod


# ---- Abstract products ----
class ProductA(ABC):
    @abstractmethod
    def operation_a(self) -> str: ...


class ProductB(ABC):
    @abstractmethod
    def operation_b(self, collaborator: ProductA) -> str:
        """Products of one family work together."""


# ---- Abstract factory: one create method per kind of product ----
class AbstractFactory(ABC):
    @abstractmethod
    def create_product_a(self) -> ProductA: ...

    @abstractmethod
    def create_product_b(self) -> ProductB: ...


# ---- Family 1 (e.g. board revision A) ----
class ProductA1(ProductA):
    def operation_a(self) -> str:
        return "A1"


class ProductB1(ProductB):
    def operation_b(self, collaborator: ProductA) -> str:
        return "B1+" + collaborator.operation_a()


class Factory1(AbstractFactory):
    def create_product_a(self) -> ProductA:
        return ProductA1()

    def create_product_b(self) -> ProductB:
        return ProductB1()


# ---- Family 2 (e.g. board revision B, or a simulator) ----
class ProductA2(ProductA):
    def operation_a(self) -> str:
        return "A2"


class ProductB2(ProductB):
    def operation_b(self, collaborator: ProductA) -> str:
        return "B2+" + collaborator.operation_a()


class Factory2(AbstractFactory):
    def create_product_a(self) -> ProductA:
        return ProductA2()

    def create_product_b(self) -> ProductB:
        return ProductB2()


# ---- Client: depends only on the abstractions ----
class Client:
    def __init__(self, factory: AbstractFactory) -> None:
        self._a = factory.create_product_a()
        self._b = factory.create_product_b()

    def run(self) -> str:
        return self._b.operation_b(self._a)


def select_factory(board_id: int) -> AbstractFactory:
    """Chosen once, e.g. from a board-ID strap or a command-line flag."""
    return Factory1() if board_id == 1 else Factory2()


# ---- Example usage ----
if __name__ == "__main__":
    assert Client(select_factory(1)).run() == "B1+A1"
    assert Client(select_factory(2)).run() == "B2+A2"   # never mixes families
`
  }
});
