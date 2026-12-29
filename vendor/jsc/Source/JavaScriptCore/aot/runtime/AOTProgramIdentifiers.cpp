/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTProgramIdentifiers.h"

#if ENABLE(AOT)

#include "AOTBuiltinTable.h"
#include "AOTImage.h"
#include "AOTPropertyWalk.h"
#include "JSCInlines.h"
#include <algorithm>
#include <bit>
#include <span>
#include <tuple>
#include <utility>
#include <wtf/FastMalloc.h>
#include <wtf/MathExtras.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/StringHasherInlines.h>
#include <wtf/text/SymbolImpl.h>
#include <wtf/text/SymbolRegistry.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

WTF_MAKE_TZONE_ALLOCATED_IMPL(ProgramIdentifiers);

static constexpr uint32_t minNumberOfSymbolPlaces = 64;

static ProgramSymbols createSymbols(uint32_t numberOfPlaces)
{
    ASSERT(hasOneBitSet(numberOfPlaces));
    auto* entries = static_cast<ProgramSymbol*>(StorageMalloc::zeroedMalloc(ProgramSymbols::numberOfEntriesFor(numberOfPlaces) * sizeof(ProgramSymbol)));
    return { entries, numberOfPlaces - 1, 0 };
}

static void insert(ProgramSymbols& symbols, ProgramSymbol symbol)
{
    ASSERT(symbol.number && symbol.uid && (symbols.count + 1) * 2 <= symbols.mask + 1);
    ProgramSymbol* entry = &symbols.entries[symbol.number & symbols.mask];
    while (entry->number)
        ++entry;
    *entry = symbol;
    ++symbols.count;
}

ProgramIdentifiers::ProgramIdentifiers(VM& vm, const Image& image, ProgramIdentifiers* ofVM)
    : m_vm(vm)
    , m_image(image)
    , m_count(image.text().numberOfIdentifiers())
    , m_text(image.text())
    , m_ofVM(ofVM)
    , m_realmsCreateTheirSymbols(!ofVM && image.programTables().flags & ProgramTables::mayRunInMultipleInstances)
    , m_symbols(createSymbols(minNumberOfSymbolPlaces))
{
    RELEASE_ASSERT(&image == Image::current());
}

ProgramIdentifiers::~ProgramIdentifiers()
{
    for (const ProgramSymbol& symbol : std::span { m_symbols.entries, ProgramSymbols::numberOfEntriesFor(m_symbols.mask + 1) }) {
        if (symbol.number)
            symbol.uid->deref();
    }
    fastFree(m_symbols.entries);
}

void ProgramIdentifiers::createEngineSymbols()
{
    if (m_hasCreatedEngineSymbols)
        return;
    m_hasCreatedEngineSymbols = true;
    // A slot that another VM has filled answers uid() without this table: only this loop tells numberOf() the symbols of such slots.
    for (uint32_t number : m_image.programTables().identifiersOfEngineSymbols()) {
        UniquedStringImpl* symbol = uid(number);
        if (!symbol->isSymbol())
            continue;
        Locker locker { m_symbolsLock };
        m_numbersOfSymbols.add(symbol, number);
    }
}

NEVER_INLINE UniquedStringImpl* ProgramIdentifiers::uidSlowCase(uint32_t number)
{
    // A string number that stands in the place of an identifier number has no kind and no slot.
    if (number < m_count) {
        if (m_text.hasCharacters(number))
            return &m_text.atom(number);
        PropertyKeyKind kind = m_text.kindOfIdentifier(number);
        if (kind != PropertyKeyKind::PrivateName && kind != PropertyKeyKind::CreatedSymbol) {
            Identifier created = create(number);
            if (created.isNull()) {
                RELEASE_ASSERT(!number);
                return nullptr;
            }
            // The name is one for the process. It is published under the lock of numberOf(), so that whoever reads a symbol out of the slot finds its number in this table.
            Locker locker { m_symbolsLock };
            UniquedStringImpl* uid = &m_text.publishUid(number, *created.impl());
            if (uid->isSymbol())
                m_numbersOfSymbols.add(uid, number);
            return uid;
        }
    }
    if (UniquedStringImpl* uid = m_symbols.find(number))
        return uid;
    bool isOfRealm = isCreatedSymbol(number);
    RELEASE_ASSERT(!isOfRealm || !m_realmsCreateTheirSymbols);
    Identifier created = m_ofVM && !isOfRealm ? m_ofVM->identifier(number) : create(number);
    if (created.isNull()) {
        RELEASE_ASSERT(!number);
        return nullptr;
    }
    UniquedStringImpl* uid = &Ref { *created.impl() }.leakRef();
    Locker locker { m_symbolsLock };
    addSymbol(number, uid);
    return uid;
}

