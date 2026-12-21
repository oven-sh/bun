#pragma once

#include "root.h"

#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/HeapObserver.h>
#include <wtf/Vector.h>

namespace Bun {

// The buffers whose address `ptr()` of bun:ffi returned to a function that is still running.
//
// The address is a number, so it does not keep its buffer alive. Optimized and compiled code drops a local after its
// last use, and then a collection between `ptr(buffer)` and the native call frees the memory that the call reads.
//
// A call of `ptr()` that runs again in the same frame, as in a loop, replaces the buffer it had. Each tier of the JIT has
// its own address for that call, so a loop that tiers up can hold one buffer for each tier.
class FFIPointerRoots final : public JSC::HeapObserver {
    WTF_MAKE_NONCOPYABLE(FFIPointerRoots);
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(FFIPointerRoots);

public:
    explicit FFIPointerRoots(JSC::VM&);
    ~FFIPointerRoots() final;

    void add(JSC::JSCell* buffer, JSC::CallFrame* frameOfPtr);

private:
    void willGarbageCollect() final {}
    void didGarbageCollect(JSC::CollectionScope) final {}
    void visitRoots(JSC::AbstractSlotVisitor&) final;

    // One call of `ptr()` in one frame. It has at most one root.
    struct Place {
        const void* callSite;
        const JSC::CallFrame* frame;
        unsigned callSiteIndex { 0 };

        bool operator==(const Place&) const = default;
        bool operator<(const Place& other) const
        {
            if (frame != other.frame)
                return frame > other.frame;
            if (callSite != other.callSite)
                return callSite < other.callSite;
            return callSiteIndex < other.callSiteIndex;
        }
    };

    // The function that called `ptr()`.
    struct Caller {
        const JSC::CallFrame* frame;
        // `frame` holds these two, the second one signed on some targets, for as long as the function runs. A tail call passes both on to the frame that takes its
        // place, which can be at another address.
        const void* parentFrame;
        const void* returnPC;
        // Where the function called `ptr()`.
        const void* callSite;
        unsigned callSiteIndex { 0 };
        // LLInt returns from every call to the same address. This tells the calls of one parent apart.
        std::optional<unsigned> parentCallSiteIndex {};
        bool isCompiled { false };
        // Below `frame`: that of the stub through which compiled code called `ptr()`.
        const JSC::CallFrame* stubFrame { nullptr };

        Place place() const { return { callSite, frame, callSiteIndex }; }
    };

    struct Root {
        JSC::JSCell* buffer;
        Caller caller;
    };

    void clearUnlessSameEntry();
    size_t indexFor(Place) const;
    std::optional<Caller> callerOf(JSC::CallFrame* frameOfPtr) const;
    std::optional<Caller> callerByWalkingStack(JSC::CallFrame* frameOfPtr) const;
    static Caller callerInBytecode(const JSC::CallFrame*, const void* callSite, JSC::EntryFrame*);
    const void* topOfJavaScriptStack() const;
    bool isRunning(const Caller&, const void* top) const;

    JSC::VM& m_vm;
    const void* m_stackOrigin;
    // Of the entry from the event loop during which `m_roots` was filled.
    uint64_t m_entryCount { 0 };
    // Sorted by place. The innermost function is last.
    Vector<Root> m_roots;
    // Only a hint: roots can have been removed since.
    size_t m_lastIndex { 0 };
};

} // namespace Bun
