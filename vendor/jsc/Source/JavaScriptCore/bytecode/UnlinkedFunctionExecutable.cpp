/*
 * Copyright (C) 2012-2025 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "UnlinkedFunctionExecutable.h"

#include "BuiltinExecutables.h"
#include "BytecodeGenerator.h"
#include "CachedBytecode.h"
#include "CachedTypes.h"
#include "ClassInfo.h"
#include "CodeCache.h"
#include "Debugger.h"
#include "ExecutableInfo.h"
#include "FunctionOverrides.h"
#include "IsoCellSetInlines.h"
#include "Parser.h"
#include "SourceProfiler.h"
#include "Structure.h"
#include "UnlinkedFunctionCodeBlock.h"
#include <wtf/TZoneMallocInlines.h>

namespace JSC {

WTF_MAKE_TZONE_ALLOCATED_IMPL(UnlinkedFunctionExecutable::ClassElementDefinition);
WTF_MAKE_TZONE_ALLOCATED_IMPL(UnlinkedFunctionExecutable::RareData);

static_assert(sizeof(UnlinkedFunctionExecutable) <= 128, "UnlinkedFunctionExecutable should fit in a 128-byte cell to keep allocated blocks count to only one after initializing JSGlobalObject.");

const ClassInfo UnlinkedFunctionExecutable::s_info = { "UnlinkedFunctionExecutable"_s, nullptr, nullptr, nullptr, CREATE_METHOD_TABLE(UnlinkedFunctionExecutable) };

static UnlinkedFunctionCodeBlock* generateUnlinkedFunctionCodeBlock(
    VM& vm, UnlinkedFunctionExecutable* executable, const SourceCode& source,
    CodeSpecializationKind kind, OptionSet<CodeGenerationMode> codeGenerationMode,
    UnlinkedFunctionKind functionKind, ParserError& error, SourceParseMode parseMode, OptimizeBytecode optimize, UnlinkedFunctionExecutable::UpdateCodeCache updateCodeCache)
{
    JSParserBuiltinMode builtinMode = executable->isBuiltinFunction() ? JSParserBuiltinMode::Builtin : JSParserBuiltinMode::NotBuiltin;
    JSParserScriptMode scriptMode = executable->scriptMode();
    ASSERT(isFunctionParseMode(executable->parseMode()));
    auto* classElementDefinitions = executable->classElementDefinitions();
    std::unique_ptr<FunctionNode> function = parse<FunctionNode>(
        vm, source, executable->name(), executable->implementationVisibility(), builtinMode, executable->lexicallyScopedFeatures(), scriptMode, executable->parseMode(), executable->functionMode(), executable->superBinding(), error, executable->constructorKind(), executable->derivedContextType(), EvalContextType::None, nullptr, classElementDefinitions);

    if (!function) {
        ASSERT(error.isValid());
        return nullptr;
    }

    function->finishParsing(executable->name().impl(), executable->functionMode());
    executable->recordParse(function->features(), function->lexicallyScopedFeatures(), function->hasCapturedVariables());

    bool isClassContext = executable->superBinding() == SuperBinding::Needed || executable->parseMode() == SourceParseMode::ClassFieldInitializerMode;

    UnlinkedFunctionCodeBlock* result = UnlinkedFunctionCodeBlock::create(vm, FunctionCode, ExecutableInfo(kind == CodeSpecializationKind::CodeForConstruct, executable->privateBrandRequirement(), functionKind == UnlinkedBuiltinFunction, executable->constructorKind(), scriptMode, executable->superBinding(), parseMode, executable->derivedContextType(), executable->needsClassFieldInitializer(), false, isClassContext, executable->evalContextType(), executable->isBuiltinDefaultClassConstructor()), codeGenerationMode);

    auto parentScopeTDZVariables = executable->parentScopeTDZVariables();
    // A generator has the frame slots that its wrapper counted in the first code of this body
    // (BytecodeGenerator::emitNewGeneratorBodyFunction()), and it keeps them while that code goes and is generated
    // again. With Options::useBytecodeOptimizer() the code that runs is optimized code, so the body keeps the names:
    // every code block of it resolves the same scopes statically and keeps the same locals across a suspension.
    bool keepsParentDeclaredNames = Options::useBytecodeOptimizer() && isGeneratorOrAsyncFunctionBodyParseMode(executable->parseMode());
    RefPtr<DeclaredNamesLink> parentDeclaredNames = keepsParentDeclaredNames ? executable->parentDeclaredNames() : executable->takeParentDeclaredNames();
    const FixedVector<Identifier>* generatorOrAsyncWrapperFunctionParameterNames = executable->generatorOrAsyncWrapperFunctionParameterNames();
    const PrivateNameEnvironment* parentPrivateNameEnvironment = executable->parentPrivateNameEnvironment();
    error = BytecodeGenerator::generate(vm, function.get(), source, result, codeGenerationMode, parentScopeTDZVariables, generatorOrAsyncWrapperFunctionParameterNames, parentPrivateNameEnvironment, optimize, WTF::move(parentDeclaredNames));

    if (error.isValid())
        return nullptr;
    if (updateCodeCache == UnlinkedFunctionExecutable::UpdateCodeCache::Yes)
        vm.codeCache()->updateCache(executable, source, kind, result);
    return result;
}

UnlinkedFunctionExecutable::UnlinkedFunctionExecutable(VM& vm, Structure* structure, const SourceCode& parentSource, FunctionMetadataNode* node, UnlinkedFunctionKind kind, ConstructAbility constructAbility, InlineAttribute inlineAttribute, JSParserScriptMode scriptMode, RefPtr<TDZEnvironmentLink> parentScopeTDZVariables, Vector<Identifier>&& generatorOrAsyncWrapperFunctionParameterNames, Box<PrivateNameEnvironment> parentPrivateNameEnvironment, DerivedContextType derivedContextType, EvalContextType evalContextType, NeedsClassFieldInitializer needsClassFieldInitializer, PrivateBrandRequirement privateBrandRequirement, bool isBuiltinDefaultClassConstructor)
    : Base(vm, structure)
    , m_hasCapturedVariables(false)
    , m_unlinkedFunctionStart(node->functionStart())
    , m_startOffset(node->source().startOffset() - parentSource.startOffset())
    , m_isCached(false)
    , m_sourceLength(node->source().length())
    , m_constructAbility(static_cast<unsigned>(constructAbility))
    , m_parametersStartOffset(node->parametersStart())
    , m_scriptMode(static_cast<unsigned>(scriptMode))
    , m_unlinkedFunctionEnd(node->startStartOffset() + node->source().length() - 1)
    , m_needsClassFieldInitializer(static_cast<unsigned>(needsClassFieldInitializer))
    , m_parameterCount(node->parameterCount())
    , m_singletonHasBeenInvalidated(false)
    , m_isGeneratedFromCache(false)
    , m_isBuiltinFunction(kind == UnlinkedBuiltinFunction)
    , m_isBuiltinDefaultClassConstructor(isBuiltinDefaultClassConstructor)
    , m_superBinding(static_cast<unsigned>(node->superBinding()))
    , m_privateBrandRequirement(static_cast<unsigned>(privateBrandRequirement))
    , m_features(0)
    , m_constructorKind(static_cast<unsigned>(node->constructorKind()))
    , m_sourceParseMode(node->parseMode())
    , m_implementationVisibility(static_cast<unsigned>(node->implementationVisibility()))
    , m_lexicallyScopedFeatures(node->lexicallyScopedFeatures())
    , m_functionMode(static_cast<unsigned>(node->functionMode()))
    , m_derivedContextType(static_cast<unsigned>(derivedContextType))
    , m_inlineAttribute(static_cast<unsigned>(inlineAttribute))
    , m_evalContextType(static_cast<unsigned>(evalContextType))
    , m_hasName(!!node->ident())
    , m_isInferredName(false)
    , m_isClass(false)
    , m_nameIsDeferred(false)
    , m_membersAreDeferred(false)
    , m_scalarsAreDeferred(false)
    , m_unlinkedCodeBlockForCall()
    , m_unlinkedCodeBlockForConstruct()
    , m_ecmaOrInferredName(Identifier::fromUid(vm, node->ecmaName()))
    , m_members(WTF::move(parentScopeTDZVariables))
{
    ASSERT(!node->ident() || node->ident() == node->ecmaName());
    // Make sure these bitfields are adequately wide.
    ASSERT(m_implementationVisibility == static_cast<unsigned>(node->implementationVisibility()));
    ASSERT(m_constructAbility == static_cast<unsigned>(constructAbility));
    ASSERT(m_constructorKind == static_cast<unsigned>(node->constructorKind()));
    ASSERT(m_functionMode == static_cast<unsigned>(node->functionMode()));
    ASSERT(m_scriptMode == static_cast<unsigned>(scriptMode));
    ASSERT(m_superBinding == static_cast<unsigned>(node->superBinding()));
    ASSERT(m_derivedContextType == static_cast<unsigned>(derivedContextType));
    ASSERT(m_inlineAttribute == static_cast<unsigned>(inlineAttribute));
    ASSERT(m_evalContextType == static_cast<unsigned>(evalContextType));
    ASSERT(m_privateBrandRequirement == static_cast<unsigned>(privateBrandRequirement));
    ASSERT(!(m_isBuiltinDefaultClassConstructor && constructorKind() == ConstructorKind::None));
    ASSERT(!m_needsClassFieldInitializer || (isClassConstructorFunction() || derivedContextType == DerivedContextType::DerivedConstructorContext));
    if (!node->classSource().isNull())
        setClassSource(node->classSource());
    if (!generatorOrAsyncWrapperFunctionParameterNames.isEmpty())
        ensureRareData().m_generatorOrAsyncWrapperFunctionParameterNames = FixedVector<Identifier>(WTF::move(generatorOrAsyncWrapperFunctionParameterNames));
    if (parentPrivateNameEnvironment)
        ensureRareData().m_parentPrivateNameEnvironment = WTF::move(parentPrivateNameEnvironment);

    if (m_ecmaOrInferredName.isNull()) {
        m_ecmaOrInferredName = Identifier::fromUid(vm, node->inferredName());
        m_isInferredName = !m_ecmaOrInferredName.isNull();
    }
}

const Identifier& UnlinkedFunctionExecutable::name() const
{
    if (m_hasName && !m_isInferredName)
        return ecmaName();
    return Identifiers::nullIdentifier();
}

UnlinkedFunctionExecutable::~UnlinkedFunctionExecutable()
{
    if (m_isCached)
        m_decoder.~RefPtr();
}

void UnlinkedFunctionExecutable::destroy(JSCell* cell)
{
    static_cast<UnlinkedFunctionExecutable*>(cell)->~UnlinkedFunctionExecutable();
}

template<typename Visitor>
void UnlinkedFunctionExecutable::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    UnlinkedFunctionExecutable* thisObject = uncheckedDowncast<UnlinkedFunctionExecutable>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    if (thisObject->codeBlockEdgeMayBeWeak()) {
        auto markIfProfitable = [&] (WriteBarrier<UnlinkedFunctionCodeBlock>& unlinkedCodeBlock) {
            if (!unlinkedCodeBlock)
                return;
            if (unlinkedCodeBlock->didOptimize() == TriState::True)
                visitor.append(unlinkedCodeBlock);
            else if (unlinkedCodeBlock->age() < UnlinkedCodeBlock::maxAge)
                visitor.append(unlinkedCodeBlock);
        };
        markIfProfitable(thisObject->m_unlinkedCodeBlockForCall);
        markIfProfitable(thisObject->m_unlinkedCodeBlockForConstruct);
    } else if (!thisObject->m_isCached) {
        // The slots are code blocks while m_isCached is false and a Decoder and offsets while it is true, and go back and
        // forth (decodeCachedCodeBlocks, returnCodeToCache). Both publish with the flag in the middle (code blocks, fence,
        // false; empty, fence, true, fence, Decoder), so: the flag, the slots, and the flag again.
        WTF::loadLoadFence();
        UnlinkedFunctionCodeBlock* forCall = thisObject->m_unlinkedCodeBlockForCall.get();
        UnlinkedFunctionCodeBlock* forConstruct = thisObject->m_unlinkedCodeBlockForConstruct.get();
        WTF::loadLoadFence();
        if (!thisObject->m_isCached) {
            visitor.appendUnbarriered(forCall);
            visitor.appendUnbarriered(forConstruct);
        }
    }
}

DEFINE_VISIT_CHILDREN(UnlinkedFunctionExecutable);

SourceCode UnlinkedFunctionExecutable::linkedSourceCode(const SourceCode& passedParentSource) const
{
    const SourceCode& parentSource = !m_isBuiltinDefaultClassConstructor ? passedParentSource : BuiltinExecutables::defaultConstructorSourceCode(constructorKind());
    unsigned startOffset = parentSource.startOffset() + m_startOffset;
    return SourceCode(parentSource.provider(), startOffset, startOffset + m_sourceLength);
}

FunctionExecutable* UnlinkedFunctionExecutable::link(VM& vm, ScriptExecutable* topLevelExecutable, const SourceCode& passedParentSource, JSGlobalObject* globalObject, std::optional<int> overrideLineNumber, Intrinsic intrinsic, bool isInsideOrdinaryFunction)
{
    SourceCode source = linkedSourceCode(passedParentSource);
    FunctionOverrides::OverrideInfo overrideInfo;
    bool hasFunctionOverride = false;
    if (Options::functionOverrides()) [[unlikely]]
        hasFunctionOverride = FunctionOverrides::initializeOverrideFor(source, overrideInfo);

    ASSERT(globalObject || isBuiltinFunction() || isBuiltinDefaultClassConstructor());
    if (SourceProfiler::isActive()) [[unlikely]] {
        if (!isBuiltinFunction() && !isBuiltinDefaultClassConstructor())
            SourceProfiler::profile(SourceProfiler::Type::Function, globalObject, source);
    }

    FunctionExecutable* result = FunctionExecutable::create(vm, topLevelExecutable, source, this, intrinsic, isInsideOrdinaryFunction);
    if (m_singletonHasBeenInvalidated)
        result->singleton().invalidate(vm, StringFireDetail("Singleton was previously invalidated"));
    else if (isGeneratorOrAsyncFunctionBodyParseMode(parseMode()))
        result->singleton().invalidate(vm, StringFireDetail("Each generator or async function wrapper creates its own body"));
    if (overrideLineNumber)
        result->setOverrideLineNumber(*overrideLineNumber);

    if (hasFunctionOverride) [[unlikely]]
        result->overrideInfo(overrideInfo);

    return result;
}

UnlinkedFunctionExecutable* UnlinkedFunctionExecutable::fromGlobalCode(
    const Identifier& name, JSGlobalObject* globalObject, const SourceCode& source, LexicallyScopedFeatures lexicallyScopedFeatures,
    JSObject*& exception, int overrideLineNumber, std::optional<int> functionConstructorParametersEndPosition)
{
    ParserError error;
    VM& vm = globalObject->vm();
    CodeCache* codeCache = vm.codeCache();
    OptionSet<CodeGenerationMode> codeGenerationMode = globalObject->defaultCodeGenerationMode();
    UnlinkedFunctionExecutable* executable = codeCache->getUnlinkedGlobalFunctionExecutable(vm, name, source, lexicallyScopedFeatures, codeGenerationMode, functionConstructorParametersEndPosition, error);

    if (globalObject->hasDebugger())
        globalObject->debugger()->sourceParsed(globalObject, source.provider(), error.line(), error.message());

    if (error.isValid()) {
        exception = error.toErrorObject(globalObject, source, overrideLineNumber);
        return nullptr;
    }

    return executable;
}

UnlinkedFunctionCodeBlock* UnlinkedFunctionExecutable::unlinkedCodeBlockFor(
    VM& vm, const SourceCode& source, CodeSpecializationKind specializationKind, 
    OptionSet<CodeGenerationMode> codeGenerationMode, ParserError& error, SourceParseMode parseMode, OptimizeBytecode optimize, UpdateCodeCache updateCodeCache)
{
    if (m_isCached) {
#if USE(BUN_JSC_ADDITIONS)
        // Code of a payload that outlives the program, about to be run: what a payload order file is about. (Not what
        // codeBlocksDecodingCached decodes, for a link; the callers that generate code without running it, CodeCache's and
        // the shell's, have executables that were just parsed.)
        auto* recorder = BytecodeOrderRecorder::ofVM(vm);
        std::optional<RecordedOrderSource> recordedSource;
        if (recorder && m_decoder->canBorrowPayload()) [[unlikely]]
            recordedSource = m_decoder->orderSource();
#endif
        decodeCachedCodeBlocks(vm);
#if USE(BUN_JSC_ADDITIONS)
        if (recordedSource) [[unlikely]] {
            if (auto key = orderFunctionKey(*this, source))
                recorder->didDecodeFunction(*recordedSource, *key);
        }
#endif
    }
    switch (specializationKind) {
    case CodeSpecializationKind::CodeForCall:
        if (UnlinkedFunctionCodeBlock* codeBlock = m_unlinkedCodeBlockForCall.get())
            return codeBlock;
        break;
    case CodeSpecializationKind::CodeForConstruct:
        if (UnlinkedFunctionCodeBlock* codeBlock = m_unlinkedCodeBlockForConstruct.get())
            return codeBlock;
        break;
    }

    UnlinkedFunctionCodeBlock* result = generateUnlinkedFunctionCodeBlock(
        vm, this, source, specializationKind, codeGenerationMode, 
        isBuiltinFunction() ? UnlinkedBuiltinFunction : UnlinkedNormalFunction, 
        error, parseMode, optimize, updateCodeCache);
    
    if (error.isValid())
        return nullptr;

    switch (specializationKind) {
    case CodeSpecializationKind::CodeForCall:
        m_unlinkedCodeBlockForCall.set(vm, this, result);
        break;
    case CodeSpecializationKind::CodeForConstruct:
        m_unlinkedCodeBlockForConstruct.set(vm, this, result);
        break;
    }
    // FIXME GlobalGC: Need syncrhonization here for accessing the Heap server.
    vm.heap.unlinkedFunctionExecutableSpaceAndSet.set.add(this);
    return result;
}

#if USE(BUN_JSC_ADDITIONS)
std::pair<UnlinkedFunctionCodeBlock*, UnlinkedFunctionCodeBlock*> UnlinkedFunctionExecutable::codeBlocksDecodingCached(VM& vm)
{
    if (m_isCached)
        decodeCachedCodeBlocks(vm);
    return { m_unlinkedCodeBlockForCall.get(), m_unlinkedCodeBlockForConstruct.get() };
}
#endif

void UnlinkedFunctionExecutable::decodeCachedCodeBlocks(VM& vm)
{
    ASSERT(m_isCached);
    ASSERT(m_decoder);
    ASSERT(m_cachedCodeBlockForCallOffset || m_cachedCodeBlockForConstructOffset);

    RefPtr<Decoder> decoder = WTF::move(m_decoder);
    int32_t cachedCodeBlockForCallOffset = m_cachedCodeBlockForCallOffset;
    int32_t cachedCodeBlockForConstructOffset = m_cachedCodeBlockForConstructOffset;

    DeferGC deferGC(vm);

    // m_unlinkedCodeBlockForCall shares its slot with the decoder we just moved out, so it is already null; the construct
    // slot still holds the two offsets, and stays as it is when there is no construct code block to decode.
    m_unlinkedCodeBlockForConstruct.clear();
    auto decode = [&](int32_t offset, WriteBarrier<UnlinkedFunctionCodeBlock>& slot) {
        if (offset > 0)
            decodeFunctionCodeBlock(*decoder, offset, slot, this);
        else if (offset < 0)
            decodeFunctionCodeBlockFromRecord(*decoder, -static_cast<int64_t>(offset), slot, this);
    };
    decode(cachedCodeBlockForCallOffset, m_unlinkedCodeBlockForCall);
    decode(cachedCodeBlockForConstructOffset, m_unlinkedCodeBlockForConstruct);

    WTF::storeStoreFence();
    m_isCached = false;
    vm.writeBarrier(this);
}

bool UnlinkedFunctionExecutable::holdsCodeOfPersistentPayload() const
{
    if (m_isCached)
        return false;
    UnlinkedFunctionCodeBlock* codeBlock = m_unlinkedCodeBlockForCall ? m_unlinkedCodeBlockForCall.get() : m_unlinkedCodeBlockForConstruct.get();
    return codeBlock && codeBlock->cachedPayloadIndex();
}

bool UnlinkedFunctionExecutable::returnCodeToCache(VM& vm, const HashSet<UnlinkedCodeBlock*>& linkedAgainst)
{
    if (m_isCached)
        return false;
    ASSERT(!vm.heap.collectionScope() && !isCompilationThread());

    UnlinkedFunctionCodeBlock* forCall = m_unlinkedCodeBlockForCall.get();
    UnlinkedFunctionCodeBlock* forConstruct = m_unlinkedCodeBlockForConstruct.get();
    if (!forCall && !forConstruct)
        return false;
    if (!linkedAgainst.isEmpty() && ((forCall && linkedAgainst.contains(forCall)) || (forConstruct && linkedAgainst.contains(forConstruct))))
        return false;
    uint16_t payloadIndex = (forCall ? forCall : forConstruct)->cachedPayloadIndex();
    if (!payloadIndex)
        return false;
    int32_t offsets[2] = { 0, 0 };
    UnlinkedFunctionCodeBlock* codeBlocks[2] = { forCall, forConstruct };
    for (unsigned i = 0; i < 2; ++i) {
        if (!codeBlocks[i])
            continue;
        uint32_t recordOffset = codeBlocks[i]->cachedRecordOffset();
        if (codeBlocks[i]->cachedPayloadIndex() != payloadIndex || !recordOffset || recordOffset > static_cast<uint32_t>(std::numeric_limits<int32_t>::max()))
            return false;
        offsets[i] = -static_cast<int32_t>(recordOffset);
    }
    auto& payloads = vm.persistentBytecodePayloads();
    RefPtr<Decoder> decoder = payloads.decoderFor(vm, payloadIndex);
    if (!decoder)
        return false;

    for (UnlinkedFunctionCodeBlock* codeBlock : codeBlocks) {
        if (!codeBlock)
            continue;
        // Tiering up starts over, as for any function whose code was thrown away.
        payloads.rememberChildExecutables(*codeBlock);
    }

    // FIXME GlobalGC: Need syncrhonization here for accessing the Heap server.
    vm.heap.unlinkedFunctionExecutableSpaceAndSet.set.remove(this);
    // No collection is running and none can start (Heap::deleteAllUnlinkedCodeBlocks). All the same, in the order that a
    // visitor which looks at m_isCached first can live with: empty slots, then the flag, then what the slots become.
    RELEASE_ASSERT(!vm.heap.collectionScope());
    m_unlinkedCodeBlockForCall.clear();
    m_unlinkedCodeBlockForConstruct.clear();
    WTF::storeStoreFence();
    m_isCached = true;
    WTF::storeStoreFence();
    new (&m_decoder) RefPtr<Decoder>(WTF::move(decoder));
    m_cachedCodeBlockForCallOffset = offsets[0];
    m_cachedCodeBlockForConstructOffset = offsets[1];
    return true;
}

UnlinkedFunctionExecutable::RareData& UnlinkedFunctionExecutable::ensureRareDataSlow()
{
    ASSERT(!m_members.live().rareData);
    m_members.live().rareData = makeUnique<RareData>();
    return *m_members.live().rareData;
}

void UnlinkedFunctionExecutable::reconcileWeakReferencesAtGCEnd(VM& vm, CollectionScope)
{
    if (codeBlockEdgeMayBeWeak()) {
        bool isCleared = false;
        bool isStillValid = false;
        auto clearIfDead = [&] (WriteBarrier<UnlinkedFunctionCodeBlock>& unlinkedCodeBlock) {
            if (!unlinkedCodeBlock)
                return;
            if (!vm.heap.isMarked(unlinkedCodeBlock.get())) {
                unlinkedCodeBlock.clear();
                isCleared = true;
            } else
                isStillValid = true;
        };
        clearIfDead(m_unlinkedCodeBlockForCall);
        clearIfDead(m_unlinkedCodeBlockForConstruct);
        if (isCleared && !isStillValid) {
            // FIXME GlobalGC: Need syncrhonization here for accessing the Heap server.
            vm.heap.unlinkedFunctionExecutableSpaceAndSet.set.remove(this);
        }
    }
}

} // namespace JSC
