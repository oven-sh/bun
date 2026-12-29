// The scanline filters of PNG for src/png, runtime-dispatched via Google Highway.
//
// `x` is a byte of the row, `a` the byte one pixel to its left, `b` the byte above it and `c` the byte above `a`.
// Left of the row `a` and `c` are zero. A pixel has `bpp` bytes.
//
// No load or store leaves the `len` bytes of a row.
//
// Undoing a filter takes `x` from `filtered`. That is `row` itself, or further on in the same memory and may overlap it:
// what a loop has stored must not reach the `x` that it has yet to load.

// Undoing Average and Paeth is one long chain, each pixel waiting for the one before it, and a comparison that goes
// through a mask register makes the chain half as long again. Nothing here gains much from more than 256 bits.
// So this is the list in scripts/build/deps/highway.ts and more: the rest of SVE, and whatever is newer than AVX2.
#undef HWY_DISABLED_TARGETS
#define HWY_DISABLED_TARGETS (HWY_ALL_SVE | (HWY_AVX2 - 1))
#ifndef __OPTIMIZE__
#error "Unless hwy::ChosenTarget::GetIndex() is inlined, the linker may keep that of a file with other targets."
#endif

#undef HWY_TARGET_INCLUDE
#define HWY_TARGET_INCLUDE "highway_png.cpp"
#include <hwy/foreach_target.h>
#include <hwy/highway.h>
#include "highway_dispatch.h"

#include <stddef.h>
#include <stdint.h>
#include <string.h>

HWY_BEFORE_NAMESPACE();
namespace bun {
namespace HWY_NAMESPACE {

namespace hn = hwy::HWY_NAMESPACE;

// The first `count` bytes of `v`, which has more. No other byte is touched.
template<class D>
static HWY_INLINE void StoreFirst(hn::Vec<D> v, D d, uint8_t* HWY_RESTRICT to, size_t count)
{
    HWY_DASSERT(count < hn::MaxLanes(d));
#if HWY_TARGET <= HWY_AVX2 && HWY_MEM_OPS_MIGHT_FAULT
    // Here StoreN() is a masked store all the same (x86_128-inl.h), 20 times slower where the next page is not there.
    HWY_ALIGN uint8_t bytes[hn::MaxLanes(d)];
    hn::Store(v, d, bytes);
    size_t at = 0;
    // Not one copy of `count` bytes: that is a call, and the encoder's eight take longer than a short row does.
    HWY_DEFAULT_UNROLL
    for (size_t size = hn::MaxLanes(d) / 2; size != 0; size /= 2) {
        if (count & size) {
            hwy::CopyBytes(bytes + at, to + at, size);
            at += size;
        }
    }
#else
    hn::StoreN(v, d, to, count);
#endif
}

// What Sub is undone for at once. ShiftLeftBytes() does not cross 16 bytes, so a wider vector would not help.
using Block = hn::FixedTag<uint8_t, 16>;
static constexpr size_t kBlock = 16;

template<size_t BPP>
struct Pixel {
    // There is no vector of 6 lanes.
    static constexpr size_t kLanes = BPP == 6 ? 8 : BPP;
    using Bytes = hn::FixedTag<uint8_t, kLanes>;
    // For sums and differences of bytes.
    using Wide = hn::FixedTag<int16_t, kLanes>;

    static HWY_INLINE hn::Vec<Bytes> Load(const uint8_t* HWY_RESTRICT from)
    {
        if constexpr (BPP == kLanes) {
            return hn::LoadU(Bytes(), from);
        } else {
            alignas(kLanes) uint8_t bytes[kLanes] = {};
            hwy::CopyBytes<BPP>(from, bytes);
            return hn::Load(Bytes(), bytes);
        }
    }

    static HWY_INLINE void Store(hn::Vec<Bytes> pixel, uint8_t* HWY_RESTRICT to)
    {
        if constexpr (BPP == kLanes) {
            hn::StoreU(pixel, Bytes(), to);
        } else {
            alignas(kLanes) uint8_t bytes[kLanes];
            hn::Store(pixel, Bytes(), bytes);
            hwy::CopyBytes<BPP>(bytes, to);
        }
    }

