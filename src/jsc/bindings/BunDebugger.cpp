#include "root.h"

#include "BunDebugger.h"
#include "BunCompiledModules.h"
#include "CodeGenerationFromStrings.h"
#include "EventLoopKeepAlive.h"
#include "RemovableFeatures.h"
#include "ZigGlobalObject.h"

#include <JavaScriptCore/InspectorFrontendChannel.h>
#include <JavaScriptCore/JSGlobalObjectDebuggable.h>
#include <JavaScriptCore/JSGlobalObjectDebugger.h>
#include <JavaScriptCore/Debugger.h>
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/Condition.h>
#include <wtf/NeverDestroyed.h>
#include "ScriptExecutionContext.h"
#include "debug-helpers.h"
#include "BunInjectedScriptHost.h"
#include "NodeCommandLine.h"
#include <JavaScriptCore/JSGlobalObjectInspectorController.h>
#include <JavaScriptCore/ConsoleClient.h>
#include <JavaScriptCore/ScriptArguments.h>
#include <wtf/JSONValues.h>

#include "BunString.h"
#include "NodeVM.h"
#include "WorkerMessagingProxy.h"
#include "vm/NodeVMRunTermination.h"
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/JSModuleRecord.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSWithScope.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/StrongInlines.h>
#include <wtf/text/StringToIntegerConversion.h>

#include "InspectorLifecycleAgent.h"
#include "InspectorTestReporterAgent.h"
#include "InspectorBunFrontendDevServerAgent.h"
#include "InspectorHTTPServerAgent.h"

namespace Bun {
using namespace JSC;
using namespace WebCore;

class InProcessInspectorChannel;
static InProcessInspectorChannel& inProcessInspectorChannel();
extern "C" void JSC__JSGlobalObject__queueMicrotaskCallback(Zig::GlobalObject*, void* ptr, void (*callback)(void*));
static void drainInProcessInspectorWhilePaused(Zig::GlobalObject*);
static void finishDeferredInProcessDetach(Zig::GlobalObject*);
static void ensureBunInspectorController(Zig::GlobalObject*);
extern "C" bool WebWorker__parentRequestedStop(void* bunVM);
extern "C" WebCore::WorkerMessagingProxy* WebWorker__getMessagingProxy(void* bunVM);
extern "C" BunString Debugger__mappingsOfLoadedModule(const BunString* path, BunString* source);

class BunInspectorConnection;

static WebCore::ScriptExecutionContext* debuggerScriptExecutionContext = nullptr;
static WTF::Lock inspectorConnectionsLock = WTF::Lock();
static WTF::HashMap<ScriptExecutionContextIdentifier, Vector<RefPtr<BunInspectorConnection>, 8>>* inspectorConnections = nullptr;

// Condition the inspected JS thread waits on inside runWhilePaused for debugger-thread
// messages or status changes (replaces a busy spin). Function-local static: no static init.
struct PausedWait {
    WTF::Lock lock;
    WTF::Condition condition;
};

static PausedWait& pausedWait()
{
    static PausedWait instance;
    return instance;
}

static thread_local bool waitingForConnection = false;
static thread_local bool bunControllerInstalled = false;
// Context whose inspector stopped taking new CDP clients, or 0 — bounds the exit wait.
// Node's InspectorIo::StopAcceptingNewConnections: https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
static std::atomic<uint32_t> notAcceptingConnectionsContext { 0 };
// True once connectFrontend has been called on the Bun controller; the exit path must
// then leak it (see Bun__InspectorConnection__disconnectAllOnExit) even if all sessions left.
static thread_local bool bunControllerHasEverConnected = false;
extern "C" void Debugger__didConnect();
extern "C" void Debugger__willWaitForDebugger(uint32_t scriptId);
extern "C" void Debugger__didWaitForDebugger(uint32_t scriptId);

static constexpr ScriptExecutionContextIdentifier mainThreadContext = 1;

// The last script that node:vm ran in a context of its own.
static thread_local SourceID lastScriptOfVMContext = 0;
static thread_local unsigned contextOfLastScript = 0;

static void sendToFrontends(JSC::JSGlobalObject* globalObject, ASCIILiteral method, Ref<JSON::Object>&& params)
{
    auto event = JSON::Object::create();
    event->setString("method"_s, method);
    event->setObject("params"_s, WTF::move(params));
    globalObject->inspectorController().frontendRouter().sendEvent(event->toJSONString());
}

static void reportVMContext(JSC::JSGlobalObject* globalObject, NodeVMGlobalObject* context)
{
    auto params = JSON::Object::create();
    params->setInteger("id"_s, context->inspectorIdentifier());
    params->setString("name"_s, context->nameForInspector());
    params->setString("origin"_s, context->originForInspector());
    sendToFrontends(globalObject, "Bun.contextCreated"_s, WTF::move(params));
}

static void collectVMContexts(VM& vm, MarkedArgumentBuffer& contexts)
{
    auto* space = WebCore::clientData(vm)->heapData().subspaces().m_subspaceForNodeVMGlobalObject;
    if (!space)
        return;
    HeapIterationScope iterationScope(vm.heap);
    space->forEachLiveCell([&](HeapCell* cell, HeapCell::Kind) {
        contexts.append(static_cast<JSCell*>(cell));
    });
}

NEVER_INLINE void inspectorDidCreateVMContext(NodeVMGlobalObject* context)
{
    BUN_REMOVABLE_DEFINITION(Inspector, inspectorDidCreateVMContext);
    if (!bunControllerHasEverConnected) [[likely]]
        return;
    auto* globalObject = defaultGlobalObject(context->vm());
    reportVMContext(globalObject, context);
    if (auto* debugger = globalObject->debugger())
        debugger->attach(context);
}

NEVER_INLINE void inspectorWillRunInVMContext(NodeVMGlobalObject* context, SourceID script)
{
    BUN_REMOVABLE_DEFINITION(Inspector, inspectorWillRunInVMContext);
    lastScriptOfVMContext = script;
    contextOfLastScript = context->inspectorIdentifier();
}

// From a destructor.
NEVER_INLINE void inspectorDidDestroyVMContext(VM& vm, unsigned identifier)
{
    BUN_REMOVABLE_DEFINITION(Inspector, inspectorDidDestroyVMContext);
    if (!bunControllerHasEverConnected) [[likely]]
        return;
    defaultGlobalObject(vm)->scriptExecutionContext()->postTask([identifier](ScriptExecutionContext& context) {
        auto params = JSON::Object::create();
        params->setInteger("id"_s, identifier);
        sendToFrontends(context.jsGlobalObject(), "Bun.contextDestroyed"_s, WTF::move(params));
    });
}

// --inspect-brk stops at the first statement that runs, which for a module is in the first of its dependencies.
extern "C" bool Debugger__takePauseOnNextModule();
std::atomic<bool> mayPauseOnNextModule { false };

extern "C" void BunDebugger__armPauseOnNextModule()
{
    mayPauseOnNextModule.store(true);
}

void inspectorWillEvaluateModule(JSC::JSGlobalObject* globalObject, JSValue record)
{
    auto* moduleRecord = dynamicDowncast<JSModuleRecord>(record);
    if (!moduleRecord || !Debugger__takePauseOnNextModule())
        return;
    auto* debugger = globalObject->debugger();
    if (debugger && moduleRecord->moduleKey() != "bun:main"_s)
        debugger->schedulePauseAtNextOpportunity();
}

extern "C" bool Debugger__takeBreakpointOnFirstLine();

NEVER_INLINE void inspectorWillRunEntryPointScript(JSC::JSGlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Inspector, inspectorWillRunEntryPointScript);
    if (Debugger__takeBreakpointOnFirstLine())
        globalObject->debugger()->schedulePauseAtNextOpportunity();
}

static thread_local unsigned pauseNumber = 0;

// Only the inspector runs this.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

// What the CDP adapter cannot learn from JSC's event.
static String completeEventForCDP(const String& message)
{
    static constexpr auto pausedPrefix = "{\"method\":\"Debugger.paused\",\"params\":{"_s;
    if (message.startsWith(pausedPrefix))
        return makeString(pausedPrefix, "\"pauseNumber\":"_s, pauseNumber, ',', StringView(message).substring(pausedPrefix.length()));
    if (!message.startsWith("{\"method\":\"Debugger.scriptParsed\""_s)) [[likely]]
        return message;
    auto event = JSON::Value::parseJSON(message)->asObject();
    auto params = event->getObject("params"_s);
    if (lastScriptOfVMContext && parseInteger<SourceID>(params->getString("scriptId"_s)) == lastScriptOfVMContext) {
        params->setInteger("executionContextId"_s, contextOfLastScript);
    } else if (params->getString("sourceMapURL"_s).isEmpty()) {
        // It was transpiled while no debugger was expected.
        String url = params->getString("url"_s);
        BunString path = Bun::toString(url);
        BunString source = BunStringEmpty;
        String mappings = OwnedString::adopt(Debugger__mappingsOfLoadedModule(&path, &source)).transferToWTFString();
        if (mappings.isEmpty())
            return message;
        params->setString("mappings"_s, mappings);
        params->setString("originalSource"_s, OwnedString::adopt(source).transferToWTFString());
    }
    return event->toJSONString();
}

// JSC reports them to the first frontend that enables the debugger only.
static void reportScriptsAgain(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    HashSet<Ref<JSC::SourceProvider>> providers;
    {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
            auto* function = isJSCellKind(kind) ? dynamicDowncast<JSFunction>(static_cast<JSCell*>(cell)) : nullptr;
            if (function && !function->isHostOrBuiltinFunction() && function->realm()->debugger() == globalObject->debugger())
                providers.add(*function->jsExecutable()->source().provider());
            return IterationStatus::Continue;
        });
    }
    for (auto& provider : providers) {
        String sourceURL = provider->sourceURLDirective();
        if (sourceURL.startsWith("__InjectedScript_"_s))
            continue;
        StringView text = provider->source();
        int startLine = provider->startPosition().m_line.zeroBasedInt();
        int startColumn = provider->startPosition().m_column.zeroBasedInt();
        int endLine = startLine;
        size_t lastLineStart = 0;
        for (size_t newline; (newline = text.find('\n', lastLineStart)) != notFound; lastLineStart = newline + 1)
            endLine++;
        auto params = JSON::Object::create();
        params->setString("scriptId"_s, String::number(provider->asID()));
        params->setString("url"_s, provider->sourceURL());
        params->setInteger("startLine"_s, startLine);
        params->setInteger("startColumn"_s, startColumn);
        params->setInteger("endLine"_s, endLine);
        params->setInteger("endColumn"_s, text.length() - lastLineStart + (lastLineStart ? 0 : startColumn));
        auto type = provider->sourceType();
        params->setString("scriptType"_s, type == SourceProviderSourceType::Module || type == SourceProviderSourceType::BunTranspiledModule ? "module"_s : "program"_s);
        params->setString("sourceURL"_s, sourceURL);
        params->setString("sourceMapURL"_s, provider->sourceMappingURLDirective());
        sendToFrontends(globalObject, "Debugger.scriptParsed"_s, WTF::move(params));
    }
}

// As with V8's CommandLineAPIScope, the global object has it while the expression runs.
static JSValue exposeRequireOfConsole(Zig::GlobalObject* globalObject, const String& message)
{
    auto& vm = JSC::getVM(globalObject);
    const auto& name = WebCore::builtinNames(vm).requirePublicName();
    if (!message.contains("\"includeCommandLineAPI\":true"_s) || !message.contains("require"_s) || globalObject->getDirect(vm, name) || !globalObject->isStructureExtensible())
        return {};
    auto* debugger = globalObject->debugger();
    bool suppressed = debugger && debugger->suppressAllPauses();
    if (debugger)
        debugger->setSuppressAllPauses(true);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue require = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalInspectorConsoleRequire);
    if (debugger)
        debugger->setSuppressAllPauses(suppressed);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return {};
    }
    globalObject->putDirect(vm, name, require, PropertyAttribute::DontEnum | 0);
    return require;
}

