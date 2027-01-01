// Each takes input, output and 16 numbers, and returns how much of the output is initialized.
#include <algorithm>
#include <immintrin.h>
#include <stdint.h>
#include <string.h>

#define FUNCTION(name, ...)                                                                           \
    extern "C" size_t name(const uint8_t* in, size_t in_len, uint8_t* out, size_t out_len, uint32_t* cells) \
    {                                                                                                 \
        size_t from = 0, to = 0, late = 0;                                                            \
        uint8_t local[8];                                                                             \
        while (from + 8 <= in_len && to + 16 <= out_len) {                                            \
            __VA_ARGS__;                                                                              \
        }                                                                                             \
        return to;                                                                                    \
    }

static const uint8_t steps[4] = { 1, 8, 3, 9 };
static uint8_t* dangling(uint8_t it) { return &it; }
static void escape(uint8_t** to, uint8_t it) { *to = &it; }

FUNCTION(copies, memcpy(out + to, in + from, 8), from += 8, to += 8)
FUNCTION(copies_some, size_t n = in[from] % 8 + 1; memcpy(out + to, in + from, n), from += n, to += n)
FUNCTION(copies_too_many, size_t n = in[from] % 8 + 2; memcpy(out + to, in + from, n), from++)
FUNCTION(copies_too_few, size_t n = in[from] % 8; memcpy(out + to, in + from, n), from++, to += n + 1)
FUNCTION(copies_onto_itself, memcpy(out + to, out + to + 1, 8), from++)
FUNCTION(reads_too_far, memcpy(local, in + from + 1, 8), from += 8)
FUNCTION(writes_too_far, memset(out + to + 9, 0, 8), from += 8)
FUNCTION(writes_to_input, *const_cast<uint8_t*>(in) = 0, from++)
FUNCTION(writes_to_a_constant, *const_cast<uint8_t*>(steps) = 0, from++)
FUNCTION(skips_a_byte, memset(out + to, 0, 8), from += 8, to += 9)
FUNCTION(repeats, out[to] = 1; memmove(out + to + 1, out + to, 8), from++, to += 2)
FUNCTION(leaks_slack, out[to] = 1; memmove(out + to + 1, out + to, 8), from++, to += 3)
FUNCTION(spoils_output, if (to) memmove(out + to - 1, out + to, 8); from++, out[to++] = 0)
FUNCTION(leaks_the_stack, memset(local, 0, 7), memcpy(out + to, local, 8), from++, to += 8)
FUNCTION(leaks_sometimes, if (in[from]) local[0] = 1; memcpy(out + to, local, 1), from++, to++)
FUNCTION(leaks_late, memcpy(out + to, &late, 8), memcpy(&late, local, 8), from++, to += 8)
FUNCTION(leaks_into_cells, memcpy(cells, local, 4), from++)
FUNCTION(remembers, bool it = in[from]; if (it) local[0] = 1; if (it) out[to++] = local[0]; from++)
FUNCTION(branches_on_slack, if (out[to]) break; from++)
FUNCTION(reads_once, size_t it = in[from]; if (it < 16) out[to + it] = 0; from++)
FUNCTION(reads_twice, if (in[from] < 16) out[to + in[from]] = 0; from++)
FUNCTION(drifts, out[to + late++] = 0, from++)
FUNCTION(stalls, from += in[from] % 8)
FUNCTION(spins, while (in[from]) { } from++)
FUNCTION(unrolls, size_t n = in[from] % 4; for (size_t i = 0; i < n; i++) out[to++] = 0; from++)
FUNCTION(unrolls_too_far, size_t n = in[from] % 4; for (size_t i = 0; i < n; i++) out[to + 8 * i] = 0; from++)
FUNCTION(looks_up, from += steps[in[from] % 3])
FUNCTION(looks_up_too_much, from += steps[in[from] % 4])
FUNCTION(looks_up_too_far, from += steps[in[from] % 5] % 8 + 1)
FUNCTION(overflows, int it = in[from] << 23; it += it; from++)
FUNCTION(shifts_out, late = 1 << in[from] % 33; from++)
FUNCTION(divides_by_zero, late = 1 / in[from]; from++)
FUNCTION(counts_zeros_of_zero, late = __builtin_ctz(in[from]); from++)
FUNCTION(points_outside, const uint8_t* it = in - 1; late = it[1]; from++)
FUNCTION(assumes, size_t it = in[from]; __builtin_assume(it); from++)
FUNCTION(gets_there, if (in[from]) __builtin_unreachable(); from++)
FUNCTION(needs_alignment, _mm_store_si128(reinterpret_cast<__m128i*>(out + to), _mm_setzero_si128()), from++)
FUNCTION(returns_a_local, late = *dangling(1), from++)
FUNCTION(stores_a_local, uint8_t* it; escape(&it, 1), from++)
FUNCTION(uses_after_scope, uint8_t* it; { uint8_t inner = 0; it = &inner; } late = *it, from++)
FUNCTION(trusts_cells, out[to + cells[in[from] % 16]] = 0, cells[in[from] % 16] = 15, from++)
FUNCTION(breaks_cells, cells[in[from] % 16] = 16, from++)
FUNCTION(reads_back, size_t a = in[from] % 16; cells[a] = 1; from += cells[a])
FUNCTION(overwrites, size_t a = in[from] % 16; cells[a] = 1, cells[in[from] % 16] = 0; from += cells[a])
FUNCTION(reads_again, size_t a = in[from] % 16, b = in[from] % 16; from += a != b || cells[a] == cells[b])
FUNCTION(divides, size_t a = in[from]; out[to + a / 17 + a % 17 / 17] = 0, from += a == a / 7 * 7 + a % 7)
FUNCTION(divides_too_little, size_t a = in[from]; out[to + (a + 1) / 15 - 1 + (a < 14)] = 0, from++)
FUNCTION(picks, size_t a = in[from], b = 8; from += std::max<size_t>(std::min(a, b), 1))
FUNCTION(picks_badly, size_t a = in[from], b = 8; from += std::max(a, b))
FUNCTION(picks_null, size_t a = in[from], b = 1, c = 1; from += *(a > 9 ? &b : a ? &c : nullptr))
FUNCTION(goes_on_after_picking, size_t a = in[from], b = 1, c = 1; from += 9 * *(a > 9 ? &b : a * a < 99 ? &c : nullptr))
FUNCTION(shuffles, out[to] = 0; auto* it = reinterpret_cast<__m128i*>(out + to); _mm_storeu_si128(it, _mm_shuffle_epi8(_mm_loadu_si128(it), _mm_set1_epi8(in[from] & 0xF0))), from++, to += 16)
FUNCTION(shuffles_slack, out[to] = 0; auto* it = reinterpret_cast<__m128i*>(out + to); _mm_storeu_si128(it, _mm_shuffle_epi8(_mm_loadu_si128(it), _mm_set1_epi8(in[from] & 0xF1))), from++, to += 16)
FUNCTION(masks_slack, size_t it = in[from] >> 8 & out[to]; from += it + 1)
FUNCTION(masks_slack_badly, size_t it = in[from] >> 7 & out[to]; if (it) break; from++)
FUNCTION(masks_poison, size_t it = in[from] >> 8 & 1 << out[to]; from += it + 1)
FUNCTION(moves_cells, cells[1] = 1; memcpy(cells + 8, cells, in[from] % 4 * 4 + 8); from += cells[9])
FUNCTION(moves_too_few_cells, cells[1] = 1; memcpy(cells + 8, cells, in[from] % 4 * 4 + 4); from += cells[9] % 8)
FUNCTION(moves_onto_cells, cells[9] = 1; memcpy(cells + 8, cells, in[from] % 4 * 4); from += cells[9] % 8)
FUNCTION(sets_half_a_cell, uint16_t it = 15; memcpy(cells + in[from] % 16, &it, 2), from++)
FUNCTION(breaks_half_a_cell, uint16_t it = 1; memcpy(reinterpret_cast<uint16_t*>(cells + in[from] % 16) + 1, &it, 2), from++)
FUNCTION(sets_cells_oddly, uint16_t it = 0; memcpy(reinterpret_cast<uint8_t*>(cells + in[from] % 8) + 3, &it, 2), from++)

