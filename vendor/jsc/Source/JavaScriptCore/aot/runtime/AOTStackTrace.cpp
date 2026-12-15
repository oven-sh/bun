/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTStackTrace.h"

#if ENABLE(AOT)

#include "AOTAsyncResumption.h"
#include "AOTBuiltinIDs.h"
#include "AOTBuiltinTable.h"
#include "AOTBuiltinTableBindings.h"
#include "AOTBuiltinTableRealm.h"
#include "AOTCallSiteTable.h"
#include "AOTClosure.h"
#include "AOTCompiledCallee.h"
#include "AOTCompiledCaller.h"
#include "AOTFunctionNames.h"
#include "AOTFunctionTables.h"
#include "AOTImage.h"
#include "AOTInstance.h"
#include "AOTModuleHost.h"
#include "AOTProgramTables.h"
#include "AOTRuntimeReporter.h"
#include "AOTSavedFrame.h"
#include "AOTStubFrames.h"
#include "AOTVector.h"
#include "BuiltinNames.h"
#include "DeferGC.h"
#include "ExecutableBaseInlines.h"
#include "InternalFieldTuple.h"
#include "Interpreter.h"
#include "JSCInlines.h"
#include "JSFunctionInlines.h"
#include "JSPromise.h"
#include "Microtask.h"
#include "StackFrame.h"
#include "VMEntryRecord.h"
#include "VMInlines.h"
#include <wtf/HashSet.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/MakeString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

static_assert(static_cast<unsigned>(TraceVisibility::Hidden) < 4 && static_cast<unsigned>(StackTraceBuiltinKind::HostFunction) < 4 && static_cast<unsigned>(ModuleCode) < 4);

FunctionID functionInFramesOf(BuiltinID builtin)
{
    ASSERT(builtin);
    return functionInFramesOf(builtin, Image::current()->programTables().numberOfFunctions());
}

BuiltinID builtinOfFunctionInFrames(FunctionID function)
{
    size_t numberOfFunctions = Image::current()->programTables().numberOfFunctions();
    return function.index() < numberOfFunctions ? BuiltinID() : BuiltinID(static_cast<uint32_t>(function.index() - numberOfFunctions));
}

static constexpr FunctionTraceData traceOfCalledBuiltin(StackTraceBuiltinKind kind)
{
    return {
        .visibilityBits = static_cast<uint16_t>(TraceVisibility::Visible),
        .builtinKindBits = static_cast<uint16_t>(kind),
        .codeTypeBits = static_cast<uint16_t>(FunctionCode),
        .rejectsOnThrow = false,
        .isStrict = true,
        .isConstructor = false,
        .isAsync = false,
        .isNamedByOwner = false,
        .isNakedConstructor = false,
        .implementsBuiltin = false,
        .isNamedByComputedKey = false,
        .makesPromiseOfCall = false,
    };
}
static constexpr FunctionTraceData traceOfCalledHostFunction = traceOfCalledBuiltin(StackTraceBuiltinKind::HostFunction);
static constexpr FunctionTraceData traceOfCalledJSBuiltin = traceOfCalledBuiltin(StackTraceBuiltinKind::JSBuiltin);

static bool isWrittenInJavaScript(BuiltinID builtin)
{
    std::span<const BuiltinOverloadSummary> overloads = BuiltinTable::singleton().overloadSummariesOf(builtin);
    return !overloads.empty() && std::ranges::all_of(overloads, [](const BuiltinOverloadSummary& overload) {
        return overload.callee == BuiltinCallee::Function;
    });
}

static JSFunction* findPrivateGlobalFunction(VM& vm, std::span<const Latin1Character> name)
{
    const auto& instances = vm.aotState().instances;
    PrivateSymbolImpl* uid = vm.propertyNames->builtinNames().lookUpPrivateName(name);
    if (!uid || instances.isEmpty())
        return nullptr;
    JSGlobalObject* realm = instances.last()->globalObject;
    if (JSObject* property = findExistingObject(realm, uid))
        return dynamicDowncast<JSFunction>(property);
    PropertySlot slot(realm, PropertySlot::InternalMethodType::VMInquiry, &vm);
    JSValue variable = symbolTableGet(realm, uid, slot) ? slot.getValue(realm, uid) : JSValue();
    return variable ? dynamicDowncast<JSFunction>(variable) : nullptr;
}

static String nameOfBuiltin(VM& vm, BuiltinID builtin)
{
    if (auto function = BuiltinBindings::nativeFunctionOf(builtin); function && !function->name.isNull())
        return function->name;
    const BuiltinTable& table = BuiltinTable::singleton();
    BuiltinName key = table.at(builtin).name;
    auto text = byteCast<Latin1Character>(table.textOf(key));
    if (table.at(builtin).holder == Builtins::PrivateGlobals) {
        if (JSFunction* function = findPrivateGlobalFunction(vm, text))
            return function->nameWithoutGC(vm);
    }
    if (!table.isSymbolName(key))
        return StringImpl::createWithoutCopying(text);
    return makeString(table.isRegisteredSymbolName(key) ? "["_s : "[Symbol."_s, text, ']');
}

FunctionDescription::FunctionDescription(FunctionID function)
    : m_function(function)
{
    const Image* image = Image::current();
    RELEASE_ASSERT(image && function);
    if (BuiltinID builtin = builtinOfFunctionInFrames(function)) [[unlikely]] {
        m_record = isWrittenInJavaScript(builtin) ? &traceOfCalledJSBuiltin : &traceOfCalledHostFunction;
        return;
    }
    m_record = &image->programTables().traceOfFunction(function.index());
}

bool FunctionDescription::isOfCalledBuiltin() const
{
    return m_record == &traceOfCalledHostFunction || m_record == &traceOfCalledJSBuiltin;
}

bool FunctionDescription::isOfProgram() const
{
    return !isOfCalledBuiltin() && !functionKindData(m_function).isInRuntimeModule;
}

bool FunctionDescription::hasHiddenName() const
{
    return Image::current()->isObfuscated() && isOfProgram();
}

String FunctionDescription::name(VM& vm) const
{
    if (isOfCalledBuiltin())
        return nameOfBuiltin(vm, builtinOfFunctionInFrames(m_function));
    return hasHiddenName() ? emptyString() : functionName(*this, NameForm::AsWritten);
}

String FunctionDescription::stackTraceName(VM& vm) const
{
    if (isOfCalledBuiltin())
        return nameOfBuiltin(vm, builtinOfFunctionInFrames(m_function));
    if (hasHiddenName())
        return emptyString();
    String name = functionName(*this, NameForm::InFrames);
    return name.isEmpty() ? computedNameInFrames(vm, *this) : name;
}

String FunctionDescription::calculatedDisplayName(VM& vm) const
{
    if (isOfCalledBuiltin())
        return nameOfBuiltin(vm, builtinOfFunctionInFrames(m_function));
    if (hasHiddenName())
        return emptyString();
    if (isNamedByComputedKey())
        return emptyString();
    return functionName(*this, NameForm::InFrames);
}

#define AOT_DEFINE_FLAG_OF_TRACE_RECORD(flag) \
    bool FunctionDescription::flag() const { return m_record->flag; }
AOT_DEFINE_FLAG_OF_TRACE_RECORD(isStrict)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(isConstructor)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(isNakedConstructor)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(isNamedByComputedKey)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(isAsync)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(isNamedByOwner)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(rejectsOnThrow)
AOT_DEFINE_FLAG_OF_TRACE_RECORD(makesPromiseOfCall)
#undef AOT_DEFINE_FLAG_OF_TRACE_RECORD

CodeType FunctionDescription::codeType() const
{
    return m_record->codeType();
}

bool FunctionDescription::isInRuntimeModule() const
{
    return !isOfCalledBuiltin() && functionKindData(m_function).isInRuntimeModule;
}

TraceVisibility FunctionDescription::visibility() const
{
    return m_record->visibility();
}

FunctionID FunctionDescription::sourceFunction() const
{
    return isOfCalledBuiltin() ? m_function : sourceFunctionOf(m_function);
}

StackTraceBuiltinKind FunctionDescription::builtinKind() const
{
    return m_record->builtinKind();
}

bool FunctionDescription::isHelperOfCompiler() const
{
    return m_record->isHelperOfCompiler();
}

std::optional<SourcePosition> FunctionDescription::definition() const
{
    if (isOfCalledBuiltin())
        return std::nullopt;
    const Image* image = Image::current();
    for (FunctionID candidate : { m_function, sourceFunction() }) {
        if (auto index = image->imageFunctionOf(candidate))
            return image->positionOf(*index, CallSiteIndex(0));
    }
    return std::nullopt;
}

struct RunStart {
    void* stackPointer;
    CallFrame* framePointer;
    void* rawPC;
    EntryFrame* entryFrame;
    bool isAtFirstReadSite;
    bool calleeWasEntered;
    CallFrame* plainFunctionConstructFrame { nullptr };
    bool constructFrameMakesThis { false };
};

class RunWalk {
public:
    RunWalk(const VMState& state, const RunStart& start, const CallFrame* frameWithAwaitingCallers)
        : m_frameWithAwaitingCallers(frameWithAwaitingCallers)
        , m_cache(*state.callSiteCache)
        , m_image(*state.image)
        , m_stackPointer(start.stackPointer)
        , m_framePointer(start.framePointer)
        , m_rawPC(start.rawPC)
        , m_entryFrame(start.entryFrame)
        , m_isAtFirstReadSite(start.isAtFirstReadSite)
        , m_plainFunctionConstructFrame(start.plainFunctionConstructFrame)
        , m_constructFrameMakesThis(start.constructFrameMakesThis)
    {
        ASSERT(m_framePointer);
        findFunctionFrame();
    }

    const Image& image() const { return m_image; }
    bool isAtEnd() const { return !m_site; }
    bool isAmongFramesThatWait() const { return m_isAmongFramesThatWait; }
    const CallSiteCache::Entry& site() const
    {
        ASSERT(!isAtEnd());
        return *m_site;
    }
    bool isAtFirstReadSite() const { return m_isAtFirstReadSite && site().site.firstReadSite; }
    FunctionID constructedFunction() const { return functionConstructedAt(m_image, site(), m_plainFunctionConstructFrame); }
    bool constructFrameLeftMakesThis() const { return m_constructFrameMakesThis; }
    std::optional<TraceFrame> functionWhoseThisIsMade(FunctionID constructed) const
    {
        return m_constructFrameMakesThis && constructed ? makeElidedConstructorFrame(m_image, constructed) : std::nullopt;
    }
    CallFrame* machineFrame() const { return m_callFrame; }
    void findSiteAgain()
    {
        if (m_site)
            m_site = m_cache.resolve(m_image, removeReturnAddressSignature(m_rawPC));
    }
    const CompiledFrameExit& exit() const
    {
        ASSERT(isAtEnd());
        return m_exit;
    }
    const CompiledFrameIterator::RunEnd& runEnd() const
    {
        ASSERT(isAtEnd());
        return m_runEnd;
    }

