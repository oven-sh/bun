/*
 * Copyright (C) 2012-2021 Apple Inc. All rights reserved.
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
#include "GetByStatus.h"

#include "BytecodeStructs.h"
#include "CacheableIdentifierInlines.h"
#include "CodeBlock.h"
#include "ComplexGetStatus.h"
#include "GetterSetterAccessCase.h"
#include "ICStatusUtils.h"
#include "InlineCacheCompiler.h"
#include "InlineCallFrame.h"
#include "IntrinsicGetterAccessCase.h"
#include "ModuleNamespaceAccessCase.h"
#include "PropertyInlineCache.h"
#include "PropertyNameInlines.h"
#include <wtf/Borrow.h>
#include <wtf/ListDump.h>

namespace JSC {

DEFINE_ALLOCATOR_WITH_HEAP_IDENTIFIER(GetByStatus);

bool GetByStatus::appendVariant(const GetByVariant& variant)
{
    return appendICStatusVariant(m_variants, variant);
}

void GetByStatus::shrinkToFit()
{
    m_variants.shrinkToFit();
}

GetByStatus GetByStatus::computeFromLLInt(CodeBlock* profiledBlock, BytecodeIndex bytecodeIndex)
{
    
    auto instruction = profiledBlock->instructions().at(bytecodeIndex.offset());

    StructureID structureID;
    const Identifier* identifier = nullptr;
    switch (instruction->opcodeID()) {
    case op_get_by_id: {
        auto& metadata = instruction->as<OpGetById>().metadata(profiledBlock);
        // FIXME: We should not just bail if we see a get_by_id_proto_load.
        // https://bugs.webkit.org/show_bug.cgi?id=158039
        if (metadata.m_modeMetadata.mode != GetByIdMode::Default)
            return GetByStatus(NoInformation, false);
        structureID = metadata.m_modeMetadata.defaultMode.structureID;

        identifier = &(profiledBlock->identifier(instruction->as<OpGetById>().m_property));
        break;
    }

    case op_get_length: {
        auto& metadata = instruction->as<OpGetLength>().metadata(profiledBlock);
        // FIXME: We should not just bail if we see a get_by_id_proto_load.
        // https://bugs.webkit.org/show_bug.cgi?id=158039
        if (metadata.m_modeMetadata.mode != GetByIdMode::Default)
            return GetByStatus(NoInformation, false);
        structureID = metadata.m_modeMetadata.defaultMode.structureID;

        identifier = &Identifiers::lengthAtom();
        break;
    }

    case op_get_by_id_direct:
        structureID = instruction->as<OpGetByIdDirect>().metadata(profiledBlock).m_structureID;
        identifier = &(profiledBlock->identifier(instruction->as<OpGetByIdDirect>().m_property));
        break;

    case op_get_by_val:
    case op_get_by_val_with_this:
    case op_get_by_id_with_this:
        return GetByStatus(NoInformation, false);

    case op_enumerator_get_by_val:
        return GetByStatus(NoInformation, false);

    case op_iterator_open: {
        ASSERT(bytecodeIndex.checkpoint() == OpIteratorOpen::getNext);
        auto& metadata = instruction->as<OpIteratorOpen>().metadata(profiledBlock);

        // FIXME: We should not just bail if we see a get_by_id_proto_load.
        // https://bugs.webkit.org/show_bug.cgi?id=158039
        if (metadata.m_modeMetadata.mode != GetByIdMode::Default)
            return GetByStatus(NoInformation, false);
        structureID = metadata.m_modeMetadata.defaultMode.structureID;
        identifier = &Identifiers::nextAtom();
        break;
    }

    case op_async_iterator_open: {
        ASSERT(bytecodeIndex.checkpoint() == OpAsyncIteratorOpen::getNext);
        auto& metadata = instruction->as<OpAsyncIteratorOpen>().metadata(profiledBlock);

        // FIXME: We should not just bail if we see a get_by_id_proto_load.
        if (metadata.m_modeMetadata.mode != GetByIdMode::Default)
            return GetByStatus(NoInformation, false);
        structureID = metadata.m_modeMetadata.defaultMode.structureID;
        identifier = &Identifiers::nextAtom();
        break;
    }

    case op_iterator_next: {
        auto& metadata = instruction->as<OpIteratorNext>().metadata(profiledBlock);
        if (bytecodeIndex.checkpoint() == OpIteratorNext::getDone) {
            if (metadata.m_doneModeMetadata.mode != GetByIdMode::Default)
                return GetByStatus(NoInformation, false);
            structureID = metadata.m_doneModeMetadata.defaultMode.structureID;
            identifier = &Identifiers::doneAtom();
        } else {
            ASSERT(bytecodeIndex.checkpoint() == OpIteratorNext::getValue);
            if (metadata.m_valueModeMetadata.mode != GetByIdMode::Default)
                return GetByStatus(NoInformation, false);
            structureID = metadata.m_valueModeMetadata.defaultMode.structureID;
            identifier = &Identifiers::valueAtom();
        }
        break;
    }

    case op_instanceof: {
        auto& metadata = instruction->as<OpInstanceof>().metadata(profiledBlock);
        switch (bytecodeIndex.checkpoint()) {
        case OpInstanceof::getHasInstance:
            if (metadata.m_hasInstanceModeMetadata.mode != GetByIdMode::Default)
                return GetByStatus(NoInformation, false);
            structureID = metadata.m_hasInstanceModeMetadata.defaultMode.structureID;
            identifier = &Identifiers::hasInstanceSymbol();
            break;
        case OpInstanceof::getPrototype:
            if (metadata.m_prototypeModeMetadata.mode != GetByIdMode::Default)
                return GetByStatus(NoInformation, false);
            structureID = metadata.m_prototypeModeMetadata.defaultMode.structureID;
            identifier = &Identifiers::prototypeAtom();
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
        break;
    }

    case op_get_private_name:
        // FIXME: Consider using LLInt caches or IC information to populate GetByStatus
        // https://bugs.webkit.org/show_bug.cgi?id=217245
        return GetByStatus(NoInformation, false);

    default: {
        ASSERT_NOT_REACHED();
        return GetByStatus(NoInformation, false);
    }
    }

    if (!structureID)
        return GetByStatus(NoInformation, false);

    Structure* structure = structureID.decode();

    if (structure->takesSlowPathInDFGForImpureProperty())
        return GetByStatus(NoInformation, false);

    unsigned attributes;
    PropertyOffset offset = structure->getConcurrently(identifier->impl(), attributes);
    if (!isValidOffset(offset))
        return GetByStatus(NoInformation, false);
    if (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)
        return GetByStatus(NoInformation, false);

    GetByStatus result(Simple, false);
    result.appendVariant(GetByVariant(nullptr, StructureSet(structure), /* viaGlobalProxy */ false, offset));
    return result;
}

