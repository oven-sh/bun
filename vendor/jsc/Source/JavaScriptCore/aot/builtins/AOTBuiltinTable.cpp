/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTBuiltinTable.h"

#if ENABLE(AOT)

#include "AOTBuiltinNameSlots.h"
#include "AOTCheckedSpan.h"
#include "AOTInliningAcrossFiles.h"
#include "AOTRemovableFeature.h"
#include "AOTVector.h"
#include "BuiltinNames.h"
#include "IdentifierInlines.h"
#include "VM.h"
#include <algorithm>
#include <atomic>
#include <mutex>
#include <utility>
#include <wtf/ASCIICType.h>
#include <wtf/HashMap.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/CString.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <wtf/text/SymbolImpl.h>
#include <wtf/text/SymbolRegistry.h>

namespace JSC { namespace AOT {

template<auto array>
static ALWAYS_INLINE void letArrayLeaveWithCompiler()
{
    recordRemovableTableEntry<builtinTableData, RemovableFeature::ImageCompiler, RemovedFeatureStub::Abort, array>();
}

template<typename T>
static ALWAYS_INLINE std::span<const T> keptByThisReader(std::span<const T> listed, const T* array)
{
#if COMPILER(CLANG)
    __asm__ volatile("" : : "r"(array));
#else
    UNUSED_PARAM(array);
#endif
    return listed;
}

static ALWAYS_INLINE BuiltinTexts keptByThisReader(BuiltinTexts listed, const BuiltinClassTokenStorage& storage)
{
#if COMPILER(CLANG)
    __asm__ volatile("" : : "r"(&storage));
#else
    UNUSED_PARAM(storage);
#endif
    return listed;
}

const BuiltinTable& BuiltinTable::singleton()
{
    letArrayLeaveWithCompiler<&builtinTableOverloads>();
    letArrayLeaveWithCompiler<&builtinTableDispatches>();
    letArrayLeaveWithCompiler<&builtinTableDispatchNodes>();
    letArrayLeaveWithCompiler<&builtinTableTypes>();
    letArrayLeaveWithCompiler<&builtinTableFeatureUses>();
    letArrayLeaveWithCompiler<&builtinTableModuleLoads>();
    letArrayLeaveWithCompiler<&builtinTableCalledFunctions>();
    letArrayLeaveWithCompiler<&builtinTableStartupCalledFunctions>();
    letArrayLeaveWithCompiler<&builtinTableHostObjects>();
    letArrayLeaveWithCompiler<&builtinTableForms>();
    letArrayLeaveWithCompiler<&builtinTableClassTokens>();
    letArrayLeaveWithCompiler<&builtinTableClassesByMemberName>();
    static constinit const BuiltinTable table(builtinTableData);
    return table;
}

template<typename Record, typename Key>
static ALWAYS_INLINE auto findPlace(std::span<const Record> records, Key Record::* member, Key key)
{
    size_t length = records.size();
    if (!length)
        return records.end();
    auto place = records.begin();
    while (length > 1) {
        size_t half = length / 2;
        place += place[half - 1].*member < key ? half : 0;
        length -= half;
    }
    return (*place).*member != key ? records.end() : place;
}

template<typename Record, typename Key>
static std::optional<size_t> findPosition(std::span<const Record> records, Key Record::* member, Key key)
{
    auto place = findPlace(records, member, key);
    if (place == records.end())
        return std::nullopt;
    return static_cast<size_t>(place - records.begin());
}

template<typename Record, typename Key>
static const Record* findRecord(std::span<const Record> records, Key Record::* member, Key key)
{
    auto place = findPlace(records, member, key);
    return place != records.end() ? &*place : nullptr;
}

template<typename Record>
static std::span<const Record> findRecords(std::span<const Record> records, BuiltinID builtin)
{
    auto found = std::ranges::equal_range(records, builtin, { }, &Record::builtin);
    return records.subspan(found.begin() - records.begin(), found.size());
}

template<typename Record>
class RecordsByBuiltin {
public:
    std::span<const Record> find(std::span<const Record> records, size_t builtinCount, BuiltinID builtin)
    {
        const Starts* starts = m_starts.load(std::memory_order_acquire);
        if (!starts) [[unlikely]]
            starts = &create(records, builtinCount);
        if (starts->records != records.data() || starts->recordCount != records.size() || starts->list.size() != builtinCount + 1 || builtin.index() >= builtinCount) [[unlikely]]
            return findRecords(records, builtin);
        uint32_t start = starts->list[builtin.index()];
        return records.subspan(start, starts->list[builtin.index() + 1] - start);
    }

private:
    struct Starts {
        const Record* records;
        size_t recordCount;
        Vector<uint32_t> list;
    };

    NEVER_INLINE const Starts& create(std::span<const Record> records, size_t builtinCount)
    {
        Locker locker { m_lock };
        if (const Starts* starts = m_starts.load(std::memory_order_relaxed))
            return *starts;
        auto* starts = new Starts { records.data(), records.size(), Vector<uint32_t>(FillWith { }, builtinCount + 1, 0) };
        for (const Record& record : records)
            ++starts->list[record.builtin.index() + 1];
        for (size_t index = 1; index <= builtinCount; ++index)
            starts->list[index] += starts->list[index - 1];
        m_starts.store(starts, std::memory_order_release);
        return *starts;
    }