    ALWAYS_INLINE void advance()
    {
        ASSERT(!isAtEnd());
        m_isAtFirstReadSite = false;
        m_plainFunctionConstructFrame = nullptr;
        m_constructFrameMakesThis = false;
        m_hidesFrames |= m_callFrame == m_frameWithAwaitingCallers;
        if (passOverFrame())
            findFunctionFrame();
    }

    template<typename Run>
    ALWAYS_INLINE CompiledFunctionID captureFramesOfPlainCalls(Run& run, size_t maxNumberShown, uintptr_t codeStart, bool isFunctionAboveListed)
    {
        CompiledFunctionID outermostCode;
        if (m_isAtFirstReadSite || m_plainFunctionConstructFrame || m_frameWithAwaitingCallers || m_hidesFrames) [[unlikely]]
            return outermostCode;
        const CallSiteCache::Entry* site = m_site;
        CallFrame* callFrame = m_callFrame;
        CallFrame* framePointer = m_framePointer;
        EntryFrame* entryFrame = m_entryFrame;
        size_t numberShown = run.numberShown;
        while (numberShown < maxNumberShown) {
            bool isConstruction = site->isOfPlainConstruction && isFunctionAboveListed;
            if (!site->isOfPlainCall && !isConstruction)
                break;
            if (site->frame.hasFrameRecord()) {
                if (callFrame->callerFrameOrEntryFrame() == entryFrame) [[unlikely]]
                    break;
                framePointer = callFrame->callerFrame();
            }
            if (isConstruction)
                run.addFlagToLast(ReturnAddressTrace::Flag::IsConstructCall);
            run.append(ReturnAddressTrace::encode(site->address, codeStart));
            isFunctionAboveListed = site->outermostVisibleFunction == OutermostVisibleFunction::Listed;
            numberShown += site->shownFrameCount;
            outermostCode = site->code;

            void* rawPC = callFrame->rawReturnPC();
            void* stackPointer = callerStackPointer(callFrame, bytesAboveReturnAddressOf(site->frame));
            const CallSiteCache::Entry* caller = m_cache.find(removeReturnAddressSignature(rawPC));
            if (!caller || caller->isStubReturnSite()) [[unlikely]] {
                run.numberShown = numberShown;
                m_callFrame = callFrame;
                m_framePointer = framePointer;
                m_stackPointer = stackPointer;
                m_rawPC = rawPC;
                findFunctionFrame();
                return outermostCode;
            }
            m_stackPointer = stackPointer;
            m_rawPC = rawPC;
            callFrame = frameAtReturnSite(caller->frame, stackPointer, framePointer);
            site = caller;
        }
        run.numberShown = numberShown;
        m_site = site;
        m_callFrame = callFrame;
        m_framePointer = framePointer;
        return outermostCode;
    }

private:
    void leaveRun()
    {
        m_site = nullptr;
        EntryFrame* entryFrameBefore = m_entryFrame;
        void* returnPC = m_callFrame->rawReturnPC();
        m_exit.callFrame = m_callFrame->callerFrame(m_entryFrame);
        m_exit.entryFrame = m_entryFrame;
        m_exit.crossedEntryFrame = m_entryFrame != entryFrameBefore;
        m_exit.returnPC = m_exit.crossedEntryFrame ? nullptr : returnPC;
        m_exit.calleeFrame = m_exit.crossedEntryFrame ? nullptr : m_callFrame;
    }

    ALWAYS_INLINE bool passOverFrame()
    {
        if (m_site->frame.hasFrameRecord()) {
            if (m_callFrame->callerFrameOrEntryFrame() == m_entryFrame) [[unlikely]] {
                leaveRun();
                return false;
            }
            m_framePointer = m_callFrame->callerFrame();
        }
        m_rawPC = m_callFrame->rawReturnPC();
        m_stackPointer = callerStackPointer(m_callFrame, bytesAboveReturnAddressOf(*m_site));
        return true;
    }

    bool passOverStubFrame(StubFrameKind kind)
    {
        m_hidesFrames |= m_callFrame == m_frameWithAwaitingCallers;
        switch (kind) {
        case StubFrameKind::Plain:
        case StubFrameKind::ReturnsAfterOperation:
        case StubFrameKind::EngineCallee:
        case StubFrameKind::HostCall:
        case StubFrameKind::GeneratorBody:
        case StubFrameKind::ArgumentList:
        case StubFrameKind::BelowSpilledArguments:
        case StubFrameKind::AtStubEntry:
        case StubFrameKind::ModuleStart:
            break;
        case StubFrameKind::PlainFunctionConstruct:
            m_plainFunctionConstructFrame = m_callFrame;
            break;
        case StubFrameKind::PlainFunctionConstructMakesThis:
            m_plainFunctionConstructFrame = m_callFrame;
            m_constructFrameMakesThis = true;
            break;
        case StubFrameKind::MethodRead:
        case StubFrameKind::FirstOfTwoReads:
            m_isAtFirstReadSite = true;
            break;
        case StubFrameKind::AsyncGeneratorBody:
            m_isAmongFramesThatWait |= callersWaitForStep(m_callFrame);
            m_hidesFrames |= m_isAmongFramesThatWait;
            break;
        case StubFrameKind::Adapter:
        case StubFrameKind::HandlerOfJob:
            m_runEnd.adapterFrame = m_callFrame;
            leaveRun();
            return false;
        case StubFrameKind::ConstructAdapterMakesThis:
            m_runEnd.makesThis = true;
            [[fallthrough]];
        case StubFrameKind::ConstructAdapter:
            m_runEnd.adapterFrame = m_callFrame;
            m_runEnd.isConstruct = true;
            leaveRun();
            return false;
        case StubFrameKind::SavedFrameAdapter:
            m_runEnd.adapterFrame = m_callFrame;
            m_runEnd.resumesSavedFrame = true;
            leaveRun();
            return false;
        case StubFrameKind::InHostCallFrame:
            RELEASE_ASSERT_NOT_REACHED();
        }
        return passOverFrame();
    }

    ALWAYS_INLINE void findFunctionFrame()
    {
        for (;;) {
            const void* pc = removeReturnAddressSignature(m_rawPC);
            m_site = m_cache.find(pc);
            if (!m_site) [[unlikely]] {
                m_site = resolveReturnAddressInRun(m_cache, m_image, pc, m_callFrame);
                if (!m_site) {
                    m_exit = { m_framePointer, m_rawPC, m_entryFrame, false, m_callFrame };
                    return;
                }
            }
            if (m_site->isStubReturnSite() && m_site->stubFrameKind == StubFrameKind::InHostCallFrame) [[unlikely]] {
                m_site = nullptr;
                m_exit = { m_framePointer, m_rawPC, m_entryFrame, false, m_callFrame };
                return;
            }
            m_callFrame = frameAtReturnSite(m_site->frame, m_stackPointer, m_framePointer);
            if (!m_site->isStubReturnSite()) [[likely]] {
                if (!m_hidesFrames) [[likely]]
                    return;
                if (!passOverFrame())
                    return;
                continue;
            }
            if (!passOverStubFrame(m_site->stubFrameKind))
                return;
        }
    }

    const CallFrame* m_frameWithAwaitingCallers;
    CallSiteCache& m_cache;
    const Image& m_image;
    void* m_stackPointer;
    CallFrame* m_framePointer;
    CallFrame* m_callFrame { nullptr };
    CallFrame* m_plainFunctionConstructFrame { nullptr };
    bool m_constructFrameMakesThis { false };
    void* m_rawPC;
    EntryFrame* m_entryFrame;
    bool m_isAtFirstReadSite;
    bool m_isAmongFramesThatWait { false };
    bool m_hidesFrames { false };
    const CallSiteCache::Entry* m_site { nullptr };
    CompiledFrameExit m_exit;
    CompiledFrameIterator::RunEnd m_runEnd;
};

struct CapturedRun {
    using Trace = ReturnAddressTrace;
    static constexpr size_t inlineCapacity = 2 * Trace::returnAddressesPerFlagWord;

    void append(uint32_t returnAddress)
    {
        if (!(returnAddresses.size() % Trace::returnAddressesPerFlagWord))
            flagWords.append(0u);
        returnAddresses.append(returnAddress);
    }

    void addFlagToLast(Trace::Flag flag)
    {
        flagWords.last() |= static_cast<uint32_t>(flag) << Trace::shiftInFlagWord(returnAddresses.size() - 1);
    }

    Vector<uint32_t, inlineCapacity> returnAddresses;
    Vector<uint32_t, Trace::numberOfFlagWords(inlineCapacity)> flagWords;
    size_t numberShown { 0 };
    size_t numberOmitted { 0 };
    bool foundConstructorToSkip { false };
    bool hasFrameListedBehindTailCall { false };
};

struct FramesAboveRun {
    size_t numberShown { 0 };
    bool exist { false };
};

static ALWAYS_INLINE void countLogicalFrame(FunctionID function, TraceVisibility visibility, bool isTailDeleted, ShownFrameFilter& filter, CapturedRun& run, JSCell*& lastConstructorToSkip, bool isInnermostOfRun)
{
    bool isShown = filter.shows(visibility, isTailDeleted);
    if (!lastConstructorToSkip) {
        run.numberShown += isShown;
        return;
    }
    run.numberOmitted += isShown;
    if ((isShown || (isTailDeleted && isInnermostOfRun)) && isClosureOf(lastConstructorToSkip, function))
        lastConstructorToSkip = nullptr;
}

static NEVER_INLINE void countLogicalFrames(const Image& image, InlineFrameReader& reader, const CallSiteCache::Entry& site, bool calleeWasEntered, ShownFrameFilter& filter, CapturedRun& run, JSCell*& lastConstructorToSkip, bool isInnermostOfRun)
{
    for (LogicalFrame frame = innermostLogicalFrame(image, reader, { site.code, site.site.callSite, site.site.inlineFrame, site.site.isTailDeleted(calleeWasEntered), site.site.calledBuiltin, calleeWasEntered });; frame = callerOfInlinedFrame(image, reader, site.code, frame)) {
        countLogicalFrame(frame.function, FunctionDescription(frame.function).visibility(), frame.isTailDeleted, filter, run, lastConstructorToSkip, std::exchange(isInnermostOfRun, false));
        if (!frame.hasCallerInMachineFrame())
            break;
    }
}

