/*
 *  Copyright (C) 2008-2023 Apple Inc. All rights reserved.
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Lesser General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Lesser General Public License for more details.
 *
 *  You should have received a copy of the GNU Lesser General Public
 *  License along with this library; if not, write to the Free Software
 *  Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301  USA
 *
 */

#include "config.h"
#include "Debugger.h"

#include "AOTCompiledCaller.h"
#include "AOTRemovableFeature.h"
#include "CodeBlock.h"
#include "DebuggerCallFrame.h"
#include "DebuggerScope.h"
#include "HeapIterationScope.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSCInlines.h"
#include "JSWebAssemblyModule.h"
#include "MarkedSpaceInlines.h"
#include "MarkedVector.h"
#include "Microtask.h"
#include "SourceOrigin.h"
#include "SourceProvider.h"
#include "VMEntryScopeInlines.h"
#include "VMInlines.h"
#include "VMTrapsInlines.h"
#include "WasmModuleInformation.h"
#include <atomic>
#include <wtf/CheckedArithmetic.h>
#include <wtf/ForbidHeapAllocation.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/RefPtr.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/URL.h>
#include <wtf/Vector.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/TextPosition.h>

namespace JSC {

WTF_MAKE_TZONE_ALLOCATED_IMPL(Debugger);

class DebuggerPausedScope {
    WTF_FORBID_HEAP_ALLOCATION;
public:
    DebuggerPausedScope(Debugger& debugger)
        : m_debugger(debugger)
    {
        ASSERT(!m_debugger.m_currentDebuggerCallFrame);
    }

    ~DebuggerPausedScope()
    {
        if (m_debugger.m_currentDebuggerCallFrame) {
            m_debugger.m_currentDebuggerCallFrame->invalidate();
            m_debugger.m_currentDebuggerCallFrame = nullptr;
        }
    }

private:
    Debugger& m_debugger;
};

// This is very similar to SetForScope<bool>, but that cannot be used
// as the m_isPaused field uses only one bit.
class TemporaryPausedState {
    WTF_FORBID_HEAP_ALLOCATION;
public:
    TemporaryPausedState(Debugger& debugger)
        : m_debugger(debugger)
    {
        ASSERT(!m_debugger.m_isPaused);
        m_debugger.m_isPaused = true;
    }

    ~TemporaryPausedState()
    {
        m_debugger.m_isPaused = false;
    }

private:
    Debugger& m_debugger;
};

class PauseReasonDeclaration {
    WTF_FORBID_HEAP_ALLOCATION;
public:
    PauseReasonDeclaration(Debugger& debugger, Debugger::ReasonForPause reason)
        : m_debugger(debugger)
    {
        m_debugger.m_reasonForPause = reason;
    }

    ~PauseReasonDeclaration()
    {
        m_debugger.m_reasonForPause = Debugger::NotPaused;
    }

private:
    Debugger& m_debugger;
};

Debugger::TemporarilyDisableExceptionBreakpoints::TemporarilyDisableExceptionBreakpoints(Debugger& debugger)
    : m_debugger(debugger)
{
}

Debugger::TemporarilyDisableExceptionBreakpoints::~TemporarilyDisableExceptionBreakpoints()
{
    restore();
}

void Debugger::TemporarilyDisableExceptionBreakpoints::replace()
{
    if (m_debugger.m_pauseOnAllExceptionsBreakpoint)
        m_pauseOnAllExceptionsBreakpoint = WTF::move(m_debugger.m_pauseOnAllExceptionsBreakpoint);

    if (m_debugger.m_pauseOnUncaughtExceptionsBreakpoint)
        m_pauseOnUncaughtExceptionsBreakpoint = WTF::move(m_debugger.m_pauseOnUncaughtExceptionsBreakpoint);
}

void Debugger::TemporarilyDisableExceptionBreakpoints::restore()
{
    if (m_pauseOnAllExceptionsBreakpoint)
        m_debugger.m_pauseOnAllExceptionsBreakpoint = WTF::move(m_pauseOnAllExceptionsBreakpoint);

    if (m_pauseOnUncaughtExceptionsBreakpoint)
        m_debugger.m_pauseOnUncaughtExceptionsBreakpoint = WTF::move(m_pauseOnUncaughtExceptionsBreakpoint);
}


Debugger::ProfilingClient::~ProfilingClient() = default;

Debugger::Debugger(VM& vm)
    : m_vm(vm)
    , m_blackboxBreakpointEvaluations(false)
    , m_pauseAtNextOpportunity(false)
    , m_pauseAtNextOpportunityIsStep(false)
    , m_pastFirstExpressionInStatement(false)
    , m_isPaused(false)
    , m_breakpointsActivated(false)
    , m_hasHandlerForExceptionCallback(false)
    , m_suppressAllPauses(false)
    , m_steppingMode(SteppingModeDisabled)
    , m_reasonForPause(NotPaused)
    , m_lastExecutedLine(UINT_MAX)
    , m_lastExecutedSourceID(noSourceID)
{
    m_vm.addDebugger(*this);
}

Debugger::~Debugger()
{
    resetAsyncPauseState();

    m_vm.removeDebugger(*this);

    for (auto* globalObject : m_globalObjects)
        globalObject->setDebugger(nullptr);
}

void Debugger::attach(JSGlobalObject* globalObject)
{
    ASSERT(!globalObject->debugger());
    globalObject->setDebugger(this);
    m_globalObjects.add(globalObject);

    m_vm.setShouldBuildPCToCodeOriginMapping();

    // Call `sourceParsed` after iterating because it will execute JavaScript in Web Inspector.
    HashSet<RefPtr<SourceProvider>> sourceProviders;
#if ENABLE(WEBASSEMBLY)
    MarkedVector<JSWebAssemblyModule*> wasmModules;
#endif
    {
        JSLockHolder locker(m_vm);
        HeapIterationScope iterationScope(m_vm.heap);
        m_vm.heap.objectSpace().forEachLiveCell(iterationScope, [&] (HeapCell* heapCell, HeapCell::Kind kind) {
            if (isJSCellKind(kind)) {
                auto* cell = static_cast<JSCell*>(heapCell);
                if (auto* function = dynamicDowncast<JSFunction>(cell)) {
                    if (function->scope()->realm() == globalObject && function->executable()->isFunctionExecutable() && !function->isHostOrBuiltinFunction()) {
                        auto* executable = uncheckedDowncast<FunctionExecutable>(function->executable());
                        bool isDefaultClassConstructor = executable->unlinkedExecutable()->isBuiltinDefaultClassConstructor() && !executable->classSource().isNull();
                        sourceProviders.add((isDefaultClassConstructor ? executable->classSource() : executable->source()).provider());
                    }
                }
#if ENABLE(WEBASSEMBLY)
                else if (auto* module = dynamicDowncast<JSWebAssemblyModule>(cell)) {
                    if (module->realm() == globalObject)
                        wasmModules.append(module);
                }
#endif
            }
            return IterationStatus::Continue;
        });
    }
    for (auto& sourceProvider : sourceProviders)
        sourceParsed(globalObject, sourceProvider.get(), -1, nullString());
#if ENABLE(WEBASSEMBLY)
    for (auto* module : wasmModules)
        sourceParsed(globalObject, module);
#endif
}

NEVER_INLINE void Debugger::detach(JSGlobalObject* globalObject, ReasonForDetach reason)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::detach);
    // If we're detaching from the currently executing global object, manually tear down our
    // stack, since we won't get further debugger callbacks to do so. Also, resume execution,
    // since there's no point in staying paused once a window closes.
    // We know there is an entry scope, otherwise, m_currentCallFrame would be null.
    VM& vm = globalObject->vm();
    JSLockHolder locker(vm);

    if (m_isPaused && m_currentCallFrame && (!vm.isEntered() || vm.entryScope->globalObject() == globalObject)) {
        m_currentCallFrame = nullptr;
        resetAsyncPauseState();
        continueProgram();
    }

    ASSERT(m_globalObjects.contains(globalObject));
    m_globalObjects.remove(globalObject);

    // If the globalObject is destructing, then its CodeBlocks will also be
    // destructed. There is no need to do the debugger requests clean up, and
    // it is not safe to access those CodeBlocks at this time anyway.
    if (reason != GlobalObjectIsDestructing)
        clearDebuggerRequests(globalObject);

    globalObject->setDebugger(nullptr);

    if (m_globalObjects.isEmpty())
        clearParsedData();
}

