/*
 *  Copyright (C) 1999-2000 Harri Porten (porten@kde.org)
 *  Copyright (C) 2003-2024 Apple Inc. All rights reserved.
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
#include "ErrorInstance.h"

#include "AOTErrorMessages.h"
#include "AOTImage.h"
#include "AOTStackTrace.h"
#include "CodeBlock.h"
#include "CustomGetterSetter.h"
#include "ErrorInstanceInlines.h"
#include "InlineCallFrame.h"
#include "IntegrityInlines.h"
#include "Interpreter.h"
#include "JSCInlines.h"
#include "JSObjectVisitInlines.h"
#include "ParseInt.h"
#include "StackFrame.h"
#include "VM.h"
#include <wtf/text/MakeString.h>

namespace JSC {

const ClassInfo ErrorInstance::s_info = { "Error"_s, &JSNonFinalObject::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(ErrorInstance) };

static JSC_DECLARE_CUSTOM_GETTER(errorInstanceMaterializingStackGetter);

JSC_DEFINE_CUSTOM_GETTER(errorInstanceMaterializingStackGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    VM& vm = globalObject->vm();
    auto* errorInstance = uncheckedDowncast<ErrorInstance>(JSValue::decode(thisValue));
    errorInstance->materializeErrorInfoIfNeeded(vm);
    return JSValue::encode(errorInstance->getDirect(vm, Identifiers::stackAtom()));
}

unsigned ErrorInstance::inlineCapacityOfStructures()
{
    static_assert(OBJECT_OFFSETOF(ErrorInstance, m_inlineStorage) == JSObject::offsetOfInlineStorage());
#if ENABLE(AOT)
    return AOT::Image::current() ? maxInlineCapacity : 0;
#else
    return 0;
#endif
}

ErrorInstance::ErrorInstance(VM& vm, Structure* structure, ErrorType errorType)
    : Base(vm, structure)
    , m_errorType(errorType)
    , m_stackOverflowError(false)
    , m_outOfMemoryError(false)
    , m_errorInfoMaterialized(false)
    , m_hasErrorInfo(false)
    , m_stackPropertyProvidedByCapturedStackTrace(false)
    , m_nativeGetterTypeError(false)
    , m_parseError(false)
#if ENABLE(WEBASSEMBLY)
    , m_catchableFromWasm(true)
#endif // ENABLE(WEBASSEMBLY)
#if USE(BUN_JSC_ADDITIONS)
    , m_stackStringIsFramesOnly(false)
#endif
{
}

ErrorInstance* ErrorInstance::create(JSGlobalObject* globalObject, RefPtr<StringImpl>&& message, ErrorType errorType, LineColumn lineColumn, RefPtr<StringImpl>&& sourceURL, RefPtr<StringImpl>&& stackString, RefPtr<StringImpl>&& cause)
{
    VM& vm = globalObject->vm();
    Structure* structure = globalObject->errorStructure(errorType);
    ErrorInstance* instance = new (NotNull, allocateCell<ErrorInstance>(vm)) ErrorInstance(vm, structure, errorType);
    instance->finishCreation(vm, WTF::move(message), lineColumn, WTF::move(sourceURL), WTF::move(stackString), WTF::move(cause));
    return instance;
}

ErrorInstance* ErrorInstance::create(JSGlobalObject* globalObject, Structure* structure, JSValue message, JSValue options, SourceAppender appender, RuntimeType type, ErrorType errorType, bool useCurrentFrame, JSCell* subclassCaller)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    RefPtr<StringImpl> messageString = message.isUndefined() ? nullptr : message.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    JSValue cause;
    if (options.isObject()) {
        // Since `throw undefined;` is valid, we need to distinguish the case where `cause` is an explicit undefined.
        cause = asObject(options)->getIfPropertyExists(globalObject, Identifiers::causeAtom());
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    return create(vm, structure, messageString, cause, appender, type, errorType, useCurrentFrame, subclassCaller);
}

RefPtr<StringImpl> appendSourceToErrorMessage(CodeBlock* codeBlock, BytecodeIndex bytecodeIndex, StringImpl* message, RuntimeType type, ErrorInstance::SourceAppender appender)
{
    if (!codeBlock->hasExpressionInfo() || !message)
        return message;

#if USE(BUN_JSC_ADDITIONS)
    // A private builtin (one of JSC's own, whose source has no URL) has expression info only when assertions are on
    // (BytecodeGenerator::emitExpressionInfo), for the positions. Its source text stays out of the message in every
    // build, so that a message does not depend on the build and does not name the builtin's internals.
    if (auto* executable = dynamicDowncast<FunctionExecutable>(codeBlock->ownerExecutable()); executable && executable->isPrivateBuiltinFunction())
        return message;
#endif

    auto info = codeBlock->expressionInfoForBytecodeIndex(bytecodeIndex);
    int expressionStart = info.divot - info.startOffset;
    int expressionStop = info.divot + info.endOffset;

    StringView sourceString = codeBlock->source().provider()->source();
    if (!expressionStop || expressionStart > static_cast<int>(sourceString.length()))
        return message;

    if (expressionStart < expressionStop)
        return appender(message, codeBlock->source().provider()->getRange(expressionStart, expressionStop), type, ErrorInstance::SourceTextWhereErrorOccurred::FoundExactSource);

    // No range information, so give a few characters of context.
    int dataLength = sourceString.length();
    int start = expressionStart;
    int stop = expressionStart;
    // Get up to 20 characters of context to the left and right of the divot, clamping to the line.
    // Then strip whitespace.
    while (start > 0 && (expressionStart - start < 20) && sourceString[start - 1] != '\n')
        start--;
    while (start < (expressionStart - 1) && isStrWhiteSpace(sourceString[start]))
        start++;
    while (stop < dataLength && (stop - expressionStart < 20) && sourceString[stop] != '\n')
        stop++;
    while (stop > expressionStart && isStrWhiteSpace(sourceString[stop - 1]))
        stop--;
    return appender(message, codeBlock->source().provider()->getRange(start, stop), type, ErrorInstance::SourceTextWhereErrorOccurred::FoundApproximateSource);
}

void ErrorInstance::setStackFrames(VM& vm, WTF::Vector<StackFrame>&& stackFrames)
{
    std::unique_ptr<Vector<StackFrame>> stackTrace = makeUnique<Vector<StackFrame>>(WTF::move(stackFrames));

    Locker locker { cellLock() };
    m_stackTrace = WTF::move(stackTrace);
    m_returnAddresses = nullptr;
    // A collection may already have formatted the frames these replace.
    if (m_rareData)
        m_rareData->stackString = nullptr;
    m_hasErrorInfo = false;
#if USE(BUN_JSC_ADDITIONS)
    m_stackStringIsFramesOnly = false;
#endif
    vm.writeBarrier(this);
    locker.unlockEarly();
    reportStackTraceMemory(vm);
}

#if USE(BUN_JSC_ADDITIONS)
bool ErrorInstance::tryReplaceStackTraceByFramesBelow(VM& vm, JSCell* caller, unsigned limit)
{
    ASSERT(!m_errorInfoMaterialized);
#if ENABLE(AOT)
    if (!vm.hasCompiledCode())
        return false;
    auto* returnAddresses = AOT::tryCaptureStackTraceBelow(vm, this, limit, caller);
    if (!returnAddresses)
        return false;
    {
        Locker locker { cellLock() };
        m_stackTrace = nullptr;
        m_returnAddresses = returnAddresses;
        if (m_rareData)
            m_rareData->stackString = nullptr;
        m_hasErrorInfo = false;
        m_stackStringIsFramesOnly = false;
    }
    vm.writeBarrier(this);
    return true;
#else
    UNUSED_PARAM(vm);
    UNUSED_PARAM(caller);
    UNUSED_PARAM(limit);
    return false;
#endif
}
#endif

size_t ErrorInstance::stackTraceMemorySize() const
{
    size_t size = 0;
    if (m_stackTrace)
        size += m_stackTrace->sizeInBytes();
    if (!m_rareData)
        return size;
    if (m_rareData->capturedStackTrace)
        size += m_rareData->capturedStackTrace->sizeInBytes();
    if (auto* string = m_rareData->stackString.get())
        size += string->sizeInBytes();
    return size;
}

// For where the frames go away, or become a string at the end of a collection.
void ErrorInstance::updateReportedStackTraceMemory()
{
    size_t sizeInKB = stackTraceMemorySize() / KB;
    m_reportedStackTraceMemoryInKB.store(static_cast<uint16_t>(std::min<size_t>(sizeInKB, UINT16_MAX)), std::memory_order_relaxed);
}

// Can collect.
NEVER_INLINE void ErrorInstance::reportStackTraceMemory(VM& vm)
{
    uint16_t before = m_reportedStackTraceMemoryInKB.load(std::memory_order_relaxed);
    updateReportedStackTraceMemory();
    uint16_t after = m_reportedStackTraceMemoryInKB.load(std::memory_order_relaxed);
    if (after > before)
        vm.heap.reportExtraMemoryAllocated(this, (after - before) * KB);
}

// The frames of an error with the default Error.stackTraceLimit take less than a KB, which is not reported.
static ALWAYS_INLINE bool isLongStackTrace(const std::unique_ptr<Vector<StackFrame>>& stackTrace)
{
    return stackTrace && stackTrace->size() >= KB / sizeof(StackFrame);
}

template<typename Visitor>
void ErrorInstance::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    ErrorInstance* thisObject = uncheckedDowncast<ErrorInstance>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    typename Visitor::DefaultMarkingViolationAssertionScope assertionScope(visitor);
    JSCell::visitChildren(thisObject, visitor);
    if (Structure* structure = thisObject->visitButterfly(visitor)) {
        if (unsigned storageSize = structure->inlineSize())
            visitor.appendValuesHidden(thisObject->inlineStorage(), storageSize);
    }
    if (size_t reportedInKB = thisObject->m_reportedStackTraceMemoryInKB.load(std::memory_order_relaxed)) [[unlikely]]
        visitor.reportExtraMemoryVisited(reportedInKB * KB);
    if (!thisObject->m_returnAddresses)
        return;
    Locker locker { thisObject->cellLock() };
    if (auto* returnAddresses = thisObject->m_returnAddresses)
        visitor.markAuxiliary(returnAddresses);
}

DEFINE_VISIT_CHILDREN(ErrorInstance);

size_t ErrorInstance::estimatedSize(JSCell* cell, VM& vm)
{
    size_t size = sizeof(ErrorInstance);
    ErrorInstance* errorInstance = uncheckedDowncast<ErrorInstance>(cell);

    // No cell lock: the mutator is the caller or waits for it, and a heap analyzer calls this under locks that come after cell locks.
    if (errorInstance->m_stackTrace)
        size += errorInstance->m_stackTrace->sizeInBytes();
#if ENABLE(AOT)
    if (errorInstance->m_returnAddresses)
        size += errorInstance->m_returnAddresses->sizeInBytes();
#endif
    if (errorInstance->m_rareData && !isEmpty(errorInstance->m_rareData->stackString))
        size += errorInstance->m_rareData->stackString->costDuringGC();

    return Base::estimatedSize(cell, vm) + size;
}

void ErrorInstance::materializeStackTrace()
{
#if ENABLE(AOT)
    auto stackTrace = makeUnique<Vector<StackFrame>>();
    unsigned onTop = m_returnAddresses->numberOfFramesOnTop;
    if (onTop)
        stackTrace->append(m_stackTrace->span().first(onTop));
    StackFrame::appendCompiledFrames(*m_returnAddresses, *stackTrace);
    if (m_stackTrace)
        stackTrace->append(m_stackTrace->span().subspan(onTop));
    Locker locker { cellLock() };
    m_stackTrace = WTF::move(stackTrace);
    m_returnAddresses = nullptr;
#endif
}

#if ENABLE(AOT)
NEVER_INLINE bool ErrorInstance::tryRetainReturnAddresses(VM& vm, bool useCurrentFrame, JSCell* subclassCaller, std::unique_ptr<Vector<StackFrame>>& otherFrames)
{
    std::optional<unsigned> stackTraceLimit = realm()->stackTraceLimit();
    if (!stackTraceLimit)
        return false;
    if (!*stackTraceLimit) {
        otherFrames = makeUnique<Vector<StackFrame>>();
        return true;
    }
    auto* returnAddresses = AOT::tryCaptureStackTrace(vm, this, *stackTraceLimit, otherFrames, subclassCaller, useCurrentFrame ? AOT::TopFramePolicy::Include : AOT::TopFramePolicy::Skip);
    if (!returnAddresses)
        return false;
    Locker locker { cellLock() };
    m_returnAddresses = returnAddresses;
    return true;
}
#endif

void ErrorInstance::captureStackTrace(VM& vm, JSGlobalObject* globalObject, size_t framesToSkip, bool append)
{
    size_t limit = globalObject->stackTraceLimit().value_or(0); // Can collect.

    if (m_returnAddresses) [[unlikely]] {
        if (append)
            materializeStackTrace();
        else {
            Locker locker { cellLock() };
            m_returnAddresses = nullptr;
        }
    }
    {
        Locker locker { cellLock() };

        std::unique_ptr<Vector<StackFrame>> stackTrace = makeUnique<Vector<StackFrame>>();
        vm.interpreter.getStackTrace(this, *stackTrace, framesToSkip, limit);

        if (m_stackTrace && append) {
            size_t remaining = limit - std::min(stackTrace->size(), limit);
            remaining = std::min(remaining, m_stackTrace->size());
            if (remaining > 0) {
                ASSERT(m_stackTrace->size() >= remaining);
                stackTrace->append(m_stackTrace->span().first(remaining));
            }
        }

        m_stackTrace = WTF::move(stackTrace);
    }
    vm.writeBarrier(this);
    reportStackTraceMemory(vm);
}

void ErrorInstance::finishCreation(VM& vm, StringImpl* message, JSValue cause, SourceAppender appender, RuntimeType type, bool useCurrentFrame, JSCell* subclassCaller)
{
    Base::Base::finishCreation(vm);
    ASSERT(inherits(info()));

    m_sourceAppender = appender;
    m_runtimeTypeForCause = type;

    std::unique_ptr<Vector<StackFrame>> stackTrace;
#if ENABLE(AOT)
    if (!vm.hasCompiledCode() || !tryRetainReturnAddresses(vm, useCurrentFrame, subclassCaller, stackTrace)) [[likely]]
#endif
        stackTrace = getStackTrace(vm, this, useCurrentFrame, nullptr, nullptr, subclassCaller);
    {
        Locker locker { cellLock() };
        m_stackTrace = WTF::move(stackTrace);
    }
    vm.writeBarrier(this);

    RefPtr<StringImpl> messageWithSource = message;

    if (((m_stackTrace && !m_stackTrace->isEmpty()) || m_returnAddresses) && hasSourceAppender()) {
        auto [codeBlock, bytecodeIndex] = getBytecodeIndex(vm, vm.topCallFrame);
        if (codeBlock) {
            ErrorInstance::SourceAppender appender = sourceAppender();
            clearSourceAppender();
            RuntimeType type = runtimeTypeForCause();
            clearRuntimeTypeForCause();
            messageWithSource = appendSourceToErrorMessage(codeBlock, bytecodeIndex, message, type, appender);
        }
#if ENABLE(AOT)
        else if (String quoted = AOT::failedExpressionSource(vm); !quoted.isNull() && message) {
            ErrorInstance::SourceAppender appender = sourceAppender();
            clearSourceAppender();
            RuntimeType type = runtimeTypeForCause();
            clearRuntimeTypeForCause();
            messageWithSource = appender(message, quoted, type, SourceTextWhereErrorOccurred::FoundExactSource);
        }
#endif
    }

    if (messageWithSource)
        putDirect(vm, Identifiers::messageAtom(), jsString(vm, WTF::move(messageWithSource)), static_cast<unsigned>(PropertyAttribute::DontEnum));

    if (!cause.isEmpty())
        putDirect(vm, Identifiers::causeAtom(), cause, static_cast<unsigned>(PropertyAttribute::DontEnum));

    if (isLongStackTrace(m_stackTrace)) [[unlikely]]
        reportStackTraceMemory(vm);
}

void ErrorInstance::finishCreation(VM& vm, StringImpl* message, JSValue cause, JSCell* owner, CallLinkInfo* callLinkInfo)
{
    Base::Base::finishCreation(vm);
    ASSERT(inherits(info()));

    std::unique_ptr<Vector<StackFrame>> stackTrace = getStackTrace(vm, this, /* useCurrentFrame */ true, owner, callLinkInfo);
    {
        Locker locker { cellLock() };
        m_stackTrace = WTF::move(stackTrace);
    }
    vm.writeBarrier(this);
    if (message)
        putDirect(vm, Identifiers::messageAtom(), jsString(vm, message), static_cast<unsigned>(PropertyAttribute::DontEnum));

    if (!cause.isEmpty())
        putDirect(vm, Identifiers::causeAtom(), cause, static_cast<unsigned>(PropertyAttribute::DontEnum));

    if (isLongStackTrace(m_stackTrace)) [[unlikely]]
        reportStackTraceMemory(vm);
}

