#pragma once

#include <atomic>
#include <cstddef>

struct BunString;

// `bun test --reuse` (src/jsc/TestInputRecorder.rs). An `AtomicBool` on the Rust side, false unless a VM of
// this process records: a hook tests it before it builds a string or calls into Rust.
extern "C" std::atomic<bool> Bun__TestInputRecorder__enabled;
extern "C" void Bun__TestInputRecorder__mark(void* bunVM, const char* name);
// The system's loader is about to be asked for the library at `path` (UTF-8): an input of the current file, or
// `mark` when the loader decides which file that is.
extern "C" void Bun__TestInputRecorder__ownLoad(void* bunVM, const char* path, size_t length, const char* mark);
extern "C" bool Bun__TestInputRecorder__recordsEnv(void* bunVM);
// `name` null: the variables were listed.
extern "C" void Bun__TestInputRecorder__env(void* bunVM, const BunString* name, bool wrote);
extern "C" void Bun__TestInputRecorder__envIsShared(void* bunVM);

namespace Bun::TestInputRecorder {

inline bool enabled()
{
    return Bun__TestInputRecorder__enabled.load(std::memory_order_relaxed);
}

// Whether `process.env` of this VM goes behind the proxy that reports its reads.
inline bool recordsEnv(void* bunVM)
{
    return enabled() && Bun__TestInputRecorder__recordsEnv(bunVM);
}

} // namespace Bun::TestInputRecorder