bool Debugger::isAttached(JSGlobalObject* globalObject)
{
    return globalObject->debugger() == this;
}

class Debugger::SetSteppingModeFunctor {
public:
    SetSteppingModeFunctor(Debugger* debugger, SteppingMode mode)
        : m_debugger(debugger)
        , m_mode(mode)
    {
    }

    void operator()(CodeBlock* codeBlock) const
    {
        if (m_debugger == codeBlock->globalObject()->debugger()) {
            if (m_mode == SteppingModeEnabled)
                codeBlock->setSteppingMode(CodeBlock::SteppingModeEnabled);
            else
                codeBlock->setSteppingMode(CodeBlock::SteppingModeDisabled);
        }
    }

private:
    Debugger* m_debugger;
    SteppingMode m_mode;
};

void Debugger::setSteppingMode(SteppingMode mode)
{
    if (mode == m_steppingMode)
        return;

    m_vm.heap.completeAllJITPlans();

    m_steppingMode = mode;
    SetSteppingModeFunctor functor(this, mode);
    m_vm.heap.forEachCodeBlock(functor);
}

NEVER_INLINE void Debugger::registerCodeBlock(CodeBlock* codeBlock)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::registerCodeBlock);
    applyBreakpoints(codeBlock);
    if (isStepping())
        codeBlock->setSteppingMode(CodeBlock::SteppingModeEnabled);
}

void Debugger::forEachRegisteredCodeBlock(NOESCAPE const Function<void(CodeBlock*)>& callback)
{
    m_vm.heap.forEachCodeBlock([&] (CodeBlock* codeBlock) {
        if (codeBlock->globalObject()->debugger() == this)
            callback(codeBlock);
    });
}

NEVER_INLINE void Debugger::didCreateNativeExecutable(NativeExecutable& nativeExecutable)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didCreateNativeExecutable);
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didCreateNativeExecutable(nativeExecutable);
    });
}

NEVER_INLINE void Debugger::willCallNativeExecutable(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::willCallNativeExecutable);
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.willCallNativeExecutable(callFrame);
    });
}

NEVER_INLINE void Debugger::didCreateInternalFunction(InternalFunction& internalFunction)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didCreateInternalFunction);
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didCreateInternalFunction(internalFunction);
    });
}

void Debugger::willCallInternalFunction(InternalFunction& internalFunction)
{
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.willCallInternalFunction(internalFunction);
    });
}

void Debugger::setClient(Client* client)
{
    ASSERT(!!m_client != !!client);
    m_client = client;
}

void Debugger::addObserver(Observer& observer)
{
    bool wasEmpty = m_observers.isEmpty();

    m_observers.add(&observer);

    if (wasEmpty)
        attachDebugger();
}

void Debugger::removeObserver(Observer& observer, bool isBeingDestroyed)
{
    m_observers.remove(&observer);

    if (!m_observers.isEmpty())
        return;

    m_reportedSourceIDs.clear();

    detachDebugger(isBeingDestroyed);
}

bool Debugger::canDispatchFunctionToObservers() const
{
    return !m_observers.isEmpty();
}

void Debugger::dispatchFunctionToObservers(Function<void(Observer&)> func)
{
    if (!canDispatchFunctionToObservers())
        return;

    for (auto* observer : copyToVector(m_observers))
        func(*observer);
}

void Debugger::setProfilingClient(ProfilingClient* client)
{
    ASSERT(!!m_profilingClient != !!client);
    m_profilingClient = client;
}

bool Debugger::isWebKitInjectedScript(const String& sourceURL)
{
    return sourceURL.startsWith("__InjectedScript_"_s) && sourceURL.endsWith(".js"_s);
}

void Debugger::sourceParsed(JSGlobalObject* globalObject, SourceProvider* sourceProvider, int errorLine, const String& errorMessage)
{
    // Preemptively check whether we can dispatch so that we don't do any unnecessary allocations.
    if (!canDispatchFunctionToObservers())
        return;

    JSC::SourceID sourceID = sourceProvider->asID();
    if (!m_reportedSourceIDs.add(sourceID).isNewEntry)
        return;

    if (errorLine != -1) {
        auto sourceURL = sourceProvider->sourceURL();
        auto data = sourceProvider->source().toString();
        auto firstLine = sourceProvider->startPosition().m_line.oneBasedInt();
        dispatchFunctionToObservers([&] (Observer& observer) {
            observer.failedToParseSource(sourceURL, data, firstLine, errorLine, errorMessage);
        });
        return;
    }

    // FIXME: <https://webkit.org/b/162773> Web Inspector: Simplify Debugger::Script to use SourceProvider
    Debugger::Script script;
    script.sourceProvider = sourceProvider;
    script.url = sourceProvider->sourceURL();
    script.source = sourceProvider->source().toString();
    script.startLine = sourceProvider->startPosition().m_line.zeroBasedInt();
    script.startColumn = sourceProvider->startPosition().m_column.zeroBasedInt();
    script.isContentScript = isContentScript(globalObject);
    script.sourceURL = sourceProvider->sourceURLDirective();
    script.isInternalScript = isInternalScript(globalObject) || isWebKitInjectedScript(script.sourceURL);
    script.sourceMappingURL = sourceProvider->sourceMappingURLDirective();

    int sourceLength = script.source.length();
    int lineCount = 1;
    int lastLineStart = 0;
    for (int i = 0; i < sourceLength; ++i) {
        if (script.source[i] == '\n') {
            lineCount += 1;
            lastLineStart = i + 1;
        }
    }

    script.endLine = script.startLine + lineCount - 1;
    if (lineCount == 1)
        script.endColumn = script.startColumn + sourceLength;
    else
        script.endColumn = sourceLength - lastLineStart;

    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didParseSource(globalObject, sourceID, script);
    });
}

#if ENABLE(WEBASSEMBLY)

void Debugger::sourceParsed(JSGlobalObject* globalObject, JSWebAssemblyModule* module)
{
    if (!canDispatchFunctionToObservers())
        return;

    Ref info = module->moduleInformation();

    auto baseURL = sourceURLBase(globalObject);
    auto url = info->sourceURL;
    if (url.isEmpty()) {
        static std::atomic<uint64_t> nextWasmURLIdentifier { 0 };
        auto identifier = ++nextWasmURLIdentifier;
        URL resolvedURL(baseURL, makeString(identifier, ".wasm"_s).releaseImpl());
        if (resolvedURL.isValid())
            url = resolvedURL.string();
        else
            url = makeString("webassembly:///"_s, identifier, ".wasm"_s);
    }

    Ref sourceProvider = StringSourceProvider::create(emptyString(), SourceOrigin { baseURL }, WTF::move(url), SourceTaintedOrigin::Untainted, TextPosition(), SourceProviderSourceType::WebAssembly);
    SourceID sourceID = sourceProvider->asID();
    if (!m_reportedSourceIDs.add(sourceID).isNewEntry)
        return;

    Debugger::Script script;
    script.url = sourceProvider->sourceURL();
    script.displayName = info->nameSection().moduleName;
    script.requestIdentifier = info->requestIdentifier;
    script.sourceMappingURL = info->sourceMappingURL;
    script.sourceProvider = WTF::move(sourceProvider);
    script.isContentScript = isContentScript(globalObject);

    const auto& functions = info->functions;
    if (!functions.isEmpty())
        script.endColumn = safeCast<int>(functions.last().end);

    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didParseSource(globalObject, sourceID, script);
    });
}

#endif // ENABLE(WEBASSEMBLY)

Seconds Debugger::willEvaluateScript()
{
    return m_profilingClient->willEvaluateScript();
}