void ProgramIdentifiers::addSymbol(uint32_t number, UniquedStringImpl* uid)
{
    if ((m_symbols.count + 1) * 2 > m_symbols.mask + 1) {
        ProgramSymbols grown = createSymbols((m_symbols.mask + 1) * 2);
        for (const ProgramSymbol& symbol : std::span { m_symbols.entries, ProgramSymbols::numberOfEntriesFor(m_symbols.mask + 1) }) {
            if (symbol.number)
                insert(grown, symbol);
        }
        fastFree(std::exchange(m_symbols, grown).entries);
    }
    insert(m_symbols, { number, uid });
    if (uid->isSymbol())
        m_numbersOfSymbols.add(uid, number);
}

bool ProgramIdentifiers::isCreatedSymbol(uint32_t number) const
{
    return number < m_count && m_image.text().kindOfIdentifier(number) == PropertyKeyKind::CreatedSymbol;
}

Identifier ProgramIdentifiers::create(uint32_t number) const
{
    const ImageText& text = m_image.text();
    if (number >= m_count) {
        RELEASE_ASSERT(number < text.numberOfStrings());
        return Identifier::fromString(m_vm, AtomString(text.createAtom(StringID(number))));
    }
    const ImageIdentifierWord& record = text.identifier(number);
    StringID string = record.text();
    switch (record.kind()) {
    case PropertyKeyKind::Text:
        if (!string)
            return Identifier();
        RELEASE_ASSERT(text.view(string).isEmpty());
        return Identifier(Identifier::EmptyIdentifierFlag::EmptyIdentifier);
    case PropertyKeyKind::EnginePrivateName:
    case PropertyKeyKind::ModulePrivateName:
        return privateName(text.createString(string));
    case PropertyKeyKind::PrivateName:
        return Identifier::fromUid(PrivateSymbolImpl::create(*text.createString(string).impl()).get());
    case PropertyKeyKind::RegisteredSymbol:
        return Identifier::fromUid(SymbolRegistry::symbolForKey(*text.createString(string).impl()).get());
    case PropertyKeyKind::WellKnownSymbol: {
        const BuiltinTable& builtins = BuiltinTable::singleton();
        BuiltinName name = builtins.nameOf(record.wellKnownSymbol());
        RELEASE_ASSERT(name);
        return builtins.identifierOf(m_vm, name);
    }
    case PropertyKeyKind::CreatedSymbol:
        if (!string)
            return Identifier::fromUid(SymbolImpl::createNullSymbol().get());
        return Identifier::fromUid(SymbolImpl::create(*text.createString(string).impl()).get());
    }
    RELEASE_ASSERT_NOT_REACHED();
}

Identifier ProgramIdentifiers::privateName(const String& text) const
{
    // A name of the engine or of the host is their static symbol. A name that only the image has is one symbol of the image.
    if (PrivateSymbolImpl* symbol = m_vm.lookUpPrivateName(text))
        return Identifier::fromUid(m_vm, symbol);
    return Identifier::fromUid(m_text.ownPrivateName(text).get());
}

// Runs on the thread that conducts a collection too: it makes no uid and takes no lock but the one of the symbols.
UniquedStringImpl* ProgramIdentifiers::tryGetIdentifierConcurrently(uint32_t number) const
{
    RELEASE_ASSERT(number < m_count);
    if (UniquedStringImpl* uid = m_text.tryGetUid(number))
        return uid;
    if (!number)
        return nullptr;
    {
        Locker locker { m_symbolsLock };
        if (UniquedStringImpl* uid = m_symbols.find(number))
            return uid;
    }
    return m_ofVM ? m_ofVM->tryGetIdentifierConcurrently(number) : nullptr;
}

std::optional<uint32_t> ProgramIdentifiers::numberOf(UniquedStringImpl* uid) const
{
    if (uid->isSymbol()) {
        Locker locker { m_symbolsLock };
        auto found = m_numbersOfSymbols.find(uid);
        if (found != m_numbersOfSymbols.end())
            return found->value;
        return m_ofVM ? m_ofVM->numberOf(uid) : std::nullopt;
    }
    if (!uid->isAtom())
        return std::nullopt;
    return m_text.numberOfAtom(static_cast<AtomStringImpl&>(*uid));
}

