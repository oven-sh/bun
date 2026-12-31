/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTCoroutineTable.h"

#if ENABLE(AOT)

#include "AOTAsyncResumption.h"
#include "AOTClosure.h"
#include "AOTGenerator.h"
#include "AOTHeapCacheRegistry.h"
#include "AOTImage.h"
#include "AOTInstance.h"
#include "AOTObjectWords.h"
#include "AOTReactionChain.h"
#include "AOTRuntimeCheckFailure.h"
#include "AOTSavedFrame.h"
#include "AOTState.h"
#include "AOTStubFrames.h"
#include "AOTStubsCoroutines.h"
#include "AbstractSlotVisitorInlines.h"
#include "AsyncGeneratorFunctionPrototype.h"
#include "AsyncGeneratorPrototype.h"
#include "GeneratorFunctionPrototype.h"
#include "GeneratorPrototype.h"
#include "InternalFunction.h"
#include "IteratorOperations.h"
#include "JSAsyncGenerator.h"
#include "JSCInlines.h"
#include "JSCPtrTag.h"
#include "JSPromise.h"
#include "JSPromiseCombinatorsGlobalContext.h"
#include "JSSentinel.h"
#include "Microtask.h"
#include "MicrotaskQueueInlines.h"
#include "ObjectConstructor.h"
#include "SlotVisitorInlines.h"
#include "VMInlines.h"
#include <wtf/CompactPointerTuple.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

CoroutineTable::CoroutineTable(State& state)
    : m_state(state)
    , m_instance(state.instance)
    , m_savedFrameEntrypoint(AOT::savedFrameEntrypoint().taggedPtr())
    , m_handlerOfJobEntrypoint(AOT::handlerOfJobEntrypoint().taggedPtr())
{
    VM& vm = *m_instance.vm;
    JSGlobalObject* globalObject = m_instance.globalObject;
    m_generatorStructure = Generator::createStructure(vm, globalObject, globalObject->generatorPrototype());
    m_state.immortalCells->add(m_generatorStructure);
    m_savedFrameStructure = SavedFrame::createStructure(vm, globalObject);
    m_state.immortalCells->add(m_savedFrameStructure);
    m_instance.coroutines.savedFrameHeader = cellHeaderFor(m_savedFrameStructure);
    m_instance.coroutines.plainGeneratorHeader = cellHeaderFor(m_generatorStructure);
    m_instance.coroutines.emptyGeneratorPrototypeStructureID = createEmptyPrototypeStructure(vm, globalObject->generatorPrototype());
    m_instance.coroutines.emptyAsyncGeneratorPrototypeStructureID = createEmptyPrototypeStructure(vm, globalObject->asyncGeneratorPrototype());
    initializeCoroutineWords(vm);
    state.caches->add(CacheKind::StrongRoots, "coroutine resume state"_s, *this, RootVolatility::GreyedByExecution);
}

Structure* CoroutineTable::reactionChainStructure(VM& vm)
{
    if (!m_reactionChainStructure) {
        m_reactionChainStructure = ReactionChain::createStructure(vm, m_instance.globalObject);
        m_state.immortalCells->add(m_reactionChainStructure);
        m_instance.coroutines.reactionChainHeader = cellHeaderFor(m_reactionChainStructure);
    }
    return m_reactionChainStructure;
}

uint32_t CoroutineTable::createEmptyPrototypeStructure(VM& vm, JSObject* parent)
{
    JSObject* probe = constructEmptyObject(m_instance.globalObject, parent);
    probe->didBecomePrototype(vm);
    Structure* empty = probe->structure();
    m_state.immortalCells->add(empty);
    return empty->id().bits();
}

static uint64_t jobWord(JSGlobalObject* globalObject, InternalMicrotask task, JSPromise::Status status, uint8_t flags = 0)
{
    uint16_t taskAndStatus = static_cast<uint16_t>(task) | static_cast<uint16_t>(static_cast<uint8_t>(status) | flags) << 8;
    return CompactPointerTuple<JSCell*, uint16_t>(globalObject, taskAndStatus).data();
}