void Debugger::didEvaluateScript(Seconds startTime, ProfilingReason reason)
{
    m_profilingClient->didEvaluateScript(startTime, reason);
}

void Debugger::toggleBreakpoint(CodeBlock* codeBlock, Breakpoint& breakpoint, BreakpointState enabledOrNot)
{
    ASSERT(breakpoint.isResolved());

    ScriptExecutable* executable = codeBlock->ownerExecutable();

    SourceID sourceID = executable->sourceID();
    if (breakpoint.sourceID() != sourceID)
        return;

    unsigned startLine = executable->firstLine();
    unsigned startColumn = executable->startColumn();
    unsigned endLine = executable->lastLine();
    unsigned endColumn = executable->endColumn();

    // Inspector breakpoint line and column values are zero-based but the executable
    // and CodeBlock line and column values are one-based.
    unsigned line = breakpoint.lineNumber() + 1;
    std::optional<unsigned> column;
    if (breakpoint.columnNumber())
        column = breakpoint.columnNumber() + 1;

    if (line < startLine || line > endLine)
        return;
    if (column) {
        if (line == startLine && column < startColumn)
            return;
        if (line == endLine && column > endColumn)
            return;
    }

    if (!codeBlock->hasOpDebugForLineAndColumn(line, column))
        return;

    if (enabledOrNot == BreakpointEnabled)
        codeBlock->addBreakpoint(1);
    else
        codeBlock->removeBreakpoint(1);
}

void Debugger::applyBreakpoints(CodeBlock* codeBlock)
{
    for (Ref breakpoint : m_breakpoints)
        toggleBreakpoint(codeBlock, breakpoint, BreakpointEnabled);

    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.applyBreakpoints(codeBlock);
    });
}

class Debugger::ToggleBreakpointFunctor {
public:
    ToggleBreakpointFunctor(Debugger* debugger, Breakpoint& breakpoint, BreakpointState enabledOrNot)
        : m_debugger(debugger)
        , m_breakpoint(breakpoint)
        , m_enabledOrNot(enabledOrNot)
    {
    }

    void operator()(CodeBlock* codeBlock) const
    {
        if (m_debugger == codeBlock->globalObject()->debugger())
            m_debugger->toggleBreakpoint(codeBlock, m_breakpoint, m_enabledOrNot);
    }

private:
    Debugger* m_debugger;
    Breakpoint& m_breakpoint;
    BreakpointState m_enabledOrNot;
};

void Debugger::toggleBreakpoint(Breakpoint& breakpoint, Debugger::BreakpointState enabledOrNot)
{
    m_vm.heap.completeAllJITPlans();

    ToggleBreakpointFunctor functor(this, breakpoint, enabledOrNot);
    m_vm.heap.forEachCodeBlock(functor);
}

void Debugger::recompileAllJSFunctions()
{
    m_vm.deleteAllCodeToGenerateItAgain(PreventCollectionAndDeleteAllCode);
}

DebuggerParseData& Debugger::debuggerParseData(SourceID sourceID, SourceProvider* provider)
{
    auto iter = m_parseDataMap.find(sourceID);
    if (iter != m_parseDataMap.end())
        return iter->value;

    DebuggerParseData parseData;
    gatherDebuggerParseDataForSource(m_vm, provider, parseData);
    auto result = m_parseDataMap.add(sourceID, parseData);
    return result.iterator->value;
}

// The Inspector works in zero-based line and column, everything else works in offsets.
// These two helpers are the conversion between them.
static JSTextPosition offsetForInspectorPosition(SourceProvider& provider, int line, int column)
{
    auto providerStart = provider.startPosition();
    int lineInProvider = line - providerStart.m_line.zeroBasedInt();
    if (lineInProvider < 0)
        return JSTextPosition(0);

    int columnInProvider = column;
    if (!lineInProvider) {
        columnInProvider -= providerStart.m_column.zeroBasedInt();
        if (columnInProvider < 0)
            columnInProvider = 0;
    }

    return JSTextPosition(provider.offsetForPosition(static_cast<unsigned>(lineInProvider), static_cast<unsigned>(columnInProvider)));
}

static std::pair<int, int> inspectorPositionForOffset(SourceProvider& provider, JSTextPosition offset)
{
    auto lineColumn = provider.documentZeroBasedLineColumnForOffset(offset);
    return { static_cast<int>(lineColumn.line), static_cast<int>(lineColumn.column) };
}

void Debugger::forEachBreakpointLocation(SourceID sourceID, SourceProvider* sourceProvider, int startLine, int startColumn, int endLine, int endColumn, NOESCAPE const Function<void(int, int)>& callback)
{
    auto start = offsetForInspectorPosition(*sourceProvider, startLine, startColumn);
    auto end = offsetForInspectorPosition(*sourceProvider, endLine, endColumn);

    auto& parseData = debuggerParseData(sourceID, sourceProvider);
    parseData.pausePositions.forEachBreakpointLocation(start, end, *sourceProvider, [&] (JSTextPosition resolvedPosition) {
        auto [line, column] = inspectorPositionForOffset(*sourceProvider, resolvedPosition);
        callback(line, column);
    });
}

bool Debugger::resolveBreakpoint(Breakpoint& breakpoint, SourceProvider* sourceProvider)
{
    RELEASE_ASSERT(!breakpoint.isResolved());
    ASSERT(breakpoint.isLinked());

    auto offset = offsetForInspectorPosition(*sourceProvider, breakpoint.lineNumber(), breakpoint.columnNumber());

    DebuggerParseData& parseData = debuggerParseData(breakpoint.sourceID(), sourceProvider);
    auto resolved = parseData.pausePositions.breakpointLocationForOffset(offset, *sourceProvider);
    if (!resolved)
        return false;

    auto [line, column] = inspectorPositionForOffset(*sourceProvider, *resolved);
    return breakpoint.resolve(line, column);
}

bool Debugger::setBreakpoint(Breakpoint& breakpoint)
{
    ASSERT(breakpoint.isResolved());

    auto& breakpointsForLine = m_breakpointsForSourceID.ensure(breakpoint.sourceID(), [] {
        return LineToBreakpointsMap();
    }).iterator->value;

    auto& breakpoints = breakpointsForLine.ensure(breakpoint.lineNumber(), [] {
        return BreakpointsVector();
    }).iterator->value;

    for (auto& existingBreakpoint : breakpoints) {
        if (existingBreakpoint->columnNumber() == breakpoint.columnNumber()) {
            ASSERT(existingBreakpoint->id() != breakpoint.id());
            // Found existing breakpoint. Do not create a duplicate at this location.
            return false;
        }
    }

    breakpoints.append(breakpoint);

    m_breakpoints.add(breakpoint);

    toggleBreakpoint(breakpoint, BreakpointEnabled);

    return true;
}

bool Debugger::removeBreakpoint(Breakpoint& breakpoint)
{
    ASSERT(breakpoint.isResolved());

    m_deferredBreakpoints.remove(breakpoint);
    dropPauseDeferredOnlyForBreakpoints();

    auto breakpointsForLineIterator = m_breakpointsForSourceID.find(breakpoint.sourceID());
    if (breakpointsForLineIterator == m_breakpointsForSourceID.end())
        return false;

    auto breakpointsIterator = breakpointsForLineIterator->value.find(breakpoint.lineNumber());
    if (breakpointsIterator == breakpointsForLineIterator->value.end())
        return false;

    toggleBreakpoint(breakpoint, BreakpointDisabled);

    auto& breakpoints = breakpointsIterator->value;

#if ASSERT_ENABLED
    bool found = false;
    for (auto& existingBreakpoint : breakpoints) {
        if (existingBreakpoint->columnNumber() == breakpoint.columnNumber()) {
            ASSERT(existingBreakpoint->id() == breakpoint.id());
            ASSERT(!found);
            found = true;
        }
    }
#endif // ASSERT_ENABLED

    auto removed = m_breakpoints.remove(breakpoint);
    removed |= !breakpoints.removeAllMatching([&] (const Ref<Breakpoint>& existingBreakpoint) {
        return &breakpoint == existingBreakpoint.ptr();
    });

    if (breakpoints.isEmpty()) {
        breakpointsForLineIterator->value.remove(breakpointsIterator);
        if (breakpointsForLineIterator->value.isEmpty())
            m_breakpointsForSourceID.remove(breakpointsForLineIterator);
    }

    return removed;
}

