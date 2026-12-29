#include <root.h>
#include <JavaScriptCore/ArgList.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSGlobalObjectInlines.h>

// SUPPRESS_ASAN: MarkedArgumentBuffer's inline buffer (first 8 entries) relies on
// JSC's conservative stack scan to keep its values alive. ASAN's
// detect_stack_use_after_return relocates locals to a heap-backed fake stack that
// the conservative scan does not visit, so values stored only in the inline buffer
// get collected mid-callback. Suppressing ASAN here keeps `args` on the real stack.
extern "C" SUPPRESS_ASAN void MarkedArgumentBuffer__run(
    void* ctx,
    void (*callback)(void* ctx, void* buffer))
{
    JSC::MarkedArgumentBuffer args;
    callback(ctx, &args);
    // Most callbacks only root values in the buffer and never ask whether it has overflowed, and ~MarkedVector() asserts that a grown buffer was asked.
    args.overflowCheckNotNeeded();
}

extern "C" void MarkedArgumentBuffer__append(void* args, JSC::EncodedJSValue value)
{
    static_cast<JSC::MarkedArgumentBuffer*>(args)->append(JSC::JSValue::decode(value));
}

extern "C" size_t MarkedArgumentBuffer__size(void* args)
{
    return static_cast<JSC::MarkedArgumentBuffer*>(args)->size();
}

extern "C" JSC::EncodedJSValue MarkedArgumentBuffer__constructArray(void* ptr, JSC::JSGlobalObject* globalObject)
{
    auto& args = *static_cast<JSC::MarkedArgumentBuffer*>(ptr);
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    if (args.hasOverflowed()) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), args)));
}

extern "C" JSC::EncodedJSValue MarkedArgumentBuffer__constructArrayOfRange(void* ptr, JSC::JSGlobalObject* globalObject, size_t start, size_t end)
{
    auto& args = *static_cast<JSC::MarkedArgumentBuffer*>(ptr);
    RELEASE_ASSERT(start <= end && end <= args.size());
    return JSC::JSValue::encode(JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), args.begin() + start, end - start));
}