    std::atomic<const Starts*> m_starts { nullptr };
    Lock m_lock;
};

bool BuiltinTable::contains(RuntimeFunctionID id) const
{
    return !!findRecord(m_data.runtime.functions, &RuntimeFunctionData::id, id);
}

static std::atomic<const BuiltinOverload*> unpackedOverloads;

static NEVER_INLINE const BuiltinOverload* unpackOverloads(std::span<const BuiltinPackedOverload> packedOverloads)
{
    static Lock lock;
    Locker locker { lock };
    if (const BuiltinOverload* overloads = unpackedOverloads.load(std::memory_order_relaxed))
        return overloads;
    auto* overloads = static_cast<BuiltinOverload*>(StorageMalloc::malloc(packedOverloads.size() * sizeof(BuiltinOverload)));
    for (size_t index = 0; index < packedOverloads.size(); ++index) {
        const BuiltinPackedOverload& packed = packedOverloads[index];
        new (NotNull, &overloads[index]) BuiltinOverload {
            .builtin = packed.builtin,
            .mode = packed.mode,
            .flags = packed.flags,
            .receiver = packed.receiver,
            .parameters = packed.parameters,
            .result = builtinTableResultsOfOverloads[packed.result],
            .effects = builtinTableEffectsOfOverloads[packed.effects],
            .flow = builtinTableFlowsOfOverloads[packed.flow],
            .code = builtinTableCodeOfOverloads[packed.code],
        };
    }
    unpackedOverloads.store(overloads, std::memory_order_release);
    return overloads;
}

static ALWAYS_INLINE std::span<const BuiltinOverload> unpacked(std::span<const BuiltinPackedOverload> packedOverloads)
{
    ASSERT(packedOverloads.data() == builtinTableOverloads);
    const BuiltinOverload* overloads = unpackedOverloads.load(std::memory_order_acquire);
    if (!overloads) [[unlikely]]
        overloads = unpackOverloads(packedOverloads);
    return unsafeMakeSpan(overloads, packedOverloads.size());
}

const BuiltinOverload& BuiltinTable::at(BuiltinOverloadID id) const
{
    return checkedAt(unpacked(keptByThisReader(m_data.overloads, builtinTableOverloads)), id.index());
}

const BuiltinSlot& BuiltinTable::at(BuiltinSlotID id) const
{
    return checkedAt(m_data.slots, id.index());
}

const BuiltinLayout& BuiltinTable::at(BuiltinLayoutID id) const
{
    return checkedAt(m_data.layouts, id.index());
}

const BuiltinType& BuiltinTable::at(BuiltinTypeID id) const
{
    return checkedAt(keptByThisReader(m_data.types, builtinTableTypes), id.index());
}

const BuiltinDispatchNode& BuiltinTable::at(BuiltinDispatchNodeID id) const
{
    return checkedAt(keptByThisReader(m_data.dispatchNodes, builtinTableDispatchNodes), id.index());
}

const RuntimeModuleData& BuiltinTable::at(RuntimeModuleID id) const
{
    return checkedAt(m_data.runtime.modules, id.index());
}

const BuiltinRealmStructure& BuiltinTable::at(RealmStructureID id) const
{
    return checkedAt(m_data.runtime.realmStructures, id.index());
}

const RuntimeFunctionData& BuiltinTable::at(RuntimeFunctionID id) const
{
    const RuntimeFunctionData* found = findRecord(m_data.runtime.functions, &RuntimeFunctionData::id, id);
    RELEASE_ASSERT(found);
    return *found;
}

std::span<const BuiltinOverload> BuiltinTable::overloadsOf(BuiltinID id) const
{
    const Builtin& builtin = at(id);
    if (!builtin.overloadCount)
        return { };
    return unpacked(keptByThisReader(m_data.overloads, builtinTableOverloads)).subspan(builtin.firstOverload.index(), builtin.overloadCount);
}

BuiltinTableIDRange<BuiltinOverloadID> BuiltinTable::overloadIDsOf(BuiltinID id) const
{
    const Builtin& builtin = at(id);
    return { builtin.firstOverload, builtin.overloadCount };
}

std::span<const BuiltinOverloadSummary> BuiltinTable::overloadSummariesOf(BuiltinID id) const
{
    const Builtin& builtin = at(id);
    if (!builtin.overloadCount)
        return { };
    std::span<const BuiltinOverloadSummary> summaries = m_data.attachments.overloadSummaries;
    RELEASE_ASSERT(summaries.size() == m_data.overloads.size());
    return summaries.subspan(builtin.firstOverload.index(), builtin.overloadCount);
}

const BuiltinOverloadSummary& BuiltinTable::summaryOf(BuiltinOverloadID id) const
{
    return checkedAt(m_data.attachments.overloadSummaries, id.index());
}

std::optional<BuiltinDispatchTarget> BuiltinTable::dispatchOf(BuiltinID id, BuiltinCallMode mode) const
{
    static constinit RecordsByBuiltin<BuiltinDispatch> dispatchesByBuiltin;
    std::span<const BuiltinDispatch> dispatches = dispatchesByBuiltin.find(keptByThisReader(m_data.dispatches, builtinTableDispatches), m_data.builtins.size(), id);
    auto found = std::ranges::find(dispatches, mode, &BuiltinDispatch::mode);
    if (found == dispatches.end())
        return std::nullopt;
    return found->root;
}

const BuiltinParameter* BuiltinTable::parameterFor(const BuiltinOverload& overload, BuiltinOperand position) const
{
    if (position.isReceiver())
        return overload.receiver;
    unsigned argumentIndex = position.argumentIndex();
    auto found = std::ranges::find_if(overload.parameters, [&](const BuiltinParameter& parameter) {
        return parameter.operand.coversArgument(argumentIndex);
    });
    return found == overload.parameters.end() ? nullptr : &*found;
}

BuiltinTableIDRange<BuiltinID> BuiltinTable::membersOf(BuiltinID holder) const
{
    const Builtin& object = at(holder);
    return { object.firstMember, object.memberCount };
}

std::span<const Builtin> BuiltinTable::memberEntriesOf(BuiltinID holder) const
{
    const Builtin& object = at(holder);
    if (!object.memberCount)
        return { };
    return m_data.builtins.subspan(object.firstMember.index(), object.memberCount);
}

BuiltinID BuiltinTable::findOwnMember(BuiltinID holder, BuiltinName name) const
{
    const Builtin& object = at(holder);
    if (holder == Builtins::GlobalThis && name == object.name)
        return holder;
    if (!object.memberCount)
        return { };
    auto members = m_data.builtins.subspan(object.firstMember.index(), object.memberCount);
    std::optional<size_t> position = findPosition(members, &Builtin::name, name);
    if (!position || members[*position].flags.contains(BuiltinFlag::IsDefaultExport))
        return { };
    if (!members[*position].platforms.contains(targetOfThisBuild().platform))
        return { };
    return membersOf(holder).at(static_cast<uint32_t>(*position));
}

BuiltinMemberLookup BuiltinTable::findMember(BuiltinID holder, BuiltinName name) const
{
    using Outcome = BuiltinMemberLookup::Outcome;
    BuiltinID object = canonicalID(holder);
    while (true) {
        if (BuiltinID member = findOwnMember(object, name))
            return { .outcome = Outcome::Found, .member = member, .holder = object };
        const Builtin& data = at(object);
        if (!data.flags.contains(BuiltinFlag::ListsAllMembers))
            return { .outcome = Outcome::Unknown };
        switch (data.prototypeLink) {
        case BuiltinPrototypeLink::Unknown:
            return { .outcome = Outcome::Unknown };
        case BuiltinPrototypeLink::Null:
            return { .outcome = Outcome::Absent };
        case BuiltinPrototypeLink::Builtin:
            object = canonicalID(data.inheritsFrom);
            break;
        }
    }
}

bool BuiltinTable::hasLockedPrototypeChain(BuiltinClassID builtinClass) const
{
    if (std::optional<bool> kept = answerKeptAbout(builtinClass, AnswerAboutBuiltinClass::HasLockedPrototypeChain))
        return *kept;
    return everyLinkOfPrototypeChainIsLocked(builtinClass);
}

bool BuiltinTable::everyLinkOfPrototypeChainIsLocked(BuiltinClassID builtinClass) const
{
    if (!at(builtinClass).prototype)
        return false;
    BuiltinID holder = canonicalID(at(builtinClass).prototype);
    while (true) {
        if (!hasLockedPrototypeLink(holder))
            return false;
        const Builtin& object = at(holder);
        switch (object.prototypeLink) {
        case BuiltinPrototypeLink::Unknown:
            return false;
        case BuiltinPrototypeLink::Null:
            return true;
        case BuiltinPrototypeLink::Builtin:
            holder = canonicalID(object.inheritsFrom);
            break;
        }
    }
}

bool BuiltinTable::mayHavePristineInstances(BuiltinClassID builtinClass) const
{
    const BuiltinClass& instanceClass = at(builtinClass);
    return !instanceClass.isPrimitiveWrapper && !instanceClass.isNeverPristine && hasLockedPrototypeChain(builtinClass);
}

bool BuiltinTable::isRedefinedBelow(BuiltinClassID builtinClass, BuiltinName name) const
{
    if (!answerKeptAbout(builtinClass, AnswerAboutBuiltinClass::HasClassBelowThatMayHavePristineInstances).value_or(true))
        return false;
    return std::ranges::any_of(classesWithInstanceMember(name), [&](BuiltinClassID other) {
        return other != builtinClass && isSameOrSubclassOf(other, builtinClass) && mayHavePristineInstances(other);
    });
}

BuiltinMemberLookup BuiltinTable::findForInstance(BuiltinClassID builtinClass, BuiltinName name) const
{
    if (isRedefinedBelow(builtinClass, name))
        return { .outcome = BuiltinMemberLookup::Outcome::Unknown };
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        if (BuiltinID prototype = at(current).prototype)
            return findMember(prototype, name);
    }
    return { .outcome = BuiltinMemberLookup::Outcome::Unknown };
}

BuiltinID BuiltinTable::findOwnPropertyOfInstances(BuiltinClassID builtinClass, BuiltinName name) const
{
    BuiltinID member = findForInstance(builtinClass, name).member;
    if (!member || !at(member).flags.contains(BuiltinFlag::IsOwnPropertyOfInstances))
        return { };
    return canonicalID(member);
}

bool BuiltinTable::exposesOnlyDescribedObjects(BuiltinID builtin) const
{
    for (BuiltinID current = builtin; current; current = at(current).holder) {
        BuiltinKind kind = at(current).kind;
        bool standsForWhatLiesBelow = kind == BuiltinKind::Constructor || kind == BuiltinKind::Prototype;
        if (has(BuiltinMark::ExposesOnlyDescribedObjects, current) && (current == builtin || standsForWhatLiesBelow))
            return true;
    }
    return false;
}

bool BuiltinTable::ignoresReceiver(BuiltinID builtin) const
{
    std::span<const BuiltinOverload> rows = overloadsOf(canonicalID(builtin));
    bool noRowSpeaksOfIt = !rows.empty() && std::ranges::all_of(rows, [](const BuiltinOverload& row) {
        return !row.isUndeclared() && !row.receiver;
    });
    return noRowSpeaksOfIt && std::ranges::all_of(overloadSummariesOf(canonicalID(builtin)), [](const BuiltinOverloadSummary& overload) {
        return overload.callee == BuiltinCallee::HostFunction || overload.callee == BuiltinCallee::InternalFunction;
    });
}

bool BuiltinTable::ignoresArgument(BuiltinID builtin, unsigned argument) const
{
    BuiltinID canonical = canonicalID(builtin);
    if (at(canonical).origin != BuiltinOrigin::Engine || argument > BuiltinOperand::maxArgumentIndex)
        return false;
    std::span<const BuiltinOverload> rows = overloadsOf(canonical);
    bool noRowSpeaksOfIt = !rows.empty() && std::ranges::all_of(rows, [&](const BuiltinOverload& row) {
        return !row.isUndeclared() && !parameterFor(row, BuiltinOperand::argument(argument));
    });
    return noRowSpeaksOfIt && std::ranges::all_of(overloadSummariesOf(canonical), [](const BuiltinOverloadSummary& overload) {
        bool isCodeInLineAlone = overload.kind == BuiltinImplementationKind::Inline && !overload.hasOtherwise;
        return isCodeInLineAlone || overload.callee == BuiltinCallee::HostFunction || overload.callee == BuiltinCallee::InternalFunction;
    });
}

bool BuiltinTable::mayDefineOnNewInstances(BuiltinClassID builtinClass, BuiltinName name) const
{
    if (listsOwnPropertiesOfNewInstances(builtinClass))
        return false;
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        const BuiltinClass& entry = at(current);
        if (!entry.listsNamesDefinedOnNewInstances)
            return true;
        if (name && std::ranges::binary_search(entry.namesDefinedOnNewInstances, name))
            return true;
    }
    return false;
}