void ErrorInstance::finishCreation(VM& vm, RefPtr<StringImpl>&& message, LineColumn lineColumn, RefPtr<StringImpl>&& sourceURL, RefPtr<StringImpl>&& stackString, RefPtr<StringImpl>&& cause)
{
    Base::Base::finishCreation(vm);
    ASSERT(inherits(info()));

    RareData& rareData = ensureRareData();
    rareData.lineColumn = lineColumn;
    rareData.sourceURL = WTF::move(sourceURL);

    {
        Locker locker { cellLock() };
        rareData.stackString = WTF::move(stackString);
    }
    m_hasErrorInfo = !!rareData.stackString;

    if (message)
        putDirect(vm, Identifiers::messageAtom(), jsString(vm, WTF::move(message)), static_cast<unsigned>(PropertyAttribute::DontEnum));
    if (cause)
        putDirect(vm, Identifiers::causeAtom(), jsString(vm, WTF::move(cause)), static_cast<unsigned>(PropertyAttribute::DontEnum));

    reportStackTraceMemory(vm);
}

void ErrorInstance::finishCreationForEmbedderError(VM& vm)
{
    Base::Base::finishCreation(vm);
    ASSERT(inherits(info()));

    std::unique_ptr<Vector<StackFrame>> stackTrace = getStackTrace(vm, this, /* useCurrentFrame */ true);
    {
        Locker locker { cellLock() };
        m_stackTrace = WTF::move(stackTrace);
    }
    vm.writeBarrier(this);

    // Deliberately add no own "message" / "cause" properties; the embedder exposes those itself.

    if (isLongStackTrace(m_stackTrace)) [[unlikely]]
        reportStackTraceMemory(vm);
}

