/*
 * Decision tree used by the "Find a pattern" view.
 *
 * A node has either `children` (and a `question` shown above them) or a `result`.
 * result.patterns are the primary suggestions; result.also are worth a look.
 * Leaves also feed the "Problem checklist" mode, so write labels as problem statements.
 */
DP.decisionTree = {
  id: 'root',
  label: 'Start',
  hint: 'Pick the closest match at each step',
  question: 'What kind of problem are you facing?',
  children: [
    {
      id: 'create',
      label: 'Creating objects',
      hint: 'How, when or how many objects get made',
      question: 'What is hard about creating them?',
      children: [
        {
          id: 'create-one',
          label: 'There must be exactly one instance',
          hint: 'One shared driver, logger, registry or clock controller',
          result: {
            patterns: ['singleton'],
            also: ['facade', 'flyweight'],
            why: 'Singleton guarantees one instance and a well-known access point. In firmware, consider creating that instance in main() and passing references, which keeps modules testable.'
          }
        },
        {
          id: 'create-which',
          label: 'Choosing which concrete class to create',
          hint: 'The type depends on configuration, hardware or a subclass',
          question: 'How much has to vary together?',
          children: [
            {
              id: 'create-which-one',
              label: 'One kind of product; its exact type is decided later',
              hint: 'A subclass, a config value or a chip ID picks the class',
              result: {
                patterns: ['factory-method'],
                also: ['template-method', 'prototype'],
                why: 'A factory method keeps the knowledge of concrete types in one place, so the rest of the code works against the product interface.'
              }
            },
            {
              id: 'create-which-family',
              label: 'Families of products that must match each other',
              hint: 'GPIO, SPI and timer drivers for the same board',
              result: {
                patterns: ['abstract-factory'],
                also: ['factory-method', 'bridge'],
                why: 'An abstract factory creates a whole consistent family at once, so parts from different families can never be mixed.'
              }
            },
            {
              id: 'create-which-runtime',
              label: 'I only hold objects through a base pointer and need copies',
              hint: 'The concrete type is unknown where the copy is made',
              result: {
                patterns: ['prototype'],
                also: ['abstract-factory', 'memento'],
                why: 'A virtual clone() copies an object, including its concrete type, without the caller knowing what that type is.'
              }
            }
          ]
        },
        {
          id: 'create-complex',
          label: 'Construction itself is complicated',
          hint: 'Many parameters, ordered steps or expensive setup',
          question: 'What makes construction complicated?',
          children: [
            {
              id: 'create-complex-steps',
              label: 'Many steps or optional parts',
              hint: 'Telescoping constructors, frames with optional fields',
              result: {
                patterns: ['builder'],
                also: ['abstract-factory', 'composite'],
                why: 'A builder turns construction into readable named steps, keeps defaults and validation in one place, and can produce different outputs from the same steps.'
              }
            },
            {
              id: 'create-complex-costly',
              label: 'Setting an object up is expensive',
              hint: 'Calibration, parsing or table generation before first use',
              result: {
                patterns: ['prototype'],
                also: ['proxy', 'flyweight'],
                why: 'Do the expensive setup once and clone the result. If the cost should only be paid on first use, a virtual Proxy can defer it.'
              }
            }
          ]
        }
      ]
    },
    {
      id: 'structure',
      label: 'Fitting objects together',
      hint: 'Interfaces, wrappers, hierarchies and memory',
      question: 'What is the structural problem?',
      children: [
        {
          id: 'structure-mismatch',
          label: 'Interfaces do not fit',
          hint: 'Vendor APIs, legacy code, several platforms',
          question: 'What exactly does not fit?',
          children: [
            {
              id: 'structure-mismatch-convert',
              label: 'An existing API does not match what my code expects',
              hint: 'Wrap a vendor HAL, library or legacy driver',
              result: {
                patterns: ['adapter'],
                also: ['facade', 'proxy'],
                why: 'An adapter implements the interface you want on top of the one you have, including argument conversion and error mapping.'
              }
            },
            {
              id: 'structure-mismatch-vary',
              label: 'Two dimensions vary independently',
              hint: 'What a device does vs. how it talks to the hardware',
              result: {
                patterns: ['bridge'],
                also: ['adapter', 'strategy', 'abstract-factory'],
                why: 'A bridge splits the abstraction from its implementation, so you add N + M classes instead of N x M combinations.'
              }
            }
          ]
        },
        {
          id: 'structure-access',
          label: 'Using a subsystem or object is hard or risky',
          hint: 'Too complex, too slow, shared or remote',
          question: 'What is the access problem?',
          children: [
            {
              id: 'structure-access-complex',
              label: 'A subsystem is complex and I want one simple entry point',
              hint: 'Many calls in the right order for one high-level task',
              result: {
                patterns: ['facade'],
                also: ['mediator', 'adapter'],
                why: 'A facade offers a few high-level operations and keeps the correct sequence of subsystem calls in one place.'
              }
            },
            {
              id: 'structure-access-control',
              label: 'Access must be controlled, deferred or forwarded',
              hint: 'Locking, lazy init, caching, or an object on another core',
              result: {
                patterns: ['proxy'],
                also: ['decorator', 'adapter'],
                why: 'A proxy has the same interface as the real object and decides when and how each call reaches it.'
              }
            }
          ]
        },
        {
          id: 'structure-extend',
          label: 'Adding or organizing responsibilities',
          hint: 'Optional features, part-whole trees',
          question: 'What are you organizing?',
          children: [
            {
              id: 'structure-extend-features',
              label: 'Add features to an object in different combinations',
              hint: 'Filtering, CRC or logging layered on a core object',
              result: {
                patterns: ['decorator'],
                also: ['chain-of-responsibility', 'strategy', 'proxy'],
                why: 'Decorators wrap an object with the same interface and stack in any combination, with no subclass per combination.'
              }
            },
            {
              id: 'structure-extend-tree',
              label: 'Treat single items and groups the same way',
              hint: 'Menus with submenus, subsystems that contain devices',
              result: {
                patterns: ['composite'],
                also: ['visitor', 'iterator', 'decorator'],
                why: 'Composite gives leaves and groups one interface, so an operation works the same on one item or on a whole tree.'
              }
            }
          ]
        },
        {
          id: 'structure-memory',
          label: 'Too many similar objects for the memory I have',
          hint: 'Glyphs, descriptors, identical channels',
          result: {
            patterns: ['flyweight'],
            also: ['prototype', 'composite'],
            why: 'Flyweight stores shared, immutable state once (ideally in flash) and keeps only the per-object part in each instance.'
          }
        }
      ]
    },
    {
      id: 'behavior',
      label: 'Organizing behavior',
      hint: 'Algorithms, events, requests and state',
      question: 'Which behavior is causing trouble?',
      children: [
        {
          id: 'behavior-events',
          label: 'Reacting to events or changes',
          hint: 'Who gets told, and who handles it',
          question: 'How do the events need to flow?',
          children: [
            {
              id: 'behavior-events-broadcast',
              label: 'One source, many interested listeners',
              hint: 'New sample, battery low, button pressed',
              result: {
                patterns: ['observer'],
                also: ['mediator', 'command'],
                why: 'Observer lets any number of listeners subscribe to a source that never needs to know who they are.'
              }
            },
            {
              id: 'behavior-events-web',
              label: 'Many objects react to each other and the wiring is tangled',
              hint: 'Interlocks and cross-dependencies between modules',
              result: {
                patterns: ['mediator'],
                also: ['observer', 'state', 'facade'],
                why: 'A mediator replaces the many-to-many web with one coordinator that holds all the interaction rules.'
              }
            },
            {
              id: 'behavior-events-chain',
              label: 'A request should reach whichever handler can deal with it',
              hint: 'Command dispatch, shared IRQs, fault escalation',
              result: {
                patterns: ['chain-of-responsibility'],
                also: ['command', 'composite'],
                why: 'A chain passes the request along until a handler claims it, so the sender never needs to know the receiver.'
              }
            }
          ]
        },
        {
          id: 'behavior-vary',
          label: 'An algorithm or behavior has to vary',
          hint: 'Per product, per configuration or per mode',
          question: 'What varies, and when?',
          children: [
            {
              id: 'behavior-vary-swap',
              label: 'Swap whole algorithms, possibly at runtime',
              hint: 'Filters, control laws, retry policies',
              result: {
                patterns: ['strategy'],
                also: ['state', 'template-method', 'bridge'],
                why: 'Strategy puts each algorithm behind one interface so the context can switch between them without conditionals.'
              }
            },
            {
              id: 'behavior-vary-steps',
              label: 'The overall procedure is fixed; only some steps differ',
              hint: 'Init sequences, update flows, measurement cycles',
              result: {
                patterns: ['template-method'],
                also: ['strategy', 'factory-method'],
                why: 'A template method fixes the order of steps once in a base class and lets variants fill in only the steps that differ.'
              }
            },
            {
              id: 'behavior-vary-mode',
              label: 'Behavior depends on the current mode or state',
              hint: 'Big switch statements on a state variable',
              result: {
                patterns: ['state'],
                also: ['strategy', 'mediator', 'flyweight'],
                why: 'State gives each mode its own object, so transitions become explicit and the big switch statements disappear.'
              }
            }
          ]
        },
        {
          id: 'behavior-requests',
          label: 'Managing requests and operations',
          hint: 'Queue, schedule, undo, or add new operations',
          question: 'What do you need to do with the operations?',
          children: [
            {
              id: 'behavior-requests-queue',
              label: 'Queue, schedule, log or undo operations',
              hint: 'Defer work, replay sequences, map buttons to actions',
              result: {
                patterns: ['command'],
                also: ['memento', 'chain-of-responsibility', 'composite'],
                why: 'Command turns each operation into a small object that can be stored, queued, scheduled, logged and undone.'
              }
            },
            {
              id: 'behavior-requests-newops',
              label: 'Add new operations over a fixed set of types',
              hint: 'Serialize, validate or print the same structure',
              result: {
                patterns: ['visitor'],
                also: ['composite', 'iterator', 'interpreter'],
                why: 'A visitor adds a whole new operation as one class, without touching the element classes, and needs no RTTI.'
              }
            }
          ]
        },
        {
          id: 'behavior-data',
          label: 'Traversing, saving or interpreting data',
          hint: 'Collections, snapshots, small languages',
          question: 'What do you need to do with the data?',
          children: [
            {
              id: 'behavior-data-traverse',
              label: 'Walk a collection without exposing how it is stored',
              hint: 'Ring buffers, flash logs, registries',
              result: {
                patterns: ['iterator'],
                also: ['composite', 'visitor'],
                why: 'An iterator keeps the traversal position and hides the storage layout, and in C++ it makes range-for work.'
              }
            },
            {
              id: 'behavior-data-snapshot',
              label: 'Save and restore an object\'s state',
              hint: 'Undo, rollback, settings that survive resets',
              result: {
                patterns: ['memento'],
                also: ['command', 'prototype'],
                why: 'A memento captures state in an opaque, copyable snapshot that only the owner can read and restore.'
              }
            },
            {
              id: 'behavior-data-language',
              label: 'Evaluate sentences in a small language',
              hint: 'Rules, expressions, command scripts',
              result: {
                patterns: ['interpreter'],
                also: ['composite', 'visitor', 'command'],
                why: 'Interpreter maps each grammar rule to a class, so a parsed sentence becomes a tree you can evaluate.'
              }
            }
          ]
        }
      ]
    },
    {
      id: 'embedded',
      label: 'A firmware situation',
      hint: 'Start from a concrete embedded-systems problem',
      question: 'Which area is the problem in?',
      children: [
        {
          id: 'embedded-hw',
          label: 'Hardware and portability',
          hint: 'Boards, vendor SDKs, testing off-target',
          question: 'Which portability problem?',
          children: [
            {
              id: 'embedded-hw-boards',
              label: 'Support several boards, MCUs or hardware revisions',
              hint: 'One codebase, different pin-outs and peripherals',
              result: {
                patterns: ['abstract-factory', 'bridge'],
                also: ['factory-method'],
                why: 'An abstract factory picks a consistent set of drivers per board, and a bridge keeps device logic independent of the bus or MCU underneath.'
              }
            },
            {
              id: 'embedded-hw-vendor',
              label: 'Wrap a vendor HAL or SDK behind my own API',
              hint: 'Survive a change of chip vendor',
              result: {
                patterns: ['adapter', 'facade'],
                also: ['bridge'],
                why: 'Adapters translate each vendor call to your interface; a facade can hide the multi-call sequences the vendor API needs.'
              }
            },
            {
              id: 'embedded-hw-test',
              label: 'Run and unit-test firmware without the real hardware',
              hint: 'Host builds, CI, simulators',
              result: {
                patterns: ['bridge', 'strategy'],
                also: ['proxy', 'abstract-factory'],
                why: 'Put hardware access behind small injected interfaces so a test can swap in a simulated implementation.'
              }
            },
            {
              id: 'embedded-hw-shared',
              label: 'Share one peripheral or bus between modules or tasks',
              hint: 'Several drivers on one I²C or SPI bus',
              result: {
                patterns: ['proxy', 'singleton'],
                also: ['mediator'],
                why: 'One instance owns the bus, and a locking proxy serializes access from different tasks.'
              }
            }
          ]
        },
        {
          id: 'embedded-events',
          label: 'Events, timing and control flow',
          hint: 'Interrupts, protocols, modes',
          question: 'Which control-flow problem?',
          children: [
            {
              id: 'embedded-events-isr',
              label: 'Move work out of an interrupt into a task or main loop',
              hint: 'Keep ISRs short and deterministic',
              result: {
                patterns: ['command', 'observer'],
                also: ['chain-of-responsibility'],
                why: 'The ISR posts a small command into a queue; the main loop runs it and notifies observers from task context.'
              }
            },
            {
              id: 'embedded-events-fsm',
              label: 'Implement a protocol, power-mode or lifecycle state machine',
              hint: 'Handshakes, chargers, sleep modes',
              result: {
                patterns: ['state'],
                also: ['mediator', 'command'],
                why: 'One object per state keeps every transition explicit and puts hardware side effects in entry and exit actions.'
              }
            },
            {
              id: 'embedded-events-parse',
              label: 'Parse and dispatch commands from a serial, CAN or BLE link',
              hint: 'Opcodes, AT commands, debug shells',
              result: {
                patterns: ['command', 'chain-of-responsibility'],
                also: ['interpreter', 'factory-method'],
                why: 'Map each opcode to a command object, and route unknown or layered commands through a chain that ends in a default handler.'
              }
            },
            {
              id: 'embedded-events-interlock',
              label: 'Coordinate sensors and actuators with safety interlocks',
              hint: 'Door, motor, heater, pump',
              result: {
                patterns: ['mediator', 'state'],
                also: ['observer'],
                why: 'A mediator holds the interlock rules in one place, and modelling it as a state machine makes them reviewable.'
              }
            }
          ]
        },
        {
          id: 'embedded-data',
          label: 'Memory, data and signals',
          hint: 'RAM limits, persistence, filtering, UI',
          question: 'Which data problem?',
          children: [
            {
              id: 'embedded-data-ram',
              label: 'Fit many similar objects into very little RAM',
              hint: 'Fonts, descriptors, identical channels',
              result: {
                patterns: ['flyweight'],
                also: ['prototype'],
                why: 'Move the shared, immutable part into const tables in flash and keep only the per-instance part in RAM.'
              }
            },
            {
              id: 'embedded-data-persist',
              label: 'Persist and restore settings across resets and power loss',
              hint: 'EEPROM, flash, backup RAM',
              result: {
                patterns: ['memento'],
                also: ['prototype', 'builder'],
                why: 'A versioned, CRC-protected memento can be written byte for byte to non-volatile memory and rejected if stale or corrupt.'
              }
            },
            {
              id: 'embedded-data-filter',
              label: 'Build a configurable sensor or signal-processing pipeline',
              hint: 'Calibration, filtering, clamping',
              result: {
                patterns: ['decorator', 'strategy'],
                also: ['chain-of-responsibility', 'template-method'],
                why: 'Stack processing stages as decorators, and make each stage\'s algorithm a swappable strategy.'
              }
            },
            {
              id: 'embedded-data-ui',
              label: 'Build menus and screens for a small display',
              hint: 'Nested menus, button actions',
              result: {
                patterns: ['composite', 'command'],
                also: ['state', 'iterator'],
                why: 'Menus are a composite tree, and each menu entry triggers a command.'
              }
            },
            {
              id: 'embedded-data-frames',
              label: 'Assemble protocol frames or configuration blocks',
              hint: 'Headers, optional fields, checksums',
              result: {
                patterns: ['builder'],
                also: ['prototype', 'flyweight'],
                why: 'A builder fills in lengths and checksums for you, and can build configurations at compile time.'
              }
            }
          ]
        }
      ]
    }
  ]
};