    static HWY_INLINE hn::Vec<Wide> LoadWide(const uint8_t* HWY_RESTRICT from)
    {
        return hn::PromoteTo(Wide(), Load(from));
    }

    // The lanes are 0 to 255.
    static HWY_INLINE void StoreWide(hn::Vec<Wide> pixel, uint8_t* HWY_RESTRICT to)
    {
        Store(hn::DemoteTo(Bytes(), pixel), to);
    }

    // The pixel in front of `row + at`.
    static HWY_INLINE hn::Vec<Bytes> LoadBefore(const uint8_t* HWY_RESTRICT row, size_t at)
    {
        return at >= BPP ? Load(row + at - BPP) : hn::Zero(Bytes());
    }
};

// row[from..to), which holds whole pixels.
template<size_t BPP>
static HWY_INLINE void SubPixels(const uint8_t* filtered, uint8_t* row, size_t from, size_t to)
{
    auto a = Pixel<BPP>::LoadBefore(row, from);
    for (size_t i = from; i + BPP <= to; i += BPP) {
        a = hn::Add(a, Pixel<BPP>::Load(filtered + i));
        Pixel<BPP>::Store(a, row + i);
    }
}

// The pixel in front of `row + at`, as often as a block has room for it. A block holds whole pixels.
template<size_t BPP>
static HWY_INLINE hn::Vec<Block> RepeatBefore(const uint8_t* HWY_RESTRICT row, size_t at)
{
    static_assert(kBlock % BPP == 0);
    const hn::Repartition<hwy::UnsignedFromSize<BPP>, Block> pixels;
    return hn::BitCast(Block(), hn::Broadcast<0>(hn::ResizeBitCast(pixels, Pixel<BPP>::LoadBefore(row, at))));
}

// `a` is the pixel in front of `block`, repeated. Returns the last pixel of `block`, repeated.
template<size_t BPP>
static HWY_INLINE hn::Vec<Block> SubBlock(hn::Vec<Block> a, const uint8_t* filtered, uint8_t* block)
{
    const Block d;
    const hn::Repartition<hwy::UnsignedFromSize<BPP>, Block> pixels;
    auto x = hn::LoadU(d, filtered);
    x = hn::Add(x, hn::ShiftLeftBytes<BPP>(d, x));
    if constexpr (2 * BPP < kBlock) x = hn::Add(x, hn::ShiftLeftBytes<2 * BPP>(d, x));
    if constexpr (4 * BPP < kBlock) x = hn::Add(x, hn::ShiftLeftBytes<4 * BPP>(d, x));
    if constexpr (8 * BPP < kBlock) x = hn::Add(x, hn::ShiftLeftBytes<8 * BPP>(d, x));
    x = hn::Add(x, a);
    hn::StoreU(x, d, block);
    return hn::BitCast(d, hn::Broadcast<kBlock / BPP - 1>(hn::BitCast(pixels, x)));
}

// Adds to each pixel of `x` those in front of it, until it is the sum of as many as a block holds. Each lane is already
// the sum of `BYTES` bytes, one from each pixel. `before` is what the block in front had at each step.
template<size_t BYTES>
static HWY_INLINE hn::Vec<Block> SumOfBlock(hn::Vec<Block> x, hn::Vec<Block>* HWY_RESTRICT before)
{
    if constexpr (BYTES == kBlock) {
        return x;
    } else {
        const auto sum = hn::Add(x, hn::CombineShiftRightBytes<kBlock - BYTES>(Block(), x, *before));
        *before = x;
        return SumOfBlock<2 * BYTES>(sum, before + 1);
    }
}

template<size_t BPP>
static HWY_INLINE void UnfilterSub(const uint8_t* filtered, uint8_t* row, size_t len)
{
    size_t i = 0;
    if constexpr (kBlock % BPP == 0) {
        // A block is the one two before it and the filtered pixels since. Those are added up beside the chain from block
        // to block, which is left with one addition for two blocks.
        const Block d;
        hn::Vec<Block> before[4] = { hn::Zero(d), hn::Zero(d), hn::Zero(d), hn::Zero(d) };
        auto sum_before = hn::Zero(d), even = hn::Zero(d), odd = hn::Zero(d);
        for (; i + 2 * kBlock <= len; i += 2 * kBlock) {
            const auto sum_even = SumOfBlock<BPP>(hn::LoadU(d, filtered + i), before);
            const auto sum_odd = SumOfBlock<BPP>(hn::LoadU(d, filtered + i + kBlock), before);
            even = hn::Add(even, hn::Add(sum_even, sum_before));
            odd = hn::Add(odd, hn::Add(sum_odd, sum_even));
            hn::StoreU(even, d, row + i);
            hn::StoreU(odd, d, row + i + kBlock);
            sum_before = sum_odd;
        }
    }
    SubPixels<BPP>(filtered, row, i, len);
}

// Shared by all sizes of pixel. What is not inlined has to be in scripts/verify-baseline-static/allowlist-x64*.txt.
static HWY_NOINLINE void UnfilterUp(const uint8_t* filtered, uint8_t* row, const uint8_t* HWY_RESTRICT above, size_t len)
{
    const hn::ScalableTag<uint8_t> d;
    const size_t lanes = hn::Lanes(d);
    if (len < lanes) return StoreFirst(hn::Add(hn::LoadN(d, filtered, len), hn::LoadN(d, above, len)), d, row, len);
    // The last vector may overlap the one before it, so it is added up before that one is stored.
    const auto last = hn::Add(hn::LoadU(d, filtered + len - lanes), hn::LoadU(d, above + len - lanes));
    for (size_t i = 0; i + lanes < len; i += lanes) {
        hn::StoreU(hn::Add(hn::LoadU(d, filtered + i), hn::LoadU(d, above + i)), d, row + i);
    }
    hn::StoreU(last, d, row + len - lanes);
}

template<size_t BPP>
static HWY_INLINE void UnfilterAverage(const uint8_t* filtered, uint8_t* row, const uint8_t* HWY_RESTRICT above, size_t len)
{
    // AverageRound() rounds up. The average of a and b rounded down is 255 less that of 255 - a and 255 - b rounded up, so
    // with 255 - a going from pixel to pixel there are two steps between them.
    auto not_a = hn::Set(typename Pixel<BPP>::Bytes(), 255);
    for (size_t i = 0; i + BPP <= len; i += BPP) {
        const auto not_b = hn::Not(Pixel<BPP>::Load(above + i));
        not_a = hn::Sub(hn::AverageRound(not_a, not_b), Pixel<BPP>::Load(filtered + i));
        Pixel<BPP>::Store(hn::Not(not_a), row + i);
    }
}

// What PaethPixel() needs of `b` and `c`, worked out ahead so that it is not on the way from one `a` to the next.
template<class V>
struct PaethAhead {
    V b, c, three_c_minus_b;
#if HWY_ARCH_ARM
    // `a` is the nearest unless it is between these two, neither included.
    V low, high;
    // Then it is the greater of `b` and `c` if `a` is greater than this, else the lesser. (To swap the two by a mask
    // would say the same, but clang moves that to where it holds up the next `a`.)
    V middle;
#endif
};

template<class V>
static HWY_INLINE PaethAhead<V> LookAhead(V b, V c)
{
    const V three_c_minus_b = hn::Sub(hn::Add(c, hn::Add(c, c)), b);
#if HWY_ARCH_ARM
    const hn::DFromV<V> d;
    // a + b - c is as far from `a` as from `c` where a = 3c - 2b, and from `b` as from `c` where 2a = 3c - b.
    const V other = hn::Sub(three_c_minus_b, b);
    // In the middle it is `b`: less by one where `b` is the greater. If b = c it does not matter.
    const V b_is_less = hn::VecFromMask(d, hn::Gt(c, b));
    const V middle = hn::ShiftRight<1>(hn::Add(three_c_minus_b, hn::Not(b_is_less)));
    return { b, c, three_c_minus_b, hn::Min(other, b), hn::Max(other, b), middle };
#else
    return { b, c, three_c_minus_b };
#endif
}

// Turns the `x` at `filtered` into the next `a`.
template<size_t BPP, class V>
static HWY_INLINE V PaethPixel(V a, PaethAhead<V> ahead, const uint8_t* filtered, uint8_t* pixel)
{
    const typename Pixel<BPP>::Wide d;
    const hn::Repartition<uint8_t, decltype(d)> bytes;
    // The sum of two bytes without its carry.
    const auto add = [&](V x, V y) HWY_ATTR { return hn::BitCast(d, hn::Add(hn::BitCast(bytes, x), hn::BitCast(bytes, y))); };
    const V x = Pixel<BPP>::LoadWide(filtered);
#if HWY_ARCH_ARM
    // Each step takes two cycles and there is room for others beside it: more of them, but three from `a` to `a`, not four.
    const V b_or_c = hn::IfThenElse(hn::Gt(a, ahead.middle), add(x, hn::Max(ahead.b, ahead.c)), add(x, hn::Min(ahead.b, ahead.c)));
    a = hn::IfThenElse(hn::And(hn::Gt(a, ahead.low), hn::Gt(ahead.high, a)), b_or_c, add(x, a));
#else
    // The one of a, b and c nearest to a + b - c, in fewer steps from `a` than by the three distances.
    // https://github.com/nothings/stb/blob/013ac3beddff3dbffafd5177e7972067cd2b5083/stb_image.h#L4657
    const V threshold = hn::Sub(ahead.three_c_minus_b, a);
    const V low = hn::Min(a, ahead.b);
    const V high = hn::Max(a, ahead.b);
    const V low_or_c = hn::IfThenElse(hn::Gt(high, threshold), add(x, ahead.c), add(x, low));
    a = hn::IfThenElse(hn::Gt(threshold, low), low_or_c, add(x, high));
#endif
    Pixel<BPP>::StoreWide(a, pixel);
    return a;
}

// row[from..to), which holds whole pixels, and at least one.
template<size_t BPP>
static HWY_INLINE void PaethPixels(const uint8_t* filtered, uint8_t* row, const uint8_t* HWY_RESTRICT above, size_t from, size_t to)
{
    if constexpr (BPP == 1) {
        // As in PaethPixel(). With one byte at a time a vector has nothing to gain, and its steps take longer.
        int a = from ? row[from - 1] : 0;
        int c = from ? above[from - 1] : 0;
        for (size_t i = from; i < to; i++) {
            const int b = above[i];
            const int threshold = 3 * c - b - a;
            const int low = HWY_MIN(a, b);
            const int high = HWY_MAX(a, b);
            const int low_or_c = high > threshold ? c : low;
            row[i] = static_cast<uint8_t>(filtered[i] + (threshold > low ? low_or_c : high));
            a = row[i];
            c = b;
        }
    } else {
        const typename Pixel<BPP>::Wide d;
        auto a = hn::PromoteTo(d, Pixel<BPP>::LoadBefore(row, from));
        auto ahead = LookAhead(Pixel<BPP>::LoadWide(above + from), hn::PromoteTo(d, Pixel<BPP>::LoadBefore(above, from)));
        size_t i = from;
        for (; i + 2 * BPP <= to; i += BPP) {
            const auto next_b = Pixel<BPP>::LoadWide(above + i + BPP);
            a = PaethPixel<BPP>(a, ahead, filtered + i, row + i);
            ahead = LookAhead(next_b, ahead.b);
        }
        PaethPixel<BPP>(a, ahead, filtered + i, row + i);
    }
}

// Whether the block at `above + at` repeats the pixel in front of it.
template<size_t BPP>
static HWY_INLINE bool IsFlat(const uint8_t* HWY_RESTRICT above, size_t at, size_t len)
{
    const Block d;
    return at >= BPP && at + kBlock <= len && hn::AllTrue(d, hn::Eq(hn::LoadU(d, above + at), hn::LoadU(d, above + at - BPP)));
}

// IsFlat() for four blocks, which are all there and not at the start of the row.
template<size_t BPP>
static HWY_INLINE bool AreFourFlat(const uint8_t* HWY_RESTRICT above)
{
    const Block d;
    const auto change = [&](size_t at) HWY_ATTR { return hn::Xor(hn::LoadU(d, above + at), hn::LoadU(d, above + at - BPP)); };
    const auto changes = hn::Or(hn::Or(change(0), change(kBlock)), hn::Or(change(2 * kBlock), change(3 * kBlock)));
    return hn::AllTrue(d, hn::Eq(changes, hn::Zero(d)));
}

// SubBlock() for four blocks. Mostly they are zeros where the row above repeats a pixel: `a` goes on.
template<size_t BPP>
static HWY_INLINE hn::Vec<Block> SubFourBlocks(hn::Vec<Block> a, const uint8_t* filtered, uint8_t* blocks)
{
    const Block d;
    const auto x = [&](size_t at) HWY_ATTR { return hn::LoadU(d, filtered + at); };
    const auto any = hn::Or(hn::Or(x(0), x(kBlock)), hn::Or(x(2 * kBlock), x(3 * kBlock)));
    if (HWY_LIKELY(hn::AllTrue(d, hn::Eq(any, hn::Zero(d))))) {
        for (size_t at = 0; at < 4 * kBlock; at += kBlock)
            hn::StoreU(a, d, blocks + at);
        return a;
    }
    for (size_t at = 0; at < 4 * kBlock; at += kBlock)
        a = SubBlock<BPP>(a, filtered + at, blocks + at);
    return a;
}

template<size_t BPP>
static HWY_INLINE void UnfilterPaeth(const uint8_t* filtered, uint8_t* row, const uint8_t* HWY_RESTRICT above, size_t len)
{
    if constexpr (kBlock % BPP != 0) {
        if (len >= BPP) PaethPixels<BPP>(filtered, row, above, 0, len);
    } else {
        // From a block that is not flat to the next look, or a photo would pay for the looking.
        constexpr size_t kBusy = 4 * kBlock;
        size_t i = 0;
        while (i + BPP <= len) {
            // Where the row above repeats a pixel, b = c, so `a` is the nearest and Paeth is Sub, at a fraction of the cost.
            if (IsFlat<BPP>(above, i, len)) {
                auto a = RepeatBefore<BPP>(row, i);
                do {
                    a = SubBlock<BPP>(a, filtered + i, row + i);
                    i += kBlock;
                    for (; i + 4 * kBlock <= len && AreFourFlat<BPP>(above + i); i += 4 * kBlock)
                        a = SubFourBlocks<BPP>(a, filtered + i, row + i);
                } while (IsFlat<BPP>(above, i, len));
                continue;
            }
            size_t end = i;
            do {
                end += kBusy;
            } while (end < len && !IsFlat<BPP>(above, end, len));
            end = HWY_MIN(end, len);
            PaethPixels<BPP>(filtered, row, above, i, end);
            i = end;
        }
    }
}

template<size_t BPP>
static HWY_INLINE void Unfilter(uint8_t filter_type, const uint8_t* filtered, uint8_t* row, const uint8_t* HWY_RESTRICT above, size_t len)
{
    switch (filter_type) {
    case 1:
        return UnfilterSub<BPP>(filtered, row, len);
    case 2:
        return UnfilterUp(filtered, row, above, len);
    case 3:
        return UnfilterAverage<BPP>(filtered, row, above, len);
    case 4:
        return UnfilterPaeth<BPP>(filtered, row, above, len);
    default:
        if (filtered != row) memmove(row, filtered, len);
    }
}

void PngUnfilter(uint8_t filter_type, size_t bpp, const uint8_t* filtered, uint8_t* row, const uint8_t* HWY_RESTRICT above, size_t len)
{
    switch (bpp) {
    case 1:
        return Unfilter<1>(filter_type, filtered, row, above, len);
    case 2:
        return Unfilter<2>(filter_type, filtered, row, above, len);
    case 4:
        return Unfilter<4>(filter_type, filtered, row, above, len);
    case 6:
        return Unfilter<6>(filter_type, filtered, row, above, len);
    case 8:
        return Unfilter<8>(filter_type, filtered, row, above, len);
    default:
        return;
    }
}

// Puts a fourth byte behind the three of each pixel: `alpha`, and `first_alpha` in the first pixel.
void PngRgbToRgba(const uint8_t* HWY_RESTRICT rgb, size_t pixels, uint8_t* HWY_RESTRICT rgba, uint8_t first_alpha, uint8_t alpha)
{
    const Block d;
    // A lane of 0x80 becomes zero.
    alignas(kBlock) static constexpr uint8_t kSpread[kBlock] = { 0, 1, 2, 0x80, 3, 4, 5, 0x80, 6, 7, 8, 0x80, 9, 10, 11, 0x80 };
    const auto spread = hn::Load(d, kSpread);
    const auto alphas = hn::BitCast(d, hn::Set(hn::Repartition<uint32_t, Block>(), uint32_t { alpha } << 24));
    const auto store = [&](auto four_pixels, uint8_t* HWY_RESTRICT to) HWY_ATTR {
        hn::StoreU(hn::Or(hn::TableLookupBytesOr0(four_pixels, spread), alphas), d, to);
    };
    size_t i = 0;
    for (; i + kBlock <= pixels; i += kBlock) {
        const uint8_t* HWY_RESTRICT from = rgb + 3 * i;
        uint8_t* HWY_RESTRICT to = rgba + 4 * i;
        const auto x0 = hn::LoadU(d, from);
        const auto x1 = hn::LoadU(d, from + kBlock);
        const auto x2 = hn::LoadU(d, from + 2 * kBlock);
        store(x0, to);
        store(hn::CombineShiftRightBytes<12>(d, x1, x0), to + kBlock);
        store(hn::CombineShiftRightBytes<8>(d, x2, x1), to + 2 * kBlock);
        store(hn::ShiftRightBytes<4>(d, x2), to + 3 * kBlock);
    }
    HWY_DEFAULT_UNROLL
    for (; i < pixels; i++) {
        hwy::CopyBytes<3>(rgb + 3 * i, rgba + 4 * i);
        rgba[4 * i + 3] = alpha;
    }
    if (pixels != 0) rgba[3] = first_alpha;
}

// How far the bytes are from zero, taken as signed, added up in lanes of 64 bits.
template<class D, class V = hn::Vec<D>>
static HWY_INLINE hn::Vec<hn::Repartition<uint64_t, D>> Distances(D d, V filtered)
{
    return hn::SumsOf8(hn::Min(filtered, hn::Sub(hn::Zero(d), filtered)));
}

// Filters a row of 4-byte pixels in the four ways there are. sums[t] is for filter type t, 0 being the row as it is.
void PngFilterRgba(const uint8_t* HWY_RESTRICT row, const uint8_t* HWY_RESTRICT above, size_t len,
    uint8_t* HWY_RESTRICT sub, uint8_t* HWY_RESTRICT up, uint8_t* HWY_RESTRICT average, uint8_t* HWY_RESTRICT paeth,
    uint64_t* HWY_RESTRICT sums)
{
    constexpr size_t kBpp = 4;
    const hn::ScalableTag<uint8_t> d;
    const hn::Repartition<uint64_t, decltype(d)> d64;
    const size_t lanes = hn::Lanes(d);
    const auto one = hn::Set(d, 1);
    auto sum_none = hn::Zero(d64), sum_sub = sum_none, sum_up = sum_none, sum_average = sum_none, sum_paeth = sum_none;

    const auto filter = [&](auto x, auto a, auto b, auto c, auto store) HWY_ATTR {
        const auto x_sub = hn::Sub(x, a);
        const auto x_up = hn::Sub(x, b);
        // AverageRound() rounds up.
        const auto x_average = hn::Sub(x, hn::Sub(hn::AverageRound(a, b), hn::And(hn::Xor(a, b), one)));
        // The distances of a + b - c from a, b and c. The last is |(a - c) + (b - c)|: their sum if c is on one side of
        // both, and then that it saturates does not matter, because it is not the least.
        const auto pa = hn::AbsDiff(b, c);
        const auto pb = hn::AbsDiff(a, c);
        const auto c_is_between = hn::Xor(hn::Eq(hn::Max(a, c), a), hn::Eq(hn::Max(b, c), b));
        const auto pc = hn::IfThenElse(c_is_between, hn::AbsDiff(pa, pb), hn::SaturatedAdd(pa, pb));
        const auto least = hn::Min(hn::Min(pa, pb), pc);
        const auto nearest = hn::IfThenElse(hn::Eq(pa, least), a, hn::IfThenElse(hn::Eq(pb, least), b, c));
        const auto x_paeth = hn::Sub(x, nearest);
        store(x_sub, sub);
        store(x_up, up);
        store(x_average, average);
        store(x_paeth, paeth);
        sum_none = hn::Add(sum_none, Distances(d, x));
        sum_sub = hn::Add(sum_sub, Distances(d, x_sub));
        sum_up = hn::Add(sum_up, Distances(d, x_up));
        sum_average = hn::Add(sum_average, Distances(d, x_average));
        sum_paeth = hn::Add(sum_paeth, Distances(d, x_paeth));
    };

    // The first pixel has nothing to its left. Lanes that are not loaded are zero, and add nothing to a sum.
    const size_t first = HWY_MIN(len, kBpp);
    filter(hn::LoadN(d, row, first), hn::Zero(d), hn::LoadN(d, above, first), hn::Zero(d),
        [&](auto filtered, uint8_t* HWY_RESTRICT to) HWY_ATTR { StoreFirst(filtered, d, to, first); });
    size_t i = first;
    for (; i + lanes <= len; i += lanes) {
        filter(hn::LoadU(d, row + i), hn::LoadU(d, row + i - kBpp), hn::LoadU(d, above + i), hn::LoadU(d, above + i - kBpp),
            [&](auto filtered, uint8_t* HWY_RESTRICT to) HWY_ATTR { hn::StoreU(filtered, d, to + i); });
    }
    const size_t rest = len - i;
    if (rest != 0) {
        filter(hn::LoadN(d, row + i, rest), hn::LoadN(d, row + i - kBpp, rest), hn::LoadN(d, above + i, rest),
            hn::LoadN(d, above + i - kBpp, rest),
            [&](auto filtered, uint8_t* HWY_RESTRICT to) HWY_ATTR { StoreFirst(filtered, d, to + i, rest); });
    }

    sums[0] = hn::ReduceSum(d64, sum_none);
    sums[1] = hn::ReduceSum(d64, sum_sub);
    sums[2] = hn::ReduceSum(d64, sum_up);
    sums[3] = hn::ReduceSum(d64, sum_average);
    sums[4] = hn::ReduceSum(d64, sum_paeth);
}

// NOLINTNEXTLINE(google-readability-namespace-comments)
} // namespace HWY_NAMESPACE
} // namespace bun
HWY_AFTER_NAMESPACE();