static NEVER_INLINE void countFramesOfConstructor(CallSiteCache& cache, const Image& image, const CallSiteCache::Entry& site, bool calleeWasEntered, ShownFrameFilter& filter, CapturedRun& run, JSCell*& lastConstructorToSkip, bool isInnermostOfRun)
{
    std::optional<uint32_t> closureNumber = lastConstructorToSkip && filter.hasShownFrame() ? closureNumberOf(lastConstructorToSkip) : std::nullopt;
    CallSiteCache::ConstructorFrames& known = cache.constructorFramesAt(site.address);
    if (closureNumber && known.address == site.address && known.closureNumber == *closureNumber && known.calleeWasEntered == calleeWasEntered && known.isInnermostOfRun == isInnermostOfRun) {
        run.numberOmitted += known.numberOmitted;
        run.numberShown += known.numberShown;
        if (known.hasConstructor)
            lastConstructorToSkip = nullptr;
        return;
    }
    size_t numberOmittedBefore = run.numberOmitted;
    size_t numberShownBefore = run.numberShown;
    countLogicalFrames(image, cache.inlineFrames(), site, calleeWasEntered, filter, run, lastConstructorToSkip, isInnermostOfRun);
    size_t numberOmitted = run.numberOmitted - numberOmittedBefore;
    size_t numberShown = run.numberShown - numberShownBefore;
    if (closureNumber && std::max(numberOmitted, numberShown) <= std::numeric_limits<uint16_t>::max())
        known = { site.address, *closureNumber, static_cast<uint16_t>(numberOmitted), static_cast<uint16_t>(numberShown), calleeWasEntered, isInnermostOfRun, !lastConstructorToSkip };
}

static ALWAYS_INLINE void captureRun(VM& vm, RunWalk& walk, CapturedRun& run, size_t maxStackSize, JSCell* lastConstructorToSkip, const FramesAboveRun& framesAbove, bool calleeWasEntered)
{
    using Trace = ReturnAddressTrace;
    ASSERT(!walk.isAtEnd());
    uintptr_t codeStart = std::bit_cast<uintptr_t>(walk.image().code().data());
    ASSERT(codeStart == imageCodeStart());
    ShownFrameFilter filter(framesAbove.exist || lastConstructorToSkip);
    run.numberShown = framesAbove.numberShown;
    CompiledFunctionID outermostCode;
    CompiledFunctionID codeAbove;
    bool isFunctionAboveListed = false;
    bool calleeOfFirstFrameWasEntered = calleeWasEntered;
    auto functionAboveIsHiddenBehindTailCall = [&]() ALWAYS_INLINE_LAMBDA {
        CallSiteCache& cache = *vm.aotState().callSiteCache;
        auto outermost = OutermostVisibleFunction::None;
        bool mayHaveMovedEntries = false;
        auto entryAt = [&](size_t index) ALWAYS_INLINE_LAMBDA {
            const void* address = Trace::decode(run.returnAddresses[index], codeStart);
            const CallSiteCache::Entry* entry = cache.find(address);
            if (!entry) [[unlikely]] {
                entry = cache.resolve(walk.image(), address);
                mayHaveMovedEntries = true;
            }
            return entry;
        };
        for (size_t index = run.returnAddresses.size(); index-- && outermost == OutermostVisibleFunction::None;) {
            const CallSiteCache::Entry* above = entryAt(index);
            outermost = index || calleeOfFirstFrameWasEntered || !above->site.isTailCall() ? above->outermostVisibleFunction : findOutermostVisibleFunction(walk.image(), cache.inlineFrames(), *above, false);
        }
        if (mayHaveMovedEntries) [[unlikely]]
            walk.findSiteAgain();
        return outermost == OutermostVisibleFunction::HiddenBehindTailCall;
    };
    auto didFindConstructionOf = [&](FunctionID constructed) ALWAYS_INLINE_LAMBDA {
        bool isFunctionAbove = codeAbove && (!constructed || isCodeOf(walk.image(), codeAbove, constructed));
        if (isFunctionAbove ? functionAboveIsHiddenBehindTailCall() : walk.functionWhoseThisIsMade(constructed).has_value()) [[unlikely]] {
            run.hasFrameListedBehindTailCall = true;
            return false;
        }
        if (isFunctionAbove)
            run.addFlagToLast(Trace::Flag::IsConstructCall);
        return true;
    };

    for (;; walk.advance(), calleeWasEntered = true) {
        if (!lastConstructorToSkip && !walk.isAtEnd() && (walk.site().isOfPlainCall || walk.site().isOfPlainConstruction) && (filter.hasShownFrame() || walk.site().isShownAlikeOnTop)) {
            if (CompiledFunctionID code = walk.captureFramesOfPlainCalls(run, maxStackSize, codeStart, isFunctionAboveListed)) {
                outermostCode = code;
                codeAbove = code;
                isFunctionAboveListed = false;
                calleeWasEntered = true;
                filter = ShownFrameFilter(true);
            }
        }
        bool isAtEnd = walk.isAtEnd();
        if (isAtEnd ? walk.runEnd().isConstruct : walk.site().site.isConstruct()) {
            FunctionID constructed = isAtEnd ? walk.runEnd().constructedFunction() : walk.constructedFunction();
            if (constructed && lastConstructorToSkip && isClosureOf(lastConstructorToSkip, constructed))
                lastConstructorToSkip = nullptr;
            if (isAtEnd && !constructed) {
                if (walk.runEnd().constructs(walk.image().rootFunctionOf(outermostCode.index())))
                    run.addFlagToLast(Trace::Flag::IsConstructCall);
            } else if (!didFindConstructionOf(constructed)) [[unlikely]]
                return;
        }
        if (isAtEnd)
            break;
        const CallSiteCache::Entry& site = walk.site();
        bool calleeOfSiteWasEntered = calleeWasEntered && !walk.isAtFirstReadSite();
        outermostCode = site.code;
        if (!codeAbove || !site.isOfEntrypointAtTailCall())
            codeAbove = outermostCode;

        run.append(Trace::encode(site.address, codeStart));
        isFunctionAboveListed = site.outermostVisibleFunction == OutermostVisibleFunction::Listed && !site.site.isTailCall();
        if (walk.isAtFirstReadSite())
            run.addFlagToLast(Trace::Flag::IsAtFirstReadSite);

        std::optional<unsigned> shownFrameCount;
        if (!lastConstructorToSkip)
            shownFrameCount = site.shownFrameCountFor(filter.hasShownFrame(), calleeOfSiteWasEntered);
        bool mayShowFrame = !shownFrameCount || *shownFrameCount;
        if (run.numberShown >= maxStackSize && mayShowFrame)
            break;

        if (shownFrameCount) [[likely]] {
            run.numberShown += *shownFrameCount;
            if (*shownFrameCount)
                filter = ShownFrameFilter(true);
            continue;
        }
        bool isInnermostOfRun = run.returnAddresses.size() == 1;
        if (!lastConstructorToSkip && !site.site.inlineFrame && !site.site.calledBuiltin)
            countLogicalFrame(site.innermostFunction, site.innermostVisibility, site.site.isTailDeleted(calleeOfSiteWasEntered), filter, run, lastConstructorToSkip, isInnermostOfRun);
        else
            countFramesOfConstructor(*vm.aotState().callSiteCache, walk.image(), site, calleeOfSiteWasEntered, filter, run, lastConstructorToSkip, isInnermostOfRun);
    }

    run.foundConstructorToSkip = !lastConstructorToSkip;
}

static void fillTrace(ReturnAddressTrace& trace, Instance* instance, const CapturedRun& run, size_t maxStackSize, const FramesAboveRun& framesAbove, bool calleeOfFirstFrameWasEntered, std::span<const uint32_t> awaitingCallers, bool isFull)
{
    trace = ReturnAddressTrace {
        .instance = instance,
        .limit = static_cast<uint32_t>(std::min<size_t>(maxStackSize, ReturnAddressTrace::maxLimit)),
        .isFull = isFull,
        .omittedFrameCount = static_cast<uint32_t>(run.numberOmitted),
        .isBelowOtherFrames = framesAbove.exist,
        .calleeOfFirstFrameWasEntered = calleeOfFirstFrameWasEntered,
        .isOfCaptureStackTrace = false,
        .numberOfReturnAddresses = static_cast<uint32_t>(run.returnAddresses.size()),
        .numberOfFramesOnTop = static_cast<uint32_t>(framesAbove.numberShown),
        .numberOfAwaitingCallers = static_cast<uint32_t>(awaitingCallers.size()),
    };
    ASSERT(run.flagWords.size() == ReturnAddressTrace::numberOfFlagWords(run.returnAddresses.size()));
    memcpySpan(trace.returnAddresses(), run.returnAddresses.span());
    if (!awaitingCallers.empty()) [[unlikely]]
        memcpySpan(trace.awaitingCallers(), awaitingCallers);
    memcpySpan(trace.flagWords(), run.flagWords.span());
}

static bool fitsInTrace(const CapturedRun& run)
{
    return run.numberShown <= ReturnAddressTrace::maxLimit && run.numberOmitted <= ReturnAddressTrace::maxOmittedFrames && run.returnAddresses.size() <= ReturnAddressTrace::maxNumberOfReturnAddresses;
}

static std::optional<RunStart> findRunAtTop(VM& vm)
{
    if (!isTopFrameCompiled(vm))
        return std::nullopt;
    CallFrame* operationRecord = vm.topCallFrame;
    return RunStart { callerStackPointer(operationRecord), operationRecord->callerFrame(), operationRecord->rawReturnPC(), vm.topEntryFrame, false, false };
}

static std::optional<RunStart> findRunBelowEntry(VM& vm)
{
    VMEntryRecord* entry = vmEntryRecord(vm.topEntryFrame);
    CallFrame* operationRecord = entry->prevTopCallFrame();
    if (!isOperationFrameRecord(vm, operationRecord) || (Options::useAsyncStackTrace() && JSC::Interpreter::asyncFunctionIn(entry->m_context)))
        return std::nullopt;
    return RunStart { callerStackPointer(operationRecord), operationRecord->callerFrame(), operationRecord->rawReturnPC(), entry->prevTopEntryFrame(), false, true };
}

static ALWAYS_INLINE bool returnsIntoImage(VM& vm, CallFrame* frame)
{
    std::span<const uint8_t> code = vm.aotState().image->code();
    return std::bit_cast<uintptr_t>(frame->returnPCForInspection()) - std::bit_cast<uintptr_t>(code.data()) < code.size();
}

static std::optional<RunStart> findRunBelowHostFunction(VM& vm, TopFramePolicy topFramePolicy)
{
    CallFrame* top = vm.topCallFrame;
    if (top->isZombieFrame() || top->isNativeCalleeFrame() || top->codeBlock() || vm.aotState().classCalledWithoutNew == top)
        return std::nullopt;
    if (topFramePolicy == TopFramePolicy::Include) {
        JSCell* callee = top->callee().asCell();
        auto* function = callee ? dynamicDowncast<JSFunction>(callee) : nullptr;
        if (function ? function->executable()->implementationVisibility() != ImplementationVisibility::Public : !callee || !callee->inherits<InternalFunction>())
            return std::nullopt;
    }
    if (top->callerFrameOrEntryFrame() == vm.topEntryFrame) {
        return findRunBelowEntry(vm);
    }
    if (!returnsIntoImage(vm, top))
        return std::nullopt;
    const CallSiteCache::Entry* site = vm.aotState().callSiteCache->find(top->returnPCForInspection());
    if (!site || !site->isStubReturnSite() || site->stubFrameKind != StubFrameKind::HostCall)
        return std::nullopt;
    return RunStart { callerStackPointer(top), top->callerFrame(), top->rawReturnPC(), vm.topEntryFrame, false, true };
}

