DP.registerPattern({
  id: 'double-buffering',
  name: 'Double buffering',
  category: 'embedded',
  group: 'concurrency',
  aka: ['Ping-pong buffer', 'Page flipping'],
  intent: 'Use two buffers so that a producer (usually DMA) fills one while the consumer processes the other, and swap their roles when the producer finishes a block.',
  problem: 'DMA streams ADC samples, audio or camera lines into memory continuously. If the CPU processes the same buffer the DMA is writing, it reads a mix of old and new data; if the DMA waits for the CPU, samples are lost. Copying every block out first costs time and RAM bandwidth.',
  solution: 'Allocate two buffers of one block each. The DMA fills buffer A; when it completes, the ISR hands A to the consumer and points the DMA at B. The consumer processes A and releases it before B is full, and the roles swap again. If the consumer has not released its buffer when the next block completes, the ISR detects an overrun and keeps the DMA on the same buffer, dropping that block instead of corrupting the one being processed.',
  applicability: [
    'A peripheral produces data in fixed-size blocks by DMA, continuously.',
    'Processing works on whole blocks: filters, FFTs, codecs, frame rendering.',
    'Copying each block would cost too much time or RAM.',
    'A display or output must never show a half-updated frame.'
  ],
  participants: [
    ['Buffers', 'Two blocks of the same size, statically allocated (and DMA-reachable).'],
    ['Producer', 'DMA or an ISR that fills the current buffer and signals when it is full.'],
    ['Swap logic', 'In the completion ISR: hands the full buffer over and retargets the producer.'],
    ['Consumer', 'Takes the ready buffer, processes it in place and releases it.']
  ],
  pros: [
    'Producer and consumer never touch the same memory at the same time.',
    'No copying: the consumer works directly on the DMA buffer.',
    'The swap is a few instructions in the ISR.',
    'Overruns are detected instead of silently corrupting data.'
  ],
  cons: [
    'Twice the memory of a single buffer.',
    'The consumer has a hard deadline: one block period to process each block.',
    'Adds one block of latency between capture and processing.'
  ],
  related: ['ring-buffer', 'deferred-interrupt', 'critical-section', 'flyweight'],
  keywords: ['double buffer', 'ping pong', 'dma', 'half transfer', 'block', 'adc', 'audio', 'i2s', 'display', 'frame buffer', 'vsync', 'tearing', 'swap'],
  embedded: {
    useCases: [
      {
        title: 'ADC and audio streaming',
        text: 'DMA fills one block of ADC or I2S samples while the DSP code filters the previous block, using the DMA half-transfer and transfer-complete interrupts.'
      },
      {
        title: 'Display frame buffers',
        text: 'The application draws into a back buffer and swaps on the display\'s vertical sync, so the screen never shows a half-drawn frame.'
      },
      {
        title: 'Communication blocks',
        text: 'UART or SPI receive DMA alternates between two packet buffers, so a full packet can be parsed while the next one arrives.'
      }
    ],
    notes: [
      'Many DMA controllers do this in hardware: STM32 double-buffer mode, or circular mode with half-transfer interrupts over one buffer of two halves.',
      'On MCUs with a data cache (Cortex-M7), invalidate the cache for a buffer before the CPU reads what DMA wrote, or place the buffers in non-cacheable RAM.',
      'Check that the buffers sit in RAM the DMA can reach; some MCUs have tightly coupled memory that DMA cannot access.',
      'Measure processing time against the block period and keep a margin; count overruns in the field.'
    ]
  },
  cStyle: 'In C this is two `static` arrays, a `volatile` index of the buffer currently being filled and a `volatile` index of the buffer handed to the consumer, updated in the DMA completion ISR. The C version below mirrors the C++ one.',
  templates: {
    cpp: String.raw`
// Double buffering (ping-pong) - generic template (C++17, DMA fills one buffer while the CPU uses the other)
#include <atomic>
#include <cstddef>
#include <cstdint>

// ---- Port: point the DMA at a buffer (host stub here) ----
namespace port {
inline void dmaSetTarget(void* buffer, std::size_t bytes) { (void)buffer; (void)bytes; }
}  // namespace port

template <typename T, std::size_t N>
class PingPongBuffer {
public:
    static constexpr std::size_t kLength = N;

    // Before starting the DMA: returns the buffer to fill first.
    T* start() {
        fill_ = 0;
        ready_.store(kNone, std::memory_order_relaxed);
        return buf_[0];
    }

    // From the DMA "block complete" ISR. Returns the buffer the DMA must fill next.
    T* onBlockComplete() {
        if (ready_.load(std::memory_order_acquire) == kNone) {
            ready_.store(fill_, std::memory_order_release);   // hand the full buffer over
            fill_ ^= 1u;                                        // and fill the other one
        } else {
            // The consumer still holds the other buffer: refill this one, dropping its block.
            overruns_.store(overruns_.load(std::memory_order_relaxed) + 1, std::memory_order_relaxed);
        }
        return buf_[fill_];
    }

    // ---- Consumer side ----
    // The full buffer, or nullptr. Process it in place, then call release().
    const T* ready() const {
        const std::uint8_t r = ready_.load(std::memory_order_acquire);
        return r == kNone ? nullptr : buf_[r];
    }
    void release() { ready_.store(kNone, std::memory_order_release); }

    std::uint32_t overruns() const { return overruns_.load(std::memory_order_relaxed); }

private:
    static constexpr std::uint8_t kNone = 0xFF;

    T buf_[2][N] = {};
    std::uint8_t fill_ = 0;                          // written by the ISR only
    std::atomic<std::uint8_t> ready_{kNone};         // ISR sets an index, consumer sets kNone
    std::atomic<std::uint32_t> overruns_{0};
};

// ---- Example: ADC samples by DMA, processed one block at a time ----
static PingPongBuffer<std::uint16_t, 128> adcBlocks;

void startSampling() {
    port::dmaSetTarget(adcBlocks.start(), sizeof(std::uint16_t) * adcBlocks.kLength);
    /* start the timer-triggered ADC and the DMA channel */
}

extern "C" void DMA1_Channel1_IRQHandler() {
    /* clear the transfer-complete flag */
    std::uint16_t* next = adcBlocks.onBlockComplete();
    port::dmaSetTarget(next, sizeof(std::uint16_t) * adcBlocks.kLength);
}

// ---- Example usage: in the processing task or main loop ----
std::uint32_t processReadyBlock() {
    const std::uint16_t* block = adcBlocks.ready();
    if (block == nullptr) return 0;
    std::uint32_t sum = 0;
    for (std::size_t i = 0; i < adcBlocks.kLength; ++i) sum += block[i];   // filter, FFT, ...
    adcBlocks.release();                // must happen within one block period
    return sum / adcBlocks.kLength;
}
`,
    c: String.raw`
/* Double buffering in C: DMA fills one buffer while the CPU processes the other */
#include <stddef.h>
#include <stdint.h>

/* ---- Port: point the DMA at a buffer (host stub here) ---- */
static void dma_set_target(void *buffer, size_t bytes) { (void)buffer; (void)bytes; }

/* Ordering barrier: the consumer finishes reading before it releases the buffer.
 * Single-core Cortex-M: a compiler barrier is enough. */
#define PP_BARRIER() __sync_synchronize()

#define BLOCK_LEN 128u
#define PP_NONE   0xFFu

static uint16_t adc_buf[2][BLOCK_LEN];
static uint8_t fill_idx;                    /* written by the ISR only */
static volatile uint8_t ready_idx = PP_NONE;   /* ISR sets an index, consumer sets PP_NONE */
static volatile uint32_t overruns;

void start_sampling(void)
{
    fill_idx = 0u;
    ready_idx = PP_NONE;
    dma_set_target(adc_buf[0], sizeof adc_buf[0]);
    /* start the timer-triggered ADC and the DMA channel */
}

/* DMA "block complete" ISR. */
void DMA1_Channel1_IRQHandler(void)
{
    /* clear the transfer-complete flag */
    if (ready_idx == PP_NONE) {
        ready_idx = fill_idx;               /* hand the full buffer over */
        fill_idx ^= 1u;                     /* and fill the other one */
    } else {
        overruns++;                         /* consumer still busy: refill this one, drop its block */
    }
    dma_set_target(adc_buf[fill_idx], sizeof adc_buf[0]);
}

/* ---- Consumer side ---- */
/* The full buffer, or NULL. Process it in place, then call release_block(). */
const uint16_t *ready_block(void)
{
    uint8_t r = ready_idx;
    return r == PP_NONE ? NULL : adc_buf[r];
}

void release_block(void)
{
    PP_BARRIER();
    ready_idx = PP_NONE;
}

/* ---- Example usage: in the processing task or main loop ---- */
uint32_t process_ready_block(void)
{
    uint32_t sum = 0u;
    size_t i;
    const uint16_t *block = ready_block();
    if (block == NULL) {
        return 0u;
    }
    for (i = 0; i < BLOCK_LEN; i++) {
        sum += block[i];                    /* filter, FFT, ... */
    }
    release_block();                        /* must happen within one block period */
    return sum / BLOCK_LEN;
}
`
  }
});