bool BuiltinTable::newInstancesHaveNoOwnNames(BuiltinClassID builtinClass) const
{
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        if (!at(current).listsNamesDefinedOnNewInstances || !at(current).namesDefinedOnNewInstances.empty())
            return false;
    }
    return builtinClass && mayHavePristineInstances(builtinClass);
}

bool BuiltinTable::definesCharactersOnNewInstances(BuiltinClassID builtinClass) const
{
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        if (at(current).definesCharactersOnNewInstances)
            return true;
    }
    return false;
}

bool BuiltinTable::listsOwnPropertiesOfNewInstances(BuiltinClassID builtinClass) const
{
    BuiltinID constructor = at(builtinClass).constructor;
    if (!constructor)
        return false;

    bool hasSignature = false;
    for (const BuiltinOverload& overload : overloadsOf(constructor)) {
        if (overload.mode != BuiltinCallMode::Construct)
            continue;
        if (overload.isUndeclared() || at(overload.result.type).freshness == BuiltinFreshness::Unaliased)
            return false;
        hasSignature = true;
    }
    return hasSignature;
}

std::span<const BuiltinClassID> BuiltinTable::classesWithInstanceMember(BuiltinName name) const
{
    const BuiltinNameClasses* found = findRecord(keptByThisReader(m_data.names.classesByMemberName, builtinTableClassesByMemberName), &BuiltinNameClasses::name, name);
    if (!found)
        return { };
    return found->classes;
}

