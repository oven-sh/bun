/*
 * Copyright (C) 2010-2024 Apple Inc. All rights reserved.
 * Copyright (C) 2010, 2011 Google Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "InspectorDebuggerAgent.h"

#include "AOTRemovableFeature.h"
#include "AsyncStackTrace.h"
#include "Debugger.h"
#include "DebuggerScope.h"
#include "DeferGC.h"
#include "ExecutableBaseInlines.h"
#include "HeapIterationScope.h"
#include "IdentifiersFactory.h"
#include "InjectedScript.h"
#include "InjectedScriptManager.h"
#include "InternalFunction.h"
#include "JITCode.h"
#include "JITThunks.h"
#include "JSGlobalObject.h"
#include "JSJavaScriptCallFrame.h"
#include "JavaScriptCallFrame.h"
#include "MarkedSpaceInlines.h"
#include "Microtask.h"
#include "NativeExecutable.h"
#include "RegularExpression.h"
#include "ScriptCallStack.h"
#include "ScriptCallStackFactory.h"
#include "VMInlines.h"
#include "Weak.h"
#include <wtf/Box.h>
#include <wtf/CheckedRef.h>
#include <wtf/Function.h>
#include <wtf/JSONValues.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Stopwatch.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/ThreadSpecific.h>
#include <wtf/TypeCasts.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <wtf/text/WTFString.h>

namespace Inspector {

// A callback can run in a different frame than the one whose agent recorded its async call, and each frame of a process has its own agent,
// so the async calls being dispatched are shared by all agents of a thread.
static Vector<Ref<AsyncStackTrace>>& activeAsyncCalls()
{
    static NeverDestroyed<ThreadSpecific<Vector<Ref<AsyncStackTrace>>>> s_activeAsyncCalls;
    return *s_activeAsyncCalls.get();
}

static void removeActiveAsyncCall(const AsyncStackTrace& asyncStackTrace)
{
    auto& activeCalls = activeAsyncCalls();
    auto index = activeCalls.reverseFindIf([&](const Ref<AsyncStackTrace>& call) {
        return call.ptr() == &asyncStackTrace;
    });
    if (index != notFound)
        activeCalls.removeAt(index);
}

class SpecialBreakpoint final : public JSC::Breakpoint {
    WTF_MAKE_TZONE_ALLOCATED_INLINE(SpecialBreakpoint);
public:
    static Ref<SpecialBreakpoint> create(const String& condition, ActionsVector&& actions, bool autoContinue, size_t ignoreCount)
    {
        return adoptRef(*new SpecialBreakpoint(condition, WTF::move(actions), autoContinue, ignoreCount));
    }

    DebuggerFrontendDispatcher::Reason pauseReason() const { return m_pauseReason; }
    RefPtr<JSON::Object> pauseData() const { return m_pauseData; }

    void setPauseReasonAndData(DebuggerFrontendDispatcher::Reason reason, RefPtr<JSON::Object>&& data)
    {
        m_pauseReason = reason;
        m_pauseData = WTF::move(data);
    }

private:
    SpecialBreakpoint(const String& condition, ActionsVector&& actions, bool autoContinue, size_t ignoreCount)
        : JSC::Breakpoint(JSC::noBreakpointID, condition, WTF::move(actions), autoContinue, ignoreCount)
    {
    }

    bool isSpecialBreakpoint() const final { return true; }

    // Stays `Other` for the exception and debugger statement breakpoints, which the debugger arms itself.
    DebuggerFrontendDispatcher::Reason m_pauseReason { DebuggerFrontendDispatcher::Reason::Other };
    RefPtr<JSON::Object> m_pauseData;
};

} // namespace Inspector

SPECIALIZE_TYPE_TRAITS_BEGIN(Inspector::SpecialBreakpoint)
    static bool isType(const JSC::Breakpoint& breakpoint) { return breakpoint.isSpecialBreakpoint(); }
SPECIALIZE_TYPE_TRAITS_END()

namespace Inspector {

const ASCIILiteral InspectorDebuggerAgent::backtraceObjectGroup = "backtrace"_s;

WTF_MAKE_TZONE_ALLOCATED_IMPL(InspectorDebuggerAgent);
WTF_MAKE_TZONE_ALLOCATED_IMPL(InspectorDebuggerAgent::ProtocolBreakpoint);

// Objects created and retained by evaluating breakpoint actions are put into object groups
// according to the breakpoint action identifier assigned by the frontend. A breakpoint may
// have several object groups, and objects from several backend breakpoint action instances may
// create objects in the same group.
static String objectGroupForBreakpointAction(JSC::BreakpointActionID id)
{
    return makeString("breakpoint-action-"_s, id);
}

NODELETE static JSC::Debugger::BlackboxRange blackboxRange(const JSC::Debugger::Script& script)
{
    return {
        { OrdinalNumber::fromZeroBasedInt(script.startLine), OrdinalNumber::fromZeroBasedInt(script.startColumn) },
        { OrdinalNumber::fromZeroBasedInt(script.endLine), OrdinalNumber::fromZeroBasedInt(script.endColumn + 1) },
    };
}

static Protocol::Debugger::ScriptType scriptTypeForScript(const JSC::Debugger::Script& script)
{
    if (!script.sourceProvider)
        return Protocol::Debugger::ScriptType::Program;

    switch (script.sourceProvider->sourceType()) {
    case JSC::SourceProviderSourceType::Module:
#if USE(BUN_JSC_ADDITIONS)
    case JSC::SourceProviderSourceType::BunTranspiledModule:
    case JSC::SourceProviderSourceType::Synthetic:
#endif
        return Protocol::Debugger::ScriptType::Module;
    case JSC::SourceProviderSourceType::WebAssembly:
        return Protocol::Debugger::ScriptType::WebAssembly;
    case JSC::SourceProviderSourceType::Program:
    case JSC::SourceProviderSourceType::JSON:
    case JSC::SourceProviderSourceType::Text:
    case JSC::SourceProviderSourceType::ImportMap:
    // FIXME: Maybe it should be treated as a separate CSS type and not just Program?
    case JSC::SourceProviderSourceType::CSS:
        return Protocol::Debugger::ScriptType::Program;
    }

    ASSERT_NOT_REACHED();
    return Protocol::Debugger::ScriptType::Program;
}

static std::optional<JSC::Breakpoint::Action::Type> breakpointActionTypeForString(Protocol::ErrorString& errorString, const String& typeString)
{
    auto type = Protocol::Helpers::parseEnumValueFromString<Protocol::Debugger::BreakpointAction::Type>(typeString);
    if (!type) {
        errorString = makeString("Unknown breakpoint action type: "_s, typeString);
        return std::nullopt;
    }

    switch (*type) {
    case Protocol::Debugger::BreakpointAction::Type::Log:
        return JSC::Breakpoint::Action::Type::Log;

    case Protocol::Debugger::BreakpointAction::Type::Evaluate:
        return JSC::Breakpoint::Action::Type::Evaluate;

    case Protocol::Debugger::BreakpointAction::Type::Sound:
        return JSC::Breakpoint::Action::Type::Sound;

    case Protocol::Debugger::BreakpointAction::Type::Probe:
        return JSC::Breakpoint::Action::Type::Probe;
    }

    ASSERT_NOT_REACHED();
    return std::nullopt;
}

template <typename T>
static T parseBreakpointOptions(Protocol::ErrorString& errorString, RefPtr<JSON::Object>&& optionsMoveIn, Function<T(const String&, JSC::Breakpoint::ActionsVector&&, bool, size_t)> callback)
{
    const RefPtr options = WTF::move(optionsMoveIn);
    String condition;
    JSC::Breakpoint::ActionsVector actions;
    bool autoContinue = false;
    size_t ignoreCount = 0;

    if (options) {
        condition = options->getString("condition"_s);

        auto actionsPayload = options->getArray("actions"_s);
        if (auto count = actionsPayload ? actionsPayload->length() : 0) {
            actions.reserveInitialCapacity(count);

            for (unsigned i = 0; i < count; ++i) {
                auto actionObject = actionsPayload->get(i)->asObject();
                if (!actionObject) {
                    errorString = "Unexpected non-object item in given actions"_s;
                    return { };
                }

                String actionTypeString = actionObject->getString("type"_s);
                if (!actionTypeString) {
                    errorString = "Missing type for item in given actions"_s;
                    return { };
                }

                auto actionType = breakpointActionTypeForString(errorString, actionTypeString);
                if (!actionType)
                    return { };

                JSC::Breakpoint::Action action(*actionType);

                action.data = actionObject->getString("data"_s);

                // Specifying an identifier is optional. They are used to correlate probe samples
                // in the frontend across multiple backend probe actions and segregate object groups.
                action.id = actionObject->getInteger("id"_s).value_or(JSC::noBreakpointActionID);

                action.emulateUserGesture = actionObject->getBoolean("emulateUserGesture"_s).value_or(false);

                actions.append(WTF::move(action));
            }
        }

        autoContinue = options->getBoolean("autoContinue"_s).value_or(false);
        ignoreCount = options->getInteger("ignoreCount"_s).value_or(0);
    }

    return callback(condition, WTF::move(actions), autoContinue, ignoreCount);
}

std::optional<InspectorDebuggerAgent::ProtocolBreakpoint> InspectorDebuggerAgent::ProtocolBreakpoint::fromPayload(Protocol::ErrorString& errorString, JSC::SourceID sourceID, unsigned lineNumber, unsigned columnNumber, RefPtr<JSON::Object>&& options)
{
    return parseBreakpointOptions<std::optional<ProtocolBreakpoint>>(errorString, WTF::move(options), [&] (const String& condition, JSC::Breakpoint::ActionsVector&& actions, bool autoContinue, size_t ignoreCount) -> std::optional<ProtocolBreakpoint> {
        return ProtocolBreakpoint(sourceID, lineNumber, columnNumber, condition, WTF::move(actions), autoContinue, ignoreCount);
    });
}

std::optional<InspectorDebuggerAgent::ProtocolBreakpoint> InspectorDebuggerAgent::ProtocolBreakpoint::fromPayload(Protocol::ErrorString& errorString, const String& url, bool isRegex, unsigned lineNumber, unsigned columnNumber, RefPtr<JSON::Object>&& options)
{
    return parseBreakpointOptions<std::optional<ProtocolBreakpoint>>(errorString, WTF::move(options), [&] (const String& condition, JSC::Breakpoint::ActionsVector&& actions, bool autoContinue, size_t ignoreCount) -> std::optional<ProtocolBreakpoint> {
        return ProtocolBreakpoint(url, isRegex, lineNumber, columnNumber, condition, WTF::move(actions), autoContinue, ignoreCount);
    });
}

InspectorDebuggerAgent::ProtocolBreakpoint::ProtocolBreakpoint() = default;

InspectorDebuggerAgent::ProtocolBreakpoint::ProtocolBreakpoint(JSC::SourceID sourceID, unsigned lineNumber, unsigned columnNumber, const String& condition, JSC::Breakpoint::ActionsVector&& actions, bool autoContinue, size_t ignoreCount)
    : m_id(makeString(sourceID, ':', lineNumber, ':', columnNumber))
#if ASSERT_ENABLED
    , m_sourceID(sourceID)
#endif
    , m_lineNumber(lineNumber)
    , m_columnNumber(columnNumber)
    , m_condition(condition)
    , m_actions(WTF::move(actions))
    , m_autoContinue(autoContinue)
    , m_ignoreCount(ignoreCount)
{
}

InspectorDebuggerAgent::ProtocolBreakpoint::ProtocolBreakpoint(const String& url, bool isRegex, unsigned lineNumber, unsigned columnNumber, const String& condition, JSC::Breakpoint::ActionsVector&& actions, bool autoContinue, size_t ignoreCount)
    : m_id(makeString(isRegex ? "/"_s : ""_s, url, isRegex ? "/"_s : ""_s, ':', lineNumber, ':', columnNumber))
    , m_url(url)
    , m_isRegex(isRegex)
    , m_lineNumber(lineNumber)
    , m_columnNumber(columnNumber)
    , m_condition(condition)
    , m_actions(WTF::move(actions))
    , m_autoContinue(autoContinue)
    , m_ignoreCount(ignoreCount)
{
}

Ref<JSC::Breakpoint> InspectorDebuggerAgent::ProtocolBreakpoint::createDebuggerBreakpoint(JSC::BreakpointID debuggerBreakpointID, JSC::SourceID sourceID) const
{
    ASSERT(debuggerBreakpointID != JSC::noBreakpointID);
    ASSERT(sourceID != JSC::noSourceID);
    ASSERT(sourceID == m_sourceID || m_sourceID == JSC::noSourceID);

    auto debuggerBreakpoint = JSC::Breakpoint::create(debuggerBreakpointID, m_condition, copyToVector(m_actions), m_autoContinue, m_ignoreCount);
    debuggerBreakpoint->link(sourceID, m_lineNumber, m_columnNumber);
    return debuggerBreakpoint;
}

NEVER_INLINE bool InspectorDebuggerAgent::ProtocolBreakpoint::matchesScriptURL(const String& scriptURL) const
{
    JSC_REMOVABLE_DEFINITION(Inspector, &InspectorDebuggerAgent::ProtocolBreakpoint::matchesScriptURL);
    ASSERT(m_sourceID == JSC::noSourceID);

    if (m_isRegex) {
        JSC::Yarr::RegularExpression regex(m_url);
        return regex.match(scriptURL) != -1;
    }
    return m_url == scriptURL;
}

RefPtr<JSC::Breakpoint> InspectorDebuggerAgent::debuggerBreakpointFromPayload(Protocol::ErrorString& errorString, RefPtr<JSON::Object>&& options)
{
    return parseBreakpointOptions<RefPtr<JSC::Breakpoint>>(errorString, WTF::move(options), [](const String& condition, JSC::Breakpoint::ActionsVector&& actions, bool autoContinue, size_t ignoreCount) -> RefPtr<JSC::Breakpoint> {
        return SpecialBreakpoint::create(condition, WTF::move(actions), autoContinue, ignoreCount);
    });
}

InspectorDebuggerAgent::InspectorDebuggerAgent(AgentContext& context)
    : InspectorAgentBase("Debugger"_s)
    , m_frontendDispatcher(makeUniqueRef<DebuggerFrontendDispatcher>(context.frontendRouter))
    , m_backendDispatcher(DebuggerBackendDispatcher::create(protect(context.backendDispatcher), this))
    , m_debugger(*CheckedRef { context.environment }->debugger())
    , m_injectedScriptManager(context.injectedScriptManager)
{
    // FIXME: make pauseReason optional so that there was no need to init it with "other".
    clearPauseDetails();
}

InspectorDebuggerAgent::~InspectorDebuggerAgent()
{
    removeActiveAsyncCalls();
}

void InspectorDebuggerAgent::didCreateFrontendAndBackend()
{
}

void InspectorDebuggerAgent::willDestroyFrontendAndBackend(DisconnectReason reason)
{
    if (enabled())
        internalDisable(reason == DisconnectReason::InspectedTargetDestroyed);
}

void InspectorDebuggerAgent::internalEnable()
{
    m_enabled = true;

    m_debugger.setClient(this);
    m_debugger.addObserver(*this);

    for (auto* listener : copyToVector(m_listeners))
        listener->debuggerWasEnabled();

    for (auto& [sourceID, script] : m_scripts)
        setBlackboxConfiguration(sourceID, script);
}

void InspectorDebuggerAgent::internalDisable(bool isBeingDestroyed)
{
    for (auto* listener : copyToVector(m_listeners))
        listener->debuggerWasDisabled();

    m_debugger.setClient(nullptr);
    m_debugger.removeObserver(*this, isBeingDestroyed);

    clearInspectorBreakpointState();

    if (!isBeingDestroyed)
        m_debugger.deactivateBreakpoints();

    clearAsyncStackTraceData();

    m_enabled = false;
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::enable()
{
    if (enabled())
        return makeUnexpected("Debugger domain already enabled"_s);

    internalEnable();

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::disable()
{
    internalDisable(false);

    return { };
}

bool InspectorDebuggerAgent::breakpointsActive() const
{
    return m_debugger.breakpointsActive();
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setAsyncStackTraceDepth(int depth)
{
    if (m_asyncStackTraceDepth == depth)
        return { };

    if (depth < 0)
        return makeUnexpected("Unexpected negative depth"_s);

    m_asyncStackTraceDepth = depth;

    if (!m_asyncStackTraceDepth)
        clearAsyncStackTraceData();

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setBreakpointsActive(bool active)
{
    if (active)
        m_debugger.activateBreakpoints();
    else
        m_debugger.deactivateBreakpoints();

    return { };
}

bool InspectorDebuggerAgent::isPaused() const
{
    return m_debugger.isPaused();
}

void InspectorDebuggerAgent::setSuppressAllPauses(bool suppress)
{
    m_debugger.setSuppressAllPauses(suppress);
}

void InspectorDebuggerAgent::updatePauseReasonAndData(DebuggerFrontendDispatcher::Reason reason, RefPtr<JSON::Object>&& data)
{
    if (m_pauseReason != DebuggerFrontendDispatcher::Reason::Other && m_pauseReason != DebuggerFrontendDispatcher::Reason::BlackboxedScript) {
        m_lastPauseReason = m_pauseReason;
        m_lastPauseData = WTF::move(m_pauseData);
    }

    m_pauseReason = reason;
    m_pauseData = WTF::move(data);
}

static Ref<JSON::Object> buildAssertPauseReason(const String& message)
{
    auto reason = Protocol::Debugger::AssertPauseReason::create().release();
    if (!message.isNull())
        reason->setMessage(message);
    return *reason->asObject();
}

static Ref<JSON::Object> buildCSPViolationPauseReason(const String& directiveText)
{
    auto reason = Protocol::Debugger::CSPViolationPauseReason::create()
        .setDirective(directiveText)
        .release();
    return *reason->asObject();
}

RefPtr<JSON::Object> InspectorDebuggerAgent::buildBreakpointPauseReason(JSC::BreakpointID debuggerBreakpointID)
{
    ASSERT(debuggerBreakpointID != JSC::noBreakpointID);

    for (auto& [protocolBreakpointID, debuggerBreakpoints] : m_debuggerBreakpointsForProtocolBreakpointID) {
        for (auto& debuggerBreakpoint : debuggerBreakpoints) {
            if (debuggerBreakpoint->id() == debuggerBreakpointID) {
                auto reason = Protocol::Debugger::BreakpointPauseReason::create()
                    .setBreakpointId(protocolBreakpointID)
                    .release();
                return reason->asObject();
            }
        }
    }

    return nullptr;
}

RefPtr<JSON::Object> InspectorDebuggerAgent::buildExceptionPauseReason(JSC::JSValue exception, const InjectedScript& injectedScript)
{
    ASSERT(exception);
    if (!exception)
        return nullptr;

    ASSERT(!injectedScript.hasNoValue());
    if (injectedScript.hasNoValue())
        return nullptr;

    auto exceptionValue = injectedScript.wrapObject(exception, InspectorDebuggerAgent::backtraceObjectGroup);
    if (!exceptionValue)
        return nullptr;

    return exceptionValue->asObject();
}

void InspectorDebuggerAgent::handleConsoleAssert(const String& message)
{
    if (!breakpointsActive())
        return;

    if (!m_pauseOnAssertionsBreakpoint)
        return;

    breakProgram(DebuggerFrontendDispatcher::Reason::Assert, buildAssertPauseReason(message), m_pauseOnAssertionsBreakpoint.copyRef());
}

InspectorDebuggerAgent::AsyncCallIdentifier InspectorDebuggerAgent::asyncCallIdentifier(AsyncCallType asyncCallType, uint64_t callbackId)
{
    return std::make_pair(static_cast<unsigned>(asyncCallType), callbackId);
}

void InspectorDebuggerAgent::didScheduleAsyncCall(JSC::JSGlobalObject* globalObject, AsyncCallType asyncCallType, uint64_t callbackId, bool singleShot)
{
    if (!m_asyncStackTraceDepth)
        return;

    if (!breakpointsActive())
        return;

    Ref<ScriptCallStack> callStack = createScriptCallStack(globalObject, m_asyncStackTraceDepth);
    if (!callStack->size())
        return;

    didScheduleAsyncCall(WTF::move(callStack), asyncCallType, callbackId, singleShot, currentParentStackTrace());
}

void InspectorDebuggerAgent::didScheduleAsyncCall(Ref<ScriptCallStack>&& callStack, AsyncCallType asyncCallType, uint64_t callbackId, bool singleShot, RefPtr<AsyncStackTrace>&& parent)
{
    if (!m_asyncStackTraceDepth)
        return;

    if (!breakpointsActive())
        return;

    if (!callStack->size())
        return;

    auto identifier = asyncCallIdentifier(asyncCallType, callbackId);
    auto asyncStackTrace = AsyncStackTrace::create(WTF::move(callStack), singleShot, WTF::move(parent));

    m_pendingAsyncCalls.set(identifier, WTF::move(asyncStackTrace));
}

void InspectorDebuggerAgent::didCancelAsyncCall(AsyncCallType asyncCallType, uint64_t callbackId)
{
    if (!m_asyncStackTraceDepth)
        return;

    auto identifier = asyncCallIdentifier(asyncCallType, callbackId);
    auto asyncStackTrace = m_pendingAsyncCalls.get(identifier);
    if (!asyncStackTrace)
        return;

    asyncStackTrace->didCancelAsyncCall();

    if (m_currentAsyncCallIdentifierStack.contains(identifier))
        return;

    m_pendingAsyncCalls.remove(identifier);
}

void InspectorDebuggerAgent::willDispatchAsyncCall(AsyncCallType asyncCallType, uint64_t callbackId)
{
    if (!m_asyncStackTraceDepth)
        return;

    // A call can be scheduled before the Inspector is opened, or while async stack
    // traces are disabled. If no call data exists, do nothing.
    auto identifier = asyncCallIdentifier(asyncCallType, callbackId);
    auto asyncStackTrace = m_pendingAsyncCalls.get(identifier);
    if (!asyncStackTrace)
        return;

    asyncStackTrace->willDispatchAsyncCall(m_asyncStackTraceDepth);

    activeAsyncCalls().append(Ref { *asyncStackTrace });
    m_currentAsyncCallIdentifierStack.append(WTF::move(identifier));
}

void InspectorDebuggerAgent::didDispatchAsyncCall(AsyncCallType asyncCallType, uint64_t callbackId)
{
    if (!m_asyncStackTraceDepth)
        return;

    auto identifier = asyncCallIdentifier(asyncCallType, callbackId);
    auto asyncStackTrace = m_pendingAsyncCalls.get(identifier);
    if (!asyncStackTrace)
        return;

    asyncStackTrace->didDispatchAsyncCall();

    removeActiveAsyncCall(*asyncStackTrace);
    m_currentAsyncCallIdentifierStack.removeLast(identifier);

    if (asyncStackTrace->isPending() || m_currentAsyncCallIdentifierStack.contains(identifier))
        return;

    m_pendingAsyncCalls.remove(identifier);
}

AsyncStackTrace* InspectorDebuggerAgent::currentParentStackTrace() const
{
    if (!m_asyncStackTraceDepth)
        return nullptr;

    auto& activeCalls = activeAsyncCalls();
    if (activeCalls.isEmpty())
        return nullptr;

    return activeCalls.last().ptr();
}

static Ref<Protocol::Debugger::Location> buildDebuggerLocation(const JSC::Breakpoint& debuggerBreakpoint)
{
    ASSERT(debuggerBreakpoint.isResolved());

    auto location = Protocol::Debugger::Location::create()
        .setScriptId(String::number(debuggerBreakpoint.sourceID()))
        .setLineNumber(debuggerBreakpoint.lineNumber())
        .release();
    location->setColumnNumber(debuggerBreakpoint.columnNumber());
    return location;
}

static bool parseLocation(Protocol::ErrorString& errorString, const JSON::Object& location, JSC::SourceID& sourceID, unsigned& lineNumber, unsigned& columnNumber)
{
    auto lineNumberValue = location.getInteger("lineNumber"_s);
    if (!lineNumberValue) {
        errorString = "Unexpected non-integer lineNumber in given location"_s;
        sourceID = JSC::noSourceID;
        return false;
    }

    lineNumber = *lineNumberValue;

    auto scriptIDStr = location.getString("scriptId"_s);
    if (!scriptIDStr) {
        sourceID = JSC::noSourceID;
        errorString = "Unexepcted non-string scriptId in given location"_s;
        return false;
    }

    sourceID = parseIntegerAllowingTrailingJunk<JSC::SourceID>(scriptIDStr).value_or(0);
    columnNumber = location.getInteger("columnNumber"_s).value_or(0);
    return true;
}

Protocol::ErrorStringOr<std::tuple<Protocol::Debugger::BreakpointId, Ref<JSON::ArrayOf<Protocol::Debugger::Location>>>> InspectorDebuggerAgent::setBreakpointByUrl(int lineNumber, const String& url, const String& urlRegex, std::optional<int>&& columnNumber, RefPtr<JSON::Object>&& options)
{
    if (!url == !urlRegex)
        return makeUnexpected("Either url or urlRegex must be specified"_s);

    Protocol::ErrorString errorString;

    auto protocolBreakpoint = ProtocolBreakpoint::fromPayload(errorString, !!url ? url : urlRegex, !!urlRegex, lineNumber, columnNumber.value_or(0), WTF::move(options));
    if (!protocolBreakpoint)
        return makeUnexpected(errorString);

    if (m_protocolBreakpointForProtocolBreakpointID.contains(protocolBreakpoint->id()))
        return makeUnexpected("Breakpoint for given location already exists."_s);

    m_protocolBreakpointForProtocolBreakpointID.set(protocolBreakpoint->id(), *protocolBreakpoint);

    auto locations = JSON::ArrayOf<Protocol::Debugger::Location>::create();

    for (auto& [sourceID, script] : m_scripts) {
        String scriptURLForBreakpoints = !script.sourceURL.isEmpty() ? script.sourceURL : script.url;
        if (!protocolBreakpoint->matchesScriptURL(scriptURLForBreakpoints))
            continue;

        auto debuggerBreakpoint = protocolBreakpoint->createDebuggerBreakpoint(m_nextDebuggerBreakpointID++, sourceID);

        if (!resolveBreakpoint(script, debuggerBreakpoint))
            continue;

        if (!setBreakpoint(debuggerBreakpoint))
            continue;

        didSetBreakpoint(*protocolBreakpoint, debuggerBreakpoint);

        locations->addItem(buildDebuggerLocation(debuggerBreakpoint));
    }

    return { { protocolBreakpoint->id(), WTF::move(locations) } };
}

Protocol::ErrorStringOr<std::tuple<Protocol::Debugger::BreakpointId, Ref<Protocol::Debugger::Location>>> InspectorDebuggerAgent::setBreakpoint(Ref<JSON::Object>&& locationMoveIn, RefPtr<JSON::Object>&& options)
{
    const Ref location = WTF::move(locationMoveIn);
    Protocol::ErrorString errorString;

    JSC::SourceID sourceID;
    unsigned lineNumber;
    unsigned columnNumber;
    if (!parseLocation(errorString, location, sourceID, lineNumber, columnNumber))
        return makeUnexpected(errorString);

    auto scriptIterator = m_scripts.find(sourceID);
    if (scriptIterator == m_scripts.end())
        return makeUnexpected("Missing script for scriptId in given location"_s);

    auto protocolBreakpoint = ProtocolBreakpoint::fromPayload(errorString, sourceID, lineNumber, columnNumber, WTF::move(options));
    if (!protocolBreakpoint)
        return makeUnexpected(errorString);

    // Don't save `protocolBreakpoint` in `m_protocolBreakpointForProtocolBreakpointID` because it
    // was set specifically for the given `sourceID`, which is unique, meaning that it will never
    // be used inside `InspectorDebuggerAgent::didParseSource`.

    auto debuggerBreakpoint = protocolBreakpoint->createDebuggerBreakpoint(m_nextDebuggerBreakpointID++, sourceID);

    if (!resolveBreakpoint(scriptIterator->value, debuggerBreakpoint))
        return makeUnexpected("Could not resolve breakpoint"_s);

    if (!setBreakpoint(debuggerBreakpoint))
        return makeUnexpected("Breakpoint for given location already exists"_s);

    didSetBreakpoint(*protocolBreakpoint, debuggerBreakpoint);

    return { { protocolBreakpoint->id(), buildDebuggerLocation(debuggerBreakpoint) } };
}

void InspectorDebuggerAgent::didSetBreakpoint(ProtocolBreakpoint& protocolBreakpoint, JSC::Breakpoint& debuggerBreakpoint)
{
    auto& debuggerBreakpoints = m_debuggerBreakpointsForProtocolBreakpointID.ensure(protocolBreakpoint.id(), [] {
        return JSC::BreakpointsVector();
    }).iterator->value;

    debuggerBreakpoints.append(debuggerBreakpoint);
}

bool InspectorDebuggerAgent::resolveBreakpoint(const JSC::Debugger::Script& script, JSC::Breakpoint& debuggerBreakpoint)
{
    // FIXME: Support breakpoints in WebAssembly.
    if (scriptTypeForScript(script) == Protocol::Debugger::ScriptType::WebAssembly)
        return false;

    if (debuggerBreakpoint.lineNumber() < static_cast<unsigned>(script.startLine) || static_cast<unsigned>(script.endLine) < debuggerBreakpoint.lineNumber())
        return false;

    return m_debugger.resolveBreakpoint(debuggerBreakpoint, protect(script.sourceProvider).get());
}

bool InspectorDebuggerAgent::setBreakpoint(JSC::Breakpoint& debuggerBreakpoint)
{
    JSC::JSLockHolder locker(m_debugger.vm());
    return m_debugger.setBreakpoint(debuggerBreakpoint);
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::removeBreakpoint(const Protocol::Debugger::BreakpointId& protocolBreakpointID)
{
    m_protocolBreakpointForProtocolBreakpointID.remove(protocolBreakpointID);

    for (auto& debuggerBreakpoint : m_debuggerBreakpointsForProtocolBreakpointID.take(protocolBreakpointID)) {
        for (const auto& action : debuggerBreakpoint->actions())
            injectedScriptManager().releaseObjectGroup(objectGroupForBreakpointAction(action.id));

        JSC::JSLockHolder locker(m_debugger.vm());
        m_debugger.removeBreakpoint(debuggerBreakpoint);
    }

    return { };
}

static String functionName(JSC::InternalFunction& internalFunction)
{
    return internalFunction.name();
}

NODELETE static String functionName(JSC::NativeExecutable& nativeExecutable)
{
    return nativeExecutable.name();
}

NODELETE static String functionName(JSC::FunctionExecutable& functionExecutable)
{
    return functionExecutable.ecmaOrInferredName().string();
}

NODELETE static String functionName(JSC::CodeBlock& codeBlock)
{
    if (auto* functionExecutable = dynamicDowncast<JSC::FunctionExecutable>(codeBlock.ownerExecutable()))
        return functionName(*functionExecutable);

    return nullString();
}

NODELETE static String functionName(JSC::CallFrame* callFrame)
{
    if (callFrame->isNativeCalleeFrame())
        return nullString();

    if (auto* codeBlock = callFrame->codeBlock())
        return functionName(*codeBlock);

    if (auto* jsFunction = dynamicDowncast<JSC::JSFunction>(callFrame->jsCallee())) {
        if (auto* nativeExecutable = dynamicDowncast<JSC::NativeExecutable>(jsFunction->executable()))
            return functionName(*nativeExecutable);
    }

    return nullString();
}

#if ENABLE(JIT)

struct ReplacedNativeExecutable {
    ~ReplacedNativeExecutable()
    {
        if (!nativeExecutable)
            return;

        auto restoreJITCode = [&](JSC::CodeSpecializationKind kind) {
            RefPtr<JSC::JITCode> originalJITCode;
            CodePtr<JSC::JSEntryPtrTag> oldArityJITCodeRef;
            switch (kind) {
            case JSC::CodeSpecializationKind::CodeForCall:
                originalJITCode = WTF::move(callJITCode);
                oldArityJITCodeRef = WTF::move(callArityJITCode);
                break;

            case JSC::CodeSpecializationKind::CodeForConstruct:
                originalJITCode = WTF::move(constructJITCode);
                oldArityJITCodeRef = WTF::move(constructArityJITCode);
                break;
            }

            if (!originalJITCode)
                return;

            nativeExecutable->swapGeneratedJITCodeForDebugger(kind, WTF::move(originalJITCode));
            nativeExecutable->swapGeneratedJITCodeWithArityCheckForDebugger(kind, oldArityJITCodeRef);
        };

        restoreJITCode(JSC::CodeSpecializationKind::CodeForCall);
        restoreJITCode(JSC::CodeSpecializationKind::CodeForConstruct);
    }

    JSC::Weak<JSC::NativeExecutable> nativeExecutable;

    RefPtr<JSC::JITCode> callJITCode;
    CodePtr<JSC::JSEntryPtrTag> callArityJITCode;

    RefPtr<JSC::JITCode> constructJITCode;
    CodePtr<JSC::JSEntryPtrTag> constructArityJITCode;

    size_t matchCount { 0 };

    friend inline bool operator==(const Box<ReplacedNativeExecutable>& a, const Box<ReplacedNativeExecutable>& b)
    {
        return a && b && a->nativeExecutable.get() == b->nativeExecutable.get();
    }

    friend inline bool operator==(const Box<ReplacedNativeExecutable>& a, const JSC::NativeExecutable* b)
    {
        return a && a->nativeExecutable.get() == b;
    }
};

static Lock s_replacedNativeExecutablesLock;
NODELETE static Vector<Box<ReplacedNativeExecutable>>& replacedNativeExecutables() WTF_REQUIRES_LOCK(s_replacedNativeExecutablesLock)
{
    ASSERT(s_replacedNativeExecutablesLock.isHeld());
    static NeverDestroyed<Vector<Box<ReplacedNativeExecutable>>> replacedNativeExecutables;
    return replacedNativeExecutables;
}

struct ReplacedInternalFunction {
    ~ReplacedInternalFunction()
    {
        auto* function = internalFunction.get();
        if (!function)
            return;

        function->setNativeFunctionForDebugger(JSC::CodeSpecializationKind::CodeForCall, callFunction);
        function->setNativeFunctionForDebugger(JSC::CodeSpecializationKind::CodeForConstruct, constructFunction);
    }

    JSC::Weak<JSC::InternalFunction> internalFunction;

    JSC::TaggedNativeFunction callFunction;
    JSC::TaggedNativeFunction constructFunction;

    size_t matchCount { 0 };

    friend inline bool operator==(const Box<ReplacedInternalFunction>& a, const Box<ReplacedInternalFunction>& b)
    {
        return a && b && a->internalFunction.get() == b->internalFunction.get();
    }

    friend inline bool operator==(const Box<ReplacedInternalFunction>& a, const JSC::InternalFunction* b)
    {
        return a && a->internalFunction.get() == b;
    }
};

static Lock s_replacedInternalFunctionsLock;
NODELETE static Vector<Box<ReplacedInternalFunction>>& replacedInternalFunctions() WTF_REQUIRES_LOCK(s_replacedInternalFunctionsLock)
{
    ASSERT(s_replacedInternalFunctionsLock.isHeld());
    static NeverDestroyed<Vector<Box<ReplacedInternalFunction>>> replacedInternalFunctions;
    return replacedInternalFunctions;
}

static JSC::EncodedJSValue internalFunctionWithDebuggerHook(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame, JSC::CodeSpecializationKind kind)
{
    auto* internalFunction = dynamicDowncast<JSC::InternalFunction>(callFrame->jsCallee());

    JSC::TaggedNativeFunction original;
    {
        Locker locker { s_replacedInternalFunctionsLock };
        auto index = replacedInternalFunctions().find(internalFunction);
        auto& replacedInternalFunction = replacedInternalFunctions()[index];
        switch (kind) {
        case JSC::CodeSpecializationKind::CodeForCall:
            original = replacedInternalFunction->callFunction;
            break;

        case JSC::CodeSpecializationKind::CodeForConstruct:
            original = replacedInternalFunction->constructFunction;
            break;
        }
    }

    if (auto* debugger = globalObject->debugger())
        debugger->willCallInternalFunction(*internalFunction);

    return original(globalObject, callFrame);
}

JSC_DECLARE_HOST_FUNCTION(internalFunctionCallWithDebuggerHook);
JSC_DEFINE_HOST_FUNCTION(internalFunctionCallWithDebuggerHook, (JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame))
{
    return internalFunctionWithDebuggerHook(globalObject, callFrame, JSC::CodeSpecializationKind::CodeForCall);
}

JSC_DECLARE_HOST_FUNCTION(internalFunctionConstructWithDebuggerHook);
JSC_DEFINE_HOST_FUNCTION(internalFunctionConstructWithDebuggerHook, (JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame))
{
    return internalFunctionWithDebuggerHook(globalObject, callFrame, JSC::CodeSpecializationKind::CodeForConstruct);
}

#endif // ENABLE(JIT)

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::addSymbolicBreakpoint(const String& symbol, std::optional<bool>&& caseSensitive, std::optional<bool>&& isRegex, RefPtr<JSON::Object>&& options)
{
    Protocol::ErrorString errorString;

    auto breakpoint = debuggerBreakpointFromPayload(errorString, WTF::move(options));
    if (!breakpoint)
        return makeUnexpected(errorString);

    {
        SymbolicBreakpoint symbolicBreakpoint;
        symbolicBreakpoint.symbol = symbol;
        if (caseSensitive)
            symbolicBreakpoint.caseSensitive = *caseSensitive;
        if (isRegex)
            symbolicBreakpoint.isRegex = *isRegex;
        symbolicBreakpoint.specialBreakpoint = WTF::move(breakpoint);

        if (!m_symbolicBreakpoints.appendIfNotContains(WTF::move(symbolicBreakpoint)))
            return makeUnexpected("Symbolic breakpoint for given symbol, given caseSensitive, and given isRegex already exists"_s);
    }

    auto& symbolicBreakpoint = m_symbolicBreakpoints.last();

    {
        JSC::JSLockHolder locker(m_debugger.vm());

        m_debugger.forEachRegisteredCodeBlock([&] (JSC::CodeBlock* codeBlock) {
            if (symbolicBreakpoint.matches(functionName(*codeBlock)))
                codeBlock->addBreakpoint(1);
        });
    }

#if ENABLE(JIT)
    {
        JSC::DeferGCForAWhile deferGC(m_debugger.vm());
        m_debugger.vm().notifyDebuggerHookInjected();

        JSC::MarkedVector<JSC::NativeExecutable*> foundNativeExecutables;
        JSC::MarkedVector<JSC::InternalFunction*> foundInternalFunctions;
        {
            JSC::HeapIterationScope iterationScope(m_debugger.vm().heap);
            m_debugger.vm().heap.objectSpace().forEachLiveCell(iterationScope, [&] (JSC::HeapCell* cell, JSC::HeapCell::Kind kind) {
                if (isJSCellKind(kind)) {
                    if (auto* nativeExecutable = dynamicDowncast<JSC::NativeExecutable>(static_cast<JSC::JSCell*>(cell)))
                        foundNativeExecutables.append(nativeExecutable);
                    else if (auto* internalFunction = dynamicDowncast<JSC::InternalFunction>(static_cast<JSC::JSCell*>(cell)))
                        foundInternalFunctions.append(internalFunction);
                }

                return IterationStatus::Continue;
            });
        }

        JSC::MarkedVector<JSC::NativeExecutable*> newNativeExecutables;
        {
            Locker locker { s_replacedNativeExecutablesLock };
            auto& existingReplacedNativeExecutables = replacedNativeExecutables();

            for (auto* nativeExecutable : WTF::move(foundNativeExecutables)) {
                if (auto existingIndex = existingReplacedNativeExecutables.find(nativeExecutable); existingIndex == notFound)
                    newNativeExecutables.append(nativeExecutable);
                else if (symbolicBreakpoint.matches(functionName(*nativeExecutable)))
                    ++existingReplacedNativeExecutables[existingIndex]->matchCount;
            }
        }
        for (auto* nativeExecutable : WTF::move(newNativeExecutables))
            didCreateNativeExecutable(*nativeExecutable);

        JSC::MarkedVector<JSC::InternalFunction*> newInternalFunctions;
        {
            Locker locker { s_replacedInternalFunctionsLock };
            auto& existingReplacedInternalFunctions = replacedInternalFunctions();

            for (auto* internalFunction : WTF::move(foundInternalFunctions)) {
                if (auto existingIndex = existingReplacedInternalFunctions.find(internalFunction); existingIndex == notFound)
                    newInternalFunctions.append(internalFunction);
                else if (symbolicBreakpoint.matches(functionName(*internalFunction)))
                    ++existingReplacedInternalFunctions[existingIndex]->matchCount;
            }
        }
        for (auto* internalFunction : WTF::move(newInternalFunctions))
            didCreateInternalFunction(*internalFunction);
    }
#endif

    // FIXME: <https://webkit.org/b/243994> Web Inspector: Debugger: symbolic breakpoints should work with intrinsic functions
    // FIXME: <https://webkit.org/b/243717> Web Inspector: Debugger: symbolic breakpoints should work when functions change their `name`

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::removeSymbolicBreakpoint(const String& symbol, std::optional<bool>&& caseSensitive, std::optional<bool>&& isRegex)
{
    SymbolicBreakpoint symbolicBreakpoint;
    symbolicBreakpoint.symbol = symbol;
    if (caseSensitive)
        symbolicBreakpoint.caseSensitive = *caseSensitive;
    if (isRegex)
        symbolicBreakpoint.isRegex = *isRegex;

    if (!m_symbolicBreakpoints.removeAll(symbolicBreakpoint))
        return makeUnexpected("Missing symbolic breakpoint for given symbol, given caseSensitive, and given isRegex"_s);

    {
        JSC::JSLockHolder locker(m_debugger.vm());

        m_debugger.forEachRegisteredCodeBlock([&] (JSC::CodeBlock* codeBlock) {
            if (symbolicBreakpoint.matches(functionName(*codeBlock)))
                codeBlock->removeBreakpoint(1);
        });
    }

#if ENABLE(JIT)
    {
        Locker locker { s_replacedNativeExecutablesLock };

        replacedNativeExecutables().removeAllMatching([&](auto& replacedNativeExecutable) {
            if (!replacedNativeExecutable->nativeExecutable)
                return true;

            if (&replacedNativeExecutable->nativeExecutable->vm() != &m_debugger.vm())
                return false;

            if (symbolicBreakpoint.matches(functionName(*replacedNativeExecutable->nativeExecutable))) {
                ASSERT(replacedNativeExecutable->matchCount);
                if (!--replacedNativeExecutable->matchCount)
                    return true;
            }

            return false;
        });
    }

    {
        Locker locker { s_replacedInternalFunctionsLock };

        replacedInternalFunctions().removeAllMatching([&] (auto& replacedInternalFunction) {
            if (!replacedInternalFunction->internalFunction)
                return true;

            if (&replacedInternalFunction->internalFunction->vm() != &m_debugger.vm())
                return false;

            if (symbolicBreakpoint.matches(functionName(*replacedInternalFunction->internalFunction))) {
                ASSERT(replacedInternalFunction->matchCount);
                if (!--replacedInternalFunction->matchCount)
                    return true;
            }

            return false;
        });
    }
#endif

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::continueUntilNextRunLoop()
{
    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    auto resumeResult = resume();
    if (!resumeResult)
        return makeUnexpected(resumeResult.error());

    m_enablePauseWhenIdle = true;

    registerIdleHandler();

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::continueToLocation(Ref<JSON::Object>&& locationMoveIn)
{
    const Ref location = WTF::move(locationMoveIn);
    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    if (m_continueToLocationDebuggerBreakpoint) {
        m_debugger.removeBreakpoint(*m_continueToLocationDebuggerBreakpoint);
        m_continueToLocationDebuggerBreakpoint = nullptr;
    }

    JSC::SourceID sourceID;
    unsigned lineNumber;
    unsigned columnNumber;
    if (!parseLocation(errorString, location, sourceID, lineNumber, columnNumber))
        return makeUnexpected(errorString);

    auto scriptIterator = m_scripts.find(sourceID);
    if (scriptIterator == m_scripts.end()) {
        m_debugger.continueProgram();
        m_frontendDispatcher->resumed();
        return makeUnexpected("Missing script for scriptId in given location"_s);
    }

    auto protocolBreakpoint = ProtocolBreakpoint::fromPayload(errorString, sourceID, lineNumber, columnNumber);
    if (!protocolBreakpoint)
        return makeUnexpected(errorString);

    // Don't save `protocolBreakpoint` in `m_protocolBreakpointForProtocolBreakpointID` because it
    // is a temporary breakpoint that will be removed as soon as `location` is reached.

    auto debuggerBreakpoint = protocolBreakpoint->createDebuggerBreakpoint(m_nextDebuggerBreakpointID++, sourceID);

    if (!resolveBreakpoint(scriptIterator->value, debuggerBreakpoint)) {
        m_debugger.continueProgram();
        m_frontendDispatcher->resumed();
        return makeUnexpected("Could not resolve breakpoint"_s);
    }

    if (!setBreakpoint(debuggerBreakpoint)) {
        // There is an existing breakpoint at this location. Instead of
        // acting like a series of steps, just resume and we will either
        // hit this new breakpoint or not.
        m_debugger.continueProgram();
        m_frontendDispatcher->resumed();
        return { };
    }

    m_continueToLocationDebuggerBreakpoint = WTF::move(debuggerBreakpoint);

    // Treat this as a series of steps until reaching the new breakpoint.
    // So don't issue a resumed event unless we exit the VM without pausing.
    willStepAndMayBecomeIdle();
    m_debugger.continueProgram();

    return { };
}

Protocol::ErrorStringOr<Ref<JSON::ArrayOf<Protocol::GenericTypes::SearchMatch>>> InspectorDebuggerAgent::searchInContent(const Protocol::Debugger::ScriptId& scriptId, const String& query, std::optional<bool>&& caseSensitive, std::optional<bool>&& isRegex)
{
    auto it = m_scripts.find(parseIntegerAllowingTrailingJunk<JSC::SourceID>(scriptId).value_or(0));
    if (it == m_scripts.end())
        return makeUnexpected("Missing script for given scriptId"_s);

    return ContentSearchUtilities::searchInTextByLines(it->value.source, query, caseSensitive.value_or(false), isRegex.value_or(false));
}

Protocol::ErrorStringOr<String> InspectorDebuggerAgent::getScriptSource(const Protocol::Debugger::ScriptId& scriptId)
{
    auto it = m_scripts.find(parseIntegerAllowingTrailingJunk<JSC::SourceID>(scriptId).value_or(0));
    if (it == m_scripts.end())
        return makeUnexpected("Missing script for given scriptId"_s);

    return it->value.source;
}

Protocol::ErrorStringOr<Ref<Protocol::Debugger::FunctionDetails>> InspectorDebuggerAgent::getFunctionDetails(const String& functionId)
{
    Protocol::ErrorString errorString;

    auto injectedScript = injectedScriptManager().injectedScriptForObjectId(functionId);
    if (injectedScript.hasNoValue())
        return makeUnexpected("Missing injected script for given functionId"_s);

    RefPtr<Protocol::Debugger::FunctionDetails> details;
    injectedScript.getFunctionDetails(errorString, functionId, details);
    if (!details)
        return makeUnexpected(errorString);

    return details.releaseNonNull();
}

Protocol::ErrorStringOr<Ref<JSON::ArrayOf<Protocol::Debugger::Location>>> InspectorDebuggerAgent::getBreakpointLocations(Ref<JSON::Object>&& start, Ref<JSON::Object>&& end)
{
    Protocol::ErrorString errorString;

    JSC::SourceID startSourceID;
    unsigned startLineNumber;
    unsigned startColumnNumber;
    if (!parseLocation(errorString, WTF::move(start), startSourceID, startLineNumber, startColumnNumber))
        return makeUnexpected(errorString);

    JSC::SourceID endSourceID;
    unsigned endLineNumber;
    unsigned endColumnNumber;
    if (!parseLocation(errorString, WTF::move(end), endSourceID, endLineNumber, endColumnNumber))
        return makeUnexpected(errorString);

    if (startSourceID != endSourceID)
        return makeUnexpected("Must have same scriptId for given start and given end"_s);

    if (endLineNumber < startLineNumber)
        return makeUnexpected("Cannot have lineNumber of given end be before lineNumber of given start"_s);

    if (startLineNumber == endLineNumber && endColumnNumber < startColumnNumber)
        return makeUnexpected("Cannot have columnNumber of given end be before columnNumber of given start"_s);

    auto scriptIterator = m_scripts.find(startSourceID);
    if (scriptIterator == m_scripts.end())
        return makeUnexpected("Missing script for scriptId in given start"_s);

    // FIXME: Support breakpoints in WebAssembly.
    if (scriptTypeForScript(scriptIterator->value) == Protocol::Debugger::ScriptType::WebAssembly)
        return makeUnexpected("WebAssembly breakpoints are not supported"_s);

    auto protocolLocations = JSON::ArrayOf<Protocol::Debugger::Location>::create();
    m_debugger.forEachBreakpointLocation(startSourceID, protect(scriptIterator->value.sourceProvider).get(), startLineNumber, startColumnNumber, endLineNumber, endColumnNumber, [&](int lineNumber, int columnNumber) {
        auto protocolLocation = Protocol::Debugger::Location::create()
            .setScriptId(String::number(startSourceID))
            .setLineNumber(lineNumber)
            .release();
        protocolLocation->setColumnNumber(columnNumber);
        protocolLocations->addItem(WTF::move(protocolLocation));
    });
    return protocolLocations;
}

void InspectorDebuggerAgent::schedulePauseAtNextOpportunity(DebuggerFrontendDispatcher::Reason reason, RefPtr<JSON::Object>&& data)
{
    if (m_javaScriptPauseScheduled && m_debugger.isPauseAtNextOpportunityScheduled())
        return;

    m_javaScriptPauseScheduled = true;

    updatePauseReasonAndData(reason, WTF::move(data));

    JSC::JSLockHolder locker(m_debugger.vm());
    m_debugger.schedulePauseAtNextOpportunity();
}

void InspectorDebuggerAgent::cancelPauseAtNextOpportunity()
{
    if (!m_javaScriptPauseScheduled)
        return;

    m_javaScriptPauseScheduled = false;

    clearPauseDetails();
    m_debugger.cancelPauseAtNextOpportunity();
    m_enablePauseWhenIdle = false;
}

bool InspectorDebuggerAgent::schedulePauseForSpecialBreakpoint(JSC::Breakpoint& breakpoint, DebuggerFrontendDispatcher::Reason reason, RefPtr<JSON::Object>&& data)
{
    JSC::JSLockHolder locker(m_debugger.vm());

    if (!m_debugger.schedulePauseForSpecialBreakpoint(breakpoint))
        return false;

    downcast<SpecialBreakpoint>(breakpoint).setPauseReasonAndData(reason, WTF::move(data));
    return true;
}

bool InspectorDebuggerAgent::cancelPauseForSpecialBreakpoint(JSC::Breakpoint& breakpoint)
{
    return m_debugger.cancelPauseForSpecialBreakpoint(breakpoint);
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::pause()
{
    schedulePauseAtNextOpportunity(DebuggerFrontendDispatcher::Reason::PauseOnNextStatement);

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::resume()
{
    if (!m_pausedGlobalObject && !m_javaScriptPauseScheduled)
        return makeUnexpected("Must be paused or waiting to pause"_s);

    cancelPauseAtNextOpportunity();
    m_debugger.continueProgram();
    m_conditionToDispatchResumed = ShouldDispatchResumed::WhenContinued;

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::stepNext()
{
    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    willStepAndMayBecomeIdle();
    m_debugger.stepNextExpression();

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::stepOver()
{
    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    willStepAndMayBecomeIdle();
    m_debugger.stepOverStatement();

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::stepInto()
{
    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    willStepAndMayBecomeIdle();
    m_debugger.stepIntoStatement();

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::stepOut()
{
    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    willStepAndMayBecomeIdle();
    m_debugger.stepOutOfFunction();

    return { };
}

void InspectorDebuggerAgent::registerIdleHandler()
{
    if (!m_registeredIdleCallback) {
        m_registeredIdleCallback = true;
        JSC::VM& vm = m_debugger.vm();
        vm.whenIdle([weakThis = WeakPtr { *this }]() {
            if (CheckedPtr agent = weakThis.get())
                agent->didBecomeIdle();
        });
    }
}

void InspectorDebuggerAgent::willStepAndMayBecomeIdle()
{
    // When stepping the backend must eventually trigger a "paused" or "resumed" event.
    // If the step causes us to exit the VM, then we should issue "resumed".
    m_conditionToDispatchResumed = ShouldDispatchResumed::WhenIdle;

    registerIdleHandler();
}

void InspectorDebuggerAgent::didBecomeIdle()
{
    m_registeredIdleCallback = false;

    if (m_conditionToDispatchResumed == ShouldDispatchResumed::WhenIdle) {
        cancelPauseAtNextOpportunity();
        m_debugger.continueProgram();
        m_frontendDispatcher->resumed();
    }

    m_conditionToDispatchResumed = ShouldDispatchResumed::No;

    if (m_enablePauseWhenIdle)
        std::ignore = pause();
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setPauseOnDebuggerStatements(bool enabled, RefPtr<JSON::Object>&& options)
{
    Protocol::ErrorString errorString;

    if (!enabled) {
        m_debugger.setPauseOnDebuggerStatementsBreakpoint(nullptr);
        return { };
    }

    auto breakpoint = debuggerBreakpointFromPayload(errorString, WTF::move(options));
    if (!breakpoint)
        return makeUnexpected(errorString);

    m_debugger.setPauseOnDebuggerStatementsBreakpoint(WTF::move(breakpoint));

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setPauseOnExceptions(const String& stateString, RefPtr<JSON::Object>&& options)
{
    Protocol::ErrorString errorString;

    RefPtr<JSC::Breakpoint> allExceptionsBreakpoint;
    RefPtr<JSC::Breakpoint> uncaughtExceptionsBreakpoint;

    if (stateString == "all"_s) {
        allExceptionsBreakpoint = debuggerBreakpointFromPayload(errorString, WTF::move(options));
        if (!allExceptionsBreakpoint)
            return makeUnexpected(errorString);
    } else if (stateString == "uncaught"_s) {
        uncaughtExceptionsBreakpoint = debuggerBreakpointFromPayload(errorString, WTF::move(options));
        if (!uncaughtExceptionsBreakpoint)
            return makeUnexpected(errorString);
    } else if (stateString != "none"_s)
        return makeUnexpected(makeString("Unknown state: "_s, stateString));

    m_debugger.setPauseOnAllExceptionsBreakpoint(WTF::move(allExceptionsBreakpoint));
    m_debugger.setPauseOnUncaughtExceptionsBreakpoint(WTF::move(uncaughtExceptionsBreakpoint));

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setPauseOnAssertions(bool enabled, RefPtr<JSON::Object>&& options)
{
    Protocol::ErrorString errorString;

    if (!enabled) {
        m_pauseOnAssertionsBreakpoint = nullptr;
        return { };
    }

    auto breakpoint = debuggerBreakpointFromPayload(errorString, WTF::move(options));
    if (!breakpoint)
        return makeUnexpected(errorString);

    m_pauseOnAssertionsBreakpoint = WTF::move(breakpoint);

    return { };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setPauseOnMicrotasks(bool enabled, RefPtr<JSON::Object>&& options)
{
    Protocol::ErrorString errorString;

    if (!enabled) {
        m_pauseOnMicrotasksBreakpoint = nullptr;
        return { };
    }

    auto breakpoint = debuggerBreakpointFromPayload(errorString, WTF::move(options));
    if (!breakpoint)
        return makeUnexpected(errorString);

    m_pauseOnMicrotasksBreakpoint = WTF::move(breakpoint);

    return { };
}

Protocol::ErrorStringOr<std::tuple<Ref<Protocol::Runtime::RemoteObject>, std::optional<bool> /* wasThrown */, std::optional<int> /* savedResultIndex */>> InspectorDebuggerAgent::evaluateOnCallFrame(const Protocol::Debugger::CallFrameId& callFrameId, const String& expression, const String& objectGroup, std::optional<bool>&& includeCommandLineAPI, std::optional<bool>&& doNotPauseOnExceptionsAndMuteConsole, std::optional<bool>&& returnByValue, std::optional<bool>&& generatePreview, std::optional<bool>&& saveResult, std::optional<bool>&& emulateUserGesture)
{
    auto injectedScript = injectedScriptManager().injectedScriptForObjectId(callFrameId);
    if (injectedScript.hasNoValue())
        return makeUnexpected("Missing injected script for given callFrameId"_s);

    return evaluateOnCallFrame(injectedScript, callFrameId, expression, objectGroup, WTF::move(includeCommandLineAPI), WTF::move(doNotPauseOnExceptionsAndMuteConsole), WTF::move(returnByValue), WTF::move(generatePreview), WTF::move(saveResult), WTF::move(emulateUserGesture));
}

