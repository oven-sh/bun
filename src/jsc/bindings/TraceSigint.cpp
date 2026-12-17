// https://github.com/nodejs/node/blob/v26.12.1/src/node_watchdog.cc, TraceSigintWatchdog
#include "root.h"

#include "TraceSigint.h"

#include "headers-handwritten.h"
#include "BunString.h"
#include "ErrorStackTrace.h"
#include "FormatStackTraceForJS.h"
#include "GeneratedDomContext.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/Interpreter.h>
#include <JavaScriptCore/StackFrame.h>
#include <wtf/Threading.h>

#if !OS(WINDOWS)
#include "vm/Semaphore.h"
#include <signal.h>
#endif

namespace Bun {
using namespace JSC;

#if OS(WINDOWS)

void handleTracedSigint(VM&) {}
void stopTracingSigint() {}
static void startTracingSigint(Zig::GlobalObject*) {}

#else

static Lock tracedVMLock;
static std::atomic<VM*> tracedVM;
static std::atomic<bool> hasTracedSigint;
static Semaphore* tracedSigintSemaphore;
static struct sigaction untracedSigintAction;

static void onTracedSigint(int)
{
    // A second SIGINT ends a process whose main thread is blocked.
    sigaction(SIGINT, &untracedSigintAction, nullptr);
    hasTracedSigint = true;
    tracedSigintSemaphore->signal();
}

static void reportAndRaiseSigint(const String& stack)
{
    fputs("KEYBOARD_INTERRUPT: Script execution was interrupted by `SIGINT`", stderr);
    if (auto utf8 = UTF8View::tryCreate(stack))
        fwrite(utf8->span().data(), 1, utf8->span().size(), stderr);
    fputc('\n', stderr);
    fflush(stderr);
    raise(SIGINT);
}

void handleTracedSigint(VM& vm)
{
    if (&vm != tracedVM || !hasTracedSigint.exchange(false))
        return;

    auto* globalObject = defaultGlobalObject(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    Vector<StackFrame> frames;
    if (vm.entryScope && !scope.exception())
        vm.interpreter.getStackTrace(globalObject, frames, 0, globalObject->stackTraceLimit().value_or(10));
    frames.removeAllMatching([](auto& frame) { return !frame.hasLineAndColumnInfo() && !Zig::isTimerDispatchFrame(frame); });
    String stack = emptyString();
    if (!frames.isEmpty()) {
        OrdinalNumber line, column;
        String sourceURL;
        stack = formatStackTrace(vm, globalObject, globalObject, {}, {}, line, column, sourceURL, frames, nullptr, BunPositionSpace::Original);
        scope.clearException();
    }
    reportAndRaiseSigint(stack);
}

void resumeTracingSigint()
{
    struct sigaction action;
    // SA_SIGINFO is the handler of 'SIGINT' listeners, which keep the signal.
    if (!tracedVM || sigaction(SIGINT, nullptr, &action) || (action.sa_flags & SA_SIGINFO) || action.sa_handler == onTracedSigint)
        return;
    untracedSigintAction = action;
    action.sa_handler = onTracedSigint;
    action.sa_flags = SA_RESTART;
    sigaction(SIGINT, &action, nullptr);
}

static void startTracingSigint(Zig::GlobalObject* globalObject)
{
    tracedVM = &globalObject->vm();
    if (!tracedSigintSemaphore) {
        tracedSigintSemaphore = new Semaphore(0);
        Thread::create("TraceSigint"_s, [context = globalObject->scriptExecutionContext()->identifier()] {
            for (;;) {
                tracedSigintSemaphore->wait();
                Locker locker { tracedVMLock };
                if (!tracedVM)
                    continue;
                tracedVM.load()->notifyNeedShellTimeoutCheck();
                WebCore::ScriptExecutionContext::postTaskTo(context, [](WebCore::ScriptExecutionContext& context) {
                    handleTracedSigint(context.globalObject()->vm());
                });
                locker.unlockEarly();
                // Neither reaches a thread that is blocked in Atomics.wait() or a system call.
                WTF::sleep(Seconds(1));
                if (hasTracedSigint.exchange(false))
                    reportAndRaiseSigint(emptyString());
            }
        })->detach();
    }
    resumeTracingSigint();
}

void stopTracingSigint()
{
    if (!tracedVM)
        return;
    {
        Locker locker { tracedVMLock };
        tracedVM = nullptr;
    }
    struct sigaction action;
    if (!sigaction(SIGINT, nullptr, &action) && action.sa_handler == onTracedSigint)
        sigaction(SIGINT, &untracedSigintAction, nullptr);
    if (hasTracedSigint.exchange(false))
        reportAndRaiseSigint(emptyString());
}

#endif

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetTraceSigint, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (callFrame->argument(0).isTrue())
        startTracingSigint(defaultGlobalObject(globalObject));
    else
        stopTracingSigint();
    return JSValue::encode(jsUndefined());
}

}
