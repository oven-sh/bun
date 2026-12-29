#include "config.h"
#include "JSStreamsRuntime.h"

#include "WebStreamsInternals.h"

#include "BunStandaloneTextSink.h"
#include "BunStreamSource.h"
#include "JSCrossRealmTransformState.h"
#include "JSAsyncIteratorSourceOperation.h"
#include "JSDirectStreamController.h"
#include "JSDirectStreamSource.h"
#include "JSOneShotDirectSink.h"
#include "JSReadableStreamIntoArrayOperation.h"
#include "JSPullIntoDescriptor.h"
#include "JSReadRequest.h"
#include "JSReadStreamIntoSinkOperation.h"
#include "JSStreamAlgorithmContexts.h"
#include "JSStreamPipeToOperation.h"
#include "JSStreamTeeState.h"
#include "WebCoreJSClientData.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/AsyncContextSwapScope.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSMicrotaskDispatcher.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/MicrotaskQueueInlines.h>
#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/SubspaceInlines.h>

namespace WebCore {

using namespace JSC;

JSStreamsRuntime* JSStreamsRuntime::from(JSGlobalObject* globalObject)
{
    return defaultGlobalObject(globalObject)->streamsRuntime();
}

#define WEB_STREAMS_DEFINE_JOB_TRAMPOLINE(name)                                                                  \
    JSC_DEFINE_HOST_FUNCTION(jsWebStreamsHandler_##name, (JSGlobalObject * globalObject, CallFrame * callFrame)) \
    {                                                                                                            \
        webStreamsJob_##name(globalObject, callFrame->argument(0), callFrame->argument(1));                      \
        return JSValue::encode(jsUndefined());                                                                   \
    }
FOR_EACH_WEB_STREAMS_JOB(WEB_STREAMS_DEFINE_JOB_TRAMPOLINE)
#undef WEB_STREAMS_DEFINE_JOB_TRAMPOLINE

// The profiler drops a sample that has no call frame.
static bool jobsNeedCallFrame(JSGlobalObject* globalObject)
{
#if ENABLE(SAMPLING_PROFILER)
    if (getVM(globalObject).samplingProfiler())
        return true;
#endif
    return globalObject->hasDebugger();
}

class StreamsJobDispatcher final : public MicrotaskDispatcher {
    WTF_DEPRECATED_MAKE_FAST_COMPACT_ALLOCATED(StreamsJobDispatcher);

public:
    StreamsJobDispatcher()
        : MicrotaskDispatcher(Type::None)
    {
    }

    bool isRunnable() const final { return true; }

    QueuedTaskResult run(QueuedTask& task) final
    {
        auto* globalObject = task.globalObject();
        if (auto runnability = globalObject->microtaskRunnability(); runnability != QueuedTaskResult::Executed) [[unlikely]]
            return runnability;

        auto& vm = getVM(globalObject);
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        if (JSValue asyncContext = task.arguments()[2]) {
            AsyncContextSwapScope asyncContextScope(vm, globalObject, asyncContext);
            runJob(globalObject, task);
        } else
            runJob(globalObject, task);
        if (auto* exception = scope.exception(); exception && scope.clearExceptionExceptTermination()) [[unlikely]]
            Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
        return QueuedTaskResult::Executed;
    }

private:
    static NEVER_INLINE void callHandler(JSGlobalObject* globalObject, const QueuedTask& task)
    {
        auto* handler = JSStreamsRuntime::from(globalObject)->handlerOf(static_cast<JSStreamsRuntime::Job>(task.payload()));
        MarkedArgumentBuffer arguments;
        arguments.append(task.arguments()[0]);
        arguments.append(task.arguments()[1]);
        ASSERT(!arguments.hasOverflowed());
        JSC::call(globalObject, handler, JSC::getCallData(handler), jsUndefined(), arguments);
    }

    static void runJob(JSGlobalObject* globalObject, const QueuedTask& task)
    {
        if (jobsNeedCallFrame(globalObject)) [[unlikely]]
            return callHandler(globalObject, task);
        switch (static_cast<JSStreamsRuntime::Job>(task.payload())) {
#define WEB_STREAMS_RUN_JOB(name)     \
    case JSStreamsRuntime::Job::name: \
        return webStreamsJob_##name(globalObject, task.arguments()[0], task.arguments()[1]);
            FOR_EACH_WEB_STREAMS_JOB(WEB_STREAMS_RUN_JOB)
#undef WEB_STREAMS_RUN_JOB
        }
    }
};

void JSStreamsRuntime::queueJob(JSGlobalObject* globalObject, Job job, JSValue value, JSValue context, JSValue asyncContext)
{
    auto& vm = getVM(globalObject);
    // A debugger identifies a microtask by its dispatcher, and a dispatcher belongs to one global object.
    if (jobsNeedCallFrame(globalObject) || globalObject != m_globalObject) [[unlikely]] {
        auto* handler = handlerOf(job);
        if (asyncContext)
            return vm.queueMicrotask(QueuedTask { nullptr, InternalMicrotask::BunPerformMicrotaskJob, 0, globalObject, handler, asyncContext, value, context });
        return Bun::WebStreams::queueStreamsMicrotask(globalObject, handler, value, context);
    }
    if (!m_jobDispatcher) [[unlikely]]
        m_jobDispatcher.set(vm, globalObject, JSMicrotaskDispatcher::create(vm, adoptRef(*new StreamsJobDispatcher), globalObject));
    vm.queueMicrotask(QueuedTask { m_jobDispatcher.get(), InternalMicrotask::Opaque, static_cast<uint8_t>(job), globalObject, value, context, asyncContext });
}

struct HandlerTableEntry {
    ASCIILiteral name;
    JSC::NativeFunction function;
};

#define WEB_STREAMS_HANDLER_TABLE_ENTRY(name) { #name ""_s, jsWebStreamsHandler_##name },
// clang-format off
static constexpr HandlerTableEntry handlerTable[] = {
    FOR_EACH_WEB_STREAMS_REACTION_HANDLER(WEB_STREAMS_HANDLER_TABLE_ENTRY)
    FOR_EACH_WEB_STREAMS_BOUND_HANDLER_TARGET(WEB_STREAMS_HANDLER_TABLE_ENTRY)
    FOR_EACH_WEB_STREAMS_METHOD_HANDLER(WEB_STREAMS_HANDLER_TABLE_ENTRY)
};
// clang-format on
#undef WEB_STREAMS_HANDLER_TABLE_ENTRY
static_assert(std::size(handlerTable) == static_cast<size_t>(JSStreamsRuntime::Handler::Count));

#define WEB_STREAMS_STRUCTURE_TABLE_ENTRY(memberName, ClassName) ClassName::createStructure,
static constexpr JSC::Structure* (*internalStructureTable[])(JSC::VM&, JSC::JSGlobalObject*, JSC::JSValue) = {
    FOR_EACH_WEB_STREAMS_INTERNAL_STRUCTURE(WEB_STREAMS_STRUCTURE_TABLE_ENTRY)
};
#undef WEB_STREAMS_STRUCTURE_TABLE_ENTRY
static_assert(std::size(internalStructureTable) == static_cast<size_t>(JSStreamsRuntime::InternalStructure::Count));

void JSStreamsRuntime::initialize(Zig::GlobalObject* globalObject)
{
    m_globalObject = globalObject;

    using HandlerProperty = JSC::LazyProperty<JSGlobalObject, JSC::JSFunction>;

    for (auto& handler : m_handlers) {
        handler.initLater([](const HandlerProperty::Initializer& init) {
            auto* self = JSStreamsRuntime::from(init.owner);
            size_t i = &init.property - self->m_handlers;
            ASSERT(i < std::size(self->m_handlers));
            auto& entry = handlerTable[i];
            init.set(JSFunction::create(init.vm, init.owner, 2, String(entry.name),
                entry.function, ImplementationVisibility::Private));
        });
    }

    // Spec: `%FooQueuingStrategy%.prototype.size` is ONE user-visible function object per realm.
    m_byteLengthQueuingStrategySizeFunction.initLater([](const HandlerProperty::Initializer& init) {
        init.set(JSFunction::create(init.vm, init.owner, 1, "size"_s,
            jsWebStreamsByteLengthQueuingStrategySize, ImplementationVisibility::Public));
    });
    m_countQueuingStrategySizeFunction.initLater([](const HandlerProperty::Initializer& init) {
        init.set(JSFunction::create(init.vm, init.owner, 0, "size"_s,
            jsWebStreamsCountQueuingStrategySize, ImplementationVisibility::Public));
    });

    for (auto& structure : m_internalStructures) {
        structure.initLater([](const JSC::LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
            auto* self = JSStreamsRuntime::from(init.owner);
            size_t i = &init.property - self->m_internalStructures;
            ASSERT(i < std::size(self->m_internalStructures));
            init.set(internalStructureTable[i](init.vm, init.owner, jsNull()));
        });
    }

    m_readManyResultStructure.initLater([](const JSC::LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
        auto* globalObject = init.owner;
        auto& vm = init.vm;
        auto* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), 3);
        JSC::PropertyOffset offset;
        structure = Structure::addPropertyTransition(vm, structure, JSC::Identifiers::valueAtom(), 0, offset);
        RELEASE_ASSERT(offset == readManyResultValueOffset);
        structure = Structure::addPropertyTransition(vm, structure, WebCore::builtinNames(vm).sizePublicName(), 0, offset);
        RELEASE_ASSERT(offset == readManyResultSizeOffset);
        structure = Structure::addPropertyTransition(vm, structure, JSC::Identifiers::doneAtom(), 0, offset);
        RELEASE_ASSERT(offset == readManyResultDoneOffset);
        init.set(structure);
    });
}

