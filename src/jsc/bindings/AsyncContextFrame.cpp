#include "root.h"
#include "ZigGlobalObject.h"
#include "AsyncContextFrame.h"
#include "BunClientData.h"
#include "ModuleGraph.h"
#include <JavaScriptCore/InternalFieldTuple.h>

#if ASSERT_ENABLED
#include <JavaScriptCore/IntegrityInlines.h>
#endif

using namespace JSC;
using namespace WebCore;

const ClassInfo AsyncContextFrame::s_info = { "AsyncContextFrame"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(AsyncContextFrame) };

AsyncContextFrame* AsyncContextFrame::create(VM& vm, JSC::Structure* structure, JSValue callback, JSValue context)
{
    AsyncContextFrame* asyncContextData = new (NotNull, allocateCell<AsyncContextFrame>(vm)) AsyncContextFrame(vm, structure, callback, context);
    asyncContextData->finishCreation(vm);
    return asyncContextData;
}

AsyncContextFrame* AsyncContextFrame::create(JSGlobalObject* global, JSValue callback, JSValue context)
{
    auto& vm = global->vm();
    ASSERT(callback.isCallable());
    auto* structure = uncheckedDowncast<Zig::GlobalObject>(global)->AsyncContextFrameStructure();
    AsyncContextFrame* asyncContextData = new (NotNull, allocateCell<AsyncContextFrame>(vm)) AsyncContextFrame(vm, structure, callback, context);
    asyncContextData->finishCreation(vm);
    return asyncContextData;
}

JSC::Structure* AsyncContextFrame::createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    return Structure::create(vm, globalObject, jsNull(), TypeInfo(ObjectType, StructureFlags), info());
}

JSValue AsyncContextFrame::withAsyncContextIfNeeded(JSGlobalObject* globalObject, JSValue callback)
{
    JSValue context = globalObject->m_asyncContextData.get()->getInternalField(0);

    // If there is no async context, do not snapshot the callback.
    if (context.isUndefined()) {
        return callback;
    }

    // If already wrapped in an AsyncContextFrame, return as-is to avoid double-wrapping.
    if (dynamicDowncast<AsyncContextFrame>(callback)) {
        return callback;
    }

    // Construct a low-overhead wrapper
    auto& vm = JSC::getVM(globalObject);
    return AsyncContextFrame::create(
        vm,
        uncheckedDowncast<Zig::GlobalObject>(globalObject)->AsyncContextFrameStructure(),
        callback,
        context);
}

JSValue AsyncContextFrame::withGraphContextIfNeeded(JSGlobalObject* globalObject, JSValue callback)
{
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    JSObject* graphFrame = Bun::currentModuleGraphFrame(zigGlobalObject);
    if (!graphFrame || dynamicDowncast<AsyncContextFrame>(callback))
        return callback;
    return AsyncContextFrame::create(JSC::getVM(globalObject), zigGlobalObject->AsyncContextFrameStructure(), callback, graphFrame);
}

// Both contexts share the exception's one slot: a frame whose `callback` is what the engine put there.
void AsyncContextFrame::noteContextLeftBy(JSGlobalObject* globalObject, JSC::Exception* exception)
{
    auto& vm = globalObject->vm();
    if (vm.isTerminationException(exception))
        return;
    JSValue left = globalObject->m_asyncContextData->getInternalField(0);
    exception->setAsyncContext(vm, create(vm, defaultGlobalObject(globalObject)->AsyncContextFrameStructure(), contextOfFirstThrow(exception), left));
}

static AsyncContextFrame* contextsOf(JSC::Exception* exception)
{
    JSValue noted = exception->asyncContext();
    return noted ? dynamicDowncast<AsyncContextFrame>(noted) : nullptr;
}

// Where Node reports the exception: in the callback's context, out of every run() inside it. Empty if leave() did not see it.
extern "C" JSC::EncodedJSValue AsyncContextFrame__contextLeftBy(JSC::EncodedJSValue thrown)
{
    auto* exception = thrown ? dynamicDowncast<JSC::Exception>(JSValue::decode(thrown)) : nullptr;
    auto* contexts = exception ? contextsOf(exception) : nullptr;
    return JSValue::encode(contexts ? contexts->context.get() : JSValue());
}

JSValue AsyncContextFrame::contextOfFirstThrow(JSC::Exception* exception)
{
    auto* contexts = contextsOf(exception);
    return contexts ? contexts->callback.get() : exception->asyncContext();
}

static void setCurrentAsyncContext(JSGlobalObject* globalObject, JSValue asyncContext)
{
    globalObject->m_asyncContextData.get()->putInternalField(globalObject->vm(), 0, asyncContext);
    // A nested ModuleGraphContextScope records the context it restores on exit. Record ours too, or that entry goes stale.
    if (auto* zigGlobalObject = dynamicDowncast<Zig::GlobalObject>(globalObject))
        Bun::noteEnteredFromEventLoop(zigGlobalObject, asyncContext);
}

AsyncContextScope::AsyncContextScope(JSGlobalObject* globalObject, JSValue snapshot)
{
    if (!snapshot || snapshot.isUndefinedOrNull())
        return;
    m_globalObject = globalObject;
    m_previous = globalObject->m_asyncContextData.get()->getInternalField(0);
    if (snapshot != m_previous)
        setCurrentAsyncContext(globalObject, snapshot);
}

AsyncContextScope::~AsyncContextScope()
{
    if (m_globalObject)
        setCurrentAsyncContext(m_globalObject, m_previous);
}

template<typename Visitor>
void AsyncContextFrame::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<AsyncContextFrame>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->callback);
    visitor.append(thisObject->context);
}

DEFINE_VISIT_CHILDREN(AsyncContextFrame);