static constexpr auto nameOfEvaluation = "__bunInspectorEvaluation"_s;

// Runtime.evaluate and Runtime.callFunctionOn of JSC know one context. They get a call of a function that does the
// evaluation, and go on with the result. Returns false if it has answered.
static bool prepareEvaluation(Zig::GlobalObject* globalObject, String& message)
{
    auto& vm = JSC::getVM(globalObject);
    auto parsed = JSON::Value::parseJSON(message);
    auto request = parsed ? parsed->asObject() : nullptr;
    auto params = request ? request->getObject("params"_s) : nullptr;
    auto evaluation = params ? params->getObject("bunEvaluation"_s) : nullptr;
    if (!evaluation)
        return true;

    JSGlobalObject* realm = globalObject;
    if (auto contextId = evaluation->getDouble("contextId"_s)) {
        MarkedArgumentBuffer contexts;
        collectVMContexts(vm, contexts);
        realm = nullptr;
        for (size_t i = 0; i < contexts.size(); ++i) {
            if (auto* context = uncheckedDowncast<NodeVMGlobalObject>(contexts.at(i)); context->inspectorIdentifier() == *contextId)
                realm = context;
        }
    }
    if (!realm) {
        auto error = JSON::Object::create();
        error->setInteger("code"_s, -32000);
        error->setString("message"_s, "Cannot find context with specified id"_s);
        auto response = JSON::Object::create();
        response->setObject("error"_s, WTF::move(error));
        if (auto id = request->getValue("id"_s))
            response->setValue("id"_s, id.releaseNonNull());
        globalObject->inspectorController().frontendRouter().sendResponse(response->toJSONString());
        return false;
    }

    String declaration = params->getString("functionDeclaration"_s);
    String expression = declaration.isNull() ? params->getString("expression"_s) : makeString('(', declaration, ')');
    bool hasCommandLineAPI = params->getBoolean("includeCommandLineAPI"_s).value_or(false);
    auto* function = JSNativeStdFunction::create(vm, globalObject, 0, {}, [realm = Strong<JSGlobalObject>(vm, realm), expression, hasCommandLineAPI](JSGlobalObject* lexicalGlobalObject, CallFrame*) {
        auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        JSCell::deleteProperty(globalObject, globalObject, Identifier::fromString(globalObject->vm(), nameOfEvaluation));
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        auto* commandLineAPI = hasCommandLineAPI ? dynamicDowncast<JSWithScope>(globalObject->globalScopeExtension()) : nullptr;
        if (commandLineAPI)
            realm.get()->setGlobalScopeExtension(JSWithScope::create(globalObject->vm(), realm.get(), realm.get()->globalScope(), commandLineAPI->object()));
        NakedPtr<JSC::Exception> exception;
        JSValue result = JSC::evaluate(realm.get(), makeSource(expression, {}, SourceTaintedOrigin::Untainted), realm->globalThis(), exception);
        if (commandLineAPI)
            realm.get()->clearGlobalScopeExtension();
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        if (exception) {
            throwException(globalObject, scope, exception.get());
            return encodedJSValue();
        }
        return JSValue::encode(result);
    });
    globalObject->putDirect(vm, Identifier::fromString(vm, nameOfEvaluation), function, PropertyAttribute::DontEnum | 0);
    params->setString(declaration.isNull() ? "expression"_s : "functionDeclaration"_s, makeString(nameOfEvaluation, "()"_s));
    message = request->toJSONString();
    return true;
}

static void dispatchToInspector(Zig::GlobalObject* globalObject, String&& message)
{
    auto& vm = JSC::getVM(globalObject);
    JSValue requireOfConsole = Bun__pretendsToBeNode ? exposeRequireOfConsole(globalObject, message) : JSValue();
    auto hideRequireOfConsole = makeScopeExit([&] {
        const auto& name = WebCore::builtinNames(vm).requirePublicName();
        if (!requireOfConsole || globalObject->getDirect(vm, name) != requireOfConsole) [[likely]]
            return;
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSCell::deleteProperty(globalObject, globalObject, name);
        (void)scope.tryClearException();
    });
    bool hasEvaluation = message.contains("\"bunEvaluation\":"_s);
    if (hasEvaluation && !prepareEvaluation(globalObject, message))
        return;
    auto dropEvaluationThatDidNotRun = makeScopeExit([&] {
        if (!hasEvaluation) [[likely]]
            return;
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSCell::deleteProperty(globalObject, globalObject, Identifier::fromString(vm, nameOfEvaluation));
        (void)scope.tryClearException();
    });

    if (message == "Bun.reportContexts"_s) {
        MarkedArgumentBuffer contexts;
        collectVMContexts(vm, contexts);
        for (size_t i = 0; i < contexts.size(); ++i)
            reportVMContext(globalObject, uncheckedDowncast<NodeVMGlobalObject>(contexts.at(i)));
        return;
    }

    if (message == "Bun.reportConsoleCalls"_s) {
        auto* proxy = WebWorker__getMessagingProxy(globalObject->bunVM());
        if (!proxy || proxy->options().kind != WorkerOptions::Kind::Node)
            return;
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        BUN_LOAD_INTERNAL_MODULE(globalObject, InternalInspectorWorkerConsole, "node:inspector");
        (void)scope.tryClearException();
        return;
    }

    static constexpr auto agentPrefix = "Bun.agent:"_s;
    if (message.startsWith(agentPrefix)) {
        auto* debugger = globalObject->debugger();
        bool suppressed = debugger && debugger->suppressAllPauses();
        if (debugger)
            debugger->setSuppressAllPauses(true);
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSValue dispatch = BUN_REQUIRE_INTERNAL_MODULE(globalObject, InternalInspectorRemoteAgents, "node:inspector");
        if (!scope.exception()) {
            MarkedArgumentBuffer arguments;
            arguments.append(jsString(vm, message.substring(agentPrefix.length())));
            JSC::call(globalObject, dispatch, arguments, "dispatch is not a function"_s);
        }
        (void)scope.tryClearException();
        if (debugger)
            debugger->setSuppressAllPauses(suppressed);
        return;
    }

    static constexpr auto timeoutPrefix = "{\"timeout\":"_s;
    if (message.startsWith(timeoutPrefix)) {
        auto timeout = parseIntegerAllowingTrailingJunk<uint32_t>(StringView(message).substring(timeoutPrefix.length()));
        auto topScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        {
            auto scope = DECLARE_THROW_SCOPE(vm);
            NodeVMRunTermination termination(globalObject, Seconds::fromMilliseconds(timeout.value_or(0)), false);
            globalObject->inspectorDebuggable().dispatchMessageFromRemote(WTF::move(message));
            termination.finish(scope);
        }
        // The reply has said so.
        (void)topScope.tryClearException();
        return;
    }

    bool hadDebugger = globalObject->debugger();
    if (hadDebugger && message.endsWith("\"method\":\"Debugger.enable\"}"_s))
        reportScriptsAgain(globalObject);
    globalObject->inspectorDebuggable().dispatchMessageFromRemote(WTF::move(message));
    if (auto* debugger = globalObject->debugger(); debugger && !hadDebugger) {
        MarkedArgumentBuffer contexts;
        collectVMContexts(vm, contexts);
        for (size_t i = 0; i < contexts.size(); ++i) {
            auto* context = uncheckedDowncast<NodeVMGlobalObject>(contexts.at(i));
            if (!context->debugger())
                debugger->attach(context);
        }
    }
}

static NEVER_INLINE void registerTestReporterAgent(JSC::JSGlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Test, registerTestReporterAgent);
    globalObject->inspectorController().registerAlternateAgent(
        WTF::makeUniqueRef<Inspector::InspectorTestReporterAgent>(*globalObject));
}

static NEVER_INLINE void registerDevServerAgent(JSC::JSGlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Bundler, registerDevServerAgent);
    globalObject->inspectorController().registerAlternateAgent(
        WTF::makeUniqueRef<Inspector::InspectorBunFrontendDevServerAgent>(*globalObject));
}

static bool alternateAgentsRegistered = false;

static void registerBunAlternateAgents(JSC::JSGlobalObject* globalObject)
{
    if (!defaultGlobalObject(globalObject)->scriptExecutionContext()->isMainThread() || std::exchange(alternateAgentsRegistered, true))
        return;
    globalObject->inspectorController().registerAlternateAgent(
        WTF::makeUniqueRef<Inspector::InspectorLifecycleAgent>(*globalObject));
    if (!JSC::isFeatureRemoved(Bun::Feature::Test))
        registerTestReporterAgent(globalObject);
    if (!JSC::isFeatureRemoved(Bun::Feature::Bundler))
        registerDevServerAgent(globalObject);
    globalObject->inspectorController().registerAlternateAgent(
        WTF::makeUniqueRef<Inspector::InspectorHTTPServerAgent>(*globalObject));
}

class BunJSGlobalObjectDebuggable final : public JSC::JSGlobalObjectDebuggable {
public:
    using Base = JSC::JSGlobalObjectDebuggable;

    BunJSGlobalObjectDebuggable(JSC::JSGlobalObject& globalObject)
        : Base(globalObject)
    {
    }

    ~BunJSGlobalObjectDebuggable() final
    {
    }

    static Ref<BunJSGlobalObjectDebuggable> create(JSGlobalObject& globalObject)
    {
        return adoptRef(*new BunJSGlobalObjectDebuggable(globalObject));
    }

    void pauseWaitingForAutomaticInspection() override
    {
    }
    void unpauseForResolvedAutomaticInspection() override
    {
        if (waitingForConnection) {
            waitingForConnection = false;
            Debugger__didConnect();
        }
    }
};

enum class ConnectionStatus : int32_t {
    Pending = 0,
    Connected = 1,
    Disconnecting = 2,
    Disconnected = 3,
};

class BunInspectorConnection : public ThreadSafeRefCounted<BunInspectorConnection>, public Inspector::FrontendChannel {

public:
    BunInspectorConnection(ScriptExecutionContextIdentifier inspectedContext, bool shouldRefEventLoop)
        : Inspector::FrontendChannel()
        , scriptExecutionContextIdentifier(inspectedContext)
        , shouldRefEventLoop(shouldRefEventLoop)
    {
    }

    ~BunInspectorConnection()
    {
    }

    static Ref<BunInspectorConnection> create(ScriptExecutionContextIdentifier inspectedContext, bool shouldRefEventLoop)
    {
        return adoptRef(*new BunInspectorConnection(inspectedContext, shouldRefEventLoop));
    }

    ConnectionType connectionType() const override
    {
        return ConnectionType::Remote;
    }

    void doConnect(WebCore::ScriptExecutionContext& context)
    {
        // The debugger thread may have asked to disconnect since the caller looked.
        auto pending = ConnectionStatus::Pending;
        if (!this->status.compare_exchange_strong(pending, ConnectionStatus::Connected))
            return;
        this->globalObject = context.jsGlobalObject();
        ensureBunInspectorController(static_cast<Zig::GlobalObject*>(globalObject));
        this->keepAlive.setActive(this->shouldRefEventLoop);
        globalObject->setInspectable(true);
        auto& inspector = globalObject->inspectorDebuggable();
        inspector.setInspectable(true);

        registerBunAlternateAgents(globalObject);

        this->hasEverConnected = true;
        bunControllerHasEverConnected = true;
        globalObject->inspectorController().connectFrontend(*this, true, false); // waitingForConnection

        Inspector::JSGlobalObjectDebugger* debugger = reinterpret_cast<Inspector::JSGlobalObjectDebugger*>(globalObject->debugger());
        if (debugger) {
            debugger->runWhilePausedCallback = [](JSC::JSGlobalObject& globalObject, bool& isDoneProcessingEvents) -> void {
                BunInspectorConnection::runWhilePaused(globalObject, isDoneProcessingEvents);
            };
        }

        this->receiveMessagesOnInspectorThread(context, static_cast<Zig::GlobalObject*>(globalObject), false);
    }