BuiltinClassID BuiltinTable::receiverClassOf(BuiltinID id) const
{
    BuiltinID holder = at(id).holder;
    if (!holder || at(holder).kind != BuiltinKind::Prototype)
        return { };
    return at(holder).instanceClass;
}

bool BuiltinTable::isObjectOfClass(BuiltinID canonical) const
{
    const Builtin& entry = at(canonical);
    if (entry.kind == BuiltinKind::Function || entry.kind == BuiltinKind::Method)
        return true;
    return entry.instanceClass && (entry.kind == BuiltinKind::Constructor || entry.kind == BuiltinKind::Prototype);
}

bool BuiltinTable::isSameOrSubclassOf(BuiltinClassID builtinClass, BuiltinClassID ancestor) const
{
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        if (current == ancestor)
            return true;
    }
    return false;
}

bool BuiltinTable::hasClassBelow(BuiltinClassID builtinClass) const
{
    if (std::optional<bool> kept = answerKeptAbout(builtinClass, AnswerAboutBuiltinClass::HasClassBelow))
        return *kept;
    return std::ranges::any_of(m_data.classes, [&](const BuiltinClass& other) {
        return other.parent && isSameOrSubclassOf(other.parent, builtinClass);
    });
}

TypedArrayType BuiltinTable::typedArrayTypeOf(BuiltinClassID builtinClass) const
{
    if (!builtinClass || !isTypedArrayType(at(builtinClass).type))
        return NotTypedArray;
    return JSC::typedArrayType(at(builtinClass).type);
}

BuiltinClassID BuiltinTable::typedArrayClassOf(BuiltinClassID builtinClass) const
{
    TypedArrayType type = typedArrayTypeOf(builtinClass);
    if (type == NotTypedArray)
        return { };
    BuiltinClassID highest = builtinClass;
    while (typedArrayTypeOf(at(highest).parent) == type)
        highest = at(highest).parent;
    return highest;
}

template<typename Predicate>
static BuiltinSlotID findSlotIf(const BuiltinTable& table, BuiltinClassID builtinClass, const Predicate& predicate)
{
    for (BuiltinSlotID id : table.at(builtinClass).slots) {
        if (predicate(table.at(id)))
            return id;
    }
    return { };
}

BuiltinSlotID BuiltinTable::findSlot(BuiltinClassID builtinClass, BuiltinName name) const
{
    return findSlotIf(*this, builtinClass, [&](const BuiltinSlot& slot) {
        return slot.name == name;
    });
}

BuiltinSlotID BuiltinTable::findSlot(BuiltinClassID builtinClass, ContentsSlot contentsSlot) const
{
    return findSlotIf(*this, builtinClass, [&](const BuiltinSlot& slot) {
        return slot.contentsSlot == contentsSlot;
    });
}

unsigned BuiltinTable::numberOfSlotsInType(BuiltinClassID builtinClass) const
{
    return static_cast<unsigned>(std::ranges::count_if(at(builtinClass).slots, [&](BuiltinSlotID id) {
        return at(id).indexInType.has_value();
    }));
}

BuiltinID BuiltinTable::rootOf(BuiltinID id) const
{
    while (true) {
        BuiltinID holder = at(id).holder;
        if (!holder || holder == Builtins::GlobalThis)
            return id;
        id = holder;
    }
}

bool BuiltinTable::isUnder(BuiltinID member, BuiltinID holder) const
{
    for (BuiltinID current = member; current; current = at(current).holder) {
        if (current == holder)
            return true;
    }
    return false;
}

bool BuiltinTable::isLocationOfLockedObject(BuiltinID id) const
{
    BuiltinID holder = at(id).holder;
    return holder && at(holder).flags.contains(BuiltinFlag::IsLockedObject);
}

std::span<const BuiltinName> BuiltinTable::closedKeysOf(BuiltinID holder) const
{
    const BuiltinClosedKeys* found = findRecord(m_data.runtime.closedKeys, &BuiltinClosedKeys::holder, holder);
    if (!found)
        return { };
    return found->names;
}

std::span<const BuiltinName> BuiltinTable::openNamesOf(BuiltinID holder) const
{
    const BuiltinClosedKeys* found = findRecord(m_data.runtime.closedKeys, &BuiltinClosedKeys::holder, holder);
    if (!found)
        return { };
    return found->openNames;
}

bool BuiltinTable::isHostFunctionOfEngine(BuiltinID id) const
{
    const Builtin& entry = at(id);
    if (entry.origin != BuiltinOrigin::Engine || (entry.kind != BuiltinKind::Function && entry.kind != BuiltinKind::Method))
        return false;
    std::span<const BuiltinOverloadSummary> overloads = overloadSummariesOf(id);
    return !overloads.empty() && std::ranges::all_of(overloads, [](const BuiltinOverloadSummary& overload) {
        return overload.mode == BuiltinCallMode::Call && (overload.callee == BuiltinCallee::HostFunction || overload.callee == BuiltinCallee::None);
    });
}

bool BuiltinTable::isFunctionOfEngine(BuiltinID id) const
{
    const Builtin& entry = at(id);
    if (entry.origin != BuiltinOrigin::Engine || (entry.kind != BuiltinKind::Function && entry.kind != BuiltinKind::Method))
        return false;
    std::span<const BuiltinOverloadSummary> overloads = overloadSummariesOf(id);
    return !overloads.empty() && std::ranges::all_of(overloads, [](const BuiltinOverloadSummary& overload) {
        return overload.mode == BuiltinCallMode::Call && overload.callee != BuiltinCallee::InternalFunction && overload.callee != BuiltinCallee::CustomGetter;
    });
}