GetByStatus GetByStatus::computeFor(CodeBlock* profiledBlock, ICStatusMap& map, ExitFlag didExit, CallLinkStatus::ExitSiteData callExitSiteData, CodeOrigin codeOrigin)
{
    ConcurrentJSLocker locker(profiledBlock->m_lock);

    GetByStatus result;

#if ENABLE(DFG_JIT)
    result = computeForPropertyInlineCacheWithoutExitSiteFeedback(locker, profiledBlock, map.get(CodeOrigin(codeOrigin.bytecodeIndex())).propertyCache, callExitSiteData, codeOrigin);
    if (didExit)
        return result.slowVersion();
#else
    UNUSED_PARAM(map);
    UNUSED_PARAM(didExit);
    UNUSED_PARAM(callExitSiteData);
#endif

    if (!result)
        return computeFromLLInt(profiledBlock, codeOrigin.bytecodeIndex());
    
    return result;
}

#if ENABLE(JIT)
GetByStatus::GetByStatus(PropertyInlineCacheSummary summary, PropertyInlineCache* propertyCache)
    : m_wasSeenInJIT(true)
{
    switch (summary) {
    case PropertyInlineCacheSummary::NoInformation:
        m_state = NoInformation;
        return;
    case PropertyInlineCacheSummary::Simple:
    case PropertyInlineCacheSummary::MakesCalls:
        RELEASE_ASSERT_NOT_REACHED();
        return;
    case PropertyInlineCacheSummary::Megamorphic:
        ASSERT(propertyCache);
        m_state = propertyCache->tookSlowPath ? ObservedTakesSlowPath : Megamorphic;
        return;
    case PropertyInlineCacheSummary::TakesSlowPath:
        ASSERT(propertyCache);
        m_state = propertyCache->tookSlowPath ? ObservedTakesSlowPath : LikelyTakesSlowPath;
        return;
    case PropertyInlineCacheSummary::TakesSlowPathAndMakesCalls:
        ASSERT(propertyCache);
        m_state = propertyCache->tookSlowPath ? ObservedSlowPathAndMakesCalls : MakesCalls;
        return;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

GetByStatus::GetByStatus(const ModuleNamespaceAccessCase& accessCase)
    : m_moduleNamespaceData(Box<ModuleNamespaceData>::create(ModuleNamespaceData { accessCase.moduleNamespaceObject(), accessCase.moduleEnvironment(), accessCase.scopeOffset(), accessCase.identifier() }))
    , m_state(ModuleNamespace)
    , m_wasSeenInJIT(true)
{
}

GetByStatus GetByStatus::computeForPropertyInlineCacheWithoutExitSiteFeedback(const ConcurrentJSLocker& locker, CodeBlock* profiledBlock, PropertyInlineCache* propertyCache, CallLinkStatus::ExitSiteData callExitSiteData, CodeOrigin)
{
    PropertyInlineCacheSummary summary = PropertyInlineCache::summary(locker, profiledBlock->vm(), propertyCache);
    if (!isInlineable(summary))
        return GetByStatus(summary, propertyCache);
    
    // Finally figure out if we can derive an access strategy.
    GetByStatus result;
    result.m_state = Simple;
    result.m_wasSeenInJIT = true; // This is interesting for bytecode dumping only.
    switch (propertyCache->cacheType()) {
    case CacheType::Unset:
        return GetByStatus(NoInformation);
        
    case CacheType::GetByIdSelf: {
        Structure* structure = propertyCache->inlineAccessBaseStructure();
        if (structure->takesSlowPathInDFGForImpureProperty())
            return GetByStatus(JSC::slowVersion(summary), propertyCache);
        CacheableIdentifier identifier = propertyCache->identifier();
        UniquedStringImpl* uid = identifier.uid();
        RELEASE_ASSERT(uid);
        GetByVariant variant(WTF::move(identifier));
        unsigned attributes;
        variant.m_offset = structure->getConcurrently(uid, attributes);
        if (!isValidOffset(variant.m_offset))
            return GetByStatus(JSC::slowVersion(summary), propertyCache);
        if (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)
            return GetByStatus(JSC::slowVersion(summary), propertyCache);
        
        variant.m_structureSet.add(structure);
        bool didAppend = result.appendVariant(variant);
        ASSERT_UNUSED(didAppend, didAppend);
        return result;
    }
        
    case CacheType::Stub: {
        auto list = propertyCache->listedAccessCases(locker);
        if (list.size() == 1) {
            const AccessCase& access = *list.at(0);
            switch (access.type()) {
            case AccessCase::ModuleNamespaceLoad:
                return GetByStatus(access.as<ModuleNamespaceAccessCase>());
            case AccessCase::ProxyObjectLoad:
            case AccessCase::IndexedProxyObjectLoad: {
                auto status = GetByStatus(GetByStatus::ProxyObject, true);
                auto callLinkStatus = makeUnique<CallLinkStatus>();
                if (CallLinkInfo* callLinkInfo = propertyCache->callLinkInfoAt(locker, 0, access))
                    *callLinkStatus = CallLinkStatus::computeFor(locker, profiledBlock, *callLinkInfo, callExitSiteData);
                status.appendVariant(GetByVariant(access.identifier(), { }, /* viaGlobalProxy */ false, invalidOffset, { }, WTF::move(callLinkStatus)));
                return status;
            }
            case AccessCase::LoadMegamorphic:
            case AccessCase::IndexedMegamorphicLoad: {
                if (!propertyCache->tookSlowPath)
                    return GetByStatus(Megamorphic, /* wasSeenInJIT */ true);
                break;
            }
            case AccessCase::LoadMegamorphicGetter: {
                // FIXME: Using MakesCalls, not Megamorphic. The value-only GetByIdMegamorphic DFG node can't
                // service accessors, so keep it a regular GetById and let DFG/FTL install the handler.
                if (!propertyCache->tookSlowPath)
                    return GetByStatus(MakesCalls, /* wasSeenInJIT */ true);
                break;
            }
            default:
                break;
            }
        }

        for (unsigned listIndex = 0; listIndex < list.size(); ++listIndex) {
            const AccessCase& access = *list.at(listIndex);
            bool viaGlobalProxy = access.viaGlobalProxy();

            if (access.usesPolyProto())
                return GetByStatus(JSC::slowVersion(summary), propertyCache);

            if (!access.requiresIdentifierNameMatch()) {
                // FIXME: We could use this for indexed loads in the future. This is pretty solid profiling
                // information, and probably better than ArrayProfile when it's available.
                // https://bugs.webkit.org/show_bug.cgi?id=204215
                return GetByStatus(JSC::slowVersion(summary), propertyCache);
            }
            
            Structure* structure = access.structure();
            if (!structure) {
                // The null structure cases arise due to array.length and string.length. We have no way
                // of creating a GetByVariant for those, and we don't really have to since the DFG
                // handles those cases in FixupPhase using value profiling. That's a bit awkward - we
                // shouldn't have to use value profiling to discover something that the AccessCase
                // could have told us. But, it works well enough. So, our only concern here is to not
                // crash on null structure.
                return GetByStatus(JSC::slowVersion(summary), propertyCache);
            }

            switch (access.type()) {
            case AccessCase::CustomAccessorGetter: {
                auto conditionSet = access.conditionSet();
                if (!conditionSet.isStillValid())
                    continue;

                Structure* currStructure = access.structure();
                if (auto* object = access.tryGetAlternateBase())
                    currStructure = object->structure();
                // For now, we only support cases which JSGlobalObject is the same to the currently profiledBlock.
                if (currStructure->realm() != profiledBlock->globalObject())
                    return GetByStatus(JSC::slowVersion(summary), propertyCache);

                auto customAccessorGetter = access.as<GetterSetterAccessCase>().customAccessor();
                std::unique_ptr<DOMAttributeAnnotation> domAttribute;
                if (access.as<GetterSetterAccessCase>().domAttribute())
                    domAttribute = WTF::makeUnique<DOMAttributeAnnotation>(*access.as<GetterSetterAccessCase>().domAttribute());

                ASSERT((AccessCase::Miss == access.type() || access.isCustom()) == (access.offset() == invalidOffset));
                GetByVariant variant(access.identifier(), StructureSet(structure), viaGlobalProxy, invalidOffset,
                    WTF::move(conditionSet), nullptr,
                    nullptr,
                    customAccessorGetter,
                    WTF::move(domAttribute));

                if (!result.appendVariant(variant))
                    return GetByStatus(JSC::slowVersion(summary), propertyCache);

                if (domAttribute) {
                    // Give up when custom accesses are not merged into one.
                    if (result.numVariants() != 1)
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);
                    result.m_containsDOMGetter = true;
                } else {
                    if (result.m_containsDOMGetter)
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);
                }
                result.m_state = CustomAccessor;
                break;
            }
            default: {
                bool isPrivate = propertyCache->accessType == AccessType::GetPrivateName || propertyCache->accessType == AccessType::GetPrivateNameById;
                ComplexGetStatus complexGetStatus = ComplexGetStatus::computeFor(structure, access.conditionSet(), access.uid(), isPrivate);
                switch (complexGetStatus.kind()) {
                case ComplexGetStatus::ShouldSkip:
                    continue;

                case ComplexGetStatus::TakesSlowPath:
                    return GetByStatus(JSC::slowVersion(summary), propertyCache);

                case ComplexGetStatus::Inlineable: {
                    std::unique_ptr<CallLinkStatus> callLinkStatus;
                    JSFunction* intrinsicFunction = nullptr;

                    // The slot that the structures describe has to be of the kind that the access case was created for.
                    if ((access.type() == AccessCase::Miss) == isValidOffset(complexGetStatus.offset()))
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);
                    bool expectsAccessor = access.type() != AccessCase::Load && access.type() != AccessCase::Miss;
                    if (expectsAccessor != !!(complexGetStatus.attributes() & PropertyAttribute::Accessor) || (complexGetStatus.attributes() & PropertyAttribute::CustomAccessorOrValue))
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);

                    switch (access.type()) {
                    case AccessCase::Load:
                    case AccessCase::GetGetter:
                    case AccessCase::Miss: {
                        break;
                    }
                    case AccessCase::IntrinsicGetter: {
                        intrinsicFunction = access.as<IntrinsicGetterAccessCase>().intrinsicFunction();
                        break;
                    }
                    case AccessCase::Getter: {
                        callLinkStatus = makeUnique<CallLinkStatus>();
                        if (CallLinkInfo* callLinkInfo = propertyCache->callLinkInfoAt(locker, listIndex, access))
                            *callLinkStatus = CallLinkStatus::computeFor(locker, profiledBlock, *callLinkInfo, callExitSiteData);
                        break;
                    }
                    default: {
                        // FIXME: It would be totally sweet to support more of these at some point in the
                        // future. https://bugs.webkit.org/show_bug.cgi?id=133052
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);
                    }
                    }

                    ASSERT((AccessCase::Miss == access.type() || access.isCustom()) == (access.offset() == invalidOffset));
                    ASSERT(!isPrivate || isValidOffset(complexGetStatus.offset()));
                    GetByVariant variant(access.identifier(), StructureSet(structure), viaGlobalProxy, complexGetStatus.offset(),
                        complexGetStatus.conditionSet(), WTF::move(callLinkStatus), intrinsicFunction);

                    if (!result.appendVariant(variant))
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);

                    // Give up when custom access and simple access are mixed.
                    if (result.m_state == CustomAccessor)
                        return GetByStatus(JSC::slowVersion(summary), propertyCache);
                    break;
                }
                }
                break;
            }
            }
        }
        
        result.shrinkToFit();
        return result;
    }
        
    default:
        return GetByStatus(JSC::slowVersion(summary), propertyCache);
    }
    
    RELEASE_ASSERT_NOT_REACHED();
    return GetByStatus();
}