    void connect()
    {
        switch (this->status) {
        case ConnectionStatus::Disconnected:
        case ConnectionStatus::Disconnecting: {
            return;
        }
        default: {
            break;
        }
        }

        notifyPausedThread();

        ScriptExecutionContext::ensureOnContextThread(scriptExecutionContextIdentifier, [connection = Ref { *this }](ScriptExecutionContext& context) {
            switch (connection->status) {
            case ConnectionStatus::Pending: {
                connection->doConnect(context);
                break;
            }
            default: {
                break;
            }
            }
        });
    }

    void disconnect()
    {
        notifyPausedThread();

        switch (this->status) {
        case ConnectionStatus::Disconnected: {
            return;
        }
        default: {
            break;
        }
        }

        ScriptExecutionContext::ensureOnContextThread(scriptExecutionContextIdentifier, [connection = Ref { *this }](ScriptExecutionContext& context) {
            connection->doDisconnect();
        });
    }

    void doDisconnect()
    {
        if (this->status == ConnectionStatus::Disconnected)
            return;

        this->status = ConnectionStatus::Disconnected;

        // Do not call .disconnect() if we never actually connected.
        if (this->hasEverConnected) {
            // The agents serve all frontends, and disconnect() disables them.
            auto& router = const_cast<Inspector::FrontendRouter&>(globalObject->inspectorController().frontendRouter());
            if (!this->hasEnabledAgent && router.frontendCount() > 1)
                router.disconnectFrontend(*this);
            else
                this->inspector().disconnect(*this);
            finishDeferredInProcessDetach(defaultGlobalObject(globalObject->vm()));
        }

        this->keepAlive.setActive(false);

        Locker<Lock> locker(inspectorConnectionsLock);
        if (inspectorConnections) {
            auto it = inspectorConnections->find(scriptExecutionContextIdentifier);
            if (it != inspectorConnections->end())
                it->value.removeFirstMatching([&](auto& c) { return c.get() == this; });
        }
    }

    JSC::JSGlobalObjectDebuggable& inspector()
    {
        return globalObject->inspectorDebuggable();
    }

    void sendMessageToFrontend(const String& message) override
    {
        if (message.length() == 0)
            return;

        this->sendMessageToDebuggerThread(isNodeCDP ? completeEventForCDP(message).isolatedCopy() : message.isolatedCopy());
    }

    static void runWhilePaused(JSGlobalObject& globalObject, bool& isDoneProcessingEvents)
    {
        Zig::GlobalObject* global = static_cast<Zig::GlobalObject*>(&globalObject);
        Debugger__takePauseOnNextModule();
        pauseNumber++;
        Vector<RefPtr<BunInspectorConnection>, 8> connections;
        {
            Locker<Lock> locker(inspectorConnectionsLock);
            connections.appendVector(inspectorConnections->get(global->scriptExecutionContext()->identifier()));
        }

        for (auto& connection : connections) {
            if (connection->status == ConnectionStatus::Pending) {
                connection->connect();
                continue;
            }

            if (connection->status != ConnectionStatus::Disconnected) {
                connection->receiveMessagesOnInspectorThread(*global->scriptExecutionContext(), global, true);
            }
        }

        while (!isDoneProcessingEvents) {
            // Drain the in-process session synchronously so its listeners can evaluateOnCallFrame while paused.
            // https://chromedevtools.github.io/devtools-protocol/tot/Debugger/#method-evaluateOnCallFrame
            drainInProcessInspectorWhilePaused(global);
            size_t closedCount = 0;
            size_t bystanderCount = 0;
            for (auto& connection : connections) {
                ConnectionStatus status = connection->status.load();
                if (status == ConnectionStatus::Disconnected || status == ConnectionStatus::Disconnecting) {
                    closedCount++;
                    continue;
                }
                connection->receiveMessagesOnInspectorThread(*global->scriptExecutionContext(), global, true);
                if (isDoneProcessingEvents)
                    break;
                bystanderCount += !connection->hasEnabledAgent;
            }

            if (isDoneProcessingEvents)
                break;

            if (closedCount + bystanderCount == connections.size() || WebWorker__parentRequestedStop(global->bunVM())) {
                if (global->debugger() && global->debugger()->isPaused()) {
                    global->debugger()->continueProgram();
                }
                break;
            }

            // Block until the debugger thread delivers a message or a connection drops;
            // the timeout is what notices that a worker is being terminated.
            {
                auto& wait = pausedWait();
                Locker<Lock> waitLocker(wait.lock);
                if (!isDoneProcessingEvents && !anyConnectionHasPendingWork(connections, closedCount)) {
                    wait.condition.waitFor(wait.lock, Seconds(0.1));
                }
            }
        }
    }

    // Blocks until a client says to run. As in Node, only inspector messages are handled meanwhile.
    static void waitForDebugger(Zig::GlobalObject* global)
    {
        auto& context = *global->scriptExecutionContext();
        auto currentConnections = [&] {
            Locker<Lock> locker(inspectorConnectionsLock);
            return inspectorConnections->get(context.identifier());
        };

        // A client can evaluate waitForDebugger() during this.
        if (std::exchange(waitingForConnection, true))
            return;
        Debugger__willWaitForDebugger(context.identifier());
        auto didWait = makeScopeExit([&] {
            waitingForConnection = false;
            Debugger__didWaitForDebugger(context.identifier());
        });
        // Nothing notifies a worker that it is being terminated.
        Seconds timeout = context.isMainThread() ? Seconds::infinity() : Seconds(0.1);

        while (true) {
            auto connections = currentConnections();
            for (auto& connection : connections) {
                // Read first: a client can send its last messages and close.
                bool isDisconnecting = connection->status == ConnectionStatus::Disconnecting;
                connection->receiveMessagesOnInspectorThread(context, global, true);
                if (isDisconnecting)
                    connection->doDisconnect();
            }

            if (!waitingForConnection || WebWorker__parentRequestedStop(global->bunVM()))
                return;

            auto& wait = pausedWait();
            Locker<Lock> waitLocker(wait.lock);
            if (connections == currentConnections() && !anyConnectionHasPendingWork(connections, 0))
                wait.condition.waitFor(wait.lock, timeout);
        }
    }

    static bool anyConnectionHasPendingWork(const Vector<RefPtr<BunInspectorConnection>, 8>& connections, size_t previousClosedCount)
    {
        size_t closedCount = 0;
        for (auto& connection : connections) {
            ConnectionStatus status = connection->status.load();
            if (status == ConnectionStatus::Disconnected || status == ConnectionStatus::Disconnecting) {
                closedCount++;
                continue;
            }

            Locker<Lock> locker(connection->jsThreadMessagesLock);
            if (!connection->jsThreadMessages.isEmpty())
                return true;
        }
        // Only a *change* in the closed count is pending work; otherwise one already-closed
        // connection among several would keep us from sleeping.
        return closedCount != previousClosedCount;
    }

    // Wake the inspected thread if it is blocked inside runWhilePaused.
    // Safe to call from any thread; cheap when nobody is waiting.
    static void notifyPausedThread()
    {
        auto& wait = pausedWait();
        Locker<Lock> locker(wait.lock);
        wait.condition.notifyAll();
    }

    void receiveMessagesOnInspectorThread(ScriptExecutionContext& context, Zig::GlobalObject* globalObject, bool connectIfNeeded)
    {
        // Connect before swapping the queue: doConnect re-enters this function, and connecting
        // after the swap would reorder the batch that arrived during connectFrontend ahead of it.
        if (connectIfNeeded && this->status == ConnectionStatus::Pending) {
            this->doConnect(context);
        }

        this->jsThreadMessageScheduledCount.store(0);
        WTF::Vector<WTF::String, 12> messages;

        {
            Locker<Lock> locker(jsThreadMessagesLock);
            this->jsThreadMessages.swap(messages);
        }

        Inspector::JSGlobalObjectDebugger* debugger = reinterpret_cast<Inspector::JSGlobalObjectDebugger*>(globalObject->debugger());

        // JSC's frontendInitialized() gates on m_isAutomaticInspection, which any disconnectFrontend() clears,
        // so resolve waitForDebugger directly on Inspector.initialized instead of relying on that path.
        // https://github.com/WebKit/WebKit/tree/main/Source/JavaScriptCore/inspector/protocol
        auto resolveWaitIfInitialized = [this](const WTF::String& message) {
            hasEnabledAgent = hasEnabledAgent || message.contains(".enable\""_s);
            if (waitingForConnection && message.contains("\"method\":\"Inspector.initialized\""_s)) {
                waitingForConnection = false;
                Debugger__didConnect();
            }
        };

        if (!debugger) {
            for (auto message : messages) {
                resolveWaitIfInitialized(message);
                dispatchToInspector(globalObject, WTF::move(message));

                if (!debugger) {
                    debugger = reinterpret_cast<Inspector::JSGlobalObjectDebugger*>(globalObject->debugger());
                    if (debugger) {
                        debugger->runWhilePausedCallback = [](JSC::JSGlobalObject& globalObject, bool& isDoneProcessingEvents) -> void {
                            runWhilePaused(globalObject, isDoneProcessingEvents);
                        };
                    }
                }
            }
        } else {
            for (auto message : messages) {
                resolveWaitIfInitialized(message);
                dispatchToInspector(globalObject, WTF::move(message));
            }
        }

        messages.clear();
    }

    void receiveMessagesOnDebuggerThread(ScriptExecutionContext& context, Zig::GlobalObject* debuggerGlobalObject)
    {
        debuggerThreadMessageScheduledCount.store(0);
        WTF::Vector<WTF::String, 12> messages;

        {
            Locker<Lock> locker(debuggerThreadMessagesLock);
            this->debuggerThreadMessages.swap(messages);
        }

        if (!jsBunDebuggerOnMessageFunction || messages.isEmpty())
            return;

        JSFunction* onMessageFn = uncheckedDowncast<JSFunction>(jsBunDebuggerOnMessageFunction.get());
        MarkedArgumentBuffer arguments;
        arguments.ensureCapacity(messages.size());
        auto& vm = debuggerGlobalObject->vm();

        for (auto& message : messages) {
            arguments.append(jsString(vm, message));
        }

        messages.clear();

        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSC::call(debuggerGlobalObject, onMessageFn, arguments, "BunInspectorConnection::receiveMessagesOnDebuggerThread - onMessageFn"_s);
        if (auto* exception = scope.exception(); exception && scope.tryClearException()) [[unlikely]]
            Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(debuggerGlobalObject, exception);
    }

    void sendMessageToDebuggerThread(WTF::String&& inputMessage)
    {
        {
            Locker<Lock> locker(debuggerThreadMessagesLock);
            debuggerThreadMessages.append(inputMessage);
        }

        if (this->debuggerThreadMessageScheduledCount++ != 0)
            return;
        auto task = [connection = Ref { *this }](ScriptExecutionContext& context) {
            connection->receiveMessagesOnDebuggerThread(context, static_cast<Zig::GlobalObject*>(context.jsGlobalObject()));
        };
        if (!frontendContextIdentifier) {
            debuggerScriptExecutionContext->postTaskConcurrently(WTF::move(task));
            return;
        }
        ScriptExecutionContext::postTaskTo(frontendContextIdentifier, WTF::move(task));
        Locker<Lock> locker(debuggerThreadMessagesLock);
        if (frontendToInterrupt)
            frontendToInterrupt->notifyNeedShellTimeoutCheck();
    }

    // The frontend's thread.
    void closeFrontend();

    void sendMessageToInspectorFromDebuggerThread(Vector<WTF::String, 12>&& inputMessages)
    {
        {
            Locker<Lock> locker(jsThreadMessagesLock);
            jsThreadMessages.appendVector(inputMessages);
        }

        notifyPausedThread();

        if (this->jsThreadMessageScheduledCount++ == 0) {
            ScriptExecutionContext::postTaskTo(scriptExecutionContextIdentifier, [connection = Ref { *this }](ScriptExecutionContext& context) {
                connection->receiveMessagesOnInspectorThread(context, static_cast<Zig::GlobalObject*>(context.jsGlobalObject()), true);
            });
        }
    }