void ErrorInstance::setErrorInfoForEmbedderError(LineColumn lineColumn, RefPtr<StringImpl>&& sourceURL, RefPtr<StringImpl>&& stackString)
{
    VM& vm = this->vm();
    ASSERT(!m_errorInfoMaterialized);
    ASSERT(!m_rareData || !m_rareData->capturedStackTrace);

    {
        Locker locker { cellLock() };
        m_stackTrace = nullptr;
        m_returnAddresses = nullptr;
    }
    RareData& rareData = ensureRareData();
    rareData.lineColumn = lineColumn;
    rareData.sourceURL = WTF::move(sourceURL);
    rareData.stackString = WTF::move(stackString);
    m_hasErrorInfo = !!rareData.stackString;
#if USE(BUN_JSC_ADDITIONS)
    m_stackStringIsFramesOnly = false;
#endif
    reportStackTraceMemory(vm);
}

// Based on ErrorPrototype's errorProtoFuncToString(), but is modified to
// have no observable side effects to the user (i.e. does not call proxies,
// and getters).
RefPtr<StringImpl> ErrorInstance::sanitizedMessageString(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Integrity::auditStructureID(structureID());

    JSValue messageValue;
    auto messagePropertName = Identifiers::messageAtom();
    if (structure()->hasAnyKindOfGetterSetterProperties()) [[unlikely]] {
        // A custom value is a message that the engine makes when it is first read. An inquiry may not make it.
        PropertySlot deferredSlot(this, PropertySlot::InternalMethodType::GetOwnProperty);
        if (JSObject::getOwnPropertySlot(this, globalObject, messagePropertName, deferredSlot) && deferredSlot.isCustom())
            deferredSlot.getValue(globalObject, messagePropertName);
        RETURN_IF_EXCEPTION(scope, {});
    }
    PropertySlot messageSlot(this, PropertySlot::InternalMethodType::VMInquiry, &vm);
    if (JSObject::getOwnPropertySlot(this, globalObject, messagePropertName, messageSlot) && messageSlot.isValue())
        messageValue = messageSlot.getValue(globalObject, messagePropertName);
    RETURN_IF_EXCEPTION(scope, {});

    if (!messageValue || !messageValue.isPrimitive())
        return {};

    RELEASE_AND_RETURN(scope, messageValue.toWTFString(globalObject));
}