void CoroutineTable::initializeCoroutineWords(VM& vm)
{
    CoroutineWords& words = m_instance.coroutines;
    words.resumeJobWords[0] = jobWord(m_instance.globalObject, InternalMicrotask::CompiledAsyncFunctionResume, JSPromise::Status::Fulfilled);
    words.resumeJobWords[1] = jobWord(m_instance.globalObject, InternalMicrotask::CompiledAsyncFunctionResume, JSPromise::Status::Rejected);
    words.bodyCallJobWords[0] = jobWord(m_instance.globalObject, InternalMicrotask::AsyncGeneratorBodyCallNormal, JSPromise::Status::Fulfilled);
    words.bodyCallJobWords[1] = jobWord(m_instance.globalObject, InternalMicrotask::AsyncGeneratorBodyCallNormal, JSPromise::Status::Rejected);
    words.yieldAwaitedJobWord = jobWord(m_instance.globalObject, InternalMicrotask::AsyncGeneratorYieldAwaited, JSPromise::Status::Fulfilled);
    words.driverResumeJobWord = jobWord(m_instance.globalObject, InternalMicrotask::AsyncGeneratorDriverResume, JSPromise::Status::Fulfilled);
    words.reactionJobWords[0] = jobWord(m_instance.globalObject, InternalMicrotask::PromiseReactionJob, JSPromise::Status::Fulfilled);
    words.reactionJobWords[1] = jobWord(m_instance.globalObject, InternalMicrotask::PromiseReactionJob, JSPromise::Status::Rejected);
    words.reactionJobWords[2] = jobWord(m_instance.globalObject, InternalMicrotask::PromiseReactionJob, JSPromise::Status::Fulfilled, promiseReactionJobAsyncContextFlag);
    words.reactionJobWords[3] = jobWord(m_instance.globalObject, InternalMicrotask::PromiseReactionJob, JSPromise::Status::Rejected, promiseReactionJobAsyncContextFlag);
    words.performMicrotaskJobWord = jobWord(m_instance.globalObject, InternalMicrotask::BunPerformMicrotaskJob, JSPromise::Status::Pending);
    words.promiseAllResolveJobWord = jobWord(m_instance.globalObject, InternalMicrotask::PromiseAllResolveJob, JSPromise::Status::Fulfilled);
    words.promiseRaceResolveJobWord = jobWord(m_instance.globalObject, InternalMicrotask::PromiseRaceResolveJob, JSPromise::Status::Fulfilled);
    words.promiseAllSettledResolveJobWords[0] = jobWord(m_instance.globalObject, InternalMicrotask::PromiseAllSettledResolveJob, JSPromise::Status::Fulfilled);
    words.promiseAllSettledResolveJobWords[1] = jobWord(m_instance.globalObject, InternalMicrotask::PromiseAllSettledResolveJob, JSPromise::Status::Rejected);
    words.reactionChainStepJobWord = jobWord(m_instance.globalObject, InternalMicrotask::CompiledReactionChainStep, JSPromise::Status::Fulfilled);
    words.resolveThenableJobWord = jobWord(m_instance.globalObject, InternalMicrotask::PromiseResolveThenableJobFast, JSPromise::Status::Pending);
    words.resolveWithoutHandlerJobWord = jobWord(m_instance.globalObject, InternalMicrotask::PromiseResolveWithoutHandlerJob, JSPromise::Status::Fulfilled);
    words.asyncGeneratorAllocator = subspaceFor<JSAsyncGenerator>(vm)->allocatorFor(sizeof(JSAsyncGenerator), AllocatorForMode::EnsureAllocator).localAllocator();
    words.asyncGeneratorSentinel = vm.fastAsyncGeneratorSentinel();
}

template<typename Visitor>
void CoroutineTable::visitRoots(Visitor& visitor)
{
    CoroutineWords& words = m_instance.coroutines;
    visitor.appendUnbarriered(words.waiterToResume);
    visitor.appendUnbarriered(JSValue::decode(words.waiterResolution));
    visitor.appendUnbarriered(JSValue::decode(words.waiterAsyncContext));
}

