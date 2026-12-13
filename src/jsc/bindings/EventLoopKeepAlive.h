#pragma once

#include <wtf/Noncopyable.h>
#include <wtf/Threading.h>

extern "C" void Bun__eventLoop__setKeptAlive(bool);

extern "C" uint8_t Bun__generationOfProcess;

namespace Bun {

// Keeps the event loop of this thread's VM alive while it is active. An inactive one can be destroyed on any thread.
class EventLoopKeepAlive {
    WTF_MAKE_NONCOPYABLE(EventLoopKeepAlive);

public:
    EventLoopKeepAlive() = default;
    ~EventLoopKeepAlive() { setActive(false); }

    bool isActive() const { return m_activeIn == Bun__generationOfProcess; }
    void setActive(bool isActive)
    {
        if (this->isActive() == isActive)
            return;
#if ASSERT_ENABLED
        uint32_t thread = Thread::currentSingleton().sequence();
        ASSERT(isActive || m_thread == thread);
        m_thread = thread;
#endif
        m_activeIn = isActive ? Bun__generationOfProcess : 0;
        Bun__eventLoop__setKeptAlive(isActive);
    }

private:
    uint8_t m_activeIn { 0 };
#if ASSERT_ENABLED
    uint32_t m_thread { 0 };
#endif
};

}
