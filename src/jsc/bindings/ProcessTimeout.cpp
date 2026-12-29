// https://github.com/nodejs/node/blob/v26.12.1/src/node_watchdog.cc, ProcessTimeoutWatchdog
#include "root.h"

#include "ProcessTimeout.h"

#include "BunProcess.h"
#include "BunString.h"
#include "ErrorStackTrace.h"
#include "FormatStackTraceForJS.h"
#include "InternalModuleRegistry.h"
#include "ModuleLoader.h"
#include "TraceSigint.h"
#include "GeneratedDomContext.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/Interpreter.h>
#include <wtf/Condition.h>
#include <wtf/ProcessID.h>
#include <wtf/Threading.h>

#if !OS(WINDOWS)
extern "C" void bun_restore_stdio();
#endif

extern "C" bool Bun__VM__hasReferencedHandles(void* bunVM);

extern "C" void WebWorker__forEachRunningChild(void* bunVM, void* context, void (*)(void* context, uint32_t identifier, WTF::StringImpl* name, bool keepsParentAlive));
extern "C" void WebWorker__interruptRunningChildren(void* bunVM);

extern "C" void JSC__VM__notifyNeedInterrupt(JSC::VM* vm)
{
    vm->notifyNeedShellTimeoutCheck();
}

namespace Bun {
using namespace JSC;

static constexpr int timeoutExitCode = 124;
static constexpr Seconds responseGrace = 2_s;
static constexpr Seconds exitGrace = 5_s;

enum class Phase : uint8_t {
    Off,
    Armed,
    Fired,
    Handling,
    Stopping,
};

static Lock timeoutLock;
static Condition timeoutCondition;
static std::atomic<Phase> timeoutPhase { Phase::Off };
static VM* mainThreadVM;
static const char* timeoutDurationText;
static bool writesReportOnTimeout;

bool hasProcessTimeout()
{
    return timeoutPhase.load() != Phase::Off;
}

static void printTimeoutHeader()
{
    fprintf(stderr, "(node:%d) Process timed out after %s (--process-timeout). Exiting with code %d.\n", static_cast<int>(getCurrentProcessID()), timeoutDurationText, timeoutExitCode);
}

static void printToStderr(const String& text)
{
    if (auto utf8 = UTF8View::tryCreate(text))
        fwrite(utf8->span().data(), 1, utf8->span().size(), stderr);
}

[[noreturn]] static void forceExit()
{
    fflush(stderr);
#if !OS(WINDOWS)
    bun_restore_stdio();
#endif
    std::_Exit(timeoutExitCode);
}

static void waitWhile(Phase current, MonotonicTime until) WTF_REQUIRES_LOCK(timeoutLock)
{
    timeoutCondition.waitUntil(timeoutLock, until, [&] { return timeoutPhase.load() != current; });
}

static bool changePhase(std::initializer_list<Phase> from, Phase to)
{
    Locker locker { timeoutLock };
    if (std::ranges::find(from, timeoutPhase.load()) == from.end())
        return false;
    timeoutPhase.store(to);
    timeoutCondition.notifyAll();
    return true;
}

static HashSet<WebCore::ScriptExecutionContextIdentifier>& responsiveWorkers() WTF_REQUIRES_LOCK(timeoutLock)
{
    static NeverDestroyed<HashSet<WebCore::ScriptExecutionContextIdentifier>> workers;
    return workers;
}

bool didWorkerRespondToProcessTimeout(WebCore::ScriptExecutionContextIdentifier context)
{
    Locker locker { timeoutLock };
    return responsiveWorkers().contains(context);
}

// Only `--process-timeout` and reports run this.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

Vector<RunningWorker> runningWorkers(Zig::GlobalObject* globalObject)
{
    Vector<RunningWorker> workers;
    WebWorker__forEachRunningChild(globalObject->bunVM(), &workers, [](void* context, uint32_t identifier, StringImpl* name, bool keepsParentAlive) {
        static_cast<decltype(workers)*>(context)->append({ identifier, name, keepsParentAlive });
    });
    return workers;
}

static void waitForWorkersToRespond(Zig::GlobalObject* globalObject)
{
    auto workers = runningWorkers(globalObject);
    WebWorker__interruptRunningChildren(globalObject->bunVM());
    for (auto& worker : workers) {
        WebCore::ScriptExecutionContext::postTaskTo(worker.context, [](WebCore::ScriptExecutionContext& context) {
            handleProcessTimeoutIfExpired(context.globalObject()->vm());
        });
    }
    Locker locker { timeoutLock };
    timeoutCondition.waitFor(timeoutLock, responseGrace, [&] {
        assertIsHeld(timeoutLock);
        return responsiveWorkers().size() >= workers.size();
    });
}

static JSValue describeWorkers(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    MarkedArgumentBuffer lines;
    for (auto& worker : runningWorkers(globalObject)) {
        if (!worker.keepsParentAlive)
            continue;
        auto& name = worker.name;
        auto thread = worker.context - 1;
        lines.append(jsString(vm, (name.isEmpty() ? makeString("Worker (thread "_s, thread, ')') : makeString("Worker (thread "_s, thread, ", name '"_s, name, "')"_s)).impl()));
    }
    lines.overflowCheckNotNeeded();
    return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), lines);
}

