/*
 * Copyright (C) 2019-2024 Apple Inc. All rights reserved.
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
#include "CachedTypes.h"
#include <wtf/Deque.h>
#include <wtf/Function.h>

#include "AOTRemovableFeature.h"
#include "BaselineJITCode.h"
#include "BuiltinNames.h"
#include "BytecodeCacheError.h"
#include "BytecodeLivenessAnalysis.h"
#include "CodeCache.h"
#include "JSCBytecodeCacheVersion.h"
#include "JSCInlines.h"
#include "JSCellButterfly.h"
#include "JSTemplateObjectDescriptor.h"
#include "ScopedArgumentsTable.h"
#include "SourceCodeKey.h"
#include "StrongInlines.h"
#include "SourceProvider.h"
#include "SymbolTableInlines.h"
#include "UnlinkedEvalCodeBlock.h"
#include "UnlinkedFunctionCodeBlock.h"
#include "UnlinkedMetadataTableInlines.h"
#include "UnlinkedModuleProgramCodeBlock.h"
#include "UnlinkedProgramCodeBlock.h"
#include "VariableEnvironmentInlines.h"
#include <ranges>
#include <wtf/FileHandle.h>
#include <wtf/InlineMap.h>
#include <wtf/MallocSpan.h>
#include <wtf/Packed.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/AtomStringImpl.h>
#include <wtf/text/AtomStringTable.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

// A payload written on one platform is read in place on another, so the records below must be laid out identically under
// the Itanium and MSVC C++ ABIs. Their bit-fields are the likeliest thing to break that: make the compiler refuse any
// bit-field in this file that MSVC would pack differently.
#if defined(__has_warning)
#if __has_warning("-Wms-bitfield-padding")
#pragma clang diagnostic error "-Wms-bitfield-padding"
#endif
#endif

// Everything placed in a payload must have no padding bytes and no unused bit-field bits on the ABI compiling this. The
// C++ ABIs a payload moves between all place bases and fields in declaration order and differ only in where they pad, so a
// type that is padding-free under each of them has the same field offsets under all of them.
// (Hence the m_unused members below: padding, spelled out.) double only fails the trait because +0/-0 and NaNs have
// several representations; its layout is IEEE-754 binary64 everywhere.
template<typename T> concept PayloadType = std::has_unique_object_representations_v<T> || std::is_same_v<T, double>;

namespace JSC {


// Scalars of the per-function records are written as a LEB128 tail right after the fixed part of the record: most of them
// are small or zero in almost every function, and they are read exactly once, into the object being constructed.
class VarintWriter {
public:
    void u32(uint32_t v)
    {
        while (v >= 0x80) {
            m_bytes.append(static_cast<uint8_t>(v) | 0x80);
            v >>= 7;
        }
        m_bytes.append(static_cast<uint8_t>(v));
    }
    void i32(int32_t v) { u32((static_cast<uint32_t>(v) << 1) ^ static_cast<uint32_t>(v >> 31)); }
    void u8(uint8_t v) { m_bytes.append(v); }
    size_t size() const { return m_bytes.size(); }
    void copyTo(uint8_t* out) const { memcpy(out, m_bytes.span().data(), m_bytes.size()); }

private:
    Vector<uint8_t, 128> m_bytes;
};

class VarintReader {
public:
    explicit VarintReader(const uint8_t* p)
        : m_p(p)
    {
    }
    ALWAYS_INLINE uint32_t u32()
    {
        if (!(*m_p & 0x80)) [[likely]]
            return *m_p++;
        return u32Slow();
    }
    NEVER_INLINE uint32_t u32Slow()
    {
        uint32_t v = 0;
        for (unsigned shift = 0; shift <= 28; shift += 7) {
            uint8_t b = *m_p++;
            v |= static_cast<uint32_t>(b & 0x7f) << shift;
            if (!(b & 0x80))
                break;
        }
        return v;
    }
    int32_t i32()
    {
        uint32_t v = u32();
        return static_cast<int32_t>((v >> 1) ^ -(v & 1));
    }
    uint8_t u8() { return *m_p++; }
    const uint8_t* position() const { return m_p; }

private:
    const uint8_t* m_p;
};

AtomStringImpl* Decoder::atomForOrdinal(uint32_t ordinal) const
{
    return ordinal < m_atomsByOrdinal.size() ? m_atomsByOrdinal[ordinal] : nullptr;
}

void Decoder::setAtomForOrdinal(uint32_t ordinal, AtomStringImpl& atom)
{
    if (ordinal >= m_atomsByOrdinal.size()) {
        // Payloads are far below 2^32 bytes and every numbered string is a 12+ byte record, so this is bounded by the payload.
        RELEASE_ASSERT(ordinal < m_cachedBytecode->size());
        size_t oldSize = m_atomsByOrdinal.size();
        m_atomsByOrdinal.grow(std::max<size_t>(ordinal + 1, oldSize * 2));
        std::fill(m_atomsByOrdinal.begin() + oldSize, m_atomsByOrdinal.end(), nullptr); // Vector::grow leaves pointers uninitialized
    }
    ASSERT(!m_atomsByOrdinal[ordinal]);
    atom.ref();
    m_atomsByOrdinal[ordinal] = &atom;
}

// 1- and 2-character inline strings are the bulk of minified identifiers: length 1 is SmallStrings' single-character reps; length 2 hits one lazy 64x64 table on the VM, indexed by identifier character class (shared by every Decoder, not one per retained Decoder); length 3 (module_info's minified import/export names, once past two characters), and length 2 with a character outside those classes, a small direct-mapped cache in front of the atom table.
#if USE(BUN_JSC_ADDITIONS)
namespace {

// FNV-1a, finished with a 64-bit mix. The top two values are reserved for hash-table sentinels.
class OrderHasher {
public:
    void add(uint8_t byte) { m_state = (m_state ^ byte) * 0x100000001b3ULL; }
    void add(std::span<const uint8_t> bytes)
    {
        for (auto byte : bytes)
            add(byte);
    }
    void addNumber(uint64_t value)
    {
        for (unsigned shift = 0; shift < 64; shift += 8)
            add(static_cast<uint8_t>(value >> shift));
    }
    uint64_t finish() const
    {
        uint64_t h = m_state;
        h ^= h >> 33;
        h *= 0xff51afd7ed558ccdULL;
        h ^= h >> 33;
        h *= 0xc4ceb9fe1a85ec53ULL;
        h ^= h >> 33;
        return std::min<uint64_t>(h, std::numeric_limits<uint64_t>::max() - 2);
    }

private:
    uint64_t m_state { 0xcbf29ce484222325ULL };
};

// Like OrderHashSet. OrderHasher::finish() never yields the two reserved values.
using OrderHashRankMap = HashMap<uint64_t, uint32_t, WTF::IntHash<uint64_t>, WTF::UnsignedWithZeroKeyHashTraits<uint64_t>>;

} // namespace

std::optional<OrderFunctionKey> orderFunctionKey(const UnlinkedFunctionExecutable& executable, const SourceCode& source)
{
    auto at = [](std::optional<uint32_t> start, OrderFunctionKind kind) -> std::optional<OrderFunctionKey> {
        return start ? std::optional(OrderFunctionKey { *start, kind }) : std::nullopt;
    };
    // Neither has a start of its own: `source` is a builtin's, and the whole scope the class is in.
    if (executable.isBuiltinDefaultClassConstructor())
        return at(executable.classSourceStartWithoutMaterializing(), OrderFunctionKind::DefaultConstructor);
    switch (executable.parseMode()) {
    case SourceParseMode::ClassFieldInitializerMode:
        return at(executable.firstClassElementOffsetWithoutMaterializing(), OrderFunctionKind::ClassFields);
    case SourceParseMode::GeneratorBodyMode:
    case SourceParseMode::AsyncFunctionBodyMode:
    case SourceParseMode::AsyncArrowFunctionBodyMode:
    case SourceParseMode::AsyncGeneratorBodyMode:
        return at(source.startOffset(), OrderFunctionKind::InnerBody);
    default:
        return at(source.startOffset(), OrderFunctionKind::Function);
    }
}

RecordedOrderSource Decoder::orderSource() const
{
    return { m_payload, static_cast<uint32_t>(m_cachedBytecode->entryOffset()) };
}

std::optional<uint64_t> BytecodeOrderNames::nameOf(OrderFunctionKey key) const
{
    auto it = std::ranges::lower_bound(functions, key, { }, &Function::key);
    if (it == functions.end() || it->key != key || !isValidOrderHash(it->name))
        return std::nullopt;
    return it->name;
}

// Over the UTF-16 code units, so it does not depend on which width the string happens to be stored in.
template<typename CharacterType>
static uint64_t orderStringHash(std::span<const CharacterType> characters)
{
    OrderHasher hasher;
    for (char16_t unit : characters) {
        hasher.add(static_cast<uint8_t>(unit));
        hasher.add(static_cast<uint8_t>(unit >> 8));
    }
    return hasher.finish();
}

uint64_t bytecodeOrderStringHash(const StringImpl& string)
{
    return string.is8Bit() ? orderStringHash(string.span8()) : orderStringHash(string.span16());
}
#endif

static std::span<const Latin1Character> inlineStringCharacters(std::span<const uint8_t, 4> slot)
{
    static_assert(std::endian::native == std::endian::little, "inline string slots are written as a little-endian word");
    unsigned length = (slot[0] >> 2) & 3;
    return byteCast<Latin1Character>(slot.subspan(1).first(length));
}

// $ 0-9 A-Z _ a-z, in that order; 0xff for every other character.
static constexpr std::array<uint8_t, 256> identifierCharacterClasses = [] {
    std::array<uint8_t, 256> classes;
    classes.fill(0xff);
    uint8_t next = 0;
    classes['$'] = next++;
    for (unsigned character = '0'; character <= '9'; ++character)
        classes[character] = next++;
    for (unsigned character = 'A'; character <= 'Z'; ++character)
        classes[character] = next++;
    classes['_'] = next++;
    for (unsigned character = 'a'; character <= 'z'; ++character)
        classes[character] = next++;
    return classes;
}();
static_assert(identifierCharacterClasses['z'] == 63 && VM::cachedBytecodeTwoCharacterAtomsSize == 64 * 64);

Ref<AtomStringImpl> Decoder::atomForInlineString(VM& vm, std::span<const uint8_t, 4> slot)
{
    std::span<const Latin1Character> characters = inlineStringCharacters(slot);
    unsigned length = characters.size();
    if (length == 1)
        return vm.smallStrings.singleCharacterStringRep(characters[0]);
    if (length == 2) {
        unsigned first = identifierCharacterClasses[characters[0]];
        unsigned second = identifierCharacterClasses[characters[1]];
        if ((first | second) < 64) [[likely]] {
            AtomStringImpl*& entry = vm.ensureCachedBytecodeTwoCharacterAtoms()[first << 6 | second];
            if (entry) [[likely]]
                return *entry;
            Ref<AtomStringImpl> atom = AtomStringImpl::add(characters).releaseNonNull();
            atom->ref();
            entry = atom.ptr();
            return atom;
        }
    }
#if USE(BUN_JSC_ADDITIONS)
    uint32_t packed = characters[0] | characters[1] << 8 | (length == 3 ? characters[2] << 16 : 0xff0000);
    AtomStringImpl*& entry = vm.ensureCachedBytecodeThreeCharacterAtoms()[(packed * 0x9E3779B1u) >> (32 - VM::cachedBytecodeThreeCharacterAtomsLog2Size)];
    if (entry && entry->length() == length && entry->is8Bit()) [[likely]] {
        auto cached = entry->span8();
        if (cached[0] == characters[0] && cached[1] == characters[1] && (length == 2 || cached[2] == characters[2])) [[likely]]
            return *entry;
    }
    Ref<AtomStringImpl> atom = AtomStringImpl::add(characters).releaseNonNull();
    atom->ref();
    if (AtomStringImpl* evicted = std::exchange(entry, atom.ptr()))
        evicted->deref();
    return atom;
#else
    return AtomStringImpl::add(characters).releaseNonNull();
#endif
}

String Decoder::stringForInlineString(std::span<const uint8_t, 4> slot)
{
    return StringImpl::create(inlineStringCharacters(slot));
}

ALWAYS_INLINE DecoderStringTable& Decoder::externalStrings()
{
    if (!m_externalStrings) [[unlikely]] {
        m_externalStrings = m_vm.clientData ? m_vm.clientData->decoderStringTable() : nullptr;
        RELEASE_ASSERT_WITH_MESSAGE(m_externalStrings, "bytecode payload uses an external string table but the embedder did not provide one");
    }
    return *m_externalStrings;
}

Ref<AtomStringImpl> Decoder::atomForExternalString(uint32_t ordinal)
{
    return externalStrings().atomFor(m_vm, ordinal);
}

JSString* Decoder::jsStringForExternalString(uint32_t ordinal)
{
    return externalStrings().jsStringFor(m_vm, ordinal);
}

String Decoder::stringForExternalString(uint32_t ordinal)
{
    return externalStrings().stringFor(ordinal);
}

WTF_MAKE_TZONE_ALLOCATED_IMPL(EncoderStringTable);
WTF_MAKE_TZONE_ALLOCATED_IMPL(DecoderStringTable);

EncoderStringTable::~EncoderStringTable() = default;

uint32_t EncoderStringTable::ordinalFor(const StringImpl& string)
{
    ASSERT(!string.isSymbol() && string.length());
    auto result = m_ordinals.add(String { const_cast<StringImpl*>(&string) }, static_cast<uint32_t>(m_strings.size()));
    if (result.isNewEntry)
        m_strings.append(const_cast<StringImpl&>(string));
    return result.iterator->value;
}

uint32_t EncoderStringTable::slotFor(const StringImpl& string)
{
    RELEASE_ASSERT(!string.isSymbol()); // a slot names text; a symbol has no slot form (CachedPtr writes a record for it)
    if (!string.length())
        return VariableLengthObjectBase::emptySentinel;
    if (std::optional<uint32_t> packed = VariableLengthObjectBase::packInlineString(string))
        return *packed;
    uint32_t ordinal = ordinalFor(string);
    RELEASE_ASSERT(ordinal <= maxOrdinal);
    return VariableLengthObjectBase::externalStringTag | ordinal << 2;
}

// [u32 count][u32 offsets[count]][records: {u32 length|is8Bit<<31, u32 hash, chars, pad-to-4}...]; offsets are from the start of the blob.
Vector<uint8_t> EncoderStringTable::serialize(std::span<const uint64_t> hotStringHashes) const
{
    Vector<uint8_t> out;
    uint32_t count = static_cast<uint32_t>(m_strings.size());
    // The order the records are written in: ordinal order, unless an order file names strings to put first.
    Vector<uint32_t> order;
#if USE(BUN_JSC_ADDITIONS)
    if (!hotStringHashes.empty()) {
        OrderHashRankMap rankByHash;
        for (uint32_t rank = 0; rank < hotStringHashes.size(); ++rank) {
            if (isValidOrderHash(hotStringHashes[rank]))
                rankByHash.add(hotStringHashes[rank], rank);
        }
        Vector<std::pair<uint32_t, uint32_t>> hot; // rank, ordinal
        Vector<uint32_t> rest;
        for (uint32_t i = 0; i < count; ++i) {
            auto it = rankByHash.find(bytecodeOrderStringHash(m_strings[i].get()));
            if (it != rankByHash.end())
                hot.append({ it->value, i });
            else
                rest.append(i);
        }
        std::ranges::sort(hot);
        order.reserveInitialCapacity(count);
        for (auto [rank, ordinal] : hot)
            order.append(ordinal);
        order.appendVector(rest);
    }
#else
    UNUSED_PARAM(hotStringHashes);
#endif
    size_t header = sizeof(uint32_t) * (1 + static_cast<size_t>(count));
    size_t body = 0;
    for (auto& s : m_strings)
        body += roundUpToMultipleOf<4>(2 * sizeof(uint32_t) + s->length() * (s->is8Bit() ? sizeof(Latin1Character) : sizeof(char16_t)));
    out.grow(header + body);
    std::memset(out.mutableSpan().data(), 0, out.size());
    uint32_t* words = std::bit_cast<uint32_t*>(out.mutableSpan().data());
    words[0] = count;
    size_t offset = header;
    for (uint32_t position = 0; position < count; ++position) {
        uint32_t i = order.isEmpty() ? position : order[position];
        words[1 + i] = static_cast<uint32_t>(offset);
        const StringImpl& s = m_strings[i].get();
        uint32_t* record = std::bit_cast<uint32_t*>(out.mutableSpan().data() + offset);
        record[0] = s.length() | (s.is8Bit() ? 1u << 31 : 0);
        record[1] = s.hash();
        if (s.is8Bit())
            std::memcpy(record + 2, s.span8().data(), s.length());
        else
            std::memcpy(record + 2, s.span16().data(), s.length() * sizeof(char16_t));
        offset += roundUpToMultipleOf<4>(2 * sizeof(uint32_t) + s.length() * (s.is8Bit() ? sizeof(Latin1Character) : sizeof(char16_t)));
    }
    ASSERT(offset == out.size());
    return out;
}

DecoderStringTable::DecoderStringTable(std::span<const uint8_t> bytes)
    : m_bytes(bytes)
{
    RELEASE_ASSERT(bytes.size() >= sizeof(uint32_t) && !(std::bit_cast<uintptr_t>(bytes.data()) % alignof(uint32_t)));
    m_count = *std::bit_cast<const uint32_t*>(bytes.data());
    RELEASE_ASSERT(m_count <= (bytes.size() - sizeof(uint32_t)) / sizeof(uint32_t), m_count, bytes.size());
    if (m_count) {
        m_slotsReservation = roundUpToMultipleOf(WTF::pageSize(), static_cast<size_t>(m_count) * sizeof(uintptr_t));
        m_slots = static_cast<uintptr_t*>(OSAllocator::reserveAndCommit(m_slotsReservation, OSAllocator::FastMallocPages));
    }
}

DecoderStringTable::~DecoderStringTable()
{
    // One per VM: a Worker that exits must give back the references it took on its thread's atoms.
    for (uint32_t i = 0; i < m_count; ++i) {
        if (m_slots[i] && !isCell(m_slots[i]))
            impl(m_slots[i])->deref();
    }
    if (m_slots)
        OSAllocator::decommitAndRelease(m_slots, m_slotsReservation);
}

StringImpl* DecoderStringTable::impl(uintptr_t slot)
{
    if (isCell(slot))
        return cell(slot)->tryGetValueImpl(); // never a rope: jsStringFor made it from a resolved StringImpl
    return std::bit_cast<StringImpl*>(slot);
}

// A record as a plain, non-atom string.
Ref<StringImpl> DecoderStringTable::createImpl(const Record& r)
{
    auto create = [&](auto chars) {
        return r.length >= 48 ? StringImpl::createWithoutCopying(chars) : StringImpl::create(chars);
    };
    Ref<StringImpl> result = r.is8Bit
        ? create(std::span<const Latin1Character> { std::bit_cast<const Latin1Character*>(r.characters), r.length })
        : create(std::span<const char16_t> { std::bit_cast<const char16_t*>(r.characters), r.length });
#if USE(BUN_JSC_ADDITIONS)
    // The hash a later atomFor promotion, property-key use or map insert would otherwise compute over the characters.
    if (AtomStringImpl::isValidPrecomputedHash(r.hash))
        AtomStringImpl::adoptPrecomputedHash(result, r.hash);
#endif
    return result;
}

// The blob comes from an executable users sometimes edit; never read outside it.
DecoderStringTable::Record DecoderStringTable::record(uint32_t ordinal) const
{
    RELEASE_ASSERT(ordinal < m_count);
#if USE(BUN_JSC_ADDITIONS)
    if (m_recorder) [[unlikely]]
        m_recorder->didReadString(m_bytes, ordinal);
#endif
    const uint32_t* offsets = std::bit_cast<const uint32_t*>(m_bytes.data() + sizeof(uint32_t));
    size_t offset = offsets[ordinal];
    RELEASE_ASSERT(!(offset % 4) && offset <= m_bytes.size() && m_bytes.size() - offset >= 2 * sizeof(uint32_t), offset, m_bytes.size());
    const uint32_t* header = std::bit_cast<const uint32_t*>(m_bytes.data() + offset);
    Record result;
    result.length = header[0] & 0x7fffffffu;
    result.is8Bit = header[0] >> 31;
    static_assert(recordHashOffset == sizeof(header[0]));
    result.hash = header[1];
    result.characters = std::bit_cast<const uint8_t*>(header + 2);
    size_t byteLength = static_cast<size_t>(result.length) * (result.is8Bit ? sizeof(Latin1Character) : sizeof(char16_t));
    RELEASE_ASSERT(byteLength <= m_bytes.size() - offset - 2 * sizeof(uint32_t), ordinal, result.length, m_bytes.size());
    return result;
}

template<typename CharacterType>
static Ref<AtomStringImpl> atomize(std::span<const CharacterType> characters, uint32_t hash)
{
#if USE(BUN_JSC_ADDITIONS)
    if (!AtomStringImpl::isValidPrecomputedHash(hash)) [[unlikely]] // an edited executable; never let it pick the bucket
        return AtomStringImpl::add(characters).releaseNonNull();
#endif
    // Same threshold as CachedUniquedStringImplBase::minimumLengthToAliasPayload: long strings alias the (persistent) blob.
    WTF::HashTranslatorCharBuffer<CharacterType> hashed { characters, hash };
    if (characters.size() >= 48) {
#if USE(BUN_JSC_ADDITIONS)
        return AtomStringImpl::addWithoutCopying(hashed); // probes with the stored hash; allocates (a header only) just for a new atom
#else
        return AtomStringImpl::add(RefPtr<StringImpl> { StringImpl::createWithoutCopying(characters) }).releaseNonNull();
#endif
    }
    return AtomStringImpl::add(hashed).releaseNonNull();
}

const DecoderStringTable* Decoder::stringsToPrefetch()
{
#if USE(BUN_JSC_ADDITIONS)
    if (!m_lookedUpExternalStrings) [[unlikely]] { // ahead of externalStrings(), so that a Decoder's first (usually biggest) block is covered too
        m_lookedUpExternalStrings = true;
        if (!m_externalStrings)
            m_externalStrings = m_vm.clientData ? m_vm.clientData->decoderStringTable() : nullptr;
    }
    return m_externalStrings;
#else
    return nullptr;
#endif
}

ALWAYS_INLINE void DecoderStringTable::prefetchSlot(uint32_t ordinal) const
{
    if (ordinal >= m_count)
        return;
    __builtin_prefetch(m_slots + ordinal);
    __builtin_prefetch(offsets() + ordinal); // wasted on a populated slot; for an empty one, a miss taken alongside the slot's instead of after it (unmeasured trade)
}

template<DecoderStringTable::PrefetchFor use>
ALWAYS_INLINE void DecoderStringTable::prefetchTarget(uint32_t ordinal) const
{
    if (ordinal >= m_count)
        return;
    if (uintptr_t slot = m_slots[ordinal]) {
        if (!isCell(slot))
            __builtin_prefetch(std::bit_cast<const void*>(slot), 1); // the header atomFor ref()s / jsStringFor hands to a new cell
        else if (use == PrefetchFor::Atom)
            __builtin_prefetch(cell(slot)); // atomFor reads the cell's value; jsStringFor just returns the pointer
    } else if (size_t offset = offsets()[ordinal]; offset < m_bytes.size())
        __builtin_prefetch(m_bytes.data() + offset); // the record
}

ALWAYS_INLINE void DecoderStringTable::prefetchLookup(AtomStringTable& atoms, uint32_t ordinal) const
{
    if (ordinal >= m_count)
        return;
    if (uintptr_t slot = m_slots[ordinal]) {
        if (isCell(slot))
            __builtin_prefetch(impl(slot), 1); // atomFor's isAtom() and ref()
        return;
    }
    size_t offset = offsets()[ordinal];
    if (offset > m_bytes.size() || m_bytes.size() - offset < recordHashOffset + sizeof(uint32_t))
        return;
    uint32_t hash;
    std::memcpy(&hash, m_bytes.data() + offset + recordHashOffset, sizeof(hash)); // without record()'s checks: a bad record only wastes a prefetch here
    if (AtomStringImpl::isValidPrecomputedHash(hash))
        atoms.table().prefetchForHash(hash);
}

#if USE(BUN_JSC_ADDITIONS)
// One DecoderStringTable::prefetch* pass over elements [begin, end) of a run; ordinalAt(i) is element i's table ordinal.
template<typename OrdinalAt>
static ALWAYS_INLINE void prefetchStringSlots(const DecoderStringTable& table, unsigned begin, unsigned end, const OrdinalAt& ordinalAt)
{
    for (unsigned i = begin; i < end; ++i)
        table.prefetchSlot(ordinalAt(i));
}
template<DecoderStringTable::PrefetchFor use, typename OrdinalAt>
static ALWAYS_INLINE void prefetchStringTargets(const DecoderStringTable& table, unsigned begin, unsigned end, const OrdinalAt& ordinalAt)
{
    for (unsigned i = begin; i < end; ++i)
        table.prefetchTarget<use>(ordinalAt(i));
}
template<typename OrdinalAt>
static ALWAYS_INLINE void prefetchStringLookups(VM& vm, const DecoderStringTable& table, unsigned begin, unsigned end, const OrdinalAt& ordinalAt)
{
    AtomStringTable& atoms = *vm.atomStringTable();
    for (unsigned i = begin; i < end; ++i)
        table.prefetchLookup(atoms, ordinalAt(i));
}
#endif

// Which of the passes decodeWithStringPrefetch makes over the first prefetchWindow elements the caller already made,
// earlier, with other work since for distance.
enum class HeadPrefetch : uint8_t { None, Slots, All };

#if USE(BUN_JSC_ADDITIONS)
// decodeAt(i) over [0, size) a prefetchWindow at a time: a window's slots are prefetched while the previous window
// decodes (the first window's up front), its targets and, For::Atom, lookups in bursts right before it.
template<DecoderStringTable::PrefetchFor use, typename OrdinalAt, typename DecodeAt>
static ALWAYS_INLINE void decodeWithStringPrefetch(VM& vm, const DecoderStringTable& table, unsigned size, HeadPrefetch head, const OrdinalAt& ordinalAt, const DecodeAt& decodeAt)
{
    constexpr unsigned window = DecoderStringTable::prefetchWindow;
    if (head == HeadPrefetch::None)
        prefetchStringSlots(table, 0, std::min(size, window), ordinalAt);
    for (unsigned begin = 0; begin < size; begin += window) {
        unsigned end = std::min(size, begin + window);
        if (begin || head != HeadPrefetch::All) {
            prefetchStringTargets<use>(table, begin, end, ordinalAt);
            if constexpr (use == DecoderStringTable::PrefetchFor::Atom)
                prefetchStringLookups(vm, table, begin, end, ordinalAt);
            else
                UNUSED_PARAM(vm);
        }
        if (end < size)
            prefetchStringSlots(table, end, std::min(size, end + window), ordinalAt);
        for (unsigned i = begin; i < end; ++i)
            decodeAt(i);
    }
}
#endif

// A slot holds the one StringImpl this VM uses for that string: an atom once an identifier has asked for it, or the
// plain StringImpl a string constant made first (which atomFor then promotes or replaces).
Ref<AtomStringImpl> DecoderStringTable::atomFor(VM& vm, uint32_t ordinal)
{
    RELEASE_ASSERT(ordinal < m_count);
    uintptr_t& slot = m_slots[ordinal];
    m_atomForCalls++;
    if (slot) [[likely]] {
        StringImpl* existing = impl(slot);
        if (existing->isAtom()) [[likely]]
            return *static_cast<AtomStringImpl*>(existing);
        m_atomsPromoted++;
        Ref<AtomStringImpl> atom = AtomStringImpl::add(existing).releaseNonNull(); // makes `existing` the atom unless one already exists
        if (atom.ptr() != existing) {
            if (isCell(slot))
                cell(slot)->swapToAtomString(vm, RefPtr<AtomStringImpl> { atom.ptr() });
            else {
                atom->ref();
                slot = std::bit_cast<uintptr_t>(static_cast<StringImpl*>(atom.ptr()));
                existing->deref();
            }
        }
        return atom;
    }
    m_atomsCreated++;
    Record r = record(ordinal);
    Ref<AtomStringImpl> atom = r.is8Bit
        ? atomize(std::span { std::bit_cast<const Latin1Character*>(r.characters), r.length }, r.hash)
        : atomize(std::span { std::bit_cast<const char16_t*>(r.characters), r.length }, r.hash);
    atom->ref();
    slot = std::bit_cast<uintptr_t>(static_cast<StringImpl*>(atom.ptr()));
    return atom;
}

RefPtr<AtomStringImpl> DecoderStringTable::atomForSlot(VM& vm, uint32_t slot)
{
    if (slot == VariableLengthObjectBase::emptySentinel)
        return emptyAtom().impl();
    switch (slot & VariableLengthObjectBase::inlineStringTagMask) {
    case VariableLengthObjectBase::inlineStringTag: {
        if (!((slot >> 2) & 3))
            return nullptr;
        return Decoder::atomForInlineString(vm, asByteSpan<uint32_t, sizeof(uint32_t)>(slot));
    }
    case VariableLengthObjectBase::externalStringTag:
        if (slot >> 2 >= m_count)
            return nullptr;
        return atomFor(vm, slot >> 2);
    default:
        return nullptr;
    }
}

std::optional<uint32_t> DecoderStringTable::hashForSlot(uint32_t slot) const
{
    if (slot == VariableLengthObjectBase::emptySentinel)
        return emptyAtom().impl()->hash();
    switch (slot & VariableLengthObjectBase::inlineStringTagMask) {
    case VariableLengthObjectBase::inlineStringTag: {
        unsigned length = (slot >> 2) & 3;
        if (!length)
            return std::nullopt;
        auto bytes = asByteSpan<uint32_t, sizeof(uint32_t)>(slot);
        return StringHasher::computeHashAndMaskTop8Bits(byteCast<Latin1Character>(bytes.subspan(1).first(length)));
    }
    case VariableLengthObjectBase::externalStringTag:
        if (slot >> 2 >= m_count)
            return std::nullopt;
        return record(slot >> 2).hash;
    default:
        return std::nullopt;
    }
}

bool DecoderStringTable::slotEquals(uint32_t slot, const StringImpl& string) const
{
    ASSERT(!isCompilationThread());
    if (string.isSymbol())
        return false; // the table only ever yields plain atoms
    if (slot == VariableLengthObjectBase::emptySentinel)
        return !string.length();
    switch (slot & VariableLengthObjectBase::inlineStringTagMask) {
    case VariableLengthObjectBase::inlineStringTag: {
        unsigned length = (slot >> 2) & 3;
        if (!length || string.length() != length)
            return false;
        auto bytes = asByteSpan<uint32_t, sizeof(uint32_t)>(slot);
        return equal(&string, byteCast<Latin1Character>(bytes.subspan(1).first(length)));
    }
    case VariableLengthObjectBase::externalStringTag: {
        uint32_t ordinal = slot >> 2;
        if (ordinal >= m_count)
            return false;
        if (StringImpl* existing = m_slots[ordinal] ? impl(m_slots[ordinal]) : nullptr) {
            if (existing == &string)
                return true;
            if (existing->isAtom() && string.isAtom())
                return false;
        }
        Record r = record(ordinal);
        if (r.length != string.length())
            return false;
        return r.is8Bit
            ? equal(&string, std::span { std::bit_cast<const Latin1Character*>(r.characters), r.length })
            : equal(&string, std::span { std::bit_cast<const char16_t*>(r.characters), r.length });
    }
    default:
        return false;
    }
}

JSString* DecoderStringTable::jsStringFor(VM& vm, uint32_t ordinal)
{
    RELEASE_ASSERT(ordinal < m_count);
    uintptr_t& slot = m_slots[ordinal];
    if (isCell(slot))
        return cell(slot);
    RefPtr<StringImpl> value;
    if (!slot) {
        Record r = record(ordinal);
        if (r.length == 1) {
            char16_t c = r.is8Bit ? *r.characters : *std::bit_cast<const char16_t*>(r.characters);
            if (c <= maxSingleCharacterString)
                return vm.smallStrings.singleCharacterString(c); // already shared VM-wide; leave the slot empty
        }
        value = createImpl(r);
    } else
        value = adoptRef(*impl(slot)); // the cell takes over the table's reference
    // The impl's bytes belong to the table (or the executable), not the GC heap.
    JSString* string = JSString::createHasOtherOwner(vm, value.releaseNonNull());
    slot = std::bit_cast<uintptr_t>(string) | cellTag;
    Locker locker { m_cellsLock };
    m_cellOrdinals.append(ordinal);
    return string;
}

String DecoderStringTable::stringFor(uint32_t ordinal) const
{
    return createImpl(record(ordinal));
}

#if USE(BUN_JSC_ADDITIONS)
void DecoderStringTable::enableFirstUseRecording(BytecodeOrderRecorder& recorder)
{
    m_recorder = &recorder;
}

uint64_t DecoderStringTable::orderHashFor(uint32_t ordinal) const
{
    Record r = record(ordinal);
    if (r.is8Bit)
        return orderStringHash(std::span { r.characters, r.length });
    return orderStringHash(std::span { std::bit_cast<const char16_t*>(r.characters), r.length });
}
#endif

template<typename Visitor>
void DecoderStringTable::visitStrongReferences(Visitor& visitor, CollectionScope scope)
{
    Locker locker { m_cellsLock };
    // The verifier marks on its own behind didFinishCollection(), so the cursor of the collector stays as it is.
    if constexpr (!std::is_same_v<Visitor, SlotVisitor>) {
        for (uint32_t ordinal : m_cellOrdinals)
            visitor.appendUnbarriered(cell(m_slots[ordinal]));
        return;
    }
    // Cells visited in an earlier cycle are old and stay marked (sticky mark bits); an eden collection only needs the
    // ones created since. The constraint can run more than once per cycle, so the cursor only advances, never resets,
    // within a cycle.
    size_t from = scope == CollectionScope::Full && !m_visitedThisCycle ? 0 : m_visitedCount;
    for (size_t i = from; i < m_cellOrdinals.size(); ++i)
        visitor.appendUnbarriered(cell(m_slots[m_cellOrdinals[i]]));
    m_visitedCount = m_cellOrdinals.size();
    m_visitedThisCycle = true;
}

void DecoderStringTable::didFinishCollection()
{
    Locker locker { m_cellsLock };
    m_visitedThisCycle = false;
}

template void DecoderStringTable::visitStrongReferences(AbstractSlotVisitor&, CollectionScope);
template void DecoderStringTable::visitStrongReferences(SlotVisitor&, CollectionScope);

namespace Yarr {
enum class Flags : uint16_t;
}

template <typename T, typename = void>
struct SourceTypeImpl {
    using type = T;
};

template<typename T>
struct SourceTypeImpl<T, std::enable_if_t<!std::is_fundamental<T>::value && !std::is_same<typename T::SourceType_, void>::value>> {
    using type = typename T::SourceType_;

};

template<typename T>
using SourceType = typename SourceTypeImpl<T>::type;

// Fixed rather than the host's alignof(std::max_align_t) / pageSize(): both decide where padding goes, and both vary by platform.
static constexpr size_t encoderMaxAlignment = 8;
static constexpr size_t encoderMinPageSize = 4 * KB;

class CachedFunctionCodeBlock;
template<typename T, typename Source> class CachedWriteBarrier;

class Encoder {
    WTF_MAKE_NONCOPYABLE(Encoder);
    WTF_FORBID_HEAP_ALLOCATION;

public:
    class Allocation {
        friend class Encoder;

    public:
        NODELETE uint8_t* buffer() const { return m_buffer; }
        NODELETE ptrdiff_t offset() const { return m_offset; }

    private:
        Allocation(uint8_t* buffer, ptrdiff_t offset)
            : m_buffer(buffer)
            , m_offset(offset)
        {
        }

        uint8_t* m_buffer;
        ptrdiff_t m_offset;
    };

    // A payload that gets appended to another one (CachedBytecode::addFunctionUpdate) is read by the same Decoder as its
    // base, so it leaves its strings unnumbered rather than collide with numbers the base already handed out.
    enum class NumberStrings : bool { No, Yes };
    Encoder(VM& vm, FileSystem::FileHandle& fileHandle, NumberStrings numberStrings = NumberStrings::Yes, EncoderStringTable* externalStrings = nullptr, BytecodeCacheUpdatable updatable = BytecodeCacheUpdatable::Yes)
        : m_vm(vm)
        , m_fileHandle(fileHandle)
        , m_baseOffset(0)
        , m_currentPage(nullptr)
        , m_externalStrings(externalStrings)
        , m_numberStrings(numberStrings == NumberStrings::Yes)
        , m_updatable(updatable == BytecodeCacheUpdatable::Yes)
    {
        allocateNewPage();
    }

    EncoderStringTable* LEGACY_NODELETE externalStrings() { return m_externalStrings; }

    // Every function nested in a class with private names has the class's private-name environment; the
    // encoded entries are written once per distinct environment and shared.
    struct SharedPrivateNameEnvironment {
        unsigned hash;
        Vector<std::pair<const UniquedStringImpl*, uint16_t>> entries;
        ptrdiff_t elements;
    };
    std::optional<ptrdiff_t> sharedPrivateNameEnvironment(unsigned hash, const Vector<std::pair<const UniquedStringImpl*, uint16_t>>& entries) const
    {
        for (const auto& shared : m_sharedPrivateNameEnvironments) {
            // Pair by pair: Vector's operator== would memcmp the pairs' padding too.
            if (shared.hash == hash && std::ranges::equal(shared.entries, entries))
                return shared.elements;
        }
        return std::nullopt;
    }
    void addSharedPrivateNameEnvironment(unsigned hash, Vector<std::pair<const UniquedStringImpl*, uint16_t>>&& entries, ptrdiff_t elements)
    {
        m_sharedPrivateNameEnvironments.append({ hash, WTF::move(entries), elements });
    }

    bool updatable() const { return m_updatable; }

    VM& vm() { return m_vm; }

    Allocation malloc(unsigned size, size_t alignment)
    {
        RELEASE_ASSERT(size);
        ptrdiff_t offset;
        if (m_currentPage->malloc(size, alignment, offset))
            return Allocation { m_currentPage->buffer() + offset, m_baseOffset + offset };
        allocateNewPage(size);
        return malloc(size, alignment);
    }

    template<PayloadType T, typename... Args>
    T* malloc(Args&&... args)
    {
        return new (malloc(sizeof(T), alignof(T)).buffer()) T(std::forward<Args>(args)...);
    }

    template<typename T, typename SourceArg>
    T* mallocFor(const SourceArg& source)
    {
        size_t tail = 0;
        if constexpr (requires { T::tailSize(*this, source); })
            tail = T::tailSize(*this, source);
        else if constexpr (requires { T::tailSize(source); })
            tail = T::tailSize(source);
        static_assert(PayloadType<T>);
        return new (malloc(sizeof(T) + tail, alignof(T)).buffer()) T();
    }

    ptrdiff_t currentOffset() const { return m_baseOffset + m_currentPage->size(); }

    // For an allocation whose size depends on where it lands: a record that stores its own offset as a varint.
    template<typename SizeAt>
    Allocation mallocPlaced(size_t alignment, const SizeAt& sizeAt)
    {
        ptrdiff_t offset = m_baseOffset + roundUpToMultipleOf(static_cast<ptrdiff_t>(alignment), static_cast<ptrdiff_t>(m_currentPage->size()));
        unsigned size = sizeAt(offset);
        ptrdiff_t pageOffset;
        if (!m_currentPage->malloc(size, alignment, pageOffset)) {
            // A fresh page starts max-aligned, so the allocation lands at its base.
            offset = m_baseOffset + roundUpToMultipleOf(static_cast<ptrdiff_t>(encoderMaxAlignment), static_cast<ptrdiff_t>(m_currentPage->size()));
            size = sizeAt(offset);
            allocateNewPage(size);
            bool fits = m_currentPage->malloc(size, alignment, pageOffset);
            RELEASE_ASSERT(fits);
        }
        RELEASE_ASSERT(m_baseOffset + pageOffset == offset);
        return Allocation { m_currentPage->buffer() + pageOffset, offset };
    }

    std::span<const uint8_t> bytesAt(ptrdiff_t offset, size_t size) { return mutableBytesAt(offset, size); }
    std::span<uint8_t> mutableBytesAt(ptrdiff_t offset, size_t size)
    {
        ptrdiff_t baseOffset = 0;
        for (auto& page : m_pages) {
            if (offset - baseOffset < static_cast<ptrdiff_t>(page.size()))
                return page.mutableSpan().subspan(offset - baseOffset, size);
            baseOffset += page.size();
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    ptrdiff_t offsetOf(const void* address)
    {
        ptrdiff_t offset;
        ptrdiff_t baseOffset = 0;
        for (const auto& page : m_pages) {
            if (page.getOffset(address, offset))
                return baseOffset + offset;
            baseOffset += page.size();
        }
        RELEASE_ASSERT_NOT_REACHED();
        return 0;
    }

    void cachePtr(const void* ptr, ptrdiff_t offset)
    {
        m_ptrToOffsetMap.add(ptr, offset);
    }

    // Byte-identical immutable arrays (instruction streams, expression info, jump tables of small functions repeat a lot)
    // are stored once; later occurrences point at the first. Decoded objects are per code block either way.
    std::optional<ptrdiff_t> existingIdenticalArray(std::span<const uint8_t> bytes, unsigned hash, size_t alignment)
    {
        auto it = m_arraysByHash.find(hash);
        if (it == m_arraysByHash.end())
            return std::nullopt;
        for (auto [candidate, size] : it->value) {
            // An earlier copy made for a less-aligned element type may sit at an offset this one cannot use.
            if (size == bytes.size() && !(candidate % alignment) && equalSpans(bytesAt(candidate, size), bytes))
                return candidate;
        }
        return std::nullopt;
    }
    void registerArray(unsigned hash, ptrdiff_t offset, size_t size)
    {
        m_arraysByHash.add(hash, Vector<std::pair<ptrdiff_t, size_t>, 1> { }).iterator->value.append({ offset, size });
    }

    // Non-symbol strings decode to AtomStringImpl::add(characters), so two records with the same characters decode to the
    // same atom: write the characters once and point every user at them.
    std::optional<ptrdiff_t> cachedOffsetForStringContents(const StringImpl& string)
    {
        if (string.isSymbol() || !string.length())
            return std::nullopt;
        auto it = m_stringsByContents.find(String(const_cast<StringImpl*>(&string)));
        if (it == m_stringsByContents.end())
            return std::nullopt;
        return it->value;
    }
    void cacheStringContents(const StringImpl& string, ptrdiff_t offset)
    {
        if (string.isSymbol() || !string.length())
            return;
        m_stringsByContents.add(String(const_cast<StringImpl*>(&string)), offset);
    }

    std::optional<ptrdiff_t> cachedOffsetForPtr(const void* ptr)
    {
        auto it = m_ptrToOffsetMap.find(ptr);
        if (it == m_ptrToOffsetMap.end())
            return std::nullopt;
        return { it->value };
    }

    void addLeafExecutable(const UnlinkedFunctionExecutable* executable, ptrdiff_t offset)
    {
        m_leafExecutables.add(executable, offset);
    }

    // Layout: a code block's own arrays and its children's executable records are written contiguously; the children's
    // bodies follow breadth-first, and data that is only read on rare paths (expression info) goes after every body.
    // Decoding one block then reads one contiguous run of the payload rather than records scattered through every
    // descendant's subtree, so a mapped payload pages in only what is decoded.
    struct DeferredBody {
        using Slot = CachedWriteBarrier<CachedFunctionCodeBlock, UnlinkedFunctionCodeBlock>;
        // In the function's record, which stays where it is until release(). Null: the record has no such slot.
        Slot* call { nullptr };
        Slot* construct { nullptr };
        WriteBarrier<UnlinkedFunctionCodeBlock> forCall;
        WriteBarrier<UnlinkedFunctionCodeBlock> forConstruct;
        // A link only: the code is written before the function's record is (placeLinkedFunction), which will point back at it.
        const UnlinkedFunctionExecutable* writtenAheadOf { nullptr };

        bool hasCode() const { return forCall || forConstruct; }
        void encode(Encoder&) const;
        bool pointBackAt(Encoder&, ptrdiff_t callRecord, ptrdiff_t constructRecord) const;
    };
    void deferBody(const UnlinkedFunctionExecutable& executable, DeferredBody&& body)
    {
#if USE(BUN_JSC_ADDITIONS)
        if (m_link) {
            deferLinkedBody(executable, WTF::move(body));
            return;
        }
#else
        UNUSED_PARAM(executable);
#endif
        m_bodies.append(WTF::move(body));
    }
    void deferCold(Function<void()>&& encodeCold)
    {
#if USE(BUN_JSC_ADDITIONS)
        if (m_link) {
            m_link->coldData.append({ m_link->linkClass, m_link->rank, m_link->nextSequence++, WTF::move(encodeCold) });
            return;
        }
#endif
        m_cold.append(WTF::move(encodeCold));
    }
    void encodeDeferred()
    {
        while (!m_bodies.isEmpty())
            m_bodies.takeFirst().encode(*this);
        while (!m_cold.isEmpty()) {
            m_cold.takeFirst()();
            RELEASE_ASSERT(m_bodies.isEmpty());
        }
    }

#if USE(BUN_JSC_ADDITIONS)
    // BytecodeLinkEncoder: bodies of every module of the link wait in one queue per region and are written region by region.
    // In file order; a head is a module's cache entry, key, top-level code and its functions' records.
    // The last region (BytecodeLinkRegions::ExpressionInfo) is what deferCold() defers.
    enum class LinkClass : uint8_t {
        EarlyHead = BytecodeLinkRegions::EarlyHeads,
        Hot = BytecodeLinkRegions::Hot,
        Unknown = BytecodeLinkRegions::Unknown,
        LateHead = BytecodeLinkRegions::LateHeads,
        Cold = BytecodeLinkRegions::Cold,
    };
    static constexpr unsigned numberOfLinkClasses = BytecodeLinkRegions::ExpressionInfo;
    struct LinkedBody {
        uint64_t rank; // HOT: the order file's; otherwise module index, then source offset (source pre-order)
        uint64_t sequence;
        unsigned module;
        DeferredBody body;
        bool operator>(const LinkedBody& other) const { return rank != other.rank ? rank > other.rank : sequence > other.sequence; }
    };
    // What deferCold() defers, with the place of the head or body it belongs to: the last region is written in the order
    // of the regions before it, so that what a run reads of it (the position tables of the code that throws) is as
    // close together as that code is. An array equal to an earlier one is shared, so it sits with its hottest user.
    struct LinkedColdData {
        LinkClass linkClass;
        uint64_t rank;
        uint64_t sequence;
        Function<void()> encode;
        bool operator<(const LinkedColdData& other) const { return std::tie(linkClass, rank, sequence) < std::tie(other.linkClass, other.rank, other.sequence); }
    };
    struct LinkState {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(LinkState);
        const BytecodeOrderNames* names { nullptr }; // of the module being added
        // How many of the order file's hot functions are functions of this link: a file that fits nothing of the program
        // should not go unnoticed. Nor should names that do not cover the code.
        BitVector matchedHotRanks;
        unsigned namedHotFunctions { 0 };
        unsigned placedHotFunctions { 0 };
        unsigned functionsWithoutName { 0 }; // of modules that have names
        Vector<LinkedColdData> coldData;
        uint64_t rank { 0 }; // of the head (its module's index) or body being encoded
        OrderHashRankMap hotRanks;
        // The functions the recorded build had and its run did not decode. Empty: the order file does not say, and
        // nothing is UNKNOWN.
        OrderHashSet knownFunctions;
        std::array<Vector<LinkedBody>, numberOfLinkClasses> queues; // min-heaps on (rank, sequence); heads have none
        // Every function code block of every module, from the moment the module is added until the link ends: a collection
        // may drop a function's code from a live executable (UnlinkedFunctionExecutable::codeBlockEdgeMayBeWeak), bodies
        // are queued long after they were generated, and expression info is encoded last.
        Vector<Strong<UnlinkedFunctionCodeBlock>> functionCodeBlocks;
        uint64_t nextSequence { 0 };
        // Where each function that has code goes, and in what order there: decided when its module is added.
        struct Placement {
            LinkClass linkClass;
            uint64_t rank;
            // Code that is written before its function's record (DeferredBody::writtenAheadOf): whether it is already,
            // and where its call and construct records are, 0 for none.
            bool isWrittenAhead { false };
            ptrdiff_t callRecord { 0 };
            ptrdiff_t constructRecord { 0 };
        };
        HashMap<const UnlinkedFunctionExecutable*, Placement> placements;
        // What is being encoded right now.
        unsigned module { 0 };
        LinkClass linkClass { LinkClass::EarlyHead };
        LinkClass openRegion { LinkClass::EarlyHead }; // regions before it are complete
    };
    void beginLink(std::span<const uint64_t> hotFunctions, std::span<const uint64_t> knownFunctions)
    {
        m_link = makeUnique<LinkState>();
        for (uint32_t rank = 0; rank < hotFunctions.size(); ++rank) {
            if (isValidOrderHash(hotFunctions[rank]))
                m_link->hotRanks.add(hotFunctions[rank], rank);
        }
        for (uint64_t hash : knownFunctions) {
            if (isValidOrderHash(hash))
                m_link->knownFunctions.add(hash);
        }
        m_link->matchedHotRanks.ensureSize(hotFunctions.size());
    }
    unsigned namedHotFunctions() const { return m_link->namedHotFunctions; }
    unsigned placedHotFunctions() const { return m_link->placedHotFunctions; }
    unsigned functionsWithoutName() const { return m_link->functionsWithoutName; }
    // The names are the embedder's, and only for as long as its add* call lasts.
    class NamesOfModuleBeingAdded {
        WTF_MAKE_NONCOPYABLE(NamesOfModuleBeingAdded);
    public:
        NamesOfModuleBeingAdded(Encoder& encoder, const BytecodeOrderNames& names)
            : m_encoder(encoder)
        {
            ASSERT(!encoder.m_link->names);
            encoder.m_link->names = &names;
        }
        ~NamesOfModuleBeingAdded() { m_encoder.m_link->names = nullptr; }
    private:
        Encoder& m_encoder;
    };
    // Top-level code of module `module` is about to be encoded.
    void enterLinkedModule(unsigned module, bool isLate)
    {
        m_link->module = module;
        m_link->linkClass = isLate ? LinkClass::LateHead : LinkClass::EarlyHead;
        m_link->rank = module;
        m_link->openRegion = m_link->linkClass;
    }
    // HOT if the recorded run ran it, UNKNOWN if the recorded build did not have it, else COLD; COLD whatever its name
    // inside COLD code or a module the run did not evaluate (its twin ran, not it). Nothing for a duplicate.
    std::optional<LinkClass> placeLinkedFunction(const UnlinkedFunctionExecutable& executable, const SourceCode& source, unsigned module, LinkClass around, UnlinkedFunctionCodeBlock* forCall, UnlinkedFunctionCodeBlock* forConstruct)
    {
        LinkState& link = *m_link;
        std::optional<uint64_t> name;
        if (auto key = orderFunctionKey(executable, source))
            name = link.names->nameOf(*key);
        auto hot = name ? link.hotRanks.find(*name) : link.hotRanks.end();
        LinkState::Placement placement { LinkClass::Cold, static_cast<uint64_t>(module) << 32 | static_cast<uint32_t>(source.startOffset()) };
        if (around <= LinkClass::Unknown) {
            if (hot != link.hotRanks.end())
                placement = { LinkClass::Hot, hot->value };
            else if (!link.knownFunctions.isEmpty() && !(name && link.knownFunctions.contains(*name)))
                placement.linkClass = LinkClass::Unknown;
        }
        if (!link.placements.add(&executable, placement).isNewEntry)
            return std::nullopt;
        if (!name && link.names->hasAny())
            link.functionsWithoutName++;
        if (hot != link.hotRanks.end() && !link.matchedHotRanks.quickSet(hot->value))
            link.namedHotFunctions++;
        if (placement.linkClass == LinkClass::Hot)
            link.placedHotFunctions++;
        if (placement.linkClass == LinkClass::Hot && around == LinkClass::Unknown) {
            DeferredBody body;
            if (forCall)
                body.forCall.setWithoutWriteBarrier(forCall);
            if (forConstruct)
                body.forConstruct.setWithoutWriteBarrier(forConstruct);
            body.writtenAheadOf = &executable;
            queueLinkedBody(placement, module, WTF::move(body));
        }
        return placement.linkClass;
    }

    void rootUntilLinkEnds(UnlinkedFunctionCodeBlock* codeBlock)
    {
        m_link->functionCodeBlocks.append(Strong<UnlinkedFunctionCodeBlock>(m_vm, codeBlock));
    }
    void encodeLinkedBodies(LinkClass region)
    {
        m_link->openRegion = region;
        auto& queue = m_link->queues[static_cast<unsigned>(region)];
        while (!queue.isEmpty()) {
            std::ranges::pop_heap(queue, std::greater<> { });
            LinkedBody body = queue.takeLast();
            m_link->module = body.module;
            m_link->linkClass = region;
            m_link->rank = body.rank;
            body.body.encode(*this);
        }
    }
    bool hasQueuedLinkedBodies() const
    {
        return std::ranges::any_of(m_link->queues, [](auto& queue) { return !queue.isEmpty(); });
    }
    void encodeLinkedCold()
    {
        RELEASE_ASSERT(!hasQueuedLinkedBodies() && m_cold.isEmpty());
        std::sort(m_link->coldData.begin(), m_link->coldData.end());
        for (auto& data : m_link->coldData)
            data.encode();
        RELEASE_ASSERT(!hasQueuedLinkedBodies());
        m_link->coldData.clear();
        m_link->functionCodeBlocks.clear();
    }
    void alignCurrentPageEnd() { m_currentPage->alignEnd(); }
#endif
    uint32_t nextStringOrdinal() { return m_numberStrings ? m_nextStringOrdinal++ : std::numeric_limits<uint32_t>::max(); }

    // Content-sharing of arrays is only on while a code block encodes the arrays that may lie outside the block's own region.
    class ShareableArrayScope {
    public:
        ShareableArrayScope(Encoder& encoder)
            : m_encoder(encoder)
            , m_previous(std::exchange(encoder.m_arraySharingEnabled, true))
        {
        }
        ~ShareableArrayScope() { m_encoder.m_arraySharingEnabled = m_previous; }

    private:
        Encoder& m_encoder;
        bool m_previous;
    };
    bool arraySharingEnabled() const { return m_arraySharingEnabled; }

    RefPtr<CachedBytecode> release(BytecodeCacheError& error, uint32_t* payloadSizeSlot = nullptr)
    {
        if (!m_currentPage)
            return nullptr;
        m_currentPage->alignEnd();

        size_t size = m_baseOffset + m_currentPage->size();
        if (payloadSizeSlot) {
            RELEASE_ASSERT(size <= std::numeric_limits<uint32_t>::max());
            *payloadSizeSlot = static_cast<uint32_t>(size);
        }

        if (m_fileHandle) {
            return releaseMapped(error);
        }

        auto buffer = MallocSpan<uint8_t, VMMalloc>::malloc(size);
        auto bufferSpan = buffer.mutableSpan();
        for (const auto& page : m_pages)
            memcpySpan(consumeSpan(bufferSpan, page.size()), page.span());
        RELEASE_ASSERT(bufferSpan.empty());
        return CachedBytecode::create(WTF::move(buffer), WTF::move(m_leafExecutables));
    }

private:
    RefPtr<CachedBytecode> releaseMapped(BytecodeCacheError& error)
    {
        size_t size = m_baseOffset + m_currentPage->size();
        if (!m_fileHandle.truncate(size)) {
            error = BytecodeCacheError::StandardError(errno);
            return nullptr;
        }

        for (const auto& page : m_pages) {
            auto bytesWritten = m_fileHandle.write(page.span());
            if (!bytesWritten) {
                error = BytecodeCacheError::StandardError(errno);
                return nullptr;
            }

            if (*bytesWritten != page.size()) {
                error = BytecodeCacheError::WriteError(*bytesWritten, page.size());
                return nullptr;
            }
        }

        auto mappedFileData = m_fileHandle.map(FileSystem::MappedFileMode::Private);
        if (!mappedFileData) {
            error = BytecodeCacheError::StandardError(errno);
            return nullptr;
        }

        return CachedBytecode::create(WTF::move(*mappedFileData), WTF::move(m_leafExecutables));
    }

    class Page {
    public:
        Page(size_t size)
            : m_buffer(MallocSpan<uint8_t, VMMalloc>::zeroedMalloc(size)) // alignment gaps end up in the file: keep them deterministic
        {
        }

        bool malloc(size_t size, size_t alignment, ptrdiff_t& result)
        {
            ASSERT(alignment && alignment <= encoderMaxAlignment && isPowerOfTwo(alignment));
            ptrdiff_t offset = roundUpToMultipleOf(alignment, m_offset);
            if (static_cast<size_t>(offset + size) > capacity())
                return false;

            result = offset;
            m_offset = offset + size;
            return true;
        }

        // FIXME: Port call sites for span() / mutableSpan() and remove.
        NODELETE const uint8_t* buffer() const { return m_buffer.span().data(); }
        NODELETE uint8_t* buffer() { return m_buffer.mutableSpan().data(); }
        size_t size() const { return static_cast<size_t>(m_offset); }

        std::span<uint8_t> mutableSpan() LIFETIME_BOUND { return m_buffer.mutableSpan().first(size()); }
        std::span<const uint8_t> span() const LIFETIME_BOUND { return m_buffer.span().first(size()); }

        NODELETE bool getOffset(const void* address, ptrdiff_t& result) const
        {
            auto* addr = static_cast<const uint8_t*>(address);
            auto* bufferStart = buffer();
            if (addr >= bufferStart && addr < bufferStart + m_offset) {
                result = addr - bufferStart;
                return true;
            }
            return false;
        }

        NODELETE void alignEnd()
        {
            ptrdiff_t size = roundUpToMultipleOf(encoderMaxAlignment, m_offset);
            if (size == m_offset)
                return;
            RELEASE_ASSERT(static_cast<size_t>(size) <= capacity());
            m_offset = size;
        }

    private:
        size_t capacity() const { return m_buffer.sizeInBytes(); }

        MallocSpan<uint8_t, VMMalloc> m_buffer;
        ptrdiff_t m_offset { 0 };
    };

#if USE(BUN_JSC_ADDITIONS)
    void queueLinkedBody(LinkState::Placement placement, unsigned module, DeferredBody&& body)
    {
        LinkState& link = *m_link;
        // A region that is complete takes nothing more: what should have gone there goes where it still can.
        ASSERT(placement.linkClass >= link.openRegion);
        if (placement.linkClass < link.openRegion)
            placement.linkClass = link.openRegion == LinkClass::LateHead ? LinkClass::Cold : link.openRegion;
        auto& queue = link.queues[static_cast<unsigned>(placement.linkClass)];
        queue.append(LinkedBody { placement.rank, link.nextSequence++, module, WTF::move(body) });
        std::ranges::push_heap(queue, std::greater<> { });
    }

    // The function's record was just written.
    void deferLinkedBody(const UnlinkedFunctionExecutable& executable, DeferredBody&& body)
    {
        LinkState& link = *m_link;
        ASSERT(!link.names);
        // A function that had code when its module was added still has it (VM::keepsUnlinkedCode), and no other has.
        auto placement = link.placements.find(&executable);
        ASSERT(body.hasCode() == (placement != link.placements.end()));
        if (!body.hasCode())
            return;
        if (placement != link.placements.end() && placement->value.isWrittenAhead) {
            if (body.pointBackAt(*this, placement->value.callRecord, placement->value.constructRecord))
                return;
            placement = link.placements.end();
        }
        if (placement == link.placements.end()) {
            // Its code changed during the link, which it should not: keep what it has now, with the code nothing ran.
            ASSERT_NOT_REACHED();
            for (auto* codeBlock : { body.forCall.get(), body.forConstruct.get() }) {
                if (codeBlock)
                    rootUntilLinkEnds(codeBlock);
            }
            link.functionsWithoutName++;
            queueLinkedBody({ LinkClass::Cold, static_cast<uint64_t>(link.module) << 32 | std::numeric_limits<uint32_t>::max() }, link.module, WTF::move(body));
            return;
        }
        queueLinkedBody(placement->value, link.module, WTF::move(body));
    }
    void didWriteAhead(const UnlinkedFunctionExecutable& executable, ptrdiff_t callRecord, ptrdiff_t constructRecord)
    {
        auto& placement = m_link->placements.find(&executable)->value;
        placement.isWrittenAhead = true;
        placement.callRecord = callRecord;
        placement.constructRecord = constructRecord;
    }
#endif

    void allocateNewPage(size_t size = 0)
    {
        static constexpr size_t minPageSize = encoderMinPageSize;
        if (m_currentPage) {
            m_currentPage->alignEnd();
            m_baseOffset += m_currentPage->size();
        }
        // Grow geometrically so offsetOf()/bytesAt(), which walk the page list, stay cheap on large payloads.
        size_t preferred = minPageSize << std::min<size_t>(m_pages.size() + 4, 14);
        if (size < preferred)
            size = preferred;
        else
            size = roundUpToMultipleOf(minPageSize, size);
        m_pages.append(Page { size });
        m_currentPage = &m_pages.last();
    }

    VM& m_vm;
    FileSystem::FileHandle& m_fileHandle;
    ptrdiff_t m_baseOffset;
    Page* m_currentPage;
    Vector<Page> m_pages;
    HashMap<const void*, ptrdiff_t> m_ptrToOffsetMap;
    HashMap<String, ptrdiff_t> m_stringsByContents; // keyed by contents (StringHash), not identity
    LeafExecutableMap m_leafExecutables;
    Deque<DeferredBody> m_bodies;
    Deque<Function<void()>> m_cold;
    uint32_t m_nextStringOrdinal { 0 };
    EncoderStringTable* m_externalStrings;
    bool m_numberStrings;
    bool m_updatable;
    Vector<SharedPrivateNameEnvironment> m_sharedPrivateNameEnvironments;
    bool m_arraySharingEnabled { false };
    HashMap<unsigned, Vector<std::pair<ptrdiff_t, size_t>, 1>, IntHash<unsigned>, WTF::UnsignedWithZeroKeyHashTraits<unsigned>> m_arraysByHash;
#if USE(BUN_JSC_ADDITIONS)
    std::unique_ptr<LinkState> m_link;
#endif
};

Decoder::Decoder(VM& vm, Ref<CachedBytecode> cachedBytecode, RefPtr<SourceProvider> provider)
    : m_vm(vm)
    , m_cachedBytecode(WTF::move(cachedBytecode))
    , m_payload(m_cachedBytecode->span().data())
    , m_payloadSize(m_cachedBytecode->span().size())
    , m_provider(provider)
#if USE(BUN_JSC_ADDITIONS)
    , m_canDeferIntoPayload(m_cachedBytecode->payloadIsOwnedOrPersistent())
    , m_canBorrowPayload(m_cachedBytecode->payloadIsPersistent())
#endif
{
}

Decoder::~Decoder()
{
#if USE(BUN_JSC_ADDITIONS)
    if (m_persistentPayloadIndex)
        m_vm.persistentBytecodePayloads().willDestroyDecoder(m_persistentPayloadIndex, *this);
#endif
    for (AtomStringImpl* atom : m_atomsByOrdinal) {
        if (atom)
            atom->deref();
    }
    for (auto& finalizer : m_finalizers)
        finalizer();
}

Ref<Decoder> Decoder::create(VM& vm, Ref<CachedBytecode> cachedBytecode, RefPtr<SourceProvider> provider, RecoverableCode recoverableCode)
{
    Ref decoder = adoptRef(*new Decoder(vm, WTF::move(cachedBytecode), WTF::move(provider)));
#if USE(BUN_JSC_ADDITIONS)
    if (recoverableCode == RecoverableCode::Yes && decoder->m_provider && decoder->canBorrowPayload()) {
        auto& payloads = vm.persistentBytecodePayloads();
        if (uint16_t index = payloads.indexFor(decoder->m_cachedBytecode.get(), *decoder->m_provider)) {
            decoder->m_persistentPayloadIndex = index;
            payloads.didCreateDecoder(index, decoder.get());
        }
    }
#endif
    return decoder;
}

void Decoder::cacheOffset(ptrdiff_t offset, void* ptr)
{
    m_offsetToPtrMap.add(offset, ptr);
}

std::optional<void*> Decoder::cachedPtrForOffset(ptrdiff_t offset)
{
    auto it = m_offsetToPtrMap.find(offset);
    if (it == m_offsetToPtrMap.end())
        return std::nullopt;
    return { it->value };
}

CompactTDZEnvironmentMap::Handle Decoder::handleForTDZEnvironment(CompactTDZEnvironment* environment) const
{
    auto it = m_environmentToHandleMap.find(environment);
    RELEASE_ASSERT(it != m_environmentToHandleMap.end());
    return it->value;
}

void Decoder::setHandleForTDZEnvironment(CompactTDZEnvironment* environment, const CompactTDZEnvironmentMap::Handle& handle)
{
    auto addResult = m_environmentToHandleMap.add(environment, handle);
    RELEASE_ASSERT(addResult.isNewEntry);
}

void Decoder::addLeafExecutable(const UnlinkedFunctionExecutable* executable, ptrdiff_t offset)
{
#if USE(BUN_JSC_ADDITIONS)
    // Only CachedBytecode::addFunctionUpdate reads this map, and Bun never calls it.
    UNUSED_PARAM(executable);
    UNUSED_PARAM(offset);
#else
    m_cachedBytecode->leafExecutables().add(executable, offset);
#endif
}

template<typename Functor>
void Decoder::addFinalizer(const Functor& fn)
{
    m_finalizers.append(fn);
}

RefPtr<SourceProvider> Decoder::provider() const
{
    return m_provider;
}

template<typename T>
static void encode(Encoder& encoder, T& dst, const SourceType<T>& src)
{
    if constexpr (std::is_same_v<T, SourceType<T>>)
        dst = src;
    else
        dst.encode(encoder, src);
}

template<typename T, typename... Args>
static void decode(Decoder& decoder, const T& src, SourceType<T>& dst, Args... args)
{
    if constexpr (std::is_same_v<T, SourceType<T>>)
        dst = src;
    else
        src.decode(decoder, dst, args...);
}

template<typename Source>
class CachedObject {
    WTF_MAKE_NONCOPYABLE(CachedObject);

public:
    using SourceType_ = Source;

    CachedObject() = default;

    inline void* operator new(size_t, void* where) { return where; }
    void* operator new[](size_t, void* where) { return where; }

    // Copied from WTF_FORBID_HEAP_ALLOCATION, since we only want to allow placement new
    void* operator new(size_t) = delete;
    void operator delete(void*) = delete;
    void* operator new[](size_t size) = delete;
    void operator delete[](void*) = delete;
    void* operator new(size_t, NotNullTag, void* location) = delete;
};

template<typename Source>
class VariableLengthObject : public CachedObject<Source>, VariableLengthObjectBase {
    template<typename, typename>
    friend class CachedPtr;
    friend struct CachedPtrOffsets;

public:
    using typename VariableLengthObjectBase::Offset;

    VariableLengthObject()
        : VariableLengthObjectBase(s_invalidOffset)
    {
    }

    NODELETE bool isEmpty() const
    {
        return m_offset == s_invalidOffset;
    }

    // Encoder side: where this object's payload landed, as a payload offset (encoder pages are not contiguous in memory,
    // so `this + m_offset` is only meaningful once decoded).
    ptrdiff_t payloadOffsetInEncoder(Encoder& encoder) const { return encoder.offsetOf(&this->m_offset) + this->m_offset; }
    // Encoder side: point at something already written instead of allocating.
    void pointAtPayloadOffset(Encoder& encoder, ptrdiff_t offset) { this->m_offset = safeCast<Offset>(offset - encoder.offsetOf(&this->m_offset)); }

    // A 1-3 character Latin-1 string that decodes to an atom fits in the 4-byte slot that would otherwise hold the offset
    // of its record: low two bits 01 (record offsets are multiples of 4 and the empty sentinel ends in 11), then the
    // length, then the characters. Minified code is mostly such names.
    bool tryEncodeInlineString(const StringImpl& string)
    {
        std::optional<uint32_t> packed = packInlineString(string);
        if (!packed)
            return false;
        m_offset = std::bit_cast<Offset>(*packed);
        return true;
    }
    bool LEGACY_NODELETE hasInlineString() const { return (static_cast<uint32_t>(m_offset) & inlineStringTagMask) == inlineStringTag; }
    // The slot as a plain value, for owners whose kind byte says it holds one rather than an offset.
    uint32_t LEGACY_NODELETE rawSlot() const { return std::bit_cast<uint32_t>(m_offset); }
    void setRawSlot(uint32_t value) { m_offset = std::bit_cast<Offset>(value); }
    Ref<AtomStringImpl> inlineString(Decoder& decoder) const { return decoder.atomForInlineString(asByteSpan<Offset, sizeof(Offset)>(m_offset)); }
    String inlinePlainString() const { return Decoder::stringForInlineString(asByteSpan<Offset, sizeof(Offset)>(m_offset)); }

    // A ≥4-char non-symbol string held in the embedder's shared EncoderStringTable/DecoderStringTable: the slot is an ordinal into that one process-wide table, so every chunk's payload carries 4 bytes instead of a full record. Tag 10 is the value low-two-bits neither a 4-aligned record offset (00), an inline string (01), nor the empty sentinel (11) can produce.
    bool LEGACY_NODELETE hasExternalString() const { return (static_cast<uint32_t>(m_offset) & inlineStringTagMask) == externalStringTag; }
    uint32_t LEGACY_NODELETE externalStringOrdinal() const { return static_cast<uint32_t>(std::bit_cast<uint32_t>(m_offset)) >> 2; }
    bool tryEncodeExternalString(Encoder& encoder, const StringImpl& string)
    {
        if (!encoder.externalStrings() || string.isSymbol() || !string.length())
            return false;
        uint32_t ordinal = encoder.externalStrings()->ordinalFor(string);
        if (ordinal > EncoderStringTable::maxOrdinal) [[unlikely]]
            return false;
        m_offset = std::bit_cast<Offset>(externalStringTag | ordinal << 2);
        return true;
    }

protected:
    NODELETE const uint8_t* buffer() const
    {
        ASSERT(!isEmpty());
        return std::bit_cast<const uint8_t*>(this) + m_offset;
    }

    template<typename T>
    NODELETE const T* buffer() const
    {
        ASSERT(!(std::bit_cast<uintptr_t>(buffer()) % alignof(T)));
        return std::bit_cast<const T*>(buffer());
    }

    uint8_t* allocate(Encoder& encoder, size_t size, size_t alignment)
    {
        ptrdiff_t offsetOffset = encoder.offsetOf(&m_offset);
        auto result = encoder.malloc(size, alignment);
        m_offset = safeCast<Offset>(result.offset() - offsetOffset);
        return result.buffer();
    }

    template<typename T>
#if CPU(ARM64) && CPU(ADDRESS32)
    // FIXME: Remove this once it's no longer needed and LLVM doesn't miscompile us:
    // <rdar://problem/49792205>
    __attribute__((optnone))
#endif
    T* allocate(Encoder& encoder, unsigned size = 1)
    {
        static_assert(PayloadType<T>);
        uint8_t* result = allocate(encoder, sizeof(T) * size, alignof(T));
        ASSERT(!(std::bit_cast<uintptr_t>(result) % alignof(T)));
        return new (result) T[size];
    }

    // For arrays whose encoding is a plain copy of the source bytes: share an earlier identical array if there is one.
    void allocateOrShareBytes(Encoder& encoder, std::span<const uint8_t> bytes, size_t alignment)
    {
        unsigned hash = StringHasher::computeHashAndMaskTop8Bits(bytes) ^ static_cast<unsigned>(bytes.size());
        if (encoder.arraySharingEnabled()) {
            if (auto existing = encoder.existingIdenticalArray(bytes, hash, alignment)) {
                m_offset = safeCast<Offset>(*existing - encoder.offsetOf(&m_offset));
                return;
            }
        }
        ptrdiff_t offsetOffset = encoder.offsetOf(&m_offset);
        auto result = encoder.malloc(bytes.size(), alignment);
        m_offset = safeCast<Offset>(result.offset() - offsetOffset);
        memcpySpan(std::span { result.buffer(), bytes.size() }, bytes);
        encoder.registerArray(hash, result.offset(), bytes.size());
    }

    // One T followed, in the same allocation, by the variable-length tail T asks for (see VarintWriter).
    template<typename T, typename SourceArg>
    T* allocateFor(Encoder& encoder, const SourceArg& source)
    {
        size_t tail = 0;
        if constexpr (requires { T::tailSize(encoder, source); })
            tail = T::tailSize(encoder, source);
        else if constexpr (requires { T::tailSize(source); })
            tail = T::tailSize(source);
        static_assert(PayloadType<T>);
        uint8_t* result = allocate(encoder, sizeof(T) + tail, alignof(T));
        return new (result) T();
    }

private:
    constexpr static Offset s_invalidOffset = std::numeric_limits<Offset>::max();
};

template<typename T, typename Source = SourceType<T>>
class CachedArray : public VariableLengthObject<Source*> {
public:
    void encode(Encoder& encoder, const Source* array, unsigned size)
    {
        if (!size)
            return;
        if constexpr (std::is_same_v<T, Source> && std::is_trivially_copyable_v<T>) {
            this->allocateOrShareBytes(encoder, std::span { std::bit_cast<const uint8_t*>(array), sizeof(T) * size }, alignof(T));
            return;
        }
        T* dst = this->template allocate<T>(encoder, size);
        for (unsigned i = 0; i < size; ++i)
            ::JSC::encode(encoder, dst[i], array[i]);
    }

    template<typename... Args>
    void decode(Decoder& decoder, Source* array, unsigned size, Args... args) const
    {
        if (!size)
            return;
        const T* buffer = this->template buffer<T>();
        for (unsigned i = 0; i < size; ++i)
            ::JSC::decode(decoder, buffer[i], array[i], args...);
    }

    // Raw view of the encoded elements, for element types whose encoding is the identity.
    const T* borrow() const
    {
        static_assert(std::is_same_v<T, Source> && std::is_trivially_copyable_v<T>);
        return this->isEmpty() ? nullptr : this->template buffer<T>();
    }
    const void* rawElements() const { return this->isEmpty() ? nullptr : this->buffer(); } // decoded side only
};

#if USE(BUN_JSC_ADDITIONS)
// A cached type declares `static constexpr bool isSingleOwner = true` when the Encoder
// only ever reaches it through one CachedPtr, so there is nothing for the
// ptr <-> offset maps to deduplicate on either side.
template<typename T> inline constexpr bool isSingleOwnerCachedType = requires { T::isSingleOwner; };

// A cached type declares `static constexpr bool decodesToCanonicalObject = true` when its
// decode() returns a +1 reference to an object that is already unique for its content
// (atoms, registry symbols), so shared references can be re-decoded instead of mapped.
template<typename T> inline constexpr bool isCanonicalCachedType = requires { T::decodesToCanonicalObject; };
#endif

class CachedUniquedStringImpl;
class CachedStringImpl;

template<typename T, typename Source = SourceType<T>>
class CachedPtr : public VariableLengthObject<Source*> {
    template<typename, typename, typename>
    friend class CachedRefPtr;

    friend struct CachedPtrOffsets;

public:
    static constexpr bool holdsString = std::is_same_v<T, CachedUniquedStringImpl> || std::is_same_v<T, CachedStringImpl>;

    void encode(Encoder& encoder, const Source* src)
    {
        if (!src)
            return;
        if constexpr (holdsString) {
            if (!encoder.externalStrings() && this->tryEncodeInlineString(*src))
                return;
            if (this->tryEncodeExternalString(encoder, *src))
                return;
        }

        if constexpr (requires (Encoder& e, const Source& s) { T::create(e, s); }) {
            // Code blocks write their arrays first and their record after, so they place themselves.
            T* record = T::create(encoder, *src);
            this->m_offset = safeCast<VariableLengthObjectBase::Offset>(encoder.offsetOf(record) - encoder.offsetOf(&this->m_offset));
            return;
        } else
#if USE(BUN_JSC_ADDITIONS)
        if constexpr (isSingleOwnerCachedType<T>) {
            ASSERT(!encoder.cachedOffsetForPtr(src));
            this->template allocateFor<T>(encoder, *src)->encode(encoder, *src);
            return;
        } else
#endif
        {

        if (std::optional<ptrdiff_t> offset = encoder.cachedOffsetForPtr(src)) {
            this->m_offset = safeCast<VariableLengthObjectBase::Offset>(*offset - encoder.offsetOf(&this->m_offset));
            return;
        }
        if constexpr (holdsString) {
            if (std::optional<ptrdiff_t> offset = encoder.cachedOffsetForStringContents(*src)) {
                this->m_offset = safeCast<VariableLengthObjectBase::Offset>(*offset - encoder.offsetOf(&this->m_offset));
                encoder.cachePtr(src, *offset);
                return;
            }
        }

        T* cachedObject = this->template allocateFor<T>(encoder, *src);
        cachedObject->encode(encoder, *src);
        encoder.cachePtr(src, encoder.offsetOf(cachedObject));
        if constexpr (holdsString)
            encoder.cacheStringContents(*src, encoder.offsetOf(cachedObject));
        }
    }

    template<typename... Args>
    Source* decode(Decoder& decoder, bool& isNewAllocation, Args&&... args) const
    {
        if (this->isEmpty()) {
            isNewAllocation = false;
            return nullptr;
        }
        if constexpr (holdsString) {
            if (this->hasInlineString()) {
                isNewAllocation = true;
                return static_cast<Source*>(&this->inlineString(decoder).leakRef());
            }
            if (this->hasExternalString()) {
                isNewAllocation = true;
                return static_cast<Source*>(&decoder.atomForExternalString(this->externalStringOrdinal()).leakRef());
            }
        }

#if USE(BUN_JSC_ADDITIONS)
        if constexpr (isSingleOwnerCachedType<T>) {
            isNewAllocation = true;
            return get()->decode(decoder, std::forward<Args>(args)...);
        }
#endif

        ptrdiff_t bufferOffset = decoder.offsetOf(this->buffer());
        if (std::optional<void*> ptr = decoder.cachedPtrForOffset(bufferOffset)) {
            isNewAllocation = false;
            return static_cast<Source*>(*ptr);
        }

        isNewAllocation = true;
        Source* ptr = get()->decode(decoder, std::forward<Args>(args)...);
        decoder.cacheOffset(bufferOffset, ptr);
        return ptr;
    }

    template<typename... Args>
    Source* decode(Decoder& decoder, Args&&... args) const
    {
        bool unusedIsNewAllocation;
        return decode(decoder, unusedIsNewAllocation, std::forward<Args>(args)...);
    }

    NODELETE const T* operator->() const { return get(); }

private:
    NODELETE const T* get() const
    {
        RELEASE_ASSERT(!this->isEmpty());
        return this->template buffer<T>();
    }
};

ptrdiff_t CachedPtrOffsets::offsetOffset()
{
    return OBJECT_OFFSETOF(CachedPtr<void>, m_offset);
}

template<typename T, typename Source = SourceType<T>, typename PtrTraits = RawPtrTraits<Source>>
class CachedRefPtr : public CachedObject<RefPtr<Source, PtrTraits>> {
public:
    void encode(Encoder& encoder, const Source* src)
    {
        m_ptr.encode(encoder, src);
    }

    void encode(Encoder& encoder, const RefPtr<Source, PtrTraits> src)
    {
        encode(encoder, src.get());
    }

    RefPtr<Source, PtrTraits> decode(Decoder& decoder) const
    {
#if USE(BUN_JSC_ADDITIONS)
        if constexpr (isCanonicalCachedType<T>) {
            if (m_ptr.isEmpty())
                return nullptr;
            if constexpr (CachedPtr<T, Source>::holdsString) {
                if (m_ptr.hasInlineString())
                    return adoptRef<Source, PtrTraits>(static_cast<Source*>(&m_ptr.inlineString(decoder).leakRef()));
                if (m_ptr.hasExternalString())
                    return adoptRef<Source, PtrTraits>(static_cast<Source*>(&decoder.atomForExternalString(m_ptr.externalStringOrdinal()).leakRef()));
            }
            return adoptRef<Source, PtrTraits>(m_ptr.get()->decode(decoder));
        }
#endif
        bool isNewAllocation;
        Source* decodedPtr = m_ptr.decode(decoder, isNewAllocation);
        if (!decodedPtr)
            return nullptr;
        if (isNewAllocation) {
            decoder.addFinalizer([=] {
                WTF::DefaultRefDerefTraits<Source>::derefIfNotNull(decodedPtr);
            });
        }
        auto result = adoptRef<Source, PtrTraits>(decodedPtr);
        result->ref();
        return result;
    }

    void decode(Decoder& decoder, RefPtr<Source, PtrTraits>& src) const
    {
        src = decode(decoder);
    }

    // The characters as a plain String -- no atom table, string-table slot or GC cell involved -- for a reader that must
    // not atomize (a stack trace the collector's end phase builds).
    String decodePlainString(Decoder& decoder) const requires (CachedPtr<T, Source>::holdsString)
    {
        if (m_ptr.isEmpty())
            return String();
        if (m_ptr.hasInlineString())
            return m_ptr.inlinePlainString();
        if (m_ptr.hasExternalString())
            return decoder.stringForExternalString(m_ptr.externalStringOrdinal());
        return m_ptr.get()->decodePlainString(decoder);
    }

    // The DecoderStringTable ordinal this decodes through, for a loop that decodes many in a row to hand to
    // DecoderStringTable::prefetchSlot etc.; out of their range (ignored) for any other encoding.
    uint32_t externalStringOrdinal() const
    {
        if constexpr (CachedPtr<T, Source>::holdsString) {
            if (m_ptr.hasExternalString())
                return m_ptr.externalStringOrdinal();
        }
        return DecoderStringTable::noOrdinal;
    }

private:
    CachedPtr<T, Source> m_ptr;
};

template<typename T, typename Source = SourceType<T>>
class CachedWriteBarrier : public CachedObject<WriteBarrier<Source>> {
    friend struct CachedWriteBarrierOffsets;

public:
    NODELETE bool isEmpty() const { return m_ptr.isEmpty(); }
    const CachedPtr<T, Source>& ptr() const { return m_ptr; }

    void encode(Encoder& encoder, const WriteBarrier<Source> src)
    {
        m_ptr.encode(encoder, src.get());
    }

    // At a record that is already written, at `offset` in the payload.
    void pointAt(Encoder& encoder, ptrdiff_t offset) { m_ptr.pointAtPayloadOffset(encoder, offset); }

    void decode(Decoder& decoder, WriteBarrier<Source>& src, const JSCell* owner) const
    {
        Source* decodedPtr = m_ptr.decode(decoder);
        if (decodedPtr)
            src.set(decoder.vm(), owner, decodedPtr);
    }

private:
    CachedPtr<T, Source> m_ptr;
};

ptrdiff_t CachedWriteBarrierOffsets::ptrOffset()
{
    return OBJECT_OFFSETOF(CachedWriteBarrier<void>, m_ptr);
}

template<typename T, size_t InlineCapacity = 0, typename OverflowHandler = CrashOnOverflow, typename Malloc = WTF::VectorBufferMalloc>
class CachedVector : public VariableLengthObject<Vector<SourceType<T>, InlineCapacity, OverflowHandler, 16, Malloc>> {
public:
    template<typename VectorContainer>
    void encode(Encoder& encoder, const VectorContainer& vector)
    {
        m_size = vector.size();
        if (!m_size)
            return;
        if constexpr (std::is_same_v<T, SourceType<T>> && std::is_trivially_copyable_v<T>) {
            this->allocateOrShareBytes(encoder, std::span { std::bit_cast<const uint8_t*>(vector.span().data()), sizeof(T) * m_size }, alignof(T));
            return;
        }
        T* buffer = this->template allocate<T>(encoder, m_size);
        for (unsigned i = 0; i < m_size; ++i)
            ::JSC::encode(encoder, buffer[i], vector[i]);
    }

    template<typename Range>
    void encodeRange(Encoder& encoder, unsigned size, const Range& range)
    {
        m_size = size;
        if (!m_size)
            return;
        T* buffer = this->template allocate<T>(encoder, m_size);
        unsigned i = 0;
        for (const auto& element : range)
            buffer[i++].encode(encoder, element);
    }

    template<typename... Args, typename VectorContainer>
    void decode(Decoder& decoder, VectorContainer& vector, Args... args) const
    {
        if (!m_size)
            return;
        vector = VectorContainer(m_size);
        const T* buffer = this->template buffer<T>();
        for (unsigned i = 0; i < m_size; ++i)
            ::JSC::decode(decoder, buffer[i], vector[i], args...);
    }

    // Raw view of the encoded elements, for element types whose encoding is the identity.
    std::span<const T> borrow() const
    {
        static_assert(std::is_same_v<T, SourceType<T>> && std::is_trivially_copyable_v<T>);
        if (!m_size)
            return { };
        return { this->template buffer<T>(), m_size };
    }

    // Allocate the element slots now and let the caller encode into them later (used to keep a code block's own bytes
    // ahead of its children's records).
    template<typename VectorContainer>
    std::span<T> allocateElements(Encoder& encoder, const VectorContainer& vector)
    {
        m_size = vector.size();
        if (!m_size)
            return { };
        return { this->template allocate<T>(encoder, m_size), m_size };
    }

    // Encoder side: point at element slots an identical vector wrote earlier.
    void shareElements(Encoder& encoder, ptrdiff_t elements, unsigned size)
    {
        m_size = size;
        if (m_size)
            this->pointAtPayloadOffset(encoder, elements);
    }
    ptrdiff_t elementsOffset(Encoder& encoder) const { return this->payloadOffsetInEncoder(encoder); }

    // Encoder side: the slots allocateElements() made.
    std::span<T> mutableElements(Encoder& encoder)
    {
        if (!m_size)
            return { };
        auto bytes = encoder.mutableBytesAt(this->payloadOffsetInEncoder(encoder), sizeof(T) * m_size);
        return { reinterpret_cast<T*>(bytes.data()), m_size };
    }

    // Where the encoded elements are (decoded side), whether or not they are inside the payload; empty if none.
    std::span<const uint8_t> rawBytes() const
    {
        if (!m_size)
            return { };
        return { this->buffer(), sizeof(T) * m_size };
    }

    unsigned size() const { return m_size; }

    // The encoded elements (decoded side).
    std::span<const T> elements() const
    {
        if (!m_size)
            return { };
        return { this->template buffer<T>(), m_size };
    }

private:
    unsigned m_size;
};

// A hash table's iteration order can depend on the process (a robin-hood table seeds its hash with its own address), so
// tables are encoded in key order: by contents, then by the kind of StringImpl the key decodes to (keys equal in both
// would decode to one StringImpl, so no table holds two).
struct EncodingOrder {
    static unsigned kind(const StringImpl* string)
    {
        if (!string->isSymbol())
            return 0;
        auto& symbol = *static_cast<const SymbolImpl*>(string);
        return 1 + symbol.isRegistered() * 2 + symbol.isPrivate();
    }
    static bool less(unsigned a, unsigned b) { return a < b; }
    static bool less(const StringImpl* a, const StringImpl* b)
    {
        if (auto order = codePointCompare(StringView(*a), StringView(*b)); order != 0)
            return order < 0;
        return kind(a) < kind(b);
    }
    template<typename T, typename Traits> static bool less(const RefPtr<T, Traits>& a, const RefPtr<T, Traits>& b) { return less(a.get(), b.get()); }

    template<typename Entries, typename KeyOf>
    static void sort(Entries& entries, const KeyOf& keyOf)
    {
        std::sort(entries.begin(), entries.end(), [&](const auto& a, const auto& b) { return less(keyOf(a), keyOf(b)); });
    }
};

template<typename First, typename Second>
class CachedPair : public CachedObject<std::pair<SourceType<First>, SourceType<Second>>> {
public:
    void encode(Encoder& encoder, const std::pair<SourceType<First>, SourceType<Second>>& pair)
    {
        ::JSC::encode(encoder, m_first, pair.first);
        ::JSC::encode(encoder, m_second, pair.second);
    }

    template<typename Key, typename Value>
    void encode(Encoder& encoder, const WTF::KeyValuePair<Key, Value>& pair)
    {
        ::JSC::encode(encoder, m_first, pair.key);
        ::JSC::encode(encoder, m_second, pair.value);
    }

    void decode(Decoder& decoder, std::pair<SourceType<First>, SourceType<Second>>& pair) const
    {
        ::JSC::decode(decoder, m_first, pair.first);
        ::JSC::decode(decoder, m_second, pair.second);
    }

    const First& first() const { return m_first; }
    const Second& second() const { return m_second; }

private:
    First m_first;
    Second m_second;
};

template<typename Key, typename Value, typename HashArg = DefaultHash<SourceType<Key>>, typename KeyTraitsArg = HashTraits<SourceType<Key>>, typename MappedTraitsArg = HashTraits<SourceType<Value>>, typename TableTraits = WTF::HashTableTraits>
class CachedHashMap : public CachedObject<HashMap<SourceType<Key>, SourceType<Value>, HashArg, KeyTraitsArg, MappedTraitsArg, TableTraits>> {
    template<typename K, typename V>
    using Map = HashMap<K, V, HashArg, KeyTraitsArg, MappedTraitsArg, TableTraits>;

public:
    void encode(Encoder& encoder, const Map<SourceType<Key>, SourceType<Value>>& map)
    {
        Vector<const typename std::remove_reference_t<decltype(map)>::KeyValuePairType*> entries;
        entries.reserveInitialCapacity(map.size());
        for (auto& entry : map)
            entries.append(&entry);
        EncodingOrder::sort(entries, [](auto* entry) -> const auto& { return entry->key; });
        m_entries.encodeRange(encoder, entries.size(), entries | std::views::transform([](auto* entry) -> const auto& { return *entry; }));
    }

    // A private-name environment: its entries are shared with an identical environment written earlier (decode rebuilds
    // the map from the entries, so their order does not matter).
    void encodeShared(Encoder& encoder, const Map<SourceType<Key>, SourceType<Value>>& map)
    {
        Vector<std::pair<const UniquedStringImpl*, uint16_t>> entries;
        entries.reserveInitialCapacity(map.size());
        for (const auto& it : map)
            entries.append({ it.key.get(), it.value.bits() });
        std::sort(entries.begin(), entries.end());
        unsigned hash = computeHash(entries);
        if (auto existing = encoder.sharedPrivateNameEnvironment(hash, entries)) {
            m_entries.shareElements(encoder, *existing, map.size());
            return;
        }
        encode(encoder, map);
        if (map.size())
            encoder.addSharedPrivateNameEnvironment(hash, WTF::move(entries), m_entries.elementsOffset(encoder));
    }

    void decode(Decoder& decoder, Map<SourceType<Key>, SourceType<Value>>& map) const
    {
        SourceType<decltype(m_entries)> decodedEntries;
        m_entries.decode(decoder, decodedEntries);
        if (decodedEntries.isEmpty())
            return;
        map.reserveInitialCapacity(decodedEntries.size());
        for (auto& pair : decodedEntries)
            map.add(WTF::move(pair.first), WTF::move(pair.second));
    }

    // Straight into `map`, leaving out the entries whose encoded value `keep` rejects without decoding their key.
    template<typename Keep>
    void decodeIf(Decoder& decoder, Map<SourceType<Key>, SourceType<Value>>& map, const Keep& keep) const
    {
        auto entries = m_entries.elements();
        auto decodeEntry = [&](const auto& entry) {
            if (!keep(entry.second()))
                return;
            SourceType<Key> key;
            ::JSC::decode(decoder, entry.first(), key);
            SourceType<Value> value;
            ::JSC::decode(decoder, entry.second(), value);
            map.add(WTF::move(key), WTF::move(value));
        };
#if USE(BUN_JSC_ADDITIONS)
        if constexpr (requires(const Key& key) { key.externalStringOrdinal(); }) {
            if (const DecoderStringTable* table = decoder.stringsToPrefetch()) {
                // See DecoderStringTable::prefetchSlot. A rejected entry's key is never decoded, so its slot is left alone too.
                auto ordinalAt = [&](unsigned i) { return keep(entries[i].second()) ? entries[i].first().externalStringOrdinal() : DecoderStringTable::noOrdinal; };
                unsigned size = entries.size();
                prefetchStringSlots(*table, 0, std::min(size, DecoderStringTable::prefetchWindow), ordinalAt); // the count and the map's allocation below are its distance
                unsigned kept = 0;
                for (auto& entry : entries)
                    kept += !!keep(entry.second());
                if (!kept)
                    return;
                map.reserveInitialCapacity(kept);
                decodeWithStringPrefetch<DecoderStringTable::PrefetchFor::Atom>(decoder.vm(), *table, size, HeadPrefetch::Slots, ordinalAt, [&](unsigned i) { decodeEntry(entries[i]); });
                return;
            }
        }
#endif
        unsigned kept = 0;
        for (auto& entry : entries)
            kept += !!keep(entry.second());
        if (!kept)
            return;
        map.reserveInitialCapacity(kept);
        for (auto& entry : entries)
            decodeEntry(entry);
    }

    unsigned entryCount() const { return m_entries.size(); }

private:
    CachedVector<CachedPair<Key, Value>> m_entries;
};

template<typename Key, typename Value, typename HashArg = DefaultHash<SourceType<Key>>, typename KeyTraitsArg = HashTraits<SourceType<Key>>, typename MappedTraitsArg = HashTraits<SourceType<Value>>>
using CachedMemoryCompactLookupOnlyRobinHoodHashMap = CachedHashMap<Key, Value, HashArg, KeyTraitsArg, MappedTraitsArg, WTF::MemoryCompactLookupOnlyRobinHoodHashTableTraits>;

template<typename Key, typename Value, unsigned Capacity, typename HashArg = DefaultHash<SourceType<Key>>, typename KeyTraitsArg = HashTraits<SourceType<Key>>, typename MappedTraitsArg = HashTraits<SourceType<Value>>>
class CachedInlineMap : public CachedObject<InlineMap<SourceType<Key>, SourceType<Value>, Capacity, HashArg, KeyTraitsArg, MappedTraitsArg>> {

    using Map = InlineMap<SourceType<Key>, SourceType<Value>, Capacity, HashArg, KeyTraitsArg, MappedTraitsArg>;

public:

    void encode(Encoder& encoder, const Map& map)
    {
        SourceType<decltype(m_entries)> entriesVector(map.size());
        unsigned i = 0;
        for (const auto& it : map)
            entriesVector[i++] = { it.key, it.value };
        m_entries.encode(encoder, entriesVector); // in the map's order (declaration order while inline): it is the order global vars are created in
    }

    void decode(Decoder& decoder, Map& map) const
    {
        SourceType<decltype(m_entries)> decodedEntries;
        m_entries.decode(decoder, decodedEntries);
        map.reserveInitialCapacity(decodedEntries.size());
        for (const auto& pair : decodedEntries)
            map.add(pair.first, pair.second);
    }

private:
    CachedVector<CachedPair<Key, Value>> m_entries;
};

template<typename T>
class CachedUniquedStringImplBase : public CachedObject<T> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool decodesToCanonicalObject = true;
#endif

    // The characters follow this 12-byte header (length/flags, precomputed hash, ordinal) directly (see tailSize), instead
    // of a separately aligned allocation reached through an offset.
    static size_t tailSize(const StringImpl& string) { return Shape(string).byteLength(); }

    void encode(Encoder& encoder, const StringImpl& string)
    {
        Shape shape(string);
        m_isSymbol = shape.isSymbol;
        m_isRegistered = shape.isRegistered;
        m_isWellKnownSymbol = shape.isWellKnownSymbol;
        m_isPrivate = shape.isPrivate;
        m_is8Bit = shape.characters->is8Bit();
        m_length = shape.characters->length();
        RELEASE_ASSERT(m_length == shape.characters->length()); // fits the bitfield
        m_hash = shape.characters->hash(); // what StringImpl::hash() / the atom table use, so decode never rehashes
        m_ordinal = m_isSymbol || !m_length ? noOrdinal : encoder.nextStringOrdinal(); // see Decoder::atomForOrdinal
        if (m_is8Bit)
            memcpy(tail(), shape.characters->span8().data(), shape.byteLength());
        else
            memcpy(tail(), shape.characters->span16().data(), shape.byteLength());
    }

    UniquedStringImpl* decode(Decoder& decoder) const
    {
        if (m_ordinal != noOrdinal) {
            if (AtomStringImpl* known = decoder.atomForOrdinal(m_ordinal)) {
                known->ref();
                return static_cast<UniquedStringImpl*>(static_cast<StringImpl*>(known));
            }
        }
        auto create = [&](auto buffer) -> UniquedStringImpl* {
            if (!m_isSymbol) {
                RefPtr<AtomStringImpl> atom;
                // Long strings out of a persistent payload keep their characters in the mapping (clean, shared pages) and
                // only allocate the StringImpl header, and only once the stored-hash probe found no atom.
                WTF::HashTranslatorCharBuffer<std::remove_const_t<typename decltype(buffer)::element_type>> hashed { buffer, m_hash };
                if (buffer.size() >= minimumLengthToAliasPayload && decoder.canBorrowPayload()) {
#if USE(BUN_JSC_ADDITIONS)
                    atom = AtomStringImpl::addWithoutCopying(hashed);
#else
                        atom = AtomStringImpl::add(RefPtr<StringImpl> { StringImpl::createWithoutCopying(buffer) });
#endif
                } else
                    atom = AtomStringImpl::add(hashed);
                if (m_ordinal != noOrdinal)
                    decoder.setAtomForOrdinal(m_ordinal, *atom);
                return static_cast<UniquedStringImpl*>(static_cast<StringImpl*>(atom.leakRef()));
            }

            SymbolImpl* symbol;
            VM& vm = decoder.vm();
            if (m_isRegistered) {
                String str(buffer);
                if (m_isPrivate)
                    symbol = static_cast<SymbolImpl*>(&protect(vm.privateSymbolRegistry())->symbolForKey(str).leakRef());
                else
                    symbol = static_cast<SymbolImpl*>(&protect(vm.symbolRegistry())->symbolForKey(str).leakRef());
            } else {
                if (m_isWellKnownSymbol)
                    symbol = vm.propertyNames->builtinNames().lookUpWellKnownSymbol(buffer);
                else
                    symbol = vm.propertyNames->builtinNames().lookUpPrivateName(buffer);
                RELEASE_ASSERT(symbol);
                symbol->ref();
            }
            ASSERT(m_isWellKnownSymbol != symbol->isPrivate());
            return symbol;
        };

        if (!m_length) {
            if (m_isSymbol)
                return &SymbolImpl::createNullSymbol().leakRef();
            return RefPtr { emptyAtom().impl() }.leakRef();
        }

        return m_is8Bit ? create(span8()) : create(span16());
    }

    // For uses that only need the characters (a string constant's JSString), not an atom: no atom table involved.
    String decodePlainString(Decoder& decoder) const
    {
        if (m_isSymbol)
            return String { adoptRef(*static_cast<StringImpl*>(decode(decoder))) };
        if (!m_length)
            return emptyString();
        if (m_ordinal != noOrdinal) {
            if (AtomStringImpl* known = decoder.atomForOrdinal(m_ordinal))
                return String { known };
        }
        if (m_is8Bit) {
            if (m_length >= minimumLengthToAliasPayload && decoder.canBorrowPayload())
                return StringImpl::createWithoutCopying(span8());
            return StringImpl::create(span8());
        }
        if (m_length >= minimumLengthToAliasPayload && decoder.canBorrowPayload())
            return StringImpl::createWithoutCopying(span16());
        return StringImpl::create(span16());
    }

    static constexpr unsigned minimumLengthToAliasPayload = 48; // below this a copy is smaller than pinning part of a page
    NODELETE std::span<const Latin1Character> span8() const LIFETIME_BOUND { return { std::bit_cast<const Latin1Character*>(tail()), m_length }; }
    NODELETE std::span<const char16_t> span16() const LIFETIME_BOUND { return { std::bit_cast<const char16_t*>(tail()), m_length }; }

private:
    // What is actually stored for a given string: well-known symbols are stored by their description minus "Symbol.",
    // and Latin-1 contents are stored 8-bit even if this process's atom for them happens to be 16-bit (an equal 16-bit
    // string was atomized first), since that is not a property of the source.
    struct Shape {
        explicit Shape(const StringImpl& string)
            : characters(const_cast<StringImpl*>(&string))
            , isSymbol(string.isSymbol())
        {
            if (isSymbol) {
                SymbolImpl& symbol = static_cast<SymbolImpl&>(*characters);
                isRegistered = symbol.isRegistered();
                isPrivate = symbol.isPrivate();
                if (!symbol.isNullSymbol() && !isPrivate) {
                    isWellKnownSymbol = true;
                    characters = symbol.substring(strlen("Symbol."));
                }
            }
            if (!characters->is8Bit() && WTF::charactersAreAllLatin1(characters->span16()))
                characters = StringImpl::create8BitIfPossible(characters->span16());
        }
        size_t byteLength() const { return characters->length() * (characters->is8Bit() ? 1 : 2); }
        RefPtr<StringImpl> characters;
        bool isSymbol { false };
        bool isRegistered { false };
        bool isWellKnownSymbol { false };
        bool isPrivate { false };
    };
    const uint8_t* tail() const { return std::bit_cast<const uint8_t*>(this + 1); }
    uint8_t* tail() { return std::bit_cast<uint8_t*>(this + 1); }
    uint32_t m_length : 27;
    uint32_t m_is8Bit : 1;
    uint32_t m_isSymbol : 1;
    uint32_t m_isWellKnownSymbol : 1;
    uint32_t m_isRegistered : 1;
    uint32_t m_isPrivate : 1;
    uint32_t m_hash { 0 };
    // Distinct (non-symbol) strings are numbered in encode order; the decoder keeps the atom for each number it has seen,
    // so only the first block to name a string goes through the atom table.
    static constexpr uint32_t noOrdinal = std::numeric_limits<uint32_t>::max();
    uint32_t m_ordinal { noOrdinal };
};
class CachedUniquedStringImpl : public CachedUniquedStringImplBase<UniquedStringImpl> { };
class CachedStringImpl : public CachedUniquedStringImplBase<StringImpl> { };

class CachedString : public CachedObject<String> {
public:
    void encode(Encoder& encoder, const String& string)
    {
        m_impl.encode(encoder, static_cast<UniquedStringImpl*>(string.impl()));
    }

    String decode(Decoder& decoder) const
    {
        return String(static_cast<RefPtr<StringImpl>>(m_impl.decode(decoder)));
    }

    void decode(Decoder& decoder, String& dst) const
    {
        dst = decode(decoder);
    }

    String decodePlainString(Decoder& decoder) const { return m_impl.decodePlainString(decoder); }

    uint32_t externalStringOrdinal() const { return m_impl.externalStringOrdinal(); }

private:
    CachedRefPtr<CachedUniquedStringImpl> m_impl;
};

class CachedIdentifier : public CachedObject<Identifier> {
public:
    void encode(Encoder& encoder, const Identifier& identifier)
    {
        m_string.encode(encoder, identifier.string());
    }

    Identifier decode(Decoder& decoder) const
    {
        RefPtr<StringImpl> impl = m_string.decode(decoder).releaseImpl();
        if (!impl)
            return Identifier();
        if (impl->isAtom()) [[likely]] // hand over the reference decode took rather than ref/deref the header again
            return Identifier::fromString(decoder.vm(), adoptRef(*static_cast<AtomStringImpl*>(impl.leakRef())));
        return Identifier::fromUid(decoder.vm(), static_cast<UniquedStringImpl*>(impl.get()));
    }

    void decode(Decoder& decoder, Identifier& ident) const
    {
        ident = decode(decoder);
    }

    String decodePlainString(Decoder& decoder) const { return m_string.decodePlainString(decoder); }

    uint32_t externalStringOrdinal() const { return m_string.externalStringOrdinal(); }

private:
    CachedString m_string;
};

template<typename T>
class CachedOptional : public VariableLengthObject<std::optional<SourceType<T>>> {
public:
    void encode(Encoder& encoder, const std::optional<SourceType<T>>& source)
    {
        if (!source)
            return;

        this->template allocateFor<T>(encoder, *source)->encode(encoder, *source);
    }

    std::optional<SourceType<T>> decode(Decoder& decoder) const
    {
        if (this->isEmpty())
            return std::nullopt;

        return { this->template buffer<T>()->decode(decoder) };
    }

    void decode(Decoder& decoder, std::optional<SourceType<T>>& dst) const
    {
        dst = decode(decoder);
    }

    void encode(Encoder& encoder, const std::unique_ptr<SourceType<T>>& source)
    {
        if (!source)
            encode(encoder, std::nullopt);
        else
            encode(encoder, { *source });
    }

    SourceType<T>* decodeAsPtr(Decoder& decoder) const
    {
        RELEASE_ASSERT(!this->isEmpty());
        return this->template buffer<T>()->decode(decoder);
    }
};

class CachedSimpleJumpTable : public CachedObject<UnlinkedSimpleJumpTable> {
public:
    void encode(Encoder& encoder, const UnlinkedSimpleJumpTable& jumpTable)
    {
        m_min = jumpTable.m_min;
        m_defaultOffset = jumpTable.m_defaultOffset;
        m_isList = jumpTable.m_isList;
        m_branchOffsets.encode(encoder, jumpTable.m_branchOffsets);
    }

    void decode(Decoder& decoder, UnlinkedSimpleJumpTable& jumpTable) const
    {
        jumpTable.m_min = m_min;
        jumpTable.m_defaultOffset = m_defaultOffset;
        jumpTable.m_isList = m_isList;
        m_branchOffsets.decode(decoder, jumpTable.m_branchOffsets);
    }

private:
    int32_t m_min;
    int32_t m_defaultOffset;
    int32_t m_isList;
    CachedVector<int32_t> m_branchOffsets;
};

class CachedStringJumpTable : public CachedObject<UnlinkedStringJumpTable> {
public:
    void encode(Encoder& encoder, const UnlinkedStringJumpTable& jumpTable)
    {
        m_offsetTable.encode(encoder, jumpTable.m_offsetTable);
        m_minLength = jumpTable.m_minLength;
        m_maxLength = jumpTable.m_maxLength;
        m_defaultOffset = jumpTable.m_defaultOffset;
    }

    void decode(Decoder& decoder, UnlinkedStringJumpTable& jumpTable) const
    {
        m_offsetTable.decode(decoder, jumpTable.m_offsetTable);
        jumpTable.m_minLength = m_minLength;
        jumpTable.m_maxLength = m_maxLength;
        jumpTable.m_defaultOffset = m_defaultOffset;
    }

private:
    CachedMemoryCompactLookupOnlyRobinHoodHashMap<CachedRefPtr<CachedStringImpl>, UnlinkedStringJumpTable::OffsetLocation> m_offsetTable;
    unsigned m_minLength { 0 };
    unsigned m_maxLength { 0 };
    int32_t m_defaultOffset { 0 };
};

class CachedBitVector : public VariableLengthObject<BitVector> {
public:
    void encode(Encoder& encoder, const BitVector& bitVector)
    {
        m_numBits = safeCast<uint32_t>(bitVector.size());
        if (!m_numBits)
            return;
        size_t sizeInBytes = BitVector::byteCount(m_numBits);
        uint8_t* buffer = this->allocate(encoder, sizeInBytes, alignof(uintptr_t));
        memcpy(buffer, bitVector.words().data(), sizeInBytes);
    }

    void decode(Decoder&, BitVector& bitVector) const
    {
        if (!m_numBits)
            return;
        bitVector.ensureSize(m_numBits);
        size_t sizeInBytes = BitVector::byteCount(m_numBits);
        memcpy(bitVector.words().data(), this->buffer(), sizeInBytes);
    }

private:
    uint32_t m_numBits;
};

template<typename T, typename HashArg = DefaultHash<T>>
class CachedHashSet : public CachedObject<HashSet<SourceType<T>, HashArg>> {
public:
    void encode(Encoder& encoder, const HashSet<SourceType<T>, HashArg>& set)
    {
        SourceType<decltype(m_entries)> entriesVector(set.size());
        unsigned i = 0;
        for (const auto& item : set)
            entriesVector[i++] = item;
        EncodingOrder::sort(entriesVector, [](const auto& item) -> const auto& { return item; });
        m_entries.encode(encoder, entriesVector);
    }

    void decode(Decoder& decoder, HashSet<SourceType<T>, HashArg>& set) const
    {
        SourceType<decltype(m_entries)> entriesVector;
        m_entries.decode(decoder, entriesVector);
        for (const auto& item : entriesVector)
            set.add(item);
    }

private:
    CachedVector<T> m_entries;
};

// UnlinkedHandlerInfo keeps its HandlerType in a 2-bit bit-field; the other 30 bits would be whatever the heap held.
class CachedHandlerInfo : public CachedObject<UnlinkedHandlerInfo> {
public:
    void encode(Encoder&, const UnlinkedHandlerInfo& handlerInfo)
    {
        m_start = handlerInfo.start;
        m_end = handlerInfo.end;
        m_target = handlerInfo.target;
        m_type = static_cast<uint32_t>(handlerInfo.type());
    }

    void decode(Decoder&, UnlinkedHandlerInfo& handlerInfo) const
    {
        handlerInfo = UnlinkedHandlerInfo(m_start, m_end, m_target, static_cast<HandlerType>(m_type));
    }

private:
    uint32_t m_start;
    uint32_t m_end;
    uint32_t m_target;
    uint32_t m_type;
};

class CachedCodeBlockRareData : public CachedObject<UnlinkedCodeBlock::RareData> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif

    void encode(Encoder& encoder, const UnlinkedCodeBlock::RareData& rareData)
    {
        m_exceptionHandlers.encode(encoder, rareData.m_exceptionHandlers);
        m_outOfLineJumpTargets.encode(encoder, rareData.m_outOfLineJumpTargets);
        m_unlinkedSwitchJumpTables.encode(encoder, rareData.m_unlinkedSwitchJumpTables);
        m_unlinkedStringSwitchJumpTables.encode(encoder, rareData.m_unlinkedStringSwitchJumpTables);
        m_typeProfilerInfoMap.encode(encoder, rareData.m_typeProfilerInfoMap);
        m_opProfileControlFlowBytecodeOffsets.encode(encoder, rareData.m_opProfileControlFlowBytecodeOffsets);
        m_bitVectors.encode(encoder, rareData.m_bitVectors);
        m_constantIdentifierSets.encode(encoder, rareData.m_constantIdentifierSets);
        m_needsClassFieldInitializer = rareData.m_needsClassFieldInitializer;
        m_privateBrandRequirement = rareData.m_privateBrandRequirement;
    }

    UnlinkedCodeBlock::RareData* decode(Decoder& decoder) const
    {
        UnlinkedCodeBlock::RareData* rareData = new UnlinkedCodeBlock::RareData { };
        m_exceptionHandlers.decode(decoder, rareData->m_exceptionHandlers);
        m_outOfLineJumpTargets.decode(decoder, rareData->m_outOfLineJumpTargets);
        m_unlinkedSwitchJumpTables.decode(decoder, rareData->m_unlinkedSwitchJumpTables);
        m_unlinkedStringSwitchJumpTables.decode(decoder, rareData->m_unlinkedStringSwitchJumpTables);
        m_typeProfilerInfoMap.decode(decoder, rareData->m_typeProfilerInfoMap);
        m_opProfileControlFlowBytecodeOffsets.decode(decoder, rareData->m_opProfileControlFlowBytecodeOffsets);
        m_bitVectors.decode(decoder, rareData->m_bitVectors);
        m_constantIdentifierSets.decode(decoder, rareData->m_constantIdentifierSets);
        rareData->m_needsClassFieldInitializer = m_needsClassFieldInitializer;
        rareData->m_privateBrandRequirement = m_privateBrandRequirement;
        return rareData;
    }

private:
    CachedVector<CachedHandlerInfo> m_exceptionHandlers;
    CachedHashMap<JSInstructionStream::Offset, int> m_outOfLineJumpTargets;
    CachedVector<CachedSimpleJumpTable> m_unlinkedSwitchJumpTables;
    CachedVector<CachedStringJumpTable> m_unlinkedStringSwitchJumpTables;
    CachedHashMap<unsigned, UnlinkedCodeBlock::RareData::TypeProfilerExpressionRange> m_typeProfilerInfoMap;
    CachedVector<JSInstructionStream::Offset> m_opProfileControlFlowBytecodeOffsets;
    CachedVector<CachedBitVector> m_bitVectors;
    CachedVector<CachedHashSet<CachedRefPtr<CachedUniquedStringImpl>, IdentifierRepHash>> m_constantIdentifierSets;
    unsigned m_needsClassFieldInitializer : 1;
    unsigned m_privateBrandRequirement : 1;
    unsigned m_unused : 30 { 0 };
};

// [u32 numberOfEncodedInfo][varint chapters][varint extensions][pad to 4][payload words]
// Self-contained and position-independent, so identical ones (every async wrapper, say) are written once.
class CachedExpressionInfo : public CachedObject<ExpressionInfo> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif

    static Vector<uint8_t, 64> pack(const ExpressionInfo& info)
    {
        VarintWriter head;
        head.u32(info.m_numberOfChapters);
        head.u32(info.m_numberOfEncodedInfoExtensions);
        size_t payloadAt = roundUpToMultipleOf<4>(sizeof(uint32_t) + head.size());
        size_t payloadBytes = info.payloadSize() * sizeof(unsigned);
        Vector<uint8_t, 64> bytes;
        bytes.grow(payloadAt + payloadBytes);
        memset(bytes.mutableSpan().data(), 0, bytes.size());
        uint32_t count = info.m_numberOfEncodedInfo;
        memcpy(bytes.mutableSpan().data(), &count, sizeof(count));
        head.copyTo(bytes.mutableSpan().data() + sizeof(uint32_t));
        if (payloadBytes)
            memcpy(bytes.mutableSpan().data() + payloadAt, info.payload(), payloadBytes);
        return bytes;
    }

    std::unique_ptr<ExpressionInfo> decode(Decoder& decoder) const { return decode(decoder.canBorrowPayload()); }
    std::unique_ptr<ExpressionInfo> decode(bool borrow) const
    {
        const uint8_t* base = std::bit_cast<const uint8_t*>(this);
        VarintReader reader(base + sizeof(uint32_t));
        unsigned chapters = reader.u32();
        unsigned extensions = reader.u32();
        unsigned encodedInfo = m_numberOfEncodedInfo;
        size_t payloadAt = roundUpToMultipleOf<4>(reader.position() - base);
        size_t payloadBytes = ExpressionInfo::payloadSizeInBytes(chapters, encodedInfo, extensions);
        const unsigned* words = reinterpret_cast<const unsigned*>(base + payloadAt);
        if (borrow && payloadBytes)
            return ExpressionInfo::createBorrowed(chapters, encodedInfo, extensions, words);
        auto info = ExpressionInfo::createUninitialized(chapters, encodedInfo, extensions);
        if (payloadBytes)
            memcpy(info->payload(), words, payloadBytes);
        return info;
    }

private:
    uint32_t m_numberOfEncodedInfo;
};
static_assert(sizeof(CachedExpressionInfo) == sizeof(uint32_t) && alignof(CachedExpressionInfo) == 4);

// VariableEnvironmentEntry and PrivateNameEntry are 16 bits; held in 32 so the pairs that hold them have no padding.
template<typename Entry>
class CachedEntryBits : public CachedObject<Entry> {
public:
    void encode(Encoder&, const Entry& entry) { m_bits = std::bit_cast<uint16_t>(entry); }
    void decode(Decoder&, Entry& entry) const { entry = std::bit_cast<Entry>(static_cast<uint16_t>(m_bits)); }
    Entry decode(Decoder&) const { return std::bit_cast<Entry>(static_cast<uint16_t>(m_bits)); }

private:
    uint32_t m_bits;
};

typedef CachedHashMap<CachedRefPtr<CachedUniquedStringImpl, UniquedStringImpl, WTF::PackedPtrTraits<UniquedStringImpl>>, CachedEntryBits<PrivateNameEntry>, IdentifierRepHash, HashTraits<PackedRefPtr<UniquedStringImpl>>, PrivateNameEntryHashTraits> CachedPrivateNameEnvironment;

class CachedVariableEnvironmentRareData : public CachedObject<VariableEnvironment::RareData> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif

    void encode(Encoder& encoder, const VariableEnvironment::RareData& rareData)
    {
        m_privateNames.encode(encoder, rareData.m_privateNames);
    }

    void decode(Decoder& decoder, VariableEnvironment::RareData& rareData) const
    {
        m_privateNames.decode(decoder, rareData.m_privateNames);
    }

private:
    CachedPrivateNameEnvironment m_privateNames;
};

class CachedVariableEnvironment : public CachedObject<VariableEnvironment> {
public:
    void encode(Encoder& encoder, const VariableEnvironment& env)
    {
        m_isEverythingCaptured = env.m_isEverythingCaptured;
        m_hasAwaitUsingDeclaration = env.m_hasAwaitUsingDeclaration;
        m_map.encode(encoder, env.m_map);
        m_rareData.encode(encoder, env.m_rareData.get());
    }

    void decode(Decoder& decoder, VariableEnvironment& env) const
    {
        env.m_isEverythingCaptured = m_isEverythingCaptured;
        env.m_hasAwaitUsingDeclaration = m_hasAwaitUsingDeclaration;
        m_map.decode(decoder, env.m_map);
        if (!m_rareData.isEmpty()) {
            env.m_rareData = WTF::makeUnique<VariableEnvironment::RareData>();
            m_rareData->decode(decoder, *env.m_rareData);
        }
    }

private:
    bool m_isEverythingCaptured;
    bool m_hasAwaitUsingDeclaration;
    uint8_t m_unused[2] { };
    CachedInlineMap<CachedRefPtr<CachedUniquedStringImpl, UniquedStringImpl, WTF::PackedPtrTraits<UniquedStringImpl>>, CachedEntryBits<VariableEnvironmentEntry>, VariableEnvironment::inlineMapCapacity, IdentifierRepHash, HashTraits<PackedRefPtr<UniquedStringImpl>>, VariableEnvironmentEntryHashTraits> m_map;
    CachedPtr<CachedVariableEnvironmentRareData> m_rareData;
};

class CachedCompactTDZEnvironment : public CachedObject<CompactTDZEnvironment> {
public:
    void encode(Encoder& encoder, const CompactTDZEnvironment& env)
    {
        // A Compact is sorted by StringImpl address; decode() sorts again.
        CompactTDZEnvironment::Compact compact;
        if (std::holds_alternative<CompactTDZEnvironment::Compact>(env.m_variables))
            compact = std::get<CompactTDZEnvironment::Compact>(env.m_variables);
        else {
            for (auto& key : std::get<CompactTDZEnvironment::Inflated>(env.m_variables))
                compact.append(key);
        }
        EncodingOrder::sort(compact, [](const auto& key) -> const auto& { return key; });
        m_variables.encode(encoder, compact);
        m_hash = env.m_hash;
    }

    void decode(Decoder& decoder, CompactTDZEnvironment& env) const
    {
        {
            CompactTDZEnvironment::Compact compact;
            m_variables.decode(decoder, compact);
            CompactTDZEnvironment::sortCompact(compact);
            env.m_variables = CompactTDZEnvironment::Variables(WTF::move(compact));
        }
        env.m_hash = m_hash;
    }

    CompactTDZEnvironment* decode(Decoder& decoder) const
    {
        CompactTDZEnvironment* env = new CompactTDZEnvironment;
        decode(decoder, *env);
        return env;
    }

private:
    CachedVector<CachedRefPtr<CachedUniquedStringImpl, UniquedStringImpl, WTF::PackedPtrTraits<UniquedStringImpl>>> m_variables;
    unsigned m_hash;
};

class CachedCompactTDZEnvironmentMapHandle : public CachedObject<CompactTDZEnvironmentMap::Handle> {
public:
    void encode(Encoder& encoder, const CompactTDZEnvironmentMap::Handle& handle)
    {
        m_environment.encode(encoder, handle.m_environment);
    }

    CompactTDZEnvironmentMap::Handle decode(Decoder& decoder) const
    {
        bool isNewAllocation;
        CompactTDZEnvironment* environment = m_environment.decode(decoder, isNewAllocation);
        if (!environment) {
            ASSERT(!isNewAllocation);
            return CompactTDZEnvironmentMap::Handle();
        }

        if (!isNewAllocation)
            return decoder.handleForTDZEnvironment(environment);
        bool isNewEntry;
        CompactTDZEnvironmentMap::Handle handle = decoder.vm().m_compactVariableMap->get(environment, isNewEntry);
        if (!isNewEntry) {
            decoder.addFinalizer([=] {
                delete environment;
            });
        }
        decoder.setHandleForTDZEnvironment(environment, handle);
        return handle;
    }

    void decode(Decoder& decoder, CompactTDZEnvironmentMap::Handle& handle) const
    {
        handle = decode(decoder);
    }

private:
    CachedPtr<CachedCompactTDZEnvironment> m_environment;
};

class CachedScopedArgumentsTable : public CachedObject<ScopedArgumentsTable> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif

    void encode(Encoder& encoder, const ScopedArgumentsTable& scopedArgumentsTable)
    {
        m_length = scopedArgumentsTable.m_arguments.size();
        m_arguments.encode(encoder, scopedArgumentsTable.m_arguments.span().data(), m_length);
    }

    ScopedArgumentsTable* decode(Decoder& decoder) const
    {
        ScopedArgumentsTable* scopedArgumentsTable = ScopedArgumentsTable::tryCreate(decoder.vm(), m_length);
        RELEASE_ASSERT(scopedArgumentsTable); // We crash here. This is unlikely to continue execution if we hit this condition when decoding UnlinkedCodeBlock.
        m_arguments.decode(decoder, scopedArgumentsTable->m_arguments.mutableSpan().data(), m_length);
        return scopedArgumentsTable;
    }

private:
    uint32_t m_length;
    CachedArray<ScopeOffset> m_arguments;
};

class CachedSymbolTableEntry : public CachedObject<SymbolTableEntry> {
public:
    // A slim entry is a 32-bit raw VarOffset above six flag bits. Offsets are far below 2^25, so the two fit in one word.
    void encode(Encoder&, const SymbolTableEntry& symbolTableEntry)
    {
        intptr_t bits = symbolTableEntry.bits() | SymbolTableEntry::SlimFlag;
        int32_t rawOffset = static_cast<int32_t>(bits >> SymbolTableEntry::FlagBits);
        RELEASE_ASSERT((rawOffset << SymbolTableEntry::FlagBits) >> SymbolTableEntry::FlagBits == rawOffset);
        m_bits = (rawOffset << SymbolTableEntry::FlagBits) | static_cast<int32_t>(bits & ((1 << SymbolTableEntry::FlagBits) - 1));
        ASSERT(unpack() == bits);
    }

    void decode(Decoder&, SymbolTableEntry& symbolTableEntry) const
    {
        symbolTableEntry.m_bits = unpack();
    }

    bool isScope() const { return (m_bits & SymbolTableEntry::KindBitsMask) == SymbolTableEntry::ScopeKindBits; }

private:
    intptr_t unpack() const
    {
        unsigned rawOffset = static_cast<unsigned>(m_bits >> SymbolTableEntry::FlagBits);
        return (static_cast<intptr_t>(rawOffset) << SymbolTableEntry::FlagBits) | (m_bits & ((1 << SymbolTableEntry::FlagBits) - 1));
    }

    int32_t m_bits;
};

class CachedSymbolTableRareData : public CachedObject<SymbolTable::SymbolTableRareData> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif

    void encode(Encoder& encoder, const SymbolTable::SymbolTableRareData& rareData)
    {
        m_privateNames.encode(encoder, rareData.m_privateNames);
    }

    void decode(Decoder& decoder, SymbolTable::SymbolTableRareData& rareData) const
    {
        m_privateNames.decode(decoder, rareData.m_privateNames);
    }

private:
    CachedPrivateNameEnvironment m_privateNames;
};

class CachedSymbolTable : public CachedObject<SymbolTable> {
public:
    void encode(Encoder& encoder, const SymbolTable& symbolTable)
    {
        {
            ConcurrentJSLocker locker(symbolTable.m_lock);
            symbolTable.materializeCachedEntriesIfNeeded(locker);
        }
        m_map.encode(encoder, symbolTable.m_map);
        m_maxScopeOffset = symbolTable.m_maxScopeOffset;
        m_usesSloppyEval = symbolTable.m_usesSloppyEval;
        m_nestedLexicalScope = symbolTable.m_nestedLexicalScope;
        m_scopeType = symbolTable.m_scopeType;
        m_arguments.encode(encoder, symbolTable.m_arguments.get());
        m_rareData.encode(encoder, symbolTable.m_rareData.get());
    }

    SymbolTable* decode(Decoder& decoder) const
    {
        SymbolTable* symbolTable = SymbolTable::create(decoder.vm());
#if USE(BUN_JSC_ADDITIONS)
        if (decoder.canDeferIntoPayload() && m_map.entryCount())
            symbolTable->setCachedEntries(decoder, this, false); // decodeEntries() on first read
        else
#endif
            m_map.decode(decoder, symbolTable->m_map);
        symbolTable->m_maxScopeOffset = m_maxScopeOffset;
        symbolTable->m_usesSloppyEval = m_usesSloppyEval;
        symbolTable->m_nestedLexicalScope = m_nestedLexicalScope;
        symbolTable->m_scopeType = m_scopeType;
        ScopedArgumentsTable* scopedArgumentsTable = m_arguments.decode(decoder);
        if (scopedArgumentsTable)
            symbolTable->m_arguments.set(decoder.vm(), symbolTable, scopedArgumentsTable);
        if (!m_rareData.isEmpty()) {
            symbolTable->m_rareData = WTF::makeUnique<SymbolTable::SymbolTableRareData>();
            m_rareData->decode(decoder, *symbolTable->m_rareData);
        }

        return symbolTable;
    }

    // Caller holds symbolTable.m_lock. scopePartOnly: the table is a SymbolTable::cloneScopePart clone of the one this
    // record encodes, so it gets only the VarKind::Scope entries.
    void decodeEntries(Decoder& decoder, SymbolTable& symbolTable, bool scopePartOnly) const
    {
        ASSERT(symbolTable.m_map.isEmpty());
        if (scopePartOnly)
            m_map.decodeIf(decoder, symbolTable.m_map, [](const CachedSymbolTableEntry& entry) { return entry.isScope(); });
        else
            m_map.decodeIf(decoder, symbolTable.m_map, [](const CachedSymbolTableEntry&) { return true; });
    }

    unsigned entryCount() const { return m_map.entryCount(); }

private:
    CachedHashMap<CachedRefPtr<CachedUniquedStringImpl>, CachedSymbolTableEntry, IdentifierRepHash, HashTraits<RefPtr<UniquedStringImpl>>, SymbolTableIndexHashTraits> m_map;
    ScopeOffset m_maxScopeOffset;
    unsigned m_usesSloppyEval : 1;
    unsigned m_nestedLexicalScope : 1;
    unsigned m_scopeType : 3;
    unsigned m_unused : 27 { 0 };
    CachedPtr<CachedScopedArgumentsTable> m_arguments;
    CachedPtr<CachedSymbolTableRareData> m_rareData;
};

// A pool reached through a slot-relative offset (constant arrays in a butterfly).
class CachedJSValuePoolRef : public VariableLengthObject<WriteBarrier<Unknown>*> {
public:
    void encode(Encoder&, std::span<const WriteBarrier<Unknown>>);
    void decode(Decoder&, WriteBarrier<Unknown>* out, unsigned count, const JSCell* owner) const;
};

class CachedJSValue;
class CachedImmutableButterfly : public CachedObject<JSCellButterfly> {
public:
    CachedImmutableButterfly()
        : m_cachedDoubles()
    {
    }

    void encode(Encoder& encoder, JSCellButterfly& immutableButterfly)
    {
        m_length = immutableButterfly.length();
        m_indexingType = immutableButterfly.indexingMode(); // not indexingTypeAndMisc(): the rest of that byte is cell-lock state
        if (hasDouble(m_indexingType))
            m_cachedDoubles.encode(encoder, immutableButterfly.toButterfly()->contiguousDouble().data(), m_length);
        else
            m_cachedValues.encode(encoder, std::span<const WriteBarrier<Unknown>> { immutableButterfly.toButterfly()->contiguous().data(), m_length });
    }

    JSCellButterfly* decode(Decoder& decoder) const
    {
        JSCellButterfly* immutableButterfly = JSCellButterfly::create(decoder.vm(), m_indexingType, m_length);
        if (hasDouble(m_indexingType))
            m_cachedDoubles.decode(decoder, immutableButterfly->toButterfly()->contiguousDouble().data(), m_length, immutableButterfly);
        else
            m_cachedValues.decode(decoder, immutableButterfly->toButterfly()->contiguous().data(), m_length, immutableButterfly);
        return immutableButterfly;
    }

private:
    IndexingType m_indexingType;
    uint8_t m_unused[3] { };
    unsigned m_length;
    union {
        CachedArray<double> m_cachedDoubles;
        CachedJSValuePoolRef m_cachedValues;
    };
};

class CachedRegExp : public CachedObject<RegExp> {
public:
    void encode(Encoder& encoder, const RegExp& regExp)
    {
        m_patternString.encode(encoder, regExp.m_patternString);
        m_atom.encode(encoder, regExp.m_atom);
        m_flags = regExp.m_flags;
        m_specificPattern = regExp.m_specificPattern;
        // What RegExp::finishCreation learns from parsing the pattern, so decode can skip the parse. A pattern with named
        // groups (rare) or very many subpatterns still parses on decode.
        m_parsed = regExp.isValid() && !regExp.m_rareData && regExp.m_numSubpatterns <= std::numeric_limits<uint16_t>::max();
        m_numSubpatterns = m_parsed ? regExp.m_numSubpatterns : 0;
    }

    RegExp* decode(Decoder& decoder) const
    {
        String pattern { m_patternString.decode(decoder) };
        RegExp* regExp = m_parsed
            ? RegExp::createFromCache(decoder.vm(), pattern, m_flags, m_numSubpatterns, String { m_atom.decode(decoder) }, m_specificPattern)
            : RegExp::create(decoder.vm(), pattern, m_flags);
        regExp->setIsComingFromLiteral();
        return regExp;
    }

private:
    CachedString m_patternString;
    CachedString m_atom;
    uint16_t m_numSubpatterns { 0 };
    OptionSet<Yarr::Flags> m_flags;
    Yarr::SpecificPattern m_specificPattern { Yarr::SpecificPattern::None };
    uint8_t m_parsed { false };
    uint8_t m_unused[2] { };
};

class CachedTemplateObjectDescriptor : public CachedObject<TemplateObjectDescriptor> {
public:
    void encode(Encoder& encoder, const JSTemplateObjectDescriptor& descriptor)
    {
        m_rawStrings.encode(encoder, descriptor.descriptor().rawStrings());
        m_cookedStrings.encode(encoder, descriptor.descriptor().cookedStrings());
        m_endOffset = descriptor.endOffset();
    }

    JSTemplateObjectDescriptor* decode(Decoder& decoder) const
    {
        TemplateObjectDescriptor::StringVector decodedRawStrings;
        TemplateObjectDescriptor::OptionalStringVector decodedCookedStrings;
        m_rawStrings.decode(decoder, decodedRawStrings);
        m_cookedStrings.decode(decoder, decodedCookedStrings);
        return JSTemplateObjectDescriptor::create(decoder.vm(), TemplateObjectDescriptor::create(WTF::move(decodedRawStrings), WTF::move(decodedCookedStrings)), m_endOffset);
    }

private:
    CachedVector<CachedString, 4> m_rawStrings;
    CachedVector<CachedOptional<CachedString>, 4> m_cookedStrings;
    int m_endOffset;
};

class CachedBigInt : public VariableLengthObject<JSBigInt> {
public:
    void encode(Encoder& encoder, JSBigInt& bigInt)
    {
        m_length = bigInt.length();
        m_sign = bigInt.sign();

        if (!m_length)
            return;

        unsigned size = sizeof(JSBigInt::Digit) * m_length;
        uint8_t* buffer = this->allocate(encoder, size, alignof(JSBigInt::Digit));
        memcpy(buffer, bigInt.dataStorage(), size);
    }

    JSBigInt* decode(Decoder& decoder) const
    {
        if (!m_length)
            return decoder.vm().heapBigIntConstantZero.get();

        JSBigInt* bigInt = JSBigInt::tryCreateWithLength(decoder.vm(), m_length);
        RELEASE_ASSERT(bigInt);
        bigInt->setSign(m_sign);
        if (m_length)
            memcpy(bigInt->dataStorage(), this->buffer(), sizeof(JSBigInt::Digit) * m_length);
        return bigInt;
    }

private:
    unsigned m_length;
    bool m_sign;
    uint8_t m_unused[3] { };
};

// A constant is a kind byte and a 4-byte slot; the owner keeps the kinds in a parallel array (CachedJSValuePool). Small
// values live in the slot itself. Everything else is what VariableLengthObject already does: an inline/external string,
// or the slot-relative offset of a record.
class CachedJSValue : public VariableLengthObject<WriteBarrier<Unknown>> {
public:
    enum class Kind : uint8_t {
        Undefined,
        Null,
        True,
        False,
        Empty,
        Int32, // the slot holds the value
        Double, // the slot points at the 8 raw bytes
        SymbolTable,
        String,
        ImmutableButterfly,
        RegExp,
        TemplateObjectDescriptor,
        BigInt,
    };

    Kind encode(Encoder& encoder, JSValue v)
    {
        if (v.isEmpty())
            return Kind::Empty;
        if (!v.isCell()) {
            if (v.isInt32()) {
                this->setRawSlot(static_cast<uint32_t>(v.asInt32()));
                return Kind::Int32;
            }
            if (v.isUndefined())
                return Kind::Undefined;
            if (v.isNull())
                return Kind::Null;
            if (v.isTrue())
                return Kind::True;
            if (v.isFalse())
                return Kind::False;
            RELEASE_ASSERT(v.isDouble());
            *this->allocate<EncodedJSValue>(encoder) = JSValue::encode(v);
            return Kind::Double;
        }

        JSCell* cell = v.asCell();

        if (auto* symbolTable = dynamicDowncast<SymbolTable>(cell)) {
            this->allocate<CachedSymbolTable>(encoder)->encode(encoder, *symbolTable);
            return Kind::SymbolTable;
        }

        if (auto* string = dynamicDowncast<JSString>(cell)) {
            auto str = string->tryGetValue();
            RELEASE_ASSERT(str.data.impl()); // constants are never unresolved ropes; a failed resolution must not be encoded as garbage
            StringImpl& impl = *str.data.impl();
            if (!encoder.externalStrings() && this->tryEncodeInlineString(impl))
                return Kind::String;
            if (this->tryEncodeExternalString(encoder, impl))
                return Kind::String;
            if (auto existing = encoder.cachedOffsetForStringContents(impl)) {
                this->pointAtPayloadOffset(encoder, *existing);
                return Kind::String;
            }
            auto* record = this->allocateFor<CachedUniquedStringImpl>(encoder, impl);
            record->encode(encoder, impl);
            encoder.cacheStringContents(impl, encoder.offsetOf(record));
            return Kind::String;
        }

        if (auto* immutableButterfly = dynamicDowncast<JSCellButterfly>(cell)) {
            this->allocate<CachedImmutableButterfly>(encoder)->encode(encoder, *immutableButterfly);
            return Kind::ImmutableButterfly;
        }

        if (auto* regexp = dynamicDowncast<RegExp>(cell)) {
            this->allocate<CachedRegExp>(encoder)->encode(encoder, *regexp);
            return Kind::RegExp;
        }

        if (auto* templateObjectDescriptor = dynamicDowncast<JSTemplateObjectDescriptor>(cell)) {
            this->allocate<CachedTemplateObjectDescriptor>(encoder)->encode(encoder, *templateObjectDescriptor);
            return Kind::TemplateObjectDescriptor;
        }

        if (auto* bigInt = dynamicDowncast<JSBigInt>(cell)) {
            this->allocate<CachedBigInt>(encoder)->encode(encoder, *bigInt);
            return Kind::BigInt;
        }

        RELEASE_ASSERT_NOT_REACHED();
    }

    JSValue decode(Decoder& decoder, Kind kind) const
    {
        switch (kind) {
        case Kind::Undefined:
            return jsUndefined();
        case Kind::Null:
            return jsNull();
        case Kind::True:
            return jsBoolean(true);
        case Kind::False:
            return jsBoolean(false);
        case Kind::Empty:
            return JSValue();
        case Kind::Int32:
            return jsNumber(static_cast<int32_t>(this->rawSlot()));
        case Kind::Double:
            return JSValue::decode(*this->buffer<EncodedJSValue>());
        case Kind::SymbolTable:
            return this->buffer<CachedSymbolTable>()->decode(decoder);
        case Kind::String:
            if (this->hasInlineString())
                return jsOwnedString(decoder.vm(), String { this->inlineString(decoder) });
            if (this->hasExternalString())
                return decoder.jsStringForExternalString(this->externalStringOrdinal());
            // A constant becomes a JSString; it does not have to be an atom, so skip the atom table.
            return jsString(decoder.vm(), this->buffer<CachedUniquedStringImpl>()->decodePlainString(decoder));
        case Kind::ImmutableButterfly:
            return this->buffer<CachedImmutableButterfly>()->decode(decoder);
        case Kind::RegExp:
            return this->buffer<CachedRegExp>()->decode(decoder);
        case Kind::TemplateObjectDescriptor:
            return this->buffer<CachedTemplateObjectDescriptor>()->decode(decoder);
        case Kind::BigInt:
            return this->buffer<CachedBigInt>()->decode(decoder);
        }
        RELEASE_ASSERT_NOT_REACHED();
    }
};
static_assert(sizeof(CachedJSValue) == sizeof(uint32_t));

// `count` kind bytes, then (4-aligned) `count` slots.
struct CachedJSValuePool {
    static size_t byteSize(unsigned count) { return roundUpToMultipleOf<4>(static_cast<size_t>(count)) + sizeof(CachedJSValue) * count; }
    static const CachedJSValue* slots(const uint8_t* pool, unsigned count) { return reinterpret_cast<const CachedJSValue*>(pool + roundUpToMultipleOf<4>(static_cast<size_t>(count))); }

    // Returns the pool's payload offset.
    static ptrdiff_t encode(Encoder& encoder, std::span<const WriteBarrier<Unknown>> values)
    {
        unsigned count = values.size();
        ASSERT(count);
        auto result = encoder.malloc(byteSize(count), alignof(CachedJSValue));
        uint8_t* kinds = result.buffer();
        CachedJSValue* slots = new (kinds + roundUpToMultipleOf<4>(static_cast<size_t>(count))) CachedJSValue[count];
        for (unsigned i = 0; i < count; ++i)
            kinds[i] = static_cast<uint8_t>(slots[i].encode(encoder, values[i].get()));
        return result.offset();
    }

#if USE(BUN_JSC_ADDITIONS)
    // See DecoderStringTable::prefetchSlot: the table ordinal of element i if it is a table string, else noOrdinal.
    static auto stringOrdinals(const uint8_t* pool, unsigned count)
    {
        return [pool, slot = slots(pool, count)](unsigned i) {
            if (static_cast<CachedJSValue::Kind>(pool[i]) == CachedJSValue::Kind::String && slot[i].hasExternalString())
                return slot[i].externalStringOrdinal();
            return DecoderStringTable::noOrdinal;
        };
    }
    // The passes decode() makes over the pool's first window, one at a time, for a caller with work to put after each.
    static void prefetchHeadSlots(const DecoderStringTable& table, const uint8_t* pool, unsigned count)
    {
        prefetchStringSlots(table, 0, std::min(count, DecoderStringTable::prefetchWindow), stringOrdinals(pool, count));
    }
    static void prefetchHeadTargets(const DecoderStringTable& table, const uint8_t* pool, unsigned count)
    {
        prefetchStringTargets<DecoderStringTable::PrefetchFor::JSString>(table, 0, std::min(count, DecoderStringTable::prefetchWindow), stringOrdinals(pool, count));
    }
#endif

    static void decode(Decoder& decoder, const uint8_t* pool, unsigned count, WriteBarrier<Unknown>* out, const JSCell* owner, HeadPrefetch head = HeadPrefetch::None)
    {
        const CachedJSValue* slot = slots(pool, count);
#if USE(BUN_JSC_ADDITIONS)
        if (const DecoderStringTable* table = decoder.stringsToPrefetch()) {
            // jsStringFor reads the slot and returns the cell it holds without touching it, or else reads the record
            // (and the StringImpl an identifier left there, if any): two hops, no atom table.
            decodeWithStringPrefetch<DecoderStringTable::PrefetchFor::JSString>(decoder.vm(), *table, count, head, stringOrdinals(pool, count), [&](unsigned i) {
                out[i].set(decoder.vm(), owner, slot[i].decode(decoder, static_cast<CachedJSValue::Kind>(pool[i])));
            });
            return;
        }
#else
        UNUSED_PARAM(head);
#endif
        for (unsigned i = 0; i < count; ++i)
            out[i].set(decoder.vm(), owner, slot[i].decode(decoder, static_cast<CachedJSValue::Kind>(pool[i])));
    }
};

inline void CachedJSValuePoolRef::encode(Encoder& encoder, std::span<const WriteBarrier<Unknown>> values)
{
    if (values.empty())
        return;
    this->pointAtPayloadOffset(encoder, CachedJSValuePool::encode(encoder, values));
}

inline void CachedJSValuePoolRef::decode(Decoder& decoder, WriteBarrier<Unknown>* out, unsigned count, const JSCell* owner) const
{
    if (!count)
        return;
    CachedJSValuePool::decode(decoder, this->buffer(), count, out, owner);
}

// UnlinkedMetadataTable's offset table is cumulative and most opcodes have no metadata in a given function, so a code
// block stores only the opcodes that have entries: (opcode << 24 | entry count). A typical function has a handful instead
// of 51. Counts rather than offsets because sizeof(Op::Metadata) is the decoder's, not the encoder's (Bun cross-compiles
// executables that embed the payload).
struct CachedMetadataSteps {
    static constexpr unsigned indexShift = UnlinkedMetadataTable::stepIndexShift;
    static constexpr uint32_t countMask = UnlinkedMetadataTable::stepCountMask;
    static_assert(UnlinkedMetadataTable::s_offsetTableEntries < (1u << (32 - indexShift)));

    // The inverse of UnlinkedMetadataTable::finalize(): (opcode << 24 | entry count) back out of the offset table.
    static Vector<uint32_t, 16> compute(const UnlinkedMetadataTable& metadataTable)
    {
        ASSERT(metadataTable.m_isFinalized && metadataTable.m_hasMetadata);
        Vector<uint32_t, 16> steps;
        if (metadataTable.m_isBackedBySteps && !metadataTable.m_isLinked) {
            steps.append(std::span { metadataTable.m_steps, metadataTable.m_stepsCount });
            return steps;
        }
        auto offsetAt = [&](unsigned i) -> uint32_t { return metadataTable.m_is32Bit ? metadataTable.offsetTable32()[i] : metadataTable.offsetTable16()[i]; };
        for (unsigned i = 0; i < UnlinkedMetadataTable::s_offsetTableEntries - 1; ++i) {
            auto opcode = static_cast<OpcodeID>(i);
            uint32_t start = roundUpToMultipleOf(metadataAlignment(opcode), offsetAt(i));
            uint32_t end = offsetAt(i + 1);
            if (end <= start)
                continue;
            uint32_t count = (end - start) / metadataSize(opcode);
            ASSERT(count && start + count * metadataSize(opcode) == end);
            RELEASE_ASSERT(count <= countMask); // or it would spill into the opcode bits
            steps.append(i << indexShift | count);
        }
#if ASSERT_ENABLED
        std::array<UnlinkedMetadataTable::Offset32, UnlinkedMetadataTable::s_offsetTableEntries> check;
        UnlinkedMetadataTable::expandSteps(steps.span(), check.data());
        for (unsigned i = 0; i < UnlinkedMetadataTable::s_offsetTableEntries; ++i)
            ASSERT(check[i] == offsetAt(i));
#endif
        return steps;
    }

    static Ref<UnlinkedMetadataTable> build(unsigned numValueProfiles, std::span<const uint32_t> steps)
    {
        Ref<UnlinkedMetadataTable> metadataTable = UnlinkedMetadataTable::create(UnlinkedMetadataTable::stepsNeed32BitOffsets(steps) || metadataTablesAlwaysHave32BitOffsets(), numValueProfiles);
        metadataTable->m_isFinalized = true;
        metadataTable->m_isLinked = false;
        metadataTable->m_hasMetadata = true;
        metadataTable->m_numValueProfiles = numValueProfiles;
        if (metadataTable->m_is32Bit)
            UnlinkedMetadataTable::expandSteps(steps, metadataTable->offsetTable32());
        else
            UnlinkedMetadataTable::expandSteps(steps, metadataTable->offsetTable16());
        return metadataTable;
    }
};

// Arrays a code block refers to from its varint tail by (count, offset) instead of through an 8-byte CachedVector member.
// Plain arrays may be shared with an identical one written earlier (see Encoder::ShareableArrayScope).
template<typename T, typename Container>
static ptrdiff_t encodeArrayForTail(Encoder& encoder, const Container& container)
{
    unsigned size = container.size();
    ASSERT(size);
    if constexpr (std::is_same_v<T, SourceType<T>> && std::is_trivially_copyable_v<T>) {
        auto bytes = std::span { std::bit_cast<const uint8_t*>(container.span().data()), sizeof(T) * size };
        unsigned hash = StringHasher::computeHashAndMaskTop8Bits(bytes) ^ static_cast<unsigned>(bytes.size());
        if (encoder.arraySharingEnabled()) {
            if (auto existing = encoder.existingIdenticalArray(bytes, hash, alignof(T)))
                return *existing;
        }
        auto result = encoder.malloc(bytes.size(), alignof(T));
        memcpySpan(std::span { result.buffer(), bytes.size() }, bytes);
        encoder.registerArray(hash, result.offset(), bytes.size());
        return result.offset();
    } else {
        static_assert(PayloadType<T>);
        auto result = encoder.malloc(sizeof(T) * size, alignof(T));
        T* buffer = new (result.buffer()) T[size];
        for (unsigned i = 0; i < size; ++i)
            ::JSC::encode(encoder, buffer[i], container[i]);
        return result.offset();
    }
}

#if USE(BUN_JSC_ADDITIONS)
// See DecoderStringTable::prefetchSlot: element i's table ordinal, for an array of CachedIdentifier / CachedString.
template<typename T>
static auto stringOrdinals(const T* buffer)
{
    return [buffer](unsigned i) { return buffer[i].externalStringOrdinal(); };
}
#endif

template<typename T, typename Container, typename... Args>
static ALWAYS_INLINE void decodeArrayFromTail(Decoder& decoder, HeadPrefetch head, const void* elements, unsigned size, Container& out, Args... args)
{
    if (!size)
        return;
    out = Container(size);
    const T* buffer = static_cast<const T*>(elements);
#if USE(BUN_JSC_ADDITIONS)
    if constexpr (requires { buffer[0].externalStringOrdinal(); }) {
        if (const DecoderStringTable* table = decoder.stringsToPrefetch()) {
            decodeWithStringPrefetch<DecoderStringTable::PrefetchFor::Atom>(decoder.vm(), *table, size, head, stringOrdinals(buffer), [&](unsigned i) {
                ::JSC::decode(decoder, buffer[i], out[i], args...);
            });
            return;
        }
    }
#else
    UNUSED_PARAM(head);
#endif
    for (unsigned i = 0; i < size; ++i)
        ::JSC::decode(decoder, buffer[i], out[i], args...);
}

template<typename T, typename Container, typename... Args>
static void decodeArrayFromTail(Decoder& decoder, const void* elements, unsigned size, Container& out, Args... args)
{
    decodeArrayFromTail<T>(decoder, HeadPrefetch::None, elements, size, out, args...);
}

class CachedSourceOrigin : public CachedObject<SourceOrigin> {
public:
    void encode(Encoder& encoder, const SourceOrigin& sourceOrigin)
    {
        m_string.encode(encoder, sourceOrigin.url().string());
    }

    SourceOrigin decode(Decoder& decoder) const
    {
        return SourceOrigin { URL({ }, m_string.decode(decoder)) };
    }

private:
    CachedString m_string;
};

class CachedTextPosition : public CachedObject<TextPosition> {
public:
    void encode(Encoder&, TextPosition textPosition)
    {
        m_line = textPosition.m_line.zeroBasedInt();
        m_column = textPosition.m_column.zeroBasedInt();
    }

    TextPosition decode(Decoder&) const
    {
        return TextPosition { OrdinalNumber::fromZeroBasedInt(m_line), OrdinalNumber::fromZeroBasedInt(m_column) };
    }

private:
    int m_line;
    int m_column;
};

template <typename Source, typename CachedType>
class CachedSourceProviderShape : public CachedObject<Source> {
public:
    void encode(Encoder& encoder, const SourceProvider& sourceProvider)
    {
        m_sourceOrigin.encode(encoder, sourceProvider.sourceOrigin());
        m_sourceURL.encode(encoder, sourceProvider.sourceURL());
        m_preRedirectURL.encode(encoder, sourceProvider.preRedirectURL());
        m_sourceURLDirective.encode(encoder, sourceProvider.sourceURLDirective());
        m_sourceMappingURLDirective.encode(encoder, sourceProvider.sourceMappingURLDirective());
        m_startPosition.encode(encoder, sourceProvider.startPosition());
        m_sourceTaintedOrigin = sourceProvider.sourceTaintedOrigin(SourceTaintKind::ScriptTrackingPrivacy);
    }

    void decode(Decoder& decoder, SourceProvider& sourceProvider) const
    {
        sourceProvider.setSourceURLDirective(m_sourceURLDirective.decode(decoder));
        sourceProvider.setSourceMappingURLDirective(m_sourceMappingURLDirective.decode(decoder));
        sourceProvider.setSourceTaintedOrigin(SourceTaintKind::ScriptTrackingPrivacy, m_sourceTaintedOrigin);
    }

protected:
    CachedSourceOrigin m_sourceOrigin;
    CachedString m_sourceURL;
    CachedString m_preRedirectURL;
    CachedString m_sourceURLDirective;
    CachedString m_sourceMappingURLDirective;
    CachedTextPosition m_startPosition;
    SourceTaintedOrigin m_sourceTaintedOrigin;
    uint8_t m_unused[3] { };
};

class CachedStringSourceProvider : public CachedSourceProviderShape<StringSourceProvider, CachedStringSourceProvider> {
    using Base = CachedSourceProviderShape<StringSourceProvider, CachedStringSourceProvider>;

public:
#if USE(BUN_JSC_ADDITIONS)
    // Takes the base type for the same reason decode() returns it: Bun's runtime
    // provider is a SourceProvider sibling of StringSourceProvider, and only
    // base-class API is used below.
    void encode(Encoder& encoder, const SourceProvider& sourceProvider)
#else
    void encode(Encoder& encoder, const StringSourceProvider& sourceProvider)
#endif
    {
        Base::encode(encoder, sourceProvider);
#if USE(BUN_JSC_ADDITIONS)
        // decode() reuses the Decoder's runtime provider, so the decoded key's
        // UnlinkedSourceCode matches by pointer and SourceCodeKey::operator== never
        // compares source bytes. Store length only; source text here is dead weight.
        m_sourceLength = sourceProvider.source().length();
#else
        m_source.encode(encoder, sourceProvider.source().toString());
#endif
    }

#if USE(BUN_JSC_ADDITIONS)
    // The caller (CachedSourceProvider::decode) returns SourceProvider*, so the
    // BUN reuse path can return the runtime provider as its base type without
    // any reinterpret_cast through the StringSourceProvider sibling.
    SourceProvider* decode(Decoder& decoder, SourceProviderSourceType sourceType) const
#else
    StringSourceProvider* decode(Decoder& decoder, SourceProviderSourceType sourceType) const
#endif
    {
#if USE(BUN_JSC_ADDITIONS)
        // Reuse the Decoder's runtime provider so SourceCodeKey::operator== takes the
        // m_sourceCode pointer fast-path. sourceType is ignored: bun encodes as Program
        // but decodes against a Zig::SourceProvider. Length guards the wrong-file case.
        if (RefPtr<SourceProvider> provider = decoder.provider()) {
            if (provider->source().length() == m_sourceLength)
                return provider.leakRef();
        }
        // No provider supplied (isCachedBytecodeStillValid, decodeSourceCodeKey): the
        // empty-source provider makes string() mismatch the runtime key, so the cache
        // entry is conservatively rejected.
        String decodedSource;
#else
        String decodedSource = m_source.decode(decoder);
#endif
        SourceOrigin decodedSourceOrigin = m_sourceOrigin.decode(decoder);
        String decodedSourceURL = m_sourceURL.decode(decoder);
        TextPosition decodedStartPosition = m_startPosition.decode(decoder);

        Ref<StringSourceProvider> sourceProvider = StringSourceProvider::create(decodedSource, decodedSourceOrigin, decodedSourceURL, m_sourceTaintedOrigin, decodedStartPosition, sourceType);
        Base::decode(decoder, sourceProvider.get());
        return &sourceProvider.leakRef();
    }

private:
#if USE(BUN_JSC_ADDITIONS)
    unsigned m_sourceLength;
#else
    CachedString m_source;
#endif
};

#if ENABLE(WEBASSEMBLY)
class CachedWebAssemblySourceProvider : public CachedSourceProviderShape<WebAssemblySourceProvider, CachedWebAssemblySourceProvider> {
    using Base = CachedSourceProviderShape<WebAssemblySourceProvider, CachedWebAssemblySourceProvider>;

public:
    void encode(Encoder& encoder, const WebAssemblySourceProvider& sourceProvider)
    {
        Base::encode(encoder, sourceProvider);
        m_data.encode(encoder, sourceProvider.dataVector());
    }

    WebAssemblySourceProvider* decode(Decoder& decoder) const
    {
        Vector<uint8_t> decodedData;
        SourceOrigin decodedSourceOrigin = m_sourceOrigin.decode(decoder);
        String decodedSourceURL = m_sourceURL.decode(decoder);

        m_data.decode(decoder, decodedData);

        Ref<WebAssemblySourceProvider> sourceProvider = WebAssemblySourceProvider::create(WTF::move(decodedData), decodedSourceOrigin, decodedSourceURL);
        Base::decode(decoder, sourceProvider.get());

        return &sourceProvider.leakRef();
    }

private:
    CachedVector<uint8_t> m_data;
};
#endif

class CachedSourceProvider : public VariableLengthObject<SourceProvider> {
public:
    void encode(Encoder& encoder, const SourceProvider& sourceProvider)
    {
        m_sourceType = sourceProvider.sourceType();
        switch (m_sourceType) {
        case SourceProviderSourceType::Program:
        case SourceProviderSourceType::Module:
#if USE(BUN_JSC_ADDITIONS)
        case SourceProviderSourceType::BunTranspiledModule:
            this->allocate<CachedStringSourceProvider>(encoder)->encode(encoder, sourceProvider);
#else
            this->allocate<CachedStringSourceProvider>(encoder)->encode(encoder, reinterpret_cast<const StringSourceProvider&>(sourceProvider));
#endif
            break;
#if ENABLE(WEBASSEMBLY)
        case SourceProviderSourceType::WebAssembly:
            this->allocate<CachedWebAssemblySourceProvider>(encoder)->encode(encoder, reinterpret_cast<const WebAssemblySourceProvider&>(sourceProvider));
            break;
#endif
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
    }

    SourceProvider* decode(Decoder& decoder) const
    {
        switch (m_sourceType) {
        case SourceProviderSourceType::Program:
        case SourceProviderSourceType::Module:
#if USE(BUN_JSC_ADDITIONS)
        case SourceProviderSourceType::BunTranspiledModule:
#endif
            return this->buffer<CachedStringSourceProvider>()->decode(decoder, m_sourceType);
#if ENABLE(WEBASSEMBLY)
        case SourceProviderSourceType::WebAssembly:
            return this->buffer<CachedWebAssemblySourceProvider>()->decode(decoder);
#endif
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
    }

private:
    SourceProviderSourceType m_sourceType;
    uint8_t m_unused[3] { };
};

template<typename Source>
class CachedUnlinkedSourceCodeShape : public CachedObject<Source> {
public:
    void encode(Encoder& encoder, const UnlinkedSourceCode& sourceCode)
    {
        m_provider.encode(encoder, sourceCode.m_provider);
        m_startOffset = sourceCode.startOffset();
        m_endOffset = sourceCode.endOffset();
    }

    void decode(Decoder& decoder, UnlinkedSourceCode& sourceCode) const
    {
        sourceCode.m_provider = m_provider.decode(decoder);
        sourceCode.m_startOffset = m_startOffset;
        sourceCode.m_endOffset = m_endOffset;
    }

    int64_t length() const { return static_cast<int64_t>(m_endOffset) - m_startOffset; }

private:
    CachedRefPtr<CachedSourceProvider> m_provider;
    int m_startOffset;
    int m_endOffset;
};


class CachedUnlinkedSourceCode : public CachedUnlinkedSourceCodeShape<UnlinkedSourceCode> { };

class CachedSourceCode : public CachedUnlinkedSourceCodeShape<SourceCode> {
    using Base = CachedUnlinkedSourceCodeShape<SourceCode>;

public:
    void encode(Encoder& encoder, const SourceCode& sourceCode)
    {
        Base::encode(encoder, sourceCode);
    }

    void decode(Decoder& decoder, SourceCode& sourceCode) const
    {
        Base::decode(decoder, sourceCode);
    }
};

class CachedTDZEnvironmentLink : public CachedObject<TDZEnvironmentLink> {
public:
    void encode(Encoder& encoder, const TDZEnvironmentLink& environment)
    {
        m_handle.encode(encoder, environment.m_handle);
        m_parent.encode(encoder, environment.m_parent);
    }

    TDZEnvironmentLink* decode(Decoder& decoder) const
    {
        CompactTDZEnvironmentMap::Handle handle = m_handle.decode(decoder);
        RefPtr<TDZEnvironmentLink> parent = m_parent.decode(decoder);
        return new TDZEnvironmentLink(WTF::move(handle), WTF::move(parent));
    }

private:
    CachedCompactTDZEnvironmentMapHandle m_handle;
    CachedRefPtr<CachedTDZEnvironmentLink> m_parent;
};

class CachedJSTextPosition : public CachedObject<JSTextPosition> {
public:
    void encode(Encoder&, const JSTextPosition& position)
    {
        m_offset = position.offset;
    }

    JSTextPosition decode(Decoder&) const
    {
        return JSTextPosition { m_offset };
    }

    int offset() const { return m_offset; }

private:
    int m_offset;
};

class CachedClassElementDefinition : public CachedObject<UnlinkedFunctionExecutable::ClassElementDefinition> {
public:
    void encode(Encoder& encoder, const UnlinkedFunctionExecutable::ClassElementDefinition& definition)
    {
        m_ident.encode(encoder, definition.ident);
        m_position.encode(encoder, definition.position);
        m_initializerPosition.encode(encoder, definition.initializerPosition);
        m_kind = static_cast<uint8_t>(definition.kind);
    }

    void decode(Decoder& decoder, UnlinkedFunctionExecutable::ClassElementDefinition& definition) const
    {
        definition.ident = m_ident.decode(decoder);
        definition.position = m_position.decode(decoder);
        definition.initializerPosition = m_initializerPosition.decode(decoder);
        definition.kind = static_cast<UnlinkedFunctionExecutable::ClassElementDefinition::Kind>(m_kind);
    }

    const CachedJSTextPosition& position() const { return m_position; }

private:
    CachedIdentifier m_ident;
    CachedJSTextPosition m_position;
    CachedOptional<CachedJSTextPosition> m_initializerPosition;
    uint8_t m_kind;
    uint8_t m_unused[3] { };
};

// A header word of presence bits, then only the members that are set: the three vectors (4-byte aligned), then the
// class source's four numbers as varints. Most rare data is an async function's (empty) wrapper parameter names.
class CachedFunctionExecutableRareData : public CachedObject<UnlinkedFunctionExecutable::RareData> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif
    enum Header : uint32_t {
        HasClassSource = 1 << 0,
        HasWrapperParameterNames = 1 << 1,
        HasClassElementDefinitions = 1 << 2,
        HasParentPrivateNameEnvironment = 1 << 3,
    };

    static uint32_t headerFor(const UnlinkedFunctionExecutable::RareData& rareData)
    {
        uint32_t header = 0;
        if (!rareData.m_classSource.isNull())
            header |= HasClassSource;
        if (!rareData.m_generatorOrAsyncWrapperFunctionParameterNames.isEmpty())
            header |= HasWrapperParameterNames;
        if (!rareData.m_classElementDefinitions.isEmpty())
            header |= HasClassElementDefinitions;
        if (rareData.m_parentPrivateNameEnvironment)
            header |= HasParentPrivateNameEnvironment;
        return header;
    }

    static size_t tailSize(const UnlinkedFunctionExecutable::RareData& rareData)
    {
        uint32_t header = headerFor(rareData);
        size_t size = 0;
        if (header & HasWrapperParameterNames)
            size += sizeof(CachedVector<CachedIdentifier>);
        if (header & HasClassElementDefinitions)
            size += sizeof(CachedVector<CachedClassElementDefinition>);
        if (header & HasParentPrivateNameEnvironment)
            size += sizeof(CachedPrivateNameEnvironment);
        if (header & HasClassSource)
            size += packClassSource(rareData.m_classSource).size();
        return size;
    }

    void encode(Encoder& encoder, const UnlinkedFunctionExecutable::RareData& rareData)
    {
        m_header = headerFor(rareData);
        uint8_t* p = std::bit_cast<uint8_t*>(this) + sizeof(uint32_t);
        if (m_header & HasWrapperParameterNames) {
            auto* names = new (p) CachedVector<CachedIdentifier>();
            p += sizeof(*names);
            names->encode(encoder, rareData.m_generatorOrAsyncWrapperFunctionParameterNames);
        }
        if (m_header & HasClassElementDefinitions) {
            auto* definitions = new (p) CachedVector<CachedClassElementDefinition>();
            p += sizeof(*definitions);
            definitions->encode(encoder, rareData.m_classElementDefinitions);
        }
        if (m_header & HasParentPrivateNameEnvironment) {
            auto* environment = new (p) CachedPrivateNameEnvironment();
            p += sizeof(*environment);
            environment->encodeShared(encoder, *rareData.m_parentPrivateNameEnvironment);
        }
        if (m_header & HasClassSource) {
            VarintWriter writer = packClassSource(rareData.m_classSource);
            writer.copyTo(p);
        }
    }

    UnlinkedFunctionExecutable::RareData* decode(Decoder& decoder) const
    {
        UnlinkedFunctionExecutable::RareData* rareData = new UnlinkedFunctionExecutable::RareData { };
        if (auto* p = tailField(HasWrapperParameterNames))
            reinterpret_cast<const CachedVector<CachedIdentifier>*>(p)->decode(decoder, rareData->m_generatorOrAsyncWrapperFunctionParameterNames);
        if (auto* p = tailField(HasClassElementDefinitions))
            reinterpret_cast<const CachedVector<CachedClassElementDefinition>*>(p)->decode(decoder, rareData->m_classElementDefinitions);
        if (auto* p = tailField(HasParentPrivateNameEnvironment)) {
            rareData->m_parentPrivateNameEnvironment = Box<PrivateNameEnvironment>::create();
            reinterpret_cast<const CachedPrivateNameEnvironment*>(p)->decode(decoder, *rareData->m_parentPrivateNameEnvironment);
        }
        if (auto* p = tailField(HasClassSource)) {
            VarintReader reader(p);
            SourceCode& source = rareData->m_classSource;
            source.m_provider = decoder.provider();
            source.m_startOffset = reader.u32();
            source.m_endOffset = source.m_startOffset + reader.u32();
        }
        return rareData;
    }

    // What orderFunctionKey needs of a default constructor's or a field initializer's, read where it lies: knowing a
    // function must not decode what running it does not.
    std::optional<uint32_t> classSourceStart() const
    {
        const uint8_t* p = tailField(HasClassSource);
        return p ? std::optional(VarintReader(p).u32()) : std::nullopt;
    }
    std::optional<uint32_t> firstClassElementOffset() const
    {
        const uint8_t* p = tailField(HasClassElementDefinitions);
        auto definitions = p ? reinterpret_cast<const CachedVector<CachedClassElementDefinition>*>(p)->elements() : std::span<const CachedClassElementDefinition> { };
        return definitions.empty() ? std::nullopt : std::optional<uint32_t>(definitions.front().position().offset());
    }

private:
    // Where a member is in the tail, which has the members the header names, in the header's order but for the class
    // source, which is last. Null: there is none.
    const uint8_t* tailField(Header which) const
    {
        if (!(m_header & which))
            return nullptr;
        const uint8_t* p = std::bit_cast<const uint8_t*>(this) + sizeof(uint32_t);
        for (auto [member, size] : { std::pair { HasWrapperParameterNames, sizeof(CachedVector<CachedIdentifier>) }, std::pair { HasClassElementDefinitions, sizeof(CachedVector<CachedClassElementDefinition>) }, std::pair { HasParentPrivateNameEnvironment, sizeof(CachedPrivateNameEnvironment) }, std::pair { HasClassSource, size_t { 0 } } }) {
            if (member == which)
                return p;
            if (m_header & member)
                p += size;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    static VarintWriter packClassSource(const SourceCode& source)
    {
        VarintWriter writer;
        writer.u32(source.startOffset());
        writer.u32(source.endOffset() - source.startOffset());
        return writer;
    }

    uint32_t m_header;
};
static_assert(sizeof(CachedFunctionExecutableRareData) == sizeof(uint32_t));

// Layout: a header word (what is present, parse mode), then only what is present, 4-byte slots first so they stay aligned:
//   [mutable metadata 8]   updatable records (the jsc shell's disk cache patches them in place)
//   [call slot][construct slot][name][TDZ link][rare data]
//   varint tail, hot part (read when the cell is created): flags, lexically scoped features, features, parameter count,
//     start offset, function start, source length
//   varint tail, cold part (read on first call / introspection, UnlinkedFunctionExecutable::m_scalarsAreDeferred):
//     parameters start, function end
// A persistent payload (bun --compile) has no metadata row and only the slots it uses.
class CachedFunctionExecutable : public CachedObject<UnlinkedFunctionExecutable> {
    friend struct CachedFunctionExecutableOffsets;

public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif

    enum Header : uint32_t {
        HasCallSlot = 1 << 0,
        HasConstructSlot = 1 << 1,
        HasName = 1 << 2,
        HasTDZ = 1 << 3,
        HasRareData = 1 << 4,
        Updatable = 1 << 5, // implies both code block slots
        HasCapturedVariables = 1 << 6,
        IsClass = 1 << 7, // so isClass() never needs the rare data
        ParseModeShift = 16, // 8 bits
    };

    struct Scalars {
        unsigned unlinkedFunctionStart;
        unsigned startOffset;
        unsigned sourceLength;
        unsigned parametersStartOffset;
        unsigned unlinkedFunctionEnd;
        unsigned parameterCount;
        SourceParseMode sourceParseMode;
        ImplementationVisibility implementationVisibility;
        bool isBuiltinFunction;
        bool isBuiltinDefaultClassConstructor;
        unsigned constructAbility;
        unsigned constructorKind;
        unsigned functionMode;
        unsigned scriptMode;
        unsigned superBinding;
        unsigned derivedContextType;
        unsigned evalContextType;
        bool inlineAttribute;
        bool needsClassFieldInitializer;
        unsigned privateBrandRequirement;
        bool hasName;
        CodeFeatures features;
        LexicallyScopedFeatures lexicallyScopedFeatures;
        bool hasCapturedVariables;
    };

    using CodeBlockSlot = CachedWriteBarrier<CachedFunctionCodeBlock, UnlinkedFunctionCodeBlock>;

    // The record, parsed.
    struct View {
        uint32_t header { 0 };
        const CachedFunctionExecutableMetadata* metadata { nullptr };
        const CodeBlockSlot* call { nullptr };
        const CodeBlockSlot* construct { nullptr };
        const CachedIdentifier* name { nullptr };
        const CachedRefPtr<CachedTDZEnvironmentLink>* tdz { nullptr };
        const CachedPtr<CachedFunctionExecutableRareData>* rareData { nullptr };
        const uint8_t* tail { nullptr };
        const uint8_t* tailEnd { nullptr }; // end of what was parsed: the hot part only for view(HotScalarsOnly)
        Scalars scalars;
    };
    enum ScalarsToView { AllScalars, HotScalarsOnly };

    static size_t tailSize(const Encoder& encoder, const UnlinkedFunctionExecutable& executable)
    {
        // Everything after the header word; see encode() for the order.
        return slotBytes(headerFor(executable, &encoder)) + packedTail(executable).size();
    }

    void encode(Encoder&, const UnlinkedFunctionExecutable&);
    UnlinkedFunctionExecutable* decode(Decoder&) const;

    // HotScalarsOnly leaves the cold part's Scalars members unset.
    View view(ScalarsToView = AllScalars) const;
    // view() without the scalars: locates the slots from the header word and stops at the tail.
    View slotsView() const;

private:
    static uint32_t headerFor(const UnlinkedFunctionExecutable&, const Encoder*);
    static size_t slotBytes(uint32_t header)
    {
        size_t bytes = 0;
        if (header & Updatable)
            bytes += sizeof(CachedFunctionExecutableMetadata);
        for (uint32_t bit : { HasCallSlot, HasConstructSlot, HasName, HasTDZ, HasRareData }) {
            if (header & bit)
                bytes += sizeof(uint32_t);
        }
        return bytes;
    }
    static Vector<uint8_t, 64> packedTail(const UnlinkedFunctionExecutable&);
    static void packScalars(const UnlinkedFunctionExecutable&, VarintWriter&);

    uint8_t* bytes() { return std::bit_cast<uint8_t*>(this); }
    const uint8_t* bytes() const { return std::bit_cast<const uint8_t*>(this); }

    uint32_t m_header;
};
static_assert(sizeof(CachedFunctionExecutable) == sizeof(uint32_t));

// Fixed offsets of an updatable record (see CachedFunctionExecutable::Header).
ptrdiff_t CachedFunctionExecutableOffsets::metadataOffset()
{
    return sizeof(uint32_t);
}

ptrdiff_t CachedFunctionExecutableOffsets::codeBlockForCallOffset()
{
    return metadataOffset() + sizeof(CachedFunctionExecutableMetadata);
}

ptrdiff_t CachedFunctionExecutableOffsets::codeBlockForConstructOffset()
{
    return codeBlockForCallOffset() + sizeof(uint32_t);
}

template<typename CodeBlockType> struct CachedCodeBlockRecordFor;

class CachedProgramCodeBlock;
class CachedModuleCodeBlock;
class CachedEvalCodeBlock;
class CachedFunctionCodeBlock;
template<> struct CachedCodeBlockRecordFor<UnlinkedProgramCodeBlock> { using type = CachedProgramCodeBlock; };
template<> struct CachedCodeBlockRecordFor<UnlinkedModuleProgramCodeBlock> { using type = CachedModuleCodeBlock; };
template<> struct CachedCodeBlockRecordFor<UnlinkedEvalCodeBlock> { using type = CachedEvalCodeBlock; };
template<> struct CachedCodeBlockRecordFor<UnlinkedFunctionCodeBlock> { using type = CachedFunctionCodeBlock; };

// The few members most code blocks never have; written (before the record, like everything else) only when one is set.
struct CachedCodeBlockExtras {
    void encode(Encoder& encoder, const UnlinkedCodeBlock& codeBlock)
    {
        rareData.encode(encoder, codeBlock.m_rareData.get());
    }
    static bool isNeeded(const UnlinkedCodeBlock& codeBlock)
    {
        return !!codeBlock.m_rareData;
    }

    CachedPtr<CachedCodeBlockRareData> rareData;
};

// A code block is written as one region: its arrays (metadata steps, instructions, constants, identifiers, child slots,
// extras), then a 16-byte record followed by a varint tail that says where in the region each array is and holds every
// count/register/flag, then whatever the derived record adds, then the children's executable records.
// Offsets in the tail are relative to the start of the region, so they are 1-2 bytes for nearly every function.
template<typename CodeBlockType>
class CachedCodeBlock : public CachedObject<CodeBlockType> {
public:
#if USE(BUN_JSC_ADDITIONS)
    static constexpr bool isSingleOwner = true;
#endif
    using Record = typename CachedCodeBlockRecordFor<CodeBlockType>::type;

    struct Scalars {
        VirtualRegister thisRegister;
        VirtualRegister scopeRegister;
        unsigned isConstructor : 1;
        unsigned isBuiltinDefaultClassConstructor : 1;
        unsigned isBuiltinFunction : 1;
        unsigned superBinding : 1;
        unsigned scriptMode : 1;
        unsigned isArrowFunctionContext : 1;
        unsigned isClassContext : 1;
        unsigned constructorKind : 2;
        unsigned derivedContextType : 2;
        unsigned evalContextType : 2;
        unsigned hasTailCalls : 1;
        unsigned codeType : 2;
        unsigned hasCheckpoints : 1;
        SourceParseMode parseMode;
        OptionSet<CodeGenerationMode> codeGenerationMode;
        int numVars;
        int numCalleeLocals;
        int numParameters;
        unsigned numArrayProfiles;
        unsigned numBinaryArithProfiles;
        unsigned numUnaryArithProfiles;
    };

    enum LayoutFlag : uint8_t {
        LayoutHasMetadata = 1 << 0,
        LayoutHasExtras = 1 << 2,
    };
    struct Array {
        unsigned count { 0 };
        int32_t at { 0 }; // relative to the region start; only meaningful when count is non-zero
    };
    struct Layout {
        uint8_t flags { 0 };
        unsigned recordOffsetInRegion { 0 };
        unsigned metadataValueProfiles { 0 };
        Array steps;
        Array instructions; // count is in bytes
        Array constants;
        Array constantsSourceCodeRepresentation;
        Array identifiers;
        Array functionDecls;
        Array functionExprs;
        int32_t extrasAt { 0 };
    };
    struct Tail {
        Layout layout;
        Scalars scalars;
    };

    static Record* create(Encoder&, const CodeBlockType&);
    void decode(Decoder&, UnlinkedCodeBlock&, const Tail&) const;
    // DecoderStringTable::prefetchSlot over the constant pool's and the identifier table's first windows. Call before
    // constructing the cell: its metadata table and instruction stream are the distance these need before decode().
    void prefetchStringTableSlots(Decoder& decoder, const Tail& tail) const
    {
#if USE(BUN_JSC_ADDITIONS)
        const DecoderStringTable* strings = decoder.stringsToPrefetch();
        if (!strings)
            return;
        const Layout& layout = tail.layout;
        if (layout.constants.count)
            CachedJSValuePool::prefetchHeadSlots(*strings, at<uint8_t>(layout, layout.constants), layout.constants.count);
        prefetchStringSlots(*strings, 0, std::min(layout.identifiers.count, DecoderStringTable::prefetchWindow), stringOrdinals(at<CachedIdentifier>(layout, layout.identifiers)));
#else
        UNUSED_PARAM(decoder);
        UNUSED_PARAM(tail);
#endif
    }

    Tail readTail() const;
    // The tail the decode in progress already parsed (see ActiveTailScope), else a fresh parse.
    const Tail& tail(Decoder& decoder, Tail& storage) const
    {
        if (auto* active = static_cast<const Tail*>(decoder.activeCodeBlockTail(this)))
            return *active;
        storage = readTail();
        return storage;
    }
    struct ActiveTailScope {
        ActiveTailScope(Decoder& decoder, const void* record, const Tail& tail)
            : m_decoder(decoder)
        {
            decoder.setActiveCodeBlockTail(record, &tail);
        }
        ~ActiveTailScope() { m_decoder.setActiveCodeBlockTail(nullptr, nullptr); }
        Decoder& m_decoder;
    };
    Scalars scalars(Decoder& decoder) const { Tail storage; return tail(decoder, storage).scalars; }

    const uint8_t* regionBegin(const Layout& layout) const { return std::bit_cast<const uint8_t*>(this) - layout.recordOffsetInRegion; }
    template<typename T> const T* at(const Layout& layout, const Array& array) const { return array.count ? reinterpret_cast<const T*>(regionBegin(layout) + array.at) : nullptr; }
    const CachedCodeBlockExtras* extras(const Layout& layout) const { return layout.flags & LayoutHasExtras ? reinterpret_cast<const CachedCodeBlockExtras*>(regionBegin(layout) + layout.extrasAt) : nullptr; }

    JSInstructionStream* instructions(Decoder& decoder) const
    {
        Tail storage;
        const Layout& layout = tail(decoder, storage).layout;
        std::span<const uint8_t> bytes { at<uint8_t>(layout, layout.instructions), layout.instructions.count };
        if (decoder.canBorrowPayload())
            return new JSInstructionStream(bytes, JSInstructionStream::Borrow);
        Vector<uint8_t, 0, UnsafeVectorOverflow, 16, InstructionStreamBufferMalloc> copy;
        copy.append(bytes);
        return new JSInstructionStream(WTF::move(copy));
    }

    Ref<UnlinkedMetadataTable> metadata(Decoder& decoder) const
    {
        Tail storage;
        const Layout& layout = tail(decoder, storage).layout;
        if (!(layout.flags & LayoutHasMetadata))
            return UnlinkedMetadataTable::empty();
        std::span<const uint32_t> steps { at<uint32_t>(layout, layout.steps), layout.steps.count };
        if (decoder.canBorrowPayload())
            return UnlinkedMetadataTable::createFromPersistentSteps(layout.metadataValueProfiles, steps);
        return CachedMetadataSteps::build(layout.metadataValueProfiles, steps);
    }

    UnlinkedCodeBlock::RareData* rareData(Decoder& decoder) const
    {
        Tail storage;
        auto* e = extras(tail(decoder, storage).layout);
        return e ? e->rareData.decode(decoder) : nullptr;
    }

protected:
    // Derived records with nothing of their own use these.
    void encodeOwnMembers(Encoder&, const CodeBlockType&) { }
    void decodeOwnMembers(Decoder&, CodeBlockType&) const { }

private:
    static void packScalars(const UnlinkedCodeBlock&, VarintWriter&);
    static void packLayout(const Layout&, VarintWriter&);
    const uint8_t* tailBytes() const { return std::bit_cast<const uint8_t*>(this) + sizeof(Record); }
    uint8_t* tailBytes() { return std::bit_cast<uint8_t*>(this) + sizeof(Record); }

    CachedPtr<CachedExpressionInfo> m_expressionInfo; // written by the deferred cold pass, so it stays a fixed slot
};

// With the expression info, which is what leads to it: only code that throws reads either.
class CachedLineStarts {
public:
    void encode(Encoder& encoder, const LineStarts& lineStarts)
    {
        m_bytes.shareElements(encoder, 0, 0);
        if (!lineStarts)
            return;
        encoder.deferCold([this, &encoder, lineStarts] {
            auto allocation = encoder.malloc(lineStarts.bytes.size(), 1);
            memcpySpan(std::span { allocation.buffer(), lineStarts.bytes.size() }, lineStarts.bytes);
            m_bytes.shareElements(encoder, allocation.offset(), safeCast<unsigned>(lineStarts.bytes.size()));
        });
    }

    LineStarts decode(Decoder& decoder) const
    {
        auto bytes = m_bytes.borrow();
        if (bytes.empty() || decoder.canBorrowPayload())
            return { bytes, nullptr };
        Ref owner = ThreadSafeRefCountedFixedVector<uint8_t>::create(bytes.begin(), bytes.end());
        return { owner->span(), WTF::move(owner) };
    }

private:
    CachedVector<uint8_t> m_bytes;
};

// The members only Program/Eval/Module code has (UnlinkedGlobalCodeBlock); a function record does not pay for them.
template<typename CodeBlockType>
class CachedGlobalCodeBlock : public CachedCodeBlock<CodeBlockType> {
    using Base = CachedCodeBlock<CodeBlockType>;

protected:
    void encodeOwnMembers(Encoder& encoder, const UnlinkedGlobalCodeBlock& codeBlock)
    {
        m_features = codeBlock.m_features;
        m_lexicallyScopedFeatures = codeBlock.m_lexicallyScopedFeatures;
        m_hasCapturedVariables = codeBlock.m_hasCapturedVariables;
        m_sourceURLDirective.encode(encoder, codeBlock.m_sourceURLDirective.get());
        m_sourceMappingURLDirective.encode(encoder, codeBlock.m_sourceMappingURLDirective.get());
        m_lineStarts.encode(encoder, codeBlock.m_lineStarts);
    }
    void decodeOwnMembers(Decoder& decoder, UnlinkedGlobalCodeBlock& codeBlock) const
    {
        codeBlock.m_features = m_features;
        codeBlock.m_lexicallyScopedFeatures = m_lexicallyScopedFeatures;
        codeBlock.m_hasCapturedVariables = m_hasCapturedVariables;
        codeBlock.m_sourceURLDirective = m_sourceURLDirective.decode(decoder);
        codeBlock.m_sourceMappingURLDirective = m_sourceMappingURLDirective.decode(decoder);
        codeBlock.m_lineStarts = m_lineStarts.decode(decoder);
    }

private:
    CodeFeatures m_features;
    LexicallyScopedFeatures m_lexicallyScopedFeatures;
    bool m_hasCapturedVariables;
    CachedRefPtr<CachedStringImpl> m_sourceURLDirective;
    CachedRefPtr<CachedStringImpl> m_sourceMappingURLDirective;
    CachedLineStarts m_lineStarts;
};

class CachedProgramCodeBlock : public CachedGlobalCodeBlock<UnlinkedProgramCodeBlock> {
    using Base = CachedGlobalCodeBlock<UnlinkedProgramCodeBlock>;
    friend CachedCodeBlock<UnlinkedProgramCodeBlock>;

public:
    UnlinkedProgramCodeBlock* decode(Decoder&) const;

private:
    void encodeOwnMembers(Encoder& encoder, const UnlinkedProgramCodeBlock& codeBlock)
    {
        Base::encodeOwnMembers(encoder, codeBlock);
        m_varDeclarations.encode(encoder, codeBlock.m_varDeclarations);
        m_lexicalDeclarations.encode(encoder, codeBlock.m_lexicalDeclarations);
    }
    void decodeOwnMembers(Decoder& decoder, UnlinkedProgramCodeBlock& codeBlock) const
    {
        Base::decodeOwnMembers(decoder, codeBlock);
        m_varDeclarations.decode(decoder, codeBlock.m_varDeclarations);
        m_lexicalDeclarations.decode(decoder, codeBlock.m_lexicalDeclarations);
    }

    CachedVariableEnvironment m_varDeclarations;
    CachedVariableEnvironment m_lexicalDeclarations;
};

class CachedModuleCodeBlock : public CachedGlobalCodeBlock<UnlinkedModuleProgramCodeBlock> {
    using Base = CachedGlobalCodeBlock<UnlinkedModuleProgramCodeBlock>;
    friend CachedCodeBlock<UnlinkedModuleProgramCodeBlock>;

public:
    UnlinkedModuleProgramCodeBlock* decode(Decoder&) const;
    unsigned numberOfFunctionDeclsToLeaveInPayload(Decoder&, const Tail&) const;

private:
    void encodeOwnMembers(Encoder& encoder, const UnlinkedModuleProgramCodeBlock& codeBlock)
    {
        Base::encodeOwnMembers(encoder, codeBlock);
        m_varDeclarations.encode(encoder, codeBlock.m_varDeclarations);
        m_moduleEnvironmentSymbolTableConstantRegisterOffset = codeBlock.m_moduleEnvironmentSymbolTableConstantRegisterOffset;
        m_numberOfHeapAllocatedFunctionDecls = codeBlock.m_numberOfHeapAllocatedFunctionDecls;
        m_heapAllocatedFunctionDeclScopeOffsets.encode(encoder, codeBlock.m_heapAllocatedFunctionDeclSlots ? codeBlock.m_heapAllocatedFunctionDeclSlots->offsets() : FixedVector<uint32_t>());
    }
    void decodeOwnMembers(Decoder& decoder, UnlinkedModuleProgramCodeBlock& codeBlock) const
    {
        Base::decodeOwnMembers(decoder, codeBlock);
        m_varDeclarations.decode(decoder, codeBlock.m_varDeclarations);
        codeBlock.m_moduleEnvironmentSymbolTableConstantRegisterOffset = m_moduleEnvironmentSymbolTableConstantRegisterOffset;
        codeBlock.m_numberOfHeapAllocatedFunctionDecls = m_numberOfHeapAllocatedFunctionDecls;
        FixedVector<uint32_t> heapAllocatedFunctionDeclScopeOffsets;
        m_heapAllocatedFunctionDeclScopeOffsets.decode(decoder, heapAllocatedFunctionDeclScopeOffsets);
        codeBlock.m_heapAllocatedFunctionDeclSlots = ModuleFunctionDeclarationSlots::create(WTF::move(heapAllocatedFunctionDeclScopeOffsets));
    }

    CachedVariableEnvironment m_varDeclarations;
    int m_moduleEnvironmentSymbolTableConstantRegisterOffset;
    unsigned m_numberOfHeapAllocatedFunctionDecls; // cachedTypesFormatRevision 2
    CachedVector<uint32_t> m_heapAllocatedFunctionDeclScopeOffsets;
};

class CachedEvalCodeBlock : public CachedGlobalCodeBlock<UnlinkedEvalCodeBlock> {
    using Base = CachedGlobalCodeBlock<UnlinkedEvalCodeBlock>;
    friend CachedCodeBlock<UnlinkedEvalCodeBlock>;

public:
    UnlinkedEvalCodeBlock* decode(Decoder&) const;

private:
    void encodeOwnMembers(Encoder& encoder, const UnlinkedEvalCodeBlock& codeBlock)
    {
        Base::encodeOwnMembers(encoder, codeBlock);
        m_variables.encode(encoder, codeBlock.m_variables);
        m_functionHoistingCandidates.encode(encoder, codeBlock.m_functionHoistingCandidates);
    }
    void decodeOwnMembers(Decoder& decoder, UnlinkedEvalCodeBlock& codeBlock) const
    {
        Base::decodeOwnMembers(decoder, codeBlock);
        m_variables.decode(decoder, codeBlock.m_variables);
        m_functionHoistingCandidates.decode(decoder, codeBlock.m_functionHoistingCandidates);
    }

    CachedVector<CachedIdentifier, 0, UnsafeVectorOverflow> m_variables;
    CachedVector<CachedIdentifier, 0, UnsafeVectorOverflow> m_functionHoistingCandidates;
};

class CachedFunctionCodeBlock : public CachedCodeBlock<UnlinkedFunctionCodeBlock> {
    using Base = CachedCodeBlock<UnlinkedFunctionCodeBlock>;
    friend Base;

public:
    UnlinkedFunctionCodeBlock* decode(Decoder&) const;
};


ALWAYS_INLINE UnlinkedFunctionCodeBlock::UnlinkedFunctionCodeBlock(Decoder& decoder, const CachedFunctionCodeBlock& cachedCodeBlock)
    : Base(decoder, decoder.vm().unlinkedFunctionCodeBlockStructure.get(), cachedCodeBlock)
{
}

template<typename T>
struct CachedCodeBlockTypeImpl;

enum class CachedCodeBlockTag {
    CachedProgramCodeBlockTag,
    CachedModuleCodeBlockTag,
    CachedEvalCodeBlockTag,
    CachedBuiltinFunctionTag, // a root UnlinkedFunctionExecutable created by BuiltinExecutables (an embedder's JS builtins)
};

NODELETE static CachedCodeBlockTag tagFromSourceCodeType(SourceCodeType type)
{
    switch (type) {
    case SourceCodeType::ProgramType:
        return CachedCodeBlockTag::CachedProgramCodeBlockTag;
    case SourceCodeType::EvalType:
        return CachedCodeBlockTag::CachedEvalCodeBlockTag;
    case SourceCodeType::ModuleType:
        return CachedCodeBlockTag::CachedModuleCodeBlockTag;
    case SourceCodeType::FunctionType:
        break;
    }
    ASSERT_NOT_REACHED();
    return static_cast<CachedCodeBlockTag>(-1);
}

template<>
struct CachedCodeBlockTypeImpl<UnlinkedProgramCodeBlock> {
    using type = CachedProgramCodeBlock;
    static constexpr CachedCodeBlockTag tag = CachedCodeBlockTag::CachedProgramCodeBlockTag;
};

template<>
struct CachedCodeBlockTypeImpl<UnlinkedModuleProgramCodeBlock> {
    using type = CachedModuleCodeBlock;
    static constexpr CachedCodeBlockTag tag = CachedCodeBlockTag::CachedModuleCodeBlockTag;
};

template<>
struct CachedCodeBlockTypeImpl<UnlinkedEvalCodeBlock> {
    using type = CachedEvalCodeBlock;
    static constexpr CachedCodeBlockTag tag = CachedCodeBlockTag::CachedEvalCodeBlockTag;
};

template<typename T>
using CachedCodeBlockType = typename CachedCodeBlockTypeImpl<T>::type;

template<typename CodeBlockType>
ALWAYS_INLINE UnlinkedCodeBlock::UnlinkedCodeBlock(Decoder& decoder, Structure* structure, const CachedCodeBlock<CodeBlockType>& cachedCodeBlock)
    : Base(decoder.vm(), structure)
    , m_age(0)
    , m_metadata(cachedCodeBlock.metadata(decoder))
    , m_instructions(cachedCodeBlock.instructions(decoder))
    , m_rareData(cachedCodeBlock.rareData(decoder))
{
    auto scalars = cachedCodeBlock.scalars(decoder);
    m_thisRegister = scalars.thisRegister;
    m_scopeRegister = scalars.scopeRegister;
    m_numVars = scalars.numVars;
    m_numCalleeLocals = scalars.numCalleeLocals;
    m_isConstructor = scalars.isConstructor;
    m_numParameters = scalars.numParameters;
    m_isBuiltinFunction = scalars.isBuiltinFunction;
    m_isBuiltinDefaultClassConstructor = scalars.isBuiltinDefaultClassConstructor;
    m_superBinding = scalars.superBinding;
    m_scriptMode = scalars.scriptMode;
    m_isArrowFunctionContext = scalars.isArrowFunctionContext;
    m_isClassContext = scalars.isClassContext;
    m_hasTailCalls = scalars.hasTailCalls;
    m_constructorKind = scalars.constructorKind;
    m_derivedContextType = scalars.derivedContextType;
    m_evalContextType = scalars.evalContextType;
    m_codeType = scalars.codeType;
    m_hasCheckpoints = scalars.hasCheckpoints;
    m_parseMode = scalars.parseMode;
    m_codeGenerationMode = scalars.codeGenerationMode;
    m_numberOfArrayProfiles = scalars.numArrayProfiles;
    m_binaryArithProfiles = FixedVector<BinaryArithProfile>(scalars.numBinaryArithProfiles);
    m_unaryArithProfiles = FixedVector<UnaryArithProfile>(scalars.numUnaryArithProfiles);
    m_llintExecuteCounter.setNewThreshold(thresholdForJIT(Options::thresholdForJITAfterWarmUp()));
}

template<typename CodeBlockType>
ALWAYS_INLINE void CachedCodeBlock<CodeBlockType>::decode(Decoder& decoder, UnlinkedCodeBlock& codeBlock, const Tail& tail) const
{
    const Layout& layout = tail.layout;
    // See prefetchStringTableSlots(): the constant pool's and the identifier table's first windows had their slots
    // prefetched before the cell was constructed. Their targets go now, ahead of the atom-table reserve and the pool's
    // allocation; the identifiers' lookups after the pool, ahead of the rest.
    const DecoderStringTable* strings = decoder.stringsToPrefetch();
#if USE(BUN_JSC_ADDITIONS)
    auto identifierOrdinals = stringOrdinals(at<CachedIdentifier>(layout, layout.identifiers));
    unsigned identifiersHead = std::min(layout.identifiers.count, DecoderStringTable::prefetchWindow);
    if (strings) {
        if (layout.constants.count)
            CachedJSValuePool::prefetchHeadTargets(*strings, at<uint8_t>(layout, layout.constants), layout.constants.count);
        prefetchStringTargets<DecoderStringTable::PrefetchFor::Atom>(*strings, 0, identifiersHead, identifierOrdinals);
    }
#endif
    // Let the atom table grow once for this block rather than as its identifiers trickle in. With a shared string table
    // string constants never enter it (jsStringFor) and most identifiers are already atoms after the first modules.
    if (unsigned expected = strings ? strings->expectedAtomTableInserts(layout.identifiers.count) : layout.identifiers.count + layout.constants.count; expected >= 64)
        AtomStringImpl::reserveCapacityForCurrentThread(expected);
    if (layout.constants.count) {
        codeBlock.m_constantRegisters = FixedVector<WriteBarrier<Unknown>>(layout.constants.count);
        CachedJSValuePool::decode(decoder, at<uint8_t>(layout, layout.constants), layout.constants.count, codeBlock.m_constantRegisters.mutableSpan().data(), &codeBlock, strings ? HeadPrefetch::All : HeadPrefetch::None);
    }
#if USE(BUN_JSC_ADDITIONS)
    if (strings)
        prefetchStringLookups(decoder.vm(), *strings, 0, identifiersHead, identifierOrdinals);
#endif
    decodeArrayFromTail<SourceCodeRepresentation>(decoder, at<SourceCodeRepresentation>(layout, layout.constantsSourceCodeRepresentation), layout.constantsSourceCodeRepresentation.count, codeBlock.m_constantsSourceCodeRepresentation);
#if USE(BUN_JSC_ADDITIONS)
    // The record sits with every other block's in the cold part of the payload (see create()); on a persistent
    // payload leave its page untouched until UnlinkedCodeBlock::expressionInfo() is first asked for a position.
    if (decoder.canBorrowPayload())
        codeBlock.m_cachedExpressionInfo = m_expressionInfo.operator->();
    else
#endif
        codeBlock.m_expressionInfo = m_expressionInfo->decode(decoder);
    decodeArrayFromTail<CachedIdentifier>(decoder, strings ? HeadPrefetch::All : HeadPrefetch::None, at<CachedIdentifier>(layout, layout.identifiers), layout.identifiers.count, codeBlock.m_identifiers);
    unsigned firstFunctionDeclToDecode = 0;
    if constexpr (std::is_same_v<CodeBlockType, UnlinkedModuleProgramCodeBlock>) {
        // The first ones stay in the payload until UnlinkedCodeBlock::functionDecl() asks: see CachedModuleCodeBlock::decode().
        firstFunctionDeclToDecode = static_cast<const CachedModuleCodeBlock*>(this)->numberOfFunctionDeclsToLeaveInPayload(decoder, tail);
    }
#if USE(BUN_JSC_ADDITIONS)
    // A block decoded from this record before, and dropped since, left its children behind: the ones still alive are used
    // again (see PersistentBytecodePayloads::rememberChildExecutables).
    FixedVector<Weak<UnlinkedFunctionExecutable>> remembered;
    uint16_t payloadIndex = decoder.persistentPayloadIndex();
    uint32_t recordOffset = payloadIndex ? static_cast<uint32_t>(decoder.offsetOf(this)) : 0;
    PersistentBytecodePayloads* payloads = payloadIndex ? &decoder.vm().persistentBytecodePayloads() : nullptr;
    if (payloads) {
        remembered = payloads->takeChildExecutables(payloadIndex, recordOffset);
        if constexpr (std::is_same_v<CodeBlockType, UnlinkedFunctionCodeBlock>)
            payloads->didDecodeFunctionBody(decoder.ptrForOffsetFromBase(0), recordOffset, layout.recordOffsetInRegion + sizeof(Record));
    }
    if (remembered.size() && remembered.size() == layout.functionDecls.count + layout.functionExprs.count) {
        auto decodeChildren = [&](const Array& array, auto& out, unsigned firstPosition, unsigned firstToDecode) {
            if (!array.count)
                return;
            out = std::remove_reference_t<decltype(out)>(array.count);
            auto* slots = at<CachedWriteBarrier<CachedFunctionExecutable>>(layout, array);
            for (unsigned i = 0; i < array.count; ++i) {
                if (UnlinkedFunctionExecutable* existing = remembered[firstPosition + i].get())
                    out[i].set(decoder.vm(), &codeBlock, existing);
                else if (i >= firstToDecode)
                    ::JSC::decode(decoder, slots[i], out[i], &codeBlock);
            }
        };
        decodeChildren(layout.functionDecls, codeBlock.m_functionDecls, 0, firstFunctionDeclToDecode);
        decodeChildren(layout.functionExprs, codeBlock.m_functionExprs, layout.functionDecls.count, 0);
    } else
#endif
    {
        if (firstFunctionDeclToDecode) {
            unsigned count = layout.functionDecls.count;
            codeBlock.m_functionDecls = UnlinkedCodeBlock::FunctionExpressionVector(count);
            auto* buffer = at<CachedWriteBarrier<CachedFunctionExecutable>>(layout, layout.functionDecls);
            for (unsigned i = firstFunctionDeclToDecode; i < count; ++i)
                ::JSC::decode(decoder, buffer[i], codeBlock.m_functionDecls[i], &codeBlock);
        } else
            decodeArrayFromTail<CachedWriteBarrier<CachedFunctionExecutable>>(decoder, at<CachedWriteBarrier<CachedFunctionExecutable>>(layout, layout.functionDecls), layout.functionDecls.count, codeBlock.m_functionDecls, &codeBlock);
        decodeArrayFromTail<CachedWriteBarrier<CachedFunctionExecutable>>(decoder, at<CachedWriteBarrier<CachedFunctionExecutable>>(layout, layout.functionExprs), layout.functionExprs.count, codeBlock.m_functionExprs, &codeBlock);
    }
#if USE(BUN_JSC_ADDITIONS)
    if (payloads) {
        codeBlock.m_cachedPayloadIndex = payloadIndex;
        codeBlock.m_cachedRecordOffset = recordOffset;
        payloads->retain(payloadIndex); // ~UnlinkedCodeBlock releases
    }
#endif
}

UnlinkedProgramCodeBlock* CachedProgramCodeBlock::decode(Decoder& decoder) const
{
    Tail tail = readTail();
    ActiveTailScope activeTail(decoder, this, tail);
    prefetchStringTableSlots(decoder, tail);
    UnlinkedProgramCodeBlock* codeBlock = new (NotNull, allocateCell<UnlinkedProgramCodeBlock>(decoder.vm())) UnlinkedProgramCodeBlock(decoder, *this);
    codeBlock->finishCreation(decoder.vm());
    Base::decode(decoder, *codeBlock, tail);
    decodeOwnMembers(decoder, *codeBlock);
    return codeBlock;
}

UnlinkedModuleProgramCodeBlock* CachedModuleCodeBlock::decode(Decoder& decoder) const
{
    Tail tail = readTail();
    ActiveTailScope activeTail(decoder, this, tail);
    prefetchStringTableSlots(decoder, tail);
    UnlinkedModuleProgramCodeBlock* codeBlock = new (NotNull, allocateCell<UnlinkedModuleProgramCodeBlock>(decoder.vm())) UnlinkedModuleProgramCodeBlock(decoder, *this);
    codeBlock->finishCreation(decoder.vm());
    Base::decode(decoder, *codeBlock, tail);
    decodeOwnMembers(decoder, *codeBlock);
    if (numberOfFunctionDeclsToLeaveInPayload(decoder, tail))
        codeBlock->m_heapAllocatedFunctionDeclSlots->setDecodeSource(Ref { decoder }, at<CachedWriteBarrier<CachedFunctionExecutable>>(tail.layout, tail.layout.functionDecls));
    return codeBlock;
}

// The function declarations InitializeEnvironment instantiates: with Options::useLazyModuleFunctionDeclarations() most
// are never instantiated, so their UnlinkedFunctionExecutables need not be made either.
unsigned CachedModuleCodeBlock::numberOfFunctionDeclsToLeaveInPayload(Decoder& decoder, const Tail& tail) const
{
    if (!Options::useLazyModuleFunctionDeclarations() || !decoder.canDeferIntoPayload())
        return 0;
    unsigned count = m_numberOfHeapAllocatedFunctionDecls;
    if (count > tail.layout.functionDecls.count || count != m_heapAllocatedFunctionDeclScopeOffsets.size())
        return 0;
    return count;
}

UnlinkedFunctionExecutable* ModuleFunctionDeclarationSlots::decode(VM&, unsigned index) const
{
    RELEASE_ASSERT(m_cachedFunctionDecls && index < size());
    auto* records = static_cast<const CachedWriteBarrier<CachedFunctionExecutable>*>(m_cachedFunctionDecls);
    return records[index].ptr().decode(*m_decoder);
}

UnlinkedEvalCodeBlock* CachedEvalCodeBlock::decode(Decoder& decoder) const
{
    Tail tail = readTail();
    ActiveTailScope activeTail(decoder, this, tail);
    prefetchStringTableSlots(decoder, tail);
    UnlinkedEvalCodeBlock* codeBlock = new (NotNull, allocateCell<UnlinkedEvalCodeBlock>(decoder.vm())) UnlinkedEvalCodeBlock(decoder, *this);
    codeBlock->finishCreation(decoder.vm());
    Base::decode(decoder, *codeBlock, tail);
    decodeOwnMembers(decoder, *codeBlock);
    return codeBlock;
}

UnlinkedFunctionCodeBlock* CachedFunctionCodeBlock::decode(Decoder& decoder) const
{
    Tail tail = readTail();
    ActiveTailScope activeTail(decoder, this, tail);
    prefetchStringTableSlots(decoder, tail);
    UnlinkedFunctionCodeBlock* codeBlock = new (NotNull, allocateCell<UnlinkedFunctionCodeBlock>(decoder.vm())) UnlinkedFunctionCodeBlock(decoder, *this);
    codeBlock->finishCreation(decoder.vm());
    Base::decode(decoder, *codeBlock, tail);
    decodeOwnMembers(decoder, *codeBlock);
    return codeBlock;
}


ALWAYS_INLINE UnlinkedProgramCodeBlock::UnlinkedProgramCodeBlock(Decoder& decoder, const CachedProgramCodeBlock& cachedCodeBlock)
    : Base(decoder, decoder.vm().unlinkedProgramCodeBlockStructure.get(), cachedCodeBlock)
{
}

ALWAYS_INLINE UnlinkedModuleProgramCodeBlock::UnlinkedModuleProgramCodeBlock(Decoder& decoder, const CachedModuleCodeBlock& cachedCodeBlock)
    : Base(decoder, decoder.vm().unlinkedModuleProgramCodeBlockStructure.get(), cachedCodeBlock)
{
}

ALWAYS_INLINE UnlinkedEvalCodeBlock::UnlinkedEvalCodeBlock(Decoder& decoder, const CachedEvalCodeBlock& cachedCodeBlock)
    : Base(decoder, decoder.vm().unlinkedEvalCodeBlockStructure.get(), cachedCodeBlock)
{
}

enum CachedFunctionExecutableFlag : uint32_t {
    // one word of 1- and 2-bit fields, written as a varint (the high bits are the rarely-set ones)
    ExecutableScriptModeShift = 0,
    ExecutableSuperBindingShift = 1,
    ExecutableConstructAbilityShift = 2,
    ExecutableHasNameShift = 3,
    ExecutableConstructorKindShift = 4, // 2 bits
    ExecutableFunctionModeShift = 6, // 2
    ExecutableImplementationVisibilityShift = 8, // 2
    ExecutableDerivedContextTypeShift = 10, // 2
    ExecutableEvalContextTypeShift = 12, // 2
    ExecutablePrivateBrandRequirementShift = 14,
    ExecutableInlineAttributeShift = 15,
    ExecutableNeedsClassFieldInitializerShift = 16,
    ExecutableIsBuiltinFunctionShift = 17,
    ExecutableIsBuiltinDefaultClassConstructorShift = 18,
};
static_assert(bitWidthOfImplementationVisibility <= 2);

void CachedFunctionExecutable::packScalars(const UnlinkedFunctionExecutable& executable, VarintWriter& writer)
{
    uint32_t flags = static_cast<uint32_t>(executable.m_scriptMode) << ExecutableScriptModeShift
        | static_cast<uint32_t>(executable.m_superBinding) << ExecutableSuperBindingShift
        | static_cast<uint32_t>(executable.m_constructAbility) << ExecutableConstructAbilityShift
        | static_cast<uint32_t>(executable.m_hasName) << ExecutableHasNameShift
        | static_cast<uint32_t>(executable.m_constructorKind) << ExecutableConstructorKindShift
        | static_cast<uint32_t>(executable.m_functionMode) << ExecutableFunctionModeShift
        | static_cast<uint32_t>(executable.m_implementationVisibility) << ExecutableImplementationVisibilityShift
        | static_cast<uint32_t>(executable.m_derivedContextType) << ExecutableDerivedContextTypeShift
        | static_cast<uint32_t>(executable.m_evalContextType) << ExecutableEvalContextTypeShift
        | static_cast<uint32_t>(executable.m_privateBrandRequirement) << ExecutablePrivateBrandRequirementShift
        | static_cast<uint32_t>(executable.m_inlineAttribute) << ExecutableInlineAttributeShift
        | static_cast<uint32_t>(executable.m_needsClassFieldInitializer) << ExecutableNeedsClassFieldInitializerShift
        | static_cast<uint32_t>(executable.m_isBuiltinFunction) << ExecutableIsBuiltinFunctionShift
        | static_cast<uint32_t>(executable.m_isBuiltinDefaultClassConstructor) << ExecutableIsBuiltinDefaultClassConstructorShift;
    executable.materializeDeferredScalarsIfNeeded();
    // Hot part: what link() (the FunctionExecutable's SourceCode), JSFunction structure selection, the first call
    // (features, ScriptExecutable::newCodeBlockFor) and compiler threads (parameterCount) need. Source positions cluster
    // around the function's start, so all but the first are deltas.
    writer.u32(flags);
    writer.u8(static_cast<uint8_t>(executable.m_lexicallyScopedFeatures));
    writer.u32(executable.m_features);
    writer.u32(executable.m_parameterCount);
    unsigned start = executable.m_startOffset;
    writer.u32(start);
    writer.i32(static_cast<int32_t>(executable.m_unlinkedFunctionStart - start));
    writer.u32(executable.m_sourceLength);
    // Cold part (introspection only): see UnlinkedFunctionExecutable::materializeDeferredScalarsSlow().
    writer.i32(static_cast<int32_t>(executable.m_parametersStartOffset - start));
    writer.i32(static_cast<int32_t>(executable.m_unlinkedFunctionEnd - (start + executable.m_sourceLength)));
}

Vector<uint8_t, 64> CachedFunctionExecutable::packedTail(const UnlinkedFunctionExecutable& executable)
{
    VarintWriter writer;
    packScalars(executable, writer);
    Vector<uint8_t, 64> bytes;
    bytes.grow(writer.size());
    writer.copyTo(bytes.mutableSpan().data());
    return bytes;
}

uint32_t CachedFunctionExecutable::headerFor(const UnlinkedFunctionExecutable& executable, const Encoder* encoder)
{
    executable.materializeDeferredMembersIfNeeded(); // the live members are read directly below and in encode()
    uint32_t header = static_cast<uint32_t>(executable.m_sourceParseMode) << ParseModeShift;
    if (executable.m_hasCapturedVariables)
        header |= HasCapturedVariables;
    if (executable.isClass())
        header |= IsClass;
    if (!executable.ecmaName().isNull())
        header |= HasName;
    if (executable.m_members.live().parentScopeTDZVariables)
        header |= HasTDZ;
    if (executable.m_members.live().rareData)
        header |= HasRareData;
    // While m_isCached those two slots hold a Decoder and record offsets, not code blocks.
    if (!executable.m_isCached && executable.m_unlinkedCodeBlockForCall)
        header |= HasCallSlot;
    if (!executable.m_isCached && executable.m_unlinkedCodeBlockForConstruct)
        header |= HasConstructSlot;
    if (encoder->updatable())
        header |= Updatable | HasCallSlot | HasConstructSlot;
    return header;
}

auto CachedFunctionExecutable::slotsView() const -> View
{
    View v;
    const uint8_t* p = bytes();
    v.header = m_header;
    p += sizeof(uint32_t);
    auto take = [&](auto*& out) {
        using T = std::remove_const_t<std::remove_pointer_t<std::remove_reference_t<decltype(out)>>>;
        out = reinterpret_cast<const T*>(p);
        p += sizeof(T);
    };
    if (v.header & Updatable)
        take(v.metadata);
    if (v.header & HasCallSlot)
        take(v.call);
    if (v.header & HasConstructSlot)
        take(v.construct);
    if (v.header & HasName)
        take(v.name);
    if (v.header & HasTDZ)
        take(v.tdz);
    if (v.header & HasRareData)
        take(v.rareData);
    v.tail = p;
    return v;
}

auto CachedFunctionExecutable::view(ScalarsToView scalarsToView) const -> View
{
    View v = slotsView();
    VarintReader reader(v.tail);
    Scalars& s = v.scalars;
    uint32_t flags = reader.u32();
    auto bits = [&](unsigned shift, unsigned width = 1) { return (flags >> shift) & ((1u << width) - 1); };
    s.scriptMode = bits(ExecutableScriptModeShift);
    s.superBinding = bits(ExecutableSuperBindingShift);
    s.constructAbility = bits(ExecutableConstructAbilityShift);
    s.hasName = bits(ExecutableHasNameShift);
    s.constructorKind = bits(ExecutableConstructorKindShift, 2);
    s.functionMode = bits(ExecutableFunctionModeShift, 2);
    s.implementationVisibility = static_cast<ImplementationVisibility>(bits(ExecutableImplementationVisibilityShift, 2));
    s.derivedContextType = bits(ExecutableDerivedContextTypeShift, 2);
    s.evalContextType = bits(ExecutableEvalContextTypeShift, 2);
    s.privateBrandRequirement = bits(ExecutablePrivateBrandRequirementShift);
    s.inlineAttribute = bits(ExecutableInlineAttributeShift);
    s.needsClassFieldInitializer = bits(ExecutableNeedsClassFieldInitializerShift);
    s.isBuiltinFunction = bits(ExecutableIsBuiltinFunctionShift);
    s.isBuiltinDefaultClassConstructor = bits(ExecutableIsBuiltinDefaultClassConstructorShift);
    s.lexicallyScopedFeatures = static_cast<LexicallyScopedFeatures>(reader.u8());
    s.hasCapturedVariables = v.header & HasCapturedVariables;
    s.sourceParseMode = static_cast<SourceParseMode>((v.header >> ParseModeShift) & 0xff);
    s.features = static_cast<CodeFeatures>(reader.u32());
    s.parameterCount = reader.u32();
    s.startOffset = reader.u32();
    s.unlinkedFunctionStart = s.startOffset + reader.i32();
    s.sourceLength = reader.u32();
    s.parametersStartOffset = s.unlinkedFunctionEnd = 0;
    if (scalarsToView == AllScalars) {
        s.parametersStartOffset = s.startOffset + reader.i32();
        s.unlinkedFunctionEnd = s.startOffset + s.sourceLength + reader.i32();
    }
    if (v.metadata) {
        // The jsc shell's disk cache patches these after a lazily compiled function joins the cache.
        s.features = v.metadata->m_features;
        s.lexicallyScopedFeatures = v.metadata->m_lexicallyScopedFeatures;
        s.hasCapturedVariables = v.metadata->m_hasCapturedVariables;
    }
    v.tailEnd = reader.position();
    return v;
}

#if USE(BUN_JSC_ADDITIONS)
std::optional<uint32_t> UnlinkedFunctionExecutable::classSourceStartWithoutMaterializing() const
{
    if (!m_membersAreDeferred) {
        auto* rareData = m_members.live().rareData.get();
        return rareData && !rareData->m_classSource.isNull() ? std::optional<uint32_t>(rareData->m_classSource.startOffset()) : std::nullopt;
    }
    auto* rareData = m_members.pending().record->slotsView().rareData;
    return rareData ? (*rareData)->classSourceStart() : std::nullopt;
}

std::optional<uint32_t> UnlinkedFunctionExecutable::firstClassElementOffsetWithoutMaterializing() const
{
    if (!m_membersAreDeferred) {
        auto* rareData = m_members.live().rareData.get();
        return rareData && !rareData->m_classElementDefinitions.isEmpty() ? std::optional<uint32_t>(rareData->m_classElementDefinitions.first().position.offset) : std::nullopt;
    }
    auto* rareData = m_members.pending().record->slotsView().rareData;
    return rareData ? (*rareData)->firstClassElementOffset() : std::nullopt;
}
#endif

void UnlinkedFunctionExecutable::materializeDeferredNameSlow() const
{
    ASSERT(m_nameIsDeferred && m_membersAreDeferred);
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread() && Thread::currentSingleton().atomStringTable() == vm().atomStringTable());
    auto* self = const_cast<UnlinkedFunctionExecutable*>(this);
    auto v = m_members.pending().record->slotsView();
    self->m_ecmaName = v.name->decode(*m_members.pending().decoder);
    WTF::atomicStore<MemoryOrder::Release>(&self->m_nameIsDeferred, false); // tryGetEcmaNameConcurrently()
    if (!v.tdz && !v.rareData && !m_scalarsAreDeferred)
        materializeDeferredMembersSlow(); // nothing else is in the record, so let go of the Decoder now
}

String UnlinkedFunctionExecutable::ecmaNameWithoutGCSlow() const
{
    ASSERT(m_nameIsDeferred && m_membersAreDeferred);
    ASSERT(!isCompilationThread()); // not synchronized with the mutator's materializeDeferredMembersSlow: use tryGetEcmaNameConcurrently()
    if (!vm().heap.currentThreadIsDoingGCWork()) {
        materializeDeferredNameSlow();
        return m_ecmaName.string();
    }
    // ErrorInstance::computeErrorInfo under Heap::runEndPhase (world stopped, the thread's atom string table cleared):
    // copy the name out of the record instead of materializing (atomizing) it.
    return m_members.pending().record->slotsView().name->decodePlainString(*m_members.pending().decoder);
}

void UnlinkedFunctionExecutable::materializeDeferredScalarsSlow() const
{
    ASSERT(m_scalarsAreDeferred && m_membersAreDeferred);
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread()); // the cold members share words with (mutator-only) flag bits
    auto* self = const_cast<UnlinkedFunctionExecutable*>(this);
    auto v = m_members.pending().record->view(); // re-reads the hot varints to find the cold ones; only introspection gets here
    self->m_parametersStartOffset = v.scalars.parametersStartOffset;
    self->m_unlinkedFunctionEnd = v.scalars.unlinkedFunctionEnd;
    self->m_scalarsAreDeferred = false;
    if (!m_nameIsDeferred && !v.tdz && !v.rareData)
        materializeDeferredMembersSlow(); // nothing else is in the record, so let go of the Decoder now
}

void UnlinkedFunctionExecutable::materializeDeferredMembersSlow() const
{
    ASSERT(m_membersAreDeferred);
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread());
    // The name and the cold scalars are read from the record this lets go of; either may finish the job itself.
    if (m_scalarsAreDeferred) {
        materializeDeferredScalarsSlow();
        if (!m_membersAreDeferred)
            return;
    }
    if (m_nameIsDeferred) {
        materializeDeferredNameSlow();
        if (!m_membersAreDeferred)
            return;
    }
    auto* self = const_cast<UnlinkedFunctionExecutable*>(this);
    Ref<Decoder> decoder = *m_members.pending().decoder;
    auto v = m_members.pending().record->slotsView();
    DeferredMembers::Live live;
    if (v.tdz)
        live.parentScopeTDZVariables = v.tdz->decode(decoder.get());
    if (v.rareData)
        live.rareData = std::unique_ptr<RareData>(v.rareData->decode(decoder.get()));
    self->m_members.settle(WTF::move(live));
}

ALWAYS_INLINE void CachedFunctionExecutable::encode(Encoder& encoder, const UnlinkedFunctionExecutable& executable)
{
    uint32_t header = headerFor(executable, &encoder);
    m_header = header;
    uint8_t* p = bytes() + sizeof(uint32_t);
    CachedFunctionExecutableMetadata* metadata = nullptr;
    CodeBlockSlot* call = nullptr;
    CodeBlockSlot* construct = nullptr;
    CachedIdentifier* name = nullptr;
    CachedRefPtr<CachedTDZEnvironmentLink>* tdz = nullptr;
    CachedPtr<CachedFunctionExecutableRareData>* rareData = nullptr;
    auto place = [&](auto*& out) {
        using T = std::remove_pointer_t<std::remove_reference_t<decltype(out)>>;
        out = new (p) T();
        p += sizeof(T);
    };
    if (header & Updatable)
        place(metadata);
    if (header & HasCallSlot)
        place(call);
    if (header & HasConstructSlot)
        place(construct);
    if (header & HasName)
        place(name);
    if (header & HasTDZ)
        place(tdz);
    if (header & HasRareData)
        place(rareData);
    {
        Vector<uint8_t, 64> tail = packedTail(executable);
        memcpy(p, tail.span().data(), tail.size());
        ASSERT(p + tail.size() == bytes() + sizeof(uint32_t) + tailSize(encoder, executable));
    }
    if (metadata) {
        metadata->m_features = executable.m_features;
        metadata->m_lexicallyScopedFeatures = executable.m_lexicallyScopedFeatures;
        metadata->m_hasCapturedVariables = executable.m_hasCapturedVariables;
    }
    if (rareData)
        rareData->encode(encoder, executable.m_members.live().rareData.get());
    if (name)
        name->encode(encoder, executable.ecmaName());
    if (tdz)
        tdz->encode(encoder, executable.m_members.live().parentScopeTDZVariables);

    WriteBarrier<UnlinkedFunctionCodeBlock> noCodeBlock;
    const auto& forCall = executable.m_isCached ? noCodeBlock : executable.m_unlinkedCodeBlockForCall;
    const auto& forConstruct = executable.m_isCached ? noCodeBlock : executable.m_unlinkedCodeBlockForConstruct;
    if (metadata && (!forCall || !forConstruct))
        encoder.addLeafExecutable(&executable, encoder.offsetOf(this)); // CachedBytecode::addFunctionUpdate patches the Updatable layout's slots

    encoder.deferBody(executable, { call, construct, forCall, forConstruct });
}

void Encoder::DeferredBody::encode(Encoder& encoder) const
{
#if USE(BUN_JSC_ADDITIONS)
    if (writtenAheadOf) {
        auto write = [&](const WriteBarrier<UnlinkedFunctionCodeBlock>& codeBlock) -> ptrdiff_t {
            return codeBlock ? encoder.offsetOf(CachedFunctionCodeBlock::create(encoder, *codeBlock.get())) : 0;
        };
        ptrdiff_t callRecord = write(forCall);
        encoder.didWriteAhead(*writtenAheadOf, callRecord, write(forConstruct));
        return;
    }
#endif
    if (call)
        call->encode(encoder, forCall);
    if (construct)
        construct->encode(encoder, forConstruct);
}

#if USE(BUN_JSC_ADDITIONS)
bool Encoder::DeferredBody::pointBackAt(Encoder& encoder, ptrdiff_t callRecord, ptrdiff_t constructRecord) const
{
    // What code the function has does not change during a link (VM::keepsUnlinkedCode).
    if (!!call != !!callRecord || !!construct != !!constructRecord)
        return false;
    if (call)
        call->pointAt(encoder, callRecord);
    if (construct)
        construct->pointAt(encoder, constructRecord);
    return true;
}
#endif

ALWAYS_INLINE UnlinkedFunctionExecutable* CachedFunctionExecutable::decode(Decoder& decoder) const
{
    UnlinkedFunctionExecutable* executable = new (NotNull, allocateCell<UnlinkedFunctionExecutable>(decoder.vm())) UnlinkedFunctionExecutable(decoder, *this);
    executable->finishCreation(decoder.vm());
    return executable;
}

ALWAYS_INLINE UnlinkedFunctionExecutable::UnlinkedFunctionExecutable(Decoder& decoder, const CachedFunctionExecutable& cachedExecutable)
    : Base(decoder.vm(), decoder.vm().unlinkedFunctionExecutableStructure.get())
    , m_hasCapturedVariables(false)
    , m_isCached(false)
    , m_singletonHasBeenInvalidated(false)
    , m_isGeneratedFromCache(true)
    , m_features(0)
    , m_lexicallyScopedFeatures(NoLexicallyScopedFeatures)
    , m_isClass(false)
    , m_nameIsDeferred(false)
    , m_membersAreDeferred(false)
    , m_scalarsAreDeferred(false)
    , m_unlinkedCodeBlockForCall()
    , m_unlinkedCodeBlockForConstruct()
    , m_members(nullptr)
{
    bool defer = decoder.canDeferIntoPayload();
    CachedFunctionExecutable::View v = cachedExecutable.view(defer ? CachedFunctionExecutable::HotScalarsOnly : CachedFunctionExecutable::AllScalars);
    const auto& scalars = v.scalars;
    m_hasCapturedVariables = scalars.hasCapturedVariables;
    m_features = scalars.features;
    m_lexicallyScopedFeatures = scalars.lexicallyScopedFeatures;
    m_isClass = !!(v.header & CachedFunctionExecutable::IsClass);
    if (defer) {
        m_members.defer(decoder, cachedExecutable);
        m_scalarsAreDeferred = true;
        m_nameIsDeferred = !!v.name;
        v.name = nullptr;
        v.tdz = nullptr;
        v.rareData = nullptr;
    }
    if (v.name)
        m_ecmaName = v.name->decode(decoder);
    if (v.tdz)
        m_members.live().parentScopeTDZVariables = v.tdz->decode(decoder);
    if (v.rareData) {
        m_members.live().rareData = std::unique_ptr<RareData>(v.rareData->decode(decoder));
        ASSERT_WITH_MESSAGE(m_members.live().rareData->m_classSource.isNull() || m_isClass, "payload predates the IsClass header bit (stale bytecode cache version)");
    }
    m_unlinkedFunctionStart = scalars.unlinkedFunctionStart;
    m_isBuiltinFunction = scalars.isBuiltinFunction;
    m_isBuiltinDefaultClassConstructor = scalars.isBuiltinDefaultClassConstructor;
    m_constructAbility = scalars.constructAbility;
    m_startOffset = scalars.startOffset;
    m_scriptMode = scalars.scriptMode;
    m_sourceLength = scalars.sourceLength;
    m_superBinding = scalars.superBinding;
    m_parametersStartOffset = scalars.parametersStartOffset;
    m_unlinkedFunctionEnd = scalars.unlinkedFunctionEnd;
    m_needsClassFieldInitializer = scalars.needsClassFieldInitializer;
    m_parameterCount = scalars.parameterCount;
    m_privateBrandRequirement = scalars.privateBrandRequirement;
    m_constructorKind = scalars.constructorKind;
    m_sourceParseMode = scalars.sourceParseMode;
    m_implementationVisibility = static_cast<unsigned>(scalars.implementationVisibility);
    m_functionMode = scalars.functionMode;
    m_derivedContextType = scalars.derivedContextType;
    m_inlineAttribute = scalars.inlineAttribute;
    m_evalContextType = scalars.evalContextType;
    m_hasName = scalars.hasName;

    uint32_t leafExecutables = 2;
    auto slotOffset = [&](const CachedFunctionExecutable::CodeBlockSlot* slot) -> int32_t {
        if (!slot || slot->isEmpty())
            return 0;
        m_isCached = true;
        leafExecutables--;
        return static_cast<int32_t>(decoder.offsetOf(slot));
    };
    if ((v.call && !v.call->isEmpty()) || (v.construct && !v.construct->isEmpty())) {
        m_cachedCodeBlockForCallOffset = slotOffset(v.call);
        m_cachedCodeBlockForConstructOffset = slotOffset(v.construct);
        m_decoder = &decoder;
    }

    if (leafExecutables && (v.header & CachedFunctionExecutable::Updatable))
        decoder.addLeafExecutable(this, decoder.offsetOf(&cachedExecutable));
}

enum CachedCodeBlockFlag : uint32_t {
    CodeBlockIsConstructorShift = 0,
    CodeBlockSuperBindingShift = 1,
    CodeBlockScriptModeShift = 2,
    CodeBlockIsArrowFunctionContextShift = 3,
    CodeBlockIsClassContextShift = 4,
    CodeBlockHasTailCallsShift = 5,
    CodeBlockHasCheckpointsShift = 6,
    CodeBlockConstructorKindShift = 7, // 2 bits
    CodeBlockDerivedContextTypeShift = 9, // 2
    CodeBlockEvalContextTypeShift = 11, // 2
    CodeBlockCodeTypeShift = 13, // 2
    CodeBlockIsBuiltinFunctionShift = 15,
    CodeBlockIsBuiltinDefaultClassConstructorShift = 16,
};

template<typename CodeBlockType>
void CachedCodeBlock<CodeBlockType>::packScalars(const UnlinkedCodeBlock& codeBlock, VarintWriter& writer)
{
    uint32_t flags = static_cast<uint32_t>(codeBlock.m_isConstructor) << CodeBlockIsConstructorShift
        | static_cast<uint32_t>(codeBlock.m_superBinding) << CodeBlockSuperBindingShift
        | static_cast<uint32_t>(codeBlock.m_scriptMode) << CodeBlockScriptModeShift
        | static_cast<uint32_t>(codeBlock.m_isArrowFunctionContext) << CodeBlockIsArrowFunctionContextShift
        | static_cast<uint32_t>(codeBlock.m_isClassContext) << CodeBlockIsClassContextShift
        | static_cast<uint32_t>(codeBlock.m_hasTailCalls) << CodeBlockHasTailCallsShift
        | static_cast<uint32_t>(codeBlock.m_hasCheckpoints) << CodeBlockHasCheckpointsShift
        | static_cast<uint32_t>(codeBlock.m_constructorKind) << CodeBlockConstructorKindShift
        | static_cast<uint32_t>(codeBlock.m_derivedContextType) << CodeBlockDerivedContextTypeShift
        | static_cast<uint32_t>(codeBlock.m_evalContextType) << CodeBlockEvalContextTypeShift
        | static_cast<uint32_t>(codeBlock.m_codeType) << CodeBlockCodeTypeShift
        | static_cast<uint32_t>(codeBlock.m_isBuiltinFunction) << CodeBlockIsBuiltinFunctionShift
        | static_cast<uint32_t>(codeBlock.m_isBuiltinDefaultClassConstructor) << CodeBlockIsBuiltinDefaultClassConstructorShift;
    writer.u32(flags);
    writer.u8(static_cast<uint8_t>(codeBlock.m_parseMode));
    writer.u8(codeBlock.m_codeGenerationMode.toRaw());
    writer.i32(codeBlock.m_thisRegister.offset());
    writer.i32(codeBlock.m_scopeRegister.offset());
    writer.i32(codeBlock.m_numVars);
    writer.i32(codeBlock.m_numCalleeLocals);
    writer.i32(codeBlock.m_numParameters);
    writer.u32(codeBlock.m_numberOfArrayProfiles);
    writer.u32(codeBlock.m_binaryArithProfiles.size());
    writer.u32(codeBlock.m_unaryArithProfiles.size());
}

template<typename CodeBlockType>
void CachedCodeBlock<CodeBlockType>::packLayout(const Layout& layout, VarintWriter& writer)
{
    writer.u8(layout.flags);
    writer.u32(layout.recordOffsetInRegion);
    if (layout.flags & LayoutHasMetadata)
        writer.u32(layout.metadataValueProfiles);
    auto array = [&](const Array& a) {
        writer.u32(a.count);
        if (a.count)
            writer.i32(a.at);
    };
    array(layout.steps);
    array(layout.instructions);
    array(layout.constants);
    array(layout.constantsSourceCodeRepresentation);
    array(layout.identifiers);
    array(layout.functionDecls);
    array(layout.functionExprs);
    if (layout.flags & LayoutHasExtras)
        writer.i32(layout.extrasAt);
}

template<typename CodeBlockType>
auto CachedCodeBlock<CodeBlockType>::readTail() const -> Tail
{
    Tail tail;
    VarintReader reader(tailBytes());
    Layout& layout = tail.layout;
    layout.flags = reader.u8();
    layout.recordOffsetInRegion = reader.u32();
    if (layout.flags & LayoutHasMetadata)
        layout.metadataValueProfiles = reader.u32();
    auto array = [&](Array& a) {
        a.count = reader.u32();
        if (a.count)
            a.at = reader.i32();
    };
    array(layout.steps);
    array(layout.instructions);
    array(layout.constants);
    array(layout.constantsSourceCodeRepresentation);
    array(layout.identifiers);
    array(layout.functionDecls);
    array(layout.functionExprs);
    if (layout.flags & LayoutHasExtras)
        layout.extrasAt = reader.i32();

    Scalars& s = tail.scalars;
    uint32_t flags = reader.u32();
    auto bits = [&](unsigned shift, unsigned width = 1) -> unsigned { return (flags >> shift) & ((1u << width) - 1); };
    s.isConstructor = bits(CodeBlockIsConstructorShift);
    s.superBinding = bits(CodeBlockSuperBindingShift);
    s.scriptMode = bits(CodeBlockScriptModeShift);
    s.isArrowFunctionContext = bits(CodeBlockIsArrowFunctionContextShift);
    s.isClassContext = bits(CodeBlockIsClassContextShift);
    s.hasTailCalls = bits(CodeBlockHasTailCallsShift);
    s.hasCheckpoints = bits(CodeBlockHasCheckpointsShift);
    s.constructorKind = bits(CodeBlockConstructorKindShift, 2);
    s.derivedContextType = bits(CodeBlockDerivedContextTypeShift, 2);
    s.evalContextType = bits(CodeBlockEvalContextTypeShift, 2);
    s.codeType = bits(CodeBlockCodeTypeShift, 2);
    s.isBuiltinFunction = bits(CodeBlockIsBuiltinFunctionShift);
    s.isBuiltinDefaultClassConstructor = bits(CodeBlockIsBuiltinDefaultClassConstructorShift);
    s.parseMode = static_cast<SourceParseMode>(reader.u8());
    s.codeGenerationMode = OptionSet<CodeGenerationMode>::fromRaw(reader.u8());
    s.thisRegister = VirtualRegister(reader.i32());
    s.scopeRegister = VirtualRegister(reader.i32());
    s.numVars = reader.i32();
    s.numCalleeLocals = reader.i32();
    s.numParameters = reader.i32();
    s.numArrayProfiles = reader.u32();
    s.numBinaryArithProfiles = reader.u32();
    s.numUnaryArithProfiles = reader.u32();
    return tail;
}

template<typename CodeBlockType>
auto CachedCodeBlock<CodeBlockType>::create(Encoder& encoder, const CodeBlockType& codeBlock) -> Record*
{
    ptrdiff_t regionStart = encoder.currentOffset();
    Layout layout;
    auto place = [&](Array& array, unsigned count, auto&& write) {
        array.count = count;
        if (count)
            array.at = safeCast<int32_t>(write() - regionStart);
    };

    // These three may be shared with an identical array written earlier.
    {
        Encoder::ShareableArrayScope shareable(encoder);
        const UnlinkedMetadataTable& metadata = codeBlock.m_metadata.get();
        if (metadata.m_hasMetadata) {
            layout.flags |= LayoutHasMetadata;
            layout.metadataValueProfiles = metadata.m_numValueProfiles;
            auto steps = CachedMetadataSteps::compute(metadata);
            place(layout.steps, steps.size(), [&] { return encodeArrayForTail<uint32_t>(encoder, steps); });
        }
        const JSInstructionStream& instructions = *codeBlock.m_instructions;
        RELEASE_ASSERT(!instructions.isBorrowed()); // a borrowed stream's bytes live in the payload being read
        place(layout.instructions, instructions.m_instructions.size(), [&] { return encodeArrayForTail<uint8_t>(encoder, instructions.m_instructions); });
        place(layout.constantsSourceCodeRepresentation, codeBlock.m_constantsSourceCodeRepresentation.size(), [&] { return encodeArrayForTail<SourceCodeRepresentation>(encoder, codeBlock.m_constantsSourceCodeRepresentation); });
    }
    place(layout.constants, codeBlock.m_constantRegisters.size(), [&] { return CachedJSValuePool::encode(encoder, codeBlock.m_constantRegisters.span()); });
    place(layout.identifiers, codeBlock.m_identifiers.size(), [&] { return encodeArrayForTail<CachedIdentifier>(encoder, codeBlock.m_identifiers); });
    // The children's slots are part of this block's bytes; the records they point at are written after the region.
    auto allocateSlots = [&](unsigned count) {
        auto result = encoder.malloc(sizeof(CachedWriteBarrier<CachedFunctionExecutable>) * count, alignof(CachedWriteBarrier<CachedFunctionExecutable>));
        static_assert(PayloadType<CachedWriteBarrier<CachedFunctionExecutable>>);
        new (result.buffer()) CachedWriteBarrier<CachedFunctionExecutable>[count];
        return result.offset();
    };
    place(layout.functionDecls, codeBlock.m_functionDecls.size(), [&] { return allocateSlots(codeBlock.m_functionDecls.size()); });
    place(layout.functionExprs, codeBlock.m_functionExprs.size(), [&] { return allocateSlots(codeBlock.m_functionExprs.size()); });
    if (CachedCodeBlockExtras::isNeeded(codeBlock)) {
        layout.flags |= LayoutHasExtras;
        auto result = encoder.malloc(sizeof(CachedCodeBlockExtras), alignof(CachedCodeBlockExtras));
        layout.extrasAt = safeCast<int32_t>(result.offset() - regionStart);
        static_assert(PayloadType<CachedCodeBlockExtras>);
        (new (result.buffer()) CachedCodeBlockExtras())->encode(encoder, codeBlock);
    }

    VarintWriter writer;
    // The tail holds the record's own offset in the region as a varint, so its size is settled where it is placed.
    auto result = encoder.mallocPlaced(alignof(Record), [&](ptrdiff_t offset) {
        layout.recordOffsetInRegion = safeCast<uint32_t>(offset - regionStart);
        writer = { };
        packLayout(layout, writer);
        packScalars(codeBlock, writer);
        return sizeof(Record) + writer.size();
    });
    static_assert(PayloadType<Record>);
    Record* record = new (result.buffer()) Record();
    writer.copyTo(record->tailBytes());
    encoder.deferCold([record, &encoder, &codeBlock] {
        // Position-independent, so an identical one written earlier is reused.
        auto bytes = CachedExpressionInfo::pack(codeBlock.expressionInfo());
        unsigned hash = StringHasher::computeHashAndMaskTop8Bits(bytes.span()) ^ static_cast<unsigned>(bytes.size());
        ptrdiff_t at;
        if (auto existing = encoder.existingIdenticalArray(bytes.span(), hash, alignof(CachedExpressionInfo)))
            at = *existing;
        else {
            auto allocation = encoder.malloc(bytes.size(), alignof(CachedExpressionInfo));
            memcpySpan(std::span { allocation.buffer(), bytes.size() }, bytes.span());
            encoder.registerArray(hash, allocation.offset(), bytes.size());
            at = allocation.offset();
        }
        record->m_expressionInfo.pointAtPayloadOffset(encoder, at);
    });
    record->encodeOwnMembers(encoder, codeBlock);

    auto encodeChildren = [&](const Array& slots, const auto& executables) {
        if (!slots.count)
            return;
        auto bytes = encoder.mutableBytesAt(regionStart + slots.at, sizeof(CachedWriteBarrier<CachedFunctionExecutable>) * slots.count);
        auto* slot = reinterpret_cast<CachedWriteBarrier<CachedFunctionExecutable>*>(bytes.data());
        for (unsigned i = 0; i < slots.count; ++i)
            slot[i].encode(encoder, executables[i]);
    };
    for (unsigned i = 0; i < codeBlock.m_functionDecls.size(); ++i)
        const_cast<UnlinkedCodeBlock&>(static_cast<const UnlinkedCodeBlock&>(codeBlock)).functionDecl(i); // a module's may still be in the payload it was decoded from
    encodeChildren(layout.functionDecls, codeBlock.m_functionDecls);
    encodeChildren(layout.functionExprs, codeBlock.m_functionExprs);
    return record;
}

class CachedSourceCodeKey : public CachedObject<SourceCodeKey> {
public:
    void encode(Encoder& encoder, const SourceCodeKey& key)
    {
        m_sourceCode.encode(encoder, key.m_sourceCode);
        m_name.encode(encoder, key.m_name);
        m_flags = key.m_flags.m_flags;
        m_hash = key.hash();
        m_functionConstructorParametersEndPosition = key.m_functionConstructorParametersEndPosition;
    }

    void decode(Decoder& decoder, SourceCodeKey& key) const
    {
        m_sourceCode.decode(decoder, key.m_sourceCode);
        m_name.decode(decoder, key.m_name);
        key.m_flags.m_flags = m_flags;
        key.m_hash = m_hash;
        key.m_functionConstructorParametersEndPosition = m_functionConstructorParametersEndPosition;
    }

    bool scalarsMatch(const SourceCodeKey& key) const
    {
        return m_hash == key.hash()
            && m_sourceCode.length() == static_cast<int64_t>(key.length())
            && m_flags == key.m_flags.m_flags
            && m_functionConstructorParametersEndPosition == key.m_functionConstructorParametersEndPosition;
    }

private:
    CachedUnlinkedSourceCode m_sourceCode;
    CachedString m_name;
    unsigned m_flags;
    unsigned m_hash;
    int m_functionConstructorParametersEndPosition;
};

class GenericCacheEntry {
public:
    uint32_t* payloadSizeSlot() { return &m_payloadSize; }
    bool headerMatches(size_t payloadSize, const SourceCodeKey&) const;
    UnlinkedCodeBlock* decodeCodeBlock(Decoder&, const SourceCodeKey&) const;
    bool decode(Decoder&, SourceCodeKey&) const;
    bool isStillValid(Decoder&, const SourceCodeKey&, CachedCodeBlockTag) const;

protected:
    // Folded into the stored version so that reinterpreting existing record bits (which an embedder-supplied cache version
    // need not notice) still rejects older payloads. Bump when you do that. 1: CachedFunctionExecutable::IsClass.
    // 2: CachedFunctionExecutable's varint tail reordered into a hot and a cold part. 3: the records' integrity trailers dropped.
    // 4: GenericCacheEntry lost its (always empty) boot session UUID. 5: module code declares @moduleLoader and passes it to
    // @importModule. 6: op_iterator_close_check (opcode numbering). 7: op_new_reg_exp_shared (opcode numbering). 8: op_iterator_close_check jumps.
    // 9: out-of-line jump targets moved into CachedCodeBlockRareData, a code block's scalars lost the number of value profiles;
    // LazyClosureVar resolve types, module function slot table.
    // 10: GenericCacheEntry records the payload's size.
    // 11: source positions are offsets only (321541@main): no lines or columns in ExpressionInfo, a function executable's
    // scalars, a global code block, a class source or a JSTextPosition.
    // 12: a global code block and the entry of a builtin function have the line starts of their source.
    // 13: upstream's op_iterator_close_check (with metadata) replaces the fork's, and op_iterator_open / op_iterator_next
    // keep a String's iteration state in their registers too (321765@main, 322172@main; opcode numbering).
    // 14: op_profile_control_flow says whether its basic block is in a loop header.
    // 15: upstream's op_call_varargs_with_spread (325231@main; opcode numbering).
    // 16: upstream's op_save_generator_locals and op_restore_generator_locals (328061@main; opcode numbering).
    // 17: a generator keeps the locals of its suspended body (328591@main): op_create_generator_frame_environment and op_new_generator
    // are gone (opcode numbering), the opcodes that create a generator name its number of frame slots, and the two opcodes of 16
    // name slots of the generator. op_iterator_open says whether it is stepped at once (328716@main).
    // 18: the third argument of @importModule is the phase of the import (a ModulePhase), not whether it is deferred.
    static constexpr uint32_t cachedTypesFormatRevision = 18;
    static uint32_t currentCacheVersion() { return computeJSCBytecodeCacheVersion() ^ (cachedTypesFormatRevision * 0x9E3779B9u); }

    GenericCacheEntry(Encoder& encoder, CachedCodeBlockTag tag)
        : m_cacheVersion(currentCacheVersion())
        , m_tag(tag)
        , m_reservedCalleeLocals(CodeBlock::llintBaselineCalleeSaveSpaceAsVirtualRegisters())
    {
        UNUSED_PARAM(encoder);
    }

    NODELETE CachedCodeBlockTag tag() const { return m_tag; }

    bool isUpToDate(size_t payloadSize) const
    {
        if (m_cacheVersion != currentCacheVersion())
            return false;
        // A payload cut short (a partial write, a truncated file) is not this payload.
        if (!m_payloadSize || payloadSize < m_payloadSize)
            return false;
        // BytecodeGenerator numbers a code block's locals after the LLInt/baseline callee-save area, so its size is baked into the bytecode.
        if (m_reservedCalleeLocals != CodeBlock::llintBaselineCalleeSaveSpaceAsVirtualRegisters())
            return false;
        return true;
    }

private:
    uint32_t m_cacheVersion;
    CachedCodeBlockTag m_tag;
    uint32_t m_reservedCalleeLocals;
    uint32_t m_payloadSize { 0 };
};

static_assert(alignof(GenericCacheEntry) <= encoderMaxAlignment);

template<typename UnlinkedCodeBlockType>
class CacheEntry : public GenericCacheEntry {
public:
    CacheEntry(Encoder& encoder)
        : GenericCacheEntry(encoder, CachedCodeBlockTypeImpl<UnlinkedCodeBlockType>::tag)
    {
    }

    void encode(Encoder& encoder, std::pair<SourceCodeKey, const UnlinkedCodeBlockType*> pair)
    {
        m_key.encode(encoder, pair.first);
        m_codeBlock.encode(encoder, pair.second);
    }

private:
    friend GenericCacheEntry;

    bool isStillValid(Decoder& decoder, const SourceCodeKey& key) const
    {
        SourceCodeKey decodedKey;
        m_key.decode(decoder, decodedKey);
        return decodedKey == key;
    }

    UnlinkedCodeBlockType* decodeCodeBlock(Decoder& decoder, const SourceCodeKey& key) const
    {
        ASSERT(tag() == CachedCodeBlockTypeImpl<UnlinkedCodeBlockType>::tag);
        SourceCodeKey decodedKey;
        m_key.decode(decoder, decodedKey);
        if (decodedKey != key)
            return nullptr;
        return m_codeBlock.decode(decoder);
    }

    bool decode(Decoder& decoder, SourceCodeKey& key) const
    {
        m_key.decode(decoder, key);
        return true;
    }

    CachedSourceCodeKey m_key;
    CachedPtr<CachedCodeBlockType<UnlinkedCodeBlockType>> m_codeBlock;
};

static_assert(alignof(CacheEntry<UnlinkedProgramCodeBlock>) <= alignof(std::max_align_t));
static_assert(alignof(CacheEntry<UnlinkedModuleProgramCodeBlock>) <= alignof(std::max_align_t));

bool GenericCacheEntry::headerMatches(size_t payloadSize, const SourceCodeKey& key) const
{
    if (!isUpToDate(payloadSize))
        return false;

    switch (m_tag) {
    case CachedCodeBlockTag::CachedProgramCodeBlockTag:
        return key.scriptMode() == JSParserScriptMode::Classic && std::bit_cast<const CacheEntry<UnlinkedProgramCodeBlock>*>(this)->m_key.scalarsMatch(key);
    case CachedCodeBlockTag::CachedModuleCodeBlockTag:
        return key.scriptMode() == JSParserScriptMode::Module && std::bit_cast<const CacheEntry<UnlinkedModuleProgramCodeBlock>*>(this)->m_key.scalarsMatch(key);
    case CachedCodeBlockTag::CachedBuiltinFunctionTag:
    case CachedCodeBlockTag::CachedEvalCodeBlockTag:
        // We do not cache eval code blocks
        break;
    }
    return false;
}

UnlinkedCodeBlock* GenericCacheEntry::decodeCodeBlock(Decoder& decoder, const SourceCodeKey& key) const
{
    if (!headerMatches(decoder.size(), key))
        return nullptr;

    if (m_tag == CachedCodeBlockTag::CachedProgramCodeBlockTag)
        return std::bit_cast<const CacheEntry<UnlinkedProgramCodeBlock>*>(this)->decodeCodeBlock(decoder, key);
    return std::bit_cast<const CacheEntry<UnlinkedModuleProgramCodeBlock>*>(this)->decodeCodeBlock(decoder, key);
}

bool GenericCacheEntry::decode(Decoder& decoder, SourceCodeKey& key) const
{
    if (!isUpToDate(decoder.size()))
        return false;

    switch (m_tag) {
    case CachedCodeBlockTag::CachedProgramCodeBlockTag:
        return std::bit_cast<const CacheEntry<UnlinkedProgramCodeBlock>*>(this)->decode(decoder, key);
    case CachedCodeBlockTag::CachedModuleCodeBlockTag:
        return std::bit_cast<const CacheEntry<UnlinkedModuleProgramCodeBlock>*>(this)->decode(decoder, key);
    case CachedCodeBlockTag::CachedBuiltinFunctionTag:
    case CachedCodeBlockTag::CachedEvalCodeBlockTag:
        // We do not cache eval code blocks
        return false;
    }

    return false;
}

bool GenericCacheEntry::isStillValid(Decoder& decoder, const SourceCodeKey& key, CachedCodeBlockTag tag) const
{
    if (!isUpToDate(decoder.size()))
        return false;

    switch (tag) {
    case CachedCodeBlockTag::CachedProgramCodeBlockTag:
        return std::bit_cast<const CacheEntry<UnlinkedProgramCodeBlock>*>(this)->isStillValid(decoder, key);
    case CachedCodeBlockTag::CachedModuleCodeBlockTag:
        return std::bit_cast<const CacheEntry<UnlinkedModuleProgramCodeBlock>*>(this)->isStillValid(decoder, key);
    case CachedCodeBlockTag::CachedBuiltinFunctionTag:
    case CachedCodeBlockTag::CachedEvalCodeBlockTag:
        // We do not cache eval code blocks
        RELEASE_ASSERT_NOT_REACHED();
    }
    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

template<typename UnlinkedCodeBlockType>
GenericCacheEntry* encodeCodeBlock(Encoder& encoder, const SourceCodeKey& key, const UnlinkedCodeBlock* codeBlock)
{
    auto* entry = encoder.template malloc<CacheEntry<UnlinkedCodeBlockType>>(encoder);
    entry->encode(encoder, { key, uncheckedDowncast<UnlinkedCodeBlockType>(codeBlock) });
    return entry;
}

// A builtin function (BuiltinExecutables::createExecutable) and, lazily, its body and nested functions. The embedder
// supplies the source it was created from and a stamp identifying that source's contents; nothing is hashed at load.
class BuiltinFunctionCacheEntry : public GenericCacheEntry {
public:
    BuiltinFunctionCacheEntry(Encoder& encoder)
        : GenericCacheEntry(encoder, CachedCodeBlockTag::CachedBuiltinFunctionTag)
    {
    }

    void encode(Encoder& encoder, const UnlinkedFunctionExecutable& executable, const SourceCode& source, unsigned embedderStamp)
    {
        m_sourceLength = source.length();
        m_embedderStamp = embedderStamp;
        m_executable.encode(encoder, &executable);
        m_lineStarts.encode(encoder, source.provider()->lineStartsForBytecode());
    }

    bool headerMatches(size_t payloadSize, SourceProvider& provider, unsigned embedderStamp) const
    {
        if (tag() != CachedCodeBlockTag::CachedBuiltinFunctionTag || !isUpToDate(payloadSize))
            return false;
        return m_sourceLength == provider.source().length() && m_embedderStamp == embedderStamp;
    }

    UnlinkedFunctionExecutable* decode(Decoder& decoder, SourceProvider& provider, unsigned embedderStamp) const
    {
        if (!headerMatches(decoder.size(), provider, embedderStamp))
            return nullptr;
        if (auto lineStarts = m_lineStarts.decode(decoder))
            provider.setLineStarts(WTF::move(lineStarts));
        return m_executable.decode(decoder);
    }

private:
    unsigned m_sourceLength { 0 };
    unsigned m_embedderStamp { 0 };
    CachedPtr<CachedFunctionExecutable> m_executable;
    CachedLineStarts m_lineStarts;
};

RefPtr<CachedBytecode> encodeBuiltinFunction(VM& vm, const UnlinkedFunctionExecutable* executable, const SourceCode& source, unsigned embedderStamp, EncoderStringTable* externalStrings, BytecodeCacheUpdatable updatable)
{
    BytecodeCacheError error;
    FileSystem::FileHandle invalidFileHandle;
    Encoder encoder(vm, invalidFileHandle, Encoder::NumberStrings::Yes, externalStrings, updatable);
    auto* entry = encoder.template malloc<BuiltinFunctionCacheEntry>(encoder);
    entry->encode(encoder, *executable, source, embedderStamp);
    encoder.encodeDeferred();
    return encoder.release(error, entry->payloadSizeSlot());
}

// Null if the payload cannot hold one where its entry is said to be.
template<typename Entry>
static const Entry* cacheEntryOf(const CachedBytecode& cachedBytecode)
{
    auto span = cachedBytecode.span();
    size_t entryOffset = 0;
#if USE(BUN_JSC_ADDITIONS)
    entryOffset = cachedBytecode.entryOffset();
#endif
    if (span.size() < entryOffset || span.size() - entryOffset < sizeof(Entry) || entryOffset % alignof(Entry))
        return nullptr;
    return std::bit_cast<const Entry*>(span.data() + entryOffset);
}

static const GenericCacheEntry* cacheEntryOf(const CachedBytecode& cachedBytecode)
{
    return cacheEntryOf<CacheEntry<UnlinkedProgramCodeBlock>>(cachedBytecode);
}

UnlinkedFunctionExecutable* decodeBuiltinFunction(VM& vm, Ref<CachedBytecode> cachedBytecode, SourceProvider& provider, unsigned embedderStamp, Decoder::RecoverableCode recoverableCode)
{
    auto* entry = cacheEntryOf<BuiltinFunctionCacheEntry>(cachedBytecode.get());
    if (!entry || !entry->headerMatches(cachedBytecode->size(), provider, embedderStamp) || !cachedBytecode->tryCopyPayloadIfBorrowed())
        return nullptr;
    entry = cacheEntryOf<BuiltinFunctionCacheEntry>(cachedBytecode.get());
    Ref decoder = Decoder::create(vm, WTF::move(cachedBytecode), &provider, recoverableCode);
    DeferGC deferGC(vm);
    UnlinkedFunctionExecutable* executable = entry->decode(decoder.get(), provider, embedderStamp);
#if USE(BUN_JSC_ADDITIONS)
    // The builtin is the module; its code is recorded when it is run, like any function's.
    if (auto* recorder = executable && decoder->canBorrowPayload() ? BytecodeOrderRecorder::ofVM(vm) : nullptr) [[unlikely]]
        recorder->didDecodeModule(decoder->orderSource());
#endif
    return executable;
}

NEVER_INLINE RefPtr<CachedBytecode> encodeCodeBlock(VM& vm, const SourceCodeKey& key, const UnlinkedCodeBlock* codeBlock, FileSystem::FileHandle& fileHandle, BytecodeCacheError& error, EncoderStringTable* externalStrings, BytecodeCacheUpdatable updatable)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, static_cast<RefPtr<CachedBytecode> (*)(VM&, const SourceCodeKey&, const UnlinkedCodeBlock*, FileSystem::FileHandle&, BytecodeCacheError&, EncoderStringTable*, BytecodeCacheUpdatable)>(encodeCodeBlock));
    const ClassInfo* classInfo = codeBlock->classInfo();

    Encoder encoder(vm, fileHandle, Encoder::NumberStrings::Yes, externalStrings, updatable);
    GenericCacheEntry* entry = nullptr;
    if (classInfo == UnlinkedProgramCodeBlock::info())
        entry = encodeCodeBlock<UnlinkedProgramCodeBlock>(encoder, key, codeBlock);
    else if (classInfo == UnlinkedModuleProgramCodeBlock::info())
        entry = encodeCodeBlock<UnlinkedModuleProgramCodeBlock>(encoder, key, codeBlock);
    else
        ASSERT(classInfo == UnlinkedEvalCodeBlock::info());
    encoder.encodeDeferred();

    return encoder.release(error, entry ? entry->payloadSizeSlot() : nullptr);
}

RefPtr<CachedBytecode> encodeCodeBlock(VM& vm, const SourceCodeKey& key, const UnlinkedCodeBlock* codeBlock, EncoderStringTable* externalStrings, BytecodeCacheUpdatable updatable)
{
    BytecodeCacheError error;
    FileSystem::FileHandle invalidFileHandle;
    return encodeCodeBlock(vm, key, codeBlock, invalidFileHandle, error, externalStrings, updatable);
}

#if USE(BUN_JSC_ADDITIONS)
WTF_MAKE_TZONE_ALLOCATED_IMPL(BytecodeLinkEncoder);

struct BytecodeLinkEncoder::Impl {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Impl);

    // A module's or program's code block under its key, or an embedder's builtin function (encodeBuiltinFunction).
    struct Module {
        SourceCodeKey key;
        Strong<JSCell> root;
        SourceCode source;
        unsigned builtinEmbedderStamp { 0 };
        bool isLate { false };
        GenericCacheEntry* entry { nullptr }; // in the encoder's pages, which stay where they are until release()
        uint32_t entryOffset { 0 };
    };
    bool isFinished { false };

    Impl(VM& vm, EncoderStringTable* strings)
        : vm(vm)
        , encoder(vm, fileHandle, Encoder::NumberStrings::Yes, strings, BytecodeCacheUpdatable::No)
    {
    }

    void writeHead(unsigned index)
    {
        Module& module = modules[index];
        encoder.enterLinkedModule(index, module.isLate);
        const ClassInfo* classInfo = module.root->classInfo();
        if (classInfo == UnlinkedProgramCodeBlock::info())
            module.entry = encodeCodeBlock<UnlinkedProgramCodeBlock>(encoder, module.key, uncheckedDowncast<UnlinkedCodeBlock>(module.root.get()));
        else if (classInfo == UnlinkedModuleProgramCodeBlock::info())
            module.entry = encodeCodeBlock<UnlinkedModuleProgramCodeBlock>(encoder, module.key, uncheckedDowncast<UnlinkedCodeBlock>(module.root.get()));
        else {
            RELEASE_ASSERT(classInfo == UnlinkedFunctionExecutable::info());
            auto* entry = encoder.template malloc<BuiltinFunctionCacheEntry>(encoder);
            entry->encode(encoder, *uncheckedDowncast<UnlinkedFunctionExecutable>(module.root.get()), module.source, module.builtinEmbedderStamp);
            module.entry = entry;
        }
        module.entryOffset = safeCast<uint32_t>(encoder.offsetOf(module.entry));
    }

    void add(Module&& module, const BytecodeOrderNames& names)
    {
        // finish() lets go of the modules' roots: what is known about their code is not good for a second link.
        RELEASE_ASSERT(!isFinished);
        module.isLate = isValidOrderHash(names.module) && notEvaluatedModules.contains(names.module);
        unsigned index = modules.size();
        {
            Encoder::NamesOfModuleBeingAdded namesOfModuleBeingAdded(encoder, names);
            // `root` does not keep its functions' code alive (LinkState::functionCodeBlocks).
            JSCell* root = module.root.get();
            auto head = module.isLate ? Encoder::LinkClass::LateHead : Encoder::LinkClass::EarlyHead;
            if (root->classInfo() == UnlinkedFunctionExecutable::info())
                placeCodeOf(*uncheckedDowncast<UnlinkedFunctionExecutable>(root), index, module.source, head);
            else
                placeCodeOfFunctionsIn(*uncheckedDowncast<UnlinkedCodeBlock>(root), index, module.source, head);
        }
        modules.append(WTF::move(module));
        if (!modules[index].isLate)
            writeHead(index);
    }

    // Every function of the module that has code: keeps the code, and says where it goes.
    void placeCodeOf(UnlinkedFunctionExecutable& executable, unsigned module, const SourceCode& around, Encoder::LinkClass aroundGoes)
    {
        auto [forCall, forConstruct] = executable.codeBlocksDecodingCached(vm);
        if (!forCall && !forConstruct)
            return;
        SourceCode source = executable.linkedSourceCode(around);
        auto goes = encoder.placeLinkedFunction(executable, source, module, aroundGoes, forCall, forConstruct);
        if (!goes)
            return;
        for (UnlinkedFunctionCodeBlock* codeBlock : { forCall, forConstruct }) {
            if (!codeBlock)
                continue;
            encoder.rootUntilLinkEnds(codeBlock);
            placeCodeOfFunctionsIn(*codeBlock, module, source, *goes);
        }
    }

    void placeCodeOfFunctionsIn(UnlinkedCodeBlock& codeBlock, unsigned module, const SourceCode& source, Encoder::LinkClass goes)
    {
        for (unsigned i = 0; i < codeBlock.numberOfFunctionDecls(); ++i)
            placeCodeOf(*codeBlock.functionDecl(i), module, source, goes);
        for (unsigned i = 0; i < codeBlock.numberOfFunctionExprs(); ++i)
            placeCodeOf(*codeBlock.functionExpr(i), module, source, goes);
    }

    VM& vm;
    FileSystem::FileHandle fileHandle; // invalid: the payload is built in memory
    Encoder encoder;
    Vector<Module> modules;
    OrderHashSet notEvaluatedModules;
};

BytecodeLinkEncoder::BytecodeLinkEncoder(VM& vm, EncoderStringTable* strings, Hints&& hints)
    : m_impl(makeUnique<Impl>(vm, strings))
{
    // Strings are numbered across the whole link, which only the shared table makes cheap for a module's Decoder.
    RELEASE_ASSERT(strings);
    // A function's record is written long after its module was added (with the body of the function around it, or when
    // the link is finished) from what its executable holds then.
    vm.keepUnlinkedCode();
    m_impl->encoder.beginLink(hints.hotFunctions.span(), hints.knownFunctions.span());
    for (uint64_t hash : hints.notEvaluatedModules) {
        if (isValidOrderHash(hash))
            m_impl->notEvaluatedModules.add(hash);
    }
    // A module the run both evaluated and (as a duplicate) did not counts as evaluated.
    for (uint64_t hash : hints.evaluatedModules) {
        if (isValidOrderHash(hash))
            m_impl->notEvaluatedModules.remove(hash);
    }
}

VM& BytecodeLinkEncoder::vm() const { return m_impl->vm; }

BytecodeLinkEncoder::~BytecodeLinkEncoder()
{
    m_impl->vm.stopKeepingUnlinkedCode();
}

void BytecodeLinkEncoder::addModule(const SourceCodeKey& key, UnlinkedCodeBlock* codeBlock, const SourceCode& source, const BytecodeOrderNames& names)
{
    m_impl->add(Impl::Module { key, Strong<JSCell>(m_impl->vm, codeBlock), source }, names);
}

void BytecodeLinkEncoder::addBuiltinFunction(UnlinkedFunctionExecutable* executable, const SourceCode& source, unsigned embedderStamp, const BytecodeOrderNames& names)
{
    m_impl->add(Impl::Module { SourceCodeKey(), Strong<JSCell>(m_impl->vm, executable), source, embedderStamp }, names);
}

auto BytecodeLinkEncoder::finish() -> Result
{
    static_assert(numberOfRegions == BytecodeLinkRegions::Count);
    Result result;
    Encoder& encoder = m_impl->encoder;
    auto closeRegion = [&](unsigned region) {
        result.regionEnds[region] = safeCast<uint32_t>(encoder.currentOffset());
    };
    auto writeBodies = [&](Encoder::LinkClass region) {
        encoder.encodeLinkedBodies(region);
        closeRegion(static_cast<unsigned>(region));
    };
    closeRegion(BytecodeLinkRegions::EarlyHeads);
    writeBodies(Encoder::LinkClass::Hot);
    writeBodies(Encoder::LinkClass::Unknown);
    for (unsigned index = 0; index < m_impl->modules.size(); ++index) {
        if (m_impl->modules[index].isLate)
            m_impl->writeHead(index);
    }
    closeRegion(BytecodeLinkRegions::LateHeads);
    writeBodies(Encoder::LinkClass::Cold);
    encoder.encodeLinkedCold();
    // Every module's entry records the size of the payload they share: a Decoder is made over all of it, so one whose
    // span is shorter than that is a miss for every module, as for a payload of one module (GenericCacheEntry::isUpToDate).
    encoder.alignCurrentPageEnd();
    uint32_t payloadSize = safeCast<uint32_t>(encoder.currentOffset());
    for (auto& module : m_impl->modules)
        *module.entry->payloadSizeSlot() = payloadSize;
    BytecodeCacheError error;
    result.payload = encoder.release(error);
    RELEASE_ASSERT(result.payload && result.payload->size() == payloadSize && payloadSize <= static_cast<uint32_t>(std::numeric_limits<int32_t>::max()));
    result.regionEnds[BytecodeLinkRegions::ExpressionInfo] = safeCast<uint32_t>(result.payload->size());
    result.namedHotFunctions = encoder.namedHotFunctions();
    result.placedHotFunctions = encoder.placedHotFunctions();
    result.functionsWithoutName = encoder.functionsWithoutName();
    for (auto& module : m_impl->modules)
        result.entryOffsets.append(module.entryOffset);
    m_impl->modules.clear();
    m_impl->isFinished = true;
    return result;
}
#endif

#if USE(BUN_JSC_ADDITIONS)
#endif

#if USE(BUN_JSC_ADDITIONS)
static void digestCodeOf(VM&, OrderHasher&, CachedCodeDigest&, UnlinkedFunctionExecutable&);

static void digestCodeBlock(VM& vm, OrderHasher& hasher, CachedCodeDigest& result, UnlinkedCodeBlock& codeBlock)
{
    auto addNumber = [&](uint64_t number) {
        hasher.addNumber(number);
    };
    result.codeBlocks++;
    const auto& instructions = codeBlock.instructions();
    addNumber(instructions.sizeInBytes());
    hasher.add(std::span { static_cast<const uint8_t*>(instructions.rawPointer()), instructions.sizeInBytes() });
    addNumber(codeBlock.constantRegisters().size());
    addNumber(codeBlock.numberOfIdentifiers());
    for (size_t i = 0; i < codeBlock.numberOfIdentifiers(); ++i) {
        const Identifier& identifier = codeBlock.identifier(i);
        addNumber(identifier.isNull() ? 0 : bytecodeOrderStringHash(*identifier.impl()));
    }
    addNumber(codeBlock.expressionInfo().byteSizeForGCPacing());
    unsigned declarations = codeBlock.numberOfFunctionDecls();
    unsigned expressions = codeBlock.numberOfFunctionExprs();
    addNumber(declarations);
    addNumber(expressions);
    for (unsigned i = 0; i < declarations + expressions; ++i) {
        UnlinkedFunctionExecutable* executable = i < declarations ? codeBlock.functionDecl(i) : codeBlock.functionExpr(i - declarations);
        digestCodeOf(vm, hasher, result, *executable);
    }
}

static void digestCodeOf(VM& vm, OrderHasher& hasher, CachedCodeDigest& result, UnlinkedFunctionExecutable& executable)
{
    auto [forCall, forConstruct] = executable.codeBlocksDecodingCached(vm);
    hasher.add(static_cast<uint8_t>(!!forCall | !!forConstruct << 1));
    if (forCall)
        digestCodeBlock(vm, hasher, result, *forCall);
    if (forConstruct)
        digestCodeBlock(vm, hasher, result, *forConstruct);
}

BytecodeOrderRecording bytecodeOrderRecording()
{
    BytecodeOrderRecording result;
    HashMap<std::pair<const uint8_t*, uint32_t>, unsigned> sources;
    // The first VM's first (a program's main thread), then each Worker's.
    for (auto& recorder : BytecodeOrderRecorder::endRecordingInProcess()) {
        auto recorded = recorder->take();
        Vector<unsigned> sourceOf(recorded.sources.size(), [&](size_t index) {
            auto& source = recorded.sources[index];
            return sources.ensure({ source.payload, source.entryOffset }, [&] {
                result.sources.append(source);
                return static_cast<unsigned>(result.sources.size() - 1);
            }).iterator->value;
        });
        for (auto& function : recorded.functions)
            result.functions.append({ sourceOf[function.source], function.key });
        for (unsigned module : recorded.modules)
            result.evaluatedSources.append(sourceOf[module]);
        for (unsigned module : recorded.rejectedModules)
            result.rejectedSources.append(sourceOf[module]);
        if (recorded.stringOrdinals.isEmpty())
            continue;
        DecoderStringTable table(recorded.stringTable); // a reader of the same bytes that records nothing
        for (uint32_t ordinal : recorded.stringOrdinals)
            result.strings.append(table.orderHashFor(ordinal));
    }
    return result;
}

std::optional<CachedCodeDigest> digestOfAllCachedBuiltinCode(VM& vm, const SourceCode& source, unsigned embedderStamp, Ref<CachedBytecode> cachedBytecode)
{
    UnlinkedFunctionExecutable* executable = decodeBuiltinFunction(vm, WTF::move(cachedBytecode), *source.provider(), embedderStamp, Decoder::RecoverableCode::No);
    if (!executable)
        return std::nullopt;
    OrderHasher hasher;
    CachedCodeDigest result;
    digestCodeOf(vm, hasher, result, *executable);
    result.digest = hasher.finish();
    return result;
}


std::optional<CachedCodeDigest> digestOfAllCachedCode(VM& vm, const SourceCode& source, bool isModule, Ref<CachedBytecode> cachedBytecode)
{
    SourceCodeKey key = isModule ? sourceCodeKeyForSerializedModule(vm, source) : sourceCodeKeyForSerializedProgram(vm, source);
    UnlinkedCodeBlock* codeBlock = decodeCodeBlockImpl(vm, key, WTF::move(cachedBytecode), Decoder::RecoverableCode::No);
    if (!codeBlock)
        return std::nullopt;
    OrderHasher hasher;
    CachedCodeDigest result;
    digestCodeBlock(vm, hasher, result, *codeBlock);
    result.digest = hasher.finish();
    return result;
}
#endif

NEVER_INLINE RefPtr<CachedBytecode> encodeFunctionCodeBlock(VM& vm, const UnlinkedFunctionCodeBlock* codeBlock, BytecodeCacheError& error)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, encodeFunctionCodeBlock);
    FileSystem::FileHandle invalidFileHandle;
    Encoder encoder(vm, invalidFileHandle, Encoder::NumberStrings::No);
    ptrdiff_t rootOffset = encoder.offsetOf(CachedFunctionCodeBlock::create(encoder, *codeBlock));
    encoder.encodeDeferred();
    RefPtr<CachedBytecode> result = encoder.release(error);
    if (result)
        result->setRootOffset(rootOffset);
    return result;
}

std::optional<SourceCodeKey> decodeSourceCodeKey(VM& vm, Ref<CachedBytecode> cachedBytecode)
{
    const auto* cachedEntry = cacheEntryOf(cachedBytecode.get());
    Ref<Decoder> decoder = Decoder::create(vm, WTF::move(cachedBytecode));

    SourceCodeKey key;
    if (!cachedEntry || !cachedEntry->decode(decoder.get(), key))
        return std::nullopt;
    return key;
}
UnlinkedCodeBlock* decodeCodeBlockImpl(VM& vm, const SourceCodeKey& key, Ref<CachedBytecode> cachedBytecode, Decoder::RecoverableCode recoverableCode)
{
    MonotonicTime before;
    size_t cachedBytecodeSize = cachedBytecode->size();
    bool payloadIsShared = false;
#if USE(BUN_JSC_ADDITIONS)
    payloadIsShared = cachedBytecode->entryOffset();
#endif
    if (Options::reportBytecodeCacheDecodeTimes()) [[unlikely]]
        before = MonotonicTime::now();

#if USE(BUN_JSC_ADDITIONS)
    // A recording says which modules ran from their source although there was bytecode for them.
    auto* recorder = cachedBytecode->payloadIsPersistent() ? BytecodeOrderRecorder::ofVM(vm) : nullptr;
    RecordedOrderSource orderSource { cachedBytecode->span().data(), static_cast<uint32_t>(cachedBytecode->entryOffset()) };
    auto rejected = [&]() -> UnlinkedCodeBlock* {
        if (recorder) [[unlikely]]
            recorder->didRejectModule(orderSource);
        return nullptr;
    };
#else
    auto rejected = []() -> UnlinkedCodeBlock* { return nullptr; };
#endif
    auto* cachedEntry = cacheEntryOf(cachedBytecode.get());
    if (!cachedEntry || !cachedEntry->headerMatches(cachedBytecodeSize, key) || !cachedBytecode->tryCopyPayloadIfBorrowed())
        return rejected();
    cachedEntry = cacheEntryOf(cachedBytecode.get());
    // (A payload that turns out not to be for this key leaves nothing behind: its slot in VM::persistentBytecodePayloads()
    // goes with this Decoder.)
    Ref decoder = Decoder::create(vm, WTF::move(cachedBytecode), &key.source().provider(), recoverableCode);
    UnlinkedCodeBlock* codeBlock;
    {
        DeferGC deferGC(vm);
        codeBlock = cachedEntry->decodeCodeBlock(decoder.get(), key);
    }
    if (!codeBlock)
        return rejected();

#if USE(BUN_JSC_ADDITIONS)
    if (recorder) [[unlikely]]
        recorder->didDecodeModule(orderSource);
#endif

    if (Options::reportBytecodeCacheDecodeTimes()) [[unlikely]] {
        MonotonicTime after = MonotonicTime::now();
        dataLogLn("BytecodeCache: decoded ", key.source().provider().sourceURL(), " (", cachedBytecodeSize, payloadIsShared ? " bytes, shared with the other code of its link) in " : " bytes) in ", (after - before).milliseconds(), " ms.");
    }

    return codeBlock;
}

#if USE(BUN_JSC_ADDITIONS)
bool cachedBytecodeHeaderMatches(std::span<const uint8_t> payload, const SourceCodeKey& key, size_t entryOffset)
{
    using Entry = CacheEntry<UnlinkedProgramCodeBlock>;
    static_assert(sizeof(Entry) == sizeof(CacheEntry<UnlinkedModuleProgramCodeBlock>));
    alignas(Entry) std::array<uint8_t, sizeof(Entry)> header;
    if (payload.size() < entryOffset || payload.size() - entryOffset < header.size() || entryOffset % alignof(Entry))
        return false;
    memcpySpan(std::span { header }, payload.subspan(entryOffset, header.size()));
    return std::bit_cast<const GenericCacheEntry*>(header.data())->headerMatches(payload.size(), key);
}
#endif

bool isCachedBytecodeStillValid(VM& vm, Ref<CachedBytecode> cachedBytecode, const SourceCodeKey& key, SourceCodeType type)
{
    auto* cachedEntry = cacheEntryOf(cachedBytecode.get());
    if (!cachedEntry)
        return false;
    Ref decoder = Decoder::create(vm, WTF::move(cachedBytecode));
    return cachedEntry->isStillValid(decoder.get(), key, tagFromSourceCodeType(type));
}


// The size of every record under every ABI we build (see PayloadType). Changing a record means changing its number here,
// and with it the serialized form.
static_assert(sizeof(GenericCacheEntry) == 16);
static_assert(sizeof(CacheEntry<UnlinkedProgramCodeBlock>) == 48);
static_assert(sizeof(CacheEntry<UnlinkedModuleProgramCodeBlock>) == 48);
static_assert(sizeof(BuiltinFunctionCacheEntry) == 36);
static_assert(sizeof(VariableLengthObjectBase) == 4);
static_assert(sizeof(CachedPtr<CachedString>) == 4);
static_assert(sizeof(CachedRefPtr<CachedUniquedStringImpl>) == 4);
static_assert(sizeof(CachedWriteBarrier<CachedFunctionExecutable>) == 4);
static_assert(sizeof(CachedVector<uint32_t>) == 8);
static_assert(sizeof(CachedArray<double>) == 4);
static_assert(sizeof(CachedOptional<CachedJSTextPosition>) == 4);
static_assert(sizeof(CachedPair<CachedRefPtr<CachedUniquedStringImpl>, CachedEntryBits<VariableEnvironmentEntry>>) == 8);
static_assert(sizeof(CachedHashSet<CachedRefPtr<CachedUniquedStringImpl>, IdentifierRepHash>) == 8);
static_assert(sizeof(CachedPrivateNameEnvironment) == 8);
static_assert(sizeof(CachedBigInt) == 12);
static_assert(sizeof(CachedBitVector) == 8);
static_assert(sizeof(CachedClassElementDefinition) == 16);
static_assert(sizeof(CachedCodeBlockExtras) == 4);
static_assert(sizeof(CachedCodeBlockRareData) == 68);
static_assert(sizeof(CachedCompactTDZEnvironment) == 12);
static_assert(sizeof(CachedCompactTDZEnvironmentMapHandle) == 4);
static_assert(sizeof(CachedEvalCodeBlock) == 40);
static_assert(sizeof(CachedExpressionInfo) == 4);
static_assert(sizeof(CachedFunctionCodeBlock) == 4);
static_assert(sizeof(CachedFunctionExecutable) == 4);
static_assert(sizeof(CachedFunctionExecutableRareData) == 4);
static_assert(sizeof(CachedHandlerInfo) == 16);
static_assert(sizeof(CachedIdentifier) == 4);
static_assert(sizeof(CachedImmutableButterfly) == 12);
static_assert(sizeof(CachedJSTextPosition) == 4);
static_assert(sizeof(CachedLineStarts) == 8);
static_assert(sizeof(CachedJSValue) == 4);
static_assert(sizeof(CachedJSValuePoolRef) == 4);
static_assert(sizeof(CachedModuleCodeBlock) == 56);
static_assert(sizeof(CachedProgramCodeBlock) == 56);
static_assert(sizeof(CachedRegExp) == 16);
static_assert(sizeof(CachedScopedArgumentsTable) == 8);
static_assert(sizeof(CachedSimpleJumpTable) == 20);
static_assert(sizeof(CachedSourceCodeKey) == 28);
static_assert(sizeof(CachedSourceOrigin) == 4);
static_assert(sizeof(CachedSourceProvider) == 8);
static_assert(sizeof(CachedString) == 4);
static_assert(sizeof(CachedStringImpl) == 12);
static_assert(sizeof(CachedStringJumpTable) == 20);
static_assert(sizeof(CachedStringSourceProvider) == 36);
static_assert(sizeof(CachedSymbolTable) == 24);
static_assert(sizeof(CachedSymbolTableEntry) == 4);
static_assert(sizeof(CachedSymbolTableRareData) == 8);
static_assert(sizeof(CachedTDZEnvironmentLink) == 8);
static_assert(sizeof(CachedTemplateObjectDescriptor) == 20);
static_assert(sizeof(CachedTextPosition) == 8);
static_assert(sizeof(CachedUniquedStringImpl) == 12);
static_assert(sizeof(CachedUnlinkedSourceCode) == 12);
static_assert(sizeof(CachedVariableEnvironment) == 16);
static_assert(sizeof(CachedVariableEnvironmentRareData) == 8);
#if ENABLE(WEBASSEMBLY)
static_assert(sizeof(CachedWebAssemblySourceProvider) == 40);
#endif
void decodeFunctionCodeBlock(Decoder& decoder, int32_t cachedFunctionCodeBlockOffset, WriteBarrier<UnlinkedFunctionCodeBlock>& codeBlock, const JSCell* owner)
{
    ASSERT(decoder.vm().heap.isDeferred());
    auto* cachedCodeBlock = static_cast<const CachedWriteBarrier<CachedFunctionCodeBlock, UnlinkedFunctionCodeBlock>*>(decoder.ptrForOffsetFromBase(cachedFunctionCodeBlockOffset));
    cachedCodeBlock->decode(decoder, codeBlock, owner);
}

void decodeFunctionCodeBlockFromRecord(Decoder& decoder, uint32_t recordOffset, WriteBarrier<UnlinkedFunctionCodeBlock>& codeBlock, const JSCell* owner)
{
    ASSERT(decoder.vm().heap.isDeferred());
    auto* record = static_cast<const CachedFunctionCodeBlock*>(decoder.ptrForOffsetFromBase(recordOffset));
    codeBlock.set(decoder.vm(), owner, record->decode(decoder));
}

void decodeSymbolTableEntries(Decoder& decoder, const CachedSymbolTable& cachedSymbolTable, SymbolTable& symbolTable, bool scopePartOnly)
{
    ASSERT(!isCompilationThread());
    cachedSymbolTable.decodeEntries(decoder, symbolTable, scopePartOnly);
}

std::unique_ptr<ExpressionInfo> decodeBorrowedExpressionInfo(const void* cachedExpressionInfo)
{
    return static_cast<const CachedExpressionInfo*>(cachedExpressionInfo)->decode(true);
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
