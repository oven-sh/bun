#pragma once

namespace JSC::Py {

// For a callback from a call that allows threads.
struct Attached {
    Attached() { thread ? resumeThread(thread) : void(), poolSize = pool.size; }
    ~Attached() { drainPool(poolSize), settle(), thread ? void(suspendThread()) : void(); }
    PyThread* thread { attachedThread() ? nullptr : ownThread() };
    unsigned poolSize;
};

struct Locker {
    Locker(Mutex& mutex) : mutex(mutex) { mutex.lock(-1, Mutex::IgnoreSignals); }
    ~Locker() { mutex.unlock(); }
    Mutex& mutex;
};

} // namespace JSC::Py
