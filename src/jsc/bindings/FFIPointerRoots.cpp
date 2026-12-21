#include "root.h"

#include "FFIPointerRoots.h"

#include <JavaScriptCore/AbstractSlotVisitorInlines.h>
#include <JavaScriptCore/CallFrameInlines.h>
#include <JavaScriptCore/Heap.h>
#include <JavaScriptCore/StackVisitor.h>
#include <JavaScriptCore/VM.h>
#include <JavaScriptCore/VMGroup.h>
#include <wtf/Threading.h>

namespace Bun {

FFIPointerRoots::FFIPointerRoots(JSC::VM& vm)
    : m_vm(vm)
    , m_stackOrigin(Thread::currentSingleton().stack().origin())
{
    m_vm.heap.addObserver(this);
}

FFIPointerRoots::~FFIPointerRoots()
{
    m_vm.heap.removeObserver(this);
}

// Not instrumented, because what is there now can be a red zone of a C++ frame.
SUPPRESS_ASAN static bool holdsFrameRecord(const void* address, const void* parentFrame, const void* returnPC)
{
    auto* record = static_cast<const JSC::CallerFrameAndPC*>(address);
    return removeReturnAddressSignature(record->returnPC) == returnPC && (!parentFrame || record->callerFrame == parentFrame);
}

SUPPRESS_ASAN static unsigned callSiteIndexIn(const void* frame)
{
    return static_cast<const JSC::CallFrame*>(frame)->unsafeCallSiteIndex().bits();
}

// Every frame that runs JavaScript is at this address or above. Null if that is not known.
const void* FFIPointerRoots::topOfJavaScriptStack() const
{
    // It is null or a poisoned value while code that cannot use it runs.
    const void* top = m_vm.topCallFrame;
    const void* origin = m_vm.isThreadVM() ? m_vm.stackPointerAtVMEntry() : m_stackOrigin;
    return top < origin ? top : nullptr;
}

// This can still say yes for a function that has returned: where nothing has written over its frame, where the same place
// calls the same function again, and where an optimizing compiler put the function into its caller.
bool FFIPointerRoots::isRunning(const Caller& caller, const void* top) const
{
    if (caller.isCompiled)
        return caller.frame >= top && holdsFrameRecord(caller.frame, nullptr, caller.returnPC);

    if (caller.parentFrame <= top)
        return false;
    if (caller.parentCallSiteIndex && callSiteIndexIn(caller.parentFrame) != *caller.parentCallSiteIndex)
        return false;
    if (caller.frame >= top && holdsFrameRecord(caller.frame, caller.parentFrame, caller.returnPC))
        return true;
    if (!top)
        return true;
    // The stack grows down, and the frame of a callee is next to that of its parent.
    auto* address = static_cast<const char*>(caller.parentFrame) - sizeof(JSC::CallerFrameAndPC);
    for (; address >= top; address -= sizeof(CPURegister)) {
        if (holdsFrameRecord(address, caller.parentFrame, caller.returnPC))
            return true;
    }
    return false;
}

FFIPointerRoots::Caller FFIPointerRoots::callerInBytecode(const JSC::CallFrame* frame, const void* callSite, JSC::EntryFrame* entryFrame)
{
    Caller caller { frame, frame->callerFrameOrEntryFrame(), frame->returnPCForInspection(), callSite, frame->callSiteAsRawBits() };
    auto* parent = frame->callerFrame();
    if (caller.parentFrame != entryFrame && !parent->isNativeCalleeFrame() && parent->codeBlock())
        caller.parentCallSiteIndex = parent->callSiteAsRawBits();
    return caller;
}

std::optional<FFIPointerRoots::Caller> FFIPointerRoots::callerOf(JSC::CallFrame* frameOfPtr) const
{
    auto* frame = frameOfPtr->callerFrame();
    if (!m_vm.hasCompiledCode()) [[likely]] {
        auto* entryFrame = m_vm.topEntryFrame;
        if (frameOfPtr->callerFrameOrEntryFrame() != entryFrame && !frame->isNativeCalleeFrame() && frame->codeBlock()) [[likely]]
            return callerInBytecode(frame, frameOfPtr->returnPCForInspection(), entryFrame);
        return callerByWalkingStack(frameOfPtr);
    }

    // Compiled code calls a host function through a stub. Walking the stack takes most of the time of `ptr()`. A function
    // has one size of frame, so a stub that was called from the same place and has its frame at the same address has the
    // same caller.
    for (size_t i = m_roots.size(); i-- && m_roots[i].caller.frame == m_roots.last().caller.frame;) {
        auto& caller = m_roots[i].caller;
        if (caller.stubFrame == frame && caller.callSite == frame->returnPCForInspection() && isRunning(caller, frameOfPtr))
            return caller;
    }
    return callerByWalkingStack(frameOfPtr);
}

// Of the functions on the stack, the innermost that is JavaScript. Native code can call `ptr()` too.
std::optional<FFIPointerRoots::Caller> FFIPointerRoots::callerByWalkingStack(JSC::CallFrame* frameOfPtr) const
{
    std::optional<Caller> caller;
    JSC::StackVisitor::visit(frameOfPtr, m_vm, [&](JSC::StackVisitor& visitor) {
        auto* frame = visitor->callFrame();
        if (visitor->isCompiledFrame()) {
            // The first word of a compiled frame need not be that of its parent.
            caller = Caller { frame, nullptr, frame->returnPCForInspection(), visitor->returnPC() };
            caller->isCompiled = true;
            auto* stubFrame = frameOfPtr->callerFrame();
            if (frame != stubFrame && caller->callSite == stubFrame->returnPCForInspection())
                caller->stubFrame = stubFrame;
            return WTF::IterationStatus::Done;
        }
        if (visitor->codeBlock()) {
            caller = callerInBytecode(frame, visitor->returnPC(), visitor->entryFrame());
            return WTF::IterationStatus::Done;
        }
        return WTF::IterationStatus::Continue;
    });
    return caller;
}

static uint64_t idOfCurrentThread(JSC::VM& vm)
{
    return vm.isThreadVM() ? vm.groupMember()->threadID : 0;
}

bool FFIPointerRoots::isSameEntry() const
{
    return m_vm.isEntered() && m_entryCount == m_vm.outermostEntryCount() && m_threadID == idOfCurrentThread(m_vm);
}

// No function runs on from one turn of the event loop to the next.
void FFIPointerRoots::clearUnlessSameEntry()
{
    if (isSameEntry())
        return;
    m_roots.clear();
    m_entryCount = m_vm.outermostEntryCount();
    m_threadID = idOfCurrentThread(m_vm);
}

void FFIPointerRoots::removeReturned()
{
    clearUnlessSameEntry();
    m_roots.removeAllMatching([this, top = topOfJavaScriptStack()](const Root& root) { return !isRunning(root.caller, top); });
}

bool FFIPointerRoots::currentThreadHasRoots()
{
    if (m_roots.isEmpty() || !isSameEntry())
        return false;
    // Removed, not skipped: a Thread without roots can come back on another stack.
    while (!m_roots.isEmpty() && !isRunning(m_roots.last().caller, topOfJavaScriptStack()))
        m_roots.removeLast();
    return !m_roots.isEmpty();
}

void FFIPointerRoots::setAside(const ScopedLambda<void(JSC::JSValue)>& keep, const ScopedLambda<void()>& function)
{
    removeReturned();
    auto roots = std::exchange(m_roots, {});
    for (auto& root : roots)
        keep(root.buffer);
    function();
    clearUnlessSameEntry();
    m_roots = WTF::move(roots);
}

void FFIPointerRoots::add(JSC::JSCell* buffer, JSC::CallFrame* frameOfPtr)
{
    clearUnlessSameEntry();
    while (!m_roots.isEmpty() && !isRunning(m_roots.last().caller, frameOfPtr))
        m_roots.removeLast();

    auto caller = callerOf(frameOfPtr);
    if (!caller)
        return;

    // A root of a deeper frame can be last: isRunning() can say yes for a function that has returned, and the frame that a
    // tail call replaced can have been deeper than the one that took its place.
    size_t end = m_roots.size();
    while (end && m_roots[end - 1].caller.frame < caller->frame)
        --end;
    for (size_t i = end; i-- && m_roots[i].caller.frame == caller->frame;) {
        auto& other = m_roots[i].caller;
        if (other.callSite == caller->callSite && other.callSiteIndex == caller->callSiteIndex) {
            // The caller too: this can be a later call of the function, from another place.
            m_roots[i] = { buffer, *caller };
            return;
        }
    }
    m_roots.insert(end, Root { buffer, *caller });
}

// The mutator is stopped, so its stack can be read from the collector's thread too.
void FFIPointerRoots::visitRoots(JSC::AbstractSlotVisitor& visitor)
{
    removeReturned();

    for (auto& root : m_roots)
        visitor.appendUnbarriered(root.buffer);
}

} // namespace Bun