#if ASSERT_ENABLED
void auditEverything(JSGlobalObject* globalObject, JSValue value, JSValue thisValue, const ArgList& args)
{

    auto& vm = globalObject->vm();
    ASSERT_WITH_MESSAGE(!value.isEmpty(), "Value is JSValue.zero. This will cause a crash.");
    ASSERT_WITH_MESSAGE(value.isCell(), "AsyncContextFrame value is not a cell. This will cause a crash.");
    ASSERT_WITH_MESSAGE(!thisValue.isEmpty(), "This value is JSValue.zero. This will cause a crash.");
    JSC::Integrity::auditCellFully(vm, value.asCell());
    if (thisValue.isCell()) {
        JSC::Integrity::auditCellFully(vm, thisValue.asCell());
    }

    for (size_t i = 0; i < args.size(); i++) {
        ASSERT_WITH_MESSAGE(!args.at(i).isEmpty(), "arguments[%lu] is JSValue.zero. This will cause a crash.", i);
        if (args.at(i).isCell()) {
            JSC::Integrity::auditCellFully(vm, args.at(i).asCell());
        }
    }
}
#endif

extern "C" JSC::EncodedJSValue AsyncContextFrame__withAsyncContextIfNeeded(JSGlobalObject* globalObject, JSC::EncodedJSValue callback)
{
    return JSValue::encode(AsyncContextFrame::withAsyncContextIfNeeded(globalObject, JSValue::decode(callback)));
}

extern "C" JSC::EncodedJSValue AsyncContextFrame__withAsyncContext(JSGlobalObject* globalObject, JSC::EncodedJSValue callback)
{
    return JSValue::encode(AsyncContextFrame::create(globalObject, JSValue::decode(callback), globalObject->m_asyncContextData.get()->getInternalField(0)));
}

extern "C" JSC::EncodedJSValue AsyncContextFrame__withGraphContextIfNeeded(JSGlobalObject* globalObject, JSC::EncodedJSValue callback)
{
    return JSValue::encode(AsyncContextFrame::withGraphContextIfNeeded(globalObject, JSValue::decode(callback)));
}

// The function withAsyncContextIfNeeded() / withGraphContextIfNeeded() was given: what a getter hands back to script.
extern "C" JSC::EncodedJSValue AsyncContextFrame__callbackOf(JSC::EncodedJSValue stored)
{
    JSValue value = JSValue::decode(stored);
    if (auto* wrapper = dynamicDowncast<AsyncContextFrame>(value))
        return JSValue::encode(wrapper->callback.get());
    return stored;
}

extern "C" bool AsyncContextFrame__isOfStoppedGraph(JSGlobalObject* globalObject, JSC::EncodedJSValue stored)
{
    auto* wrapper = dynamicDowncast<AsyncContextFrame>(JSValue::decode(stored));
    return wrapper && Bun::shouldDropCallbackOfStoppedModuleGraph(defaultGlobalObject(globalObject), wrapper->context.get());
}

#define ASYNCCONTEXTFRAME_CALL_IMPL(...)                                                                                   \
    if (!functionObject.isCell())                                                                                          \
        return jsUndefined();                                                                                              \
    auto& vm = global->vm();                                                                                               \
    if (WebCore::clientData(vm)->isStoppingOrStopped(vm)) [[unlikely]]                                                     \
        return jsUndefined();                                                                                              \
    if (Bun::isFromRetiredTestIsolationRealm(functionObject)) [[unlikely]]                                                 \
        return jsUndefined();                                                                                              \
    JSValue restoreAsyncContext;                                                                                           \
    InternalFieldTuple* asyncContextData = nullptr;                                                                        \
    if (auto* wrapper = dynamicDowncast<AsyncContextFrame>(functionObject)) {                                              \
        if (Bun::shouldDropCallbackOfStoppedModuleGraph(defaultGlobalObject(global), wrapper->context.get())) [[unlikely]] \
            return jsUndefined();                                                                                          \
        functionObject = uncheckedDowncast<JSC::JSObject>(wrapper->callback.get());                                        \
        asyncContextData = global->m_asyncContextData.get();                                                               \
        restoreAsyncContext = asyncContextData->getInternalField(0);                                                       \
        asyncContextData->putInternalField(vm, 0, wrapper->context.get());                                                 \
    }                                                                                                                      \
    auto result = JSC::profiledCall(__VA_ARGS__);                                                                          \
    if (asyncContextData) {                                                                                                \
        AsyncContextFrame::leave(global, restoreAsyncContext);                                                             \
    }                                                                                                                      \
    return result;

JSValue AsyncContextFrame::call(JSGlobalObject* global, JSValue functionObject, JSValue thisValue, const ArgList& args)
{
#if ASSERT_ENABLED
    auditEverything(global, functionObject, thisValue, args);
#endif

    if (!global->isAsyncContextTrackingEnabled()) [[likely]] {
        if (WebCore::clientData(global->vm())->isStoppingOrStopped(global->vm()) || Bun::isFromRetiredTestIsolationRealm(functionObject)) [[unlikely]]
            return jsUndefined();
        return JSC::profiledCall(global, ProfilingReason::API, functionObject, JSC::getCallData(functionObject), thisValue, args);
    }

    ASYNCCONTEXTFRAME_CALL_IMPL(global, ProfilingReason::API, functionObject, JSC::getCallData(functionObject), thisValue, args);
}
JSValue AsyncContextFrame::profiledCall(JSGlobalObject* global, JSValue functionObject, JSValue thisValue, const ArgList& args)
{
    return AsyncContextFrame::call(global, functionObject, thisValue, args);
}
#undef ASYNCCONTEXTFRAME_CALL_IMPL