GetByStatus GetByStatus::computeFor(
    CodeBlock* profiledBlock, ICStatusMap& baselineMap,
    ICStatusContextStack& icContextStack, CodeOrigin codeOrigin)
{
    BytecodeIndex bytecodeIndex = codeOrigin.bytecodeIndex();
    CallLinkStatus::ExitSiteData callExitSiteData = CallLinkStatus::computeExitSiteData(profiledBlock, bytecodeIndex);
    ExitFlag didExit = hasBadCacheExitSite(profiledBlock, bytecodeIndex);

    for (ICStatusContext* context : icContextStack) {
        ICStatus status = context->get(codeOrigin);
        
        auto bless = [&] (const GetByStatus& result) -> GetByStatus {
            if (!context->isInlined(codeOrigin)) {
                // Merge with baseline result, which also happens to contain exit data for both
                // inlined and not-inlined.
                GetByStatus baselineResult = computeFor(profiledBlock, baselineMap, didExit, callExitSiteData, codeOrigin);
                baselineResult.merge(result);
                return baselineResult;
            }
            if (didExit.isSet(ExitFromInlined))
                return result.slowVersion();
            return result;
        };
        
        if (status.propertyCache) {
            GetByStatus result;
            {
                ConcurrentJSLocker locker(context->optimizedCodeBlock->m_lock);
                result = computeForPropertyInlineCacheWithoutExitSiteFeedback(locker, context->optimizedCodeBlock, status.propertyCache, callExitSiteData, codeOrigin);
            }
            if (result.isSet())
                return bless(result);
        }
        
        if (status.getStatus)
            return bless(*status.getStatus);
    }
    
    return computeFor(profiledBlock, baselineMap, didExit, callExitSiteData, codeOrigin);
}