static ALWAYS_INLINE uint64_t fingerprintOf(std::span<const Latin1Character> characters)
{
    const Latin1Character* data = characters.data();
    size_t length = characters.size();
    uint64_t first;
    uint64_t last;
    if (length >= sizeof(uint64_t)) {
        first = unalignedLoad<uint64_t>(data);
        last = unalignedLoad<uint64_t>(data + length - sizeof(uint64_t));
    } else if (length >= sizeof(uint32_t)) {
        first = unalignedLoad<uint32_t>(data);
        last = unalignedLoad<uint32_t>(data + length - sizeof(uint32_t));
    } else {
        first = data[0];
        last = static_cast<uint64_t>(data[length / 2]) << 8 | data[length - 1];
    }
    uint64_t mixed = (first ^ length * 0x9e3779b97f4a7c15ull) * 0xff51afd7ed558ccdull;
    mixed = ((mixed ^ mixed >> 32) ^ last) * 0xc4ceb9fe1a85ec53ull;
    return (mixed ^ mixed >> 29) | 1;
}

NEVER_INLINE AtomStringImpl* ProgramIdentifiers::findAtomOfNativeTextByCharacters(std::span<const Latin1Character> characters)
{
    static_assert(hasOneBitSet(std::tuple_size_v<decltype(m_nativeTextsByCharacters)>));
    constexpr unsigned bitsOfSet = std::countr_zero(std::tuple_size_v<decltype(m_nativeTextsByCharacters)>);
    uint64_t fingerprint = fingerprintOf(characters);
    std::array<NativeTextFingerprintSet*, 2> sets { &m_nativeTextsByCharacters[fingerprint >> (64 - bitsOfSet)], &m_nativeTextsByCharacters[fingerprint << bitsOfSet >> (64 - bitsOfSet)] };
    for (NativeTextFingerprintSet* set : sets) {
        for (const NativeTextFingerprint& known : *set) {
            if (known.fingerprint != fingerprint)
                continue;
            if (!known.atom || (known.atom->length() == characters.size() && WTF::equal(known.atom->span8().data(), characters)))
                return known.atom;
        }
    }
    AtomStringImpl* atom = m_text.atomOfText(StringView(characters), StringHasher::computeHashAndMaskTop8Bits(characters));
    // The atom of a name can be a 16-bit string that was made before the name was first used, and both caches compare 8-bit characters.
    if (atom && !atom->is8Bit())
        atom = nullptr;
    NativeTextFingerprintSet& set = sets[0]->back().fingerprint && !sets[1]->back().fingerprint ? *sets[1] : *sets[0];
    std::move_backward(set.begin(), set.end() - 1, set.end());
    set.front() = { fingerprint, atom };
    return atom;
}

AtomStringImpl* ProgramIdentifiers::findAtomOfNativeText(std::span<const Latin1Character> characters)
{
    if (characters.empty() || characters.size() > String::MaxLength)
        return nullptr;
    static_assert(hasOneBitSet(std::tuple_size_v<decltype(m_recentNativeTexts)>));
    NativeText& recent = m_recentNativeTexts[std::bit_cast<uintptr_t>(characters.data()) * 0x9e3779b97f4a7c15ull >> (64 - std::countr_zero(m_recentNativeTexts.size()))];
    if (recent.characters == characters.data() && recent.length == characters.size()) [[likely]] {
        if (!recent.atom)
            return nullptr;
        if (WTF::equal(recent.atom->span8().data(), characters)) [[likely]]
            return recent.atom;
    }
    AtomStringImpl* atom = findAtomOfNativeTextByCharacters(characters);
    recent = { characters.data(), characters.size(), atom };
    return atom;
}

ProgramIdentifiers* identifiersOfRealm(VM& vm, JSGlobalObject* realm)
{
    if (Instance* instance = realm ? realm->aotInstance() : nullptr)
        return &identifiersOf(*instance);
    return vm.aotState().identifiers.get();
}

namespace PropertyWalk {

UniquedStringImpl* tryFindName(VM& vm, std::span<const Latin1Character> characters)
{
    ProgramIdentifiers* identifiers = vm.aotState().identifiers.get();
    return identifiers ? identifiers->findAtomOfNativeText(characters) : nullptr;
}

} // namespace PropertyWalk

String ProgramIdentifiers::textOf(const Image& image, uint32_t number)
{
    const ImageText& text = image.text();
    RELEASE_ASSERT(number < text.numberOfIdentifiers());
    const ImageIdentifierWord& record = text.identifier(number);
    if (record.kind() != PropertyKeyKind::Text || !record.text())
        return String();
    return text.createAtom(record.text());
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