bool BuiltinTable::isNativeFunctionOfHost(BuiltinID id) const
{
    const Builtin& entry = at(id);
    if (entry.origin != BuiltinOrigin::Host || (entry.kind != BuiltinKind::Function && entry.kind != BuiltinKind::Method))
        return false;
    std::span<const BuiltinOverloadSummary> overloads = overloadSummariesOf(id);
    return !overloads.empty() && std::ranges::all_of(overloads, [](const BuiltinOverloadSummary& overload) {
        return overload.mode == BuiltinCallMode::Call && overload.callee == BuiltinCallee::HostFunction;
    });
}

bool BuiltinTable::isClosedOnHostFunctions(BuiltinName name) const
{
    return name == BuiltinNames::call || name == BuiltinNames::apply || name == BuiltinNames::bind || name == nameOf(WellKnownSymbol::HasInstance);
}

bool BuiltinTable::isClosedKey(BuiltinID holder, BuiltinName name) const
{
    if (std::ranges::binary_search(closedKeysOf(holder), name))
        return true;
    if (isClosedOnHostFunctions(name) && (isFunctionOfEngine(holder) || isNativeFunctionOfHost(holder)))
        return true;
    if (!at(holder).flags.contains(BuiltinFlag::IsClosedToOtherNames) || isSymbolName(name))
        return false;
    return !findOwnMember(holder, name) && !std::ranges::binary_search(openNamesOf(holder), name);
}

std::span<const BuiltinFeatureUse> BuiltinTable::featureUsesOf(BuiltinID id) const
{
    static constinit RecordsByBuiltin<BuiltinFeatureUse> featureUsesByBuiltin;
    return featureUsesByBuiltin.find(keptByThisReader(m_data.attachments.featureUses, builtinTableFeatureUses), m_data.builtins.size(), id);
}

std::span<const BuiltinModuleLoad> BuiltinTable::moduleLoadsOf(BuiltinID id) const
{
    static constinit RecordsByBuiltin<BuiltinModuleLoad> moduleLoadsByBuiltin;
    return moduleLoadsByBuiltin.find(keptByThisReader(m_data.attachments.moduleLoads, builtinTableModuleLoads), m_data.builtins.size(), id);
}

std::span<const BuiltinCalledFunction> BuiltinTable::calledFunctionsOf(BuiltinID id) const
{
    static constinit RecordsByBuiltin<BuiltinCalledFunction> calledFunctionsByBuiltin;
    return calledFunctionsByBuiltin.find(keptByThisReader(m_data.attachments.calledFunctions, builtinTableCalledFunctions), m_data.builtins.size(), id);
}

Vector<const BuiltinCondition*, 8> BuiltinTable::conditionsOnLightForms() const
{
    Vector<const BuiltinCondition*, 8> found;
    for (const BuiltinCalledFunction& called : keptByThisReader(m_data.attachments.calledFunctions, builtinTableCalledFunctions)) {
        if (!called.condition || !called.condition->isAskedForOtherNames)
            continue;
        bool isKnown = std::ranges::any_of(found, [&](const BuiltinCondition* known) {
            return known->isAskedForOtherNames == called.condition->isAskedForOtherNames;
        });
        if (!isKnown)
            found.append(called.condition);
    }
    return found;
}

std::span<const BuiltinCalledFunction> BuiltinTable::startupCalledFunctions() const
{
    return keptByThisReader(m_data.attachments.startupCalledFunctions, builtinTableStartupCalledFunctions);
}

std::span<const BuiltinHostObject> BuiltinTable::hostObjects() const
{
    return keptByThisReader(m_data.attachments.hostObjects, builtinTableHostObjects);
}

std::span<const BuiltinName> BuiltinTable::nativeCellsFilledByCalledFunctions() const
{
    return m_data.attachments.nativeCellsFilledByCalledFunctions;
}

const BuiltinUnseenCode* BuiltinTable::unseenCodeOf(BuiltinID id) const
{
    return findRecord(m_data.attachments.unseenCode, &BuiltinUnseenCode::builtin, id);
}

const BuiltinCondition* BuiltinTable::conditionOnInstancesThatAnswerEveryName(BuiltinID constructor) const
{
    const BuiltinUnseenCode* row = constructor ? findRecord(m_data.attachments.instancesThatAnswerEveryName, &BuiltinUnseenCode::builtin, constructor) : nullptr;
    return row ? row->condition : nullptr;
}

bool BuiltinTable::formatterWalksInstancesOf(BuiltinClassID builtinClass) const
{
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        BuiltinID constructor = at(current).constructor;
        if (!constructor)
            continue;
        if (has(BuiltinMark::InstancesArePrintedByCodeOfTheirOwn, canonicalID(constructor)) || has(BuiltinMark::InstancesHaveMethodCalledWithStartupLoads, canonicalID(constructor)))
            return false;
    }
    return true;
}

bool BuiltinTable::hostTakesInstancesAsAnswers(BuiltinClassID builtinClass) const
{
    for (BuiltinClassID current = builtinClass; current; current = at(current).parent) {
        if (BuiltinID constructor = at(current).constructor; constructor && has(BuiltinMark::InstancesAreAnswersThatHostTakes, canonicalID(constructor)))
            return true;
    }
    return false;
}

ALWAYS_INLINE_INTO_OTHER_FILES bool BuiltinTable::isPrintedByFormatter(BuiltinID id, const BuiltinParameter& parameter) const
{
    if (!parameter.protocols.contains(Protocol::OwnValues) || !parameter.protocols.contains(Protocol::PrototypeChain) || !parameter.protocols.contains(Protocol::CallsNamed))
        return false;
    if (parameter.calledMembers.empty())
        return at(id).origin == BuiltinOrigin::Host || has(BuiltinMark::ResultShowsOperandsToFormatters, canonicalID(id));
    return std::ranges::any_of(namesOfHostMethodsCallingStartupLoads(), [&](BuiltinName name) {
        return std::ranges::contains(parameter.calledMembers, name);
    });
}