GetByStatus GetByStatus::computeFor(JSGlobalObject* globalObject, const StructureSet& set, CacheableIdentifier identifier, GetByStatus::LookupMode mode)
{
    // For now we only handle the super simple self access case. We could handle the
    // prototype case in the future.

    if (set.isEmpty())
        return GetByStatus();

    if (parseIndex(*identifier.uid()))
        return GetByStatus(LikelyTakesSlowPath);

    VM& vm = globalObject->vm();
    auto attemptToFold = [&] -> std::optional<GetByStatus> {
        Structure* structure = set.onlyStructure();
        if (!structure)
            return std::nullopt;

        if (structure->isDictionary())
            return std::nullopt;

        JSObject* prototype = nullptr;
        auto* currentStructure = structure;
        constexpr unsigned maxPrototypeWalkDepth = 8;
        for (unsigned i = 0; i < maxPrototypeWalkDepth; ++i) {
            if (currentStructure->typeInfo().overridesGetOwnPropertySlot())
                return std::nullopt;

            if (!currentStructure->propertyAccessesAreCacheable())
                return std::nullopt;

            unsigned attributes;
            PropertyOffset offset = currentStructure->getConcurrently(identifier.uid(), attributes);
            if (isValidOffset(offset)) {
                if (!prototype)
                    return std::nullopt; // We will handle it in the latter code.
                if (attributes & PropertyAttribute::Accessor)
                    return std::nullopt;
                if (attributes & PropertyAttribute::CustomAccessorOrValue)
                    return std::nullopt;

                if (auto conditionSet = generateConditionsForPrototypePropertyHitConcurrently(vm, globalObject, structure, prototype, identifier.uid()); conditionSet.isValid()) {
                    GetByStatus result;
                    result.m_state = Simple;
                    result.m_wasSeenInJIT = false;
                    size_t i = 0;
                    size_t totalSize = conditionSet.size();
                    for (auto& condition : conditionSet) {
                        auto* object = condition.object();
                        if (!object)
                            return std::nullopt;

                        auto* currentStructure = object->structure();
                        if (currentStructure->typeInfo().overridesGetOwnPropertySlot())
                            return std::nullopt;

                        if (!currentStructure->propertyAccessesAreCacheable())
                            return std::nullopt;

                        if ((i + 1) == totalSize) {
                            // The last condition
                            if (condition.kind() != PropertyCondition::Presence)
                                return std::nullopt;
                            if (condition.attributes() & PropertyAttribute::Accessor)
                                return std::nullopt;
                            if (condition.attributes() & PropertyAttribute::CustomAccessorOrValue)
                                return std::nullopt;

                            GetByVariant variant(identifier, StructureSet(structure), /* viaGlobalProxy */ false, condition.offset(), conditionSet);
                            if (!result.appendVariant(variant))
                                return std::nullopt;

                            return result;
                        }

                        if (currentStructure->hasPolyProto())
                            return std::nullopt;

                        if (condition.kind() != PropertyCondition::Absence)
                            return std::nullopt;

                        ++i;
                    }
                    return std::nullopt;
                }
                return std::nullopt;
            }

            if (currentStructure->hasPolyProto())
                return std::nullopt;

            // We need to check the non-reified static property table here because getConcurrently won't
            // see it and because generateConditions starts running its functor at the prototype and
            // skips the head structure.
            if (currentStructure->hasNonReifiedStaticProperty(identifier.uid()))
                return std::nullopt;

            JSValue value = currentStructure->prototypeForLookup(globalObject);
            if (!value)
                return std::nullopt;
            if (!value.isObject())
                return std::nullopt;
            prototype = asObject(value);
            currentStructure = prototype->structure();
        }
        return std::nullopt;
    };

    // We should do a prototype walk searching for the property only if this
    // is a normal access. Don't consult proto for for direct accesses.
    if (mode == GetByStatus::LookupMode::Normal) {
        if (auto result = attemptToFold())
            return result.value();
    }

    GetByStatus result;
    result.m_state = Simple;
    result.m_wasSeenInJIT = false;
    for (unsigned i = 0; i < set.size(); ++i) {
        Structure* structure = set[i];
        if (structure->typeInfo().overridesGetOwnPropertySlot() && structure->typeInfo().type() != GlobalObjectType)
            return GetByStatus(LikelyTakesSlowPath);
        
        if (!structure->propertyAccessesAreCacheable())
            return GetByStatus(LikelyTakesSlowPath);
        
        unsigned attributes;
        PropertyOffset offset = structure->getConcurrently(identifier.uid(), attributes);
        if (!isValidOffset(offset))
            return GetByStatus(LikelyTakesSlowPath); // It's probably a prototype lookup. Give up on life for now, even though we could totally be way smarter about it.
        if (attributes & PropertyAttribute::Accessor)
            return GetByStatus(MakesCalls); // We could be smarter here, like strength-reducing this to a Call.
        if (attributes & PropertyAttribute::CustomAccessorOrValue)
            return GetByStatus(LikelyTakesSlowPath);
        
        if (!result.appendVariant(GetByVariant(nullptr, structure, /* viaGlobalProxy */ false, offset)))
            return GetByStatus(LikelyTakesSlowPath);
    }
    
    result.shrinkToFit();
    return result;
}