static bool isOnlyTopFrame(VM& vm)
{
    CallFrame* top = vm.topCallFrame;
    if (top->isZombieFrame() || top->isNativeCalleeFrame() || top->codeBlock() || top->callerFrameOrEntryFrame() != vm.topEntryFrame)
        return false;
    VMEntryRecord* entry = vmEntryRecord(vm.topEntryFrame);
    return !entry->prevTopCallFrame() && !entry->prevTopEntryFrame();
}

static NEVER_INLINE std::optional<RunStart> findRunBelowInterpretedFrames(VM& vm, JSCell* owner, WTF::Vector<StackFrame>& framesOnTop, size_t maxStackSize, TopFramePolicy topFramePolicy, JSCell* lastConstructorToSkip)
{
    if (lastConstructorToSkip && topFramePolicy == TopFramePolicy::Include)
        return std::nullopt;
    auto isShownInterpretedFrame = [&](CallFrame* frame) {
        if (frame->isZombieFrame() || frame->isNativeCalleeFrame() || vm.aotState().classCalledWithoutNew == frame)
            return false;
        CodeBlock* codeBlock = frame->codeBlock();
        return codeBlock && !codeBlock->unlinkedCodeBlock()->isBuiltinFunction() && codeBlock->ownerExecutable()->implementationVisibility() == ImplementationVisibility::Public;
    };
    CallFrame* frame = vm.topCallFrame;
    if (topFramePolicy == TopFramePolicy::Include ? !isShownInterpretedFrame(frame) : frame->isZombieFrame() || frame->isNativeCalleeFrame() || frame->codeBlock() || vm.aotState().classCalledWithoutNew == frame)
        return std::nullopt;

    auto compiledCode = compiledCodeOf(vm);
    size_t maxFrames = std::min<size_t>(maxStackSize, ReturnAddressTrace::maxFramesOnTop);
    WTF::Vector<CallFrame*, 16> frames;
    if (topFramePolicy == TopFramePolicy::Include)
        frames.append(frame);
    std::optional<RunStart> start;
    for (;;) {
        if (frame->callerFrameOrEntryFrame() == vm.topEntryFrame) {
            start = findRunBelowEntry(vm);
            break;
        }
        const void* returnPC = frame->returnPCForInspection();
        if (std::bit_cast<uintptr_t>(returnPC) - std::bit_cast<uintptr_t>(compiledCode.data()) < compiledCode.size()) {
            if (isCallStubReturnSite(vm, returnPC))
                start = RunStart { callerStackPointer(frame), frame->callerFrame(), frame->rawReturnPC(), vm.topEntryFrame, false, true };
            break;
        }
        if (frames.size() == maxFrames)
            return std::nullopt;
        frame = frame->callerFrame();
        if (lastConstructorToSkip) {
            if (frame->isZombieFrame() || frame->isNativeCalleeFrame() || !frame->codeBlock() || vm.aotState().classCalledWithoutNew == frame)
                return std::nullopt;
            if (frame->callee().asCell() == lastConstructorToSkip)
                lastConstructorToSkip = nullptr;
            continue;
        }
        if (!isShownInterpretedFrame(frame))
            return std::nullopt;
        frames.append(frame);
    }
    if (!start || lastConstructorToSkip || frames.isEmpty())
        return std::nullopt;

    framesOnTop.reserveInitialCapacity(frames.size());
    for (CallFrame* shownFrame : frames)
        framesOnTop.append(StackFrame(vm, owner, shownFrame->callee().asCell(), shownFrame->codeBlock(), shownFrame->bytecodeIndex()));
    return start;
}

static RunStart runStartAt(CompiledFrameIterator& frames)
{
    return RunStart { frames.stackPointer(), frames.framePointer(), const_cast<void*>(frames.callSite().address), frames.entryFrame(), frames.isAtFirstReadSite(), frames.calleeWasEntered(), frames.plainFunctionConstructFrameLeft(), frames.constructFrameLeftMakesThis() };
}

static NEVER_INLINE std::optional<RunStart> findRunBelowWebAssembly(VM& vm)
{
    if (!vm.topCallFrame->isNativeCalleeFrame())
        return std::nullopt;
    std::optional<RunStart> start;
    StackVisitor::visitWithCompiledFrames(vm.topCallFrame, vm, [&](StackVisitor& visitor) {
        if (!visitor->isCompiledFrame())
            return visitor->codeBlock() ? IterationStatus::Done : IterationStatus::Continue;
        if (CompiledFrameIterator& frames = visitor.compiledFrames(); !frames.isAtEnd() && !frames.hasNoMachineFrame())
            start = runStartAt(frames);
        return IterationStatus::Done;
    });
    return start;
}

static NEVER_INLINE std::optional<RunStart> findRunBelowOtherFrames(VM& vm, JSCell* owner, WTF::Vector<StackFrame>& framesOnTop, size_t maxStackSize, TopFramePolicy topFramePolicy)
{
    countEvent(vm, RuntimeCounterID::StackWalksToCompiledFrames);
    std::optional<CompiledFrameIterator> frames;
    size_t framesToSkip = topFramePolicy == TopFramePolicy::Skip;
    vm.interpreter.appendStackTrace(owner, framesOnTop, { .callFrame = vm.topCallFrame, .framesToSkip = framesToSkip, .compiledFramesBelow = &frames }, maxStackSize);
    if (framesToSkip && framesOnTop.isEmpty())
        return std::nullopt;
    if (!frames || frames->isAtEnd() || frames->hasNoMachineFrame() || framesOnTop.size() > ReturnAddressTrace::maxFramesOnTop)
        return std::nullopt;
    return runStartAt(*frames);
}

static NEVER_INLINE Instance* findInstanceAmongSeveral(VM& vm, const RunStart& start)
{
    auto frames = CompiledFrameIterator::tryCreate(vm, start.framePointer, start.rawPC, start.entryFrame, CompiledFrameIterator::OperationState::MayNotHaveCalled, start.stackPointer);
    return frames && !frames->isAtEnd() ? frames->instance() : nullptr;
}

static ALWAYS_INLINE const CallFrame* findFrameWithAwaitingCallers(VM& vm, const RunStart& start)
{
    const Instance* instance = vm.aotState().onlyInstance;
    if (!instance) [[unlikely]] {
        instance = findInstanceAmongSeveral(vm, start);
        if (!instance)
            return nullptr;
    }
    return std::bit_cast<const CallFrame*>(frameWithAwaitingCallers(*instance));
}

static ALWAYS_INLINE bool mayHaveFramesBelowOnStack(VM& vm, const RunWalk& walk)
{
#if USE(BUN_JSC_ADDITIONS)
    if (vm.onAppendStackTrace())
        return true;
#else
    UNUSED_PARAM(vm);
#endif
    return walk.exit().callFrame;
}

static ALWAYS_INLINE JSCell* findAwaiterBelow(EntryFrame* entryFrame)
{
    return Options::useAsyncStackTrace() && entryFrame ? JSC::Interpreter::asyncFunctionIn(vmEntryRecord(entryFrame)->m_context) : nullptr;
}

static bool tryFindAwaitingCallers(JSCell* awaiter, size_t maxStackSize, AwaitingCallers&);

static void reserveFramesBelow(WTF::Vector<StackFrame>& results, size_t maxStackSize)
{
    if (!results.capacity())
        results.reserveInitialCapacity(std::min(maxStackSize, CapturedRun::inlineCapacity / 2));
}

static NEVER_INLINE void appendFramesBelowOnStack(VM& vm, JSCell* owner, WTF::Vector<StackFrame>& results, const RunWalk& walk, JSC::Interpreter::StackTraceStart start, size_t maxStackSize)
{
    reserveFramesBelow(results, maxStackSize);
    start.compiledFrameExit = &walk.exit();
    vm.interpreter.appendStackTrace(owner, results, start, maxStackSize);
}

static NEVER_INLINE void appendAwaitingCallersBelow(VM& vm, JSCell* owner, WTF::Vector<StackFrame>& results, JSCell* awaiter, size_t maxStackSize)
{
    reserveFramesBelow(results, maxStackSize);
    vm.interpreter.getAsyncStackTrace(owner, results, awaiter, maxStackSize < std::numeric_limits<size_t>::max() - results.size() ? results.size() + maxStackSize : std::numeric_limits<size_t>::max());
}

static ALWAYS_INLINE void appendFramesBelow(VM& vm, JSCell* owner, WTF::Vector<StackFrame>& results, const RunWalk& walk, bool hasRoom, const JSC::Interpreter::StackTraceStart& start, size_t maxStackSize)
{
    if (hasRoom && mayHaveFramesBelowOnStack(vm, walk))
        appendFramesBelowOnStack(vm, owner, results, walk, start, maxStackSize);
    else if (JSCell* awaiter = findAwaiterBelow(start.entryFrameOfFramesAbove))
        appendAwaitingCallersBelow(vm, owner, results, awaiter, maxStackSize);
}

static ALWAYS_INLINE ReturnAddressTrace* tryMakeTrace(VM& vm, JSCell* owner, size_t maxStackSize, WTF::Vector<StackFrame>& otherFrames, const Invocable<void*(size_t)> auto& allocate, Instance* instance, const CapturedRun& run, const RunWalk& walk, const FramesAboveRun& framesAbove, bool calleeOfFirstFrameWasEntered, EntryFrame* entryFrameOfLastRun)
{
    if (run.hasFrameListedBehindTailCall || !run.numberShown || !run.foundConstructorToSkip || !fitsInTrace(run)) {
        countEvent(vm, RuntimeCounterID::ReturnAddressTraceFallbacks);
        return nullptr;
    }

    size_t numberOfFramesAbove = std::min(run.numberShown, maxStackSize);
    EntryFrame* entryFrameOfFramesAbove = walk.isAmongFramesThatWait() ? nullptr : entryFrameOfLastRun;
    bool mayHaveFramesOnStack = numberOfFramesAbove < maxStackSize && mayHaveFramesBelowOnStack(vm, walk);
    AwaitingCallers awaitingCallers;
    JSCell* awaiter = mayHaveFramesOnStack ? nullptr : findAwaiterBelow(entryFrameOfFramesAbove);
    if (awaiter) [[unlikely]] {
        if (tryFindAwaitingCallers(awaiter, maxStackSize, awaitingCallers))
            awaiter = nullptr;
        else
            awaitingCallers.size = 0;
    }
    auto addressesOfCallers = awaitingCallers.span();

    auto* trace = static_cast<ReturnAddressTrace*>(allocate(ReturnAddressTrace::allocationSize(run.returnAddresses.size(), addressesOfCallers.size())));
    if (!trace)
        return nullptr;
    bool isFull = numberOfFramesAbove - framesAbove.numberShown + otherFrames.size() + addressesOfCallers.size() >= maxStackSize;
    fillTrace(*trace, instance, run, maxStackSize, framesAbove, calleeOfFirstFrameWasEntered, addressesOfCallers, isFull);
    if (!mayHaveFramesOnStack && !awaiter) [[likely]]
        return trace;

    if (mayHaveFramesOnStack) {
        appendFramesBelowOnStack(vm, owner, otherFrames, walk, {
            .entryFrameOfFramesAbove = entryFrameOfFramesAbove,
            .numberOfFramesAbove = numberOfFramesAbove - framesAbove.numberShown,
        }, maxStackSize);
    } else
        appendAwaitingCallersBelow(vm, owner, otherFrames, awaiter, maxStackSize);
    trace->isFull = numberOfFramesAbove - framesAbove.numberShown + otherFrames.size() + addressesOfCallers.size() >= maxStackSize;
    return trace;
}