RefPtr<Breakpoint> Debugger::didHitBreakpoint(SourceID sourceID, const TextPosition& position)
{
    if (!m_breakpointsActivated)
        return nullptr;

    auto breakpointsForLineIterator = m_breakpointsForSourceID.find(sourceID);
    if (breakpointsForLineIterator == m_breakpointsForSourceID.end())
        return nullptr;

    unsigned line = position.m_line.zeroBasedInt();
    unsigned column = position.m_column.zeroBasedInt();
    
    auto breakpointsIterator = breakpointsForLineIterator->value.find(line);
    if (breakpointsIterator == breakpointsForLineIterator->value.end())
        return nullptr;

    for (auto& breakpoint : breakpointsIterator->value) {
        unsigned breakLine = breakpoint->lineNumber();
        unsigned breakColumn = breakpoint->columnNumber();

        // Since frontend truncates the indent, the first statement in a line must match the breakpoint (line,0).
        ASSERT(this == m_currentCallFrame->codeBlock()->globalObject()->debugger());
        if ((line != m_lastExecutedLine && line == breakLine && !breakColumn) || (line == breakLine && column == breakColumn))
            return breakpoint.copyRef();
    }

    return nullptr;
}

class Debugger::ClearCodeBlockDebuggerRequestsFunctor {
public:
    ClearCodeBlockDebuggerRequestsFunctor(Debugger* debugger)
        : m_debugger(debugger)
    {
    }

    NODELETE void operator()(CodeBlock* codeBlock) const
    {
        if (codeBlock->hasDebuggerRequests() && m_debugger == codeBlock->globalObject()->debugger())
            codeBlock->clearDebuggerRequests();
    }

private:
    Debugger* m_debugger;
};

void Debugger::clearBreakpoints()
{
    m_vm.heap.completeAllJITPlans();

    m_breakpointsForSourceID.clear();
    m_breakpoints.clear();
    m_deferredBreakpoints.clear();
    m_specialBreakpoint = nullptr;
    m_afterBlackboxedScriptBreakpoint = nullptr;
    dropPauseDeferredOnlyForBreakpoints();

    ClearCodeBlockDebuggerRequestsFunctor functor(this);
    m_vm.heap.forEachCodeBlock(functor);
}

bool Debugger::evaluateBreakpointCondition(Breakpoint& breakpoint, JSGlobalObject* globalObject)
{
    ASSERT(m_isPaused);
    ASSERT(isAttached(globalObject));

    VM& vm = globalObject->vm();
    const String& condition = breakpoint.condition();
    if (condition.isEmpty())
        return true;

    NakedPtr<Exception> exception;
    DebuggerCallFrame& debuggerCallFrame = currentDebuggerCallFrame();
    JSObject* scopeExtensionObject = m_client ? m_client->debuggerScopeExtensionObject(*this, globalObject, debuggerCallFrame) : nullptr;
    JSValue result = debuggerCallFrame.evaluateWithScopeExtension(vm, condition, scopeExtensionObject, exception);

    // We can lose the debugger while executing JavaScript.
    if (!m_currentCallFrame)
        return false;

    if (exception) {
        reportException(globalObject, exception);
        return false;
    }

    return result.toBoolean(globalObject);
}

void Debugger::evaluateBreakpointActions(Breakpoint& breakpoint, JSGlobalObject* globalObject)
{
    ASSERT(m_isPaused);
    ASSERT(isAttached(globalObject));

    VM& vm = globalObject->vm();

    m_currentProbeBatchId++;

    for (const auto& action : breakpoint.actions()) {
        if (m_client)
            m_client->debuggerWillEvaluate(*this, globalObject, action);

        auto& debuggerCallFrame = currentDebuggerCallFrame();

        switch (action.type) {
        case Breakpoint::Action::Type::Log:
            dispatchFunctionToObservers([&] (Observer& observer) {
                observer.breakpointActionLog(debuggerCallFrame.globalObject(vm), action.data);
            });
            break;

        case Breakpoint::Action::Type::Evaluate: {
            NakedPtr<Exception> exception;
            JSObject* scopeExtensionObject = m_client ? m_client->debuggerScopeExtensionObject(*this, globalObject, debuggerCallFrame) : nullptr;
            debuggerCallFrame.evaluateWithScopeExtension(vm, action.data, scopeExtensionObject, exception);
            if (exception)
                reportException(debuggerCallFrame.globalObject(vm), exception);
            break;
        }

        case Breakpoint::Action::Type::Sound:
            dispatchFunctionToObservers([&] (Observer& observer) {
                observer.breakpointActionSound(action.id);
            });
            break;

        case Breakpoint::Action::Type::Probe: {
            NakedPtr<Exception> exception;
            JSObject* scopeExtensionObject = m_client ? m_client->debuggerScopeExtensionObject(*this, globalObject, debuggerCallFrame) : nullptr;
            JSValue result = debuggerCallFrame.evaluateWithScopeExtension(vm, action.data, scopeExtensionObject, exception);
            JSC::JSGlobalObject* debuggerGlobalObject = debuggerCallFrame.globalObject(vm);
            if (exception)
                reportException(debuggerGlobalObject, exception);

            dispatchFunctionToObservers([&] (Observer& observer) {
                observer.breakpointActionProbe(debuggerGlobalObject, action.id, m_currentProbeBatchId, m_nextProbeSampleId++, exception ? exception->value() : result);
            });
            break;
        }
        }

        if (m_client)
            m_client->debuggerDidEvaluate(*this, globalObject, action);

        if (!isAttached(globalObject))
            return;
    }
}

class Debugger::ClearDebuggerRequestsFunctor {
public:
    ClearDebuggerRequestsFunctor(JSGlobalObject* globalObject)
        : m_globalObject(globalObject)
    {
    }

    NODELETE void operator()(CodeBlock* codeBlock) const
    {
        if (codeBlock->hasDebuggerRequests() && m_globalObject == codeBlock->globalObject())
            codeBlock->clearDebuggerRequests();
    }

private:
    JSGlobalObject* const m_globalObject;
};

void Debugger::clearDebuggerRequests(JSGlobalObject* globalObject)
{
    m_vm.heap.completeAllJITPlans();

    ClearDebuggerRequestsFunctor functor(globalObject);
    m_vm.heap.forEachCodeBlock(functor);
}

void Debugger::clearParsedData()
{
    m_parseDataMap.clear();
}

void Debugger::setBreakpointsActivated(bool activated)
{
    if (activated == m_breakpointsActivated)
        return;

    m_breakpointsActivated = activated;
    recompileAllJSFunctions();
}

void Debugger::schedulePauseAtNextOpportunity()
{
    m_pauseAtNextOpportunity = true;
    m_isDeferredPauseRequested = true;

    setSteppingMode(SteppingModeEnabled);
}

void Debugger::cancelPauseAtNextOpportunity()
{
    m_pauseAtNextOpportunity = false;
    m_pauseAtNextOpportunityIsStep = false;
}

bool Debugger::schedulePauseForSpecialBreakpoint(Breakpoint& breakpoint)
{
    if (m_specialBreakpoint)
        return false;

    m_specialBreakpoint = &breakpoint;
    setSteppingMode(SteppingModeEnabled);
    return true;
}

bool Debugger::cancelPauseForSpecialBreakpoint(Breakpoint& breakpoint)
{
    if (&breakpoint != m_specialBreakpoint)
        return false;

    m_specialBreakpoint = nullptr;
    return true;
}

