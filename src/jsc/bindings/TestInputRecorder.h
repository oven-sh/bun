#pragma once

#include <atomic>

// `bun test --reuse` (src/jsc/TestInputRecorder.rs). An `AtomicBool` on the Rust side, false unless a VM of
// this process records: a hook tests it before it builds a string or calls into Rust.
extern "C" std::atomic<bool> Bun__TestInputRecorder__enabled;
extern "C" void Bun__TestInputRecorder__mark(void* bunVM, const char* name);

namespace Bun::TestInputRecorder {

inline bool enabled()
{
    return Bun__TestInputRecorder__enabled.load(std::memory_order_relaxed);
}

} // namespace Bun::TestInputRecorder