#if HWY_ONCE
namespace bun {
HWY_EXPORT(PngUnfilter);
HWY_EXPORT(PngFilterRgba);
HWY_EXPORT(PngRgbToRgba);

// `filtered`, `row` and `above` have `len` bytes. `filtered` is `row` or behind its start, and they may overlap.
// Copies the row for a `filter_type` other than 1 to 4, and does nothing for a `bpp` other than 1, 2, 4, 6 and 8.
extern "C" void highway_png_unfilter(uint8_t filter_type, size_t bpp, const uint8_t* filtered, uint8_t* row, const uint8_t* above, size_t len)
{
    BUN_HWY_DISPATCH(PngUnfilter)(filter_type, bpp, filtered, row, above, len);
}

// `rgb` has 3 bytes for each of the `pixels`, `rgba` has room for 4.
extern "C" void highway_png_rgb_to_rgba(const uint8_t* rgb, size_t pixels, uint8_t* rgba, uint8_t first_alpha, uint8_t alpha)
{
    BUN_HWY_DISPATCH(PngRgbToRgba)(rgb, pixels, rgba, first_alpha, alpha);
}

// All six have `len` bytes, and `sums` has room for 5.
extern "C" void highway_png_filter_rgba(const uint8_t* row, const uint8_t* above, size_t len,
    uint8_t* sub, uint8_t* up, uint8_t* average, uint8_t* paeth, uint64_t* sums)
{
    BUN_HWY_DISPATCH(PngFilterRgba)(row, above, len, sub, up, average, paeth, sums);
}
} // namespace bun
#endif