Protocol::ErrorStringOr<std::tuple<Ref<Protocol::Runtime::RemoteObject>, std::optional<bool> /* wasThrown */, std::optional<int> /* savedResultIndex */>> InspectorDebuggerAgent::evaluateOnCallFrame(InjectedScript& injectedScript, const Protocol::Debugger::CallFrameId& callFrameId, const String& expression, const String& objectGroup, std::optional<bool>&& includeCommandLineAPI, std::optional<bool>&& doNotPauseOnExceptionsAndMuteConsole, std::optional<bool>&& returnByValue, std::optional<bool>&& generatePreview, std::optional<bool>&& saveResult, std::optional<bool>&& /* emulateUserGesture */)
{
    ASSERT(!injectedScript.hasNoValue());

    Protocol::ErrorString errorString;

    if (!assertPaused(errorString))
        return makeUnexpected(errorString);

    JSC::Debugger::TemporarilyDisableExceptionBreakpoints temporarilyDisableExceptionBreakpoints(m_debugger);

    bool pauseAndMute = doNotPauseOnExceptionsAndMuteConsole && *doNotPauseOnExceptionsAndMuteConsole;
    if (pauseAndMute) {
        temporarilyDisableExceptionBreakpoints.replace();
        muteConsole();
    }

    RefPtr<Protocol::Runtime::RemoteObject> result;
    std::optional<bool> wasThrown;
    std::optional<int> savedResultIndex;

    injectedScript.evaluateOnCallFrame(errorString, m_currentCallStack.get(), callFrameId, expression, objectGroup, includeCommandLineAPI.value_or(false), returnByValue.value_or(false), generatePreview.value_or(false), saveResult.value_or(false), result, wasThrown, savedResultIndex);

    if (pauseAndMute)
        unmuteConsole();

    if (!result)
        return makeUnexpected(errorString);

    return { { result.releaseNonNull(), WTF::move(wasThrown), WTF::move(savedResultIndex) } };
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setShouldBlackboxURL(const String& url, bool shouldBlackbox, std::optional<bool>&& optionalCaseSensitive, std::optional<bool>&& optionalIsRegex, RefPtr<JSON::Array>&& protocolSourceRangesMoveIn)
{
    const RefPtr protocolSourceRanges = WTF::move(protocolSourceRangesMoveIn);
    if (url.isEmpty())
        return makeUnexpected("URL must not be empty"_s);

    BlackboxedScript blackboxedScript;
    blackboxedScript.url = url;
    if (optionalCaseSensitive)
        blackboxedScript.caseSensitive = *optionalCaseSensitive;
    if (optionalIsRegex)
        blackboxedScript.isRegex = *optionalIsRegex;

    if (blackboxedScript.caseSensitive && !blackboxedScript.isRegex && JSC::Debugger::isWebKitInjectedScript(blackboxedScript.url))
        return makeUnexpected("Blackboxing of internal scripts is controlled by 'Debugger.setPauseForInternalScripts'"_s);

    m_blackboxedScripts.removeAll(blackboxedScript);

    if (shouldBlackbox) {
        if (protocolSourceRanges) {
            if (protocolSourceRanges->length() % 4)
                return makeUnexpected("Unexpected format for given sourceRanges"_s);

            int startLine = -1;
            int startColumn = -1;
            int endLine = -1;
            for (auto&& value : WTF::move(*protocolSourceRanges)) {
                auto integer = value->asInteger();
                if (!integer)
                    return makeUnexpected("Unexpected non-integer item in given sourceRanges"_s);
                if (*integer < 0)
                    return makeUnexpected("Unexpected negative item in given sourceRanges"_s);

                if (startLine == -1) {
                    startLine = *integer;
                    continue;
                }
                if (startColumn == -1) {
                    startColumn = *integer;
                    continue;
                }
                if (endLine == -1) {
                    endLine = *integer;
                    continue;
                }
                int endColumn = *integer;

                if (startLine > endLine)
                    return makeUnexpected("Unexpected endLine before startLine in given sourceRanges"_s);

                if (startLine == endLine && startColumn >= endColumn)
                    return makeUnexpected("Unexpected endColumn before startColumn in given sourceRanges"_s);

                blackboxedScript.ranges.add({
                    { OrdinalNumber::fromZeroBasedInt(startLine), OrdinalNumber::fromZeroBasedInt(startColumn) },
                    { OrdinalNumber::fromZeroBasedInt(endLine), OrdinalNumber::fromZeroBasedInt(endColumn) },
                });

                startLine = -1;
                startColumn = -1;
                endLine = -1;
            }
            ASSERT(startLine == -1);
            ASSERT(startColumn == -1);
            ASSERT(endLine == -1);
        }

        m_blackboxedScripts.append(WTF::move(blackboxedScript));
    }

    for (auto& [sourceID, script] : m_scripts) {
        if (JSC::Debugger::isWebKitInjectedScript(script.sourceURL))
            continue;

        setBlackboxConfiguration(sourceID, script);
    }

    return { };
}

void InspectorDebuggerAgent::setBlackboxConfiguration(JSC::SourceID sourceID, const JSC::Debugger::Script& script)
{
    // FIXME: Support blackboxing in WebAssembly.
    if (scriptTypeForScript(script) == Protocol::Debugger::ScriptType::WebAssembly)
        return;

    JSC::Debugger::BlackboxConfiguration blackboxConfiguration;

    if (!m_pauseForInternalScripts && script.isInternalScript) {
        auto& blackboxFlags = blackboxConfiguration.ensure(blackboxRange(script), [] {
            return JSC::Debugger::BlackboxFlags();
        }).iterator->value;
        blackboxFlags.add(JSC::Debugger::BlackboxFlag::Ignore);
    }

    for (auto& blackboxedScript : m_blackboxedScripts) {
        if (!blackboxedScript.matches(script.sourceURL) && !blackboxedScript.matches(script.url))
            continue;

        if (blackboxedScript.ranges.isEmpty()) {
            auto& blackboxFlags = blackboxConfiguration.ensure(blackboxRange(script), [] {
                return JSC::Debugger::BlackboxFlags();
            }).iterator->value;
            blackboxFlags.add(JSC::Debugger::BlackboxFlag::Defer);
            continue;
        }

        for (const auto& range : blackboxedScript.ranges) {
            auto& blackboxFlags = blackboxConfiguration.ensure(range, [] {
                return JSC::Debugger::BlackboxFlags();
            }).iterator->value;
            blackboxFlags.add(JSC::Debugger::BlackboxFlag::Defer);
        }
    }

    m_debugger.setBlackboxConfiguration(sourceID, WTF::move(blackboxConfiguration));
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setBlackboxBreakpointEvaluations(bool blackboxBreakpointEvaluations)
{
    m_debugger.setBlackboxBreakpointEvaluations(blackboxBreakpointEvaluations);

    return { };
}

void InspectorDebuggerAgent::scriptExecutionBlockedByCSP(const String& directiveText)
{
    if (m_debugger.needsExceptionCallbacks())
        breakProgram(DebuggerFrontendDispatcher::Reason::CSPViolation, buildCSPViolationPauseReason(directiveText));
}

Ref<JSON::ArrayOf<Protocol::Debugger::CallFrame>> InspectorDebuggerAgent::currentCallFrames(const InjectedScript& injectedScript)
{
    ASSERT(!injectedScript.hasNoValue());
    if (injectedScript.hasNoValue())
        return JSON::ArrayOf<Protocol::Debugger::CallFrame>::create();

    return injectedScript.wrapCallFrames(m_currentCallStack.get());
}

String InspectorDebuggerAgent::sourceMapURLForScript(const JSC::Debugger::Script& script)
{
    return script.sourceMappingURL;
}

String InspectorDebuggerAgent::requestIdForScript(JSC::JSGlobalObject*, const JSC::Debugger::Script& script)
{
    if (!script.requestIdentifier)
        return { };

    return IdentifiersFactory::requestId(script.requestIdentifier);
}

Protocol::ErrorStringOr<void> InspectorDebuggerAgent::setPauseForInternalScripts(bool shouldPause)
{
    if (shouldPause == m_pauseForInternalScripts)
        return { };

    m_pauseForInternalScripts = shouldPause;

    for (auto& [sourceID, script] : m_scripts) {
        if (!script.isInternalScript)
            continue;

        setBlackboxConfiguration(sourceID, script);
    }

    return { };
}

void InspectorDebuggerAgent::didCreateNativeExecutable(JSC::NativeExecutable& nativeExecutable)
{
#if ENABLE(JIT)
    auto& vm = m_debugger.vm();
    ASSERT(&nativeExecutable.vm() == &vm);

    if (!JSC::Options::useJIT())
        return;

    if (m_symbolicBreakpoints.isEmpty())
        return;

    JSC::JSLockHolder apiLocker(vm);
    auto symbol = functionName(nativeExecutable);
    if (symbol.isEmpty())
        return;

    size_t matchCount = 0;
    for (auto& symbolicBreakpoint : m_symbolicBreakpoints) {
        if (symbolicBreakpoint.matches(symbol))
            ++matchCount;
    }
    if (!matchCount)
        return;

    Locker locker { s_replacedNativeExecutablesLock };

    auto existingIndex = replacedNativeExecutables().find(&nativeExecutable);
    if (existingIndex != notFound) {
        replacedNativeExecutables()[existingIndex]->matchCount += matchCount;
        return;
    }

    auto replacedNativeExecutable = Box<ReplacedNativeExecutable>::create();
    replacedNativeExecutable->nativeExecutable = &nativeExecutable;
    replacedNativeExecutable->matchCount = matchCount;

    auto createJITCodeRef = [&](CodePtr<JSC::JITThunkPtrTag> thunk) {
        return JSC::JITCode::CodeRef<JSC::JSEntryPtrTag>::createSelfManagedCodeRef(thunk.retagged<JSC::JSEntryPtrTag>());
    };

    auto replaceJITCode = [&](JSC::CodeSpecializationKind kind) {
        RELEASE_ASSERT(nativeExecutable.hasJITCodeFor(kind));

        auto jitCode = nativeExecutable.generatedJITCodeFor(kind);
        if (!jitCode->canSwapCodeRefForDebugger())
            return false;

        CodePtr<JSC::JITThunkPtrTag> thunk;
        switch (kind) {
        case JSC::CodeSpecializationKind::CodeForCall:
            thunk = vm.jitStubs->ctiNativeCallWithDebuggerHook(vm);
            break;

        case JSC::CodeSpecializationKind::CodeForConstruct:
            thunk = vm.jitStubs->ctiNativeConstructWithDebuggerHook(vm);
            break;
        }

        RELEASE_ASSERT(nativeExecutable.generatedJITCodeWithArityCheckFor(kind) == jitCode->addressForCall(JSC::ArityCheckMode::MustCheckArity));

        RefPtr<JSC::JITCode> replacementJITCode;
        if (auto* signature = jitCode->signature())
            replacementJITCode = adoptRef(*new JSC::NativeDOMJITCode(createJITCodeRef(thunk), JSC::JITType::HostCallThunk, jitCode->intrinsic(), signature));
        else
            replacementJITCode = adoptRef(*new JSC::NativeJITCode(createJITCodeRef(thunk), JSC::JITType::HostCallThunk, jitCode->intrinsic()));
        auto originalJITCode = nativeExecutable.swapGeneratedJITCodeForDebugger(kind, WTF::move(replacementJITCode));
        auto oldArityJITCodeRef = nativeExecutable.swapGeneratedJITCodeWithArityCheckForDebugger(kind, thunk.retagged<JSC::JSEntryPtrTag>());

        switch (kind) {
        case JSC::CodeSpecializationKind::CodeForCall:
            ASSERT(!replacedNativeExecutable->callJITCode);
            replacedNativeExecutable->callJITCode = WTF::move(originalJITCode);

            ASSERT(!replacedNativeExecutable->callArityJITCode);
            replacedNativeExecutable->callArityJITCode = WTF::move(oldArityJITCodeRef);
            break;

        case JSC::CodeSpecializationKind::CodeForConstruct:
            ASSERT(!replacedNativeExecutable->constructJITCode);
            replacedNativeExecutable->constructJITCode = WTF::move(originalJITCode);

            ASSERT(!replacedNativeExecutable->constructArityJITCode);
            replacedNativeExecutable->constructArityJITCode = WTF::move(oldArityJITCodeRef);
            break;
        }

        return true;
    };

    bool didReplaceCallJITCode = replaceJITCode(JSC::CodeSpecializationKind::CodeForCall);
    bool didReplaceConstructJITCode = replaceJITCode(JSC::CodeSpecializationKind::CodeForConstruct);
    if (!didReplaceCallJITCode && !didReplaceConstructJITCode)
        return;

    replacedNativeExecutables().append(WTF::move(replacedNativeExecutable));
#else
    UNUSED_PARAM(nativeExecutable);
#endif
}

void InspectorDebuggerAgent::willCallNativeExecutable(JSC::CallFrame* callFrame)
{
    if (!breakpointsActive())
        return;

    if (m_symbolicBreakpoints.isEmpty())
        return;

    auto symbol = functionName(callFrame);
    if (symbol.isEmpty())
        return;

    auto index = m_symbolicBreakpoints.findIf([&] (const auto& symbolicBreakpoint) {
        return symbolicBreakpoint.knownMatchingSymbols.contains(symbol);
    });
    if (index == notFound)
        return;

    ASSERT(m_symbolicBreakpoints[index].specialBreakpoint);

    auto pauseData = JSON::Object::create();
    pauseData->setString("name"_s, symbol.impl());

    breakProgram(DebuggerFrontendDispatcher::Reason::FunctionCall, WTF::move(pauseData), m_symbolicBreakpoints[index].specialBreakpoint.copyRef());
}

void InspectorDebuggerAgent::didCreateInternalFunction(JSC::InternalFunction& internalFunction)
{
#if ENABLE(JIT)
    auto& vm = m_debugger.vm();
    ASSERT(&internalFunction.vm() == &vm);

    if (!JSC::Options::useJIT())
        return;

    if (m_symbolicBreakpoints.isEmpty())
        return;

    JSC::JSLockHolder apiLocker(vm);
    auto symbol = functionName(internalFunction);
    if (symbol.isEmpty())
        return;

    size_t matchCount = 0;
    for (auto& symbolicBreakpoint : m_symbolicBreakpoints) {
        if (symbolicBreakpoint.matches(symbol))
            ++matchCount;
    }
    if (!matchCount)
        return;

    Locker locker { s_replacedInternalFunctionsLock };

    auto existingIndex = replacedInternalFunctions().find(&internalFunction);
    if (existingIndex != notFound) {
        replacedInternalFunctions()[existingIndex]->matchCount += matchCount;
        return;
    }

    auto replacedInternalFunction = Box<ReplacedInternalFunction>::create();
    replacedInternalFunction->internalFunction = &internalFunction;
    replacedInternalFunction->matchCount = matchCount;
    replacedInternalFunction->callFunction = internalFunction.nativeFunctionFor(JSC::CodeSpecializationKind::CodeForCall);
    replacedInternalFunction->constructFunction = internalFunction.nativeFunctionFor(JSC::CodeSpecializationKind::CodeForConstruct);

    internalFunction.setNativeFunctionForDebugger(JSC::CodeSpecializationKind::CodeForCall, JSC::toTagged(internalFunctionCallWithDebuggerHook));
    internalFunction.setNativeFunctionForDebugger(JSC::CodeSpecializationKind::CodeForConstruct, JSC::toTagged(internalFunctionConstructWithDebuggerHook));

    replacedInternalFunctions().append(WTF::move(replacedInternalFunction));
#else
    UNUSED_PARAM(internalFunction);
#endif
}

void InspectorDebuggerAgent::willCallInternalFunction(JSC::InternalFunction& internalFunction)
{
    if (!breakpointsActive())
        return;

    if (m_symbolicBreakpoints.isEmpty())
        return;

    auto symbol = functionName(internalFunction);
    if (symbol.isEmpty())
        return;

    auto index = m_symbolicBreakpoints.findIf([&] (const auto& symbolicBreakpoint) {
        return symbolicBreakpoint.knownMatchingSymbols.contains(symbol);
    });
    if (index == notFound)
        return;

    ASSERT(m_symbolicBreakpoints[index].specialBreakpoint);

    auto pauseData = JSON::Object::create();
    pauseData->setString("name"_s, symbol.impl());

    breakProgram(DebuggerFrontendDispatcher::Reason::FunctionCall, WTF::move(pauseData), m_symbolicBreakpoints[index].specialBreakpoint.copyRef());
}

bool InspectorDebuggerAgent::isInspectorDebuggerAgent() const
{
    return true;
}

JSC::JSObject* InspectorDebuggerAgent::debuggerScopeExtensionObject(JSC::Debugger& debugger, JSC::JSGlobalObject* globalObject, JSC::DebuggerCallFrame& debuggerCallFrame)
{
    auto injectedScript = injectedScriptManager().injectedScriptFor(globalObject);
    ASSERT(!injectedScript.hasNoValue());
    if (injectedScript.hasNoValue())
        return JSC::Debugger::Client::debuggerScopeExtensionObject(debugger, globalObject, debuggerCallFrame);

    auto* debuggerGlobalObject = debuggerCallFrame.scope(globalObject->vm())->realm();
    auto callFrame = toJS(debuggerGlobalObject, debuggerGlobalObject, JavaScriptCallFrame::create(debuggerCallFrame).ptr());
    return injectedScript.createCommandLineAPIObject(callFrame);
}

void InspectorDebuggerAgent::didParseSource(JSC::JSGlobalObject* globalObject, JSC::SourceID sourceID, const JSC::Debugger::Script& script)
{
    String scriptIDStr = String::number(sourceID);
    bool hasSourceURL = !script.sourceURL.isEmpty();
    String sourceURL = script.sourceURL;
    String sourceMappingURL = sourceMapURLForScript(script);
    String requestId = requestIdForScript(globalObject, script);

    m_frontendDispatcher->scriptParsed(scriptIDStr, script.url, script.startLine, script.startColumn, script.endLine, script.endColumn, injectedScriptManager().injectedScriptIdFor(globalObject), scriptTypeForScript(script), script.isContentScript, sourceURL, sourceMappingURL, script.displayName, requestId);

    m_scripts.set(sourceID, script);

    // FIXME: Support breakpoints and blackboxing in WebAssembly.
    if (scriptTypeForScript(script) == Protocol::Debugger::ScriptType::WebAssembly)
        return;

    setBlackboxConfiguration(sourceID, script);

    String scriptURLForBreakpoints = hasSourceURL ? script.sourceURL : script.url;
    if (scriptURLForBreakpoints.isEmpty())
        return;

    for (auto& protocolBreakpoint : m_protocolBreakpointForProtocolBreakpointID.values()) {
        if (!protocolBreakpoint.matchesScriptURL(scriptURLForBreakpoints))
            continue;

        auto debuggerBreakpoint = protocolBreakpoint.createDebuggerBreakpoint(m_nextDebuggerBreakpointID++, sourceID);

        if (!resolveBreakpoint(script, debuggerBreakpoint))
            continue;

        if (!setBreakpoint(debuggerBreakpoint))
            continue;

        didSetBreakpoint(protocolBreakpoint, debuggerBreakpoint);

        m_frontendDispatcher->breakpointResolved(protocolBreakpoint.id(), buildDebuggerLocation(debuggerBreakpoint));
    }
}

void InspectorDebuggerAgent::failedToParseSource(const String& url, const String& data, int firstLine, int errorLine, const String& errorMessage)
{
    m_frontendDispatcher->scriptFailedToParse(url, data, firstLine, errorLine, errorMessage);
}

void InspectorDebuggerAgent::willEnter(JSC::CallFrame* callFrame)
{
    if (!breakpointsActive())
        return;

    if (m_symbolicBreakpoints.isEmpty())
        return;

    auto symbol = functionName(callFrame);
    if (symbol.isEmpty())
        return;

    auto index = m_symbolicBreakpoints.findIf([&] (const auto& symbolicBreakpoint) {
        return symbolicBreakpoint.knownMatchingSymbols.contains(symbol);
    });
    if (index == notFound)
        return;

    ASSERT(m_symbolicBreakpoints[index].specialBreakpoint);

    auto pauseData = JSON::Object::create();
    pauseData->setString("name"_s, symbol.impl());

    schedulePauseForSpecialBreakpoint(*m_symbolicBreakpoints[index].specialBreakpoint, DebuggerFrontendDispatcher::Reason::FunctionCall, WTF::move(pauseData));
}

void InspectorDebuggerAgent::didQueueMicrotask(JSC::JSGlobalObject* globalObject, JSC::MicrotaskIdentifier identifier)
{
    if (!breakpointsActive())
        return;

    didScheduleAsyncCall(globalObject, InspectorDebuggerAgent::AsyncCallType::Microtask, identifier.toUInt64(), true);
}

void InspectorDebuggerAgent::willRunMicrotask(JSC::JSGlobalObject*, JSC::MicrotaskIdentifier identifier)
{
    willDispatchAsyncCall(AsyncCallType::Microtask, identifier.toUInt64());

    if (breakpointsActive() && m_pauseOnMicrotasksBreakpoint)
        schedulePauseForSpecialBreakpoint(*m_pauseOnMicrotasksBreakpoint, DebuggerFrontendDispatcher::Reason::Microtask);
}

void InspectorDebuggerAgent::didRunMicrotask(JSC::JSGlobalObject*, JSC::MicrotaskIdentifier identifier)
{
    didDispatchAsyncCall(AsyncCallType::Microtask, identifier.toUInt64());

    if (breakpointsActive() && m_pauseOnMicrotasksBreakpoint)
        cancelPauseForSpecialBreakpoint(*m_pauseOnMicrotasksBreakpoint);
}

void InspectorDebuggerAgent::didPause(JSC::JSGlobalObject* globalObject, JSC::DebuggerCallFrame& debuggerCallFrame, JSC::JSValue exceptionOrCaughtValue)
{
    ASSERT(!m_pausedGlobalObject);
    m_pausedGlobalObject = globalObject;

    auto* debuggerGlobalObject = debuggerCallFrame.scope(globalObject->vm())->realm();
    m_currentCallStack = { m_pausedGlobalObject->vm(), toJS(debuggerGlobalObject, debuggerGlobalObject, JavaScriptCallFrame::create(debuggerCallFrame).ptr()) };

    auto injectedScript = injectedScriptManager().injectedScriptFor(m_pausedGlobalObject);

    RefPtr pausingBreakpoint = m_debugger.pausingBreakpoint();
    if (pausingBreakpoint && pausingBreakpoint.get() == m_continueToLocationDebuggerBreakpoint.get())
        pausingBreakpoint = nullptr;

    RefPtr specialBreakpoint = dynamicDowncast<SpecialBreakpoint>(pausingBreakpoint.get());
    if (specialBreakpoint && specialBreakpoint->pauseReason() != DebuggerFrontendDispatcher::Reason::Other)
        updatePauseReasonAndData(specialBreakpoint->pauseReason(), specialBreakpoint->pauseData());

    // If a high level pause pause reason is not already set, try to infer a reason from the debugger.
    if (m_pauseReason == DebuggerFrontendDispatcher::Reason::Other) {
        switch (m_debugger.reasonForPause()) {
        case JSC::Debugger::PausedForBreakpoint:
            if (pausingBreakpoint)
                updatePauseReasonAndData(DebuggerFrontendDispatcher::Reason::Breakpoint, buildBreakpointPauseReason(pausingBreakpoint->id()));
            break;
        case JSC::Debugger::PausedForDebuggerStatement:
            updatePauseReasonAndData(DebuggerFrontendDispatcher::Reason::DebuggerStatement, nullptr);
            break;
        case JSC::Debugger::PausedForException:
            updatePauseReasonAndData(DebuggerFrontendDispatcher::Reason::Exception, buildExceptionPauseReason(exceptionOrCaughtValue, injectedScript));
            break;
        case JSC::Debugger::PausedAfterBlackboxedScript: {
            // There should be no break data, as we would've already continued past the breakpoint.
            ASSERT(!m_pauseData);

            // Don't call `updatePauseReasonAndData` so as to not override `m_lastPauseData`.
            if (m_pauseReason != DebuggerFrontendDispatcher::Reason::BlackboxedScript)
                m_lastPauseReason = m_pauseReason;
            m_pauseReason = DebuggerFrontendDispatcher::Reason::BlackboxedScript;
            break;
        }
        case JSC::Debugger::PausedAtStatement:
        case JSC::Debugger::PausedAtExpression:
        case JSC::Debugger::PausedBeforeReturn:
        case JSC::Debugger::PausedAtEndOfProgram:
            // Pause was just stepping. Nothing to report.
            break;
        case JSC::Debugger::PausedAfterAwait:
            // We should not have preserved the pause reason and data.
            ASSERT(!m_pauseData);
            m_pauseReason = m_lastPauseReason;
            m_pauseData = m_lastPauseData;
            break;
        case JSC::Debugger::NotPaused:
            ASSERT_NOT_REACHED();
            break;
        }
    }

    if (m_debugger.reasonForPause() == JSC::Debugger::PausedAfterBlackboxedScript) {
        // Ensure that `m_lastPauseReason` is populated with the most recent data.
        updatePauseReasonAndData(m_pauseReason, nullptr);

        RefPtr<JSON::Object> data;
        if (pausingBreakpoint && pausingBreakpoint->isLinked()) {
            data = JSON::Object::create();
            data->setString("originalReason"_s, Protocol::Helpers::getEnumConstantValue(DebuggerFrontendDispatcher::Reason::Breakpoint).impl());
            if (auto pauseReason = buildBreakpointPauseReason(pausingBreakpoint->id()))
                data->setValue("originalData"_s, pauseReason.releaseNonNull());
        } else if (m_lastPauseData) {
            data = JSON::Object::create();
            data->setString("originalReason"_s, Protocol::Helpers::getEnumConstantValue(m_lastPauseReason).impl());
            data->setValue("originalData"_s, m_lastPauseData.releaseNonNull());
        }
        updatePauseReasonAndData(DebuggerFrontendDispatcher::Reason::BlackboxedScript, WTF::move(data));
    }

    // Set $exception to the exception or caught value.
    if (exceptionOrCaughtValue && !injectedScript.hasNoValue()) {
        injectedScript.setExceptionValue(exceptionOrCaughtValue);
        m_hasExceptionValue = true;
    }

    m_conditionToDispatchResumed = ShouldDispatchResumed::No;
    m_enablePauseWhenIdle = false;

    RefPtr<Protocol::Console::StackTrace> asyncStackTrace;
    if (auto* parentStackTrace = currentParentStackTrace())
        asyncStackTrace = parentStackTrace->buildInspectorObject();

    m_frontendDispatcher->paused(currentCallFrames(injectedScript), Protocol::Helpers::getEnumConstantValue(m_pauseReason), m_pauseData.copyRef(), WTF::move(asyncStackTrace));

    m_javaScriptPauseScheduled = false;

    if (m_continueToLocationDebuggerBreakpoint) {
        m_debugger.removeBreakpoint(*m_continueToLocationDebuggerBreakpoint);
        m_continueToLocationDebuggerBreakpoint = nullptr;
    }

    // A shared stopwatch keeps running, because other processes do not pause together with this one.
    CheckedRef environment = injectedScriptManager().inspectorEnvironment();
    auto& stopwatch = environment->executionStopwatch();
    if (stopwatch.isActive() && !environment->executionStopwatchIsSharedAcrossProcesses()) {
        stopwatch.stop();
        m_didPauseStopwatch = true;
    }
}

void InspectorDebuggerAgent::applyBreakpoints(JSC::CodeBlock* codeBlock)
{
    if (m_symbolicBreakpoints.isEmpty())
        return;

    auto symbol = functionName(*codeBlock);
    if (symbol.isEmpty())
        return;

    for (auto& symbolicBreakpoint : m_symbolicBreakpoints) {
        if (symbolicBreakpoint.matches(symbol))
            codeBlock->addBreakpoint(1);
    }
}

void InspectorDebuggerAgent::breakpointActionSound(JSC::BreakpointActionID id)
{
    m_frontendDispatcher->playBreakpointActionSound(id);
}

void InspectorDebuggerAgent::breakpointActionProbe(JSC::JSGlobalObject* globalObject, JSC::BreakpointActionID actionID, unsigned batchId, unsigned sampleId, JSC::JSValue sample)
{
    auto injectedScript = injectedScriptManager().injectedScriptFor(globalObject);
    auto payload = injectedScript.wrapObject(sample, objectGroupForBreakpointAction(actionID), true);
    if (!payload)
        return;

    auto result = Protocol::Debugger::ProbeSample::create()
        .setProbeId(actionID)
        .setBatchId(batchId)
        .setSampleId(sampleId)
        .setTimestamp(protect(injectedScriptManager().inspectorEnvironment())->executionStopwatch().elapsedTime().seconds())
        .setPayload(payload.releaseNonNull())
        .release();
    m_frontendDispatcher->didSampleProbe(WTF::move(result));
}

void InspectorDebuggerAgent::didContinue()
{
    if (m_didPauseStopwatch) {
        m_didPauseStopwatch = false;
        CheckedRef environment = injectedScriptManager().inspectorEnvironment();
        ASSERT(!environment->executionStopwatchIsSharedAcrossProcesses());
        environment->executionStopwatch().start();
    }

    m_pausedGlobalObject = nullptr;
    m_currentCallStack = { };
    injectedScriptManager().releaseObjectGroup(InspectorDebuggerAgent::backtraceObjectGroup);
    clearPauseDetails();
    clearExceptionValue();

    if (m_conditionToDispatchResumed == ShouldDispatchResumed::WhenContinued)
        m_frontendDispatcher->resumed();
}

void InspectorDebuggerAgent::didStepEndInAnotherDebugger()
{
    if (m_conditionToDispatchResumed != ShouldDispatchResumed::WhenIdle)
        return;

    m_conditionToDispatchResumed = ShouldDispatchResumed::No;
    m_frontendDispatcher->resumed();
}

void InspectorDebuggerAgent::didDropPauseAtNextOpportunity()
{
    if (!m_javaScriptPauseScheduled)
        return;

    m_javaScriptPauseScheduled = false;
    clearPauseDetails();
}

void InspectorDebuggerAgent::breakProgram(DebuggerFrontendDispatcher::Reason reason, RefPtr<JSON::Object>&& data, RefPtr<JSC::Breakpoint>&& specialBreakpoint)
{
    if (!m_debugger.canBreakProgram())
        return;

    if (specialBreakpoint)
        downcast<SpecialBreakpoint>(*specialBreakpoint).setPauseReasonAndData(reason, WTF::move(data));
    else
        updatePauseReasonAndData(reason, WTF::move(data));

    m_debugger.breakProgram(WTF::move(specialBreakpoint));
}

void InspectorDebuggerAgent::clearInspectorBreakpointState()
{
    for (auto& protocolBreakpointID : copyToVector(m_debuggerBreakpointsForProtocolBreakpointID.keys()))
        std::ignore = removeBreakpoint(protocolBreakpointID);

    m_protocolBreakpointForProtocolBreakpointID.clear();

    if (m_continueToLocationDebuggerBreakpoint) {
        m_debugger.removeBreakpoint(*m_continueToLocationDebuggerBreakpoint);
        m_continueToLocationDebuggerBreakpoint = nullptr;
    }

    m_pauseOnAssertionsBreakpoint = nullptr;
    m_pauseOnMicrotasksBreakpoint = nullptr;

#if ENABLE(JIT)
    {
        Locker locker { s_replacedNativeExecutablesLock };

        replacedNativeExecutables().removeAllMatching([&](auto& replacedNativeExecutable) {
            if (!replacedNativeExecutable->nativeExecutable)
                return true;

            if (&replacedNativeExecutable->nativeExecutable->vm() != &m_debugger.vm())
                return false;

            for (auto& symbolicBreakpoint : m_symbolicBreakpoints) {
                if (symbolicBreakpoint.matches(functionName(*replacedNativeExecutable->nativeExecutable))) {
                    ASSERT(replacedNativeExecutable->matchCount);
                    if (!--replacedNativeExecutable->matchCount)
                        return true;
                }
            }

            return false;
        });
    }

    {
        Locker locker { s_replacedInternalFunctionsLock };

        replacedInternalFunctions().removeAllMatching([&] (auto& replacedInternalFunction) {
            if (!replacedInternalFunction->internalFunction)
                return true;

            if (&replacedInternalFunction->internalFunction->vm() != &m_debugger.vm())
                return false;

            for (auto& symbolicBreakpoint : m_symbolicBreakpoints) {
                if (symbolicBreakpoint.matches(functionName(*replacedInternalFunction->internalFunction))) {
                    ASSERT(replacedInternalFunction->matchCount);
                    if (!--replacedInternalFunction->matchCount)
                        return true;
                }
            }

            return false;
        });
    }
#endif

    m_symbolicBreakpoints.clear();

    cancelPauseAtNextOpportunity();
    clearDebuggerBreakpointState();
}

void InspectorDebuggerAgent::clearDebuggerBreakpointState()
{
    {
        JSC::JSLockHolder holder(m_debugger.vm());
        m_debugger.clearBreakpoints();
        m_debugger.clearBlackbox();
    }

    m_pausedGlobalObject = nullptr;
    m_currentCallStack = { };
    m_scripts.clear();
    m_debuggerBreakpointsForProtocolBreakpointID.clear();
    m_nextDebuggerBreakpointID = JSC::noBreakpointID + 1;
    m_continueToLocationDebuggerBreakpoint = nullptr;
    m_hasExceptionValue = false;

    // JSC keeps the pause when the global object is replaced, but may have dropped it before.
    m_javaScriptPauseScheduled = m_javaScriptPauseScheduled && m_debugger.isPauseAtNextOpportunityScheduled();

    if (isPaused()) {
        // Continuing also cancels a scheduled pause.
        m_javaScriptPauseScheduled = false;
        m_debugger.continueProgram();
        m_frontendDispatcher->resumed();
    }

    if (!m_javaScriptPauseScheduled)
        clearPauseDetails();
}

void InspectorDebuggerAgent::didClearGlobalObject()
{
    // Clear breakpoints from the debugger, but keep the inspector's model of which
    // pages have what breakpoints, as the mapping is only sent to DebuggerAgent once.
    clearDebuggerBreakpointState();

    clearAsyncStackTraceData();

    m_frontendDispatcher->globalObjectCleared();
}

void InspectorDebuggerAgent::didClearAsyncStackTraceData()
{
}

bool InspectorDebuggerAgent::assertPaused(Protocol::ErrorString& errorString)
{
    if (!m_pausedGlobalObject) {
        errorString = "Must be paused"_s;
        return false;
    }

    return true;
}

void InspectorDebuggerAgent::clearPauseDetails()
{
    updatePauseReasonAndData(DebuggerFrontendDispatcher::Reason::Other, nullptr);
}

void InspectorDebuggerAgent::clearExceptionValue()
{
    if (m_hasExceptionValue) {
        injectedScriptManager().clearExceptionValue();
        m_hasExceptionValue = false;
    }
}

void InspectorDebuggerAgent::removeActiveAsyncCalls()
{
    for (auto& identifier : m_currentAsyncCallIdentifierStack) {
        if (auto asyncStackTrace = m_pendingAsyncCalls.get(identifier))
            removeActiveAsyncCall(*asyncStackTrace);
    }
}

void InspectorDebuggerAgent::clearAsyncStackTraceData()
{
    removeActiveAsyncCalls();
    m_pendingAsyncCalls.clear();
    m_currentAsyncCallIdentifierStack.clear();

    didClearAsyncStackTraceData();
}

bool InspectorDebuggerAgent::BlackboxedScript::matches(const String& url)
{
    if (url.isEmpty())
        return false;

    if (!m_urlSearcher) {
        auto searchType = isRegex ? ContentSearchUtilities::SearchType::Regex : ContentSearchUtilities::SearchType::ExactString;
        auto searchCaseSensitive = caseSensitive ? ContentSearchUtilities::SearchCaseSensitive::Yes : ContentSearchUtilities::SearchCaseSensitive::No;
        m_urlSearcher = ContentSearchUtilities::createSearcherForString(this->url, searchType, searchCaseSensitive);
    }
    return ContentSearchUtilities::searcherMatchesText(*m_urlSearcher, url);
}

bool InspectorDebuggerAgent::SymbolicBreakpoint::matches(const String& symbol)
{
    if (symbol.isEmpty())
        return false;

    if (knownMatchingSymbols.contains(symbol))
        return true;

    if (!m_symbolSearcher) {
        auto searchType = isRegex ? ContentSearchUtilities::SearchType::Regex : ContentSearchUtilities::SearchType::ExactString;
        auto searchCaseSensitive = caseSensitive ? ContentSearchUtilities::SearchCaseSensitive::Yes : ContentSearchUtilities::SearchCaseSensitive::No;
        m_symbolSearcher = ContentSearchUtilities::createSearcherForString(this->symbol, searchType, searchCaseSensitive);
    }
    if (!ContentSearchUtilities::searcherMatchesText(*m_symbolSearcher, symbol))
        return false;

    knownMatchingSymbols.add(symbol);
    return true;
}

} // namespace Inspector