GetByStatus GetByStatus::computeFor(CodeBlock* profiledBlock, BytecodeIndex bytecodeIndex, JSGlobalObject* globalObject, const StructureSet& set, CacheableIdentifier identifier, GetByStatus::LookupMode mode)
{
    if (hasBadCacheExitSite(profiledBlock, bytecodeIndex))
        return GetByStatus(LikelyTakesSlowPath);

    return computeFor(globalObject, set, identifier, mode);
}
#endif // ENABLE(JIT)

bool GetByStatus::makesCalls() const
{
    switch (m_state) {
    case NoInformation:
    case LikelyTakesSlowPath:
    case ObservedTakesSlowPath:
    case CustomAccessor:
    case ModuleNamespace:
        return false;
    case Simple:
        for (unsigned i = m_variants.size(); i--;) {
            if (m_variants[i].callLinkStatus())
                return true;
        }
        return false;
    case ProxyObject:
    case MakesCalls:
    case ObservedSlowPathAndMakesCalls:
    case Megamorphic:
        return true;
    }
    RELEASE_ASSERT_NOT_REACHED();

    return false;
}

GetByStatus GetByStatus::slowVersion() const
{
    if (observedPropertyInlineCacheSlowPath())
        return GetByStatus(makesCalls() ? ObservedSlowPathAndMakesCalls : ObservedTakesSlowPath, wasSeenInJIT());
    return GetByStatus(makesCalls() ? MakesCalls : LikelyTakesSlowPath, wasSeenInJIT());
}