    void sendMessageToInspectorFromDebuggerThread(const WTF::String& inputMessage)
    {
        {
            Locker<Lock> locker(jsThreadMessagesLock);
            jsThreadMessages.append(inputMessage);
        }

        notifyPausedThread();

        if (this->jsThreadMessageScheduledCount++ == 0) {
            ScriptExecutionContext::postTaskTo(scriptExecutionContextIdentifier, [connection = Ref { *this }](ScriptExecutionContext& context) {
                connection->receiveMessagesOnInspectorThread(context, static_cast<Zig::GlobalObject*>(context.jsGlobalObject()), true);
            });
        }
    }

    WTF::Vector<WTF::String, 12> debuggerThreadMessages;
    WTF::Lock debuggerThreadMessagesLock = WTF::Lock();
    std::atomic<uint32_t> debuggerThreadMessageScheduledCount { 0 };

    WTF::Vector<WTF::String, 12> jsThreadMessages;
    WTF::Lock jsThreadMessagesLock = WTF::Lock();
    std::atomic<uint32_t> jsThreadMessageScheduledCount { 0 };

    JSC::JSGlobalObject* globalObject { nullptr };
    // 0 for one that only hears of the workers that start.
    ScriptExecutionContextIdentifier scriptExecutionContextIdentifier;
    // 0 for the debugger thread.
    ScriptExecutionContextIdentifier frontendContextIdentifier { 0 };
    // Under debuggerThreadMessagesLock. It gets its messages at the next microtask checkpoint.
    JSC::VM* frontendToInterrupt { nullptr };
    JSC::Strong<JSC::Unknown> jsBunDebuggerOnMessageFunction {};

    std::atomic<ConnectionStatus> status = ConnectionStatus::Pending;

    const bool shouldRefEventLoop;
    // The inspected context's thread only. inspectorConnections holds the connection while it is active.
    EventLoopKeepAlive keepAlive;
    bool isNodeCDP = false;

    // Only real remote frontends join the exit handshake (in-process Session never delays exit).
    // Node's InspectorSession::preventShutdown: https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
    // Of one that hears of workers: they wait for the debugger as they start.
    std::atomic<bool> preventShutdown = false;

    bool hasEverConnected = false;
    bool hasEnabledAgent = false;
};

using Connections = Vector<Ref<BunInspectorConnection>>;

// Those whose frontend is a script of this thread.
static thread_local Connections* frontendsOfThisThread = nullptr;

struct InspectableWorker {
    ScriptExecutionContextIdentifier context;
    String title;
    String url;

    Ref<JSON::Object> toJSON(bool isWaiting) const
    {
        auto object = JSON::Object::create();
        object->setInteger("contextId"_s, context);
        object->setString("title"_s, title.isolatedCopy());
        object->setString("url"_s, url.isolatedCopy());
        object->setBoolean("waiting"_s, isWaiting);
        return object;
    }
};

// Under inspectorConnectionsLock.
struct WorkerRegistry {
    Vector<InspectableWorker> workers;
    Connections watchers;
};

static WorkerRegistry& workerRegistry()
{
    static NeverDestroyed<WorkerRegistry> registry;
    return registry;
}

static auto& ensureInspectorConnections()
{
    if (!inspectorConnections)
        inspectorConnections = new std::remove_pointer_t<decltype(inspectorConnections)>();
    return *inspectorConnections;
}

void BunInspectorConnection::closeFrontend()
{
    Ref protectedThis { *this };
    jsBunDebuggerOnMessageFunction.clear();
    auto isThis = [&](auto& connection) { return connection.ptr() == this; };
    if (frontendContextIdentifier) {
        frontendsOfThisThread->removeFirstMatching(isThis);
        Locker<Lock> locker(debuggerThreadMessagesLock);
        frontendToInterrupt = nullptr;
    }
    if (!scriptExecutionContextIdentifier) {
        Locker<Lock> locker(inspectorConnectionsLock);
        workerRegistry().watchers.removeFirstMatching(isThis);
        return;
    }
    for (auto open : { ConnectionStatus::Pending, ConnectionStatus::Connected }) {
        if (status.compare_exchange_strong(open, ConnectionStatus::Disconnecting))
            return disconnect();
    }
}

// In the middle of a script: it must not run another.
void interruptForInspectorMessages(VM& vm)
{
    JSC__JSGlobalObject__queueMicrotaskCallback(defaultGlobalObject(vm), &vm, [](void* vm) {
        if (!frontendsOfThisThread)
            return;
        auto* globalObject = defaultGlobalObject(*static_cast<VM*>(vm));
        for (auto& connection : Connections { *frontendsOfThisThread })
            connection->receiveMessagesOnDebuggerThread(*globalObject->scriptExecutionContext(), globalObject);
    });
}

JSC_DECLARE_HOST_FUNCTION(jsFunctionSend);
JSC_DECLARE_HOST_FUNCTION(jsFunctionDisconnect);

// Same-thread frontend for the in-process node:inspector Session: commands dispatch
// synchronously and replies/events are buffered back to JS in one batch.
// https://github.com/nodejs/node/blob/main/lib/inspector.js
class InProcessInspectorChannel final : public Inspector::FrontendChannel {
public:
    ConnectionType connectionType() const override
    {
        return ConnectionType::Local;
    }

    void sendMessageToFrontend(const String& message) override
    {
        if (message.length() == 0 || discarding)
            return;
        m_buffered.append(completeEventForCDP(message).isolatedCopy());
        // Messages produced outside a synchronous dispatch (scriptParsed, deferred awaitPromise)
        // would wait for the next command: wake JS with one microtask — an event-loop task would
        // lose the race with process exit. The pause loop delivers synchronously instead.
        if (!dispatchDepth && !inPauseLoop && !drainPosted && onMessages) {
            JSC::JSObject* callback = onMessages.get();
            if (!callback)
                return;
            drainPosted = true;
            JSC__JSGlobalObject__queueMicrotaskCallback(static_cast<Zig::GlobalObject*>(callback->globalObject()), this, [](void*) {
                auto& channel = inProcessInspectorChannel();
                channel.drainPosted = false;
                channel.drainSynchronously();
            });
        }
    }

    void drainSynchronously();
    void drainWhilePaused()
    {
        SetForScope isPaused(inPauseLoop, true);
        drainSynchronously();
    }

    Vector<String>& buffered() { return m_buffered; }
    void clear() { m_buffered.clear(); }

    bool connected = false;
    bool discarding = false;
    unsigned dispatchDepth = 0;
    bool drainPosted = false;
    bool inPauseLoop = false;
    // Weak: the callback is owned by the node:inspector module. A strong
    // process-lifetime root here would pin the whole realm at VM teardown.
    JSC::Weak<JSC::JSObject> onMessages;

private:
    Vector<String> m_buffered;
};

static JSC::EncodedJSValue takeBufferedInspectorMessages(JSC::JSGlobalObject* globalObject, InProcessInspectorChannel& channel)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto& buffered = channel.buffered();
    JSC::MarkedArgumentBuffer args;
    args.ensureCapacity(buffered.size());
    for (auto& reply : buffered) {
        args.append(jsString(vm, reply));
    }
    if (args.hasOverflowed()) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    channel.clear();
    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), args)));
}

static thread_local InProcessInspectorChannel* inProcessChannelOfThisThread = nullptr;

static InProcessInspectorChannel& inProcessInspectorChannel()
{
    if (!inProcessChannelOfThisThread)
        inProcessChannelOfThisThread = new InProcessInspectorChannel;
    return *inProcessChannelOfThisThread;
}

void InProcessInspectorChannel::drainSynchronously()
{
    JSC::JSObject* callback = onMessages.get();
    if (!callback || m_buffered.isEmpty())
        return;
    auto* globalObject = callback->globalObject();
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::MarkedArgumentBuffer arguments;
    JSC::call(globalObject, callback, arguments, "InProcessInspectorChannel::drainSynchronously - onMessages"_s);
    if (auto* exception = scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
    }
}

static void drainInProcessInspectorWhilePaused(Zig::GlobalObject* globalObject)
{
    inProcessInspectorChannel().drainWhilePaused();
    finishDeferredInProcessDetach(globalObject);
}

// Pause loop: defer to the remote connection loop when one is attached; otherwise deliver
// Debugger.paused synchronously then auto-continue (Node's same-thread Session semantics).
// https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
static void inProcessRunWhilePaused(JSC::JSGlobalObject& globalObject, bool& isDoneProcessingEvents)
{
    if (globalObject.inspectorController().frontendRouter().hasRemoteFrontend()) {
        BunInspectorConnection::runWhilePaused(globalObject, isDoneProcessingEvents);
        return;
    }
    pauseNumber++;
    inProcessInspectorChannel().drainWhilePaused();
    if (!isDoneProcessingEvents) {
        if (auto* debugger = globalObject.debugger())
            debugger->continueProgram();
        isDoneProcessingEvents = true;
    }
    finishDeferredInProcessDetach(static_cast<Zig::GlobalObject*>(&globalObject));
}

class JSBunInspectorConnection final : public JSC::JSDestructibleObject {
public:
    using Base = JSC::JSDestructibleObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static JSBunInspectorConnection* create(JSC::VM& vm, JSC::Structure* structure, RefPtr<BunInspectorConnection>&& connection)
    {
        JSBunInspectorConnection* ptr = new (NotNull, JSC::allocateCell<JSBunInspectorConnection>(vm)) JSBunInspectorConnection(vm, structure, WTF::move(connection));
        ptr->finishCreation(vm);
        return ptr;
    }

    static void destroy(JSCell* cell)
    {
        static_cast<JSBunInspectorConnection*>(cell)->~JSBunInspectorConnection();
    }

    DECLARE_EXPORT_INFO;
    template<typename, SubspaceAccess mode>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<JSBunInspectorConnection, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForBunInspectorConnection, m_subspaceForBunInspectorConnection));
    }
    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info(), JSC::NonArray);
    }

    BunInspectorConnection* connection()
    {
        return m_connection.get();
    }

private:
    JSBunInspectorConnection(JSC::VM& vm, JSC::Structure* structure, RefPtr<BunInspectorConnection>&& connection)
        : Base(vm, structure)
        , m_connection(WTF::move(connection))
    {
    }

    void finishCreation(JSC::VM& vm)
    {
        Base::finishCreation(vm);
    }

    RefPtr<BunInspectorConnection> m_connection;
};

JSC_DEFINE_HOST_FUNCTION(jsFunctionSend, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto* jsConnection = dynamicDowncast<JSBunInspectorConnection>(callFrame->thisValue());
    auto message = callFrame->uncheckedArgument(0);

    if (!jsConnection)
        return JSValue::encode(jsUndefined());

    if (message.isString()) {
        jsConnection->connection()->sendMessageToInspectorFromDebuggerThread(message.toWTFString(globalObject).isolatedCopy());
    } else if (message.isCell()) {
        auto* array = uncheckedDowncast<JSArray>(message.asCell());
        Vector<WTF::String, 12> messages;
        JSC::forEachInArrayLike(globalObject, array, [&](JSC::JSValue value) -> bool {
            messages.append(value.toWTFString(globalObject).isolatedCopy());
            return true;
        });
        jsConnection->connection()->sendMessageToInspectorFromDebuggerThread(WTF::move(messages));
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionDisconnect, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto* jsConnection = dynamicDowncast<JSBunInspectorConnection>(callFrame->thisValue());
    if (!jsConnection)
        return JSValue::encode(jsUndefined());

    jsConnection->connection()->closeFrontend();
    return JSValue::encode(jsUndefined());
}

const JSC::ClassInfo JSBunInspectorConnection::s_info = { "BunInspectorConnection"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSBunInspectorConnection) };