RefPtr<StringImpl> ErrorInstance::sanitizedNameString(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Integrity::auditStructureID(structureID());

    JSValue nameValue;
    auto namePropertName = Identifiers::nameAtom();

    JSValue currentObj = this;
    unsigned prototypeDepth = 0;

    // We only check the current object and its prototype (2 levels) because normal
    // Error objects may have a name property, and if not, its prototype should have
    // a name property for the type of error e.g. "SyntaxError".
    while (currentObj.isCell() && prototypeDepth++ < 2) {
        JSObject* obj = uncheckedDowncast<JSObject>(currentObj);
        PropertySlot nameSlot(this, PropertySlot::InternalMethodType::VMInquiry, &vm);
        bool isFound = obj == this ? JSObject::getOwnPropertySlot(obj, globalObject, namePropertName, nameSlot) : obj->ordinaryGetOwnPropertySlot(globalObject, namePropertName, nameSlot);
        if (isFound && nameSlot.isValue()) {
            nameValue = nameSlot.getValue(globalObject, namePropertName);
            break;
        }
        currentObj = obj->getPrototypeDirect();
    }
    RETURN_IF_EXCEPTION(scope, {});

    if (!nameValue || !nameValue.isPrimitive() || nameValue.isUndefined())
        return "Error"_s;
    RELEASE_AND_RETURN(scope, nameValue.toWTFString(globalObject));
}

