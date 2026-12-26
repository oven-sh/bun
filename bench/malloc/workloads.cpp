// Allocator workloads against mimalloc's C interface. `run.ts` links this with src/malloc and with mimalloc.
// No arguments: lists the workloads. One: runs it and prints milliseconds, peak and final resident KiB, and page faults.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <functional>
#include <string>
#include <sys/resource.h>
#include <thread>
#include <vector>

extern "C" {
struct Heap;
void* mi_malloc(size_t);
void* mi_zalloc(size_t);
void* mi_malloc_aligned(size_t, size_t);
void* mi_realloc(void*, size_t);
void mi_free(void*);
Heap* mi_heap_new();
void* mi_heap_malloc(Heap*, size_t);
void mi_heap_destroy(Heap*);
void mi_on_thread_idle();
void mi_collect(bool);
}

constexpr size_t KB = 1024, MB = 1024 * KB;

struct Random {
    uint64_t state;
    explicit Random(uint64_t seed) : state(seed * 0x9e3779b97f4a7c15 + 1) {}
    uint32_t next() { return (state = state * 6364136223846793005 + 1442695040888963407) >> 32; }
    size_t below(size_t limit) { return uint64_t(next()) * limit >> 32; }
    // Each power of two from `1 << low` up to `1 << high` is equally likely.
    size_t size(unsigned low, unsigned high)
    {
        size_t base = size_t(1) << (low + below(high - low));
        return base + below(base);
    }
};

static void* touch(void* block)
{
    *static_cast<volatile char*>(block) = 1;
    return block;
}

static void* touchPages(void* block, size_t size)
{
    for (size_t at = 0; at < size; at += 4 * KB)
        touch(static_cast<char*>(block) + at);
    touch(static_cast<char*>(block) + size - 1);
    return block;
}

static void onThreads(unsigned count, const std::function<void(unsigned)>& body)
{
    std::vector<std::thread> threads;
    for (unsigned i = 0; i < count; i++)
        threads.emplace_back(body, i);
    for (auto& thread : threads)
        thread.join();
}

static void pairs(size_t size, size_t count)
{
    for (size_t i = 0; i < count; i++)
        mi_free(touch(mi_malloc(size)));
}

static void batches(size_t size, size_t length, size_t total, bool newestFirst = false)
{
    std::vector<void*> blocks(length);
    for (size_t done = 0; done < total; done += length) {
        for (auto& block : blocks)
            block = touch(mi_malloc(size));
        if (newestFirst)
            std::for_each(blocks.rbegin(), blocks.rend(), mi_free);
        else
            std::for_each(blocks.begin(), blocks.end(), mi_free);
    }
}

template<void* allocate(size_t) = mi_malloc>
static void churn(size_t live, unsigned low, unsigned high, size_t count, unsigned seed = 0)
{
    Random random(seed);
    std::vector<void*> blocks(live);
    for (size_t i = 0; i < count; i++) {
        void*& block = blocks[random.below(live)];
        mi_free(block);
        size_t size = random.size(low, high);
        block = touchPages(allocate(size), size);
    }
    std::for_each(blocks.begin(), blocks.end(), mi_free);
}

static void grow(size_t vectors, size_t limit, size_t rounds)
{
    std::vector<char*> blocks(vectors);
    while (rounds--) {
        for (size_t size = 16, old = 0; size <= limit; old = size, size += size / 2) {
            for (auto& block : blocks) {
                block = static_cast<char*>(mi_realloc(block, size));
                touchPages(block + old, size - old);
            }
        }
        for (auto& block : blocks)
            mi_free(block), block = nullptr;
    }
}

struct Node {
    Node *left, *right;
    static Node* make(int depth)
    {
        auto* node = static_cast<Node*>(mi_malloc(32));
        *node = depth ? Node { make(depth - 1), make(depth - 1) } : Node {};
        return node;
    }
    void destroy()
    {
        if (left)
            left->destroy(), right->destroy();
        mi_free(this);
    }
};

// The garbage collector's blocks: a growing set of which a random part survives.
static void markedBlocks()
{
    Random random(0);
    std::vector<void*> blocks;
    for (int round = 0; round < 1500; round++) {
        while (blocks.size() < 2000)
            blocks.push_back(touchPages(mi_malloc_aligned(16 * KB, 16 * KB), 16 * KB));
        std::erase_if(blocks, [&](void* block) { return random.below(4) && (mi_free(block), true); });
    }
}