extern "C" unsigned int Bun__createJSDebugger(Zig::GlobalObject* globalObject)
{
    {
        Locker<Lock> locker(inspectorConnectionsLock);
        ensureInspectorConnections().add(globalObject->scriptExecutionContext()->identifier(), Vector<RefPtr<BunInspectorConnection>, 8>());
    }

    return static_cast<unsigned int>(globalObject->scriptExecutionContext()->identifier());
}

// Replaces JSGlobalObject::init()'s default controller/debuggable with Bun's (BunInjectedScriptHost +
// the unpauseForResolvedAutomaticInspection hook). Never recreate once installed: destroying a
// once-connected controller trips the CheckedPtr ordering bug (see Bun__InspectorConnection__disconnectAllOnExit).
static void ensureBunInspectorController(Zig::GlobalObject* globalObject)
{
    if (!bunControllerInstalled) {
        bunControllerInstalled = true;
        globalObject->m_inspectorController = makeUnique<Inspector::JSGlobalObjectInspectorController>(*globalObject, Bun::BunInjectedScriptHost::create());
        globalObject->m_inspectorDebuggable = BunJSGlobalObjectDebuggable::create(*globalObject);
        globalObject->m_inspectorDebuggable->init();
    }
}

extern "C" void Bun__ensureDebugger(ScriptExecutionContextIdentifier scriptId, bool pauseOnStart)
{

    auto* globalObject = ScriptExecutionContext::getScriptExecutionContext(scriptId)->jsGlobalObject();
    ensureBunInspectorController(static_cast<Zig::GlobalObject*>(globalObject));

    globalObject->setInspectable(true);

    auto& inspector = globalObject->inspectorDebuggable();
    inspector.setInspectable(true);

    Inspector::JSGlobalObjectDebugger* debugger = reinterpret_cast<Inspector::JSGlobalObjectDebugger*>(globalObject->debugger());
    if (debugger) {
        debugger->runWhilePausedCallback = [](JSC::JSGlobalObject& globalObject, bool& isDoneProcessingEvents) -> void {
            BunInspectorConnection::runWhilePaused(globalObject, isDoneProcessingEvents);
        };
    }
    if (pauseOnStart) {
        waitingForConnection = true;
    }
}

// Not inlined, here and below: each holds one guard, and link-time optimization would copy the guard into every caller. The link charges a guard to the built-ins that reach it.
extern "C" NEVER_INLINE void BunDebugger__willHotReload()
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    if (debuggerScriptExecutionContext == nullptr) {
        return;
    }

    debuggerScriptExecutionContext->postTaskConcurrently([](ScriptExecutionContext& context) {
        Locker<Lock> locker(inspectorConnectionsLock);
        for (auto& connections : *inspectorConnections) {
            for (auto& connection : connections.value) {
                connection->sendMessageToFrontend("{\"method\":\"Bun.canReload\"}"_s);
            }
        }
    });
    JSC_END_REMOVABLE_ENTRY_POINT
}

// inspector.waitForDebugger() — mirrors Node's NodeRuntime.waitingForDebugger (per-session enable).
// https://github.com/nodejs/node/tree/main/src/inspector
extern "C" void BunDebugger__notifyWaitingForDebugger(uint32_t scriptId)
{
    if (debuggerScriptExecutionContext == nullptr) {
        return;
    }

    debuggerScriptExecutionContext->postTaskConcurrently([scriptId](ScriptExecutionContext& context) {
        Locker<Lock> locker(inspectorConnectionsLock);
        for (auto& connection : inspectorConnections->get(static_cast<ScriptExecutionContextIdentifier>(scriptId))) {
            if (connection->isNodeCDP) {
                connection->sendMessageToFrontend("{\"method\":\"Bun.waitingForDebugger\"}"_s);
            }
        }
    });
}

// Sessions that take part in the exit handshake (CDP frontends only, not JSC-protocol ones).
// Node's Agent::WaitForDisconnect: https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
static void collectHandshakeSessions(ScriptExecutionContextIdentifier contextId, Vector<RefPtr<BunInspectorConnection>, 8>& out)
{
    out.shrink(0);
    Locker<Lock> locker(inspectorConnectionsLock);
    if (inspectorConnections == nullptr)
        return;
    for (auto& connection : inspectorConnections->get(contextId)) {
        if (!connection->isNodeCDP)
            continue;
        ConnectionStatus status = connection->status.load();
        if (status == ConnectionStatus::Disconnecting || status == ConnectionStatus::Disconnected)
            continue;
        out.append(connection);
    }
}

// Pumps inspector traffic only, never the event loop.
template<typename Predicate>
static void serveInspectorUntil(Zig::GlobalObject* globalObject, const Predicate& isDone)
{
    auto& context = *globalObject->scriptExecutionContext();
    Vector<RefPtr<BunInspectorConnection>, 8> sessions;
    for (;;) {
        collectHandshakeSessions(context.identifier(), sessions);
        for (auto& connection : sessions)
            connection->receiveMessagesOnInspectorThread(context, globalObject, true);
        if (isDone(sessions) || WebWorker__parentRequestedStop(globalObject->bunVM()))
            return;

        auto& wait = pausedWait();
        Locker<Lock> waitLocker(wait.lock);
        if (!BunInspectorConnection::anyConnectionHasPendingWork(sessions, 0))
            wait.condition.waitFor(wait.lock, Seconds(0.1));
    }
}

extern "C" void BunDebugger__waitForDebuggerToDisconnect(Zig::GlobalObject* globalObject)
{
    auto contextId = globalObject->scriptExecutionContext()->identifier();
    bool isMainThread = globalObject->scriptExecutionContext()->isMainThread();

    // Stop accepting first, then snapshot — the set must shrink monotonically (same benign
    // in-flight-upgrade race as Node: https://github.com/nodejs/node/blob/main/src/inspector_agent.cc).
    if (isMainThread) {
        notAcceptingConnectionsContext.store(contextId);
    } else {
        Locker<Lock> locker(inspectorConnectionsLock);
        workerRegistry().workers.removeFirstMatching([&](auto& worker) { return worker.context == contextId; });
    }

    Vector<RefPtr<BunInspectorConnection>, 8> sessions;
    collectHandshakeSessions(contextId, sessions);
    if (sessions.isEmpty())
        return;

    auto nonePreventsShutdown = [](auto& sessions) {
        return !sessions.containsIf([](auto& connection) { return connection->preventShutdown.load(); });
    };
    if (isMainThread && !nonePreventsShutdown(sessions)) {
        fputs("Waiting for the debugger to disconnect...\n", stderr);
        fflush(stderr);
    }

    for (auto& connection : sessions)
        connection->sendMessageToFrontend("{\"method\":\"Bun.waitingForDisconnect\"}"_s);

    // No deadline, as in Node's Agent::WaitForDisconnect.
    serveInspectorUntil(globalObject, nonePreventsShutdown);
}

// `WorkerStart` in Debugger.rs
enum class WorkerStart : uint8_t {
    Unobserved,
    Observed,
    Waits,
    WaitsAndBreaks,
};

extern "C" WorkerStart BunDebugger__howWorkerStarts(Zig::GlobalObject* globalObject)
{
    if (!Bun::isDebuggerAdmitted())
        return WorkerStart::Unobserved;
    auto start = WorkerStart::Unobserved;
    auto& options = WebWorker__getMessagingProxy(globalObject->bunVM())->options();
    if (options.execArgv) {
        for (auto& argument : *options.execArgv) {
            StringView name = StringView(argument).left(argument.find('='));
            if (name == "--inspect-brk"_s || name == "--inspect-wait"_s)
                start = WorkerStart::Waits;
        }
    }
    Locker<Lock> locker(inspectorConnectionsLock);
    for (auto& watcher : workerRegistry().watchers)
        start = std::max(start, watcher->preventShutdown ? WorkerStart::WaitsAndBreaks : WorkerStart::Observed);
    return options.evalMode ? std::min(start, WorkerStart::Waits) : start;
}

extern "C" void BunDebugger__workerStarts(Zig::GlobalObject* globalObject, const BunString* path, bool waits)
{
    auto& options = WebWorker__getMessagingProxy(globalObject->bunVM())->options();
    auto contextId = globalObject->scriptExecutionContext()->identifier();
    String pathString = path->toWTFString();
    InspectableWorker worker {
        contextId,
        makeString("[worker "_s, contextId - 1, ']', options.name.isEmpty() ? ""_s : " "_s, StringView(options.name)),
        options.evalMode ? emptyString() : pathString.startsWith("data:"_s) ? pathString.isolatedCopy()
                                                                            : URL::fileURLWithFileSystemPath(pathString).string().isolatedCopy(),
    };
    waitingForConnection = waits;
    {
        Locker<Lock> locker(inspectorConnectionsLock);
        ensureInspectorConnections().add(contextId, Vector<RefPtr<BunInspectorConnection>, 8>());
        for (auto& watcher : workerRegistry().watchers)
            watcher->sendMessageToFrontend(worker.toJSON(waits)->toJSONString());
        workerRegistry().workers.append(WTF::move(worker));
    }
    if (waits)
        serveInspectorUntil(globalObject, [](auto&) { return !waitingForConnection; });
}

static JSValue wrapConnection(JSGlobalObject* globalObject, Ref<BunInspectorConnection>&& connection)
{
    auto& vm = JSC::getVM(globalObject);
    return JSBunInspectorConnection::create(vm, JSBunInspectorConnection::createStructure(vm, globalObject, globalObject->objectPrototype()), WTF::move(connection));
}

static Ref<BunInspectorConnection> createConnectionFromThisThread(JSGlobalObject* globalObject, ScriptExecutionContextIdentifier inspectedContext, JSValue onMessage)
{
    auto connection = BunInspectorConnection::create(inspectedContext, false);
    connection->jsBunDebuggerOnMessageFunction = { JSC::getVM(globalObject), onMessage };
    connection->isNodeCDP = true;
    auto* context = defaultGlobalObject(globalObject)->scriptExecutionContext();
    if (context != debuggerScriptExecutionContext) {
        connection->frontendContextIdentifier = context->identifier();
        if (!frontendsOfThisThread)
            frontendsOfThisThread = new Connections;
        frontendsOfThisThread->append(connection);
    }
    return connection;
}

// (contextId, onMessage): undefined if that thread is gone.
JSC_DEFINE_HOST_FUNCTION(jsFunctionConnectToThread, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    ScriptExecutionContextIdentifier inspectedContext = callFrame->uncheckedArgument(0).asUInt32AsAnyInt();
    auto connection = createConnectionFromThisThread(globalObject, inspectedContext, callFrame->uncheckedArgument(1));
    bool isThere = inspectedContext == mainThreadContext;
    if (isThere)
        connection->frontendToInterrupt = &JSC::getVM(globalObject);
    {
        Locker<Lock> locker(inspectorConnectionsLock);
        auto& connections = ensureInspectorConnections();
        isThere = isThere || connections.contains(inspectedContext);
        if (isThere)
            connections.add(inspectedContext, Vector<RefPtr<BunInspectorConnection>, 8>()).iterator->value.append(connection.ptr());
    }
    if (!isThere) {
        connection->closeFrontend();
        return JSValue::encode(jsUndefined());
    }
    connection->connect();
    return JSValue::encode(wrapConnection(globalObject, WTF::move(connection)));
}

// (onWorker): [the watcher, the workers that are running as JSON]
JSC_DEFINE_HOST_FUNCTION(jsFunctionWatchWorkers, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto watcher = createConnectionFromThisThread(globalObject, 0, callFrame->uncheckedArgument(0));
    auto running = JSON::Array::create();
    {
        Locker<Lock> locker(inspectorConnectionsLock);
        workerRegistry().watchers.append(watcher);
        for (auto& worker : workerRegistry().workers)
            running->pushObject(worker.toJSON(false));
    }
    MarkedArgumentBuffer result;
    result.append(wrapConnection(globalObject, WTF::move(watcher)));
    result.append(jsString(vm, running->toJSONString()));
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), result)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetIsWaitedFor, (JSGlobalObject*, CallFrame* callFrame))
{
    uncheckedDowncast<JSBunInspectorConnection>(callFrame->thisValue())->connection()->preventShutdown = callFrame->uncheckedArgument(0).asBoolean();
    return JSValue::encode(jsUndefined());
}