static ALWAYS_INLINE ReturnAddressTrace* tryCaptureRun(VM& vm, JSCell* owner, size_t maxStackSize, WTF::Vector<StackFrame>& otherFrames, JSCell* lastConstructorToSkip, TopFramePolicy topFramePolicy, const Invocable<void*(size_t)> auto& allocate)
{
    if (!vm.hasCompiledCode() || !vm.topCallFrame || !maxStackSize || vm.aotState().stackPointerOfImport)
        return nullptr;

    FramesAboveRun framesAbove;
    std::optional<RunStart> start;
    if (topFramePolicy == TopFramePolicy::Include)
        start = findRunAtTop(vm);
    else if (CallFrame* top = vm.topCallFrame; returnsIntoImage(vm, top) || top->callerFrameOrEntryFrame() == vm.topEntryFrame) {
        if (isTopFrameCompiled(vm))
            return nullptr;
        start = findRunBelowHostFunction(vm, topFramePolicy);
    }
    if (!start) {
        if (topFramePolicy == TopFramePolicy::Include && maxStackSize >= 2 && !lastConstructorToSkip)
            start = findRunBelowHostFunction(vm, topFramePolicy);
        if (start) {
            if (!otherFrames.capacity())
                otherFrames.reserveInitialCapacity(1);
            otherFrames.append(StackFrame(vm, owner, vm.topCallFrame->callee().asCell()));
        } else {
            start = findRunBelowInterpretedFrames(vm, owner, otherFrames, maxStackSize, topFramePolicy, lastConstructorToSkip);
            if (start)
                lastConstructorToSkip = nullptr;
            else if (!lastConstructorToSkip && !isOnlyTopFrame(vm))
                start = findRunBelowOtherFrames(vm, owner, otherFrames, maxStackSize, topFramePolicy);
        }
        if (!start)
            return nullptr;
        framesAbove = { otherFrames.size(), true };
    }
    Instance* instance = vm.aotState().onlyInstance;
    if (!instance) [[unlikely]] {
        instance = findInstanceAmongSeveral(vm, *start);
        if (!instance)
            return nullptr;
    }

    RunWalk walk(vm.aotState(), *start, std::bit_cast<const CallFrame*>(frameWithAwaitingCallers(*instance)));
    if (walk.isAtEnd())
        return nullptr;
    bool calleeWasEntered = start->calleeWasEntered || walk.constructFrameLeftMakesThis();
    CapturedRun run;
    captureRun(vm, walk, run, maxStackSize, lastConstructorToSkip, framesAbove, calleeWasEntered);
    return tryMakeTrace(vm, owner, maxStackSize, otherFrames, allocate, instance, run, walk, framesAbove, calleeWasEntered, start->entryFrame);
}

ReturnAddressTrace* tryCaptureStackTrace(VM& vm, JSCell* owner, size_t maxStackSize, std::unique_ptr<WTF::Vector<StackFrame>>& otherFrames, JSCell* lastConstructorToSkip, TopFramePolicy topFramePolicy)
{
    if (owner->inherits<Exception>())
        countEvent(vm, RuntimeCounterID::ThrowStackTracesCaptured);
    std::optional<AssertNoGC> assertNoGC { std::in_place };
    WTF::Vector<StackFrame> results;
    auto* trace = tryCaptureRun(vm, owner, maxStackSize, results, lastConstructorToSkip, topFramePolicy, [&](size_t size) {
        assertNoGC.reset();
        void* memory = vm.auxiliarySpace().allocate(vm, size, nullptr, AllocationFailureMode::ReturnNull);
        assertNoGC.emplace();
        return memory;
    });
    if (trace && !results.isEmpty()) {
        results.shrinkToFit();
        otherFrames = makeUnique<WTF::Vector<StackFrame>>(WTF::move(results));
    }
    return trace;
}

ReturnAddressTrace* tryCaptureStackTraceBelow(VM& vm, JSCell* owner, size_t maxStackSize, JSCell* caller)
{
    std::unique_ptr<WTF::Vector<StackFrame>> otherFrames;
    auto* trace = tryCaptureStackTrace(vm, owner, maxStackSize, otherFrames, caller, TopFramePolicy::Skip);
    if (!trace || otherFrames || trace->isBelowOtherFrames || trace->omittedFrameCount != 1)
        return nullptr;
    const CallSiteCache::Entry* site = vm.aotState().callSiteCache->resolve(*Image::current(), ReturnAddressTrace::decode(trace->returnAddresses()[0], imageCodeStart()));
    if (!site || site->isStubReturnSite() || site->site.inlineFrame || site->site.calledBuiltin || site->innermostVisibility != TraceVisibility::Visible || !isClosureOf(caller, site->innermostFunction))
        return nullptr;
    trace->isOfCaptureStackTrace = true;
    return trace;
}

bool beginsAt(const ReturnAddressTrace& trace, const void* returnAddress)
{
    return trace.numberOfReturnAddresses && ReturnAddressTrace::decode(trace.returnAddresses()[0], imageCodeStart()) == returnAddress;
}

template<typename DidShow, typename Emit>
class ShownFrameLister {
public:
    ShownFrameLister(const Image& image, InlineFrameReader& reader, ShownFrameFilter filter, unsigned numberToOmit, const DidShow& didShow, const Emit& emit)
        : m_image(image)
        , m_reader(reader)
        , m_filter(filter)
        , m_numberToOmit(numberToOmit)
        , m_didShow(didShow)
        , m_emit(emit)
    {
    }

    ShownFrameFilter filter() const { return m_filter; }
    void lookFor(JSCell** lastToSkip) { m_lastToSkip = lastToSkip; }

    ALWAYS_INLINE bool addMachineFrame(const CallSiteCache::Entry& entry, bool isAtFirstReadSite, bool isCaller)
    {
        const CallSiteRecord& record = entry.site;
        bool isAtRead = isAtFirstReadSite && record.firstReadSite;
        CallSiteIndex site = isAtRead ? *record.firstReadSite : record.callSite;
        bool isTailDeleted = record.isTailDeleted(isCaller && !isAtRead);
        bool isInnermostOfRun = !std::exchange(m_hasAddedMachineFrame, true);
        if (record.inlineFrame || record.calledBuiltin || isTailDeleted || entry.innermostVisibility != TraceVisibility::Visible || m_numberToOmit) [[unlikely]]
            return addLogicalFrames(entry.code, record, site, isTailDeleted, isCaller, isInnermostOfRun);
        TraceFrame frame { entry.code, entry.innermostFunction, site, false, false, false, false, isCaller };
        frame.isAtFailedTailCall = !isCaller && record.isTailCall();
        if (!handOn())
            return false;
        m_filter = ShownFrameFilter(true);
        show(frame, { frame.function, site });
        return true;
    }

    ALWAYS_INLINE bool didFindCallerOfMachineFrame(bool isConstructCall)
    {
        if (!isConstructCall || !m_pending) [[likely]]
            return true;
        m_pending->isConstructCall = true;
        m_pending->isAtFailedTailCall = false;
        return handOn();
    }

    NEVER_INLINE bool didFindCallerThatConstructed(FunctionID constructed)
    {
        auto isOfConstructedFunction = [&](const std::optional<TraceFrame>& frame) {
            return frame && (!constructed || FunctionDescription(frame->function).sourceFunction() == sourceFunctionOf(constructed));
        };
        if (isOfConstructedFunction(m_pending))
            return didFindCallerOfMachineFrame(true);
        if (!handOn())
            return false;
        if (!isOfConstructedFunction(m_hiddenBehindTailCall)) {
            if (constructed && m_lastToSkip && *m_lastToSkip && isClosureOf(*m_lastToSkip, constructed))
                *m_lastToSkip = nullptr;
            return true;
        }
        TraceFrame frame = *m_hiddenBehindTailCall;
        frame.isConstructCall = true;
        m_filter = ShownFrameFilter(true);
        show(frame, { frame.function, frame.callSite });
        return handOn();
    }

    NEVER_INLINE bool addFunctionWithoutMachineFrame(const TraceFrame& frame)
    {
        ASSERT(!m_pending);
        m_filter = ShownFrameFilter(true);
        show(frame, { frame.function, frame.callSite });
        return handOn();
    }

    ALWAYS_INLINE bool handOn()
    {
        if (!m_pending)
            return true;
        TraceFrame frame = *std::exchange(m_pending, std::nullopt);
        return m_emit(frame);
    }

private:
    ALWAYS_INLINE void show(const TraceFrame& frame, const LogicalFrame& logicalFrame)
    {
        m_pending = frame;
        m_pendingSource = { };
        m_hiddenBehindTailCall = std::nullopt;
        m_didShow(*m_pending, logicalFrame);
    }

    bool isEntrypointOfPending(const FunctionDescription& description)
    {
        if (description.visibility() == TraceVisibility::Visible)
            return false;
        if (!m_pendingSource)
            m_pendingSource = FunctionDescription(m_pending->function).sourceFunction();
        return description.sourceFunction() == m_pendingSource;
    }