static void heaps(size_t blocks, size_t rounds, unsigned seed = 0)
{
    Random random(seed);
    while (rounds--) {
        Heap* heap = mi_heap_new();
        for (size_t i = 0; i < blocks; i++)
            touch(mi_heap_malloc(heap, random.size(4, i % 64 ? 9 : 15)));
        mi_heap_destroy(heap);
    }
}

static void twoHeaps()
{
    for (int round = 0; round < 1000; round++) {
        Heap* both[] = { mi_heap_new(), mi_heap_new() };
        for (int i = 0; i < 40000; i++)
            touch(mi_heap_malloc(both[i % 2], 48));
        mi_heap_destroy(both[0]), mi_heap_destroy(both[1]);
    }
}

// After Larson and Krishnan: each thread replaces blocks that an ended thread left it.
static void larson(unsigned threads)
{
    onThreads(threads, [](unsigned seed) {
        Random random(seed);
        std::vector<void*> blocks(5000);
        for (int generation = 0; generation < 40; generation++) {
            std::thread([&] {
                for (int i = 0; i < 250000; i++) {
                    void*& block = blocks[random.below(blocks.size())];
                    mi_free(block);
                    block = touch(mi_malloc(8 + random.below(992)));
                }
            }).join();
        }
    });
}

// Every block is freed by another thread than allocated it.
static void producersAndConsumers(unsigned pairs, size_t size, size_t batchesEach)
{
    constexpr size_t length = 1000, capacity = 32;
    struct alignas(128) Slot {
        std::atomic<size_t> turn;
        void** batch;
    } slots[capacity] {};
    std::atomic<size_t> tickets[2] {};
    onThreads(2 * pairs, [&](unsigned index) {
        bool consumes = index % 2;
        for (size_t i = 0; i < batchesEach; i++) {
            void** batch = nullptr;
            if (!consumes) {
                batch = static_cast<void**>(mi_malloc(length * sizeof(void*)));
                std::generate_n(batch, length, [&] { return touch(mi_malloc(size)); });
            }
            size_t ticket = tickets[consumes]++;
            Slot& slot = slots[ticket % capacity];
            // Consumers stay a whole queue behind, so that about as much is live whichever side is faster.
            size_t lead = consumes ? std::min(ticket + capacity, pairs * batchesEach) : 0;
            while (slot.turn != ticket / capacity * 2 + consumes || tickets[0] < lead)
                std::this_thread::yield();
            std::swap(batch, slot.batch);
            slot.turn++;
            if (consumes) {
                std::for_each(batch, batch + length, [](void* block) { (void)*static_cast<volatile char*>(block), mi_free(block); });
                mi_free(batch);
            }
        }
    });
}

// Any thread replaces any block.
static void exchange(unsigned threads, unsigned low, unsigned high, size_t live, size_t count)
{
    std::vector<std::atomic<void*>> blocks(live);
    onThreads(threads, [&](unsigned seed) {
        Random random(seed);
        for (size_t i = 0; i < count; i++) {
            size_t size = random.size(low, high);
            mi_free(blocks[random.below(live)].exchange(touchPages(mi_malloc(size), size)));
        }
    });
}

// One block in `every` survives, and then the thread goes idle.
static void survivors(size_t count, unsigned low, unsigned high, size_t every)
{
    Random random(0);
    std::vector<void*> blocks(count);
    for (auto& block : blocks) {
        size_t size = random.size(low, high);
        block = touchPages(mi_malloc(size), size);
    }
    for (auto& block : blocks) {
        if (random.below(every))
            mi_free(block);
    }
    mi_on_thread_idle();
    mi_collect(true);
}

// Each phase needs larger blocks than the one before, and leaves a few behind.
static void phases()
{
    Random random(0);
    for (unsigned shift = 4; shift < 21; shift++) {
        std::vector<void*> blocks(32 * MB >> shift);
        for (auto& block : blocks) {
            size_t size = random.size(shift, shift + 1);
            block = touchPages(mi_malloc(size), size);
        }
        std::for_each(blocks.begin() + blocks.size() / 16, blocks.end(), mi_free);
    }
}