void GetByStatus::merge(const GetByStatus& other)
{
    if (other.m_state == NoInformation)
        return;
    
    auto mergeSlow = [&] () {
        if (observedPropertyInlineCacheSlowPath() || other.observedPropertyInlineCacheSlowPath())
            *this = GetByStatus((makesCalls() || other.makesCalls()) ? ObservedSlowPathAndMakesCalls : ObservedTakesSlowPath);
        else
            *this = GetByStatus((makesCalls() || other.makesCalls()) ? MakesCalls : LikelyTakesSlowPath);
    };
    
    switch (m_state) {
    case NoInformation:
        *this = other;
        return;

    case Megamorphic:
        if (m_state != other.m_state) {
            if (other.m_state == Simple || other.m_state == CustomAccessor) {
                *this = other;
                return;
            }
            return mergeSlow();
        }
        return;
        
    case Simple:
    case CustomAccessor:
    case ProxyObject:
        if (m_state != other.m_state)
            return mergeSlow();
        
        for (const GetByVariant& otherVariant : other.m_variants) {
            if (!appendVariant(otherVariant))
                return mergeSlow();
        }
        shrinkToFit();
        return;
        
    case ModuleNamespace:
        if (other.m_state != ModuleNamespace)
            return mergeSlow();
        
        if (m_moduleNamespaceData->m_moduleNamespaceObject != other.m_moduleNamespaceData->m_moduleNamespaceObject)
            return mergeSlow();
        
        if (m_moduleNamespaceData->m_moduleEnvironment != other.m_moduleNamespaceData->m_moduleEnvironment)
            return mergeSlow();
        
        if (m_moduleNamespaceData->m_scopeOffset != other.m_moduleNamespaceData->m_scopeOffset)
            return mergeSlow();
        
        return;
        
    case LikelyTakesSlowPath:
    case ObservedTakesSlowPath:
    case MakesCalls:
    case ObservedSlowPathAndMakesCalls:
        return mergeSlow();
    }
    
    RELEASE_ASSERT_NOT_REACHED();
}

