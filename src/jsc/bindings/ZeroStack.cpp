#include "root.h"
#include "ZeroStack.h"

// ALWAYS_INLINE does not inline in a debug build, which would leave the caller's frame unzeroed.
template<size_t bytes>
static inline __attribute__((always_inline)) SUPPRESS_ASAN void zeroStack()
{
    volatile uintptr_t words[bytes / sizeof(uintptr_t)];
    for (auto& word : words)
        word = 0;
}

// sanitizeStack only clears below the frames that call it, and those have slots that they never write,
// like the argument home space on Windows x64. A cell's address left there keeps the cell alive.
extern "C" NEVER_INLINE SUPPRESS_ASAN void Bun__zeroStackBelow()
{
    // The frames down to the collector take 2.3 KB in a debug build.
    zeroStack<3584>();
}

extern "C" NEVER_INLINE SUPPRESS_ASAN void Bun__zeroStackForCompletion()
{
    // The frames from a job's completion down to the collector take 9.5 KB in a debug build.
    zeroStack<16 * 1024>();
}

extern "C" NEVER_INLINE SUPPRESS_ASAN void Bun__zeroStackForTestCommand()
{
    // The frame of TestCommand::exec takes 41 KB in a debug build.
    zeroStack<64 * 1024>();
}