static void replace(size_t size, size_t live, size_t count)
{
    Random random(0);
    std::vector<void*> blocks(live);
    std::generate(blocks.begin(), blocks.end(), [&] { return touch(mi_malloc(size)); });
    while (count--) {
        void*& block = blocks[random.below(live)];
        mi_free(block);
        block = touch(mi_malloc(size));
    }
}

static void heapsWithBuffers(unsigned)
{
    for (int round = 0; round < 10000; round++) {
        Heap* heap = mi_heap_new();
        for (size_t i = 0; i < 16; i++)
            touch(mi_heap_malloc(heap, i < 2 ? 100 * KB : 4 * i * i));
        mi_heap_destroy(heap);
    }
}

// Another thread frees a whole result while the one that made it waits.
static void handOver()
{
    std::vector<void*> blocks(1'000'000);
    for (int round = 0; round < 10; round++) {
        std::generate(blocks.begin(), blocks.end(), [] { return touch(mi_malloc(32)); });
        std::thread([&] { std::for_each(blocks.begin(), blocks.end(), mi_free); }).join();
    }
}

// Other threads empty and refill pages, between which the thread that filled them frees a little in each.
static void sharedPages()
{
    std::vector<void*> blocks(500'000);
    std::generate(blocks.begin(), blocks.end(), [] { return touch(mi_malloc(256)); });
    std::thread([&] { for (size_t i = 0; i < blocks.size(); i++) if (i % 16) mi_free(blocks[i]); }).join();
    for (size_t i = 0; i < blocks.size(); i += 256)
        mi_free(blocks[i]);
    std::thread([&] { std::generate(blocks.begin(), blocks.end(), [] { return touch(mi_malloc(256)); }); }).join();
}

// Memory that the process did not have before.
static void fresh(size_t size, size_t total)
{
    for (size_t done = 0; done < total; done += size)
        memset(mi_malloc(size), 1, size);
}

// A buffer that doubles, and never has room where it is.
static void growBlocked()
{
    char* block = nullptr;
    for (size_t size = MB, old = 0; size <= 256 * MB; old = size, size *= 2) {
        block = static_cast<char*>(mi_realloc(block, size));
        touchPages(block + old, size - old);
        mi_malloc(size);
    }
}

// Zeroed buffers of which only the middle is written.
static void sparseBuffers()
{
    void* blocks[32];
    for (int round = 0; round < 50; round++) {
        for (auto& block : blocks)
            touch(static_cast<char*>(block = mi_zalloc(4 * MB)) + 2 * MB);
        std::ranges::for_each(blocks, mi_free);
    }
}

// Memory is given back between its uses, with a live block after each `size` bytes.
static void purges(size_t size)
{
    std::vector<void*> blocks(64 * MB / size);
    for (int round = 0; round < 20; round++) {
        for (auto& block : blocks) {
            block = memset(mi_malloc(size), 1, size);
            if (!round)
                mi_malloc(MB);
        }
        std::ranges::for_each(blocks, mi_free);
        mi_collect(true);
    }
}

static const std::pair<const char*, void (*)()> workloads[] = {
    { "startup", [] { for (size_t size = 8; size <= MB; size += size / 4) touch(mi_malloc(size)); } },
    { "pair-16", [] { pairs(16, 60'000'000); } },
    { "pair-64", [] { pairs(64, 60'000'000); } },
    { "pair-512", [] { pairs(512, 40'000'000); } },
    { "pair-4k", [] { pairs(4 * KB, 20'000'000); } },
    { "pair-32k", [] { pairs(32 * KB, 10'000'000); } },
    { "pair-256k", [] { pairs(256 * KB, 10'000'000); } },
    { "pair-2m", [] { pairs(2 * MB, 1'000'000); } },
    { "batch-16", [] { batches(16, 1000, 60'000'000); } },
    { "batch-64", [] { batches(64, 100'000, 30'000'000); } },
    { "batch-64-lifo", [] { batches(64, 10'000, 40'000'000, true); } },
    { "batch-1k", [] { batches(KB, 10'000, 15'000'000); } },
    { "batch-32k", [] { batches(32 * KB, 1000, 4'000'000); } },
    { "churn-small-1k-live", [] { churn(1000, 3, 9, 20'000'000); } },
    { "churn-small-100k-live", [] { churn(100'000, 3, 9, 8'000'000); } },
    { "churn-small-2m-live", [] { churn(2'000'000, 3, 9, 6'000'000); } },
    { "churn-256-500k-live", [] { replace(256, 500'000, 3'000'000); } },
    { "churn-medium", [] { churn(10'000, 9, 14, 3'000'000); } },
    { "churn-large", [] { churn(1000, 14, 19, 500'000); } },
    { "churn-huge", [] { churn(20, 20, 25, 5000); } },
    { "zalloc-small", [] { churn<mi_zalloc>(10'000, 3, 10, 8'000'000); } },
    { "zalloc-large", [] { churn<mi_zalloc>(200, 14, 22, 5000); } },
    { "zalloc-sparse", sparseBuffers },
    { "realloc-small", [] { grow(100, 4 * KB, 8000); } },
    { "realloc-large", [] { grow(8, MB, 200); } },
    { "realloc-huge", [] { grow(1, 256 * MB, 3); } },
    { "realloc-huge-pair", [] { grow(2, 256 * MB, 1); } },
    { "realloc-huge-blocked", growBlocked },
    { "fresh", [] { fresh(KB, 256 * MB); } },
    { "purge-1m", [] { purges(MB); } },
    { "purge-64m", [] { purges(64 * MB); } },
    { "tree", [] { for (int i = 0; i < 20; i++) Node::make(19)->destroy(); } },
    { "marked-blocks", markedBlocks },
    { "heap-tiny", [] { heaps(20, 100'000); } },
    { "heap-parse", [] { heaps(20'000, 1000); } },
    { "heap-alternating", twoHeaps },
    { "phases", phases },
    { "idle-small", [] { survivors(2'000'000, 4, 9, 200); } },
    { "idle-medium", [] { survivors(50'000, 9, 16, 20); } },
    { "mt-fresh", [] { onThreads(8, [](unsigned) { fresh(KB, 64 * MB); }); } },
    { "mt-churn-small", [] { onThreads(16, [](unsigned i) { churn(10'000, 3, 9, 10'000'000, i); }); } },
    { "mt-churn-large", [] { onThreads(16, [](unsigned i) { churn(100, 14, 20, 200'000, i); }); } },
    { "mt-batch-4k", [] { onThreads(16, [](unsigned) { batches(4 * KB, 500, 3'000'000); }); } },
    { "mt-batch-16k", [] { onThreads(8, [](unsigned) { batches(16 * KB, 64, 1'000'000); }); } },
    { "mt-heap-tiny", [] { onThreads(16, [](unsigned i) { heaps(20, 10'000, i); }); } },
    { "mt-heap-parse", [] { onThreads(16, [](unsigned i) { heaps(20'000, 400, i); }); } },
    { "mt-heap-buffers", [] { onThreads(8, heapsWithBuffers); } },
    { "mt-hand-over", handOver },
    { "mt-shared-pages", sharedPages },
    { "mt-larson", [] { larson(16); } },
    { "mt-producer-consumer-1", [] { producersAndConsumers(1, 64, 10'000); } },
    { "mt-producer-consumer-8", [] { producersAndConsumers(8, 64, 4000); } },
    { "mt-producer-consumer-4k", [] { producersAndConsumers(4, 4 * KB, 1000); } },
    { "mt-exchange-small", [] { exchange(16, 3, 9, 100'000, 1'000'000); } },
    { "mt-exchange-large", [] { exchange(16, 12, 19, 2000, 100'000); } },
    { "mt-short-threads", [] { onThreads(4, [](unsigned) { for (int i = 0; i < 2000; i++) std::thread([=] { churn(50, 3, 12, 200, i); }).join(); }); } },
};

static long status(const char* format)
{
    long value = 0;
    char line[256];
    FILE* file = fopen("/proc/self/status", "r");
    while (fgets(line, sizeof(line), file) && sscanf(line, format, &value) != 1) {}
    fclose(file);
    return value;
}

int main(int argc, char** argv)
{
    for (auto [name, run] : workloads) {
        if (argc < 2) {
            puts(name);
        } else if (!strcmp(name, argv[1])) {
            auto start = std::chrono::steady_clock::now();
            run();
            std::chrono::duration<double, std::milli> time = std::chrono::steady_clock::now() - start;
            rusage usage;
            getrusage(RUSAGE_SELF, &usage);
            printf("%f %ld %ld %ld\n", time.count(), status("VmHWM: %ld"), status("VmRSS: %ld"), usage.ru_minflt);
        }
    }
}