void GetByStatus::filter(const StructureSet& set)
{
    if (m_state != Simple)
        return;
    filterICStatusVariants(m_variants, set);
    if (m_variants.isEmpty())
        m_state = NoInformation;
}

template<typename Visitor>
void GetByStatus::visitAggregateImpl(Visitor& visitor)
{
    if (isModuleNamespace())
        m_moduleNamespaceData->m_identifier.visitAggregate(visitor);
    for (GetByVariant& variant : m_variants)
        variant.visitAggregate(visitor);
}

DEFINE_VISIT_AGGREGATE(GetByStatus);

template<typename Visitor>
void GetByStatus::markIfCheap(Visitor& visitor)
{
    for (GetByVariant& variant : m_variants)
        variant.markIfCheap(visitor);
}

template void GetByStatus::markIfCheap(AbstractSlotVisitor&);
template void GetByStatus::markIfCheap(SlotVisitor&);

bool GetByStatus::isStillLive(VM& vm)
{
    for (GetByVariant& variant : m_variants) {
        if (!variant.isStillLive(vm))
            return false;
    }
    if (isModuleNamespace()) {
        if (m_moduleNamespaceData->m_moduleNamespaceObject && !vm.heap.isMarked(m_moduleNamespaceData->m_moduleNamespaceObject))
            return false;
        if (m_moduleNamespaceData->m_moduleEnvironment && !vm.heap.isMarked(m_moduleNamespaceData->m_moduleEnvironment))
            return false;
    }
    return true;
}

