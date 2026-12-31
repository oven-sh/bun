/*
 * Copyright (C) 2008-2025 Apple Inc. All rights reserved.
 * Copyright (C) 2020 Alexey Shvayka <shvaikalesh@gmail.com>.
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
#include "Structure.h"

#include "BrandedStructure.h"
#include "BuiltinNames.h"
#include "DumpContext.h"
#include "ImmutablePropertyNames.h"
#include "JSCInlines.h"
#include "MarkedBlockCage.h"
#include "PropertyNameArray.h"
#include "PropertyRun.h"
#include "PropertyTable.h"
#include "WebAssemblyGCStructure.h"
#include <wtf/CommaPrinter.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/RefPtr.h>

#include "AOTCompiledStructure.h"
#include "AOTPropertyWalk.h"
#include "AOTRuntimeHooks.h"

#define DUMP_STRUCTURE_ID_STATISTICS 0

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

static ALWAYS_INLINE bool hasFastIndexing(const Structure* structure)
{
    IndexingType type = structure->indexingType();
    return type && !hasSlowPutArrayStorage(type);
}

static ALWAYS_INLINE void listIfIndexingIsFast(VM& vm, Structure* structure)
{
#if ENABLE(AOT)
    if (hasFastIndexing(structure) && vm.hasCompiledCode()) [[unlikely]]
        vm.aotState().structuresWithFastIndexing.add(structure);
#else
    UNUSED_PARAM(vm);
    UNUSED_PARAM(structure);
#endif
}

template<typename DetailsFunc>
void Structure::checkOffsetConsistency(PropertyTable* propertyTable, NOESCAPE const DetailsFunc& detailsFunc) const
{
    // We cannot reliably assert things about the property table in the concurrent
    // compilation thread. It is possible for the table to be stolen and then have
    // things added to it, which leads to the offsets being all messed up. We could
    // get around this by grabbing a lock here, but I think that would be overkill.
    if (isCompilationThread())
        return;

    unsigned totalSize = propertyTable->propertyStorageSize();
    unsigned inlineOverflowAccordingToTotalSize = totalSize < m_inlineCapacity ? 0 : totalSize - m_inlineCapacity;

    auto fail = [&] (const char* description) {
        dataLog("Detected offset inconsistency: ", description, "!\n");
        dataLog("this = ", RawPointer(this), "\n");
        dataLog("transitionOffset = ", transitionOffset(), "\n");
        dataLog("maxOffset = ", maxOffset(), "\n");
        dataLog("m_inlineCapacity = ", m_inlineCapacity, "\n");
        dataLog("propertyTable = ", RawPointer(propertyTable), "\n");
        dataLog("numberOfSlotsForMaxOffset = ", numberOfSlotsForMaxOffset(maxOffset(), m_inlineCapacity), "\n");
        dataLog("totalSize = ", totalSize, "\n");
        dataLog("inlineOverflowAccordingToTotalSize = ", inlineOverflowAccordingToTotalSize, "\n");
        dataLog("numberOfOutOfLineSlotsForMaxOffset = ", numberOfOutOfLineSlotsForMaxOffset(maxOffset()), "\n");
        detailsFunc();
        UNREACHABLE_FOR_PLATFORM();
    };

    if (numberOfSlotsForMaxOffset(maxOffset(), m_inlineCapacity) != totalSize)
        fail("numberOfSlotsForMaxOffset doesn't match totalSize");
    if (inlineOverflowAccordingToTotalSize != numberOfOutOfLineSlotsForMaxOffset(maxOffset()))
        fail("inlineOverflowAccordingToTotalSize doesn't match numberOfOutOfLineSlotsForMaxOffset");
}

#if DUMP_STRUCTURE_ID_STATISTICS
static HashSet<Structure*>& liveStructureSet = *(new HashSet<Structure*>);
#endif

inline void StructureTransitionTable::setSingleTransition(VM& vm, JSCell* owner, Structure* structure)
{
    ASSERT(isUsingSingleSlot());
    m_data = std::bit_cast<intptr_t>(structure) | UsingSingleSlotFlag;
    vm.writeBarrier(owner, structure);
}

bool StructureTransitionTable::contains(PointerKey rep, unsigned attributes, TransitionKind transitionKind) const
{
    if (isUsingSingleSlot()) {
        Structure* transition = trySingleTransition();
        return transition && transition->m_transitionPropertyName == rep.pointer() && transition->transitionPropertyAttributes() == attributes && transition->transitionKind() == transitionKind;
    }
    return map()->get(StructureTransitionTable::Hash::createKey(rep, attributes, transitionKind));
}

void StructureTransitionTable::add(VM& vm, JSCell* owner, Structure* structure)
{
    if (isUsingSingleSlot()) {
        Structure* existingTransition = trySingleTransition();

        // This handles the first transition being added.
        if (!existingTransition) {
            setSingleTransition(vm, owner, structure);
            return;
        }

        // This handles the second transition being added
        // (or the first transition being despecified!)
        setMap(new TransitionMap(vm));
        add(vm, owner, existingTransition);
    }

    // Add the structure to the map.
    map()->set(StructureTransitionTable::Hash::createKeyFromStructure(structure), structure);
}

void StructureTransitionTable::addAlias(VM& vm, JSCell* owner, PointerKey key, unsigned attributes, TransitionKind transitionKind, Structure* structure)
{
    if (isUsingSingleSlot()) {
        Structure* existingTransition = trySingleTransition();
        setMap(new TransitionMap(vm));
        if (existingTransition)
            add(vm, owner, existingTransition);
    }
    map()->set(StructureTransitionTable::Hash::createKey(key, attributes, transitionKind), structure);
}

void Structure::dumpStatistics()
{
#if DUMP_STRUCTURE_ID_STATISTICS
    unsigned numberLeaf = 0;
    unsigned numberUsingSingleSlot = 0;
    unsigned numberSingletons = 0;
    unsigned numberWithPropertyTables = 0;
    unsigned totalPropertyTablesSize = 0;

    for (auto* structure : liveStructureSet) {
        switch (structure->m_transitionTable.size()) {
            case 0:
                ++numberLeaf;
                if (!structure->previousID())
                    ++numberSingletons;
                break;

            case 1:
                ++numberUsingSingleSlot;
                break;
        }

        if (PropertyTable* table = structure->propertyTableOrNull()) {
            ++numberWithPropertyTables;
            totalPropertyTablesSize += table->sizeInMemory();
        }
    }

    dataLogF("Number of live Structures: %d\n", liveStructureSet.size());
    dataLogF("Number of Structures using the single item optimization for transition map: %d\n", numberUsingSingleSlot);
    dataLogF("Number of Structures that are leaf nodes: %d\n", numberLeaf);
    dataLogF("Number of Structures that singletons: %d\n", numberSingletons);
    dataLogF("Number of Structures with PropertyTables: %d\n", numberWithPropertyTables);

    dataLogF("Size of a single Structures: %d\n", static_cast<unsigned>(sizeof(Structure)));
    dataLogF("Size of sum of all property maps: %d\n", totalPropertyTablesSize);
    dataLogF("Size of average of all property maps: %f\n", static_cast<double>(totalPropertyTablesSize) / static_cast<double>(liveStructureSet.size()));
#else
    dataLogF("Dumping Structure statistics is not enabled.\n");
#endif
}

#if ASSERT_ENABLED
void Structure::validateFlags()
{
    bool hasStaticPropertyTable = false;
    for (const ClassInfo* ci = classInfoForCells(); ci; ci = ci->parentClass) {
        if (ci->staticPropHashTable)
            hasStaticPropertyTable = true;
    }
    RELEASE_ASSERT(hasStaticPropertyTable == typeInfo().hasStaticPropertyTable());

    const MethodTable& methodTable = m_classInfo->methodTable;

    bool overridesGetCallData = methodTable.getCallData != JSCell::getCallData;
    RELEASE_ASSERT(overridesGetCallData == typeInfo().overridesGetCallData());

    if (typeInfo().type() == SlimClosureWithPropertiesType)
        return;

    bool overridesGetOwnPropertySlot =
        methodTable.getOwnPropertySlot != JSObject::getOwnPropertySlot
        && methodTable.getOwnPropertySlot != JSCell::getOwnPropertySlot;
    // We can strengthen this into an equivalence test if there are no classes
    // that specifies this flag without overriding getOwnPropertySlot.
    // FIXME: https://bugs.webkit.org/show_bug.cgi?id=212956
    if (overridesGetOwnPropertySlot)
        RELEASE_ASSERT(typeInfo().overridesGetOwnPropertySlot());

    bool overridesGetOwnPropertySlotByIndex =
        methodTable.getOwnPropertySlotByIndex != JSObject::getOwnPropertySlotByIndex
        && methodTable.getOwnPropertySlotByIndex != JSCell::getOwnPropertySlotByIndex;
    // We can strengthen this into an equivalence test if there are no classes
    // that specifies this flag without overriding getOwnPropertySlotByIndex.
    // FIXME: https://bugs.webkit.org/show_bug.cgi?id=212958
    if (overridesGetOwnPropertySlotByIndex)
        RELEASE_ASSERT(typeInfo().interceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero());

    bool overridesGetOwnPropertyNames =
        methodTable.getOwnPropertyNames != JSObject::getOwnPropertyNames
        && methodTable.getOwnPropertyNames != JSCell::getOwnPropertyNames;
    RELEASE_ASSERT(overridesGetOwnPropertyNames == typeInfo().overridesGetOwnPropertyNames());

    bool overridesGetOwnSpecialPropertyNames =
        methodTable.getOwnSpecialPropertyNames != JSObject::getOwnSpecialPropertyNames
        && methodTable.getOwnSpecialPropertyNames != JSCell::getOwnSpecialPropertyNames;
    RELEASE_ASSERT(overridesGetOwnSpecialPropertyNames == typeInfo().overridesGetOwnSpecialPropertyNames());

    bool overridesGetPrototype =
        methodTable.getPrototype != static_cast<MethodTable::GetPrototypeFunctionPtr>(JSObject::getPrototype)
        && methodTable.getPrototype != JSCell::getPrototype;
    RELEASE_ASSERT(overridesGetPrototype == typeInfo().overridesGetPrototype());

    bool overridesPut = methodTable.put != JSObject::put && ((typeInfo().type() == StringType || typeInfo().type() == SymbolType || typeInfo().type() == HeapBigIntType) || methodTable.put != JSCell::put);
#if ENABLE(AOT)
    // InternalFunction sets the flag itself, and only where its put() can reject a write.
    if (methodTable.put == InternalFunction::info()->methodTable.put)
        overridesPut = typeInfo().overridesPut();
#endif
    RELEASE_ASSERT(overridesPut == typeInfo().overridesPut());

    bool overridesIsExtensible =
        methodTable.isExtensible != static_cast<MethodTable::IsExtensibleFunctionPtr>(JSObject::isExtensible)
        && methodTable.isExtensible != JSCell::isExtensible;
    RELEASE_ASSERT(overridesIsExtensible == typeInfo().overridesIsExtensible());

    // MasqueradesAsUndefined requires non-null Realm.
    RELEASE_ASSERT(realm() || !typeInfo().masqueradesAsUndefined());
}
#else
inline void Structure::validateFlags() { }
#endif

static TypeInfo withoutPristine(const TypeInfo& typeInfo)
{
    return TypeInfo(typeInfo.type(), typeInfo.inlineTypeFlags() & ~IsPristine, typeInfo.outOfLineTypeFlags() & ~(HasPristineNames >> numberOfInlineBits));
}

Structure::Structure(VM& vm, StructureVariant variant, JSGlobalObject* globalObject, const TypeInfo& typeInfo, const ClassInfo* classInfo)
    : Structure(vm, globalObject, jsNull(), typeInfo, classInfo, NonArray, 0)
{
    m_structureVariant = variant;
    ASSERT(this->variant() == StructureVariant::WebAssemblyGC);
}

Structure::Structure(VM& vm, StructureVariant variant, JSGlobalObject* globalObject, JSValue prototype, const TypeInfo& typeInfo, const ClassInfo* classInfo)
    : Structure(vm, globalObject, prototype, typeInfo, classInfo, NonArray, 0)
{
    m_structureVariant = variant;
    ASSERT(this->variant() == StructureVariant::Compiled);
    if (typeInfo.isPristine())
        setPristineBits({ true, false });
}

// No cell ever had the template, so it has no transition, rare data, property table or watchpoint to leave behind.
Structure::Structure(VM& vm, const Structure& templateStructure, JSValue prototype)
    : JSCell(vm, vm.structureStructure.get())
    , m_blob(templateStructure.m_blob)
    , m_outOfLineTypeFlags(templateStructure.m_outOfLineTypeFlags)
    , m_inlineCapacity(templateStructure.m_inlineCapacity)
    , m_bitField(templateStructure.m_bitField)
    , m_structureVariant(templateStructure.m_structureVariant)
    , m_transitionOffset(templateStructure.m_transitionOffset)
    , m_maxOffset(templateStructure.m_maxOffset)
    , m_cellVisitKind(templateStructure.m_cellVisitKind)
    , m_propertyHash(0)
    , m_realm(templateStructure.m_realm.get(), WriteBarrierEarlyInit)
    , m_prototype(prototype, WriteBarrierEarlyInit)
    , m_classInfo(templateStructure.m_classInfo)
    , m_transitionWatchpointSet(IsWatched)
{
    ASSERT(isCompiledStructure() && !templateStructure.hasRareData() && !templateStructure.m_propertyTableUnsafe);
    listIfIndexingIsFast(vm, this);
    ASSERT(WTF::roundUpToMultipleOf<Structure::atomSize>(this) == this);
}

Structure::Structure(VM& vm, JSGlobalObject* globalObject, JSValue prototype, const TypeInfo& typeInfo, const ClassInfo* classInfo, IndexingType indexingType, unsigned inlineCapacity)
    : JSCell(vm, vm.structureStructure.get())
    , m_blob(indexingType, withoutPristine(typeInfo))
    , m_outOfLineTypeFlags(withoutPristine(typeInfo).outOfLineTypeFlags())
    , m_inlineCapacity(inlineCapacity)
    , m_bitField(0)
    , m_cellVisitKind(classInfo->cellVisitKind)
    , m_propertyHash(0)
    , m_realm(globalObject, WriteBarrierEarlyInit)
    , m_prototype(prototype, WriteBarrierEarlyInit)
    , m_classInfo(classInfo)
    , m_transitionWatchpointSet(IsWatched)
{
    listIfIndexingIsFast(vm, this);
    bool hasStaticNonEnumerableProperty = m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::DontEnum));
    bool hasStaticNonConfigurableProperty = m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::DontDelete));
    bool isArrayStorage = hasAnyArrayStorage(indexingType);

    setDictionaryKind(NoneDictionaryKind);
    setIsPinnedPropertyTable(false);
    setHasAnyKindOfGetterSetterProperties(m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::AccessorOrCustomAccessorOrValue)));
    setHasReadOnlyOrGetterSetterPropertiesExcludingProto(hasAnyKindOfGetterSetterProperties() || m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::ReadOnly)));
    setHasNonEnumerableProperties(hasStaticNonEnumerableProperty || typeInfo.overridesGetOwnPropertySlot() || isArrayStorage);
    setHasSpecialProperties(false);
    setHasNonConfigurableProperties(hasStaticNonConfigurableProperty || typeInfo.overridesGetOwnPropertySlot() || isArrayStorage);
    setHasNonConfigurableReadOnlyOrGetterSetterProperties(hasStaticNonConfigurableProperty || (typeInfo.overridesGetOwnPropertySlot() && typeInfo.type() != ArrayType) || isArrayStorage);
    setHasUnderscoreProtoPropertyExcludingOriginalProto(false);
    setIsQuickPropertyAccessAllowedForEnumeration(true);
    setTransitionPropertyAttributes(0);
    setTransitionKind(TransitionKind::Unknown);
    setMayBePrototype(false);
    setDidPreventExtensions(typeInfo.overridesIsExtensible());
    setDidTransition(false);
    setStaticPropertiesReified(false);
    setTransitionWatchpointIsLikelyToBeFired(false);
    setHasBeenDictionary(false);
    setProtectPropertyTableWhileTransitioning(false);
    setTransitionOffset(vm, invalidOffset);
    setMaxOffset(vm, invalidOffset);
 
    ASSERT(inlineCapacity <= JSFinalObject::maxInlineCapacity);
    ASSERT(static_cast<PropertyOffset>(inlineCapacity) < firstOutOfLineOffset);
    ASSERT(!hasRareData());
    ASSERT(hasAnyKindOfGetterSetterProperties() == m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::AccessorOrCustomAccessorOrValue)));
    ASSERT(hasReadOnlyOrGetterSetterPropertiesExcludingProto() == m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessorOrValue)));

    validateFlags();

    ASSERT(WTF::roundUpToMultipleOf<Structure::atomSize>(this) == this);
}

const ClassInfo Structure::s_info = { "Structure"_s, nullptr, nullptr, nullptr, CREATE_METHOD_TABLE(Structure) };

Structure::Structure(VM& vm, CreatingEarlyCellTag)
    : JSCell(CreatingEarlyCell)
    , m_inlineCapacity(0)
    , m_bitField(0)
    , m_cellVisitKind(info()->cellVisitKind)
    , m_propertyHash(0)
    , m_prototype(jsNull(), WriteBarrierEarlyInit)
    , m_classInfo(info())
    , m_transitionWatchpointSet(IsWatched)
{
    TypeInfo typeInfo { StructureType, StructureFlags };
    bool hasStaticNonEnumerableProperty = m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::DontEnum));
    bool hasStaticNonConfigurableProperty = m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::DontDelete));

    setDictionaryKind(NoneDictionaryKind);
    setIsPinnedPropertyTable(false);
    setHasAnyKindOfGetterSetterProperties(m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::AccessorOrCustomAccessorOrValue)));
    setHasReadOnlyOrGetterSetterPropertiesExcludingProto(hasAnyKindOfGetterSetterProperties() || m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::ReadOnly)));
    setHasNonEnumerableProperties(hasStaticNonEnumerableProperty || typeInfo.overridesGetOwnPropertySlot());
    setHasSpecialProperties(false);
    setHasNonConfigurableProperties(hasStaticNonConfigurableProperty || typeInfo.overridesGetOwnPropertySlot());
    setHasNonConfigurableReadOnlyOrGetterSetterProperties(hasStaticNonConfigurableProperty || (typeInfo.overridesGetOwnPropertySlot() && typeInfo.type() != ArrayType));
    setHasUnderscoreProtoPropertyExcludingOriginalProto(false);
    setIsQuickPropertyAccessAllowedForEnumeration(true);
    setTransitionPropertyAttributes(0);
    setTransitionKind(TransitionKind::Unknown);
    setMayBePrototype(false);
    setDidPreventExtensions(typeInfo.overridesIsExtensible());
    setDidTransition(false);
    setStaticPropertiesReified(false);
    setTransitionWatchpointIsLikelyToBeFired(false);
    setHasBeenDictionary(false);
    setProtectPropertyTableWhileTransitioning(false);
    setTransitionOffset(vm, invalidOffset);
    setMaxOffset(vm, invalidOffset);
 
    m_blob = TypeInfoBlob(0, typeInfo);
    m_outOfLineTypeFlags = typeInfo.outOfLineTypeFlags();

    ASSERT(hasAnyKindOfGetterSetterProperties() == m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::AccessorOrCustomAccessorOrValue)));
    ASSERT(hasReadOnlyOrGetterSetterPropertiesExcludingProto() == m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessorOrValue)));
    ASSERT(!this->typeInfo().overridesGetCallData() || m_classInfo->methodTable.getCallData != &JSCell::getCallData);

    ASSERT(WTF::roundUpToMultipleOf<Structure::atomSize>(this) == this);
}

Structure::Structure(VM& vm, StructureVariant variant, Structure* previous)
    : JSCell(vm, vm.structureStructure.get())
    , m_inlineCapacity(previous->m_inlineCapacity)
    , m_bitField(0)
    , m_structureVariant(variant)
    , m_cellVisitKind(previous->m_cellVisitKind)
    , m_propertyHash(previous->m_propertyHash)
    , m_seenProperties(previous->m_seenProperties)
    , m_prototype(previous->m_prototype.get(), WriteBarrierEarlyInit)
    , m_classInfo(previous->m_classInfo)
    , m_transitionWatchpointSet(IsWatched)
{
    setDictionaryKind(previous->dictionaryKind());
    setIsPinnedPropertyTable(false);
    setHasBeenFlattenedBefore(previous->hasBeenFlattenedBefore());
    setGrewPastTransitionLimitThroughPutById(previous->grewPastTransitionLimitThroughPutById());
    m_keyedAddsPastTransitionLimit = previous->m_keyedAddsPastTransitionLimit;
    setPrototypeReflattenCount(previous->prototypeReflattenCount());
    setHasAnyKindOfGetterSetterProperties(previous->hasAnyKindOfGetterSetterProperties());
    setHasReadOnlyOrGetterSetterPropertiesExcludingProto(previous->hasReadOnlyOrGetterSetterPropertiesExcludingProto());
    setHasNonEnumerableProperties(previous->hasNonEnumerableProperties());
    setHasSpecialProperties(previous->hasSpecialProperties());
    setHasNonConfigurableProperties(previous->hasNonConfigurableProperties());
    setHasNonConfigurableReadOnlyOrGetterSetterProperties(previous->hasNonConfigurableReadOnlyOrGetterSetterProperties());
    setHasUnderscoreProtoPropertyExcludingOriginalProto(previous->hasUnderscoreProtoPropertyExcludingOriginalProto());
    setIsQuickPropertyAccessAllowedForEnumeration(previous->isQuickPropertyAccessAllowedForEnumeration());
    setTransitionPropertyAttributes(0);
    setTransitionKind(TransitionKind::Unknown);
    setMayBePrototype(previous->mayBePrototype());
    setDidPreventExtensions(previous->didPreventExtensions());
    setHasImmutableProperties(previous->hasImmutableProperties());
    setHasListedImmutableProperties(previous->hasListedImmutableProperties());
    setHasElementsStartOffset(previous->hasElementsStartOffset());
    setDidTransition(true);
    setStaticPropertiesReified(previous->staticPropertiesReified());
    setHasBeenDictionary(previous->hasBeenDictionary());
    setProtectPropertyTableWhileTransitioning(false);
    setTransitionOffset(vm, invalidOffset);
    setMaxOffset(vm, invalidOffset);
 
    TypeInfo typeInfo = withoutPristine(previous->typeInfo());
    m_blob = TypeInfoBlob(previous->indexingModeIncludingHistory(), typeInfo);
    m_outOfLineTypeFlags = typeInfo.outOfLineTypeFlags();
    listIfIndexingIsFast(vm, this);

    ASSERT(!previous->typeInfo().structureIsImmortal());
    RELEASE_ASSERT(!vm.hasCompiledCode() || (!previous->isCompiledStructure() && previous->typeInfo().type() != SlimClosureType));
    setPreviousID(vm, previous);

    // Do not fire watchpoint inside Structure constructor since watchpoint can involve further heap allocations.
    // We fire watchpoint separately in Structure::finishCreation.
    previous->didTransitionFromThisStructureWithoutFiringWatchpoint();
    
    // Copy this bit now, in case previous was being watched.
    setTransitionWatchpointIsLikelyToBeFired(previous->transitionWatchpointIsLikelyToBeFired());

    if (previous->m_realm)
        m_realm.set(vm, this, previous->m_realm.get());
    ASSERT(hasAnyKindOfGetterSetterProperties() || !m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::AccessorOrCustomAccessorOrValue)));
    ASSERT(hasReadOnlyOrGetterSetterPropertiesExcludingProto() || !m_classInfo->hasStaticPropertyWithAnyOfAttributes(static_cast<uint8_t>(PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessorOrValue)));
    ASSERT(!this->typeInfo().overridesGetCallData() || m_classInfo->methodTable.getCallData != &JSCell::getCallData);

    ASSERT(WTF::roundUpToMultipleOf<Structure::atomSize>(this) == this);
}

Structure::~Structure() = default;

void Structure::destroy(JSCell* cell)
{
    auto* structure = static_cast<Structure*>(cell);
    switch (structure->variant()) {
    case StructureVariant::Normal:
        structure->Structure::~Structure();
        break;
    case StructureVariant::Branded:
        static_cast<BrandedStructure*>(structure)->BrandedStructure::~BrandedStructure();
        break;
    case StructureVariant::WebAssemblyGC:
#if ENABLE(WEBASSEMBLY)
        WebAssemblyGCStructure::destroy(cell);
#endif
        break;
    case StructureVariant::Compiled:
#if ENABLE(AOT)
        AOT::CompiledStructure::destroy(cell);
#endif
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
}

Structure* Structure::create(PolyProtoTag, VM& vm, JSGlobalObject* globalObject, JSObject* prototype, const TypeInfo& typeInfo, const ClassInfo* classInfo, IndexingType indexingType, unsigned inlineCapacity)
{
    Structure* result = Structure::create(vm, globalObject, prototype, typeInfo, classInfo, indexingType, inlineCapacity);

    unsigned oldOutOfLineCapacity = result->outOfLineCapacity();
    result->addPropertyWithoutTransition(
        vm, Identifiers::polyProtoPrivateName(), static_cast<unsigned>(PropertyAttribute::DontEnum),
        [&] (const GCSafeConcurrentJSLocker&, PropertyOffset offset, PropertyOffset newMaxOffset) {
            RELEASE_ASSERT(Structure::outOfLineCapacity(newMaxOffset) == oldOutOfLineCapacity);
            RELEASE_ASSERT(offset == knownPolyProtoOffset);
            RELEASE_ASSERT(isInlineOffset(knownPolyProtoOffset));
            result->m_prototype.setWithoutWriteBarrier(JSValue());
            result->setMaxOffset(vm, newMaxOffset);
        });

    ASSERT(result->type() == StructureType);
    return result;
}

bool Structure::isValidPrototype(JSValue prototype)
{
    return prototype.isNull() || (prototype.isObject() && prototype.getObject()->mayBePrototype());
}

bool Structure::findStructuresAndMapForMaterialization(Vector<TransitionSnapshot, 8>& transitions, Structure*& structure, PropertyTable*& table)
{
    ASSERT(transitions.isEmpty());
    table = nullptr;

    for (structure = this; structure;) {
        structure->m_lock.lock();

        table = structure->propertyTableOrNull();
        if (table) {
            // Leave the structure locked, so that the caller can do things to it atomically
            // before it loses its property table.
            return true;
        }

        if (UniquedStringImpl* propertyName = structure->m_transitionPropertyName.get())
            transitions.append({ structure, propertyName, structure->transitionOffset(), structure->transitionPropertyAttributes(), structure->transitionKind() });
        Structure* previous = structure->previousID();
        structure->m_lock.unlock();
        structure = previous;
    }

    ASSERT(!structure);
    ASSERT(!table);
    return false;
}

PropertyTable* Structure::materializePropertyTable(VM& vm, bool setPropertyTable)
{
    ASSERT(!isCompilationThread());
    ASSERT(structure()->classInfoForCells() == info());
    ASSERT(!protectPropertyTableWhileTransitioning());

    DeferGC deferGC(vm);

    Vector<TransitionSnapshot, 8> transitions;
    Structure* structure;
    PropertyTable* table;

    bool didFindStructure = findStructuresAndMapForMaterialization(transitions, structure, table);

    unsigned capacity = numberOfSlotsForMaxOffset(maxOffset(), m_inlineCapacity);
    if (didFindStructure) {
        table = table->copy(vm, capacity);
        structure->m_lock.unlock();
    } else
        table = PropertyTable::create(vm, capacity);

    // Must hold the lock on this structure, since we will be modifying this structure's
    // property map. We don't want getConcurrently() to see the property map in a half-baked
    // state.
    GCSafeConcurrentJSLocker locker(m_lock, vm);
    if (setPropertyTable)
        this->setPropertyTable(vm, table);

    for (size_t i = transitions.size(); i--;) {
        auto& transition = transitions[i];
        switch (transition.kind) {
        case TransitionKind::PropertyAddition: {
            PropertyTableEntry entry(transition.propertyName, transition.offset, transition.attributes);
            auto nextOffset = table->nextOffset(transition.structure->inlineCapacity());
            ASSERT_UNUSED(nextOffset, nextOffset == transition.offset);
            auto [offset, attribute, result] = table->add(vm, entry);
            ASSERT_UNUSED(result, result);
            ASSERT_UNUSED(offset, offset == nextOffset);
            UNUSED_VARIABLE(attribute);
            break;
        }
        case TransitionKind::PropertyDeletion: {
            auto [offset, attributes] = table->take(vm, transition.propertyName);
            ASSERT_UNUSED(offset, offset != invalidOffset);
            UNUSED_VARIABLE(attributes);
            table->addDeletedOffset(transition.offset);
            break;
        }
        case TransitionKind::PropertyAttributeChange: {
            PropertyOffset offset = table->updateAttributeIfExists(transition.propertyName, transition.attributes);
            ASSERT_UNUSED(offset, offset == transition.offset);
            break;
        }
        case TransitionKind::SetBrand: {
            continue;
        }
        default:
            ASSERT_NOT_REACHED();
            break;
        }
    }

    checkOffsetConsistency(
        table,
        [&] () {
            dataLog("Detected in materializePropertyTable.\n");
            dataLog("Found structure = ", RawPointer(structure), "\n");
            dataLog("structures = ");
            CommaPrinter comma;
            for (auto& transition : transitions)
                dataLog(comma, RawPointer(transition.structure));
            dataLog("\n");
        });

    return table;
}

bool Structure::holesMustForwardToPrototypeSlow(JSObject* base) const
{
    ASSERT(base->structure() == this);

    if (this->mayInterceptIndexedAccesses())
        return true;

    JSValue prototype = this->storedPrototype(base);
    if (!prototype.isObject())
        return false;
    JSObject* object = asObject(prototype);

    while (true) {
        Structure& structure = *object->structure();
        if (hasIndexedProperties(object->indexingType()) || structure.mayInterceptIndexedAccesses())
            return true;
#if ENABLE(AOT)
        if (structure.isCompiledStructure() && AOT::PropertyWalk::hasIndexedProperties(object)) [[unlikely]]
            return true;
#endif
        prototype = structure.storedPrototype(object);
        if (!prototype.isObject())
            return false;
        object = asObject(prototype);
    }

    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

// Compiled code asks the cell of an array, a map or a set one bit for its names and its elements.
void Structure::setPristineBits(PristineBits bits)
{
    TypeInfo typeInfo = withoutPristine(this->typeInfo());
    TypeInfo::InlineTypeFlags flags = typeInfo.inlineTypeFlags();
    if (bits.isPristine && (!pristineFlagOfCellCoversElements(typeInfo.type()) || bits.hasPristineElements))
        flags |= IsPristine;
    m_blob = TypeInfoBlob(indexingModeIncludingHistory(), TypeInfo(typeInfo.type(), flags, typeInfo.outOfLineTypeFlags()));
    m_outOfLineTypeFlags = typeInfo.outOfLineTypeFlags() | (bits.isPristine ? HasPristineNames >> numberOfInlineBits : 0);
    setHasPristineElements(bits.hasPristineElements);
}

void Structure::inheritPristineBits(VM& vm, Structure* previous)
{
    if (!vm.mayHaveUncacheableTransitions())
        return;
    setPristineBits(pristineBitsAfterTransition(vm, previous, previous->pristineBits(), this));
}

// Whoever made the properties immutable listed every member, every name that would shadow a member further up, and what built-ins probe for.
static bool isLockedPrototype(const Structure* structure)
{
    return structure->hasImmutablePrototype() && structure->hasImmutableIndexedProperties();
}

static bool mayShadowPrototypeChain(VM& vm, Structure* structure, PropertyName propertyName)
{
    if ((propertyName.isSymbol() && !Structure::isSymbolThatNothingProbes(propertyName.uid())) || propertyName == Identifiers::toJSONAtom() || propertyName == Identifiers::thenAtom())
        return true;
    JSObject* prototype = structure->storedPrototypeObject();
    while (prototype) {
        Structure* prototypeStructure = prototype->structure();
        if (!isLockedPrototype(prototypeStructure))
            return true;
        if (isValidOffset(prototypeStructure->get(vm, propertyName)))
            return true;
        if (prototypeStructure->hasNonReifiedStaticProperties() && prototypeStructure->findPropertyHashEntry(propertyName))
            return true;
        prototype = prototypeStructure->storedPrototypeObject(prototype);
    }
    return false;
}

Structure::PristineBits Structure::pristineBitsAfterAddition(VM& vm, Structure* structure, PristineBits bits, UniquedStringImpl* name)
{
    return {
        .isPristine = bits.isPristine && !mayShadowPrototypeChain(vm, structure, name),
        .hasPristineElements = bits.hasPristineElements && !isCanonicalNumericIndexString(name),
    };
}

Structure::PristineBits Structure::pristineBitsAfterTransition(VM& vm, Structure* structure, PristineBits bits, Structure* transition)
{
    switch (transition->transitionKind()) {
    case TransitionKind::PropertyAddition:
        return pristineBitsAfterAddition(vm, structure, bits, transition->transitionPropertyName());
    case TransitionKind::PropertyRunAddition:
        transition->forEachProperty(vm, [&](const auto& entry) {
            bits = pristineBitsAfterAddition(vm, structure, bits, entry.key());
            return true;
        });
        return bits;
    case TransitionKind::PropertyDeletion:
    case TransitionKind::PropertyAttributeChange:
    case TransitionKind::AllocateUndecided:
    case TransitionKind::AllocateInt32:
    case TransitionKind::AllocateDouble:
    case TransitionKind::AllocateContiguous:
    case TransitionKind::AllocateArrayStorage:
    case TransitionKind::PreventExtensions:
    case TransitionKind::Seal:
    case TransitionKind::Freeze:
    case TransitionKind::FreezeElementsInPlace:
    case TransitionKind::BecomePrototype:
    case TransitionKind::SetBrand:
    case TransitionKind::MakePropertiesImmutable:
    case TransitionKind::MakeListedPropertiesImmutable:
    case TransitionKind::AllocateElementsStartOffset:
        return bits;
    case TransitionKind::Unknown:
    case TransitionKind::AllocateSlowPutArrayStorage:
    case TransitionKind::SwitchToSlowPutArrayStorage:
    case TransitionKind::AddIndexedAccessors:
    case TransitionKind::ChangePrototype:
        return { };
    }
    ASSERT_NOT_REACHED();
    return { };
}

bool Structure::tryMarkPristine(VM& vm)
{
    if (isPristine())
        return true;
    if (!isObject() || variant() != StructureVariant::Normal || hasBeenDictionary() || !hasMonoProto() || typeInfo().overridesGetPrototype())
        return false;

    bool chainHasElements = false;
    for (JSObject* object = storedPrototypeObject(); object;) {
        Structure* structure = object->structure();
        if (!isLockedPrototype(structure))
            return false;
        chainHasElements |= hasIndexedProperties(object->indexingType()) || structure->mayInterceptIndexedAccesses();
        object = structure->storedPrototypeObject(object);
    }

    DeferGC deferGC(vm);

    PristineBits bits { true, !chainHasElements && !mayInterceptIndexedAccesses() && !typeInfo().interceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero() };
    forEachProperty(vm, [&](const auto& entry) {
        bits = pristineBitsAfterAddition(vm, this, bits, entry.key());
        return true;
    });

    // An inline cache replays a transition by storing the StructureID: the flags of the cell stay as they are.
    // A cache may hold any transition that has ever been cacheable, so a bit that one of them would lose is given to none of these Structures.
    Vector<Structure*, 8> structures { this };
    for (size_t index = 0; index < structures.size(); ++index) {
        Structure* structure = structures[index];
        structure->m_transitionTable.forEach([&](Structure* transition) {
            // The last single addition of the names of a run leads to the run's Structure by an alias, and a cache may hold that one too.
            if (!transition->isTransitionFrom(structure) && transition->transitionKind() != TransitionKind::PropertyRunAddition)
                return;
            if (structures.contains(transition))
                return;
            if (transition->hasSameCellFlagsAs(*structure)) {
                bits = pristineBitsAfterTransition(vm, structure, bits, transition);
                structures.append(transition);
                return;
            }
            if (!transition->clearsPristineBitsOf(*structure))
                bits = { bits.isPristine && transition->isPristine(), bits.hasPristineElements && transition->hasPristineElements() };
        });
    }

    ASSERT(bits.hasPristineElements || !hasPristineElements());
    if (bits == pristineBits())
        return false;
    vm.setMayHaveUncacheableTransitions();
    for (Structure* structure : structures)
        structure->setPristineBits(bits);
    return bits.isPristine;
}

static bool isUnpinnedPropertyAddition(const Structure* structure)
{
    return structure->transitionKind() == TransitionKind::PropertyAddition && !structure->isPinnedPropertyTable() && structure->transitionPropertyName() && structure->previousID();
}

static bool hasUnsharedTransitionChain(Structure* structure)
{
    unsigned length = 1;
    for (Structure* previous = structure->previousID(); length < Structure::s_minDroppableTransitionChainLength; ++length) {
        if (!previous || !isUnpinnedPropertyAddition(previous) || previous->trySingleTransition() != structure)
            return false;
        structure = previous;
        previous = previous->previousID();
    }
    return true;
}

static Structure* collectPropertyAdditions(Structure* last, Vector<UniquedStringImpl*, 16>& names, Vector<unsigned, 16>& attributes)
{
    Structure* base = last;
    for (; isUnpinnedPropertyAddition(base); base = base->previousID()) {
        names.append(base->transitionPropertyName());
        attributes.append(base->transitionPropertyAttributes());
    }
    names.reverse();
    attributes.reverse();
    return base;
}

static Structure* findCachedPropertyAdditions(VM& vm, Structure* base, const PropertyAdditionList& additions)
{
    PropertyAdditionCache& cache = vm.propertyRuns.additionCache();
    if (cache.isEmpty())
        return nullptr;
    return cache.find(base, additions);
}

static Structure* findCachedPropertyAddition(VM& vm, Structure* structure, UniquedStringImpl* name, unsigned attributes)
{
    PropertyAdditionCache& cache = vm.propertyRuns.additionCache();
    if (cache.isEmpty())
        return nullptr;
    unsigned numberOfProperties = numberOfSlotsForMaxOffset(structure->maxOffset(), structure->inlineCapacity()) + 1;
    if (!cache.mayContainUnorderedHash(PropertyAdditionCache::computeUnorderedHash(structure->propertyHash() ^ name->existingSymbolAwareHash(), numberOfProperties)))
        return nullptr;

    Vector<UniquedStringImpl*, 16> names;
    Vector<unsigned, 16> attributesList;
    Structure* base = collectPropertyAdditions(structure, names, attributesList);
    names.append(name);
    attributesList.append(attributes);
    return cache.find(base, PropertyAdditionList { names.span(), attributesList.span() });
}

Structure* Structure::addPropertyTransition(VM& vm, Structure* structure, PropertyName propertyName, unsigned attributes, PropertyOffset& offset)
{
    Structure* newStructure = addPropertyTransitionToExistingStructure(structure, propertyName, attributes, offset);
    if (newStructure)
        return newStructure;

    return addNewPropertyTransition(vm, structure, propertyName, attributes, offset, PutPropertySlot::UnknownContext);
}

Structure* Structure::addNewPropertyTransition(VM& vm, Structure* structure, PropertyName propertyName, unsigned attributes, PropertyOffset& offset, PutPropertySlot::Context context, DeferredStructureTransitionWatchpointFire* deferred, JSObject* targetObject)
{
    ASSERT(!structure->isDictionary());
    ASSERT(structure->isObject());
    ASSERT(!Structure::addPropertyTransitionToExistingStructure(structure, propertyName, attributes, offset));
    PristineBits bits;
    if (vm.mayHaveUncacheableTransitions()) [[unlikely]]
        bits = pristineBitsAfterAddition(vm, structure, structure->pristineBits(), propertyName.uid());
    
    if (structure->shouldDoCacheableDictionaryTransitionForAdd(context)) {
        ASSERT(!isCopyOnWrite(structure->indexingMode()));
        Structure* transition = toCacheableDictionaryTransition(vm, structure, deferred);
        ASSERT(structure != transition);
        offset = transition->add(vm, propertyName, attributes);
        return transition;
    }

    if (vm.mayHaveUncacheableTransitions() && !structure->hasBeenDictionary()) [[unlikely]] {
        if (Structure* target = attributes ? nullptr : findPropertyRunStructure(vm, structure, propertyName.uid())) {
            {
                GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
                structure->m_transitionTable.addAlias(vm, structure, propertyName.uid(), 0, TransitionKind::PropertyAddition, target);
            }
            offset = target->transitionOffset();
            structure->didTransitionFromThisStructure(deferred);
            return target;
        }
        if (Structure* target = findCachedPropertyAddition(vm, structure, propertyName.uid(), attributes); target && target->pristineBits() == bits) {
            if (!target->previousID()) {
                GCSafeConcurrentJSLocker locker(target->m_lock, vm);
                target->setPreviousID(vm, structure);
            }
            {
                GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
                structure->m_transitionTable.add(vm, structure, target);
            }
            offset = target->transitionOffset();
            structure->didTransitionFromThisStructure(deferred);
            return target;
        }
    }
    
#if !ENABLE(AOT)
    UNUSED_PARAM(targetObject);
#else
    if (targetObject && vm.hasCompiledCode() && AOT::RuntimeHooks::shouldUseDictionaryForAddition(vm, targetObject, structure, propertyName.uid())) {
        Structure* transition = toCacheableDictionaryTransition(vm, structure, deferred);
        offset = transition->add(vm, propertyName, attributes);
        return transition;
    }
#endif

    Structure* transition = Structure::create(vm, structure, deferred);
    if (structure->transitionCountEstimate() >= s_maxTransitionLength) {
        if (context == PutPropertySlot::PutById)
            transition->setGrewPastTransitionLimitThroughPutById(true);
        else if (structure->grewPastTransitionLimitThroughPutById())
            ++transition->m_keyedAddsPastTransitionLimit;
    }

    transition->m_cachedPrototypeChain.setMayBeNull(vm, transition, structure->m_cachedPrototypeChain.get());
    
    // While we are adding the property, rematerializing the property table is super weird: we already
    // have a m_transitionPropertyName and transitionPropertyAttributes but the m_transitionOffset is still wrong. If the
    // materialization algorithm runs, it'll build a property table that already has the property but
    // at a bogus offset. Rather than try to teach the materialization code how to create a table under
    // those conditions, we just tell the GC not to blow the table away during this period of time.
    // Holding the lock ensures that we either do this before the GC starts scanning the structure, in
    // which case the GC will not blow the table away, or we do it after the GC already ran in which
    // case all is well.  If it wasn't for the lock, the GC would have TOCTOU: if could read
    // protectPropertyTableWhileTransitioning before we set it to true, and then blow the table away after.
    {
        ConcurrentJSLocker locker(transition->m_lock);
        transition->setProtectPropertyTableWhileTransitioning(true);
    }

    transition->m_blob.setIndexingModeIncludingHistory(structure->indexingModeIncludingHistory() & ~CopyOnWrite);
    if (bits.isPristine || bits.hasPristineElements) [[unlikely]]
        transition->setPristineBits(bits);
    transition->m_transitionPropertyName = propertyName.uid();
    transition->setTransitionPropertyAttributes(attributes);
    transition->setTransitionKind(TransitionKind::PropertyAddition);
    transition->setPropertyTable(vm, structure->takePropertyTableOrCloneIfPinned(vm));
    transition->setMaxOffset(vm, structure->maxOffset());

    offset = transition->add(vm, propertyName, attributes);
    transition->setTransitionOffset(vm, offset);

    // Now that everything is fine with the new structure's bookkeeping, the GC is free to blow the
    // table away if it wants. We can now rebuild it fine.
    WTF::storeStoreFence();
    transition->setProtectPropertyTableWhileTransitioning(false);

    checkOffset(transition->transitionOffset(), transition->inlineCapacity());
    if (!structure->hasBeenDictionary()) {
        GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
        structure->m_transitionTable.add(vm, structure, transition);
    }
    transition->checkOffsetConsistency();
    structure->checkOffsetConsistency();
#if ENABLE(AOT)
    if (targetObject && vm.hasCompiledCode())
        AOT::RuntimeHooks::didCreateAdditionTransition(vm, transition);
#endif
    return transition;
}

Structure* Structure::removePropertyTransition(VM& vm, Structure* structure, PropertyName propertyName, PropertyOffset& offset, DeferredStructureTransitionWatchpointFire* deferred)
{
    Structure* newStructure = removePropertyTransitionFromExistingStructure(structure, propertyName, offset);
    if (newStructure)
        return newStructure;

    return removeNewPropertyTransition(
        vm, structure, propertyName, offset, deferred);
}

Structure* Structure::removePropertyTransitionFromExistingStructureImpl(Structure* structure, PropertyName propertyName, PropertyOffset& offset)
{
    ASSERT(!structure->isUncacheableDictionary());
    ASSERT(structure->isObject());

    offset = invalidOffset;

    if (structure->hasBeenDictionary())
        return nullptr;

    if (Structure* existingTransition = structure->m_transitionTable.get(propertyName.uid(), 0, TransitionKind::PropertyDeletion)) {
        validateOffset(existingTransition->transitionOffset(), existingTransition->inlineCapacity());
        offset = existingTransition->transitionOffset();
        return existingTransition;
    }

    return nullptr;
}

Structure* Structure::removePropertyTransitionFromExistingStructure(Structure* structure, PropertyName propertyName, PropertyOffset& offset)
{
    ASSERT(!isCompilationThread());
    return removePropertyTransitionFromExistingStructureImpl(structure, propertyName, offset);
}

Structure* Structure::removePropertyTransitionFromExistingStructureConcurrently(Structure* structure, PropertyName propertyName, PropertyOffset& offset)
{
    ConcurrentJSLocker locker(structure->m_lock);
    return removePropertyTransitionFromExistingStructureImpl(structure, propertyName, offset);
}

Structure* Structure::removeNewPropertyTransition(VM& vm, Structure* structure, PropertyName propertyName, PropertyOffset& offset, DeferredStructureTransitionWatchpointFire* deferred)
{
    ASSERT(!isCompilationThread());
    ASSERT(!structure->isUncacheableDictionary());
    ASSERT(structure->isObject());
    ASSERT(!Structure::removePropertyTransitionFromExistingStructure(structure, propertyName, offset));
    ASSERT(structure->getConcurrently(propertyName.uid()) != invalidOffset);

    if (structure->shouldDoCacheableDictionaryTransitionForRemoveAndAttributeChange()) {
        ASSERT(!isCopyOnWrite(structure->indexingMode()));
        Structure* transition = toUncacheableDictionaryTransition(vm, structure, deferred);
        ASSERT(structure != transition);
        offset = transition->remove(vm, propertyName);
        return transition;
    }

    Structure* transition = Structure::create(vm, structure, deferred);
    transition->m_cachedPrototypeChain.setMayBeNull(vm, transition, structure->m_cachedPrototypeChain.get());

    // While we are deleting the property, we need to make sure the table is not cleared.
    {
        ConcurrentJSLocker locker(transition->m_lock);
        transition->setProtectPropertyTableWhileTransitioning(true);
    }

    transition->m_blob.setIndexingModeIncludingHistory(structure->indexingModeIncludingHistory() & ~CopyOnWrite);
    transition->m_transitionPropertyName = propertyName.uid();
    transition->setTransitionKind(TransitionKind::PropertyDeletion);
    transition->inheritPristineBits(vm, structure);
    transition->setPropertyTable(vm, structure->takePropertyTableOrCloneIfPinned(vm));
    transition->setMaxOffset(vm, structure->maxOffset());

    offset = transition->remove(vm, propertyName);
    ASSERT(offset != invalidOffset);
    transition->setTransitionOffset(vm, offset);

    // Now that everything is fine with the new structure's bookkeeping, the GC is free to blow the
    // table away if it wants. We can now rebuild it fine.
    WTF::storeStoreFence();
    transition->setProtectPropertyTableWhileTransitioning(false);

    checkOffset(transition->transitionOffset(), transition->inlineCapacity());
    if (!structure->hasBeenDictionary()) {
        GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
        structure->m_transitionTable.add(vm, structure, transition);
    }
    transition->checkOffsetConsistency();
    structure->checkOffsetConsistency();
    return transition;
}

Structure* Structure::changePrototypeTransition(VM& vm, Structure* structure, JSValue prototype, DeferredStructureTransitionWatchpointFire& deferred)
{
    // (JSObject refuses before it asks for this.)
    ASSERT(!structure->hasImmutableProperties() || vm.allowLazyMaterializationOfImmutablePropertiesCount);
    ASSERT(isValidPrototype(prototype));

    DeferGC deferGC(vm);
    JSObject* key = prototype.isNull() ? nullptr : asObject(prototype);

    bool shouldChain = !structure->hasPolyProto() && structure->typeInfo().type() != GlobalObjectType && !structure->hasBeenDictionary();
    if (shouldChain) {
        ASSERT(structure->isObject());
        if (Structure* existingTransition = structure->m_transitionTable.get(key, 0, TransitionKind::ChangePrototype)) {
            ASSERT(!existingTransition->hasPolyProto());
            existingTransition->checkOffsetConsistency();
            return existingTransition;
        }
    }

    // Changing [[Prototype]] means that we refresh this object completely.
    // This is very likely that this object will behaves differently from the previous one.
    // Let's pin the table and break the edge to the previous Structure.
    Structure* transition = Structure::create(vm, structure, &deferred);
    PropertyTable* table = structure->copyPropertyTableForPinning(vm);
    transition->pin(Locker { transition->m_lock }, vm, table);
    transition->m_prototype.set(vm, transition, prototype);
    transition->setTransitionKind(TransitionKind::ChangePrototype);
    transition->setMaxOffset(vm, structure->maxOffset());
    WTF::storeStoreFence();
    checkOffset(transition->transitionOffset(), transition->inlineCapacity());
    if (shouldChain) {
        GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
        structure->m_transitionTable.add(vm, structure, transition);
    }

    transition->checkOffsetConsistency();
    structure->checkOffsetConsistency();
    return transition;
}

Structure* Structure::changeGlobalProxyTargetTransition(VM& vm, Structure* structure, JSGlobalObject* globalObject, DeferredStructureTransitionWatchpointFire& deferred)
{
    DeferGC deferGC(vm);
    Structure* transition = Structure::create(vm, structure, &deferred);

    transition->setRealm(vm, globalObject);

    PropertyTable* table = structure->copyPropertyTableForPinning(vm);
    transition->pin(Locker { transition->m_lock }, vm, table);
    transition->setMaxOffset(vm, structure->maxOffset());
    WTF::storeStoreFence();

    transition->checkOffsetConsistency();
    return transition;
}

Structure* Structure::attributeChangeTransitionToExistingStructureImpl(Structure* structure, PropertyName propertyName, unsigned attributes, PropertyOffset& offset)
{
    ASSERT(structure->isObject());

    offset = invalidOffset;

    if (structure->hasBeenDictionary())
        return nullptr;

    if (Structure* existingTransition = structure->m_transitionTable.get(propertyName.uid(), attributes, TransitionKind::PropertyAttributeChange)) {
        validateOffset(existingTransition->transitionOffset(), existingTransition->inlineCapacity());
        offset = existingTransition->transitionOffset();
        return existingTransition;
    }

    return nullptr;
}

Structure* Structure::attributeChangeTransitionToExistingStructure(Structure* structure, PropertyName propertyName, unsigned attributes, PropertyOffset& offset)
{
    ASSERT(!isCompilationThread());
    return attributeChangeTransitionToExistingStructureImpl(structure, propertyName, attributes, offset);
}

Structure* Structure::attributeChangeTransitionToExistingStructureConcurrently(Structure* structure, PropertyName propertyName, unsigned attributes, PropertyOffset& offset)
{
    ConcurrentJSLocker locker(structure->m_lock);
    return attributeChangeTransitionToExistingStructureImpl(structure, propertyName, attributes, offset);
}

Structure* Structure::attributeChangeTransition(VM& vm, Structure* structure, PropertyName propertyName, unsigned attributes, DeferredStructureTransitionWatchpointFire* deferred)
{
    // (JSObject refuses before it asks for this.)
    ASSERT(!structure->hasImmutableProperties() || vm.allowLazyMaterializationOfImmutablePropertiesCount);
    if (structure->isUncacheableDictionary()) {
        structure->attributeChangeWithoutTransition(vm, propertyName, attributes, [](const GCSafeConcurrentJSLocker&, PropertyOffset, PropertyOffset) { });
        structure->checkOffsetConsistency();
        return structure;
    }

    ASSERT(!structure->isUncacheableDictionary());
    PropertyOffset offset = invalidOffset;
    if (Structure* existingTransition = attributeChangeTransitionToExistingStructure(structure, propertyName, attributes, offset)) {
        validateOffset(existingTransition->transitionOffset(), existingTransition->inlineCapacity());
        existingTransition->checkOffsetConsistency();
        return existingTransition;
    }

    if (structure->shouldDoCacheableDictionaryTransitionForRemoveAndAttributeChange()) {
        ASSERT(!isCopyOnWrite(structure->indexingMode()));
        Structure* transition = toUncacheableDictionaryTransition(vm, structure, deferred);
        ASSERT(structure != transition);
        transition->attributeChange(vm, propertyName, attributes);
        return transition;
    }

    // Even if the current structure is dictionary, we should perform transition since this changes attributes of existing properties to keep
    // structure still cacheable.
    Structure* transition = Structure::create(vm, structure, deferred);
    transition->m_cachedPrototypeChain.setMayBeNull(vm, transition, structure->m_cachedPrototypeChain.get());

    {
        ConcurrentJSLocker locker(transition->m_lock);
        transition->setProtectPropertyTableWhileTransitioning(true);
    }

    transition->m_blob.setIndexingModeIncludingHistory(structure->indexingModeIncludingHistory() & ~CopyOnWrite);
    transition->m_transitionPropertyName = propertyName.uid();
    transition->setTransitionPropertyAttributes(attributes);
    transition->setTransitionKind(TransitionKind::PropertyAttributeChange);
    transition->inheritPristineBits(vm, structure);
    transition->setPropertyTable(vm, structure->takePropertyTableOrCloneIfPinned(vm));
    transition->setMaxOffset(vm, structure->maxOffset());

    offset = transition->attributeChange(vm, propertyName, attributes);
    transition->setTransitionOffset(vm, offset);

    // Now that everything is fine with the new structure's bookkeeping, the GC is free to blow the
    // table away if it wants. We can now rebuild it fine.
    WTF::storeStoreFence();
    transition->setProtectPropertyTableWhileTransitioning(false);

    checkOffset(transition->transitionOffset(), transition->inlineCapacity());
    if (!structure->hasBeenDictionary()) {
        GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
        structure->m_transitionTable.add(vm, structure, transition);
    }
    transition->checkOffsetConsistency();
    structure->checkOffsetConsistency();
    return transition;
}

Structure* Structure::toDictionaryTransition(VM& vm, Structure* structure, DictionaryKind kind, DeferredStructureTransitionWatchpointFire* deferred)
{
    ASSERT(!structure->isUncacheableDictionary());
    Structure* transition = Structure::create(vm, structure, deferred);
    DeferGC deferGC(vm);

    PropertyTable* table = structure->copyPropertyTableForPinning(vm);
    transition->pin(Locker { transition->m_lock }, vm, table);
    transition->setMaxOffset(vm, structure->maxOffset());
    transition->setDictionaryKind(kind);
    transition->setHasBeenDictionary(true);
    WTF::storeStoreFence();
    
    transition->checkOffsetConsistency();
    return transition;
}

Structure* Structure::toCacheableDictionaryTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    return toDictionaryTransition(vm, structure, CachedDictionaryKind, deferred);
}

Structure* Structure::toUncacheableDictionaryTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    return toDictionaryTransition(vm, structure, UncachedDictionaryKind, deferred);
}

Structure* Structure::sealTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    // (JSObject refuses before it asks for this.)
    ASSERT(!structure->hasImmutableProperties() || vm.allowLazyMaterializationOfImmutablePropertiesCount);
    return nonPropertyTransition(vm, structure, TransitionKind::Seal, deferred);
}

Structure* Structure::makePropertiesImmutableTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    return nonPropertyTransition(vm, structure, TransitionKind::MakePropertiesImmutable, deferred);
}

Structure* Structure::freezeTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    // (JSObject refuses before it asks for this.)
    ASSERT(!structure->hasImmutableProperties() || vm.allowLazyMaterializationOfImmutablePropertiesCount);
    return nonPropertyTransition(vm, structure, TransitionKind::Freeze, deferred);
}

// A frozen array with no named properties keeps its elements in a copy-on-write butterfly, which reads like
// an ordinary array and which no write can reach in place (see JSObject::freeze).
bool Structure::canFreezeToCopyOnWrite() const
{
    IndexingType type = indexingModeIncludingHistory();
    if (!(type & IsArray) || (type & MayHaveIndexedAccessors) || outOfLineCapacity() || isValidOffset(maxOffset()))
        return false;
    switch (type & IndexingShapeMask) {
    case NoIndexingShape:
    case UndecidedShape:
    case Int32Shape:
    case DoubleShape:
    case ContiguousShape:
        return true;
    default:
        return false;
    }
}

Structure* Structure::preventExtensionsTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    // (JSObject refuses before it asks for this.)
    ASSERT(!structure->hasImmutableProperties() || vm.allowLazyMaterializationOfImmutablePropertiesCount);
    return nonPropertyTransition(vm, structure, TransitionKind::PreventExtensions, deferred);
}

Structure* Structure::becomePrototypeTransition(VM& vm, Structure* structure, DeferredStructureTransitionWatchpointFire* deferred)
{
    return nonPropertyTransition(vm, structure, TransitionKind::BecomePrototype, deferred);
}

PropertyTable* Structure::takePropertyTableOrCloneIfPinned(VM& vm)
{
    // This must always return a property table. It can't return null.
    PropertyTable* result = propertyTableOrNull();
    if (result) {
        if (isPinnedPropertyTable())
            return result->copy(vm, result->size() + 1);
        ConcurrentJSLocker locker(m_lock);
        setPropertyTable(vm, nullptr);
        return result;
    }
    bool setPropertyTable = false;
    return materializePropertyTable(vm, setPropertyTable);
}

#if ENABLE(AOT)
// For a dictionary or the structure of a possible prototype.
static NEVER_INLINE bool mayHaveExistingTransition(VM& vm, Structure* structure, IndexingType newIndexingType)
{
    if (vm.hasCompiledCode() && structure->mayBePrototype() && hasIndexedProperties(newIndexingType) && !hasIndexedProperties(structure->indexingModeIncludingHistory()))
        AOT::RuntimeHooks::willAddElementsToPrototype(vm);
    return !structure->isDictionary();
}
#endif

Structure* Structure::nonPropertyTransitionSlow(VM& vm, Structure* structure, TransitionKind transitionKind, DeferredStructureTransitionWatchpointFire* deferred)
{
    IndexingType indexingModeIncludingHistory = newIndexingType(structure->indexingModeIncludingHistory(), transitionKind);
    if (transitionKind == TransitionKind::Freeze && structure->canFreezeToCopyOnWrite())
        indexingModeIncludingHistory = copyOnWriteIndexingModeForFrozenArray(indexingModeIncludingHistory);

#if ENABLE(AOT)
    // One test asks for both bits.
    bool mayBeInTable = true;
    if (structure->hasAnyOfBitFieldFlags(s_dictionaryKindBits | s_mayBePrototypeBits)) [[unlikely]]
        mayBeInTable = mayHaveExistingTransition(vm, structure, indexingModeIncludingHistory);
#else
    bool mayBeInTable = !structure->isDictionary();
#endif

    if (mayBeInTable) {
        if (Structure* existingTransition = structure->m_transitionTable.get(nullptr, 0, transitionKind)) {
            ASSERT(existingTransition->transitionKind() == transitionKind);
            ASSERT(existingTransition->indexingModeIncludingHistory() == indexingModeIncludingHistory);
            return existingTransition;
        }
    }
    
#if USE(BUN_JSC_ADDITIONS)
    // Allocate before DeferGC: when the Structure heap is at its limit, this allocation has to be able to trigger a GC.
    Structure* transition = MarkedBlockCage::isRequired() ? Structure::create(vm, structure, deferred) : nullptr;
    DeferGC deferGC(vm);
    if (!transition) [[likely]]
        transition = Structure::create(vm, structure, deferred);
#else
    DeferGC deferGC(vm);
    
    Structure* transition = Structure::create(vm, structure, deferred);
#endif
    transition->setTransitionKind(transitionKind);
    transition->m_blob.setIndexingModeIncludingHistory(indexingModeIncludingHistory);
    if (!hasFastIndexing(structure))
        listIfIndexingIsFast(vm, transition);
    transition->inheritPristineBits(vm, structure);

    if (transitionKind == TransitionKind::AllocateElementsStartOffset) {
        transition->setHasElementsStartOffset(true);
        transition->setDidTransition(structure->didTransition());
    } else if (hasAnyArrayStorage(indexingModeIncludingHistory) || isCopyOnWrite(indexingModeIncludingHistory))
        transition->setHasElementsStartOffset(false);

    if (changesIndexingType(transitionKind) && hasAnyArrayStorage(indexingModeIncludingHistory)) {
        transition->setHasNonEnumerableProperties(true);
        transition->setHasNonConfigurableProperties(true);
        transition->setHasNonConfigurableReadOnlyOrGetterSetterProperties(true);
    }
    
    if (preventsExtensions(transitionKind))
        transition->setDidPreventExtensions(true);

    if (transitionKind == TransitionKind::BecomePrototype || transitionKind == TransitionKind::FreezeElementsInPlace) {
        transition->setMayBePrototype(true);
        // Allow one more flattening, since inline caches give up on every access that goes through a dictionary prototype.
        transition->setHasBeenFlattenedBefore(false);
    }

    if (makesAllPropertiesImmutable(transitionKind)) {
        transition->setHasImmutableProperties(true);
        // A structure is not watched once a watched predecessor of it has transitioned, on the grounds that the object will change
        // shape again. This object will not: what remains for it is a transition such as BecomePrototype, at most once.
        transition->setTransitionWatchpointIsLikelyToBeFired(false);
        // didTransition() is how built-ins ask whether an object still has only the properties its class gave it (JSObject::
        // hasCustomProperties()). This transition adds and changes none, so the answer is the one the object had.
        transition->setDidTransition(structure->didTransition());
    }

    if (setsDontDeleteOnAllProperties(transitionKind) || setsReadOnlyOnNonAccessorProperties(transitionKind)) {
        // We pin the property table on transitions that do wholesale editing of the property
        // table, since our logic for walking the property transition chain to rematerialize the
        // table doesn't know how to take into account such wholesale edits.

        ASSERT(transitionKind == TransitionKind::Seal || transitionKind == TransitionKind::Freeze || transitionKind == TransitionKind::FreezeElementsInPlace);

        PropertyTable* table = structure->copyPropertyTableForPinning(vm);
        transition->pinForCaching(Locker { transition->m_lock }, vm, table);
        transition->setMaxOffset(vm, structure->maxOffset());
        
        table = transition->propertyTableOrNull();
        RELEASE_ASSERT(table);
        if (transitionKind == TransitionKind::Seal)
            table->seal();
        else
            table->freeze();

        transition->setHasNonEnumerableProperties(true);
        transition->setHasNonConfigurableProperties(true);
        transition->setHasNonConfigurableReadOnlyOrGetterSetterProperties(true);
    } else {
        transition->setPropertyTable(vm, structure->takePropertyTableOrCloneIfPinned(vm));
        transition->setMaxOffset(vm, structure->maxOffset());
        checkOffset(transition->maxOffset(), transition->inlineCapacity());
    }
    
    if (setsReadOnlyOnNonAccessorProperties(transitionKind)
        && !transition->propertyTableOrNull()->isEmpty())
        transition->setHasReadOnlyOrGetterSetterPropertiesExcludingProto(true);
    
    if (structure->isDictionary() || (transitionKind == TransitionKind::BecomePrototype && structure->isPinnedPropertyTable() && Options::runsCompiledImage())) {
        PropertyTable* table = transition->ensurePropertyTable(vm);
        transition->pin(Locker { transition->m_lock }, vm, table);
    }
    WTF::storeStoreFence();
    if (!structure->isDictionary()) {
        Locker locker { structure->m_lock };
        structure->m_transitionTable.add(vm, structure, transition);
    }

    transition->checkOffsetConsistency();
    return transition;
}

Structure* Structure::makeListedPropertiesImmutableTransition(VM& vm, Structure* structure, ImmutablePropertyNames& names, DeferredStructureTransitionWatchpointFire* deferred)
{
    ASSERT(!structure->hasImmutableProperties() && !structure->isCompiledStructure());

    DeferGC deferGC(vm);

    Structure* transition = Structure::create(vm, structure, deferred);
    transition->setTransitionKind(TransitionKind::MakeListedPropertiesImmutable);
    transition->setHasListedImmutableProperties(true);
    transition->setTransitionWatchpointIsLikelyToBeFired(false);
    transition->setDidTransition(structure->didTransition());
    transition->inheritPristineBits(vm, structure);
    transition->ensureRareData(vm)->setImmutablePropertyNames(names);

    transition->setPropertyTable(vm, structure->takePropertyTableOrCloneIfPinned(vm));
    transition->setMaxOffset(vm, structure->maxOffset());
    checkOffset(transition->maxOffset(), transition->inlineCapacity());

    if (structure->isDictionary() || structure->isPinnedPropertyTable()) {
        PropertyTable* table = transition->ensurePropertyTable(vm);
        transition->pin(Locker { transition->m_lock }, vm, table);
    }
    WTF::storeStoreFence();

    transition->checkOffsetConsistency();
    return transition;
}

bool Structure::isListedImmutableProperty(UniquedStringImpl* uid) const
{
    ASSERT(hasListedImmutableProperties());
    ImmutablePropertyNames* names = rareData()->immutablePropertyNames();
    return names && names->contains(uid);
}

bool Structure::refusesWriteToListedProperty(UniquedStringImpl* uid) const
{
    ASSERT(hasListedImmutableProperties());
    ImmutablePropertyNames* names = rareData()->immutablePropertyNames();
    if (!names)
        return false;
    if (names->refusesWrite(uid))
        return true;
    names->willWrite(uid);
    return false;
}

bool Structure::listsNumericKeysAsImmutable() const
{
    ImmutablePropertyNames* names = listedImmutablePropertyNames();
    return names && names->parts().contains(ImmutablePropertyNames::Part::NumericKeys);
}

bool Structure::listsPrototypeAsImmutable() const
{
    ImmutablePropertyNames* names = listedImmutablePropertyNames();
    return names && names->parts().contains(ImmutablePropertyNames::Part::Prototype);
}

Structure* Structure::addPropertyRunTransitionToExistingStructure(Structure* structure, const PropertyRun& run)
{
    ASSERT(!isCompilationThread());
    if (structure->isDictionary() || structure->hasBeenDictionary())
        return nullptr;
    return structure->m_transitionTable.get(run.transitionKey(), 0, TransitionKind::PropertyRunAddition);
}

static bool canAddProperties(Structure* structure, size_t numberOfProperties)
{
    if (!hasButterflyField(structure->typeInfo().type()) || structure->variant() != Structure::StructureVariant::Normal || structure->isDictionary() || structure->hasBeenDictionary())
        return false;
    if (!structure->isStructureExtensible() || structure->mayHaveImmutableProperties() || isCopyOnWrite(structure->indexingMode()))
        return false;
    return structure->transitionCountEstimate() + numberOfProperties <= static_cast<size_t>(Structure::s_maxTransitionLengthForNonEvalPutById) && !structure->transitionCountHasOverflowed();
}

static bool canAddPropertyRun(VM& vm, Structure* structure, const PropertyRun& run)
{
    if (!canAddProperties(structure, run.size()))
        return false;
    for (auto& name : run.names()) {
        if (isValidOffset(structure->get(vm, name.get())))
            return false;
    }
    return true;
}

Structure* Structure::addPropertyRunTransition(VM& vm, Structure* structure, const PropertyRun& run, DeferredStructureTransitionWatchpointFire* deferred)
{
    if (Structure* existingTransition = addPropertyRunTransitionToExistingStructure(structure, run))
        return existingTransition;
    if (!canAddPropertyRun(vm, structure, run))
        return nullptr;
    vm.setMayHaveUncacheableTransitions();
    if (PropertyTable* table = structure->ensurePropertyTableIfNotEmpty(vm); table && table->hasDeletedOffset())
        return nullptr;

    Structure* leaf = structure;
    for (auto& name : run.names()) {
        PropertyOffset offset;
        leaf = addPropertyTransitionToExistingStructure(leaf, name.get(), 0, offset);
        if (!leaf)
            break;
    }
    if (!leaf && !vm.propertyRuns.additionCache().isEmpty()) {
        Vector<UniquedStringImpl*, 16> names(run.size(), [&](size_t index) {
            return run.names()[index].get();
        });
        leaf = findCachedPropertyAdditions(vm, structure, PropertyAdditionList { names.span() });
    }
    if (leaf) {
        GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
        structure->m_transitionTable.addAlias(vm, structure, run.transitionKey(), 0, TransitionKind::PropertyRunAddition, leaf);
        return leaf;
    }

    PristineBits bits = structure->pristineBits();
    for (auto& name : run.names())
        bits = pristineBitsAfterAddition(vm, structure, bits, name.get());

    DeferGC deferGC(vm);

    Structure* transition = Structure::create(vm, structure, deferred);
    transition->m_cachedPrototypeChain.setMayBeNull(vm, transition, structure->m_cachedPrototypeChain.get());
    transition->setTransitionKind(TransitionKind::PropertyRunAddition);
    transition->setTransitionPropertyAttributes(0);
    transition->setPristineBits(bits);

    PropertyTable* table = structure->takePropertyTableOrCloneIfPinned(vm);
    transition->pinForCaching(Locker { transition->m_lock }, vm, table);
    transition->m_transitionPropertyName = run.transitionKey();
    transition->setMaxOffset(vm, structure->maxOffset());

    PropertyOffset offset = invalidOffset;
    for (auto& name : run.names())
        offset = transition->add(vm, name.get(), 0);
    transition->setTransitionOffset(vm, offset);
    WTF::storeStoreFence();

    checkOffset(transition->transitionOffset(), transition->inlineCapacity());
    {
        GCSafeConcurrentJSLocker locker(structure->m_lock, vm);
        structure->m_transitionTable.add(vm, structure, transition);
    }
    transition->checkOffsetConsistency();
    return transition;
}

Structure* Structure::findPropertyRunStructure(VM& vm, Structure* structure, UniquedStringImpl* lastName)
{
    for (const PropertyRun* run : vm.propertyRuns.runsEndingWith(lastName)) {
        std::span names = run->names();
        Structure* base = structure;
        size_t numberOfNamesLeft = names.size() - 1;
        for (; numberOfNamesLeft; --numberOfNamesLeft) {
            if (base->transitionKind() != TransitionKind::PropertyAddition || base->transitionPropertyAttributes() || !base->previousID())
                break;
            if (base->transitionPropertyName() != names[numberOfNamesLeft - 1].get())
                break;
            base = base->previousID();
        }
        if (numberOfNamesLeft)
            continue;
        if (Structure* target = base->m_transitionTable.get(run->transitionKey(), 0, TransitionKind::PropertyRunAddition))
            return target;
    }
    return nullptr;
}

static bool hasDuplicateNames(std::span<UniquedStringImpl* const> names)
{
    constexpr size_t maxSizeForPairwiseComparison = 8;
    if (names.size() <= maxSizeForPairwiseComparison) {
        for (size_t i = 1; i < names.size(); ++i) {
            if (std::ranges::contains(names.first(i), names[i]))
                return true;
        }
        return false;
    }
    HashSet<UniquedStringImpl*> seenNames;
    for (UniquedStringImpl* name : names) {
        if (!seenNames.add(name).isNewEntry)
            return true;
    }
    return false;
}

static bool canAddNames(VM& vm, Structure* structure, std::span<UniquedStringImpl* const> names)
{
    for (UniquedStringImpl* name : names) {
        if ((!name->isSymbol() && parseIndex(*name)) || isValidOffset(structure->get(vm, name)))
            return false;
    }
    return !hasDuplicateNames(names);
}

void Structure::didAddPropertyWithAttributes(VM&, PropertyName propertyName, unsigned attributes)
{
    if (attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)
        setHasAnyKindOfGetterSetterPropertiesWithProtoCheck(propertyName == Identifiers::underscoreProtoAtom());
}

Structure* Structure::createWithProperties(VM& vm, Structure* base, std::span<UniquedStringImpl* const> names, unsigned attributes, DeferredStructureTransitionWatchpointFire* deferred)
{
    return createWithPropertyAdditions(vm, base, PropertyAdditionList { names, { }, attributes }, deferred);
}

Structure* Structure::createWithProperties(VM& vm, Structure* base, std::span<UniquedStringImpl* const> names, std::span<const unsigned> attributes, DeferredStructureTransitionWatchpointFire* deferred)
{
    RELEASE_ASSERT(names.size() == attributes.size());
    return createWithPropertyAdditions(vm, base, PropertyAdditionList { names, attributes }, deferred);
}

Structure* Structure::createWithPropertyAdditions(VM& vm, Structure* base, const PropertyAdditionList& additions, DeferredStructureTransitionWatchpointFire* deferred)
{
    ASSERT(!isCompilationThread());
    std::span names = additions.names;
    if (names.empty())
        return base;
    if (!canAddProperties(base, names.size()))
        return nullptr;

    if (Structure* existing = findCachedPropertyAdditions(vm, base, additions))
        return existing;
    if (!additions.hasAttributes()) {
        if (const PropertyRun* run = vm.propertyRuns.find(names)) {
            if (Structure* existing = addPropertyRunTransitionToExistingStructure(base, *run))
                return existing;
        }
    }

    unsigned inlineCapacity = base->inlineCapacity();
    unsigned firstPropertyNumber = numberOfSlotsForMaxOffset(base->maxOffset(), inlineCapacity);
    Structure* leaf = base;
    for (size_t i = 0; i < names.size(); ++i) {
        PropertyOffset offset;
        leaf = addPropertyTransitionToExistingStructure(leaf, names[i], additions.attributesAt(i), offset);
        if (!leaf)
            break;
        if (offset != offsetForPropertyNumber(firstPropertyNumber + i, inlineCapacity))
            return nullptr;
    }
    if (leaf) {
        leaf->dropTransitionChain(vm);
        return leaf;
    }

    if (!canAddNames(vm, base, names))
        return nullptr;

    DeferGC deferGC(vm);

    PropertyTable* baseTable = base->ensurePropertyTableIfNotEmpty(vm);
    if (baseTable && baseTable->hasDeletedOffset())
        return nullptr;

    if (names.size() == 1) {
        PropertyOffset offset;
        Structure* transition = addNewPropertyTransition(vm, base, names[0], additions.attributesAt(0), offset, PutPropertySlot::PutById, deferred);
        transition->didAddPropertyWithAttributes(vm, names[0], additions.attributesAt(0));
        return transition;
    }

    PristineBits bits = base->pristineBits();
    for (UniquedStringImpl* name : names)
        bits = pristineBitsAfterAddition(vm, base, bits, name);

    Structure* structure = Structure::create(vm, base, deferred);
    structure->m_cachedPrototypeChain.setMayBeNull(vm, structure, base->m_cachedPrototypeChain.get());
    structure->setPristineBits(bits);

    unsigned numberOfProperties = firstPropertyNumber + names.size();
    PropertyTable* table = baseTable ? baseTable->copy(vm, numberOfProperties) : PropertyTable::create(vm, numberOfProperties);
    ensureStillAliveHere(baseTable);
    structure->pin(Locker { structure->m_lock }, vm, table);
    structure->setMaxOffset(vm, base->maxOffset());

    PropertyOffset offset = invalidOffset;
    for (size_t i = 0; i < names.size(); ++i) {
        offset = structure->add(vm, names[i], additions.attributesAt(i));
        structure->didAddPropertyWithAttributes(vm, names[i], additions.attributesAt(i));
    }
    structure->m_transitionPropertyName = names.back();
    structure->setTransitionPropertyAttributes(additions.attributesAt(names.size() - 1));
    structure->setTransitionKind(TransitionKind::PropertyAddition);
    structure->setTransitionOffset(vm, offset);
    WTF::storeStoreFence();

    checkOffset(structure->transitionOffset(), structure->inlineCapacity());
    structure->checkOffsetConsistency();

    vm.setMayHaveUncacheableTransitions();
    vm.propertyRuns.additionCache().add(vm, base, names, PropertyAdditionCache::computeUnorderedHash(structure->propertyHash(), numberOfProperties), structure);
    return structure;
}

Structure* Structure::createForOneObject(VM& vm, Structure* base, std::span<UniquedStringImpl* const> names)
{
    ASSERT(!isCompilationThread());
    ASSERT(!base->isDictionary() && base->maxOffset() == invalidOffset && !names.empty());
    bool isDictionary = names.size() > static_cast<size_t>(s_maxTransitionLength);
    DeferGC deferGC(vm);

    Structure* structure = Structure::create(vm, base, nullptr);
    PropertyTable* table = PropertyTable::create(vm, names.size());
    structure->pin(Locker { structure->m_lock }, vm, table);

    unsigned inlineCapacity = structure->inlineCapacity();
    for (size_t i = 0; i < names.size(); ++i) {
        structure->didAddProperty(vm, names[i], 0);
        auto [offset, attributes, isNew] = table->add(vm, PropertyTableEntry(names[i], offsetForPropertyNumber(i, inlineCapacity), 0));
        ASSERT_UNUSED(offset, isNew);
        UNUSED_VARIABLE(attributes);
    }
    PropertyOffset lastOffset = offsetForPropertyNumber(names.size() - 1, inlineCapacity);
    structure->setMaxOffset(vm, lastOffset);
    if (isDictionary) {
        structure->setDictionaryKind(CachedDictionaryKind);
        structure->setHasBeenDictionary(true);
    } else {
        PristineBits bits = base->pristineBits();
        for (UniquedStringImpl* name : names)
            bits = pristineBitsAfterAddition(vm, base, bits, name);
        structure->setPristineBits(bits);
        structure->m_cachedPrototypeChain.setMayBeNull(vm, structure, base->m_cachedPrototypeChain.get());
        structure->m_transitionPropertyName = names.back();
        structure->setTransitionPropertyAttributes(0);
        structure->setTransitionKind(TransitionKind::PropertyAddition);
        structure->setTransitionOffset(vm, lastOffset);
        checkOffset(structure->transitionOffset(), structure->inlineCapacity());
        vm.setMayHaveUncacheableTransitions();
    }
    WTF::storeStoreFence();

    structure->checkOffsetConsistency();
    return structure;
}

bool Structure::isPinnedPropertyAdditionFrom(const Structure* previous) const
{
    if (!isPinnedPropertyTable() || transitionKind() != TransitionKind::PropertyAddition || !m_transitionPropertyName)
        return false;
    return previous->m_transitionTable.get(m_transitionPropertyName.get(), transitionPropertyAttributes(), TransitionKind::PropertyAddition) == this;
}

bool Structure::restoreTransitionChain(Structure* previous)
{
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread());
    if (previousID() || !isPinnedPropertyAdditionFrom(previous))
        return false;
    VM& vm = this->vm();
    GCSafeConcurrentJSLocker locker(m_lock, vm);
    setPreviousID(vm, previous);
    return true;
}

bool Structure::canDropTransitionChain()
{
    return Options::runsCompiledImage()
        && variant() == StructureVariant::Normal
        && !hasBeenDictionary()
        && !protectPropertyTableWhileTransitioning()
        && isUnpinnedPropertyAddition(this)
        && hasUnsharedTransitionChain(this);
}

bool Structure::dropTransitionChain(const AbstractLocker&, VM& vm, PropertyTable* table)
{
    Vector<UniquedStringImpl*, 16> names;
    Vector<unsigned, 16> attributes;
    Structure* base = collectPropertyAdditions(this, names, attributes);

    if (propertyTableOrNull() != table)
        setPropertyTable(vm, table);
    PropertyAdditionList additions { names.span(), attributes.span() };
    if (!PropertyAdditionCache::matches(this, base, additions) || findCachedPropertyAdditions(vm, base, additions))
        return false;

    setIsPinnedPropertyTable(true);
    clearPreviousID();
    vm.setMayHaveUncacheableTransitions();
    vm.propertyRuns.additionCache().add(vm, base, names.span(), PropertyAdditionCache::computeUnorderedHash(propertyHash(), table->size()), this);
    return true;
}

bool Structure::dropTransitionChain(VM& vm)
{
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread());
    if (!canDropTransitionChain())
        return false;

    DeferGC deferGC(vm);
    PropertyTable* table = ensurePropertyTable(vm);
    GCSafeConcurrentJSLocker locker(m_lock, vm);
    return dropTransitionChain(locker, vm, table);
}

// In future we may want to cache this property.
bool Structure::isSealed(VM& vm)
{
    if (isStructureExtensible())
        return false;

    PropertyTable* table = ensurePropertyTableIfNotEmpty(vm);
    if (!table)
        return true;
    return table->isSealed();
}

// In future we may want to cache this property.
bool Structure::isFrozen(VM& vm)
{
    if (isStructureExtensible())
        return false;

    PropertyTable* table = ensurePropertyTableIfNotEmpty(vm);
    if (!table)
        return true;
    return table->isFrozen();
}

Structure* Structure::flattenDictionaryStructure(VM& vm, JSObject* object)
{
    ASSERT(!isCompilationThread());
    checkOffsetConsistency();
    ASSERT(isDictionary());
    ASSERT(object->structure() == this);

#if ENABLE(AOT)
    // A cacheable dictionary becomes an ordinary object: every name still resolves to the same value at the same offset, and the prototype is unchanged. Nothing cached about it goes stale.
    if (vm.hasCompiledCode() && mayBePrototype() && isUncacheableDictionary())
        AOT::RuntimeHooks::didChangePrototypeChain(vm, object, nullptr);
#endif

    // Must outlive cellLocker. The collection this defers until scope exit would otherwise run
    // while the cell lock is held, and the collector takes that same cell lock to scan an array
    // storage butterfly, so it would deadlock against us.
    DeferGC deferGC(vm);

    Locker<JSCellLock> cellLocker(NoLockingNecessary);

    PropertyTable* table = nullptr;
    PropertyOffset afterMaxOffset = maxOffset();
    size_t beforeOutOfLineCapacity = this->outOfLineCapacity();
    size_t afterOutOfLineCapacity = beforeOutOfLineCapacity;
    // Whoever has found an immutable property keeps its offset.
    bool renumbersOffsets = isUncacheableDictionary() && !mayHaveImmutableProperties();
    if (renumbersOffsets) {
        table = propertyTableOrNull();
        ASSERT(table);
        afterMaxOffset = invalidOffset;
        if (unsigned propertyCount = table->size())
            afterMaxOffset = offsetForPropertyNumber(propertyCount - 1, m_inlineCapacity);
        afterOutOfLineCapacity = outOfLineCapacity(afterMaxOffset);
    }

    // This is the only case we shrink butterfly in this function. We should take a cell lock to protect against concurrent access to the butterfly.
    if (beforeOutOfLineCapacity != afterOutOfLineCapacity)
        cellLocker = Locker { object->cellLock() };

    ConcurrentJSLocker locker(m_lock);

    object->setStructureIDDirectly(id().nuke());
    WTF::storeStoreFence();

    if (renumbersOffsets) {
        size_t propertyCount = table->size();

        // Holds our values compacted by insertion order. This is OK since GC is deferred.
        Vector<JSValue, 0, CrashOnOverflow, 16, ValuesMalloc> values(propertyCount);

        // Copies out our values from their hashed locations, compacting property table offsets as we go.
        PropertyOffset offset = table->renumberPropertyOffsets(object, m_inlineCapacity, values);
        ASSERT_UNUSED(offset, offset == afterMaxOffset);
        ASSERT(transitionOffset() == invalidOffset);
        
        // Copies in our values to their compacted locations.
        for (unsigned i = 0; i < propertyCount; i++)
            object->putDirectOffset(vm, offsetForPropertyNumber(i, m_inlineCapacity), values[i]);

        // We need to zero our unused property space; otherwise the GC might see a
        // stale pointer when we add properties in the future.
        size_t afterInlineSize = std::min<size_t>(propertyCount, inlineCapacity());
        gcSafeZeroMemory(
            object->inlineStorageUnsafe() + afterInlineSize,
            (inlineCapacity() - afterInlineSize) * sizeof(EncodedJSValue));

        if (Butterfly* butterfly = object->butterfly()) {
            size_t preCapacity = butterfly->preCapacity(this);
            void* base = butterfly->base(preCapacity, beforeOutOfLineCapacity);
            void* startOfPropertyStorageSlots = reinterpret_cast<EncodedJSValue*>(base) + preCapacity;
            gcSafeZeroMemory(static_cast<JSValue*>(startOfPropertyStorageSlots), (beforeOutOfLineCapacity - outOfLineSize(afterMaxOffset)) * sizeof(EncodedJSValue));
        }
    }

    if (object->butterfly() && beforeOutOfLineCapacity != afterOutOfLineCapacity) {
        ASSERT(beforeOutOfLineCapacity > afterOutOfLineCapacity);
        // If the object had a Butterfly but after flattening/compacting we no longer have need of it,
        // we need to zero it out because the collector depends on the Structure to know the size for copying.
        if (!afterOutOfLineCapacity && !this->hasIndexingHeader(object))
            object->setButterfly(vm, nullptr);
        // If the object was down-sized to the point where the base of the Butterfly is no longer within the 
        // first CopiedBlock::blockSize bytes, we'll get the wrong answer if we try to mask the base back to 
        // the CopiedBlock header. To prevent this case we need to memmove the Butterfly down.
        else
            object->shiftButterflyAfterFlattening(locker, vm, this, afterOutOfLineCapacity);
    }

    // After the butterfly, as when the capacity grows. See visitButterflyImpl().
    setMaxOffset(vm, afterMaxOffset);
    checkOffsetConsistency();

    WTF::storeStoreFence();
    setDictionaryKind(NoneDictionaryKind);
    if (hasBeenFlattenedBefore())
        setPrototypeReflattenCount(std::min<unsigned>(prototypeReflattenCount() + 1, s_prototypeReflattenCountMask));
    setHasBeenFlattenedBefore(true);

    WTF::storeStoreFence();
    object->setStructureIDDirectly(id());

    // We need to do a writebarrier here because a GC thread might be scanning the butterfly while
    // we are shuffling properties around. See: https://bugs.webkit.org/show_bug.cgi?id=166989
    vm.writeBarrier(object);

    return this;
}

void Structure::pinForCaching(const AbstractLocker&, VM& vm, PropertyTable* table)
{
    setIsPinnedPropertyTable(true);
    setPropertyTable(vm, table);
    m_transitionPropertyName = nullptr;
}

void Structure::allocateRareData(VM& vm)
{
    ASSERT(!hasRareData());
    StructureRareData* rareData = StructureRareData::create(vm, previousID());
    WTF::storeStoreFence();
    m_previousOrRareData.set(vm, this, rareData);
    ASSERT(hasRareData());
}

WatchpointSet* Structure::ensurePropertyReplacementWatchpointSet(VM& vm, PropertyOffset offset)
{
    ASSERT(!isUncacheableDictionary());

    // In some places it's convenient to call this with an invalid offset. So, we do the check here.
    if (!isValidOffset(offset))
        return nullptr;
    
    if (!hasRareData())
        allocateRareData(vm);
    ConcurrentJSLocker locker(m_lock);
    Structure* structure = this;
    StructureRareData* rareData = structure->rareData();
    auto result = rareData->m_replacementWatchpointSets.add(offset, nullptr);
    if (result.isNewEntry) {
        result.iterator->value = WatchpointSet::create(IsWatched);
        rareData->incrementActiveReplacementWatchpointSet();
        structure->setIsWatchingReplacement(true);
#if ENABLE(AOT)
        if (vm.hasCompiledCode())
            AOT::RuntimeHooks::didStartWatchingReplacements(vm);
#endif
    }
    return result.iterator->value.get();
}

WatchpointSet* Structure::firePropertyReplacementWatchpointSet(VM& vm, PropertyOffset offset, const char* reason)
{
    ASSERT(!isCompilationThread());
    auto* structure = this;
    auto* watchpointSet = structure->ensurePropertyReplacementWatchpointSet(vm, offset);
    if (watchpointSet && watchpointSet->state() == IsWatched) {
        StructureRareData* rareData = structure->rareData();
        watchpointSet->fireAll(vm, reason);
        if (!rareData->decrementActiveReplacementWatchpointSet())
            structure->setIsWatchingReplacement(false);
    }
    return watchpointSet;
}

void Structure::startWatchingPropertyForReplacements(VM& vm, PropertyName propertyName)
{
    ASSERT(!isUncacheableDictionary());
    
    startWatchingPropertyForReplacements(vm, get(vm, propertyName));
}

void Structure::didReplacePropertySlow(PropertyOffset offset)
{
    firePropertyReplacementWatchpointSet(vm(), offset, "Property did get replaced");
}

void Structure::startWatchingInternalProperties(VM& vm)
{
    if (!isUncacheableDictionary()) {
        startWatchingPropertyForReplacements(vm, Identifiers::toStringAtom());
        startWatchingPropertyForReplacements(vm, Identifiers::valueOfAtom());
    }
    setDidWatchInternalProperties(true);
}

#if DUMP_PROPERTYMAP_STATS

PropertyTableStats* propertyTableStats = 0;

struct PropertyTableStatisticsExitLogger {
    PropertyTableStatisticsExitLogger();
    ~PropertyTableStatisticsExitLogger();
};

DEFINE_GLOBAL_FOR_LOGGING(PropertyTableStatisticsExitLogger, logger, { });

PropertyTableStatisticsExitLogger::PropertyTableStatisticsExitLogger()
{
    propertyTableStats = adoptPtr(new PropertyTableStats()).leakPtr();
}

PropertyTableStatisticsExitLogger::~PropertyTableStatisticsExitLogger()
{
    unsigned finds = propertyTableStats->numFinds;
    unsigned collisions = propertyTableStats->numCollisions;
    dataLogF("\nJSC::PropertyTable statistics for process %d\n\n", getCurrentProcessID());
    dataLogF("%d finds\n", finds);
    dataLogF("%d collisions (%.1f%%)\n", collisions, 100.0 * collisions / finds);
    dataLogF("%d lookups\n", propertyTableStats->numLookups.load());
    dataLogF("%d lookup probings\n", propertyTableStats->numLookupProbing.load());
    dataLogF("%d adds\n", propertyTableStats->numAdds.load());
    dataLogF("%d removes\n", propertyTableStats->numRemoves.load());
    dataLogF("%d rehashes\n", propertyTableStats->numRehashes.load());
    dataLogF("%d reinserts\n", propertyTableStats->numReinserts.load());
}

#endif

PropertyTable* Structure::copyPropertyTableForPinning(VM& vm)
{
    if (PropertyTable* table = propertyTableOrNull())
        return PropertyTable::clone(vm, *table);
    bool setPropertyTable = false;
    return materializePropertyTable(vm, setPropertyTable);
}

PropertyOffset Structure::getConcurrently(UniquedStringImpl* uid, unsigned& attributes)
{
    Vector<TransitionSnapshot, 8> transitions;
    Structure* tableStructure;
    PropertyTable* table;

    bool didFindStructure = findStructuresAndMapForMaterialization(transitions, tableStructure, table);

    for (auto& transition : transitions) {
        switch (transition.kind) {
        case TransitionKind::PropertyAddition:
        case TransitionKind::PropertyAttributeChange:
            break;
        case TransitionKind::PropertyDeletion:
            if (transition.propertyName == uid) {
                if (didFindStructure) {
                    assertIsHeld(tableStructure->m_lock); // Sadly Clang needs some help here.
                    tableStructure->m_lock.unlock();
                }
                return invalidOffset;
            }
            continue;
        case TransitionKind::SetBrand:
            continue;
        default:
            ASSERT_NOT_REACHED();
            break;
        }

        if (transition.propertyName == uid) {
            PropertyOffset result = transition.offset;
            attributes = transition.attributes;
            if (didFindStructure) {
                assertIsHeld(tableStructure->m_lock); // Sadly Clang needs some help here.
                tableStructure->m_lock.unlock();
            }
            return result;
        }
    }

    PropertyOffset result = invalidOffset;

    if (didFindStructure) {
        assertIsHeld(tableStructure->m_lock); // Sadly Clang needs some help here.
        // Because uid is UniquedStringImpl, it is guaranteed that the hash is already computed.
        // So we can use PropertyTable::get even from the concurrent compilers.
        // Even though taking a lock, all you can do is getting value from this table. We must not modify the table
        // from non mutator thread.
        auto [offset, entryAttributes] = table->get(uid);
        if (offset != invalidOffset) {
            result = offset;
            attributes = entryAttributes;
        }
        tableStructure->m_lock.unlock();
    }

    return result;
}

std::optional<PropertyOffset> Structure::getWithoutMaterializing(UniquedStringImpl* uid, unsigned& attributes) const
{
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread());
    attributes = 0;
    if (isCompiledStructure())
        return std::nullopt;
    if (m_seenProperties.ruleOut(CompactPtr<UniquedStringImpl>::encode(uid)))
        return invalidOffset;
    for (const Structure* current = this;;) {
        if (PropertyTable* table = current->propertyTableOrNull()) {
            PropertyOffset offset;
            std::tie(offset, attributes) = table->get(uid);
            return offset;
        }
        if (current->transitionPropertyName() == uid) {
            switch (current->transitionKind()) {
            case TransitionKind::PropertyAddition:
            case TransitionKind::PropertyAttributeChange:
                attributes = current->transitionPropertyAttributes();
                return current->transitionOffset();
            case TransitionKind::PropertyDeletion:
                return invalidOffset;
            default:
                return std::nullopt;
            }
        }
        const Structure* previous = current->previousID();
        if (!previous) {
            if (current->maxOffset() == invalidOffset)
                return invalidOffset;
            return std::nullopt;
        }
        current = previous;
    }
}

Vector<PropertyTableEntry> Structure::getPropertiesConcurrently()
{
    Vector<PropertyTableEntry> result;

    forEachPropertyConcurrently(
        [&] (const PropertyTableEntry& entry) -> bool {
            result.append(entry);
            return true;
        });
    
    return result;
}

PropertyOffset Structure::add(VM& vm, PropertyName propertyName, unsigned attributes)
{
    return add<ShouldPin::No>(
        vm, propertyName, attributes,
        [this, &vm] (const GCSafeConcurrentJSLocker&, PropertyOffset, PropertyOffset newMaxOffset) {
            setMaxOffset(vm, newMaxOffset);
        });
}

PropertyOffset Structure::remove(VM& vm, PropertyName propertyName)
{
    return remove<ShouldPin::No>(vm, propertyName, [this, &vm] (const GCSafeConcurrentJSLocker&, PropertyOffset, PropertyOffset newMaxOffset) {
        setMaxOffset(vm, newMaxOffset);
    });
}

PropertyOffset Structure::attributeChange(VM& vm, PropertyName propertyName, unsigned attributes)
{
    return attributeChange<ShouldPin::No>(
        vm, propertyName, attributes,
        [this, &vm] (const GCSafeConcurrentJSLocker&, PropertyOffset, PropertyOffset newMaxOffset) {
            setMaxOffset(vm, newMaxOffset);
        });
}

void Structure::getPropertyNamesFromStructure(VM& vm, PropertyNameArrayBuilder& propertyNames, DontEnumPropertiesMode mode)
{
    PropertyTable* table = ensurePropertyTableIfNotEmpty(vm);
    if (!table)
        return;
    
    bool knownUnique = propertyNames.canAddKnownUniqueForStructure();
    bool foundSymbol = false;

    auto checkDontEnumAndAdd = [&](const auto& entry) {
        if (mode == DontEnumPropertiesMode::Include || !(entry.attributes() & PropertyAttribute::DontEnum)) {
            if (knownUnique)
                propertyNames.addUnchecked(entry.key());
            else
                propertyNames.add(entry.key());
        }
    };
    
    table->forEachProperty([&](const auto& entry) {
        ASSERT(!isQuickPropertyAccessAllowedForEnumeration() || !(entry.attributes() & PropertyAttribute::DontEnum));
        ASSERT(!isQuickPropertyAccessAllowedForEnumeration() || !entry.key()->isSymbol());
        if (entry.key()->isSymbol()) {
            foundSymbol = true;
            if (propertyNames.propertyNameMode() != PropertyNameMode::Symbols)
                return IterationStatus::Continue;
        }
        checkDontEnumAndAdd(entry);
        return IterationStatus::Continue;
    });

    if (foundSymbol && propertyNames.propertyNameMode() == PropertyNameMode::StringsAndSymbols) {
        // To ensure the order defined in the spec, we append symbols at the last elements of keys.
        // https://tc39.es/ecma262/#sec-ordinaryownpropertykeys
        table->forEachProperty([&](const auto& entry) {
            if (entry.key()->isSymbol())
                checkDontEnumAndAdd(entry);
            return IterationStatus::Continue;
        });
    }
}

StructureFireDetail::StructureFireDetail(ClangVTableWorkaroundTag)
    : m_structure(nullptr)
{
}

void StructureFireDetail::dump(PrintStream& out) const
{
    out.print("Structure transition from ", *m_structure);
}

void Structure::didTransitionFromThisStructureWithoutFiringWatchpoint() const
{
    // If the structure is being watched, and this is the kind of structure that the DFG would
    // like to watch, then make sure to note for all future versions of this structure that it's
    // unwise to watch it.
    if (m_transitionWatchpointSet.isBeingWatched())
        const_cast<Structure*>(this)->setTransitionWatchpointIsLikelyToBeFired(true);
}

void Structure::fireStructureTransitionWatchpoint(DeferredStructureTransitionWatchpointFire* deferred) const
{
    if (deferred) {
        ASSERT(deferred->structure() == this);
        m_transitionWatchpointSet.fireAll(vm(), deferred);
    } else
        m_transitionWatchpointSet.fireAll(vm(), StructureFireDetail(this));
}

void Structure::didTransitionFromThisStructure(DeferredStructureTransitionWatchpointFire* deferred) const
{
    didTransitionFromThisStructureWithoutFiringWatchpoint();
    fireStructureTransitionWatchpoint(deferred);
}

template<typename Visitor>
void Structure::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    Structure* thisObject = uncheckedDowncast<Structure>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());

    Base::visitChildren(thisObject, visitor);
    visitFields(thisObject, visitor);

    switch (thisObject->variant()) {
    case StructureVariant::Normal:
        break;
    case StructureVariant::Branded:
        BrandedStructure::visitAdditionalChildren(cell, visitor);
        break;
    case StructureVariant::WebAssemblyGC:
#if ENABLE(WEBASSEMBLY)
        WebAssemblyGCStructure::visitAdditionalChildren(cell, visitor);
        break;
#endif
    case StructureVariant::Compiled:
#if ENABLE(AOT)
        AOT::CompiledStructure::visitAdditionalChildren(cell, visitor);
        break;
#endif
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
}

DEFINE_VISIT_CHILDREN(Structure);

template<typename Visitor>
ALWAYS_INLINE bool Structure::isCheapDuringGC(Visitor& visitor)
{
    // FIXME: We could make this even safer by returning false if this structure's property table
    // has any large property names.
    // https://bugs.webkit.org/show_bug.cgi?id=157334
    
    return (!m_realm || visitor.isMarked(m_realm.get()))
        && (hasPolyProto() || !storedPrototypeObject() || visitor.isMarked(storedPrototypeObject()));
}

template<typename Visitor>
bool Structure::markIfCheap(Visitor& visitor)
{
    if (!isCheapDuringGC(visitor))
        return visitor.isMarked(this);

    visitor.appendUnbarriered(this);
    return true;
}

template bool Structure::markIfCheap(AbstractSlotVisitor&);
template bool Structure::markIfCheap(SlotVisitor&);

Ref<StructureShape> Structure::toStructureShape(JSValue value, bool& sawPolyProtoStructure)
{
    Ref<StructureShape> baseShape = StructureShape::create();
    RefPtr<StructureShape> curShape = baseShape.ptr();
    Structure* curStructure = this;
    JSValue curValue = value;
    sawPolyProtoStructure = false;
    while (curStructure) {
        sawPolyProtoStructure |= curStructure->hasPolyProto();
        curStructure->forEachPropertyConcurrently(
            [&] (const PropertyTableEntry& entry) -> bool {
                if (!PropertyName(entry.key()).isPrivateName())
                    curShape->addProperty(*entry.key());
                return true;
            });

        if (JSObject* curObject = curValue.getObject())
            curShape->setConstructorName(JSObject::calculatedClassName(curObject));
        else
            curShape->setConstructorName(curStructure->classInfoForCells()->className);

        if (curStructure->isDictionary())
            curShape->enterDictionaryMode();

        curShape->markAsFinal();

        if (!curValue.isObject())
            break;

        JSObject* object = asObject(curValue);
        JSObject* prototypeObject = object->structure()->storedPrototypeObject(object);
        if (!prototypeObject)
            break;

        auto newShape = StructureShape::create();
        curShape->setProto(newShape.copyRef());
        curShape = WTF::move(newShape);
        curValue = prototypeObject;
        curStructure = prototypeObject->structure();
    }
    
    return baseShape;
}

void Structure::dump(PrintStream& out) const
{
    auto* structureID = reinterpret_cast<void*>(id().bits());
    out.print(RawPointer(this), ":[", RawPointer(structureID),
        "/", (uint32_t)(reinterpret_cast<uintptr_t>(structureID)), ", ",
        classInfoForCells()->className, ", (", inlineSize(), "/", inlineCapacity(), ", ",
        outOfLineSize(), "/", outOfLineCapacity(), "){");

    CommaPrinter comma;
    
    const_cast<Structure*>(this)->forEachPropertyConcurrently(
        [&] (const PropertyTableEntry& entry) -> bool {
            out.print(comma, entry.key(), ":"_s, static_cast<int>(entry.offset()));
            return true;
        });

    out.print("}, "_s, IndexingTypeDump(indexingMode()));

    out.print(", "_s, TransitionKindDump(transitionKind()));

    if (hasPolyProto())
        out.print(", PolyProto offset:"_s, knownPolyProtoOffset);
    else if (m_prototype.get().isCell())
        out.print(", Proto:"_s, RawPointer(m_prototype.get().asCell()));

    switch (dictionaryKind()) {
    case NoneDictionaryKind:
        if (hasBeenDictionary())
            out.print(", Has been dictionary"_s);
        break;
    case CachedDictionaryKind:
        out.print(", Dictionary"_s);
        break;
    case UncachedDictionaryKind:
        out.print(", UncacheableDictionary"_s);
        break;
    }

    if (transitionWatchpointSetIsStillValid())
        out.print(", Leaf"_s);
    else if (transitionWatchpointIsLikelyToBeFired())
        out.print(", Shady leaf"_s);
    
    if (transitionWatchpointSet().isBeingWatched())
        out.print(" (Watched)"_s);

    out.print("]"_s);
}

void Structure::dumpInContext(PrintStream& out, DumpContext* context) const
{
    if (context)
        context->structures.dumpBrief(this, out);
    else
        dump(out);
}

void Structure::dumpBrief(PrintStream& out, const ASCIICString& string) const
{
    out.print("%", string, ":", classInfoForCells()->className);
    if (indexingType() & IndexingShapeMask)
        out.print(",", IndexingTypeDump(indexingType()));
}

void Structure::dumpContextHeader(PrintStream& out)
{
    out.print("Structures:");
}

bool ClassInfo::hasStaticPropertyWithAnyOfAttributes(uint8_t attributes) const
{
    for (const ClassInfo* ci = this; ci; ci = ci->parentClass) {
        if (const HashTable* table = ci->staticPropHashTable) {
            if (table->seenPropertyAttributes & attributes)
                return true;
        }
    }
    return false;
}

bool ClassInfo::hasStaticProperty(PropertyName propertyName) const
{
    for (const ClassInfo* ci = this; ci; ci = ci->parentClass) {
        if (const HashTable* table = ci->staticPropHashTable) {
            auto* entry = table->entry(propertyName);
            if (entry)
                return true;
        }
    }
    return false;
}

void Structure::setCachedPropertyNameEnumerator(VM& vm, JSPropertyNameEnumerator* enumerator, StructureChain* chain)
{
    ASSERT(typeInfo().isObject());
    ASSERT(!isDictionary());
    if (!hasRareData())
        allocateRareData(vm);
    ASSERT(chain == m_cachedPrototypeChain.get());
    rareData()->setCachedPropertyNameEnumerator(vm, this, enumerator, chain);
}

JSPropertyNameEnumerator* Structure::cachedPropertyNameEnumerator() const
{
    if (!hasRareData())
        return nullptr;
    return rareData()->cachedPropertyNameEnumerator();
}

uintptr_t Structure::cachedPropertyNameEnumeratorAndFlag() const
{
    if (!hasRareData())
        return 0;
    return rareData()->cachedPropertyNameEnumeratorAndFlag();
}

bool Structure::canCachePropertyNameEnumerator(VM&) const
{
    if (!this->canCacheOwnPropertyNames())
        return false;

    StructureChain* structureChain = m_cachedPrototypeChain.get();
    ASSERT(structureChain);
    StructureID* currentStructureID = structureChain->head();
    while (true) {
        StructureID structureID = *currentStructureID;
        if (!structureID)
            return true;
        Structure* structure = structureID.decode();
        if (!structure->canCacheOwnPropertyNames())
            return false;
        currentStructureID++;
    }

    ASSERT_NOT_REACHED();
    return true;
}
    
bool Structure::canAccessPropertiesQuicklyForEnumeration() const
{
    if (!isQuickPropertyAccessAllowedForEnumeration())
        return false;
    if (hasAnyKindOfGetterSetterProperties())
        return false;
    if (isUncacheableDictionary())
        return false;
    if (typeInfo().overridesGetOwnPropertyNames())
        return false;
    return true;
}

auto Structure::findPropertyHashEntry(PropertyName propertyName) const -> std::optional<PropertyHashEntry>
{
    for (const ClassInfo* info = classInfoForCells(); info; info = info->parentClass) {
        if (const HashTable* propHashTable = info->staticPropHashTable) {
            if (const HashTableValue* entry = propHashTable->entry(propertyName))
                return PropertyHashEntry { propHashTable, entry };
        }
    }
    return std::nullopt;
}

Structure* Structure::setBrandTransitionFromExistingStructureImpl(Structure* structure, UniquedStringImpl* brandID)
{
    ASSERT(structure->isObject());

    if (structure->hasBeenDictionary())
        return nullptr;

    if (Structure* existingTransition = structure->m_transitionTable.get(brandID, 0, TransitionKind::SetBrand))
        return existingTransition;

    return nullptr;
}

Structure* Structure::setBrandTransitionFromExistingStructureConcurrently(Structure* structure, UniquedStringImpl* brandID)
{
    ConcurrentJSLocker locker(structure->m_lock);
    return setBrandTransitionFromExistingStructureImpl(structure, brandID);
}

Structure* Structure::setBrandTransition(VM& vm, Structure* structure, Symbol* brand, DeferredStructureTransitionWatchpointFire* deferred)
{
    Structure* existingTransition = setBrandTransitionFromExistingStructureImpl(structure, &brand->uid());
    if (existingTransition) 
        return existingTransition;

    Structure* transition = BrandedStructure::create(vm, structure, &brand->uid(), deferred);
    transition->setTransitionKind(TransitionKind::SetBrand);

    transition->m_cachedPrototypeChain.setMayBeNull(vm, transition, structure->m_cachedPrototypeChain.get());
    transition->m_blob.setIndexingModeIncludingHistory(structure->indexingModeIncludingHistory());
    transition->inheritPristineBits(vm, structure);
    transition->m_transitionPropertyName = &brand->uid();
    transition->setTransitionPropertyAttributes(0);
    transition->setPropertyTable(vm, structure->takePropertyTableOrCloneIfPinned(vm));
    transition->setMaxOffset(vm, structure->maxOffset());
    WTF::storeStoreFence();
    checkOffset(transition->maxOffset(), transition->inlineCapacity());

    if (structure->isDictionary()) {
        PropertyTable* table = transition->ensurePropertyTable(vm);
        transition->pin(Locker { transition->m_lock }, vm, table);
    } else {
        Locker locker { structure->m_lock };
        structure->m_transitionTable.add(vm, structure, transition);
    }

    transition->checkOffsetConsistency();
    return transition;
}

void DeferredStructureTransitionWatchpointFire::fireAllSlow()
{
    StructureFireDetail detail(m_structure);
    watchpointsToFire().fireAll(m_vm, detail);
}

void Structure::reconcileWeakReferencesAtGCEnd(VM& vm, CollectionScope collectionScope)
{
    m_transitionTable.reconcileWeakReferencesAtGCEnd(vm, collectionScope);

    if (!Options::runsCompiledImage()) [[likely]]
        return;
    PropertyTable* table = propertyTableOrNull();
    if (!table || !canDropTransitionChain())
        return;
    ConcurrentJSLocker locker(m_lock);
    if (!dropTransitionChain(locker, vm, table))
        m_propertyTableUnsafe.clear();
}

void dumpTransitionKind(PrintStream& out, TransitionKind kind)
{
    const char* kindName;
    switch (kind) {
    case TransitionKind::Unknown:
        kindName = "Unknown";
        break;
    case TransitionKind::PropertyAddition:
        kindName = "PropertyAddition";
        break;
    case TransitionKind::PropertyDeletion:
        kindName = "PropertyDeletion";
        break;
    case TransitionKind::PropertyAttributeChange:
        kindName = "PropertyAttributeChange";
        break;
    case TransitionKind::AllocateUndecided:
        kindName = "AllocateUndecided";
        break;
    case TransitionKind::AllocateInt32:
        kindName = "AllocateInt32";
        break;
    case TransitionKind::AllocateDouble:
        kindName = "AllocateDouble";
        break;
    case TransitionKind::AllocateContiguous:
        kindName = "AllocateContiguous";
        break;
    case TransitionKind::AllocateArrayStorage:
        kindName = "AllocateArrayStorage";
        break;
    case TransitionKind::AllocateSlowPutArrayStorage:
        kindName = "AllocateSlowPutArrayStorage";
        break;
    case TransitionKind::SwitchToSlowPutArrayStorage:
        kindName = "SwitchToSlowPutArrayStorage";
        break;
    case TransitionKind::AddIndexedAccessors:
        kindName = "AddIndexedAccessors";
        break;
    case TransitionKind::PreventExtensions:
        kindName = "PreventExtensions";
        break;
    case TransitionKind::Seal:
        kindName = "Seal";
        break;
    case TransitionKind::Freeze:
        kindName = "Freeze";
        break;
    case TransitionKind::BecomePrototype:
        kindName = "BecomePrototype";
        break;
    case TransitionKind::ChangePrototype:
        kindName = "ChangePrototype";
        break;
    case TransitionKind::SetBrand:
        kindName = "SetBrand";
        break;
    case TransitionKind::MakePropertiesImmutable:
        kindName = "MakePropertiesImmutable";
        break;
    case TransitionKind::MakeListedPropertiesImmutable:
        kindName = "MakeListedPropertiesImmutable";
        break;
    case TransitionKind::FreezeElementsInPlace:
        kindName = "FreezeElementsInPlace";
        break;
    case TransitionKind::PropertyRunAddition:
        kindName = "PropertyRunAddition";
        break;
    case TransitionKind::AllocateElementsStartOffset:
        kindName = "AllocateElementsStartOffset";
        break;
    }

    out.print(kindName);
}

void Structure::checkOffsetConsistency() const
{
    if (auto* propertyTable = propertyTableOrNull())
        checkOffsetConsistency(propertyTable, [] { });
    else
        ASSERT(!isPinnedPropertyTable());
}

#if ASSERT_ENABLED
void Structure::checkConsistency()
{
    checkOffsetConsistency();
    ASSERT(!hasFrozenElementsInPlace() || (isCopyOnWrite(indexingMode()) && hasImmutableProperties()));
}
#endif

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
