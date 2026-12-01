DP.registerPattern({
  id: 'iterator',
  name: 'Iterator',
  category: 'behavioral',
  aka: ['Cursor'],
  intent: 'Provide a way to access the elements of an aggregate object sequentially without exposing its underlying representation.',
  problem: 'Client code needs to walk through a collection (a ring buffer, a linked list of tasks, records spread over flash pages) but should not depend on how it is stored, and several independent traversals may be needed at once.',
  solution: 'Provide an iterator object that holds the traversal position and offers `hasNext()`/`next()`, or in C++ `begin()`/`end()` with `operator++` and `operator*`. The collection creates iterators; clients use only the iterator interface.',
  applicability: [
    'You want to access a collection\'s contents without exposing its internal representation.',
    'You need several simultaneous traversals of the same collection.',
    'You want a uniform way to traverse different structures.'
  ],
  participants: [
    ['Iterator', 'Interface for accessing and traversing elements.'],
    ['ConcreteIterator', 'Tracks the current position in a specific collection.'],
    ['Aggregate', 'Interface for creating an iterator.'],
    ['ConcreteAggregate', 'Returns the matching ConcreteIterator.']
  ],
  pros: [
    'The storage layout stays hidden.',
    'Several traversals can run at the same time.',
    'In C++, range-for and the standard algorithms work for free.'
  ],
  cons: [
    'Iterators can be invalidated when the collection changes underneath them.',
    'Overkill for a plain array.'
  ],
  related: ['composite', 'factory-method', 'memento', 'visitor', 'ring-buffer'],
  keywords: ['cursor', 'traverse', 'ring buffer', 'circular buffer', 'range for', 'begin end', 'flash log', 'linked list'],
  embedded: {
    useCases: [
      {
        title: 'Ring buffers',
        text: 'Iterate over samples in a circular buffer from oldest to newest, without callers handling the wrap-around index arithmetic.'
      },
      {
        title: 'Logs in flash or EEPROM',
        text: 'Walk records stored across flash pages, skipping erased or corrupt entries, as if they were one simple sequence.'
      },
      {
        title: 'Registries and linker tables',
        text: 'Iterate uniformly over registered drivers, tasks, or a table placed in a linker section (`__start_section` to `__stop_section`).'
      }
    ],
    notes: [
      'Giving a container `begin()` and `end()` makes range-for and the standard algorithms work on it with no runtime cost.',
      'Do not iterate over a buffer that an ISR is writing to. Take a snapshot of the indices first, or hold a lock.'
    ]
  },
  cStyle: 'In C, an iterator is a small struct holding the position, plus `iter_init(&it, &collection)` and `bool iter_next(&it, &out)` functions.',
  templates: {
    cpp: String.raw`
// Iterator - generic template (C++17): a ring buffer that works with range-for
#include <array>
#include <cstddef>
#include <cstdint>

// ---- Concrete aggregate: the storage layout stays private ----
template <typename T, std::size_t N>
class RingBuffer {
public:
    void push(const T& value) {
        data_[(start_ + count_) % N] = value;
        if (count_ < N) ++count_;
        else start_ = (start_ + 1) % N;          // overwrite the oldest element
    }

    // ---- Concrete iterator (STL style) ----
    class Iterator {
    public:
        Iterator(const RingBuffer& rb, std::size_t pos) : rb_(rb), pos_(pos) {}
        const T& operator*() const { return rb_.data_[(rb_.start_ + pos_) % N]; }
        Iterator& operator++() { ++pos_; return *this; }
        bool operator!=(const Iterator& other) const { return pos_ != other.pos_; }
    private:
        const RingBuffer& rb_;
        std::size_t pos_;
    };

    // The aggregate creates iterators (oldest -> newest)
    Iterator begin() const { return Iterator(*this, 0); }
    Iterator end() const { return Iterator(*this, count_); }

    // ---- Alternative: explicit GoF-style iterator ----
    class Cursor {
    public:
        explicit Cursor(const RingBuffer& rb) : rb_(rb) {}
        bool hasNext() const { return pos_ < rb_.count_; }
        const T& next() { return rb_.data_[(rb_.start_ + pos_++) % N]; }
    private:
        const RingBuffer& rb_;
        std::size_t pos_ = 0;
    };

    Cursor cursor() const { return Cursor(*this); }

private:
    std::array<T, N> data_{};
    std::size_t start_ = 0;
    std::size_t count_ = 0;
};

// ---- Example usage ----
void exampleUsage() {
    RingBuffer<std::int16_t, 4> samples;
    for (std::int16_t i = 1; i <= 5; ++i) samples.push(i);    // 1 is overwritten

    std::int32_t sum = 0;
    for (std::int16_t s : samples) sum += s;                   // 2 + 3 + 4 + 5

    auto it = samples.cursor();
    while (it.hasNext()) sum -= it.next();                     // back to 0
    (void)sum;
}
`,
    c: String.raw`
/* Iterator in C: a cursor struct and a next() function over a ring buffer */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define RB_LEN 8u

typedef struct {
    int16_t data[RB_LEN];
    size_t  start;
    size_t  count;
} ring_buffer_t;

void rb_push(ring_buffer_t *rb, int16_t value)
{
    rb->data[(rb->start + rb->count) % RB_LEN] = value;
    if (rb->count < RB_LEN) {
        rb->count++;
    } else {
        rb->start = (rb->start + 1u) % RB_LEN;    /* overwrite the oldest element */
    }
}

/* ---- The iterator ---- */
typedef struct {
    const ring_buffer_t *rb;
    size_t pos;
} rb_iter_t;

void rb_iter_init(rb_iter_t *it, const ring_buffer_t *rb)
{
    it->rb = rb;
    it->pos = 0u;
}

bool rb_iter_next(rb_iter_t *it, int16_t *out)
{
    if (it->pos >= it->rb->count) {
        return false;
    }
    *out = it->rb->data[(it->rb->start + it->pos) % RB_LEN];
    it->pos++;
    return true;
}

/* ---- Client: no index arithmetic, no knowledge of the wrap-around ---- */
int32_t rb_sum(const ring_buffer_t *rb)
{
    rb_iter_t it;
    int16_t value;
    int32_t sum = 0;

    rb_iter_init(&it, rb);
    while (rb_iter_next(&it, &value)) {
        sum += value;
    }
    return sum;
}
`,
    python: String.raw`
# Iterator in Python: __iter__ as a generator, plus an explicit GoF-style cursor
from __future__ import annotations

from typing import Generic, Iterator, TypeVar

T = TypeVar("T")


# ---- Concrete aggregate: the storage layout stays private ----
class RingBuffer(Generic[T]):
    def __init__(self, capacity: int) -> None:
        self._capacity = capacity
        self._data: list[T] = []
        self._start = 0

    def push(self, value: T) -> None:
        if len(self._data) < self._capacity:
            self._data.append(value)
        else:
            self._data[self._start] = value                 # overwrite the oldest element
            self._start = (self._start + 1) % self._capacity

    def __len__(self) -> int:
        return len(self._data)

    def _at(self, pos: int) -> T:                           # pos 0 is the oldest element
        return self._data[(self._start + pos) % len(self._data)]

    # ---- Pythonic iterator: a generator (oldest -> newest); works with for, list(), sum() ----
    def __iter__(self) -> Iterator[T]:
        for pos in range(len(self._data)):
            yield self._at(pos)

    # ---- Alternative: explicit GoF-style iterator ----
    def cursor(self) -> Cursor[T]:
        return Cursor(self)


class Cursor(Generic[T]):
    def __init__(self, ring: RingBuffer[T]) -> None:
        self._ring = ring
        self._pos = 0

    def has_next(self) -> bool:
        return self._pos < len(self._ring)

    def next(self) -> T:
        value = self._ring._at(self._pos)
        self._pos += 1
        return value


# ---- Example usage ----
if __name__ == "__main__":
    samples: RingBuffer[int] = RingBuffer(4)
    for i in range(1, 6):
        samples.push(i)                     # 1 is overwritten
    assert list(samples) == [2, 3, 4, 5]

    total = sum(samples)
    it = samples.cursor()
    while it.has_next():
        total -= it.next()                  # back to 0
    assert total == 0
`
  }
});