bool Debugger::canBreakProgram() const
{
    return !m_isPaused && !isPauseBlockedByAnotherDebugger() && m_vm.topCallFrame && !AOT::isTopFrameCompiled(m_vm);
}

void Debugger::breakProgram(RefPtr<Breakpoint>&& specialBreakpoint)
{
    if (!canBreakProgram())
        return;

    if (specialBreakpoint) {
        ASSERT(!m_specialBreakpoint);
        m_specialBreakpoint = WTF::move(specialBreakpoint);
    } else
        m_pauseAtNextOpportunity = true;

    setSteppingMode(SteppingModeEnabled);
    m_currentCallFrame = m_vm.topCallFrame;

    PauseReasonDeclaration reason(*this, PausedAtExpression);
    pauseIfNeeded(m_currentCallFrame->lexicalGlobalObject(m_vm));
}

void Debugger::continueProgram()
{
    resetImmediatePauseState();
    resetEventualPauseState();
    m_deferredBreakpoints.clear();

    if (!m_isPaused) {
        // A step that ends with the VM going idle is abandoned for the Debuggers it armed too.
        endStepsOfOtherDebuggers();
        return;
    }

    m_doneProcessingDebuggerEvents = true;
}

void Debugger::stepNextExpression()
{
    if (!m_isPaused)
        return;

    m_pauseOnCallFrame = m_currentCallFrame;
    m_pauseOnStepNext = true;
    setSteppingMode(SteppingModeEnabled);
    m_doneProcessingDebuggerEvents = true;
}

void Debugger::stepIntoStatement()
{
    if (!m_isPaused)
        return;

    if (!m_pauseAtNextOpportunity)
        m_pauseAtNextOpportunityIsStep = true;
    m_pauseAtNextOpportunity = true;
    setSteppingMode(SteppingModeEnabled);

    if (sharesSteppingWithOtherDebuggers()) {
        m_vm.forEachDebugger([&](Debugger& debugger) {
            if (&debugger != this && debugger.sharesSteppingWithOtherDebuggers())
                debugger.followStepInto();
        });
    }

    m_doneProcessingDebuggerEvents = true;
}

void Debugger::stepOverStatement()
{
    if (!m_isPaused)
        return;

    m_pauseOnCallFrame = m_currentCallFrame;
    setSteppingMode(SteppingModeEnabled);
    m_doneProcessingDebuggerEvents = true;
}

void Debugger::stepOutOfFunction()
{
    if (!m_isPaused)
        return;

    EntryFrame* topEntryFrame = m_vm.topEntryFrame;
    CallFrame* callerFrame = m_currentCallFrame ? m_currentCallFrame->callerFrameUnlessCompiled(m_vm, topEntryFrame) : nullptr;
    if (!handOffStepOut(callerFrame, true)) {
        m_pauseOnCallFrame = callerFrame;
        m_pauseOnStepOut = true;
        setSteppingMode(SteppingModeEnabled);
    }
    m_doneProcessingDebuggerEvents = true;
}

static inline JSGlobalObject* lexicalGlobalObjectForCallFrame(VM& vm, CallFrame* callFrame)
{
    if (!callFrame)
        return nullptr;
    return callFrame->lexicalGlobalObject(vm);
}

Debugger* Debugger::debuggerSharingSteppingWithCodeOf(CallFrame* callFrame) const
{
    if (!callFrame || !sharesSteppingWithOtherDebuggers())
        return nullptr;

    JSGlobalObject* globalObject = lexicalGlobalObjectForCallFrame(m_vm, callFrame);
    Debugger* debugger = globalObject ? globalObject->debugger() : nullptr;
    if (!debugger || debugger == this || !debugger->sharesSteppingWithOtherDebuggers())
        return nullptr;
    return debugger;
}

bool Debugger::handOffStepOut(CallFrame* callerFrame, bool pauseAtNextExpression)
{
    Debugger* debugger = debuggerSharingSteppingWithCodeOf(callerFrame);
    if (!debugger)
        return false;

    debugger->followStepOut(callerFrame, pauseAtNextExpression);
    return true;
}

void Debugger::followStepInto()
{
    // A debugger that already waits for the next statement keeps its own reason for it, so that the end of this step does not cancel it.
    if (m_globalObjects.isEmpty() || m_pauseAtNextOpportunity)
        return;

    m_pauseAtNextOpportunity = true;
    m_pauseAtNextOpportunityIsStep = true;
    setSteppingMode(SteppingModeEnabled);
}

void Debugger::followStepOut(CallFrame* callerFrame, bool pauseAtNextExpression)
{
    m_pauseOnCallFrame = callerFrame;
    m_pauseOnStepOut = pauseAtNextExpression;
    setSteppingMode(SteppingModeEnabled);
}

void Debugger::stepEndedInAnotherDebugger()
{
    ASSERT(!m_isPaused);

    if (m_pauseAtNextOpportunityIsStep)
        m_pauseAtNextOpportunity = false;
    m_pauseAtNextOpportunityIsStep = false;
    resetEventualPauseState();

    if (!m_pauseAtNextOpportunity && !m_specialBreakpoint) {
        setSteppingMode(SteppingModeDisabled);
        m_currentCallFrame = nullptr;
    }

    dispatchFunctionToObservers([&](Observer& observer) {
        observer.didStepEndInAnotherDebugger();
    });
}

void Debugger::endStepsOfOtherDebuggers()
{
    if (!sharesSteppingWithOtherDebuggers())
        return;

    // A Debugger that is evaluating a breakpoint condition is paused for the time being, and has no step to end.
    m_vm.forEachDebugger([&](Debugger& debugger) {
        if (&debugger != this && debugger.sharesSteppingWithOtherDebuggers() && !debugger.isPaused())
            debugger.stepEndedInAnotherDebugger();
    });
}

void Debugger::updateCallFrame(JSGlobalObject* globalObject, CallFrame* callFrame, CallFrameUpdateAction action)
{
    if (!callFrame) {
        m_currentCallFrame = nullptr;
        return;
    }
    updateCallFrameInternal(callFrame);

    if (action == AttemptPause)
        pauseIfNeeded(globalObject);

    if (!isStepping())
        m_currentCallFrame = nullptr;
}

void Debugger::updateCallFrameInternal(CallFrame* callFrame)
{
    m_currentCallFrame = callFrame;
    SourceID sourceID = DebuggerCallFrame::sourceIDForCallFrame(callFrame);
    if (m_lastExecutedSourceID != sourceID) {
        m_lastExecutedLine = UINT_MAX;
        m_lastExecutedSourceID = sourceID;
    }
}

Debugger::BlackboxFlags Debugger::blackboxFlagsAtPosition(SourceID sourceID, const TextPosition& position) const
{
    // The end of a program is positioned at the end of its source, which a range reaching the end of the source must cover.
    bool isAtEndOfProgram = m_reasonForPause == PausedAtEndOfProgram;

    BlackboxFlags relevantBlackboxFlags;
    if (const auto it = m_blackboxConfigurations.find(sourceID); it != m_blackboxConfigurations.end()) {
        for (const auto& [blackboxRange, blackboxFlags] : it->value) {
            if (position < blackboxRange.first || (isAtEndOfProgram ? position > blackboxRange.second : position >= blackboxRange.second))
                continue;
            relevantBlackboxFlags.add(blackboxFlags);
            if (relevantBlackboxFlags.contains(BlackboxFlag::Ignore))
                break;
        }
    }
    return relevantBlackboxFlags;
}

Debugger::BreakpointEvaluation Debugger::evaluateBreakpoint(Breakpoint& breakpoint, JSGlobalObject* globalObject)
{
    // Breakpoint evaluations can potentially stop the debugger, so we need to
    // check that we still have a current call frame after evaluating them.

    bool shouldPause = breakpoint.shouldPause(*this, globalObject);
    if (!m_currentCallFrame)
        return BreakpointEvaluation::Detached;
    if (!shouldPause)
        return BreakpointEvaluation::Continue;

    evaluateBreakpointActions(breakpoint, globalObject);
    if (!m_currentCallFrame)
        return BreakpointEvaluation::Detached;

    return breakpoint.isAutoContinue() ? BreakpointEvaluation::Continue : BreakpointEvaluation::Pause;
}