RefPtr<StringImpl> ErrorInstance::sanitizedToString(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Integrity::auditStructureID(structureID());

    RefPtr<StringImpl> nameString = sanitizedNameString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    RefPtr<StringImpl> messageString = sanitizedMessageString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    return makeString(nameString, isEmpty(nameString) || isEmpty(messageString) ? ""_s : ": "_s, messageString).releaseImpl();
}

RefPtr<StringImpl> ErrorInstance::tryGetMessageForDebugging()
{
    VM& vm = this->vm();

    JSValue messageValue;
    auto messagePropertName = Identifiers::messageAtom();
    PropertySlot messageSlot(this, PropertySlot::InternalMethodType::VMInquiry, &vm);
    if (JSObject::getOwnNonIndexPropertySlot(vm, structure(), messagePropertName, messageSlot))
        messageValue = messageSlot.getPureResult();

    if (JSString* string = dynamicDowncast<JSString>(messageValue))
        return RefPtr<StringImpl> { string->tryGetValue() };
    return StringImpl::empty();
}

static bool hasUnmarkedFrame(VM& vm, const Vector<StackFrame>& frames)
{
    return std::ranges::any_of(frames, [&](const StackFrame& frame) {
        return !frame.isMarked(vm);
    });
}

void ErrorInstance::reconcileWeakReferencesAtGCEnd(VM& vm, CollectionScope)
{
    // We don't want to keep our stack traces alive forever if the user doesn't access the stack trace.
    // If we did, we might end up keeping functions (and their global objects) alive that happened to
    // get caught in a trace.
    // Since the frames are weak, a dead one means the trace can no longer be reconstructed, so
    // materialize it into strings while it is still readable.
    if (m_rareData && m_rareData->capturedStackTrace && hasUnmarkedFrame(vm, *m_rareData->capturedStackTrace)) {
        DeferGCForAWhile deferGC(vm);
        RefPtr<StringImpl> stackString = Interpreter::stackTraceAsString(vm, *m_rareData->capturedStackTrace).releaseImpl();
        Locker locker { cellLock() };
        m_rareData->stackString = WTF::move(stackString);
        m_rareData->capturedStackTrace->clear();
        updateReportedStackTraceMemory();
    }

#if ENABLE(AOT)
    if (m_returnAddresses && !vm.heap.isMarked(AOT::livenessToken(m_returnAddresses->instance))) [[unlikely]] {
        computeErrorInfo(vm, false);
        return;
    }
#endif
    if (m_stackTrace && hasUnmarkedFrame(vm, *m_stackTrace))
        computeErrorInfo(vm, false);
}