    NEVER_INLINE bool addLogicalFrames(CompiledFunctionID code, CallSiteRecord record, CallSiteIndex site, bool isTailDeleted, bool isCaller, bool isInnermostOfRun)
    {
        bool isAtFailedTailCall = !isCaller && (record.calledBuiltin ? leavesByTailCall(record.calledBuiltin) : record.isTailCall());
        for (LogicalFrame frame = innermostLogicalFrame(m_image, m_reader, { code, site, record.inlineFrame, isTailDeleted, record.calledBuiltin, isCaller });; frame = callerOfInlinedFrame(m_image, m_reader, code, frame), isCaller = true, isAtFailedTailCall = false) {
            FunctionDescription description(frame.function);
            if (m_pending && !isEntrypointOfPending(description) && !handOn())
                return false;
            if (std::exchange(isInnermostOfRun, false) && frame.isTailDeleted && m_lastToSkip && *m_lastToSkip && isClosureOf(*m_lastToSkip, frame.function)) {
                if (!handOn())
                    return false;
                *m_lastToSkip = nullptr;
            }

            if (m_filter.shows(description.visibility(), frame.isTailDeleted)) {
                if (m_numberToOmit)
                    --m_numberToOmit;
                else {
                    if (!handOn())
                        return false;
                    TraceFrame shown { code, frame.function, frame.callSite, !!frame.inlineFrame, false, false, false, isCaller };
                    shown.isAtFailedTailCall = isAtFailedTailCall;
                    show(shown, frame);
                }
            } else if (frame.isTailDeleted && !frame.isOfCalledBuiltin && description.visibility() == TraceVisibility::Visible)
                m_hiddenBehindTailCall = TraceFrame { code, frame.function, frame.callSite, !!frame.inlineFrame, false, false, false, isCaller };
            else if (m_hiddenBehindTailCall && !isEntrypointOf(frame.function, FunctionDescription(m_hiddenBehindTailCall->function).sourceFunction()))
                m_hiddenBehindTailCall = std::nullopt;

            if (m_pending && !frame.isOfCalledBuiltin && frame.inlineFrame && frame.isInlinedConstructCall) {
                m_pending->isConstructCall = true;
                m_pending->isAtFailedTailCall = false;
                if (!handOn())
                    return false;
            }
            if (!frame.hasCallerInMachineFrame())
                return true;
        }
    }

    const Image& m_image;
    InlineFrameReader& m_reader;
    ShownFrameFilter m_filter;
    unsigned m_numberToOmit;
    std::optional<TraceFrame> m_pending;
    FunctionID m_pendingSource;
    std::optional<TraceFrame> m_hiddenBehindTailCall;
    JSCell** m_lastToSkip { nullptr };
    bool m_hasAddedMachineFrame { false };
    const DidShow& m_didShow;
    const Emit& m_emit;
};

static ALWAYS_INLINE void showRunOf(const ReturnAddressTrace& trace, ShownFrameFilter filter, unsigned numberToOmit, const auto& emit)
{
    const Image& image = *Image::current();
    CallSiteCache& cache = *trace.instance->vm->aotState().callSiteCache;
    uintptr_t codeStart = imageCodeStart();
    auto didShow = [](TraceFrame&, const LogicalFrame&) { };
    ShownFrameLister lister(image, cache.inlineFrames(), filter, numberToOmit, didShow, emit);

    auto returnAddresses = trace.returnAddresses();
    for (size_t i = 0; i < returnAddresses.size(); ++i) {
        auto flags = trace.flagsAt(i);
        const CallSiteCache::Entry* entry = cache.resolve(image, ReturnAddressTrace::decode(returnAddresses[i], codeStart));
        RELEASE_ASSERT(entry && !entry->isStubReturnSite());
        if (!lister.addMachineFrame(*entry, flags.contains(ReturnAddressTrace::Flag::IsAtFirstReadSite), i || trace.calleeOfFirstFrameWasEntered))
            return;
        if (!lister.didFindCallerOfMachineFrame(flags.contains(ReturnAddressTrace::Flag::IsConstructCall)))
            return;
    }
    lister.handOn();
}

void forEachShownFrame(const ReturnAddressTrace& trace, const ScopedLambda<void(const TraceFrame&)>& functor)
{
    size_t numberShown = trace.numberOfFramesOnTop;
    if (numberShown >= trace.limit)
        return;
    auto emit = [&](const TraceFrame& frame) {
        functor(frame);
        return ++numberShown < trace.limit;
    };
    ShownFrameFilter filter(trace.isBelowOtherFrames || trace.omittedFrameCount);
    unsigned numberToOmit = trace.omittedFrameCount;
    showRunOf(trace, filter, numberToOmit, emit);
}

struct ShownFrameOfRun {
    TraceFrame frame;
    CallFrame* machineFrame { nullptr };
    bool isAboveFramesThatWait { false };
};

static ALWAYS_INLINE bool forEachShownFrameOfRun(VM& vm, RunWalk& walk, bool calleeWasEntered, ShownFrameFilter& filter, const Invocable<IterationStatus(const ShownFrameOfRun&)> auto& functor, JSCell** lastToSkip = nullptr)
{
    ASSERT(!walk.isAtEnd());

    InlineFrameReader& reader = vm.aotState().callSiteCache->inlineFrames();

    ShownFrameOfRun shown;
    bool isOutermostOfMachineFrame = false;

    auto didShow = [&](TraceFrame&, const LogicalFrame& logicalFrame) ALWAYS_INLINE_LAMBDA {
        shown.machineFrame = walk.machineFrame();
        shown.isAboveFramesThatWait = false;
        isOutermostOfMachineFrame = !logicalFrame.hasCallerInMachineFrame();
    };
    auto emit = [&](TraceFrame& frame) ALWAYS_INLINE_LAMBDA {
        shown.frame = frame;
        return functor(shown) == IterationStatus::Continue;
    };
    ShownFrameLister lister(walk.image(), reader, filter, 0, didShow, emit);
    lister.lookFor(lastToSkip);

    CompiledFunctionID outermostCode;
    auto didFindConstructSite = [&]() NEVER_INLINE {
        return lister.didFindCallerThatConstructed(walk.constructedFunction());
    };
    if (walk.constructFrameLeftMakesThis()) [[unlikely]] {
        calleeWasEntered = true;
        std::optional<TraceFrame> frame = walk.site().site.isConstruct() ? walk.functionWhoseThisIsMade(walk.constructedFunction()) : std::nullopt;
        if (frame && !lister.addFunctionWithoutMachineFrame(*frame))
            return false;
    } else if (walk.site().site.isConstruct() && !didFindConstructSite()) {
        return false;
    }
    for (bool isCaller = calleeWasEntered;; isCaller = true) {
        outermostCode = walk.site().code;
        isOutermostOfMachineFrame = false;
        if (!lister.addMachineFrame(walk.site(), walk.isAtFirstReadSite(), isCaller))
            return false;
        walk.advance();
        shown.isAboveFramesThatWait = isOutermostOfMachineFrame && walk.isAmongFramesThatWait();
        if (walk.isAtEnd())
            break;
        const CallSiteCache::Entry& caller = walk.site();
        if (caller.site.isConstruct() && !didFindConstructSite())
            return false;
    }
    if (FunctionID constructed = walk.runEnd().constructedFunction()) {
        if (!lister.didFindCallerThatConstructed(constructed))
            return false;
    } else if (!lister.didFindCallerOfMachineFrame(walk.runEnd().constructs(walk.image().rootFunctionOf(outermostCode.index()))))
        return false;
    if (!lister.handOn())
        return false;
    filter = lister.filter();
    return true;
}

static ALWAYS_INLINE auto appenderOfShownFrames(VM& vm, WTF::Vector<StackFrame>& results, RunListing& listing)
{
    void* stackPointerOfImport = vm.aotState().stackPointerOfImport;
    return [&results, &listing, stackPointerOfImport](const ShownFrameOfRun& shown) ALWAYS_INLINE_LAMBDA {
        if (results.size() >= listing.maxResultsSize)
            return IterationStatus::Done;
        if (listing.framesToSkip) {
            --listing.framesToSkip;
            return IterationStatus::Continue;
        }
        if (listing.caller) {
            if (isClosureOf(listing.caller, shown.frame.function))
                listing.caller = nullptr;
            return IterationStatus::Continue;
        }
        listing.hasReachedFrame = true;
        if (stackPointerOfImport && shown.machineFrame >= stackPointerOfImport) [[unlikely]]
            return IterationStatus::Done;
        listing.hasListedFrame = true;

        results.constructAndAppend(shown.frame);
        if (listing.filter && !(*listing.filter)(results.last()))
            results.removeLast();
        if (shown.isAboveFramesThatWait && FunctionDescription(shown.frame.function).isAsync())
            listing.isAboveFramesThatWait = true;
        return results.size() < listing.maxResultsSize ? IterationStatus::Continue : IterationStatus::Done;
    };
}

static ALWAYS_INLINE bool appendShownFramesOfRun(VM& vm, RunWalk& walk, bool calleeWasEntered, ShownFrameFilter& filter, WTF::Vector<StackFrame>& results, RunListing& listing)
{
    return forEachShownFrameOfRun(vm, walk, calleeWasEntered, filter, appenderOfShownFrames(vm, results, listing), &listing.caller);
}

static NEVER_INLINE IterationStatus appendFunctionWhoseThisTheAdapterMakes(VM& vm, const CompiledFrameIterator::RunEnd& runEnd, ShownFrameFilter& filter, WTF::Vector<StackFrame>& results, RunListing& listing)
{
    FunctionID constructed = runEnd.constructedFunction();
    std::optional<TraceFrame> frame = constructed ? makeElidedConstructorFrame(*vm.aotState().image, constructed) : std::nullopt;
    if (!frame)
        return IterationStatus::Continue;
    filter = ShownFrameFilter(true);
    return appenderOfShownFrames(vm, results, listing)({ *frame, runEnd.adapterFrame });
}

IterationStatus appendShownFramesOfRun(VM& vm, CompiledFrameIterator& frames, ShownFrameFilter& filter, WTF::Vector<StackFrame>& results, RunListing& listing)
{
    if (frames.isAtEnd()) {
        if (frames.runEnd().makesThis) [[unlikely]]
            return appendFunctionWhoseThisTheAdapterMakes(vm, frames.runEnd(), filter, results, listing);
        return IterationStatus::Continue;
    }
    if (frames.isAmongFramesThatWait())
        return IterationStatus::Continue;
    RunStart start { frames.stackPointer(), frames.framePointer(), const_cast<void*>(frames.callSite().address), frames.entryFrame(), frames.isAtFirstReadSite(), frames.calleeWasEntered(), frames.plainFunctionConstructFrameLeft(), frames.constructFrameLeftMakesThis() };
    RunWalk walk(vm.aotState(), start, std::bit_cast<const CallFrame*>(frameWithAwaitingCallers(*frames.instance())));
    if (!appendShownFramesOfRun(vm, walk, frames.calleeWasEntered(), filter, results, listing))
        return IterationStatus::Done;
    frames.leaveRunAt(walk.exit(), walk.runEnd());
    return IterationStatus::Continue;
}

static ALWAYS_INLINE std::optional<TraceFrame> tryGetVisibleFrameOnTop(const RunWalk& walk, bool calleeWasEntered)
{
    const CallSiteCache::Entry& entry = walk.site();
    const CallSiteRecord& record = entry.site;
    if (record.inlineFrame || record.calledBuiltin || record.isConstruct() || record.isTailDeleted(calleeWasEntered) || entry.innermostVisibility != TraceVisibility::Visible)
        return std::nullopt;
    if (walk.isAtFirstReadSite() || walk.constructFrameLeftMakesThis())
        return std::nullopt;
    TraceFrame frame { entry.code, entry.innermostFunction, record.callSite, false, false, false, false, calleeWasEntered };
    frame.isAtFailedTailCall = !calleeWasEntered && record.isTailCall();
    return frame;
}

