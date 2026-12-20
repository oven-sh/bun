#include "NativePromiseContext.h"

#include "AsyncContextFrame.h"
#include "GeneratedDomContext.h"
#include "SharedNative.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSCellButterfly.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/Protect.h>
#include <wtf/Scope.h>

// Implemented in src/runtime/api/NativePromiseContext.rs. Switches on
// tag to release the ref on the right native type.
extern "C" void Bun__NativePromiseContext__destroy(void* ctx, uint8_t tag, JSC::EncodedJSValue cell);

namespace Bun {

namespace JSCastingHelpers = JSC::JSCastingHelpers;

const JSC::ClassInfo NativePromiseContext::s_info = {
    "NativePromiseContext"_s,
    nullptr,
    nullptr,
    nullptr,
    CREATE_METHOD_TABLE(NativePromiseContext)
};

NativePromiseContext* NativePromiseContext::create(JSC::VM& vm, JSC::Structure* structure, void* ctx, Tag tag, JSC::JSValue held)
{
    ASSERT(ctx);
    NativePromiseContext* cell = new (NotNull, JSC::allocateCell<NativePromiseContext>(vm))
        NativePromiseContext(vm, structure, ctx, tag);
    cell->finishCreation(vm);
    if (held)
        cell->m_held.set(vm, cell, held);
    return cell;
}

template<typename Visitor>
void NativePromiseContext::visitChildrenImpl(JSC::JSCell* cell, Visitor& visitor)
{
    auto* thisObject = static_cast<NativePromiseContext*>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_held);
}

DEFINE_VISIT_CHILDREN(NativePromiseContext);

NativePromiseContext::~NativePromiseContext()
{
    if (void* ctx = pointer()) {
        Bun__NativePromiseContext__destroy(ctx, static_cast<uint8_t>(tag()), JSC::JSValue::encode(this));
    }
}

void NativePromiseContext::destroy(JSC::JSCell* cell)
{
    static_cast<NativePromiseContext*>(cell)->~NativePromiseContext();
}

} // namespace Bun

extern "C" JSC::EncodedJSValue Bun__NativePromiseContext__create(Zig::GlobalObject* globalObject, void* ctx, uint8_t tag, JSC::EncodedJSValue held)
{
    auto& vm = JSC::getVM(globalObject);
    auto* cell = Bun::NativePromiseContext::create(
        vm,
        globalObject->NativePromiseContextStructure(),
        ctx,
        static_cast<Bun::NativePromiseContext::Tag>(tag),
        JSC::JSValue::decode(held));
    return JSC::JSValue::encode(cell);
}

extern "C" void* Bun__NativePromiseContext__take(JSC::EncodedJSValue encodedValue)
{
    auto* cell = uncheckedDowncast<Bun::NativePromiseContext>(JSC::JSValue::decode(encodedValue));
    return cell->take();
}

extern "C" JSC::EncodedJSValue Bun__NativePromiseContext__takeHeld(JSC::EncodedJSValue encodedValue)
{
    auto* cell = uncheckedDowncast<Bun::NativePromiseContext>(JSC::JSValue::decode(encodedValue));
    return JSC::JSValue::encode(cell->takeHeld());
}

namespace Bun::NativeReaction {

using namespace JSC;

enum Field : unsigned {
    OnFulfilled,
    OnRejected,
    Context,
    // Of the context on the root VM, and of the owner on any other.
    ThreadIdentifier,
    Result,
    NumberOfFields,
};

static JSValue run(JSGlobalObject* globalObject, JSCellButterfly* reaction, Field handler)
{
    MarkedArgumentBuffer arguments;
    arguments.append(reaction->get(Result));
    arguments.append(reaction->get(Context));
    return AsyncContextFrame::call(globalObject, reaction->get(handler), jsUndefined(), arguments);
}

static JSValue didSettle(JSGlobalObject* globalObject, CallFrame* callFrame, Field handler)
{
    auto& vm = getVM(globalObject);
    auto* reaction = uncheckedDowncast<JSCellButterfly>(callFrame->uncheckedArgument(1));
    VM& home = reaction->owningVM();
    uint64_t thread = reaction->get(ThreadIdentifier).asAnyInt();
    if (home.isThreadVM() ? Bindgen::isCurrentThread(vm, { home, thread }) : thread == defaultGlobalObject(globalObject)->scriptExecutionContext()->identifier()) {
        // As run(), without another entry into the VM.
        auto* function = uncheckedDowncast<JSFunction>(reaction->get(handler));
        if (WebCore::clientData(vm)->isStoppingOrStopped(vm) || isFromRetiredTestIsolationRealm(function)) [[unlikely]]
            return jsUndefined();
        callFrame->setArgument(1, reaction->get(Context));
        return JSValue::decode(function->nativeFunction()(globalObject, callFrame));
    }

    reaction->setIndex(vm, Result, callFrame->uncheckedArgument(0));
    reaction->setIndex(vm, handler, AsyncContextFrame::withAsyncContextIfNeeded(globalObject, reaction->get(handler)));
    // Unlike a Strong, this can be undone by either thread.
    gcProtect(reaction);
    auto unprotect = makeScopeExit([reaction] { gcUnprotect(reaction); });
    auto task = [globalObject, reaction, handler, unprotect = WTF::move(unprotect)](auto&...) {
        run(globalObject, reaction, handler);
    };
    if (home.isThreadVM())
        postToOwner({ home, thread }, WTF::move(task));
    else
        WebCore::ScriptExecutionContext::postTaskTo(static_cast<WebCore::ScriptExecutionContextIdentifier>(thread), WTF::move(task));
    return jsUndefined();
}

static JSC_DECLARE_HOST_FUNCTION(didFulfill);
JSC_DEFINE_HOST_FUNCTION(didFulfill, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(didSettle(globalObject, callFrame, OnFulfilled));
}

static JSC_DECLARE_HOST_FUNCTION(didReject);
JSC_DEFINE_HOST_FUNCTION(didReject, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(didSettle(globalObject, callFrame, OnRejected));
}

void add(Zig::GlobalObject* globalObject, JSPromise* promise, Handler onFulfilled, Handler onRejected, JSValue context)
{
    auto& vm = getVM(globalObject);
    auto* reaction = JSCellButterfly::create(vm, CopyOnWriteArrayWithContiguous, NumberOfFields);
    reaction->setIndex(vm, OnFulfilled, globalObject->thenable(onFulfilled));
    reaction->setIndex(vm, OnRejected, globalObject->thenable(onRejected));
    reaction->setIndex(vm, Context, context);
    reaction->setIndex(vm, ThreadIdentifier, jsNumber(vm.isThreadVM() ? Bindgen::becomeOwnerThatTakesTasks(vm) : defaultGlobalObject(globalObject)->scriptExecutionContext()->identifier()));
    promise->performPromiseThenWithContext(vm, globalObject, globalObject->thenable(didFulfill), globalObject->thenable(didReject), jsUndefined(), reaction);
}

} // namespace Bun::NativeReaction