void Debugger::disableSteppingIfNothingIsPending()
{
    if (m_pauseAtNextOpportunity || m_pauseOnCallFrame || m_specialBreakpoint)
        return;

    setSteppingMode(SteppingModeDisabled);
    m_currentCallFrame = nullptr;
}

void Debugger::pauseIfNeeded(JSGlobalObject* globalObject, RefPtr<Breakpoint>&& breakpointEnteringDefaultClassConstructor)
{
    VM& vm = m_vm;
    DeferTermination deferScope(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (m_isPaused)
        return;

    if (m_suppressAllPauses)
        return;

    if (isPauseBlockedByAnotherDebugger())
        return;

    SourceID sourceID = DebuggerCallFrame::sourceIDForCallFrame(m_currentCallFrame);
    TextPosition position = DebuggerCallFrame::positionForCallFrame(vm, m_currentCallFrame);

    BlackboxFlags relevantBlackboxFlags = blackboxFlagsAtPosition(sourceID, position);
    if (relevantBlackboxFlags.contains(BlackboxFlag::Ignore))
        return;

    // A builtin default class constructor has no statement to pause at, so only the special breakpoint armed as it was entered gets an opportunity here.
    bool isEnteringDefaultClassConstructor = !!breakpointEnteringDefaultClassConstructor;
    if (!isEnteringDefaultClassConstructor && builtinDefaultClassConstructorExecutable(m_currentCallFrame))
        return;

    // This must run before the pending pause state is reset below, which a breakpoint that does not pause may not touch.
    RefPtr<Breakpoint> decidedBreakpoint;
    if (isEnteringDefaultClassConstructor && !(m_blackboxBreakpointEvaluations && relevantBlackboxFlags.contains(BlackboxFlag::Defer))) {
        DebuggerPausedScope debuggerPausedScope(*this);
        TemporaryPausedState pausedState(*this);

        auto evaluation = evaluateBreakpoint(*breakpointEnteringDefaultClassConstructor, globalObject);
        if (evaluation == BreakpointEvaluation::Detached)
            return;

        // A breakpoint that was already deferred is evaluated once, here, rather than again with the deferred ones.
        bool wasDeferred = m_deferredBreakpoints.remove(*breakpointEnteringDefaultClassConstructor);
        if (evaluation != BreakpointEvaluation::Pause) {
            if (wasDeferred)
                dropPauseDeferredOnlyForBreakpoints();
            return;
        }

        decidedBreakpoint = std::exchange(breakpointEnteringDefaultClassConstructor, nullptr);
    }

    bool afterBlackboxedScript = m_afterBlackboxedScript;
    bool deferredPauseIsRequested = m_isDeferredPauseRequested;
    bool hadPauseAtNextOpportunity = m_pauseAtNextOpportunity;
    bool pauseNow = false;
    bool didPauseForStep = false;
    if (m_pauseAtNextOpportunity) {
        pauseNow = true;
        didPauseForStep = !afterBlackboxedScript || deferredPauseIsRequested || m_pauseOnCallFrame == m_currentCallFrame;
    } else if (m_pauseOnCallFrame == m_currentCallFrame) {
        pauseNow = true;
        didPauseForStep = true;
    }

    if (isEnteringDefaultClassConstructor) {
        pauseNow = true;
        if (breakpointEnteringDefaultClassConstructor)
            m_deferredBreakpoints.add(breakpointEnteringDefaultClassConstructor.releaseNonNull());
    } else if (auto breakpoint = didHitBreakpoint(sourceID, position)) {
        pauseNow = true;
        m_deferredBreakpoints.add(breakpoint.releaseNonNull());
    }

    // Special breakpoints are only given one opportunity to pause.
    if (m_specialBreakpoint) {
        pauseNow = true;
        m_deferredBreakpoints.add(m_specialBreakpoint.releaseNonNull());
    }

    if (!isEnteringDefaultClassConstructor)
        m_lastExecutedLine = position.m_line.zeroBasedInt();
    if (!pauseNow)
        return;

    DebuggerPausedScope debuggerPausedScope(*this);

    bool didPauseInAwait = m_didPauseInAwait;
    RefPtr afterBlackboxedScriptBreakpoint = std::exchange(m_afterBlackboxedScriptBreakpoint, nullptr);
    bool hasDeferredBreakpointPause = hadPauseAtNextOpportunity && afterBlackboxedScriptBreakpoint;

    resetImmediatePauseState();
    resetAsyncPauseState();

    // Don't clear the `m_pauseOnCallFrame` if we've not hit it yet, as we may have encountered a breakpoint that won't pause.
    bool atDesiredCallFrame = !m_pauseOnCallFrame || m_pauseOnCallFrame == m_currentCallFrame;
    if (atDesiredCallFrame)
        resetEventualPauseState();

    // Make sure we are not going to pause again on breakpoint actions by
    // reseting the pause state before executing any breakpoint actions.
    TemporaryPausedState pausedState(*this);

    auto shouldDeferPause = [&] () {
        if (!relevantBlackboxFlags.contains(BlackboxFlag::Defer))
            return false;

        m_afterBlackboxedScript = true;

        if (m_pausingBreakpoint)
            m_afterBlackboxedScriptBreakpoint = std::exchange(m_pausingBreakpoint, nullptr);
        else
            m_afterBlackboxedScriptBreakpoint = WTF::move(afterBlackboxedScriptBreakpoint);

        schedulePauseAtNextOpportunity();
        m_isDeferredPauseRequested = didPauseForStep;
        return true;
    };

    if (m_blackboxBreakpointEvaluations && shouldDeferPause())
        return;

    bool shouldContinue = !decidedBreakpoint;
    RefPtr<Breakpoint> pausingBreakpoint = WTF::move(decidedBreakpoint);
    for (auto&& deferredBreakpoint : std::exchange(m_deferredBreakpoints, { })) {
        auto evaluation = evaluateBreakpoint(deferredBreakpoint, globalObject);
        if (evaluation == BreakpointEvaluation::Detached)
            return;
        if (evaluation == BreakpointEvaluation::Continue)
            continue;

        shouldContinue = false;

        if (!pausingBreakpoint || (pausingBreakpoint->isLinked() && !deferredBreakpoint->isLinked()))
            pausingBreakpoint = deferredBreakpoint.copyRef();
    }

    if (!shouldContinue)
        m_pausingBreakpoint = WTF::move(pausingBreakpoint);

    if (shouldContinue && !didPauseForStep && !hasDeferredBreakpointPause) {
        if (hadPauseAtNextOpportunity) {
            dispatchFunctionToObservers([&](Observer& observer) {
                observer.didDropPauseAtNextOpportunity();
            });
        }
        return;
    }

    if (!m_blackboxBreakpointEvaluations && shouldDeferPause())
        return;

    // Clear `m_pauseOnCallFrame` as we're actually pausing at this point.
    if (!atDesiredCallFrame)
        resetEventualPauseState();

    if (afterBlackboxedScript && !m_pausingBreakpoint)
        m_pausingBreakpoint = WTF::move(afterBlackboxedScriptBreakpoint);

    {
        auto reason = m_reasonForPause;
        if (afterBlackboxedScript)
            reason = PausedAfterBlackboxedScript;
        else if (didPauseInAwait)
            reason = PausedAfterAwait;
        else if (m_pausingBreakpoint && m_pausingBreakpoint->isLinked())
            reason = PausedForBreakpoint;
        PauseReasonDeclaration rauseReasonDeclaration(*this, reason);

        handlePause(globalObject);
        scope.releaseAssertNoException();
    }

    m_pausingBreakpoint = nullptr;

    disableSteppingIfNothingIsPending();
}

void Debugger::handlePause(JSGlobalObject* globalObject)
{
    dispatchFunctionToObservers([&] (Observer& observer) {
        ASSERT(isPaused());
        observer.didPause(globalObject, currentDebuggerCallFrame(), exceptionOrCaughtValue(globalObject));
    });

    didPause(globalObject);

    // After the observers, so that a frontend hears about this pause before it hears that another debugger's step is over.
    endStepsOfOtherDebuggers();

    m_doneProcessingDebuggerEvents = false;
    runEventLoopWhilePaused();

    didContinue(globalObject);

    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didContinue();
    });
}

