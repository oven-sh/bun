// What the parts of the owner protocol cost on this machine. For macOS and Linux, and needs no Bun:
//   cc -O2 -pthread ordering.c -o /tmp/ordering && /tmp/ordering
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach/mach.h>
#include <mach/thread_state.h>
#else
#include <sys/auxv.h>
#include <sys/syscall.h>
#endif

static double now(void)
{
    struct timespec time;
    clock_gettime(CLOCK_MONOTONIC, &time);
    return time.tv_sec * 1e9 + time.tv_nsec;
}

#ifdef __aarch64__
// The header, the pointer to the elements, their number, and the elements.
typedef uint64_t Cell[8];
enum { manyCells = 1 << 21, turns = 1 << 22 };

#define ROW(name, code)                                                                                     \
    do {                                                                                                    \
        printf("%-46s", name);                                                                              \
        for (int misses = 0; misses < 2; misses++) {                                                        \
            double best = 1e99;                                                                             \
            for (int round = 0; round < 5; round++) {                                                       \
                double start = now();                                                                       \
                for (uint64_t i = 0, mask = misses ? manyCells - 1 : 127; i < turns; i++)                   \
                    __asm__ volatile(code "\n9:" ::"r"(cells + ((i * 0x9e3779b97f4a7c15 >> 40) & mask)),    \
                        "r"(words) : "x9", "x10", "x11", "x12", "cc", "memory");                            \
                double time = now() - start;                                                                \
                best = time < best ? time : best;                                                           \
            }                                                                                               \
            printf("%10.2f", best / turns);                                                                 \
        }                                                                                                   \
        printf("\n");                                                                                       \
    } while (0)

#define BEGIN "str %0, [%1]\n ldr w9, [%0, 4]\n ldr w10, [%1, 8]\n cmp w9, w10\n b.ne 9f\n"
#define VALUE "ldr x10, [%0, 8]\n ldr w11, [x10, -8]\n str %0, [x10]\n"
#define LENGTH "str w11, [x10, -8]\n"
#define RELEASE_LENGTH "sub x10, x10, 8\n stlr w11, [x10]\n"
#define END "str xzr, [%1]\n"
#define SAME_HEADER(base) "ldr w12, [" base ", 4]\n cmp w9, w12\n b.ne 9f\n"
#define BEHIND "eor x12, x10, x10\n add x12, %0, x12\n"

static void timeSequences(void)
{
    static uint64_t words[2];
    Cell* cells = calloc(manyCells, sizeof(Cell));
    for (int i = 0; i < manyCells; i++)
        cells[i][1] = (uint64_t)&cells[i][3], cells[i][2] = 1;
    printf("%-46s%10s%10s\n", "ns (* is what Bun emits)", "cached", "uncached");
    ROW("push: one thread", VALUE LENGTH);
    ROW("push: owner, stlr *", BEGIN VALUE RELEASE_LENGTH END);
    ROW("push: owner, dmb ishst", BEGIN VALUE "dmb ishst\n" LENGTH END);
    ROW("push: owner, stlr, and stlr at the end", BEGIN VALUE RELEASE_LENGTH "stlr xzr, [%1]");
    ROW("push: lock", "add x12, %0, 4\n 1: ldaxr w9, [x12]\n orr w10, w9, 64\n stlxr w11, w10, [x12]\n cbnz w11, 1b\n dmb ishst\n" VALUE RELEASE_LENGTH "stlrb w9, [x12]");
    ROW("element: one thread", "ldr x10, [%0, 8]\n ldr w11, [x10, -8]\n cbz w11, 9f\n ldr x10, [x10]");
    ROW("element: dependencies *", "ldr w9, [%0, 4]\n add x12, %0, x9, lsr 32\n ldr x10, [x12, 8]\n ldr w11, [x10, -8]\n cbz w11, 9f\n add x10, x10, x11, lsr 32\n" BEHIND SAME_HEADER("x12") "ldr x10, [x10]\n" BEHIND SAME_HEADER("x12"));
    ROW("element: dmb ishld", "ldr w9, [%0, 4]\n dmb ishld\n ldr x10, [%0, 8]\n ldr w11, [x10, -8]\n cbz w11, 9f\n dmb ishld\n" SAME_HEADER("%0") "ldr x10, [x10]\n dmb ishld\n" SAME_HEADER("%0") "dmb ishld");
    ROW("copy a reference: one thread", "ldr x9, [%0, 32]\n str x9, [%0, 40]");
    ROW("copy a reference: dmb ishld, dmb ishst *", "ldr x9, [%0, 32]\n dmb ishld\n dmb ishst\n str x9, [%0, 40]");
    ROW("copy a reference: only the dmb ishld", "ldr x9, [%0, 32]\n dmb ishld\n str x9, [%0, 40]");
    ROW("copy a reference: only the dmb ishst", "ldr x9, [%0, 32]\n dmb ishst\n str x9, [%0, 40]");
    ROW("copy a reference: ldar, stlr", "add x10, %0, 32\n ldar x9, [x10]\n add x10, %0, 40\n stlr x9, [x10]");
#ifndef __APPLE__
    if (getauxval(AT_HWCAP) & HWCAP_LRCPC)
#endif
        ROW("copy a reference: ldapr, stlr", "add x10, %0, 32\n .inst 0xf8bfc149\n add x10, %0, 40\n stlr x9, [x10]");
    printf("\n");
}
#endif