bool BuiltinTable::letsInUnseenCodeWhenCalled(BuiltinID id) const
{
    constexpr OptionSet<BuiltinFlag> flagsOfEvents { BuiltinFlag::EvaluatesText, BuiltinFlag::LoadsModuleByName, BuiltinFlag::RunsUnseenCode };
    const BuiltinUnseenCode* row = unseenCodeOf(id);
    if (row && row->condition && row->condition->hasProperty)
        return false;
    return at(id).flags.containsAny(flagsOfEvents) || row;
}

bool BuiltinTable::letsInUnseenCode(BuiltinID id) const
{
    if (letsInUnseenCodeWhenCalled(id))
        return true;
    return std::ranges::any_of(overloadsOf(id), [&](const BuiltinOverload& overload) {
        return std::ranges::any_of(at(overload.result.type).parts, [&](const BuiltinTypePart& part) {
            return part.kind == BuiltinTypePartKind::Builtin && letsInUnseenCodeWhenCalled(canonicalID(part.builtin));
        });
    });
}

const BuiltinForms* BuiltinTable::formsOf(BuiltinID id) const
{
    return findRecord(keptByThisReader(m_data.attachments.forms, builtinTableForms), &BuiltinForms::builtin, id);
}

std::span<const BuiltinMarkedEntry> BuiltinTable::marked(BuiltinMark mark) const
{
    std::span<const BuiltinMarkedEntry> marks = m_data.runtime.marks;
    auto found = std::ranges::equal_range(marks, mark, { }, &BuiltinMarkedEntry::mark);
    return marks.subspan(found.begin() - marks.begin(), found.size());
}

std::optional<BuiltinBoxedStub> BuiltinTable::boxedCallStubOf(BuiltinID id) const
{
    const BuiltinBoxedCall* found = findRecord(m_data.attachments.boxedCalls, &BuiltinBoxedCall::builtin, id);
    if (!found)
        return std::nullopt;
    return found->stub;
}

BuiltinID BuiltinTable::methodCalledBy(BuiltinBoxedStub stub) const
{
    for (const BuiltinBoxedCall& call : m_data.attachments.boxedCalls) {
        if (call.stub == stub && canonicalID(call.builtin) == call.builtin)
            return call.builtin;
    }
    return { };
}

Vector<BuiltinID, 4> BuiltinTable::membersThatHoldMethodOf(BuiltinBoxedStub stub) const
{
    Vector<BuiltinID, 4> members;
    for (const BuiltinBoxedCall& call : m_data.attachments.boxedCalls) {
        if (call.stub != stub)
            continue;
        BuiltinID method = canonicalID(call.builtin);
        for (BuiltinID member : membersOf(at(method).holder)) {
            if (canonicalID(member) == method && !members.contains(member))
                members.append(member);
        }
    }
    return members;
}

std::span<const BuiltinName> BuiltinTable::keysReadBy(Protocol protocol) const
{
    auto found = std::ranges::find(m_data.names.protocolKeys, protocol, &BuiltinProtocolKeys::protocol);
    if (found == m_data.names.protocolKeys.end())
        return { };
    return found->keys;
}

BuiltinName BuiltinTable::nameOf(std::span<const uint8_t> utf8) const
{
    BuiltinTexts textNames = m_data.names.textNames;
    auto positions = std::views::iota(size_t { 0 }, textNames.size());
    auto found = std::ranges::lower_bound(positions, utf8, [](std::span<const uint8_t> name, std::span<const uint8_t> bytes) {
        return compareSpans(name, bytes) < 0;
    }, [&](size_t position) {
        return byteCast<uint8_t>(textNames[position]);
    });
    if (found == positions.end() || !equalSpans(byteCast<uint8_t>(textNames[*found]), utf8))
        return { };
    return BuiltinName(static_cast<uint32_t>(*found));
}

BuiltinName BuiltinTable::textNameOf(UniquedStringImpl* key) const
{
    if (key->isSymbol())
        return { };
    std::span<const uint32_t> slots = m_data.names.textNameSlots;
    unsigned hash = key->hash();
    size_t mask = slots.size() - 1;
    for (size_t index = hash & mask; uint32_t slot = slots[index]; index = (index + 1) & mask) {
        if ((slot & ~positionBitsOfNameSlot) != hashBitsOfNameSlot(hash))
            continue;
        uint32_t position = (slot & positionBitsOfNameSlot) - 1;
        if (equal(key, byteCast<Latin1Character>(m_data.names.textNames[position])))
            return BuiltinName(position);
    }
    return { };
}

template<typename Key>
static const BuiltinSymbolConstant* findSymbolConstant(const BuiltinTableNames& names, Key BuiltinSymbolConstant::* member, Key key)
{
    auto found = std::ranges::find(names.symbolConstants, key, member);
    return found == names.symbolConstants.end() ? nullptr : &*found;
}

BuiltinName BuiltinTable::nameOfSymbol(BuiltinID wellKnownSymbol) const
{
    const BuiltinSymbolConstant* found = findSymbolConstant(m_data.names, &BuiltinSymbolConstant::symbol, wellKnownSymbol);
    return found ? found->name : BuiltinName();
}

BuiltinName BuiltinTable::nameOf(WellKnownSymbol wellKnownSymbol) const
{
    const BuiltinSymbolConstant* found = findSymbolConstant(m_data.names, &BuiltinSymbolConstant::wellKnownSymbol, wellKnownSymbol);
    return found ? found->name : BuiltinName();
}

std::optional<WellKnownSymbol> BuiltinTable::wellKnownSymbolOf(BuiltinName name) const
{
    const BuiltinSymbolConstant* found = findSymbolConstant(m_data.names, &BuiltinSymbolConstant::name, name);
    if (!found)
        return std::nullopt;
    return found->wellKnownSymbol;
}

bool BuiltinTable::isSymbolName(BuiltinName name) const
{
    return contains(name) && name.index() >= m_data.names.textNames.size();
}

bool BuiltinTable::isRegisteredSymbolName(BuiltinName name) const
{
    return contains(name) && name.index() >= m_data.names.textNames.size() + m_data.names.symbolNames.size();
}

static std::span<const char> charactersOf(const BuiltinTableNames& names, BuiltinName name)
{
    size_t index = name.index();
    if (index < names.textNames.size())
        return names.textNames[index];
    index -= names.textNames.size();
    if (index < names.symbolNames.size())
        return names.symbolNames[index];
    return names.registeredSymbolNames[index - names.symbolNames.size()];
}