// JSC sends every reply to every frontend. See the ranges in internal/debugger.ts.
JSC_DEFINE_HOST_FUNCTION(jsFunctionAllocateBackendId, (JSGlobalObject*, CallFrame*))
{
    static std::atomic<uint32_t> next { 0 };
    return JSValue::encode(jsNumber(2'000'000'001 + next++ % 100'000'000));
}

// (url, data): a string stores, null erases, undefined reads.
JSC_DEFINE_HOST_FUNCTION(jsFunctionNetworkResource, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    static Lock lock;
    static NeverDestroyed<HashMap<String, String>> resources;
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String url = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue dataValue = callFrame->argument(1);
    String data = dataValue.isString() ? dataValue.toWTFString(globalObject) : String();
    RETURN_IF_EXCEPTION(scope, {});

    Locker locker { lock };
    if (dataValue.isUndefined())
        return JSValue::encode(jsString(vm, resources->get(url).isolatedCopy()));
    if (dataValue.isNull())
        resources->remove(url);
    else
        resources->set(url.isolatedCopy(), data.isolatedCopy());
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionCreateConnection, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* debuggerGlobalObject = dynamicDowncast<Zig::GlobalObject>(globalObject);
    if (!debuggerGlobalObject)
        return JSValue::encode(jsUndefined());

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    ScriptExecutionContextIdentifier targetContext = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    bool shouldRef = !callFrame->argument(1).toBoolean(globalObject);
    JSFunction* onMessageFn = uncheckedDowncast<JSFunction>(callFrame->argument(2).toObject(globalObject));
    RETURN_IF_EXCEPTION(scope, {});

    bool isNodeCDP = callFrame->argument(3).toBoolean(globalObject);
    bool preventShutdown = callFrame->argument(4).toBoolean(globalObject);

    auto connection = BunInspectorConnection::create(targetContext, shouldRef);

    // Fill isNodeCDP/preventShutdown before publishing: the exit handshake reads them under
    // inspectorConnectionsLock, and a half-initialized entry would be skipped by the snapshot.
    connection->jsBunDebuggerOnMessageFunction = { vm, onMessageFn };
    connection->isNodeCDP = isNodeCDP;
    connection->preventShutdown = preventShutdown;

    {
        Locker<Lock> locker(inspectorConnectionsLock);
        if (auto it = inspectorConnections->find(targetContext); it != inspectorConnections->end())
            it->value.append(connection.ptr());
    }
    connection->connect();

    return JSValue::encode(wrapConnection(globalObject, WTF::move(connection)));
}

// State shared between the main thread (node:inspector's open()/close()) and
// the debugger thread, which reports the listening WebSocket URL (or a startup
// error) and registers a callback that shuts the server down again.
struct NodeInspectorState : ThreadSafeRefCounted<NodeInspectorState> {
    WTF::Lock lock;
    WTF::Condition condition;
    WTF::String url;
    WTF::String error;
    bool serverStarted { false };
    // Owned by the debugger thread's VM.
    JSC::Strong<JSC::Unknown> controlCallback {};
};

static WTF::Lock nodeInspectorStatesLock;
static auto& nodeInspectorStates()
{
    // NeverDestroyed: the debugger thread and its VM outlive main(), so
    // ~Strong() at exit() would touch a live foreign HandleSet without JSLock.
    static NeverDestroyed<HashMap<ScriptExecutionContextIdentifier, Ref<NodeInspectorState>>> states;
    return states.get();
}

static Ref<NodeInspectorState> nodeInspectorState(ScriptExecutionContextIdentifier context)
{
    Locker<Lock> locker(nodeInspectorStatesLock);
    return nodeInspectorStates().ensure(context, [] { return adoptRef(*new NodeInspectorState); }).iterator->value;
}

static ScriptExecutionContextIdentifier threadContextOf(JSGlobalObject* globalObject)
{
    auto* context = defaultGlobalObject(globalObject)->scriptExecutionContext();
    return context->isMainThread() ? mainThreadContext : context->identifier();
}

extern "C" void Bun__setProcessDebugPort(uint16_t port);

// Called by internal/debugger.ts on the debugger thread once the node:inspector
// server of a context is listening (context, url, controlCallback) or failed to start (context, "", undefined, error).
JSC_DECLARE_HOST_FUNCTION(jsFunctionReportNodeInspectorServerStarted);
JSC_DEFINE_HOST_FUNCTION(jsFunctionReportNodeInspectorServerStarted, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    ScriptExecutionContextIdentifier context = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String url = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue controlCallbackValue = callFrame->argument(2);
    String error = callFrame->argument(3).isUndefined() ? String() : callFrame->argument(3).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // Node resolves process.debugPort to the bound port once the inspector
    // server is listening; mirror that for the CLI-started server (the
    // inspector.open() path assigns process.debugPort from JS instead).
    if (!url.isEmpty() && context == mainThreadContext) {
        if (auto port = WTF::URL(url).port())
            Bun__setProcessDebugPort(*port);
    }

    Ref protectedState = nodeInspectorState(context);
    auto& state = protectedState.get();
    {
        Locker<Lock> locker(state.lock);
        state.url = url.isolatedCopy();
        state.error = error.isolatedCopy();
        if (controlCallbackValue.isCallable()) {
            state.controlCallback = { vm, controlCallbackValue };
        }
        state.serverStarted = true;
        state.condition.notifyAll();
    }

    return JSValue::encode(jsUndefined());
}

extern "C" bool BunDebugger__didFailToListen()
{
    Ref state = nodeInspectorState(mainThreadContext);
    Locker<Lock> locker(state->lock);
    return state->serverStarted && !state->error.isEmpty();
}

extern "C" bool Debugger__startNodeInspectorServer(BunString* url);
extern "C" void Debugger__abandonNodeInspectorWait();
extern "C" void Debugger__clearDebugEnd();

// Posts a control message to the node-inspector server's debugger thread
// without checking whether the server is currently listening (the reopen path
// runs while it is closed).
static bool postNodeInspectorControlMessage(NodeInspectorState& state, const String& message)
{
    if (!debuggerScriptExecutionContext)
        return false;

    debuggerScriptExecutionContext->postTaskConcurrently([state = Ref { state }, message = message.isolatedCopy()](ScriptExecutionContext& context) {
        JSC::JSValue controlCallback;
        {
            Locker<Lock> locker(state->lock);
            controlCallback = state->controlCallback.get();
        }
        if (!controlCallback || !controlCallback.isCallable())
            return;
        auto* globalObject = context.jsGlobalObject();
        auto& vm = globalObject->vm();
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        MarkedArgumentBuffer arguments;
        arguments.append(jsString(vm, message));
        JSC::call(globalObject, controlCallback.getObject(), arguments, "postNodeInspectorControlMessage - controlCallback"_s);
        // Top of stack on the debugger thread: report an escaping exception now or it
        // stays pending for whatever runs next on this VM.
        if (auto* exception = scope.exception()) [[unlikely]] {
            (void)scope.tryClearException();
            Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
            RETURN_IF_EXCEPTION(scope, );
        }
    });

    return true;
}

static void acceptConnectionsAgain(JSGlobalObject* globalObject)
{
    if (threadContextOf(globalObject) == mainThreadContext)
        notAcceptingConnectionsContext.store(0);
}

static void closeServerOfWorker(ScriptExecutionContextIdentifier context)
{
    RefPtr<NodeInspectorState> state;
    {
        Locker<Lock> locker(nodeInspectorStatesLock);
        state = nodeInspectorStates().get(context);
    }
    if (!state)
        return;
    auto forget = [context, state] {
        state->controlCallback.clear();
        Locker<Lock> locker(nodeInspectorStatesLock);
        nodeInspectorStates().remove(context);
    };
    if (!postNodeInspectorControlMessage(*state, "{\"type\":\"close\"}"_s))
        return forget();
    debuggerScriptExecutionContext->postTaskConcurrently([forget = WTF::move(forget)](ScriptExecutionContext&) { forget(); });
}

// node:inspector.open(): starts (or reopens) the debugger-thread server and returns its ws:// URL;
// null if already active, throws on startup failure. https://github.com/nodejs/node/blob/main/lib/inspector.js
JSC_DEFINE_HOST_FUNCTION(jsFunction_openNodeInspector, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // An executable that admits no debugger has none, and open() does nothing.
    if (!Bun::isDebuggerAdmitted()) [[unlikely]]
        return JSValue::encode(jsUndefined());

    // The debugger evaluates what its client sends, whatever the engine's eval setting. Returned
    // for open() to throw: what is thrown from here it reports as a port that could not be bound.
    if (Bun::isCodeGenerationFromStringsStrict()) [[unlikely]]
        return JSValue::encode(Bun::createCodeGenerationFromStringsError(globalObject));

    String requestedUrl = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    Ref protectedState = nodeInspectorState(threadContextOf(globalObject));
    auto& state = protectedState.get();
    bool reopen = false;
    {
        Locker<Lock> locker(state.lock);
        if (state.serverStarted && !state.url.isEmpty()) {
            // A node:inspector server is already listening. Bun's _debugEnd leaves the listener
            // up, so an open() after _debugEnd() re-arms the exit handshake and the accept gate.
            Debugger__clearDebugEnd();
            acceptConnectionsAgain(globalObject);
            return JSValue::encode(jsNull());
        }
        if (state.serverStarted && state.controlCallback) {
            // Previously opened and then closed: the debugger thread is still
            // running, so ask it to start a new server instead of spawning one.
            reopen = true;
            state.serverStarted = false;
            state.error = String();
        }
    }

    if (reopen) {
        auto controlMessage = JSON::Object::create();
        controlMessage->setString("type"_s, "open"_s);
        controlMessage->setString("url"_s, requestedUrl);
        if (!postNodeInspectorControlMessage(state, controlMessage->toJSONString())) {
            return JSValue::encode(jsNull());
        }
    } else {
        BunString urlString = Bun::toString(requestedUrl);
        if (!Debugger__startNodeInspectorServer(&urlString)) {
            return JSValue::encode(jsNull());
        }
    }

    String resolvedUrl;
    String error;
    {
        Locker<Lock> locker(state.lock);
        // internal/debugger.ts's try/catch guarantees this is signalled on
        // every path; a timeout would leave this.debugger set with no
        // controlCallback, which nothing can recover from.
        while (!state.serverStarted) {
            state.condition.wait(state.lock);
        }
        resolvedUrl = state.url.isolatedCopy();
        error = state.error.isolatedCopy();
    }

    if (!error.isEmpty()) {
        throwException(globalObject, scope, createError(globalObject, makeString("Failed to start inspector: "_s, error)));
        return {};
    }
    if (resolvedUrl.isEmpty()) {
        throwException(globalObject, scope, createError(globalObject, "Failed to start inspector: the inspector server did not start"_s));
        return {};
    }

    // Node's stop-accepting flag lives on `io_`, replaced by a new Agent::Start; clear ours only
    // once the new IO actually started. https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
    Debugger__clearDebugEnd();
    acceptConnectionsAgain(globalObject);

    // Not through process.stderr: nothing queued there is written while the thread waits for a client.
    if (callFrame->argument(1).isTrue()) {
        auto lines = makeUTF8CString(makeString("Debugger listening on "_s, resolvedUrl, "\nFor help, see: https://nodejs.org/learn/getting-started/debugging\n"_s));
        fwrite(lines.span().data(), 1, lines.length(), stderr);
    }

    return JSValue::encode(jsString(vm, resolvedUrl));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_waitForNodeInspectorConnection, (JSGlobalObject * globalObject, CallFrame*))
{
    {
        Ref state = nodeInspectorState(threadContextOf(globalObject));
        Locker<Lock> locker(state->lock);
        if (state->url.isEmpty())
            return JSValue::encode(jsUndefined());
    }
    BunInspectorConnection::waitForDebugger(defaultGlobalObject(JSC::getVM(globalObject)));
    return JSValue::encode(jsUndefined());
}

bool isNodeInspectorListening(JSGlobalObject* globalObject)
{
    Ref state = nodeInspectorState(threadContextOf(globalObject));
    Locker<Lock> locker(state->lock);
    return state->serverStarted && !state->url.isEmpty();
}

// The listening node-inspector server's URL, or null when none is listening.
// node:inspector cannot cache this: --inspect starts the server on the
// debugger thread before the module is ever required.
JSC_DEFINE_HOST_FUNCTION(jsFunction_getNodeInspectorUrl, (JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    Ref protectedState = nodeInspectorState(threadContextOf(globalObject));
    auto& state = protectedState.get();
    String url;
    {
        Locker<Lock> locker(state.lock);
        if (!state.serverStarted || state.url.isEmpty())
            return JSValue::encode(jsNull());
        url = state.url.isolatedCopy();
    }
    return JSValue::encode(jsString(vm, url));
}

// Dispatches one JSC-protocol message from the in-process Session synchronously and returns
// the reply + any events as an array of JSON strings. Connects the channel on first use.
// https://github.com/nodejs/node/blob/main/lib/inspector.js
JSC_DEFINE_HOST_FUNCTION(jsFunction_dispatchInProcessInspectorMessage, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    String message = callFrame->argument(0).toWTFString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& channel = inProcessInspectorChannel();
    channel.discarding = false;
    if (JSC::JSObject* callback = callFrame->argument(1).getObject())
        channel.onMessages = JSC::Weak<JSC::JSObject>(callback);
    if (!channel.connected) {
        channel.connected = true;
        ensureBunInspectorController(globalObject);
        globalObject->setInspectable(true);
        auto& debuggable = globalObject->inspectorDebuggable();
        debuggable.setInspectable(true);
        registerBunAlternateAgents(globalObject);
        bunControllerHasEverConnected = true;
        globalObject->inspectorController().connectFrontend(channel, false, false);
    }

    channel.dispatchDepth++;
    dispatchToInspector(globalObject, WTF::move(message));
    channel.dispatchDepth--;
    finishDeferredInProcessDetach(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* debugger = reinterpret_cast<Inspector::JSGlobalObjectDebugger*>(globalObject->debugger()))
        debugger->runWhilePausedCallback = inProcessRunWhilePaused;

    RELEASE_AND_RETURN(scope, takeBufferedInspectorMessages(lexicalGlobalObject, channel));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_drainInProcessInspectorMessages, (JSGlobalObject * lexicalGlobalObject, CallFrame*))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto& channel = inProcessInspectorChannel();
    channel.drainPosted = false;
    RELEASE_AND_RETURN(scope, takeBufferedInspectorMessages(lexicalGlobalObject, channel));
}

static void detachInProcessFrontend(Zig::GlobalObject* globalObject, InProcessInspectorChannel& channel)
{
    channel.discarding = false;
    channel.connected = false;
    globalObject->inspectorController().disconnectFrontend(channel);
    if (auto* debugger = reinterpret_cast<Inspector::JSGlobalObjectDebugger*>(globalObject->debugger()); debugger && debugger->runWhilePausedCallback == inProcessRunWhilePaused)
        debugger->runWhilePausedCallback = nullptr;
}

static void finishDeferredInProcessDetach(Zig::GlobalObject* globalObject)
{
    auto& channel = inProcessInspectorChannel();
    if (!channel.discarding || !channel.connected)
        return;
    if (channel.dispatchDepth > 0 || channel.inPauseLoop)
        return;
    if (globalObject->inspectorController().frontendRouter().hasRemoteFrontend())
        return;
    detachInProcessFrontend(globalObject, channel);
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_disconnectInProcessInspector, (JSGlobalObject * lexicalGlobalObject, CallFrame*))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& channel = inProcessInspectorChannel();
    channel.clear();
    channel.onMessages.clear();
    if (!channel.connected)
        return JSValue::encode(jsUndefined());
    if (globalObject->inspectorController().frontendRouter().hasRemoteFrontend() || channel.dispatchDepth > 0 || channel.inPauseLoop) {
        channel.discarding = true;
        return JSValue::encode(jsUndefined());
    }
    detachInProcessFrontend(globalObject, channel);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_isInspectable, (JSGlobalObject * globalObject, CallFrame*))
{
    return JSValue::encode(jsBoolean(globalObject->inspectable()));
}

// node:inspector's `inspector.console`: inspector-only, no stdio. Call the
// inspector controller's console client directly (Bun::ConsoleObject would
// also write to the terminal). https://github.com/nodejs/node/blob/main/lib/inspector.js
JSC_DEFINE_HOST_FUNCTION(jsFunction_inspectorConsoleCall, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    uint32_t rawMethod = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (rawMethod > kLastInspectorConsoleMethod) {
        throwTypeError(globalObject, scope, "invalid inspector console method"_s);
        return {};
    }
    auto method = static_cast<InspectorConsoleMethod>(rawMethod);

    // Every argument is coerced before the console client is reached, because
    // a `toString` can run user JS that disconnects the frontend.
    String label;
    size_t firstValueArgument = 1;
    switch (method) {
    case InspectorConsoleMethod::Count:
    case InspectorConsoleMethod::CountReset:
    case InspectorConsoleMethod::Time:
    case InspectorConsoleMethod::TimeLog:
    case InspectorConsoleMethod::TimeEnd:
        // JSC's console spells the omitted label this way too.
        label = callFrame->argument(1).isUndefined() ? "default"_s : callFrame->argument(1).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        firstValueArgument = 2;
        break;
    case InspectorConsoleMethod::Profile:
    case InspectorConsoleMethod::ProfileEnd:
        label = callFrame->argument(1).isUndefined() ? String() : callFrame->argument(1).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        firstValueArgument = 2;
        break;
    case InspectorConsoleMethod::Assert: {
        bool condition = callFrame->argument(1).toBoolean(globalObject);
        // console.assert only reports when the assertion failed.
        if (condition)
            return JSValue::encode(jsUndefined());
        firstValueArgument = 2;
        break;
    }
    default:
        break;
    }

    if (!globalObject->inspectable())
        return JSValue::encode(jsUndefined());
    auto client = globalObject->inspectorController().consoleClient();
    if (!client)
        return JSValue::encode(jsUndefined());

    Vector<JSC::Strong<JSC::Unknown>> values;
    size_t argumentCount = callFrame->argumentCount();
    if (argumentCount > firstValueArgument) {
        values.reserveInitialCapacity(argumentCount - firstValueArgument);
        for (size_t i = firstValueArgument; i < argumentCount; i++)
            values.append(JSC::Strong<JSC::Unknown>(vm, callFrame->uncheckedArgument(i)));
    }
    Ref<Inspector::ScriptArguments> arguments = Inspector::ScriptArguments::create(globalObject, WTF::move(values));

    switch (method) {
    case InspectorConsoleMethod::Log:
        client->logWithLevel(globalObject, WTF::move(arguments), MessageLevel::Log);
        break;
    case InspectorConsoleMethod::Info:
        client->logWithLevel(globalObject, WTF::move(arguments), MessageLevel::Info);
        break;
    case InspectorConsoleMethod::Debug:
        client->logWithLevel(globalObject, WTF::move(arguments), MessageLevel::Debug);
        break;
    case InspectorConsoleMethod::Warn:
        client->logWithLevel(globalObject, WTF::move(arguments), MessageLevel::Warning);
        break;
    case InspectorConsoleMethod::Error:
        client->logWithLevel(globalObject, WTF::move(arguments), MessageLevel::Error);
        break;
    case InspectorConsoleMethod::Dir:
        client->dir(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::DirXML:
        client->dirXML(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::Table:
        client->table(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::Trace:
        client->trace(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::Clear:
        client->clear(globalObject);
        break;
    case InspectorConsoleMethod::Assert:
        client->assertion(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::Group:
        client->group(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::GroupCollapsed:
        client->groupCollapsed(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::GroupEnd:
        client->groupEnd(globalObject, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::Count:
        client->count(globalObject, label);
        break;
    case InspectorConsoleMethod::CountReset:
        client->countReset(globalObject, label);
        break;
    case InspectorConsoleMethod::Profile:
        client->profile(globalObject, label);
        break;
    case InspectorConsoleMethod::ProfileEnd:
        client->profileEnd(globalObject, label);
        break;
    case InspectorConsoleMethod::Time:
        client->time(globalObject, label);
        break;
    case InspectorConsoleMethod::TimeLog:
        client->timeLog(globalObject, label, WTF::move(arguments));
        break;
    case InspectorConsoleMethod::TimeEnd:
        client->timeEnd(globalObject, label);
        break;
    case InspectorConsoleMethod::TimeStamp:
        client->timeStamp(globalObject, WTF::move(arguments));
        break;
    }

    return JSValue::encode(jsUndefined());
}

// Forwards a control message (close, breakpoint forwarded from the in-process
// Session, ...) from the main thread to the node-inspector server running on
// the debugger thread. Returns false when no server is active.
JSC_DEFINE_HOST_FUNCTION(jsFunction_postNodeInspectorControl, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    String message = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    Ref protectedState = nodeInspectorState(threadContextOf(globalObject));
    auto& state = protectedState.get();
    {
        Locker<Lock> locker(state.lock);
        if (!state.serverStarted || state.url.isEmpty())
            return JSValue::encode(jsBoolean(false));
    }

    return JSValue::encode(jsBoolean(postNodeInspectorControlMessage(state, message)));
}

// node:inspector.close(): synchronous — blocks until the debugger thread acknowledges the server
// is down (test-inspector-open.js relies on this). https://github.com/nodejs/node/blob/main/lib/inspector.js
JSC_DEFINE_HOST_FUNCTION(jsFunction_closeNodeInspector, (JSGlobalObject * globalObject, CallFrame*))
{
    // A client can evaluate close() during waitForDebugger(), which nothing could end afterwards.
    waitingForConnection = false;
    // Or during the wait of --inspect-wait.
    Debugger__abandonNodeInspectorWait();

    Ref protectedState = nodeInspectorState(threadContextOf(globalObject));
    auto& state = protectedState.get();
    {
        Locker<Lock> locker(state.lock);
        if (state.url.isEmpty())
            return JSValue::encode(jsUndefined());
        // The debugger thread re-signals serverStarted once the server is down.
        state.serverStarted = false;
    }

    auto controlMessage = JSON::Object::create();
    controlMessage->setString("type"_s, "close"_s);
    if (!postNodeInspectorControlMessage(state, controlMessage->toJSONString())) {
        // No debugger thread to acknowledge; nothing is listening either.
        Locker<Lock> locker(state.lock);
        state.serverStarted = true;
        state.url = String();
        return JSValue::encode(jsUndefined());
    }

    Locker<Lock> locker(state.lock);
    while (!state.serverStarted) {
        state.condition.wait(state.lock);
    }
    state.url = String();
    return JSValue::encode(jsUndefined());
}

extern "C" bool Debugger__isWaitingForDebugger(uint32_t scriptId);
extern "C" bool Debugger__willBreakOnStart(uint32_t scriptId);

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsWaitingForDebugger, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    uint32_t scriptId = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(Debugger__isWaitingForDebugger(scriptId)));
}

JSC_DECLARE_HOST_FUNCTION(jsFunctionWillBreakOnStart);
JSC_DEFINE_HOST_FUNCTION(jsFunctionWillBreakOnStart, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    uint32_t scriptId = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(Debugger__willBreakOnStart(scriptId)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionBroadcast, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String message = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    defaultGlobalObject(globalObject)->inspectorController().frontendRouter().sendEvent(message);
    return JSValue::encode(jsUndefined());
}

JSValue createInspectorThreadsBinding(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto* binding = constructEmptyObject(globalObject);
    auto add = [&](ASCIILiteral name, NativeFunction function) {
        binding->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, name), 0, function, ImplementationVisibility::Public, NoIntrinsic, 0);
    };
    add("allocateBackendId"_s, jsFunctionAllocateBackendId);
    add("broadcast"_s, jsFunctionBroadcast);
    add("connectToThread"_s, jsFunctionConnectToThread);
    add("disconnect"_s, jsFunctionDisconnect);
    add("isWaitingForDebugger"_s, jsFunctionIsWaitingForDebugger);
    add("networkResource"_s, jsFunctionNetworkResource);
    add("send"_s, jsFunctionSend);
    add("setIsWaitedFor"_s, jsFunctionSetIsWaitedFor);
    add("watchWorkers"_s, jsFunctionWatchWorkers);
    add("willBreakOnStart"_s, jsFunctionWillBreakOnStart);
    return binding;
}

JSC_DECLARE_HOST_FUNCTION(jsFunctionIsAcceptingInspectorConnections);
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsAcceptingInspectorConnections, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    uint32_t scriptId = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(scriptId == 0 || notAcceptingConnectionsContext.load() != scriptId));
}

extern "C" void Bun__startJSDebuggerThread(Zig::GlobalObject* debuggerGlobalObject, ScriptExecutionContextIdentifier scriptId, const BunString* portOrPathString, int isAutomatic, bool isUrlServer, bool isNodeInspector, bool enableNodeCDP)
{
    if (!debuggerScriptExecutionContext)
        debuggerScriptExecutionContext = debuggerGlobalObject->scriptExecutionContext();

    JSC::VM& vm = debuggerGlobalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue defaultValue = BUN_REQUIRE_INTERNAL_MODULE(debuggerGlobalObject, InternalDebugger, "node:inspector");
    scope.assertNoException();
    JSFunction* debuggerDefaultFn = uncheckedDowncast<JSFunction>(defaultValue.asCell());

    MarkedArgumentBuffer arguments;

    arguments.append(jsNumber(static_cast<unsigned int>(scriptId)));
    auto* portOrPathJS = Bun::toJS(debuggerGlobalObject, *portOrPathString);
    RETURN_IF_EXCEPTION(scope, );
    if (!portOrPathJS) [[unlikely]] {
        return;
    }
    arguments.append(portOrPathJS);
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 3, String(), jsFunctionCreateConnection, ImplementationVisibility::Public));
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 1, String("send"_s), jsFunctionSend, ImplementationVisibility::Public));
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 0, String("disconnect"_s), jsFunctionDisconnect, ImplementationVisibility::Public));
    arguments.append(jsBoolean(isAutomatic));
    arguments.append(jsBoolean(isUrlServer));
    arguments.append(jsBoolean(isNodeInspector));
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 3, String("reportNodeInspectorServerStarted"_s), jsFunctionReportNodeInspectorServerStarted, ImplementationVisibility::Public));
    arguments.append(jsBoolean(enableNodeCDP));
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 1, String("isWaitingForDebugger"_s), jsFunctionIsWaitingForDebugger, ImplementationVisibility::Public));
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 1, String("isAcceptingConnections"_s), jsFunctionIsAcceptingInspectorConnections, ImplementationVisibility::Public));
    arguments.append(JSFunction::create(vm, debuggerGlobalObject, 1, String("willBreakOnStart"_s), jsFunctionWillBreakOnStart, ImplementationVisibility::Public));

    JSC::call(debuggerGlobalObject, debuggerDefaultFn, arguments, "Bun__initJSDebuggerThread - debuggerDefaultFn"_s);
    scope.assertNoException();
}