void handleProcessTimeoutIfExpired(VM& vm)
{
    if (timeoutPhase.load() == Phase::Handling && &vm != mainThreadVM) {
        Locker locker { timeoutLock };
        responsiveWorkers().add(defaultGlobalObject(vm)->scriptExecutionContext()->identifier());
        timeoutCondition.notifyAll();
        return;
    }
    if (timeoutPhase.load() != Phase::Fired || &vm != mainThreadVM || !changePhase({ Phase::Fired }, Phase::Handling))
        return;

    auto* globalObject = defaultGlobalObject(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    scope.clearException();

    Vector<StackFrame> frames;
    if (vm.entryScope)
        vm.interpreter.getStackTrace(globalObject, frames, 0, globalObject->stackTraceLimit().value_or(10));
    frames.removeAllMatching([](auto& frame) { return !frame.hasLineAndColumnInfo() && !Zig::isTimerDispatchFrame(frame); });
    OrdinalNumber line, column;
    String sourceURL;
    String stack = formatStackTrace(vm, globalObject, globalObject, {}, {}, line, column, sourceURL, frames, nullptr, BunPositionSpace::Original);
    scope.clearException();

    printTimeoutHeader();
    if (frames.isEmpty())
        fputs("Main thread was not executing JavaScript.\n", stderr);
    else
        printToStderr(makeString("Main thread was executing JavaScript:"_s, stack, '\n'));

    JSValue describe = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalProcessDescribeResources);
    JSValue workers = scope.exception() ? JSValue() : describeWorkers(globalObject);
    if (!scope.exception()) {
        MarkedArgumentBuffer arguments;
        arguments.append(workers);
        arguments.append(jsBoolean(Bun__VM__hasReferencedHandles(globalObject->bunVM())));
        JSValue text = JSC::call(globalObject, describe, getCallData(describe), jsUndefined(), arguments);
        if (!scope.exception())
            printToStderr(text.toWTFString(globalObject));
    }
    scope.clearException();
    fflush(stderr);

    if (writesReportOnTimeout) {
        waitForWorkersToRespond(globalObject);
        writeProcessTimeoutReport(globalObject, stack);
        scope.clearException();
    }

    // Not 'exit': what keeps the process running may be its listeners.
    globalObject->processObject()->reallyExit(globalObject, timeoutExitCode);
}

#pragma clang attribute pop

extern "C" void Bun__ProcessTimeout__start(Zig::GlobalObject* globalObject, uint64_t milliseconds, const char* duration, bool writesReport)
{
    mainThreadVM = &globalObject->vm();
    timeoutDurationText = duration;
    writesReportOnTimeout = writesReport;
    timeoutPhase.store(Phase::Armed);
    auto deadline = MonotonicTime::now() + Seconds::fromMilliseconds(milliseconds);
    auto context = globalObject->scriptExecutionContext()->identifier();

    Thread::create("ProcessTimeout"_s, [deadline, context] {
        Locker locker { timeoutLock };
        waitWhile(Phase::Armed, deadline);

        if (timeoutPhase.load() == Phase::Armed) {
            timeoutPhase.store(Phase::Fired);
            mainThreadVM->notifyNeedShellTimeoutCheck();
            WebCore::ScriptExecutionContext::postTaskTo(context, [](WebCore::ScriptExecutionContext& context) {
                handleProcessTimeoutIfExpired(context.globalObject()->vm());
            });
            waitWhile(Phase::Fired, MonotonicTime::now() + responseGrace);
            if (timeoutPhase.load() == Phase::Fired) {
                printTimeoutHeader();
                fprintf(stderr, "The main thread did not respond within %dms. It is likely blocked in a synchronous native operation, e.g. child_process.execSync() or a native addon, so no JavaScript stack or resource information is available.\n", responseGrace.millisecondsAs<int>());
                forceExit();
            }
            if (timeoutPhase.load() == Phase::Handling) {
                waitWhile(Phase::Handling, MonotonicTime::now() + exitGrace);
                fprintf(stderr, "(node:%d) The process did not finish exiting within %dms after --process-timeout expired. Forcing exit.\n", static_cast<int>(getCurrentProcessID()), exitGrace.millisecondsAs<int>());
                forceExit();
            }
        }

        auto now = MonotonicTime::now();
        waitWhile(Phase::Stopping, now < deadline ? deadline : now + responseGrace);
        printTimeoutHeader();
        fputs("The process did not finish exiting after the event loop had stopped.\n", stderr);
        forceExit();
    })->detach();
}

// No script runs from here on, and the VM may be destroyed.
extern "C" void Bun__ProcessTimeout__willExit()
{
    stopTracingSigint();
    if (hasProcessTimeout()) [[unlikely]]
        changePhase({ Phase::Armed, Phase::Fired }, Phase::Stopping);
}

}