std::optional<TraceFrame> findShownFrameOnTop(VM& vm, HiddenFrameOnTop hiddenFrameOnTop)
{
    AssertNoGC assertNoGC;
    if (!vm.hasCompiledCode() || !vm.topCallFrame || vm.aotState().stackPointerOfImport)
        return std::nullopt;
    std::optional<RunStart> start = findRunAtTop(vm);
    bool isBelowHostFunction = !start;
    if (isBelowHostFunction)
        start = findRunBelowHostFunction(vm, TopFramePolicy::Skip);
    if (!start)
        start = findRunBelowWebAssembly(vm);
    if (!start)
        return std::nullopt;
    RunWalk walk(vm.aotState(), *start, findFrameWithAwaitingCallers(vm, *start));
    if (walk.isAtEnd())
        return std::nullopt;
    if (std::optional<TraceFrame> frame = tryGetVisibleFrameOnTop(walk, start->calleeWasEntered)) [[likely]]
        return frame;
    std::optional<TraceFrame> found;
    ShownFrameFilter filter = hiddenFrameOnTop == HiddenFrameOnTop::IsShown ? ShownFrameFilter::showingWhateverIsOnTop(isBelowHostFunction) : ShownFrameFilter(isBelowHostFunction);
    forEachShownFrameOfRun(vm, walk, start->calleeWasEntered, filter, [&](const ShownFrameOfRun& shown) {
        found = shown.frame;
        return IterationStatus::Done;
    });
    return found;
}

bool tryGetStackTrace(VM& vm, JSCell* owner, WTF::Vector<StackFrame>& results, size_t framesToSkip, size_t maxStackSize, const ScopedLambda<bool(const StackFrame&)>* wanted)
{
    AssertNoGC assertNoGC;
    if (!vm.hasCompiledCode() || !vm.topCallFrame || !maxStackSize || vm.aotState().stackPointerOfImport)
        return false;
    RunListing listing { maxStackSize, framesToSkip, nullptr, wanted };
    std::optional<RunStart> start = findRunAtTop(vm);
    bool isBelowHostFunction = !start;
    if (isBelowHostFunction) {
        start = findRunBelowHostFunction(vm, TopFramePolicy::Include);
        if (!start)
            return false;
    }
    RunWalk walk(vm.aotState(), *start, findFrameWithAwaitingCallers(vm, *start));
    if (walk.isAtEnd())
        return false;

    if (!results.capacity())
        results.reserveInitialCapacity(std::min(maxStackSize, CapturedRun::inlineCapacity / 2));
    bool hasListedFrame = false;
    if (isBelowHostFunction) {
        if (listing.framesToSkip)
            --listing.framesToSkip;
        else {
            hasListedFrame = true;
            results.constructAndAppend(vm, owner, vm.topCallFrame->callee().asCell());
            if (wanted && !(*wanted)(results.last()))
                results.removeLast();
        }
    }
    ShownFrameFilter filter(isBelowHostFunction);
    bool hasListedAll = results.size() < maxStackSize && appendShownFramesOfRun(vm, walk, start->calleeWasEntered, filter, results, listing);
    hasListedFrame |= listing.hasListedFrame;

    EntryFrame* entryFrameOfFramesAbove = hasListedFrame && !listing.isAboveFramesThatWait ? start->entryFrame : nullptr;
    appendFramesBelow(vm, owner, results, walk, hasListedAll, {
        .entryFrameOfFramesAbove = entryFrameOfFramesAbove,
        .framesToSkip = listing.framesToSkip,
        .filter = wanted,
    }, maxStackSize);
    return true;
}

void forEachShownFrame(CompiledFunctionID code, const CallSiteRecord& site, ShownFrameFilter& filter, const ScopedLambda<void(const TraceFrame&)>& functor)
{
    const Image& image = *Image::current();
    InlineFrameReader reader;
    for (LogicalFrame frame = innermostLogicalFrame(image, reader, { code, site.callSite, site.inlineFrame, site.isTailDeleted(false) });; frame = callerOfInlinedFrame(image, reader, code, frame)) {
        if (filter.shows(FunctionDescription(frame.function).visibility(), frame.isTailDeleted))
            functor(TraceFrame { code, frame.function, frame.callSite, !!frame.inlineFrame, frame.isInlinedConstructCall, false, false, false });
        if (!frame.hasCallerInMachineFrame())
            break;
    }
}

std::optional<TraceFrame> tryGetClassCallWithoutNewFrame(VM& vm, CallFrame* callFrame)
{
    if (vm.aotState().classCalledWithoutNew != callFrame) [[likely]]
        return std::nullopt;
    Closure* classObject = uncheckedDowncast<Closure>(callFrame->jsCallee());
    FunctionID function = classObject->function();
    if (FunctionDescription(function).visibility() == TraceVisibility::Hidden)
        return std::nullopt;
    const Image& image = *Image::current();
    for (FunctionID candidate : { function, sourceFunctionOf(function) }) {
        if (auto code = image.imageFunctionFromClosureWord(candidate))
            return TraceFrame { CompiledFunctionID(*code), function, CallSiteIndex(0), false, false, true };
    }
    CodeLocation entered = image.locate(std::bit_cast<const void*>(ClosureWord::addressOf(classObject->entry(), std::bit_cast<uintptr_t>(image.code().data()))));
    if (entered.kind == CodeKind::Function)
        return TraceFrame { CompiledFunctionID(entered.function), function, CallSiteIndex(0), false, false, true };
    return std::nullopt;
}

std::optional<SourcePosition> definitionOf(const TraceFrame& frame)
{
    if (std::optional<SourcePosition> definition = FunctionDescription(frame.function).definition())
        return definition->shown();
    if (!frame.code || frame.isInlined)
        return std::nullopt;
    auto position = Image::current()->positionOf(frame.code.index(), CallSiteIndex(0));
    return position ? std::optional(position->shown()) : std::nullopt;
}

std::optional<SourcePosition> positionOf(const TraceFrame& frame)
{
    const Image& image = *Image::current();
    if (builtinOfFunctionInFrames(frame.function) && FunctionDescription(frame.function).builtinKind() == StackTraceBuiltinKind::JSBuiltin) [[unlikely]]
        return SourcePosition { startOfBuiltinFunction, ModuleID() };
    if (image.isObfuscated())
        return SourcePosition { obfuscatedPositionOf(frame), moduleShownByObfuscatedImage(frame.function) };
    std::optional<SourcePosition> position = image.positionOf(frame.code.index(), frame.callSite);
    if (position)
        position = position->shown();
    if (position && position->startIsForCallers) {
        if (frame.isCaller)
            position->lineColumn = position->constructionStart;
        position->constructionStart = { 0, 0 };
        position->startIsForCallers = false;
    }
    if (position && position->startIsWhereWritten) {
        position->constructionStart = { 0, 0 };
        position->startIsWhereWritten = false;
    }
    return position;
}

ModuleID moduleShownByObfuscatedImage(FunctionID function)
{
    FunctionDescription description(function);
    if (!description.isInRuntimeModule())
        return ModuleID();
    std::span modules = Image::current()->section<ModuleOfRuntimeFunctions>(ImageSection::Positions);
    auto next = std::ranges::upper_bound(modules, description.sourceFunction().index(), { }, &ModuleOfRuntimeFunctions::firstFunction);
    uint32_t module = next == modules.begin() ? ModuleOfRuntimeFunctions::none : std::prev(next)->module;
    return module == ModuleOfRuntimeFunctions::none ? ModuleID() : ModuleID(module);
}

LineColumn obfuscatedPositionOf(const TraceFrame& frame)
{
    return { frame.code.index() + 1, frame.callSite.bits() + 1 };
}

String sourceURLOf(ModuleID module)
{
    return module ? moduleFilePath(module) : emptyString();
}

static String urlOfEvaluatedString(ModuleID evaluator)
{
    return URL::fileURLWithFileSystemPath(moduleFilePath(evaluator)).string();
}

String sourceURLOf(const SourcePosition& position)
{
    return position.isInEvaluatedString ? urlOfEvaluatedString(position.source) : sourceURLOf(position.source);
}

String displayPathOf(const SourcePosition& position)
{
    return position.isInEvaluatedString ? urlOfEvaluatedString(position.source) : displayPathOf(position.source);
}

String displayPathOf(ModuleID module)
{
    return module ? moduleDisplayPath(module) : emptyString();
}

String declaringFilePath(JSCell* compiledFunction)
{
    std::optional<FunctionID> function = functionOf(compiledFunction);
    std::optional<SourcePosition> definition = function ? FunctionDescription(*function).definition() : std::nullopt;
    return definition ? sourceURLOf(definition->source) : String();
}

String sourceProviderURLOf(ModuleID module)
{
    return module ? sourceProviderURL(module) : emptyString();
}

String sourceProviderURLOf(const TraceFrame& frame, const std::optional<SourcePosition>& position)
{
    if (FunctionDescription(frame.function).isHelperOfCompiler()) [[unlikely]]
        return compilerHelpersModule;
    if (!position)
        return emptyString();
    return position->isInEvaluatedString ? sourceURLOf(*position) : sourceProviderURLOf(position->source);
}

struct SuspendedAsyncFunction {
    SavedFrame* coroutine { nullptr };
    JSPromise* promise { nullptr };
    SavedFrame* waiter { nullptr };
};

static ALWAYS_INLINE SavedFrame* tryGetSavedFrame(JSCell* cell)
{
    return cell->type() == ObjectType && cell->classInfo() == SavedFrame::info() ? uncheckedDowncast<SavedFrame>(cell) : nullptr;
}