// inspector.open() when another thread has started the debugger thread.
extern "C" void BunDebugger__serveOnDebuggerThread(ScriptExecutionContextIdentifier scriptId, const BunString* url)
{
    debuggerScriptExecutionContext->postTaskConcurrently([scriptId, url = url->toWTFString().isolatedCopy()](ScriptExecutionContext& context) {
        BunString urlString = Bun::toString(url);
        Bun__startJSDebuggerThread(static_cast<Zig::GlobalObject*>(context.jsGlobalObject()), scriptId, &urlString, 0, false, true, false);
    });
}

#pragma clang attribute pop

enum class AsyncCallTypeUint8 : uint8_t {
    DOMTimer = 1,
    EventListener = 2,
    PostMessage = 3,
    RequestAnimationFrame = 4,
    Microtask = 5,
};

static Inspector::InspectorDebuggerAgent::AsyncCallType getCallType(AsyncCallTypeUint8 callType)
{
    switch (callType) {
    case AsyncCallTypeUint8::DOMTimer:
        return Inspector::InspectorDebuggerAgent::AsyncCallType::DOMTimer;
    case AsyncCallTypeUint8::EventListener:
        return Inspector::InspectorDebuggerAgent::AsyncCallType::EventListener;
    case AsyncCallTypeUint8::PostMessage:
        return Inspector::InspectorDebuggerAgent::AsyncCallType::PostMessage;
    case AsyncCallTypeUint8::RequestAnimationFrame:
        return Inspector::InspectorDebuggerAgent::AsyncCallType::RequestAnimationFrame;
    case AsyncCallTypeUint8::Microtask:
        return Inspector::InspectorDebuggerAgent::AsyncCallType::Microtask;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

extern "C" NEVER_INLINE void Debugger__didScheduleAsyncCall(JSGlobalObject* globalObject, AsyncCallTypeUint8 callType, uint64_t callbackId, bool singleShot)
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    auto* agent = debuggerAgent(globalObject);
    if (!agent)
        return;

    agent->didScheduleAsyncCall(globalObject, getCallType(callType), callbackId, singleShot);
    JSC_END_REMOVABLE_ENTRY_POINT
}

extern "C" NEVER_INLINE void Debugger__didCancelAsyncCall(JSGlobalObject* globalObject, AsyncCallTypeUint8 callType, uint64_t callbackId)
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    auto* agent = debuggerAgent(globalObject);
    if (!agent)
        return;

    agent->didCancelAsyncCall(getCallType(callType), callbackId);
    JSC_END_REMOVABLE_ENTRY_POINT
}

