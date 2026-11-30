DP.registerPattern({
  id: 'interpreter',
  name: 'Interpreter',
  category: 'behavioral',
  aka: [],
  intent: 'Given a language, define a representation for its grammar along with an interpreter that uses the representation to interpret sentences in the language.',
  problem: 'Users or other systems give you sentences in a small language: configuration expressions, filter rules, test scripts, or alarm conditions such as `temp > 70 && fan == off`. Hard-coding each case does not scale.',
  solution: 'Represent each grammar rule as a class, either a terminal expression (a constant, a variable) or a non-terminal one (add, compare, and). A parsed sentence becomes an abstract syntax tree, and calling `interpret(context)` on its root evaluates it recursively.',
  applicability: [
    'There is a simple language to interpret, and its sentences can be represented as trees.',
    'The grammar is small and stable.',
    'Efficiency is not the first concern, or the tree can be evaluated after a one-time parse.'
  ],
  participants: [
    ['AbstractExpression', 'Declares the interpret operation.'],
    ['TerminalExpression', 'Implements interpret for terminal symbols.'],
    ['NonterminalExpression', 'One class per grammar rule; holds sub-expressions.'],
    ['Context', 'Global information for interpretation, such as variable values.'],
    ['Client', 'Builds the syntax tree (usually through a parser) and invokes interpret.']
  ],
  pros: [
    'The grammar is easy to change and extend.',
    'Each rule is a small, testable class.'
  ],
  cons: [
    'Complex grammars become hard to maintain; use a parser generator or a bytecode VM instead.',
    'Recursive evaluation costs stack and time.'
  ],
  related: ['composite', 'flyweight', 'iterator', 'visitor'],
  keywords: ['expression', 'grammar', 'dsl', 'rules', 'script', 'parser', 'ast', 'at command', 'scpi', 'shell'],
  embedded: {
    useCases: [
      {
        title: 'Field-configurable alarm rules',
        text: 'Conditions such as `sensor[2] > 50 AND input[1]` are stored in EEPROM, parsed once at startup, and evaluated every control cycle by a small expression tree.'
      },
      {
        title: 'Command languages',
        text: 'AT-style or SCPI-style instrument commands, or a debug shell, are parsed into expression objects and evaluated against the device state.'
      },
      {
        title: 'Test and calibration scripts',
        text: 'Production test fixtures run small line-oriented scripts on the device without reflashing the firmware.'
      }
    ],
    notes: [
      'Parse once, at configuration time, into a fixed pool of nodes, then evaluate the tree cyclically. Never parse in a hot loop.',
      'Bound the tree depth and node count so stack use and timing stay deterministic.',
      'For larger languages, a compact bytecode VM is usually smaller and faster than an object tree.'
    ]
  },
  cStyle: 'In C, syntax-tree nodes are a tagged union (`enum op` plus a union of value and child indices) stored in a static array, and `eval(node_index)` is a `switch` on the tag.',
  templates: {
    cpp: String.raw`
// Interpreter - generic template (C++17, statically allocated nodes)
#include <array>
#include <cstddef>
#include <cstdint>

// ---- Context: the values a sentence refers to ----
struct Context {
    std::array<std::int32_t, 8> vars{};
};

// ---- Abstract expression ----
class Expression {
public:
    virtual ~Expression() = default;
    virtual std::int32_t interpret(const Context& ctx) const = 0;
};

// ---- Terminal expressions ----
class Constant final : public Expression {
public:
    explicit Constant(std::int32_t v) : value_(v) {}
    std::int32_t interpret(const Context&) const override { return value_; }
private:
    std::int32_t value_;
};

class Variable final : public Expression {
public:
    explicit Variable(std::size_t index) : index_(index) {}
    std::int32_t interpret(const Context& ctx) const override {
        return index_ < ctx.vars.size() ? ctx.vars[index_] : 0;
    }
private:
    std::size_t index_;
};

// ---- Non-terminal expressions: one class per grammar rule ----
class Binary : public Expression {
public:
    Binary(const Expression& lhs, const Expression& rhs) : lhs_(lhs), rhs_(rhs) {}
protected:
    const Expression& lhs_;
    const Expression& rhs_;
};

class Add final : public Binary {
public:
    using Binary::Binary;
    std::int32_t interpret(const Context& c) const override {
        return lhs_.interpret(c) + rhs_.interpret(c);
    }
};

class GreaterThan final : public Binary {
public:
    using Binary::Binary;
    std::int32_t interpret(const Context& c) const override {
        return lhs_.interpret(c) > rhs_.interpret(c) ? 1 : 0;
    }
};

class And final : public Binary {
public:
    using Binary::Binary;
    std::int32_t interpret(const Context& c) const override {
        return (lhs_.interpret(c) != 0 && rhs_.interpret(c) != 0) ? 1 : 0;
    }
};

// ---- Example usage: (var0 + 5 > 70) AND var1 ----
// A real system builds this tree with a small parser, once, at configuration time.
void exampleUsage() {
    static const Variable temp(0), fan(1);
    static const Constant five(5), limit(70);
    static const Add sum(temp, five);
    static const GreaterThan tooHot(sum, limit);
    static const And alarm(tooHot, fan);

    Context ctx;
    ctx.vars[0] = 68;
    ctx.vars[1] = 1;
    bool raise = alarm.interpret(ctx) != 0;     // true: 73 > 70 and the fan flag is set
    (void)raise;
}
`
  }
});