CacheableIdentifier GetByStatus::singleIdentifier() const
{
    if (isModuleNamespace())
        return m_moduleNamespaceData->m_identifier;

    return singleIdentifierForICStatus(m_variants);
}

void GetByStatus::filterById(UniquedStringImpl* uid)
{
    if (m_state != Simple)
        return;

    if (m_variants.isEmpty())
        return;

    auto filtered = m_variants;
    filtered.removeAllMatching(
        [&] (auto& variant) -> bool {
            return variant.identifier() != uid;
        });
    if (filtered.isEmpty())
        return;
    m_variants = WTF::move(filtered);
}

#if ENABLE(JIT)

CacheType GetByStatus::preferredCacheType() const
{
    if (!isSimple())
        return CacheType::GetByIdSelf;
    for (const auto& variant : m_variants) {
        if (variant.conditionSet().isEmpty())
            return CacheType::GetByIdSelf;
    }
    return CacheType::GetByIdPrototype;
}

#endif

void GetByStatus::dump(PrintStream& out) const
{
    out.print("(");
    switch (m_state) {
    case NoInformation:
        out.print("NoInformation");
        break;
    case Simple:
        out.print("Simple");
        break;
    case CustomAccessor:
        out.print("CustomAccessor");
        break;
    case Megamorphic:
        out.print("Megamorphic");
        break;
    case ModuleNamespace:
        out.print("ModuleNamespace");
        break;
    case ProxyObject:
        out.print("ProxyObject");
        break;
    case LikelyTakesSlowPath:
        out.print("LikelyTakesSlowPath");
        break;
    case ObservedTakesSlowPath:
        out.print("ObservedTakesSlowPath");
        break;
    case MakesCalls:
        out.print("MakesCalls");
        break;
    case ObservedSlowPathAndMakesCalls:
        out.print("ObservedSlowPathAndMakesCalls");
        break;
    }
    out.print(", ", listDump(borrow(m_variants)), ", seenInJIT = ", m_wasSeenInJIT, ")");
}

} // namespace JSC