template<typename Visitor>
void JSStreamsRuntime::visit(Visitor& visitor)
{
    for (auto& handler : m_handlers)
        handler.visit(visitor);
    visitor.append(m_jobDispatcher);

    m_byteLengthQueuingStrategySizeFunction.visit(visitor);
    m_countQueuingStrategySizeFunction.visit(visitor);

    for (auto& structure : m_internalStructures)
        structure.visit(visitor);
    m_readManyResultStructure.visit(visitor);
}

template void JSStreamsRuntime::visit(JSC::AbstractSlotVisitor&);
template void JSStreamsRuntime::visit(JSC::SlotVisitor&);

JSFunction* JSStreamsRuntime::byteLengthQueuingStrategySizeFunction(const Zig::GlobalObject*)
{
    return m_byteLengthQueuingStrategySizeFunction.getInitializedOnMainThread(m_globalObject);
}

JSFunction* JSStreamsRuntime::countQueuingStrategySizeFunction(const Zig::GlobalObject*)
{
    return m_countQueuingStrategySizeFunction.getInitializedOnMainThread(m_globalObject);
}

#define WEB_STREAMS_DEFINE_STRUCTURE_ACCESSOR(memberName, ClassName)                                                                \
    Structure* JSStreamsRuntime::memberName(const Zig::GlobalObject*)                                                               \
    {                                                                                                                               \
        return m_internalStructures[static_cast<size_t>(InternalStructure::memberName)].getInitializedOnMainThread(m_globalObject); \
    }
FOR_EACH_WEB_STREAMS_INTERNAL_STRUCTURE(WEB_STREAMS_DEFINE_STRUCTURE_ACCESSOR)
#undef WEB_STREAMS_DEFINE_STRUCTURE_ACCESSOR

Structure* JSStreamsRuntime::readManyResultStructure(const Zig::GlobalObject*)
{
    return m_readManyResultStructure.getInitializedOnMainThread(m_globalObject);
}

} // namespace WebCore