void ErrorInstance::computeErrorInfo(VM& vm, bool allocationAllowed)
{
    ASSERT(!m_errorInfoMaterialized);
    // Here we use DeferGCForAWhile instead of DeferGC since GC's Heap::runEndPhase can trigger this function. In
    // that case, DeferGC's destructor might trigger another GC cycle which is unexpected.
    DeferGCForAWhile deferGC(vm);
    UNUSED_PARAM(allocationAllowed);
    if (m_returnAddresses) [[unlikely]]
        materializeStackTrace();

    if (m_stackTrace && !m_stackTrace->isEmpty()) {
        auto& fn = vm.onComputeErrorInfo();
        RareData& rareData = ensureRareData();
        RefPtr<StringImpl> stackString;
        if (fn) {
            if (!m_stackPropertyProvidedByCapturedStackTrace) {
                // Possibly the end of a collection: the hook formats the frames, and stackWithHeader() prepends the header.
                String sourceURL { rareData.sourceURL.get() };
                stackString = fn(vm, *m_stackTrace.get(), rareData.lineColumn.line, rareData.lineColumn.column, sourceURL).releaseImpl();
                rareData.sourceURL = sourceURL.releaseImpl();
                m_stackStringIsFramesOnly = true;
            }
        } else {
            getLineColumnAndSource(vm, m_stackTrace.get(), rareData.lineColumn, rareData.sourceURL);
            if (!m_stackPropertyProvidedByCapturedStackTrace)
                stackString = Interpreter::stackTraceAsString(vm, *m_stackTrace.get()).releaseImpl();
        }
        m_hasErrorInfo = true;

        {
            Locker locker { cellLock() };
            m_stackTrace = nullptr;
            // Otherwise the string is the captured stack trace's, if a collection had to format it.
            if (!m_stackPropertyProvidedByCapturedStackTrace)
                rareData.stackString = WTF::move(stackString);
            updateReportedStackTraceMemory();
        }

    }
}