static ASCIILiteral literalOf(const BuiltinTableNames& names, BuiltinName name)
{
    return ASCIILiteral::fromLiteralUnsafe(charactersOf(names, name).data());
}

std::span<const uint8_t> BuiltinTable::textOf(BuiltinName name) const
{
    return byteCast<uint8_t>(charactersOf(m_data.names, name));
}

String BuiltinTable::textOf(BuiltinID id) const
{
    Vector<BuiltinName, 8> path;
    path.append(at(id).name);
    for (BuiltinID holder = at(id).holder; holder && holder != Builtins::GlobalThis; holder = at(holder).holder)
        path.append(at(holder).name);

    StringBuilder text;
    for (size_t i = path.size(); i--;)
        appendComponent(text, path[i]);
    return text.toString();
}

void BuiltinTable::appendComponent(StringBuilder& text, BuiltinName name) const
{
    ASCIILiteral component = literalOf(m_data.names, name);
    if (isRegisteredSymbolName(name)) {
        text.append("[Symbol.for("_s);
        text.appendQuotedJSONString(String(component));
        text.append(")]"_s);
    } else if (isSymbolName(name))
        text.append("[Symbol."_s, component, ']');
    else if (text.isEmpty())
        text.append(component);
    else
        text.append('.', component);
}

static const Identifier& identifierOfSymbol(WellKnownSymbol symbol)
{
    switch (symbol) {
    case WellKnownSymbol::AsyncDispose:
        return Identifiers::asyncDisposeSymbol();
    case WellKnownSymbol::AsyncIterator:
        return Identifiers::asyncIteratorSymbol();
    case WellKnownSymbol::Dispose:
        return Identifiers::disposeSymbol();
    case WellKnownSymbol::HasInstance:
        return Identifiers::hasInstanceSymbol();
    case WellKnownSymbol::IsConcatSpreadable:
        return Identifiers::isConcatSpreadableSymbol();
    case WellKnownSymbol::Iterator:
        return Identifiers::iteratorSymbol();
    case WellKnownSymbol::Match:
        return Identifiers::matchSymbol();
    case WellKnownSymbol::MatchAll:
        return Identifiers::matchAllSymbol();
    case WellKnownSymbol::Replace:
        return Identifiers::replaceSymbol();
    case WellKnownSymbol::Search:
        return Identifiers::searchSymbol();
    case WellKnownSymbol::Species:
        return Identifiers::speciesSymbol();
    case WellKnownSymbol::Split:
        return Identifiers::splitSymbol();
    case WellKnownSymbol::ToPrimitive:
        return Identifiers::toPrimitiveSymbol();
    case WellKnownSymbol::ToStringTag:
        return Identifiers::toStringTagSymbol();
    case WellKnownSymbol::Unscopables:
        return Identifiers::unscopablesSymbol();
    }
    RELEASE_ASSERT_NOT_REACHED();
}

BuiltinName BuiltinTable::nameOf(VM&, UniquedStringImpl* key) const
{
    if (!key->isSymbol())
        return textNameOf(key);
    for (const BuiltinSymbolConstant& constant : m_data.names.symbolConstants) {
        if (identifierOfSymbol(constant.wellKnownSymbol).impl() == key)
            return constant.name;
    }
    if (!static_cast<SymbolImpl*>(key)->isRegistered())
        return { };
    BuiltinTexts registeredNames = m_data.names.registeredSymbolNames;
    for (size_t index = 0; index < registeredNames.size(); ++index) {
        if (equal(key, byteCast<Latin1Character>(registeredNames[index])))
            return BuiltinName(static_cast<uint32_t>(m_data.names.textNames.size() + m_data.names.symbolNames.size() + index));
    }
    return { };
}

Identifier BuiltinTable::identifierOf(VM& vm, BuiltinName name) const
{
    ASCIILiteral text = literalOf(m_data.names, name);
    if (!isSymbolName(name))
        return Identifier::fromString(vm, text);
    if (isRegisteredSymbolName(name))
        return Identifier::fromUid(SymbolRegistry::symbolForKey(*String(text).impl()).get());
    std::optional<WellKnownSymbol> symbol = wellKnownSymbolOf(name);
    RELEASE_ASSERT(symbol);
    return identifierOfSymbol(*symbol);
}

std::optional<double> BuiltinTable::numberOf(BuiltinID id) const
{
    const BuiltinNumberConstant* found = findRecord(m_data.attachments.numberConstants, &BuiltinNumberConstant::builtin, id);
    if (!found)
        return std::nullopt;
    return found->value;
}

BuiltinName BuiltinTable::nameOfString(BuiltinID id, BuiltinTarget target) const
{
    for (const BuiltinStringConstant& constant : findRecords(m_data.attachments.stringConstants, id)) {
        if (constant.platforms.contains(target.platform) && constant.architectures.contains(target.architecture))
            return constant.text;
    }
    return { };
}

std::optional<StringView> BuiltinTable::stringOf(BuiltinID id) const
{
    BuiltinName name = nameOfString(id);
    if (!name)
        return std::nullopt;
    return StringView(byteCast<Latin1Character>(charactersOf(m_data.names, name)));
}

static StringView viewAt(BuiltinTexts texts, size_t index)
{
    return StringView(byteCast<Latin1Character>(texts[index]));
}

static bool separatesPartsOfToken(char16_t character)
{
    switch (character) {
    case '.':
    case ':':
    case '/':
    case '-':
    case '[':
    case ']':
    case '@':
    case '%':
    case '(':
    case ')':
    case '"':
        return true;
    default:
        return isASCIIWhitespace(character);
    }
}

static ASCIILiteral wordForPunctuation(char16_t character)
{
    switch (character) {
    case '$':
        return "Dollar"_s;
    case '&':
        return "Ampersand"_s;
    case '\'':
        return "Apostrophe"_s;
    case '*':
        return "Asterisk"_s;
    case '+':
        return "Plus"_s;
    case '`':
        return "Backtick"_s;
    default:
        return { };
    }
}

enum class TokenParts : bool { Capitalized, BehindUnderscores };

