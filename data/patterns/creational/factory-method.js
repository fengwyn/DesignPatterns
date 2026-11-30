DP.registerPattern({
  id: 'factory-method',
  name: 'Factory Method',
  category: 'creational',
  aka: ['Virtual Constructor'],
  intent: 'Define an interface for creating an object, but let subclasses (or a parameter) decide which class to instantiate.',
  problem: 'A framework knows when it needs an object but not which concrete class: a sensor manager that must create the right driver for the chip it finds, or an update procedure that needs some transport. Writing `new ConcreteThing` in the framework ties it to one implementation.',
  solution: 'Put creation behind a factory method. The base class works against the product interface and calls the factory method when it needs a product; subclasses override it, or a parameterized factory maps an ID to a concrete type. Only that one place knows the concrete classes.',
  applicability: [
    'A class cannot anticipate the class of objects it must create.',
    'A class wants its subclasses to specify the objects it creates.',
    'The concrete type is chosen from data at runtime, such as a chip ID or a message type.',
    'You want to localize knowledge of which helper class is used.'
  ],
  participants: [
    ['Product', 'Interface of the objects the factory method creates.'],
    ['ConcreteProduct', 'Implements the Product interface.'],
    ['Creator', 'Declares the factory method and uses the products it returns.'],
    ['ConcreteCreator', 'Overrides the factory method to return a ConcreteProduct.']
  ],
  pros: [
    'Client code is decoupled from concrete classes.',
    'Creation logic lives in one place, so adding a type touches one spot.',
    'Gives subclasses a hook to supply extended versions of objects.'
  ],
  cons: [
    'May require a subclass just to change which product is created.',
    'One more level of indirection.'
  ],
  related: ['abstract-factory', 'template-method', 'prototype'],
  keywords: ['virtual constructor', 'driver selection', 'chip id', 'who am i', 'registry', 'create by id', 'placement new'],
  embedded: {
    useCases: [
      {
        title: 'Sensor discovery',
        text: 'Read a WHO_AM_I register or an EEPROM ID at boot and let a factory return the matching driver (for example a BME280 or an SHT31) behind one `TemperatureSensor` interface.'
      },
      {
        title: 'Message decoding',
        text: 'A factory maps each protocol message ID to the object that parses and handles it, so supporting a new message type means adding one table entry.'
      },
      {
        title: 'Bootloader transports',
        text: 'A base update procedure calls `createTransport()`; subclasses return a UART, USB DFU or CAN transport while the update logic stays the same.'
      }
    ],
    notes: [
      'Avoid the heap by returning references to static instances, or construct with placement-new into a pre-sized buffer or pool.',
      'A `switch` on an ID inside one function is a perfectly good factory method in firmware. The point is that only one place knows the concrete types.'
    ]
  },
  cStyle: 'In C, a factory method is a function that returns a pointer to an ops table, often looked up from a const table indexed by device ID: `const sensor_ops_t *sensor_create(uint8_t chip_id)`.',
  templates: {
    cpp: String.raw`
// Factory Method - generic template (C++17, no heap)
#include <cstddef>
#include <cstdint>
#include <new>      // placement new

// ---- Product interface ----
class Product {
public:
    virtual ~Product() = default;
    virtual void operation() = 0;
};

class ConcreteProductA final : public Product {
public:
    void operation() override { /* ... */ }
};

class ConcreteProductB final : public Product {
public:
    void operation() override { /* ... */ }
};

// ---- Creator: uses products, defers WHICH product to subclasses ----
class Creator {
public:
    virtual ~Creator() = default;

    void doWork() {
        Product& product = createProduct();   // the factory method
        product.operation();
    }

protected:
    virtual Product& createProduct() = 0;
};

class CreatorA final : public Creator {
protected:
    Product& createProduct() override { return product_; }
private:
    ConcreteProductA product_;
};

class CreatorB final : public Creator {
protected:
    Product& createProduct() override { return product_; }
private:
    ConcreteProductB product_;
};

// ---- Variant: parameterized factory method (e.g. keyed by a hardware ID) ----
enum class ProductId : std::uint8_t { A = 0x10, B = 0x20 };

constexpr std::size_t kMaxProductSize =
    sizeof(ConcreteProductA) > sizeof(ConcreteProductB) ? sizeof(ConcreteProductA)
                                                        : sizeof(ConcreteProductB);

// Constructs into caller-provided storage: no heap required.
Product* createProduct(ProductId id, void* storage) {
    switch (id) {
        case ProductId::A: return new (storage) ConcreteProductA();
        case ProductId::B: return new (storage) ConcreteProductB();
    }
    return nullptr;                          // unknown ID
}

// ---- Example usage ----
void exampleUsage() {
    CreatorA creator;
    creator.doWork();

    alignas(ConcreteProductA) alignas(ConcreteProductB) unsigned char storage[kMaxProductSize];
    if (Product* p = createProduct(ProductId::B, storage)) {
        p->operation();
        p->~Product();                       // explicit destroy for placement-new objects
    }
}
`,
    c: String.raw`
/* Factory Method in C: one function knows the concrete types */
#include <stdint.h>

/* ---- Product interface ---- */
typedef struct product product_t;

typedef struct {
    void (*operation)(product_t *self);
} product_ops_t;

struct product {
    const product_ops_t *ops;
    uint32_t state;              /* shared data; or embed product_t in a larger struct */
};

/* ---- Concrete product A ---- */
static void a_operation(product_t *self) { self->state += 1u; }
static const product_ops_t a_ops = { a_operation };

/* ---- Concrete product B ---- */
static void b_operation(product_t *self) { self->state += 2u; }
static const product_ops_t b_ops = { b_operation };

/* ---- The factory method: maps an ID to a concrete type ---- */
typedef enum { PRODUCT_A = 0x10, PRODUCT_B = 0x20 } product_id_t;

int product_create(product_id_t id, product_t *out)
{
    switch (id) {
    case PRODUCT_A: out->ops = &a_ops; break;
    case PRODUCT_B: out->ops = &b_ops; break;
    default:        return -1;   /* unknown ID */
    }
    out->state = 0u;
    return 0;
}

/* ---- Client code only sees product_t and its ops ---- */
void example_usage(uint8_t chip_id)
{
    product_t p;
    if (product_create((product_id_t)chip_id, &p) == 0) {
        p.ops->operation(&p);
    }
}
`
  }
});