static _Alignas(128) _Atomic uint64_t section, isTaken, count, isAsked;
static pthread_t owner;

static void answer(int signal) { isAsked = 0; }

static void* own(void* unused)
{
    static volatile uint8_t cold[1 << 26];
    for (size_t i = 0; i < sizeof cold; i += 4096)
        cold[i] = 1;
    uint32_t random = 1;
    for (uint64_t next = 0;;) {
        // These miss the cache, which keeps the stores behind them waiting.
        for (int i = 0; i < 8; i++)
            cold[(random = random * 1664525 + 1013904223) >> 6] = i;
        atomic_signal_fence(memory_order_seq_cst);
        atomic_store_explicit(&section, 1, memory_order_relaxed);
        atomic_signal_fence(memory_order_seq_cst);
        if (!atomic_load_explicit(&isTaken, memory_order_relaxed))
            atomic_store_explicit(&count, ++next, memory_order_relaxed);
        atomic_signal_fence(memory_order_seq_cst);
        atomic_store_explicit(&section, 0, memory_order_relaxed);
        if (atomic_load_explicit(&isAsked, memory_order_relaxed) == 2) {
            atomic_thread_fence(memory_order_seq_cst);
            answer(0);
        }
    }
}

static void* idle(void* unused)
{
    for (;;)
        pause();
}

static void nothing(void) { }
static void anyCall(void) { getppid(); }

static void bySignal(void)
{
    isAsked = 1;
    pthread_kill(owner, SIGUSR1);
    while (isAsked) { }
}

static void byPoll(void)
{
    isAsked = 2;
    while (isAsked) { }
}

#ifdef __APPLE__
static void readRegisters(thread_t thread)
{
    uintptr_t sp, registers[128];
    size_t length = 128;
    kern_return_t result = thread_get_register_pointer_values(thread, &sp, &length, registers);
    if (result != KERN_SUCCESS)
        printf("failed with %d\n", result), exit(1);
}

static void ofOwner(void) { readRegisters(pthread_mach_thread_np(owner)); }

static void ofAll(void)
{
    thread_act_array_t threads;
    mach_msg_type_number_t length;
    task_threads(mach_task_self(), &threads, &length);
    for (unsigned i = 0; i < length; i++) {
        readRegisters(threads[i]);
        mach_port_deallocate(mach_task_self(), threads[i]);
    }
    vm_deallocate(mach_task_self(), (vm_address_t)threads, length * sizeof(thread_t));
}
#else
static void ofAll(void)
{
    if (syscall(SYS_membarrier, 1 << 3, 0, 0))
        perror("membarrier"), exit(1);
}
#endif

static void timeTakes(const char* name, void (*first)(void), void (*second)(void))
{
    unsigned takes = 0, lateStores = 0;
    double time = 0;
    for (double end = now() + 1e9; now() < end; takes++) {
        for (uint64_t last = count; count == last;) { }
        time -= now();
        isTaken = 1;
        first();
        while (section) { }
        second();
        uint64_t taken = count;
        time += now();
        for (volatile int i = 0; i < 500; i++) { }
        lateStores += count != taken;
        isTaken = 0;
    }
    printf("%-46s%10.0f%10u of %u\n", name, time / takes, lateStores, takes);
}

int main(void)
{
#ifdef __aarch64__
    timeSequences();
#endif
    signal(SIGUSR1, answer);
    for (int i = 0; i < 24; i++)
        pthread_create(&owner, NULL, idle, NULL);
    pthread_create(&owner, NULL, own, NULL);
    printf("%-46s%10s%10s\n", "taking a cell from a running thread", "ns", "lost");
    timeTakes("no fence (has to lose some)", nothing, nothing);
    timeTakes("a system call that fences nothing", anyCall, nothing);
#ifdef __APPLE__
    timeTakes("registers of the owner, once (* on x64)", ofOwner, nothing);
    timeTakes("registers of the owner, twice (* on ARM64)", ofOwner, ofOwner);
    timeTakes("registers of all 26 threads, twice", ofAll, ofAll);
#else
    syscall(SYS_membarrier, 1 << 4, 0, 0);
    timeTakes("membarrier, once (* on x64)", ofAll, nothing);
    timeTakes("membarrier, twice (* on ARM64)", ofAll, ofAll);
#endif
    timeTakes("signal to the owner, twice", bySignal, bySignal);
    timeTakes("answer from the owner's loop", byPoll, nothing);
}