static void appendTokenParts(StringBuilder& token, StringView text, TokenParts form)
{
    bool startsPart = true;
    for (char16_t character : text.codeUnits()) {
        if (separatesPartsOfToken(character)) {
            startsPart = true;
            continue;
        }
        if (startsPart && form == TokenParts::BehindUnderscores)
            token.append('_');
        if (ASCIILiteral word = wordForPunctuation(character); !word.isNull())
            token.append(word);
        else
            token.append(startsPart && form == TokenParts::Capitalized ? toASCIIUpper(character) : character);
        startsPart = false;
    }
}

static void appendPlainToken(StringBuilder& token, StringView text)
{
    StringBuilder parts;
    appendTokenParts(parts, text, TokenParts::Capitalized);
    StringView written = parts;
    if (written == "Self"_s || written == "_"_s || written == "ALL"_s || written == "COUNT"_s || (!written.isEmpty() && isASCIIDigit(written[0])))
        token.append('_');
    token.append(written);
}

String BuiltinTable::tokenOf(BuiltinID id) const
{
    StringBuilder token;
    if (!std::ranges::binary_search(m_data.tokens.builtinsWithQualifiedTokens, id)) {
        appendPlainToken(token, textOf(id));
        return token.toString();
    }
    BuiltinID holder = at(id).holder;
    if (!holder) {
        appendPlainToken(token, textOf(id));
        token.append('_');
        return token.toString();
    }
    StringBuilder member;
    appendComponent(member, at(id).name);
    appendPlainToken(token, textOf(holder));
    appendTokenParts(token, member, TokenParts::BehindUnderscores);
    return token.toString();
}

StringView BuiltinTable::tokenOf(BuiltinClassID id) const
{
    return viewAt(keptByThisReader(m_data.tokens.classes, builtinTableClassTokens), id.index());
}

StringView BuiltinTable::tokenOf(BuiltinSlotID id) const
{
    return viewAt(m_data.tokens.slots, id.index());
}

StringView BuiltinTable::tokenOf(BuiltinLayoutID id) const
{
    return viewAt(m_data.tokens.layouts, id.index());
}

StringView BuiltinTable::tokenOf(RuntimeModuleID id) const
{
    return viewAt(m_data.tokens.modules, id.index());
}

String BuiltinTable::tokenOf(BuiltinOverloadID id) const
{
    BuiltinID builtin = at(id).builtin;
    return makeString(tokenOf(builtin), '/', id.index() - at(builtin).firstOverload.index());
}

template<typename ID>
static ID findToken(BuiltinTexts tokens, StringView token)
{
    for (unsigned i = 0; i < tokens.size(); ++i) {
        if (token == viewAt(tokens, i))
            return ID(i);
    }
    return { };
}

static bool mayEndWithNameOfBuiltin(StringView token, std::span<const char> name)
{
    unsigned end = token.length();
    while (end && token[end - 1] == '_')
        --end;
    for (size_t place = name.size(); place--;) {
        if (!isASCIIAlphanumeric(name[place]))
            return true;
        if (!end || toASCIILower(token[end - 1]) != toASCIILower(static_cast<char16_t>(name[place])))
            return false;
        --end;
    }
    return true;
}

BuiltinID BuiltinTable::makerOfFilledArrays() const
{
    static constexpr auto token = "CompilerHelpersFilledArray"_s;
    if (this != &singleton()) {
        BuiltinID found = singleton().makerOfFilledArrays();
        return contains(found) && token == tokenOf(found) ? found : builtinFromToken(token);
    }
    static BuiltinID maker;
    static std::once_flag once;
    std::call_once(once, [&] {
        maker = builtinFromToken(token);
    });
    return maker;
}

BuiltinID BuiltinTable::builtinFromToken(StringView token) const
{
    if (token.isEmpty())
        return { };
    if (this != &singleton()) {
        BuiltinID found = singleton().builtinFromToken(token);
        if (contains(found) && token == tokenOf(found))
            return found;
        for (unsigned i = 0; i < m_data.builtins.size(); ++i) {
            if (token == tokenOf(BuiltinID(i)))
                return BuiltinID(i);
        }
        return { };
    }
    static constexpr unsigned fewestLookupsWithMap = 16;
    static std::atomic<unsigned> numberOfLookups;
    if (numberOfLookups.fetch_add(1, std::memory_order_relaxed) < fewestLookupsWithMap) {
        for (unsigned i = 0; i < m_data.builtins.size(); ++i) {
            BuiltinID id(i);
            if (mayEndWithNameOfBuiltin(token, charactersOf(m_data.names, at(id).name)) && token == tokenOf(id))
                return id;
        }
        return { };
    }
    static LazyNeverDestroyed<HashMap<String, BuiltinID>> builtinsByToken;
    static std::once_flag once;
    std::call_once(once, [&] {
        builtinsByToken.construct();
        for (unsigned i = 0; i < m_data.builtins.size(); ++i)
            builtinsByToken->add(tokenOf(BuiltinID(i)), BuiltinID(i));
    });
    return builtinsByToken->get(token.toString());
}

BuiltinClassID BuiltinTable::classFromToken(StringView token) const
{
    return findToken<BuiltinClassID>(keptByThisReader(m_data.tokens.classes, builtinTableClassTokens), token);
}

BuiltinSlotID BuiltinTable::slotFromToken(StringView token) const
{
    return findToken<BuiltinSlotID>(m_data.tokens.slots, token);
}

BuiltinLayoutID BuiltinTable::layoutFromToken(StringView token) const
{
    return findToken<BuiltinLayoutID>(m_data.tokens.layouts, token);
}

RuntimeModuleID BuiltinTable::moduleFromToken(StringView token) const
{
    return findToken<RuntimeModuleID>(m_data.tokens.modules, token);
}

BuiltinOverloadID BuiltinTable::overloadFromToken(StringView token) const
{
    size_t slash = token.reverseFind('/');
    if (slash == notFound)
        return { };
    BuiltinID builtin = builtinFromToken(token.left(slash));
    StringView digits = token.substring(slash + 1);
    if (!builtin || !digits.containsOnly<isASCIIDigit>())
        return { };
    auto index = parseInteger<unsigned>(digits);
    if (!index || *index >= at(builtin).overloadCount)
        return { };
    return overloadIDsOf(builtin).at(*index);
}

bool isValidCheckedJSType(uint32_t word, const BuiltinTable&)
{
    return word < numberOfCheckedJSTypes;
}

bool isValidLinkTimeConstantID(uint32_t word, const BuiltinTable&)
{
    return word < numberOfLinkTimeConstantIDs;
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