#if USE(BUN_JSC_ADDITIONS)
// "name: message" in front of the frames a collection formatted, as a stack materialized on access
// begins. undefined if reading the name or the message throws, which is what the hook that
// materializes a stack on access leaves.
JSValue ErrorInstance::stackWithHeader(VM& vm, RefPtr<StringImpl>&& frames)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSGlobalObject* globalObject = this->globalObject();
    RefPtr<StringImpl> name = sanitizedNameString(globalObject);
    RETURN_IF_EXCEPTION(scope, jsUndefined());
    RefPtr<StringImpl> message = sanitizedMessageString(globalObject);
    RETURN_IF_EXCEPTION(scope, jsUndefined());
    // The name and the message come from JS: past String::MaxLength makeString() calls CRASH().
    ASCIILiteral separator = isEmpty(name) || isEmpty(message) ? ""_s : ": "_s;
    RefPtr<StringImpl> stack = tryMakeString(name, separator, message, frames).releaseImpl();
    if (!stack)
        stack = tryMakeString(name, separator, message).releaseImpl();
    if (!stack)
        stack = WTF::move(message);
    return jsString(vm, WTF::move(stack));
}
#endif

bool ErrorInstance::materializeErrorInfoIfNeeded(VM& vm)
{
    bool materializedCapturedStackProperty = materializeCapturedStackPropertyIfSaved(vm);
    if (m_errorInfoMaterialized)
        return materializedCapturedStackProperty;
    if (m_returnAddresses) [[unlikely]]
        materializeStackTrace();

#if USE(BUN_JSC_ADDITIONS)

    auto& fn = vm.onComputeErrorInfoJSValue();
    if (fn && m_stackTrace && !m_stackTrace->isEmpty()) {
        m_errorInfoMaterialized = true;
        DeferGCForAWhile deferGC(vm);

        RareData temporaryData;
        RareData& rareData = m_rareData || m_errorType == ErrorType::SyntaxError ? ensureRareData() : temporaryData;

        JSValue stack;
        if (!m_stackPropertyProvidedByCapturedStackTrace) {
            String sourceURL { rareData.sourceURL.get() };
            stack = fn(vm, *m_stackTrace.get(), rareData.lineColumn.line, rareData.lineColumn.column, sourceURL, this);
            rareData.sourceURL = sourceURL.releaseImpl();
        }

        {
            Locker locker { cellLock() };
            m_stackTrace->clear();
            m_stackTrace = nullptr;
            rareData.stackString = nullptr;
            updateReportedStackTraceMemory();
        }

        auto attributes = static_cast<unsigned>(PropertyAttribute::DontEnum);

        // An error has these from the start, so one with immutable properties still gets them. No JavaScript runs from here on.
        AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
        putDirect(vm, Identifiers::lineAtom(), jsNumber(rareData.lineColumn.line), attributes);
        putDirect(vm, Identifiers::columnAtom(), jsNumber(rareData.lineColumn.column), attributes);
        if (!isEmpty(rareData.sourceURL))
            putDirect(vm, Identifiers::sourceURLAtom(), jsString(vm, WTF::move(rareData.sourceURL)), attributes);

        if (!m_stackPropertyProvidedByCapturedStackTrace)
            putDirect(vm, Identifiers::stackAtom(), stack, attributes);
        return true;
    }

#endif

    computeErrorInfo(vm, true);

    if (m_hasErrorInfo) {
        RareData& rareData = ensureRareData();
        auto attributes = static_cast<unsigned>(PropertyAttribute::DontEnum);

        {
            // An error has these from the start, so one with immutable properties still gets them. No JavaScript runs inside.
            AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
            putDirect(vm, Identifiers::lineAtom(), jsNumber(rareData.lineColumn.line), attributes);
            putDirect(vm, Identifiers::columnAtom(), jsNumber(rareData.lineColumn.column), attributes);
            if (!isEmpty(rareData.sourceURL))
                putDirect(vm, Identifiers::sourceURLAtom(), jsString(vm, WTF::move(rareData.sourceURL)), attributes);
        }

        if (!m_stackPropertyProvidedByCapturedStackTrace) {
            RefPtr<StringImpl> stackString;
            {
                Locker locker { cellLock() };
                stackString = WTF::move(rareData.stackString);
                updateReportedStackTraceMemory();
            }
            // The value is made before the scope opens: stackWithHeader() reads this error's name and message.
            JSValue stackValue;
#if USE(BUN_JSC_ADDITIONS)
            if (m_stackStringIsFramesOnly)
                stackValue = stackWithHeader(vm, WTF::move(stackString));
            else
#endif
                stackValue = jsString(vm, WTF::move(stackString));
            AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
            putDirect(vm, Identifiers::stackAtom(), stackValue, attributes);
        }
        m_errorInfoMaterialized = true;
    }

    return true;
}

static bool isErrorInfoProperty(VM&, PropertyName propertyName)
{
    return propertyName == Identifiers::lineAtom()
        || propertyName == Identifiers::columnAtom()
        || propertyName == Identifiers::sourceURLAtom()
        || propertyName == Identifiers::stackAtom();
}

