// The kernels of the lexer in src/cc.

#undef HWY_DISABLED_TARGETS
#define HWY_DISABLED_TARGETS (HWY_ALL_SVE | (HWY_AVX2 - 1))

#undef HWY_TARGET_INCLUDE
#define HWY_TARGET_INCLUDE "highway_c.cpp"
#include <hwy/foreach_target.h>
#include <hwy/highway.h>
#include "highway_dispatch.h"

#include <stddef.h>
#include <stdint.h>
#if HWY_ARCH_X86_64
#include <cpuid.h>
#endif

HWY_BEFORE_NAMESPACE();
namespace bun {
namespace HWY_NAMESPACE {

namespace hn = hwy::HWY_NAMESPACE;

size_t LengthAheadOfTripleImpl(const uint8_t* text, size_t len, const uint8_t* tables)
{
    const hn::CappedTag<uint8_t, 32> d;
    const size_t N = hn::Lanes(d);
    const auto table = [&](size_t i) { return hn::LoadDup128(d, tables + i * 16); };
    const auto rows0 = table(0), columns0 = table(1), rows1 = table(2), columns1 = table(3), rows2 = table(4), columns2 = table(5);
    const auto bits = [&](const uint8_t* at, auto rows, auto columns) {
        const auto bytes = hn::LoadU(d, at);
        return hn::And(hn::TableLookupBytes(rows, hn::ShiftRight<4>(bytes)), hn::TableLookupBytes(columns, hn::And(bytes, hn::Set(d, uint8_t { 15 }))));
    };
    size_t at = 0;
    for (; at + N + 2 <= len; at += N) {
        const auto all = hn::And(hn::And(bits(text + at, rows0, columns0), bits(text + at + 1, rows1, columns1)), bits(text + at + 2, rows2, columns2));
        const auto none = hn::Eq(all, hn::Zero(d));
        if (!hn::AllTrue(d, none)) return at + hn::FindKnownFirstTrue(d, hn::Not(none));
    }
    return at;
}

#if HWY_ARCH_X86_64 || HWY_TARGET == HWY_STATIC_TARGET
static HWY_INLINE void ClassifyCImpl(const uint8_t* text, uint64_t* solid, uint64_t* goesOn)
{
    const hn::CappedTag<uint8_t, 32> d;
    const hn::RebindToSigned<decltype(d)> di;
    // 1: digits, 2 and 4: letters, the underscore and DEL, 8, 32 and 128: operators that may be doubled, 16 and 64: other operators.
    const auto columns = hn::Dup128VecFromValues(d, 5, 23, 7, 7, 7, 23, 15, 7, 7, 7, 22, 10, 2 + 32 + 128, 42, 2 + 8 + 32 + 64, 14);
    const auto rows = hn::Dup128VecFromValues(d, 0, 0, 24, 33, 2, 68, 2, 4 + 128, 0, 0, 0, 0, 0, 0, 0, 0);
    const auto is = [&](auto bytes, uint8_t byte) { return hn::Eq(bytes, hn::Set(d, byte)); };
    const auto lacks = [&](auto classes, uint8_t bits) { return is(hn::And(classes, hn::Set(d, bits)), 0); };

    uint64_t other = 0, space = 0, second = 0, noOperatorAhead = 0;
    auto before = hn::Zero(d);
    for (size_t at = 0; at < 64; at += hn::MaxLanes(d)) {
        const auto ahead = hn::LoadU(d, text + at);
        const auto bytes = hn::LoadU(d, text + at + 1);
        const auto classes = hn::And(hn::TableLookupBytes(columns, hn::And(bytes, hn::Set(d, 15))), hn::TableLookupBytes(rows, hn::ShiftRight<4>(bytes)));
        const auto isAscii = hn::RebindMask(d, hn::Not(hn::IsNegative(hn::BitCast(di, bytes))));
        other |= hn::BitsFromMask(d, hn::AndNot(is(bytes, '$'), hn::And(isAscii, lacks(classes, 7)))) << at;
        space |= hn::BitsFromMask(d, hn::Le(hn::Sub(bytes, hn::Set(d, 1)), hn::Set(d, 31))) << at;
        const auto doubles = hn::AndNot(lacks(classes, 8 + 32 + 128), hn::Eq(bytes, ahead));
        const auto pairs = hn::Or(hn::And(is(bytes, '>'), hn::Or(is(ahead, '-'), is(ahead, ':'))), hn::Or(hn::And(is(bytes, '*'), is(ahead, '/')), hn::And(is(bytes, ':'), is(ahead, '<'))));
        const auto noOperator = lacks(classes, 0xf8);
        if constexpr (hn::MaxLanes(d) == 16) {
            const auto assigns = hn::AndNot(hn::MaskFromVec(hn::CombineShiftRightBytes<15>(d, hn::VecFromMask(d, noOperator), before)), is(bytes, '='));
            before = hn::VecFromMask(d, noOperator);
            second |= hn::BitsFromMask(d, hn::Or(hn::Or(assigns, doubles), pairs)) << at;
        } else {
            // Bytes do not move from one half to the other.
            noOperatorAhead |= hn::BitsFromMask(d, noOperator) << at << 1;
            second |= hn::BitsFromMask(d, hn::Or(doubles, pairs)) << at | (hn::BitsFromMask(d, is(bytes, '=')) << at & ~noOperatorAhead);
        }
    }
    *solid = ~space;
    *goesOn = ~(other | other << 1) | second;
}
#endif

} // namespace HWY_NAMESPACE
} // namespace bun
HWY_AFTER_NAMESPACE();

#if HWY_ONCE
namespace bun {

HWY_EXPORT(LengthAheadOfTripleImpl);
#if HWY_ARCH_X86_64
HWY_EXPORT(ClassifyCImpl);
#define DISPATCH_CLASSIFY BUN_HWY_DISPATCH
#else
#define DISPATCH_CLASSIFY HWY_STATIC_DISPATCH
#endif

// `tables` has 96 bytes. It leaves the end of the text to the caller.
extern "C" size_t highway_length_ahead_of_triple(const uint8_t* text, size_t len, const uint8_t* tables)
{
    return BUN_HWY_DISPATCH(LengthAheadOfTripleImpl)(text, len, tables);
}

// `text` has 65 bytes, the first of which lies ahead of those that are classified.
extern "C" __attribute__((always_inline)) void highway_classify_c(const uint8_t* text, uint64_t* solid, uint64_t* goesOn)
{
    DISPATCH_CLASSIFY(ClassifyCImpl)(text, solid, goesOn);
}

#if HWY_ARCH_X86_64
extern "C" void highway_cpuid(uint32_t leaf, uint32_t* registers)
{
    __get_cpuid_count(leaf, 0, registers, registers + 1, registers + 2, registers + 3);
}
#endif

} // namespace bun
#endif