template void CoroutineTable::visitRoots(AbstractSlotVisitor&);
template void CoroutineTable::visitRoots(SlotVisitor&);

const ClassInfo SavedFrame::s_info = { "SavedFrame"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(SavedFrame) };

Structure* SavedFrame::createStructure(VM& vm, JSGlobalObject* globalObject)
{
    return Structure::create(vm, globalObject, jsNull(), TypeInfo(ObjectType, StructureFlags), info());
}

CallData SavedFrame::getCallData(JSCell* cell)
{
    JSGlobalObject* realm = uncheckedDowncast<SavedFrame>(cell)->realm();
    return CallData::forCompiledCode(Instance::owning(cell)->state->coroutines->savedFrameEntrypoint(), realm);
}

SavedFrame* SavedFrame::forFrame(const Instance& instance, const uint64_t* frame)
{
    if (!instance.stubs.isReturnAddress(StubFrameKind::SavedFrameAdapter, frame[1]))
        return nullptr;
    return uncheckedDowncast<SavedFrame>(std::bit_cast<CallFrame*>(frame[0])->jsCallee());
}

SavedFrame* SavedFrame::create(VM& vm, Instance& instance, CoroutineKind kind, size_t numberOfWords, uint32_t savedRegistersOrPairs, uint32_t skippedAtBottom)
{
    RELEASE_ASSERT(numberOfWords <= maxNumberOfWords && !(savedRegistersOrPairs >> savedRegisterBits) && skippedAtBottom <= maxNumberOfWords);
    CoroutineTable& coroutineTable = *instance.state->coroutines;
    SavedFrame* saved = new (NotNull, allocateCell<SavedFrame>(vm, allocationSize(numberOfWords))) SavedFrame(vm, coroutineTable.savedFrameStructure(), kind, static_cast<uint16_t>(numberOfWords), static_cast<uint8_t>(savedRegistersOrPairs), static_cast<uint16_t>(skippedAtBottom));
    saved->finishCreation(vm);
    saved->m_promiseOrWaiter = saved;
    return saved;
}

SavedFrame* SavedFrame::create(VM& vm, Instance& instance, CoroutineKind kind, const SuspendedMachineFrame& machineFrame)
{
    uint64_t siteWord = machineFrame.words->siteWord;
    return create(vm, instance, kind, machineFrame.numberOfWords(), savedRegistersOrPairsOf(siteWord), skippedAtBottomOf(siteWord));
}

SavedFrame* SavedFrame::createHeapFrame(VM& vm, Instance& instance, size_t numberOfWords, void* resumeAddress)
{
    SavedFrame* saved = create(vm, instance, CoroutineKind::Generator, numberOfWords, 0, 0);
    std::ranges::fill(std::span { saved->words(), numberOfWords }, 0);
    saved->m_resumeAddress = resumeAddress;
    saved->m_numberOfSavedRegisterPairs = liesOnHeapBit;
    saved->m_flags = isSuspendedAtYieldFlag;
    saved->m_preservedRegister = numberOfWords;
    vm.mutatorFence();
    return saved;
}

void SavedFrame::suspendAtYield(VM& vm, JSCell* generator, void* resumeAddress)
{
    RELEASE_ASSERT(liesOnHeap() && m_numberOfWords > generatorWord);
    words()[generatorWord] = static_cast<uint64_t>(JSValue::encode(generator));
    m_resumeAddress = resumeAddress;
    vm.writeBarrier(this);
}

