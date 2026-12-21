#include "root.h"
#include "ZigGlobalObject.h"
#include "AsyncContextFrame.h"
#include "BunClientData.h"
#include "BunProcess.h"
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

static void setCurrentAsyncContext(JSGlobalObject* globalObject, JSValue asyncContext)
{
    globalObject->m_asyncContextData.get()->putInternalField(globalObject->vm(), 0, asyncContext);
    // A nested ModuleGraphContextScope records the context it restores on exit. Record ours too, or that entry goes stale.
    if (auto* zigGlobalObject = dynamicDowncast<Zig::GlobalObject>(globalObject))
        Bun::noteEnteredFromEventLoop(zigGlobalObject, asyncContext);
}

// For an object whose events run in the async context that it was made in. Without those of a Bun.ModuleGraph.
extern "C" EncodedJSValue Bun__AsyncContext__currentStores(JSGlobalObject* globalObject)
{
    JSValue context = globalObject->m_asyncContextData.get()->getInternalField(0);
    if (context.isUndefined()) [[likely]]
        return JSValue::encode(context);
    return JSValue::encode(Bun::asyncContextWithoutModuleGraphs(defaultGlobalObject(globalObject), context));
}

extern "C" EncodedJSValue Bun__AsyncContext__enter(JSGlobalObject* globalObject, EncodedJSValue snapshot)
{
    auto previous = JSValue::encode(globalObject->m_asyncContextData.get()->getInternalField(0));
    if (snapshot != previous)
        setCurrentAsyncContext(globalObject, JSValue::decode(snapshot));
    return previous;
}

extern "C" void Bun__AsyncContext__leave(JSGlobalObject* globalObject, EncodedJSValue previous)
{
    setCurrentAsyncContext(globalObject, JSValue::decode(previous));
}

AsyncContextScope::AsyncContextScope(JSGlobalObject* globalObject, JSValue snapshot)
{
    if (!snapshot || snapshot.isUndefinedOrNull())
        return;
    m_globalObject = globalObject;
    m_previous = JSValue::decode(Bun__AsyncContext__enter(globalObject, JSValue::encode(snapshot)));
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
        ASSERT_WITH_MESSAGE(!args.at(i).isEmpty(), "arguments[%zu] is JSValue.zero. This will cause a crash.", i);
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

static NEVER_INLINE JSC::EncodedJSValue stripStoresIfFrame(JSGlobalObject* globalObject, JSC::EncodedJSValue stored)
{
    auto* wrapper = dynamicDowncast<AsyncContextFrame>(JSValue::decode(stored));
    if (!wrapper)
        return stored;
    auto* global = defaultGlobalObject(globalObject);
    JSValue graphFrame = Bun::asyncContextWithoutStores(global, wrapper->context.get());
    if (graphFrame.isUndefined())
        return JSValue::encode(wrapper->callback.get());
    return JSValue::encode(AsyncContextFrame::create(global->vm(), global->AsyncContextFrameStructure(), wrapper->callback.get(), graphFrame));
}

extern "C" JSC::EncodedJSValue AsyncContextFrame__withoutStores(JSGlobalObject* globalObject, JSC::EncodedJSValue stored)
{
    JSValue value = JSValue::decode(stored);
    if (!value.isCell() || value.asCell()->type() == JSFunctionType || value.asCell()->type() == JSPromiseType) [[likely]]
        return stored;
    return stripStoresIfFrame(globalObject, stored);
}

extern "C" JSC::EncodedJSValue AsyncContextFrame__withCurrentStores(JSGlobalObject* globalObject, JSC::EncodedJSValue stored)
{
    auto* global = defaultGlobalObject(globalObject);
    JSValue callback = JSValue::decode(stored);
    JSValue context = globalObject->m_asyncContextData.get()->getInternalField(0);
    if (auto* wrapper = dynamicDowncast<AsyncContextFrame>(callback)) {
        if (wrapper->context.get() != Bun::asyncContextWithoutStores(global, context))
            return stored;
        callback = wrapper->callback.get();
    } else {
        context = Bun::asyncContextWithoutModuleGraphs(global, context);
    }
    if (context.isUndefined())
        return stored;
    return JSValue::encode(AsyncContextFrame::create(global->vm(), global->AsyncContextFrameStructure(), callback, context));
}

extern "C" bool AsyncContextFrame__isOfStoppedGraph(JSGlobalObject* globalObject, JSC::EncodedJSValue stored)
{
    auto* wrapper = dynamicDowncast<AsyncContextFrame>(JSValue::decode(stored));
    return wrapper && Bun::shouldDropCallbackOfStoppedModuleGraph(defaultGlobalObject(globalObject), wrapper->context.get());
}

void AsyncContextFrame::recordThrowContext(JSGlobalObject* globalObject)
{
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    auto* exception = globalObject->vm().exceptionForInspection();
    if (exception && zigGlobalObject->hasProcessObject())
        zigGlobalObject->processObject()->recordThrowAsyncContext(exception, globalObject->m_asyncContextData.get()->getInternalField(0));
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
        if (vm.exceptionForInspection()) [[unlikely]]                                                                      \
            recordThrowContext(global);                                                                                    \
        asyncContextData->putInternalField(vm, 0, restoreAsyncContext);                                                    \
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