extern "C" NEVER_INLINE void Debugger__didDispatchAsyncCall(JSGlobalObject* globalObject, AsyncCallTypeUint8 callType, uint64_t callbackId)
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    auto* agent = debuggerAgent(globalObject);
    if (!agent)
        return;

    agent->didDispatchAsyncCall(getCallType(callType), callbackId);
    JSC_END_REMOVABLE_ENTRY_POINT
}

extern "C" NEVER_INLINE void Debugger__willDispatchAsyncCall(JSGlobalObject* globalObject, AsyncCallTypeUint8 callType, uint64_t callbackId)
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    auto* agent = debuggerAgent(globalObject);
    if (!agent)
        return;

    agent->willDispatchAsyncCall(getCallType(callType), callbackId);
    JSC_END_REMOVABLE_ENTRY_POINT
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_noteInspectorAsyncTask, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* agent = debuggerAgent(defaultGlobalObject(globalObject));
    if (!agent)
        return JSValue::encode(jsUndefined());

    // Any type but that of the timers, whose ids are not async ids.
    constexpr auto type = Inspector::InspectorDebuggerAgent::AsyncCallType::PostMessage;
    auto asyncId = static_cast<uint64_t>(callFrame->argument(1).asNumber());
    switch (callFrame->argument(0).asInt32()) {
    case 0:
        agent->didScheduleAsyncCall(globalObject, type, asyncId, false);
        break;
    case 1:
        agent->willDispatchAsyncCall(type, asyncId);
        break;
    case 2:
        agent->didDispatchAsyncCall(type, asyncId);
        break;
    default:
        agent->didCancelAsyncCall(type, asyncId);
    }
    return JSValue::encode(jsUndefined());
}

static void replaceOnceConnectedController(Zig::GlobalObject* globalObject)
{
    globalObject->m_inspectorController->globalObjectDestroyed();

    // WebKit header bug: m_inspectorAgent (CheckedPtr) is declared before m_agents, so the dtor
    // destroys the agent while still counted -> crashDueToCheckedPtrToDeadObject(). Leak and replace.
    {
        static NeverDestroyed<Vector<void*>> leakedControllers;
        Locker<Lock> locker(inspectorConnectionsLock);
        leakedControllers->append(globalObject->m_inspectorController.release());
    }
    globalObject->m_inspectorController = makeUnique<Inspector::JSGlobalObjectInspectorController>(*globalObject, Bun::BunInjectedScriptHost::create());
}

// `bun test --isolate`: the sessions of the next file connect to its own global object.
extern "C" NEVER_INLINE void Bun__InspectorConnection__retireForTestIsolation(Zig::GlobalObject* globalObject)
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    auto* channel = inProcessChannelOfThisThread;
    if (!channel)
        return;
    channel->clear();
    channel->onMessages.clear();
    channel->drainPosted = false;
    if (channel->connected)
        detachInProcessFrontend(globalObject, *channel);
    if (globalObject->inspectorController().frontendRouter().hasFrontends() || !std::exchange(bunControllerHasEverConnected, false))
        return;
    replaceOnceConnectedController(globalObject);
    bunControllerInstalled = false;
    alternateAgentsRegistered = false;
    JSC_END_REMOVABLE_ENTRY_POINT
}

extern "C" NEVER_INLINE void Bun__InspectorConnection__disconnectAllOnExit(Zig::GlobalObject* globalObject)
{
    JSC_BEGIN_REMOVABLE_ENTRY_POINT(Inspector, ReturnDefault, void)
    // Snapshot under the lock, release before calling into the inspector —
    // `willDestroyFrontendAndBackend` must not run with `inspectorConnectionsLock` held.
    Vector<RefPtr<BunInspectorConnection>, 8> toDisconnect;
    auto contextId = globalObject->scriptExecutionContext()->identifier();
    bool isMainThread = globalObject->scriptExecutionContext()->isMainThread();
    if (frontendsOfThisThread) {
        for (auto& connection : Connections { *frontendsOfThisThread })
            connection->closeFrontend();
        delete std::exchange(frontendsOfThisThread, nullptr);
    }
    std::unique_ptr<InProcessInspectorChannel> inProcess { std::exchange(inProcessChannelOfThisThread, nullptr) };
    {
        Locker<Lock> locker(inspectorConnectionsLock);
        if (!isMainThread)
            workerRegistry().workers.removeFirstMatching([&](auto& worker) { return worker.context == contextId; });
        if (inspectorConnections) {
            for (auto& connection : isMainThread ? inspectorConnections->get(contextId) : inspectorConnections->take(contextId)) {
                if (connection->status.exchange(ConnectionStatus::Disconnected) == ConnectionStatus::Disconnected)
                    continue;
                if (!isMainThread)
                    connection->sendMessageToFrontend("Bun.threadEnded"_s);
                // Never call `disconnect()` for a connection that never connected —
                // `disconnectFrontend` would underflow the FrontendRouter.
                if (connection->hasEverConnected)
                    toDisconnect.append(connection);
            }
        }
    }
    if (!isMainThread)
        closeServerOfWorker(contextId);

    // A never-connected controller is safe to destroy normally; a once-connected one needs the
    // leak workaround below even if every session has left (CheckedPtr ordering bug, see below).
    if (!std::exchange(bunControllerHasEverConnected, false))
        return;

    if (inProcess && inProcess->connected)
        globalObject->inspectorController().disconnectFrontend(*inProcess);
    for (auto& connection : toDisconnect)
        globalObject->inspectorDebuggable().disconnect(*connection);

    replaceOnceConnectedController(globalObject);
    JSC_END_REMOVABLE_ENTRY_POINT
}
}