JSC::JSValue Debugger::exceptionOrCaughtValue(JSC::JSGlobalObject* globalObject)
{
    if (reasonForPause() == PausedForException)
        return currentException();

    VM& vm = globalObject->vm();
    for (RefPtr<DebuggerCallFrame> frame = &currentDebuggerCallFrame(); frame; frame = frame->callerFrame()) {
        DebuggerScope& scope = *frame->scope(vm);
        if (scope.isCatchScope())
            return scope.caughtValue(globalObject);
    }

    return { };
}

class EmptyTopLevelCallFrameForDebugger {
public:
    EmptyTopLevelCallFrameForDebugger(JSGlobalObject* globalObject)
    {
        CallFrame* callFrame = asCallFrame();
        callFrame->setCodeBlock(nullptr);
        callFrame->setCallerFrame(CallFrame::noCaller());
        callFrame->setReturnPC(nullptr);
        callFrame->setArgumentCountIncludingThis(1);
        callFrame->setThisValue(globalObject->globalThis());
        callFrame->setCallee(globalObject->globalCallee());
        ASSERT(callFrame->isEmptyTopLevelCallFrameForDebugger());
    }

    NODELETE CallFrame* asCallFrame() { return CallFrame::create(m_values); }

private:
    Register m_values[CallFrame::headerSizeInRegisters + /* thisValue */ 1] { };
};

NEVER_INLINE void Debugger::exception(JSGlobalObject* globalObject, CallFrame* callFrame, JSValue exception, bool hasCatchHandler)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::exception);
    if (m_isPaused || isPauseBlockedByAnotherDebugger())
        return;

    if (JSObject* object = dynamicDowncast<JSObject>(exception)) {
        if (object->isErrorInstance()) {
            ErrorInstance* error = static_cast<ErrorInstance*>(object);
            // FIXME: <https://webkit.org/b/173625> Web Inspector: Should be able to pause and debug a StackOverflow Exception
            // FIXME: <https://webkit.org/b/173627> Web Inspector: Should be able to pause and debug an OutOfMemory Exception
            if (error->isStackOverflowError() || error->isOutOfMemoryError())
                return;
        }
    }

    PauseReasonDeclaration reason(*this, PausedForException);
    if (m_pauseOnAllExceptionsBreakpoint || (m_pauseOnUncaughtExceptionsBreakpoint && !hasCatchHandler)) {
        m_specialBreakpoint = m_pauseOnAllExceptionsBreakpoint ? m_pauseOnAllExceptionsBreakpoint.copyRef() : m_pauseOnUncaughtExceptionsBreakpoint.copyRef();
        setSteppingMode(SteppingModeEnabled);
    }

    // When callFrame is nullptr, we are throwing an error without JS call frames.
    // This can happen when program throws SyntaxError without evaluation.
    EmptyTopLevelCallFrameForDebugger emptyCallFrame(globalObject);
    bool callFrameWasNull = !callFrame;
    if (callFrameWasNull)
        callFrame = emptyCallFrame.asCallFrame();

    m_hasHandlerForExceptionCallback = true;
    m_currentException = exception;
    updateCallFrame(globalObject, callFrame, AttemptPause);
    m_currentException = JSValue();
    m_hasHandlerForExceptionCallback = false;

    if (callFrameWasNull)
        m_currentCallFrame = nullptr;
}

NEVER_INLINE void Debugger::atStatement(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::atStatement);
    if (m_isPaused)
        return;

    m_pastFirstExpressionInStatement = false;

    PauseReasonDeclaration reason(*this, PausedAtStatement);
    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, AttemptPause);
}

NEVER_INLINE void Debugger::atExpression(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::atExpression);
    if (m_isPaused)
        return;

    // If this is the first call in a statement, then we would have paused at the statement.
    if (!m_pastFirstExpressionInStatement) {
        m_pastFirstExpressionInStatement = true;
        return;
    }

    // Only pause at the next expression for step-in, step-next, step-out, or special breakpoints.
    bool shouldAttemptPause = m_pauseAtNextOpportunity || m_pauseOnStepNext || m_pauseOnStepOut || m_specialBreakpoint;

    PauseReasonDeclaration reason(*this, PausedAtExpression);
    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, shouldAttemptPause ? AttemptPause : NoPause);
}

NEVER_INLINE void Debugger::willAwait(CallFrame* callFrame, JSValue generatorValue)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::willAwait);
    if (m_isPaused)
        return;

    if (m_pauseForAwaitInGenerator)
        return;

    // This currently only handles "Step over" and "Step" as it'd be difficult to keep track of each
    // parent `CallFrame` after each "Step into", and handling "Step out" would require knowing the
    // await identifier of every parent `CallFrame` which would effectively mean holding on to all
    // of them since we won't know ahead of time in which child `CallFrame` execution might pause.
    if (!m_pauseOnCallFrame || m_pauseOnCallFrame != callFrame)
        return;

    m_pauseForAwaitInGenerator = dynamicDowncast<JSAsyncFunctionGenerator>(generatorValue);
    ASSERT(m_pauseForAwaitInGenerator);
    if (!m_pauseForAwaitInGenerator)
        return;

    ASSERT(!m_abandonPauseInAwaitTimer);
    if (!m_abandonPauseInAwaitTimer) {
        m_abandonPauseInAwaitTimer = adoptRef(*new AbandonPauseInAwaitTimer(*this));
        m_abandonPauseInAwaitTimer->setTimeUntilFire(1_s);
    }

    // Clear the pause state so that we don't keep stepping.
    resetImmediatePauseState();
    resetEventualPauseState();
}

NEVER_INLINE void Debugger::didAwait(CallFrame*, JSValue generatorValue)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didAwait);
    if (m_isPaused)
        return;

    if (!m_pauseForAwaitInGenerator)
        return;

    JSAsyncFunctionGenerator* generator = dynamicDowncast<JSAsyncFunctionGenerator>(generatorValue);
    ASSERT(generator);
    if (m_pauseForAwaitInGenerator != generator)
        return;

    resetAsyncPauseState();
    m_didPauseInAwait = true;

    schedulePauseAtNextOpportunity();
}

NEVER_INLINE void Debugger::callEvent(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::callEvent);
    if (m_isPaused)
        return;

    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, NoPause);

    if (callFrame) {
        bool hadSpecialBreakpoint = !!m_specialBreakpoint;
        dispatchFunctionToObservers([&] (Observer& observer) {
            observer.willEnter(callFrame);
        });

        if (!hadSpecialBreakpoint && m_specialBreakpoint && builtinDefaultClassConstructorExecutable(callFrame)) {
            PauseReasonDeclaration reason(*this, PausedAtStatement);
            updateCallFrameInternal(callFrame);
            pauseIfNeeded(lexicalGlobalObjectForCallFrame(m_vm, callFrame), std::exchange(m_specialBreakpoint, nullptr));
            disableSteppingIfNothingIsPending();
        }
    }
}

NEVER_INLINE void Debugger::returnEvent(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::returnEvent);
    if (m_isPaused)
        return;

    {
        PauseReasonDeclaration reason(*this, PausedBeforeReturn);
        updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, AttemptPause);
    }

    // Detach may have been called during pauseIfNeeded.
    if (!m_currentCallFrame)
        return;

    EntryFrame* topEntryFrame = m_vm.topEntryFrame;
    CallFrame* callerFrame = m_currentCallFrame->callerFrameUnlessCompiled(m_vm, topEntryFrame);

    // Returning from a call, there was at least one expression on the statement we are returning to.
    m_pastFirstExpressionInStatement = true;

    // Treat stepping over a return statement like a step-out.
    if (m_currentCallFrame == m_pauseOnCallFrame) {
        if (handOffStepOut(callerFrame, true))
            resetEventualPauseState();
        else {
            m_pauseOnCallFrame = callerFrame;
            m_pauseOnStepOut = true;
        }
    }

    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callerFrame), callerFrame, NoPause);
}