SavedFrame* SavedFrame::createForAsyncFunction(VM& vm, Instance& instance, const SuspendedMachineFrame& machineFrame)
{
    SavedFrame* saved = create(vm, instance, CoroutineKind::AsyncFunction, machineFrame);
    uint64_t siteWord = machineFrame.words->siteWord;
    uint32_t promiseLocation = promiseLocationOf(siteWord);
    RELEASE_ASSERT(preservedRegister != InvalidGPRReg || promiseLocation != locationInRegister);
    uint64_t promise = promiseLocation == locationInRegister ? machineFrame.words->preservedRegister : machineFrame.frame[-static_cast<intptr_t>(promiseLocation)];
    if (JSValue::decode(static_cast<EncodedJSValue>(promise)).isCell()) {
        saved->m_promiseOrWaiter = std::bit_cast<JSCell*>(promise);
        saved->m_continuation = Continuation::Promise;
    }
    return saved;
}

SavedFrame* SavedFrame::saveAsyncFunction(VM& vm, Instance& instance, const SuspendedMachineFrame& machineFrame)
{
    SavedFrame* saved = forFrame(instance, machineFrame.frame);
    if (!saved)
        saved = createForAsyncFunction(vm, instance, machineFrame);
    saved->save(vm, machineFrame, SuspensionKind::Await);
    return saved;
}

void SavedFrame::save(VM& vm, const SuspendedMachineFrame& machineFrame, SuspensionKind kind)
{
    size_t numberOfWords = machineFrame.numberOfWords();
    uint64_t siteWord = machineFrame.words->siteWord;
    RELEASE_ASSERT(!liesOnHeap() && m_numberOfWords == numberOfWords && !m_liveSlotMapOffsetPlusOne);
    RELEASE_ASSERT(m_numberOfSavedRegisterPairs == savedRegistersOrPairsOf(siteWord) && m_numberOfWordsSkippedAtBottom == skippedAtBottomOf(siteWord));
    ASSERT(!goesOnInContextOfItsAwait());
    willWrite();
    uint64_t* words = this->words();
    const uint64_t* source = machineFrame.firstSavedWord();
    for (size_t i = 0; i < numberOfWords; ++i)
        words[i] = source[i];
    if constexpr (preservedRegister != InvalidGPRReg)
        m_preservedRegister = machineFrame.words->preservedRegister;
#if ENABLE(RETURN_ADDRESS_SIGNING)
    m_resumeAddress = resignReturnAddress(machineFrame.resumeAddress, machineFrame.bottom, modifierOfResumeAddress());
#else
    m_resumeAddress = machineFrame.resumeAddress;
#endif
    m_flags = kind == SuspensionKind::Yield ? isSuspendedAtYieldFlag : 0;
    m_liveSlotMapOffsetPlusOne = liveSlotMapOffsetOf(siteWord) + 1;
    didWrite();
    vm.writeBarrier(this);
}

std::optional<SavedFrameMap> SavedFrame::liveSlotMap(uint32_t offsetPlusOne) const
{
    return SavedFrameMap::tryCreate(Image::current()->frameMapWordsAt(resumeAddress()), offsetPlusOne - 1);
}

template<typename Visitor>
void SavedFrame::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* saved = uncheckedDowncast<SavedFrame>(cell);
    ASSERT(!saved->butterfly());
    JSCell::visitChildren(saved, visitor);
    visitFields(saved, visitor);
}

DEFINE_VISIT_CHILDREN(SavedFrame);

JSPromise* SavedFrame::promise() const
{
    return m_continuation == Continuation::Promise ? uncheckedDowncast<JSPromise>(m_promiseOrWaiter) : nullptr;
}

SavedFrame* SavedFrame::waiter() const
{
    return m_continuation == Continuation::Waiter ? uncheckedDowncast<SavedFrame>(m_promiseOrWaiter) : nullptr;
}

JSPromise* SavedFrame::promiseOfCombinator() const
{
    if (continuation() != Continuation::CombinatorElement)
        return nullptr;
    return uncheckedDowncast<JSPromise>(uncheckedDowncast<JSPromiseCombinatorsGlobalContext>(m_promiseOrWaiter)->promise());
}

