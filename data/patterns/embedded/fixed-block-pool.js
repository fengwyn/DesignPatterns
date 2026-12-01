DP.registerPattern({
  id: 'fixed-block-pool',
  name: 'Fixed-block pool',
  category: 'embedded',
  group: 'memory',
  aka: ['Static allocation', 'Memory pool', 'Partition allocator', 'Block allocator'],
  intent: 'Replace general-purpose `malloc` with pools of equal-size blocks carved out of static arrays, so allocation and release take constant time and memory can never fragment.',
  problem: 'Messages, packets and buffers have different sizes and lifetimes. `malloc` and `free` on a small heap fragment it over days of uptime until an allocation fails, their timing is unbounded, and many safety standards forbid dynamic allocation after initialization altogether.',
  solution: 'Decide the memory budget at build time: one static array per block size, divided into equal blocks. Free blocks are linked through their own first bytes, so `allocate()` pops the head of the free list and `release()` pushes the block back, both O(1) under a short critical section. A request picks the smallest block size that fits. The linker map then shows every byte, and the low-water mark of each pool shows how close it came to running out.',
  applicability: [
    'Objects of a few typical sizes are created and destroyed at runtime (messages, packets, buffers).',
    'Allocation must be deterministic and fast enough for an ISR.',
    'The system runs for months, so heap fragmentation is not acceptable.',
    'Coding rules (MISRA, IEC 61508, DO-178C) forbid `malloc` after initialization.'
  ],
  participants: [
    ['Pool', 'A static array of `Count` blocks of `BlockSize` bytes, plus a free list.'],
    ['Free list', 'Singly linked list threaded through the free blocks themselves; costs no extra RAM.'],
    ['Size classes', 'Several pools of different block sizes; a request takes the smallest that fits.'],
    ['Statistics', 'Blocks available, low-water mark and failed requests, for sizing and monitoring.']
  ],
  pros: [
    'Constant-time allocate and release, safe to call from an ISR.',
    'No fragmentation: any free block fits any request of that size class.',
    'All memory is reserved at link time and visible in the map file.',
    'Low-water marks tell you exactly how much margin each pool has.'
  ],
  cons: [
    'Internal waste: a 40-byte request in a 64-byte pool wastes 24 bytes.',
    'Each pool must be sized for its own worst case; memory cannot move between pools.',
    'No protection against use after free or double free unless you add checks.'
  ],
  related: ['object-pool', 'handle', 'flyweight', 'ring-buffer'],
  keywords: ['memory pool', 'block pool', 'fixed block', 'static allocation', 'malloc', 'heap', 'fragmentation', 'allocator', 'free list', 'misra', 'deterministic', 'slab', 'partition'],
  embedded: {
    useCases: [
      {
        title: 'Message passing between tasks',
        text: 'Tasks and active objects send pointers to pool blocks instead of copying large messages; the receiver releases the block when done.'
      },
      {
        title: 'Network buffers',
        text: 'Packet buffers in lwIP (`MEMP` pools), Zephyr `net_buf` or a CAN stack come from fixed pools sized for the expected traffic.'
      },
      {
        title: 'Safety-certified firmware',
        text: 'All allocation happens from static pools whose sizes are reviewed and justified, satisfying "no dynamic memory after startup" rules.'
      }
    ],
    notes: [
      'Round the block size up to at least a pointer and to the platform alignment; the template does both.',
      'Track the low-water mark per pool in tests and in the field, and size pools from it with a margin.',
      'In debug builds, fill released blocks with a pattern (such as 0xDD) and check `owns()` in `release()` to catch double frees and foreign pointers.',
      'RTOSes include this allocator: FreeRTOS static buffers, Zephyr `k_mem_slab`, ThreadX block pools, CMSIS-RTOS2 memory pools.'
    ]
  },
  cStyle: 'This is a classic C technique: a `static` byte array (wrapped in a union for alignment, since C99 has no `_Alignas`), a struct describing the pool, and a free list threaded through the free blocks. A macro declares the storage for each pool.',
  templates: {
    cpp: String.raw`
// Fixed-block pool - generic template (C++17, static storage, O(1) allocate and release, no heap)
#include <cstddef>
#include <cstdint>
#include <new>

// ---- Port: interrupt masking for your target (host stubs here) ----
namespace port {
inline std::uint32_t irqSave() { return 0; /* Cortex-M: m = __get_PRIMASK(); __disable_irq(); */ }
inline void irqRestore(std::uint32_t) { /* Cortex-M: __set_PRIMASK(m); */ }
}  // namespace port

// Count blocks of BlockSize bytes in a static array. Free blocks are linked through themselves.
template <std::size_t BlockSize, std::size_t Count>
class BlockPool {
    static constexpr std::size_t kAlign = alignof(std::max_align_t);
    static constexpr std::size_t kMin = BlockSize < sizeof(void*) ? sizeof(void*) : BlockSize;
    static constexpr std::size_t kStride = (kMin + kAlign - 1) / kAlign * kAlign;
    static_assert(Count > 0, "a pool needs at least one block");

public:
    BlockPool() {
        for (std::size_t i = Count; i-- > 0;) free_ = new (storage_ + i * kStride) FreeNode{free_};
    }

    // Constant time; safe from ISRs. Returns nullptr when the pool is empty.
    void* allocate() {
        const std::uint32_t s = port::irqSave();
        FreeNode* node = free_;
        if (node != nullptr) {
            free_ = node->next;
            if (--available_ < lowWater_) lowWater_ = available_;
        } else {
            ++failures_;
        }
        port::irqRestore(s);
        return node;
    }

    // Constant time; safe from ISRs. Returns false for a pointer that is not one of our blocks.
    bool release(void* p) {
        if (p == nullptr || !owns(p)) return false;
        const std::uint32_t s = port::irqSave();
        free_ = new (p) FreeNode{free_};
        ++available_;
        port::irqRestore(s);
        return true;
    }

    bool owns(const void* p) const {
        const auto a = reinterpret_cast<std::uintptr_t>(p);
        const auto base = reinterpret_cast<std::uintptr_t>(storage_);
        return a >= base && a < base + kStride * Count && (a - base) % kStride == 0;
    }

    static constexpr std::size_t blockSize() { return BlockSize; }
    std::size_t available() const { return available_; }
    std::size_t lowWater() const { return lowWater_; }       // the closest the pool came to empty
    std::uint32_t failures() const { return failures_; }

private:
    struct FreeNode {
        FreeNode* next;
    };

    alignas(std::max_align_t) unsigned char storage_[kStride * Count];
    FreeNode* free_ = nullptr;
    std::size_t available_ = Count;
    std::size_t lowWater_ = Count;
    std::uint32_t failures_ = 0;
};

// ---- Example: two size classes for messages ----
static BlockPool<32, 16> smallBlocks;
static BlockPool<256, 4> largeBlocks;

// The smallest block that fits; falls back to the larger class when the small one is empty.
void* messageAlloc(std::size_t bytes) {
    if (bytes <= smallBlocks.blockSize()) {
        if (void* p = smallBlocks.allocate()) return p;
    }
    if (bytes <= largeBlocks.blockSize()) return largeBlocks.allocate();
    return nullptr;
}

void messageFree(void* p) {
    if (!smallBlocks.release(p)) largeBlocks.release(p);
}

// ---- Example usage ----
void exampleUsage() {
    void* frame = messageAlloc(24);      // from the 32-byte pool
    void* image = messageAlloc(200);     // from the 256-byte pool
    // ... fill and send them; the receiver frees them ...
    messageFree(frame);
    messageFree(image);
}
`,
    c: String.raw`
/* Fixed-block pool in C: static storage, O(1) allocate and release, no heap */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* ---- Port: interrupt masking for your target (host stubs here) ---- */
static inline uint32_t irq_save(void) { return 0u; /* m = __get_PRIMASK(); __disable_irq(); */ }
static inline void irq_restore(uint32_t m) { (void)m; /* __set_PRIMASK(m); */ }

/* Blocks are at least pointer-sized and aligned for any type. */
#define POOL_ALIGN 8u
#define POOL_STRIDE(size) \
    ((((size) < sizeof(void *) ? sizeof(void *) : (size)) + POOL_ALIGN - 1u) / POOL_ALIGN * POOL_ALIGN)

/* Static storage for one pool; the union forces alignment (C99 has no _Alignas). */
#define POOL_STORAGE(name, size, count) \
    static union { unsigned char bytes[POOL_STRIDE(size) * (count)]; uint64_t u64; double d; void *p; } name

typedef struct free_node {
    struct free_node *next;
} free_node_t;

typedef struct {
    unsigned char *storage;
    size_t block_size;
    size_t stride;
    size_t count;
    free_node_t *free_list;             /* threaded through the free blocks */
    size_t available;
    size_t low_water;                   /* the closest the pool came to empty */
    uint32_t failures;
} pool_t;

void pool_init(pool_t *p, unsigned char *storage, size_t block_size, size_t count)
{
    size_t i;
    p->storage = storage;
    p->block_size = block_size;
    p->stride = POOL_STRIDE(block_size);
    p->count = count;
    p->free_list = NULL;
    for (i = count; i-- > 0u;) {
        free_node_t *node = (free_node_t *)(void *)(storage + i * p->stride);
        node->next = p->free_list;
        p->free_list = node;
    }
    p->available = count;
    p->low_water = count;
    p->failures = 0u;
}

/* Constant time; safe from ISRs. Returns NULL when the pool is empty. */
void *pool_alloc(pool_t *p)
{
    free_node_t *node;
    uint32_t s = irq_save();
    node = p->free_list;
    if (node != NULL) {
        p->free_list = node->next;
        if (--p->available < p->low_water) {
            p->low_water = p->available;
        }
    } else {
        p->failures++;
    }
    irq_restore(s);
    return node;
}

bool pool_owns(const pool_t *p, const void *block)
{
    uintptr_t a = (uintptr_t)block;
    uintptr_t base = (uintptr_t)p->storage;
    return a >= base && a < base + p->stride * p->count && (a - base) % p->stride == 0u;
}

/* Constant time; safe from ISRs. Returns false for a pointer that is not one of our blocks. */
bool pool_free(pool_t *p, void *block)
{
    free_node_t *node;
    uint32_t s;
    if (block == NULL || !pool_owns(p, block)) {
        return false;
    }
    node = (free_node_t *)block;
    s = irq_save();
    node->next = p->free_list;
    p->free_list = node;
    p->available++;
    irq_restore(s);
    return true;
}

/* ---- Example: two size classes for messages ---- */
#define SMALL_SIZE  32u
#define SMALL_COUNT 16u
#define LARGE_SIZE  256u
#define LARGE_COUNT 4u

POOL_STORAGE(small_storage, SMALL_SIZE, SMALL_COUNT);
POOL_STORAGE(large_storage, LARGE_SIZE, LARGE_COUNT);
static pool_t small_pool;
static pool_t large_pool;

void message_pools_init(void)
{
    pool_init(&small_pool, small_storage.bytes, SMALL_SIZE, SMALL_COUNT);
    pool_init(&large_pool, large_storage.bytes, LARGE_SIZE, LARGE_COUNT);
}

/* The smallest block that fits; falls back to the larger class when the small one is empty. */
void *message_alloc(size_t bytes)
{
    if (bytes <= SMALL_SIZE) {
        void *p = pool_alloc(&small_pool);
        if (p != NULL) {
            return p;
        }
    }
    return bytes <= LARGE_SIZE ? pool_alloc(&large_pool) : NULL;
}

void message_free(void *block)
{
    if (!pool_free(&small_pool, block)) {
        (void)pool_free(&large_pool, block);
    }
}

/* ---- Example usage ---- */
void example_usage(void)
{
    void *frame;
    void *image;
    message_pools_init();
    frame = message_alloc(24u);         /* from the 32-byte pool */
    image = message_alloc(200u);        /* from the 256-byte pool */
    /* ... fill and send them; the receiver frees them ... */
    message_free(frame);
    message_free(image);
}
`
  }
});
