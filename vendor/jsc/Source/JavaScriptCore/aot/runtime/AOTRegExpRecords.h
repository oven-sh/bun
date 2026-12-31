/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTRecordTypes.h"
#include "AOTRegExpRecord.h"
#include "AOTVector.h"
#include <array>
#include <span>
#include <wtf/FixedVector.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/Noncopyable.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/text/AtomString.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/WTFString.h>

namespace JSC {

class RegExp;
class VM;

namespace AOT {

class CacheRegistry;
class Image;

struct RegExpEntrypoints {
    const void* for8Bit;
    const void* for16Bit;
};

struct RegExpNamedGroups {
    unsigned numDuplicateNamedCaptureGroups { 0 };
    FixedVector<AtomString> captureGroupNames;
    HashMap<String, WTF::Vector<unsigned>> namedGroupToParenIndices;
};

class RegExpRecords {
public:
    JS_EXPORT_PRIVATE explicit RegExpRecords(const Image&);

    uint32_t size() const { return static_cast<uint32_t>(m_records.size()); }
    const ImageRegExp& at(RegExpRecordID record) const { return m_records[record.index()]; }
    RegExpRecordID idOf(const ImageRegExp& record) const { return RegExpRecordID(static_cast<uint32_t>(&record - m_records.data())); }

private:
    std::span<const ImageRegExp> m_records;
};

JS_EXPORT_PRIVATE const ImageRegExp* findRegExpRecord(VM&, const String& pattern, OptionSet<Yarr::Flags>);
JS_EXPORT_PRIVATE RegExpEntrypoints regExpEntrypointsOf(VM&, const ImageRegExp&);
JS_EXPORT_PRIVATE Yarr::CharacterSetView regExpCharacterSetOf(VM&, const ImageRegExp&);
JS_EXPORT_PRIVATE String regExpPatternOf(VM&, const ImageRegExp&);
JS_EXPORT_PRIVATE String regExpAtomOf(VM&, const ImageRegExp&);
JS_EXPORT_PRIVATE RegExpNamedGroups decodeRegExpNamedGroups(VM&, const ImageRegExp&);

class RegExpLiterals {
    WTF_MAKE_TZONE_ALLOCATED(RegExpLiterals);
    WTF_MAKE_NONCOPYABLE(RegExpLiterals);
public:
    explicit RegExpLiterals(CacheRegistry&);

    RegExp* regExpIfCreated(RegExpRecordID, OptionSet<Yarr::Flags>) const;
    JS_EXPORT_PRIVATE RegExp* regExpFor(VM&, RegExpRecordID, OptionSet<Yarr::Flags>);

    using RopeWords = std::array<uint64_t, 3>;
    struct RopePattern {
        RopeWords words;
        uint32_t flags;
        uint32_t recordNumber;
    };
    RopePattern& ropePattern(const RopeWords&);

    struct SubstringCount {
        JSString* base;
        RegExp* regExp;
        uint32_t offset;
        uint32_t length;
        uint32_t count;
        uint32_t startOfLast;
    };
    SubstringCount& lastSubstringCount() { return m_lastSubstringCounts[0]; }

    template<typename Visitor> void visitRoots(Visitor&);

private:
    static uint64_t keyOf(RegExpRecordID, OptionSet<Yarr::Flags>);

    const ImageRegExp* m_records { nullptr };
    Vector<uint32_t, 0, CrashOnOverflow, 16, StorageMalloc> m_firstCellOfRecord;
    HashMap<uint64_t, RegExp*, IntHash<uint64_t>, WTF::UnsignedWithZeroKeyHashTraits<uint64_t>> m_cellsWithOtherFlags;
    Vector<RegExp*> m_cellsInOrderOfCreation;
    size_t m_numberOfCellsVisited { 0 };
    uint32_t m_lastFullVisitVersion { 0 };
    static constexpr unsigned ropePatternsShift = 6;
    std::array<RopePattern, 1 << ropePatternsShift> m_ropePatterns { };
    std::array<SubstringCount, 1> m_lastSubstringCounts { };
};

} // namespace AOT

} // namespace JSC

#endif // ENABLE(AOT)