void SavedFrame::setWaiter(VM& vm, SavedFrame* waiter, JSValue asyncContext)
{
    RELEASE_ASSERT(m_continuation == Continuation::None);
    ASSERT(m_promiseOrWaiter == this);
    waiter->m_asyncContext = JSValue::encode(asyncContext ? asyncContext : jsUndefined());
    vm.writeBarrier(waiter);
    m_promiseOrWaiter = waiter;
    m_continuation = Continuation::Waiter;
    vm.writeBarrier(this);
}

void SavedFrame::setCombinatorElement(VM& vm, JSCell* globalContext, uint32_t index)
{
    RELEASE_ASSERT(m_continuation == Continuation::None && index < maxCombinatorElements);
    ASSERT(m_promiseOrWaiter == this && globalContext->inherits<JSPromiseCombinatorsGlobalContext>());
    m_promiseOrWaiter = globalContext;
    m_continuation = static_cast<Continuation>(static_cast<uint32_t>(Continuation::CombinatorElement) + index);
    vm.writeBarrier(this);
}

void SavedFrame::queueResumeJob(JSGlobalObject* globalObject, VM& vm, JSValue resolution, bool isRejected, JSValue asyncContext)
{
    auto status = static_cast<uint8_t>(isRejected ? JSPromise::Status::Rejected : JSPromise::Status::Fulfilled);
    if (auto* queue = vm.synchronousModuleQueue(); queue && isSuspendedModuleBody(vm, this)) [[unlikely]] {
        queue->tasks.append({ InternalMicrotask::CompiledAsyncFunctionResume, status, jsUndefined(), resolution, this, asyncContext });
        return;
    }
    globalObject->queueMicrotask(vm, InternalMicrotask::CompiledAsyncFunctionResume, status, jsUndefined(), resolution, this, asyncContext);
}

void SavedFrame::settle(JSGlobalObject* globalObject, VM& vm, JSValue value, bool isRejected)
{
    auto status = static_cast<uint8_t>(isRejected ? JSPromise::Status::Rejected : JSPromise::Status::Fulfilled);
    switch (continuation()) {
    case Continuation::Waiter: {
        auto* waiter = uncheckedDowncast<SavedFrame>(m_promiseOrWaiter);
        waiter->queueResumeJob(globalObject, vm, value, isRejected, JSValue::decode(waiter->m_asyncContext));
        return;
    }
    case Continuation::CombinatorElement:
        globalObject->queueMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, status, m_promiseOrWaiter, value, jsNumber(combinatorIndex()));
        return;
    case Continuation::None:
    case Continuation::Promise:
        if (isRejected)
            ensurePromise(globalObject, vm)->reject(vm, value);
        else
            ensurePromise(globalObject, vm)->fulfill(vm, value);
        return;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

JSPromise* SavedFrame::ensurePromise(JSGlobalObject* globalObject, VM& vm)
{
    if (JSPromise* promise = this->promise())
        return promise;
    ASSERT(m_continuation != Continuation::None || m_promiseOrWaiter == this);
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    switch (continuation()) {
    case Continuation::None:
        break;
    case Continuation::Waiter: {
        auto* waiter = uncheckedDowncast<SavedFrame>(m_promiseOrWaiter);
        promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::CompiledAsyncFunctionResume, nullptr, waiter, JSValue::decode(waiter->m_asyncContext));
        break;
    }
    case Continuation::CombinatorElement:
        promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, m_promiseOrWaiter, jsNumber(combinatorIndex()));
        break;
    case Continuation::Promise:
        RELEASE_ASSERT_NOT_REACHED();
    }
    m_promiseOrWaiter = promise;
    m_continuation = Continuation::Promise;
    vm.writeBarrier(this);
    return promise;
}

const ClassInfo Generator::s_info = { "Generator"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(Generator) };

Structure* Generator::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

Generator* Generator::create(VM& vm, Structure* structure)
{
    Generator* generator = new (NotNull, allocateCell<Generator>(vm)) Generator(vm, structure);
    generator->finishCreation(vm);
    return generator;
}