struct List {
    uint32_t* cells;
    size_t count, limit;
};
#define STAGE(name, ...) \
    extern "C" size_t stage_##name(List& list, size_t at) { return __VA_ARGS__; }

STAGE(mix, list.cells[at] = list.cells[at + 1], 0)
STAGE(put, list.cells[at] = 7, list.count = at + 1)
STAGE(put_elsewhere, list.cells[at + 1] = list.cells[at] = 7, list.count = at + 1)
STAGE(put_limit, list.cells[at] = 7, list.limit = list.count = at + 1)
STAGE(put_much, list.cells[at] = 7, list.count = at + 1, size_t { 1 } << 32)
STAGE(put_nothing, list.count = at + 1)
STAGE(put_and_mix, stage_mix(list, at), stage_put(list, at))
STAGE(use, list.cells[0] = 3, stage_put(list, 1), list.cells[list.cells[0] + list.cells[list.count - 1]] = 0)
STAGE(use_either, (at ? stage_put : stage_mix)(list, 1), !at || list.cells[1])
STAGE(use_either_badly, (at ? stage_put : stage_mix)(list, 1), !!list.cells[1])
STAGE(use_too_far, stage_put(list, 8))
STAGE(use_high_bits, stage_put(list, size_t { 1 } << 32))
STAGE(use_old_cells, list.cells[0] = 3, stage_mix(list, 0), !!list.cells[0])
STAGE(use_old_count, list.count = 0, stage_put(list, 1), list.cells[8 * list.count] = 0)
STAGE(use_other_cells, ({ uint32_t cells[16]; List other = { cells }; stage_put(other, 1); }))