static ALWAYS_INLINE SuspendedAsyncFunction describeSuspendedAsyncFunction(SavedFrame* saved)
{
    if (saved->kind() != CoroutineKind::AsyncFunction)
        return { };
    switch (saved->continuation()) {
    case SavedFrame::Continuation::None:
        return { saved, nullptr, nullptr };
    case SavedFrame::Continuation::Promise:
        return { saved, uncheckedDowncast<JSPromise>(saved->promiseOrWaiter()), nullptr };
    case SavedFrame::Continuation::Waiter:
        return { saved, nullptr, uncheckedDowncast<SavedFrame>(saved->promiseOrWaiter()) };
    case SavedFrame::Continuation::CombinatorElement:
        return { saved, saved->promiseOfCombinator(), nullptr };
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static ALWAYS_INLINE SuspendedAsyncFunction findSuspendedAsyncFunction(JSCell* cell)
{
    SavedFrame* saved = tryGetSavedFrame(cell);
    return saved ? describeSuspendedAsyncFunction(saved) : SuspendedAsyncFunction { };
}

static NEVER_INLINE void appendInlinedFrames(const CallSiteCache::Entry& entry, WTF::Vector<StackFrame>& results)
{
    ShownFrameFilter filter(true);
    CallSiteRecord site = entry.site;
    site.kind = CallSiteKind::Plain;
    forEachShownFrame(entry.code, site, filter, [&](const TraceFrame& frame) {
        if (FunctionDescription(frame.function).isAsync())
            results.constructAndAppend(frame, true);
    });
}

static ALWAYS_INLINE void appendFrames(CallSiteCache& cache, const void* returnAddress, WTF::Vector<StackFrame>& results)
{
    const CallSiteCache::Entry* entry = cache.find(returnAddress);
    if (!entry) [[unlikely]]
        entry = cache.resolve(*Image::current(), returnAddress);
    if (!entry || entry->isStubReturnSite() || entry->isInModuleBody)
        return;
    if (entry->site.inlineFrame) [[unlikely]] {
        appendInlinedFrames(*entry, results);
        return;
    }
    if (entry->innermostVisibility == TraceVisibility::Visible && entry->innermostIsAsync)
        results.constructAndAppend(TraceFrame { entry->code, entry->innermostFunction, entry->site.callSite, false, false }, true);
}

static ALWAYS_INLINE void appendFrames(CallSiteCache& cache, const SuspendedAsyncFunction& suspended, WTF::Vector<StackFrame>& results)
{
    if (suspended.coroutine)
        appendFrames(cache, suspended.coroutine->resumeAddress(), results);
}

void appendAwaitingCallers(const ReturnAddressTrace& trace, WTF::Vector<StackFrame>& results, size_t numberOfFramesInFront)
{
    if (!trace.numberOfAwaitingCallers)
        return;
    CallSiteCache& cache = *trace.instance->vm->aotState().callSiteCache;
    uintptr_t codeStart = imageCodeStart();
    size_t maxSize = (trace.isOfCaptureStackTrace ? numberOfFramesInFront : results.size()) + trace.limit;
    for (uint32_t address : trace.awaitingCallers())
        appendFrames(cache, ReturnAddressTrace::decode(address, codeStart), results);
    if (results.size() > maxSize)
        results.shrink(maxSize);
}

using ReturnAddresses = Vector<const void*, 8>;
static ReturnAddresses findAwaitingCallsOnStack(const SavedFrame& saved)
{
    ReturnAddresses found;
    if (!saved.isOnStack())
        return found;
    const Instance& instance = *Instance::owning(&saved);
    const uint64_t* frame = frameWithAwaitingCallers(instance);
    if (!frame) [[likely]]
        return found;
    for (; SavedFrame::forFrame(instance, frame) != &saved; frame = std::bit_cast<const uint64_t*>(frame[0])) {
        const void* returnAddress = removeReturnAddressSignature(std::bit_cast<const void*>(frame[1]));
        const CallSiteCache::Entry* entry = instance.vm->aotState().callSiteCache->resolve(*Image::current(), returnAddress);
        if (!entry || entry->isStubReturnSite())
            return { };
        found.append(returnAddress);
    }
    return found;
}

static ALWAYS_INLINE bool isModuleBody(VM& vm, const SavedFrame& saved)
{
    const Image& image = *Image::current();
    CallSiteCache& cache = *vm.aotState().callSiteCache;
    const CallSiteCache::Entry* entry = cache.find(saved.resumeAddress());
    if (!entry) [[unlikely]]
        entry = cache.resolve(image, saved.resumeAddress());
    if (entry)
        return entry->isInModuleBody;
    CodeLocation location = image.locate(saved.resumeAddress());
    return location.kind == CodeKind::Function && FunctionDescription(image.rootFunctionOf(location.function)).codeType() == ModuleCode;
}

bool isSuspendedAsyncFunction(JSCell* cell)
{
    SavedFrame* saved = tryGetSavedFrame(cell);
    return saved && saved->kind() == CoroutineKind::AsyncFunction && (!isModuleBody(cell->vm(), *saved) || !findAwaitingCallsOnStack(*saved).isEmpty());
}

bool isSuspendedModuleBody(VM& vm, JSValue coroutine)
{
    SavedFrame* saved = coroutine.isCell() ? tryGetSavedFrame(coroutine.asCell()) : nullptr;
    return saved && isModuleBody(vm, *saved);
}

JSPromise* asyncFunctionPromise(JSCell* coroutine)
{
    return findSuspendedAsyncFunction(coroutine).promise;
}

Vector<JSPromise*, 4> promisesSettledBy(JSCell* coroutine)
{
    AssertNoGC assertNoGC;
    Vector<JSPromise*, 4> promises;
    if (auto* tuple = coroutine ? dynamicDowncast<InternalFieldTuple>(coroutine) : nullptr) {
        JSValue context = tuple->getInternalField(0);
        coroutine = context && context.isCell() ? context.asCell() : nullptr;
    }
    if (!coroutine)
        return promises;
    Vector<JSCell*, 4> work { coroutine };
    HashSet<JSCell*> visited;
    for (size_t i = 0; i < work.size(); ++i) {
        JSCell* current = work[i];
        if (!visited.add(current).isNewEntry)
            continue;
        if (auto* promise = dynamicDowncast<JSPromise>(current))
            promises.append(promise);
        else if (JSPromise* own = asyncFunctionPromise(current))
            promises.append(own);
        else if (auto* saved = tryGetSavedFrame(current); saved && saved->waiter())
            work.append(saved->waiter());
    }
    return promises;
}

void appendSuspendedAsyncFunction(VM& vm, JSCell*, WTF::Vector<StackFrame>& results, JSCell* coroutine)
{
    appendFrames(*vm.aotState().callSiteCache, findSuspendedAsyncFunction(coroutine), results);
}

static ALWAYS_INLINE bool isAwaitedByCompiledCode(uint16_t flagsOfPromise)
{
    constexpr uint16_t mask = JSPromise::stateMask | JSPromise::inlineReactionKindMask | JSPromise::inlineReactionMicrotaskMask;
    constexpr auto isAwaitedWith = [](InternalMicrotask task) {
        return static_cast<uint16_t>(static_cast<uint16_t>(JSPromise::Status::Pending)
            | static_cast<uint16_t>(JSPromise::InlineReactionKind::InternalMicrotask) << JSPromise::inlineReactionKindShift
            | static_cast<uint16_t>(task) << JSPromise::inlineReactionMicrotaskShift);
    };
    flagsOfPromise &= mask;
    return flagsOfPromise == isAwaitedWith(InternalMicrotask::CompiledAsyncFunctionResume) || flagsOfPromise == isAwaitedWith(InternalMicrotask::CompiledModuleBodyResume);
}

static ALWAYS_INLINE bool hasNoAwaiters(JSPromise& promise)
{
    uint16_t flags = promise.flags();
    return (flags & JSPromise::stateMask) != static_cast<uint16_t>(JSPromise::Status::Pending) || (!(flags & JSPromise::inlineReactionKindMask) && !promise.payloadCell());
}

JSCell* appendDirectAsyncCallers(VM& vm, JSCell*, WTF::Vector<StackFrame>& results, JSCell* coroutine, size_t maxStackSize)
{
    SuspendedAsyncFunction current = findSuspendedAsyncFunction(coroutine);
    if (!current.coroutine)
        return coroutine;
    CallSiteCache& cache = *vm.aotState().callSiteCache;
    if (ReturnAddresses awaitingCalls = findAwaitingCallsOnStack(*current.coroutine); !awaitingCalls.isEmpty()) [[unlikely]] {
        for (const void* returnAddress : awaitingCalls) {
            if (results.size() >= maxStackSize)
                return nullptr;
            appendFrames(cache, returnAddress, results);
        }
        if (results.size() > maxStackSize)
            results.shrink(maxStackSize);
        if (isModuleBody(vm, *current.coroutine))
            return nullptr;
    }
    for (;;) {
        SuspendedAsyncFunction caller;
        if (current.waiter) {
            if (results.size() >= maxStackSize)
                return nullptr;
            caller = describeSuspendedAsyncFunction(current.waiter);
        } else {
            if (!current.promise)
                return nullptr;
            // The elements of a combinator share its promise. The caller keeps the list of the promises it has followed.
            if (current.coroutine->continuation() == SavedFrame::Continuation::CombinatorElement)
                return current.coroutine;
            if (!isAwaitedByCompiledCode(current.promise->flags()) || results.size() >= maxStackSize)
                return hasNoAwaiters(*current.promise) ? nullptr : current.coroutine;
            JSValue context = current.promise->inlineReactionContext();
            if (!context || !context.isCell())
                return current.coroutine;
            caller = findSuspendedAsyncFunction(context.asCell());
        }
        if (!caller.coroutine)
            return current.coroutine;
        current = caller;
        appendFrames(cache, current, results);
        if (results.size() > maxStackSize)
            results.shrink(maxStackSize);
    }
}

static NEVER_INLINE bool tryFindAwaitingCallers(JSCell* awaiter, size_t maxStackSize, AwaitingCallers& callers)
{
    size_t limit = std::min<size_t>(maxStackSize, ReturnAddressTrace::maxAwaitingCallers);
    uintptr_t codeStart = imageCodeStart();
    auto tryAppend = [&](const SavedFrame& saved) ALWAYS_INLINE_LAMBDA {
        uintptr_t offset = std::bit_cast<uintptr_t>(saved.resumeAddress()) - codeStart;
        if (callers.size + 1 >= limit || offset >= ReturnAddressTrace::encodableCodeSize || offset % codeOffsetUnit) [[unlikely]]
            return false;
        callers.addresses[callers.size++] = ReturnAddressTrace::encode(saved.resumeAddress(), codeStart);
        return true;
    };

    SuspendedAsyncFunction current = findSuspendedAsyncFunction(awaiter);
    while (current.coroutine) {
        if (current.coroutine->isOnStack() && frameWithAwaitingCallers(*Instance::owning(current.coroutine))) [[unlikely]]
            return false;
        JSCell* last = nullptr;
        for (;;) {
            SuspendedAsyncFunction caller;
            if (current.waiter)
                caller = describeSuspendedAsyncFunction(current.waiter);
            else if (!current.promise)
                break;
            else if (current.coroutine->continuation() != SavedFrame::Continuation::CombinatorElement) {
                if (!isAwaitedByCompiledCode(current.promise->flags())) {
                    if (!hasNoAwaiters(*current.promise))
                        last = current.coroutine;
                    break;
                }
                JSValue context = current.promise->inlineReactionContext();
                if (context && context.isCell())
                    caller = findSuspendedAsyncFunction(context.asCell());
            }
            if (!caller.coroutine) {
                last = current.coroutine;
                break;
            }
            current = caller;
            if (!tryAppend(*current.coroutine))
                return false;
        }
        JSCell* next = last ? JSC::Interpreter::findAsyncCaller(last) : nullptr;
        if (!next)
            return true;
        current = findSuspendedAsyncFunction(next);
        if (!current.coroutine || !tryAppend(*current.coroutine))
            return false;
    }
    return false;
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