bool Generator::setPrototype(JSObject* object, JSGlobalObject* globalObject, JSValue prototype, bool shouldThrowIfCantSet)
{
    auto* generator = uncheckedDowncast<Generator>(object);
    bool isSet = Base::setPrototype(object, globalObject, prototype, shouldThrowIfCantSet);
    generator->m_hasOtherPrototype = !object->structure()->storedPrototype().isObject();
    return isSet;
}

template<typename Visitor>
void Generator::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    Base::visitChildren(cell, visitor);
    auto* generator = uncheckedDowncast<Generator>(cell);
    visitor.appendUnbarriered(generator->m_savedFrame);
}

DEFINE_VISIT_CHILDREN(Generator);

void Generator::setSavedFrame(VM& vm, SavedFrame* saved)
{
    m_savedFrame = saved;
    vm.writeBarrier(this);
}

JSValue Generator::resume(JSGlobalObject* globalObject, ResumeMode mode, JSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    switch (m_state) {
    case State::Running:
        if (!m_savedFrame) [[unlikely]] {
            if (m_leavesAtOnce && mode != ResumeMode::Next) {
                didEnd();
                RELEASE_AND_RETURN(scope, resume(globalObject, mode, value));
            }
            RuntimeCheckFailure failure("generator check failed"_s);
            failure.atTopCall(vm).detail("the generator of a loop is resumed by a return that was defined while the loop ran");
            failure.report();
            failure.crashInHost(globalObject);
            CRASH();
        }
        throwException(globalObject, scope, createGeneratorIsExecutingError(globalObject));
        return { };
    case State::Completed:
        switch (mode) {
        case ResumeMode::Next:
            return createIteratorResultObject(globalObject, jsUndefined(), true);
        case ResumeMode::Throw:
            throwException(globalObject, scope, value);
            return { };
        case ResumeMode::Return:
            return createIteratorResultObject(globalObject, value, true);
        }
        RELEASE_ASSERT_NOT_REACHED();
    case State::SuspendedAtStart:
    case State::SuspendedAtYield:
        break;
    }
    if (!vm.isSafeToRecurseSoft()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return { };
    }
    m_state = State::Running;
    JSValue result = enterSavedFrame(vm, *Instance::owning(m_savedFrame), m_savedFrame, mode, value);
    if (Exception* exception = scope.exception()) [[unlikely]] {
        if (!vm.isTerminationException(exception))
            didEnd();
        return { };
    }
    bool isDone = m_state == State::Running;
    if (isDone)
        didEnd();
    return createIteratorResultObject(globalObject, result, isDone);
}

Structure* CoroutineTable::structureOfGeneratorsOfLibrary(VM& vm, bool isAsync)
{
    JSGlobalObject* realm = m_instance.globalObject;
    Structure* structure = isAsync ? realm->asyncGeneratorStructure() : m_generatorStructure;
    uint32_t& remembered = m_instance.coroutines.structureIDsOfGeneratorsOfLibrary[isAsync];
    if (remembered)
        return structure;
    if (std::exchange(m_hasAskedAboveGeneratorFunctionsOfLibrary[isAsync], true))
        return nullptr;
    JSObject* holder = isAsync ? static_cast<JSObject*>(realm->asyncGeneratorFunctionPrototype()) : realm->generatorFunctionPrototype();
    auto isPrototypeOfStructure = [&](JSValue held) { return held == structure->storedPrototype(); };
    auto watch = PropertyValueWatchpoint::tryWatch(vm, holder, Identifiers::prototypeAtom().impl(), isPrototypeOfStructure, [](PropertyValueWatchpoint& fired) {
        fired.owner<Instance>().coroutines.structureIDsOfGeneratorsOfLibrary[fired.number()] = 0;
    }, &m_instance, isAsync);
    if (!watch)
        return nullptr;
    m_watchesAboveGeneratorFunctionsOfLibrary[isAsync] = WTF::move(watch);
    remembered = structure->id().bits();
    return structure;
}

static bool isGeneratorFunctionOfLibraryAsMade(const Instance& instance, JSObject* generatorFunction, bool isAsync)
{
    auto* closure = dynamicDowncast<Closure>(generatorFunction);
    if (!closure || !closure->kind().isInRuntimeModule)
        return false;
    return closure->structureID().bits() == static_cast<uint32_t>(instance.closures.closureHeaders[closureStructureOfGeneratorFunctions(isAsync)]);
}