bool ErrorInstance::isLazilyMaterialized(VM& vm, PropertyName propertyName)
{
    return isErrorInfoProperty(vm, propertyName);
}

bool ErrorInstance::materializeErrorInfoIfNeeded(VM& vm, PropertyName propertyName)
{
    if (isErrorInfoProperty(vm, propertyName))
        return materializeErrorInfoIfNeeded(vm);
    return false;
}

bool ErrorInstance::trySaveCapturedStackTraceForLazyMaterialization(VM& vm, Vector<StackFrame>& stackTrace)
{
    bool needsPlaceholder = !m_rareData || !m_rareData->capturedStackTrace;
    if (needsPlaceholder && (isValidOffset(getDirectOffset(vm, Identifiers::stackAtom())) || !isStructureExtensible()))
        return false;
    auto capturedStackTrace = makeUnique<Vector<StackFrame>>(WTF::move(stackTrace));
    {
        Locker locker { cellLock() };
        RareData& rareData = ensureRareData();
        rareData.capturedStackTrace = WTF::move(capturedStackTrace);
        rareData.stackString = nullptr;
    }
    if (needsPlaceholder)
        putDirectCustomAccessor(vm, Identifiers::stackAtom(), CustomGetterSetter::create(vm, errorInstanceMaterializingStackGetter, nullptr), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
    vm.writeBarrier(this);
    reportStackTraceMemory(vm);
    return true;
}

bool ErrorInstance::materializeCapturedStackPropertyIfSaved(VM& vm)
{
    if (!m_rareData || !m_rareData->capturedStackTrace)
        return false;

    std::unique_ptr<Vector<StackFrame>> capturedStackTrace;
    RefPtr<StringImpl> stackString;
    {
        Locker locker { cellLock() };
        capturedStackTrace = WTF::move(m_rareData->capturedStackTrace);
        stackString = WTF::move(m_rareData->stackString);
        updateReportedStackTraceMemory();
    }
    if (!stackString) {
        // The frames are weak, so a collection while formatting could free what they point to.
        DeferGCForAWhile deferGC(vm);
        stackString = Interpreter::stackTraceAsString(vm, *capturedStackTrace).releaseImpl();
    }
    putDirect(vm, Identifiers::stackAtom(), jsString(vm, WTF::move(stackString)), static_cast<unsigned>(PropertyAttribute::DontEnum));
    return true;
}

bool ErrorInstance::getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    VM& vm = globalObject->vm();
    ErrorInstance* thisObject = uncheckedDowncast<ErrorInstance>(object);
    // Only materializing can throw; a ThrowScope on the common path would oblige every caller to check.
    if (isErrorInfoProperty(vm, propertyName)) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        thisObject->materializeErrorInfoIfNeeded(vm);
        RETURN_IF_EXCEPTION(scope, false);
    }
    return Base::getOwnPropertySlot(thisObject, globalObject, propertyName, slot);
}

void ErrorInstance::getOwnSpecialPropertyNames(JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder&, DontEnumPropertiesMode mode)
{
    VM& vm = globalObject->vm();
    ErrorInstance* thisObject = uncheckedDowncast<ErrorInstance>(object);
    if (mode == DontEnumPropertiesMode::Include)
        thisObject->materializeErrorInfoIfNeeded(vm);
}

bool ErrorInstance::defineOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, const PropertyDescriptor& descriptor, bool shouldThrow)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ErrorInstance* thisObject = uncheckedDowncast<ErrorInstance>(object);
    thisObject->materializeErrorInfoIfNeeded(vm, propertyName);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, Base::defineOwnProperty(thisObject, globalObject, propertyName, descriptor, shouldThrow));
}

bool ErrorInstance::put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ErrorInstance* thisObject = uncheckedDowncast<ErrorInstance>(cell);
    bool materializedProperties = thisObject->materializeErrorInfoIfNeeded(vm, propertyName);
    RETURN_IF_EXCEPTION(scope, {});
    if (materializedProperties)
        slot.disableCaching();
    RELEASE_AND_RETURN(scope, Base::put(thisObject, globalObject, propertyName, value, slot));
}

bool ErrorInstance::deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot& slot)
{
    VM& vm = globalObject->vm();
    ErrorInstance* thisObject = uncheckedDowncast<ErrorInstance>(cell);
    bool materializedProperties = thisObject->materializeErrorInfoIfNeeded(vm, propertyName);
    if (materializedProperties)
        slot.disableCaching();
    return Base::deleteProperty(thisObject, globalObject, propertyName, slot);
}

} // namespace JSC