NEVER_INLINE void Debugger::unwindEvent(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::unwindEvent);
    if (m_isPaused)
        return;

    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, NoPause);

    if (!m_currentCallFrame)
        return;

    EntryFrame* topEntryFrame = m_vm.topEntryFrame;
    CallFrame* callerFrame = m_currentCallFrame->callerFrameUnlessCompiled(m_vm, topEntryFrame);

    // Treat stepping over an exception location like a step-out.
    if (m_currentCallFrame == m_pauseOnCallFrame) {
        if (handOffStepOut(callerFrame, false))
            resetEventualPauseState();
        else
            m_pauseOnCallFrame = callerFrame;
    }

    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callerFrame), callerFrame, NoPause);
}

NEVER_INLINE void Debugger::willExecuteProgram(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::willExecuteProgram);
    if (m_isPaused)
        return;

    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, NoPause);
}

NEVER_INLINE void Debugger::didExecuteProgram(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didExecuteProgram);
    if (m_isPaused)
        return;

    PauseReasonDeclaration reason(*this, PausedAtEndOfProgram);
    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, AttemptPause);

    // Detach may have been called during pauseIfNeeded.
    if (!m_currentCallFrame)
        return;

    // A blackboxed program does not take a pending pause, so the next program still wants it.
    SourceID sourceID = DebuggerCallFrame::sourceIDForCallFrame(m_currentCallFrame);
    TextPosition position = DebuggerCallFrame::positionForCallFrame(m_vm, m_currentCallFrame);
    bool shouldKeepPause = m_pauseAtNextOpportunity && !blackboxFlagsAtPosition(sourceID, position).isEmpty();
    bool wasAfterBlackboxedScript = m_afterBlackboxedScript;
    bool wasDeferredPauseRequested = m_isDeferredPauseRequested;

    EntryFrame* topEntryFrame = m_vm.topEntryFrame;
    CallFrame* callerFrame = m_currentCallFrame->callerFrameUnlessCompiled(m_vm, topEntryFrame);

    // Returning from a program, could be eval(), there was at least one expression on the statement we are returning to.
    m_pastFirstExpressionInStatement = true;

    // Treat stepping over the end of a program like a step-out.
    if (m_currentCallFrame == m_pauseOnCallFrame) {
        m_pauseOnCallFrame = callerFrame;
        m_pauseAtNextOpportunity = true;
    }

    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callerFrame), callerFrame, NoPause);

    // Do not continue stepping into an unknown future program.
    if (!m_currentCallFrame) {
        bool hadPauseAtNextOpportunity = m_pauseAtNextOpportunity;
        RefPtr afterBlackboxedScriptBreakpoint = m_afterBlackboxedScriptBreakpoint;

        resetImmediatePauseState();
        resetEventualPauseState();

        if (shouldKeepPause) {
            schedulePauseAtNextOpportunity();
            m_afterBlackboxedScript = wasAfterBlackboxedScript;
            m_afterBlackboxedScriptBreakpoint = WTF::move(afterBlackboxedScriptBreakpoint);
            m_isDeferredPauseRequested = wasDeferredPauseRequested;
        } else {
            m_deferredBreakpoints.clear();

            if (hadPauseAtNextOpportunity) {
                dispatchFunctionToObservers([&](Observer& observer) {
                    observer.didDropPauseAtNextOpportunity();
                });
            }
        }
    }
}

void Debugger::resetImmediatePauseState()
{
    m_pauseAtNextOpportunity = false;
    m_pauseAtNextOpportunityIsStep = false;
    m_afterBlackboxedScript = false;
    m_afterBlackboxedScriptBreakpoint = nullptr;
    m_isDeferredPauseRequested = false;
    m_specialBreakpoint = nullptr;
}

void Debugger::resetEventualPauseState()
{
    m_pauseOnCallFrame = nullptr;
    m_pauseOnStepNext = false;
    m_pauseOnStepOut = false;
}

void Debugger::resetAsyncPauseState()
{
    m_pauseForAwaitInGenerator = nullptr;
    m_didPauseInAwait = false;

    if (auto abandonPauseInAwaitTimer = std::exchange(m_abandonPauseInAwaitTimer, nullptr))
        abandonPauseInAwaitTimer->cancelTimer();
}

void Debugger::dropPauseDeferredOnlyForBreakpoints()
{
    if (!m_afterBlackboxedScript || m_isDeferredPauseRequested || m_afterBlackboxedScriptBreakpoint || !m_deferredBreakpoints.isEmpty())
        return;

    m_pauseAtNextOpportunity = false;
    m_pauseAtNextOpportunityIsStep = false;
    m_afterBlackboxedScript = false;

    if (!m_pauseOnCallFrame && !m_specialBreakpoint)
        setSteppingMode(SteppingModeDisabled);
}

NEVER_INLINE void Debugger::didReachDebuggerStatement(CallFrame* callFrame)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didReachDebuggerStatement);
    if (m_isPaused || isPauseBlockedByAnotherDebugger())
        return;

    if (!m_pauseOnDebuggerStatementsBreakpoint)
        return;

    PauseReasonDeclaration reason(*this, PausedForDebuggerStatement);
    m_specialBreakpoint = m_pauseOnDebuggerStatementsBreakpoint.copyRef();
    setSteppingMode(SteppingModeEnabled);
    updateCallFrame(lexicalGlobalObjectForCallFrame(m_vm, callFrame), callFrame, AttemptPause);
}

NEVER_INLINE void Debugger::didQueueMicrotask(JSGlobalObject* globalObject, MicrotaskIdentifier identifier)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didQueueMicrotask);
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didQueueMicrotask(globalObject, identifier);
    });
}

NEVER_INLINE void Debugger::willRunMicrotask(JSGlobalObject* globalObject, MicrotaskIdentifier identifier)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::willRunMicrotask);
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.willRunMicrotask(globalObject, identifier);
    });
}

NEVER_INLINE void Debugger::didRunMicrotask(JSGlobalObject* globalObject, MicrotaskIdentifier identifier)
{
    JSC_REMOVABLE_DEFINITION(Inspector, &Debugger::didRunMicrotask);
    dispatchFunctionToObservers([&] (Observer& observer) {
        observer.didRunMicrotask(globalObject, identifier);
    });
}

DebuggerCallFrame& Debugger::currentDebuggerCallFrame()
{
    if (!m_currentDebuggerCallFrame)
        m_currentDebuggerCallFrame = DebuggerCallFrame::create(m_vm, m_currentCallFrame);
    return *m_currentDebuggerCallFrame;
}

void Debugger::setBlackboxConfiguration(SourceID sourceID, BlackboxConfiguration&& blackboxConfiguration)
{
    if (blackboxConfiguration.isEmpty())
        m_blackboxConfigurations.remove(sourceID);
    else
        m_blackboxConfigurations.set(sourceID, WTF::move(blackboxConfiguration));
}

void Debugger::setBlackboxBreakpointEvaluations(bool blackboxBreakpointEvaluations)
{
    m_blackboxBreakpointEvaluations = blackboxBreakpointEvaluations;
}

void Debugger::clearBlackbox()
{
    m_blackboxConfigurations.clear();
}

Debugger::AbandonPauseInAwaitTimer::AbandonPauseInAwaitTimer(Debugger& debugger)
    : JSRunLoopTimer(debugger.vm())
    , m_debugger(debugger)
{
}

void Debugger::AbandonPauseInAwaitTimer::doWork(VM& vm)
{
    ASSERT_UNUSED(vm, &vm == &m_debugger.vm());

    m_debugger.resetAsyncPauseState();
    ASSERT(!m_debugger.m_abandonPauseInAwaitTimer);
}

} // namespace JSC