static Structure* structureOfFirstGenerator(VM& vm, const Instance& instance, JSObject* generatorFunction, Structure* base, bool isAsync)
{
    auto* closure = dynamicDowncast<Closure>(generatorFunction);
    if (!closure || base->realm() != instance.globalObject || closure->structureID().bits() != static_cast<uint32_t>(instance.closures.closureHeaders[closureStructureOfGeneratorFunctions(isAsync)]))
        return nullptr;
    FunctionRareData* rareData = closure->ensureRareData(vm);
    if (rareData->internalFunctionAllocationStructure())
        return nullptr;
    const CoroutineWords& words = instance.coroutines;
    auto structureOfPrototype = std::bit_cast<StructureID>(isAsync ? words.emptyAsyncGeneratorPrototypeStructureID : words.emptyGeneratorPrototypeStructureID);
    JSObject* prototype = constructEmptyObject(vm, structureOfPrototype.decode());
    return rareData->createInternalFunctionAllocationStructureFromBase(vm, instance.globalObject, prototype, base);
}

Structure* structureOfGenerator(JSGlobalObject* globalObject, Instance& instance, JSObject* generatorFunction, CoroutineKind kind)
{
    RELEASE_ASSERT(kind != CoroutineKind::AsyncFunction);
    bool isAsync = kind == CoroutineKind::AsyncGenerator;
    if (isGeneratorFunctionOfLibraryAsMade(instance, generatorFunction, isAsync)) {
        if (Structure* structure = instance.state->coroutines->structureOfGeneratorsOfLibrary(globalObject->vm(), isAsync))
            return structure;
    }
    Structure* base = kind == CoroutineKind::Generator ? instance.state->coroutines->generatorStructure() : globalObject->asyncGeneratorStructure();
    if (Structure* structure = structureOfFirstGenerator(globalObject->vm(), instance, generatorFunction, base, isAsync))
        return structure;
    return InternalFunction::createSubclassStructure(globalObject, generatorFunction, base);
}

JSObject* createGenerator(JSGlobalObject* globalObject, Instance& instance, JSObject* generatorFunction, CoroutineKind kind)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Structure* structure = structureOfGenerator(globalObject, instance, generatorFunction, kind);
    RETURN_IF_EXCEPTION(scope, nullptr);
    // No frame slots: what a compiled body keeps across a suspension is in its SavedFrame.
    if (kind == CoroutineKind::AsyncGenerator)
        return JSAsyncGenerator::create(vm, structure, 0);
    return Generator::create(vm, structure);
}

SavedFrame* savedFrameOfGenerator(JSObject* generator)
{
    if (auto* syncGenerator = dynamicDowncast<Generator>(generator))
        return syncGenerator->savedFrame();
    // The SavedFrame of a compiled async generator is its Next: what the engine calls to resume it.
    JSValue frame = uncheckedDowncast<JSAsyncGenerator>(generator)->next();
    return frame.isUndefined() ? nullptr : uncheckedDowncast<SavedFrame>(frame);
}

void setSavedFrameOfGenerator(VM& vm, JSObject* generator, SavedFrame* saved)
{
    if (auto* syncGenerator = dynamicDowncast<Generator>(generator)) {
        syncGenerator->setSavedFrame(vm, saved);
        return;
    }
    auto* asyncGenerator = uncheckedDowncast<JSAsyncGenerator>(generator);
    asyncGenerator->internalField(JSAsyncGenerator::Field::Next).set(vm, asyncGenerator, saved);
}

void completeGeneratorLeftByThrow(CallFrame* stepStubFrame)
{
    std::bit_cast<Generator* const*>(stepStubFrame)[Generator::generatorSlotInStubFrame]->didThrow();
}

bool isGeneratorObject(JSCell* cell)
{
    return cell->inherits<Generator>();
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
