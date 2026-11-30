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
`,
    c: String.raw`
/* Interpreter in C: syntax-tree nodes as a tagged union in a static pool */
#include <stdint.h>

typedef enum { EXPR_CONST, EXPR_VAR, EXPR_ADD, EXPR_GT, EXPR_AND } expr_kind_t;

typedef struct {
    expr_kind_t kind;
    union {
        int32_t value;                           /* EXPR_CONST */
        uint8_t var;                             /* EXPR_VAR: index into the context */
        struct { uint8_t lhs, rhs; } bin;        /* binary rules: indices of child nodes */
    } u;
} expr_t;

typedef struct {
    int32_t vars[8];
} context_t;

#define EXPR_MAX_DEPTH 16

static int32_t eval_node(const expr_t *pool, uint8_t node, const context_t *ctx, int depth)
{
    const expr_t *e = &pool[node];
    int32_t lhs;
    int32_t rhs;

    if (depth > EXPR_MAX_DEPTH) {
        return 0;                                /* bounded recursion */
    }
    switch (e->kind) {
    case EXPR_CONST:
        return e->u.value;
    case EXPR_VAR:
        return (e->u.var < 8u) ? ctx->vars[e->u.var] : 0;
    case EXPR_ADD:
    case EXPR_GT:
    case EXPR_AND:
        lhs = eval_node(pool, e->u.bin.lhs, ctx, depth + 1);
        rhs = eval_node(pool, e->u.bin.rhs, ctx, depth + 1);
        if (e->kind == EXPR_ADD) {
            return lhs + rhs;
        }
        if (e->kind == EXPR_GT) {
            return lhs > rhs;
        }
        return lhs != 0 && rhs != 0;
    default:
        return 0;
    }
}

int32_t expr_eval(const expr_t *pool, uint8_t root, const context_t *ctx)
{
    return eval_node(pool, root, ctx, 0);
}

/* ---- Example usage: (var0 + 5 > 70) AND var1 ----
 * A real system fills the pool with a small parser, once, at configuration time. */
void example_usage(void)
{
    static const expr_t pool[] = {
        /* 0 */ { EXPR_VAR,   { .var = 0u } },
        /* 1 */ { EXPR_CONST, { .value = 5 } },
        /* 2 */ { EXPR_ADD,   { .bin = { 0u, 1u } } },
        /* 3 */ { EXPR_CONST, { .value = 70 } },
        /* 4 */ { EXPR_GT,    { .bin = { 2u, 3u } } },
        /* 5 */ { EXPR_VAR,   { .var = 1u } },
        /* 6 */ { EXPR_AND,   { .bin = { 4u, 5u } } },
    };
    const context_t ctx = { { 68, 1 } };
    int alarm = expr_eval(pool, 6u, &ctx) != 0;  /* 1: 73 > 70 and the fan flag is set */
    (void)alarm;
}
`,
    python: String.raw`
# Interpreter in Python: one small class per grammar rule, evaluated against a context
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field


# ---- Context: the values a sentence refers to ----
@dataclass
class Context:
    vars: list[int] = field(default_factory=lambda: [0] * 8)


# ---- Abstract expression ----
class Expression(ABC):
    @abstractmethod
    def interpret(self, ctx: Context) -> int: ...


# ---- Terminal expressions ----
@dataclass(frozen=True)
class Constant(Expression):
    value: int

    def interpret(self, ctx: Context) -> int:
        return self.value


@dataclass(frozen=True)
class Variable(Expression):
    index: int

    def interpret(self, ctx: Context) -> int:
        return ctx.vars[self.index] if 0 <= self.index < len(ctx.vars) else 0


# ---- Non-terminal expressions: one class per grammar rule ----
@dataclass(frozen=True)
class Binary(Expression):
    lhs: Expression
    rhs: Expression


class Add(Binary):
    def interpret(self, ctx: Context) -> int:
        return self.lhs.interpret(ctx) + self.rhs.interpret(ctx)


class GreaterThan(Binary):
    def interpret(self, ctx: Context) -> int:
        return 1 if self.lhs.interpret(ctx) > self.rhs.interpret(ctx) else 0


class And(Binary):
    def interpret(self, ctx: Context) -> int:
        return 1 if self.lhs.interpret(ctx) != 0 and self.rhs.interpret(ctx) != 0 else 0


# ---- Example usage: (var0 + 5 > 70) AND var1 ----
# A real tool builds this tree with a small parser, e.g. from a rules file.
if __name__ == "__main__":
    temp, fan = Variable(0), Variable(1)
    alarm = And(GreaterThan(Add(temp, Constant(5)), Constant(70)), fan)

    ctx = Context()
    ctx.vars[0] = 68
    ctx.vars[1] = 1
    assert alarm.interpret(ctx) == 1        # 73 > 70 and the fan flag is set
    ctx.vars[0] = 60
    assert alarm.interpret(ctx) == 0
`
  }
});
