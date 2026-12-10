// A name in backticks is a symbol of the proofs, or something else that the decoder tells.
// PROVE_STALE=<byte> fills what was not written yet: the hash in the report must not depend on it.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { SYMBOLS, COMMANDS, DISTANCES, SPOILT = 512, NEAR = 2048 };
extern const uint8_t _kBrotliContextLookupTable[2048];
__attribute__((weak)) void* __asan_region_is_poisoned(void*, size_t);

static uint64_t witnesses[1 << 12], counts[1 << 12], patterns, hash = 1;
static struct Code {
    uint64_t start, is_checked;
    uint8_t lengths[704];
} codes[3][300];
static uint16_t symbol_of[1 << 15];
static uint8_t length_of[1 << 15], pair[2], spare[1 << 17];
static uint64_t trees[3], relevant, is_new, is_selected, is_decoder;

static uint64_t symbol(uint64_t bits) { return symbol_of[bits & relevant]; }
static uint64_t length(uint64_t bits) { return length_of[bits & relevant]; }
static uint64_t trees_starts_at(uint64_t);
static uint64_t window_byte(uint64_t at) { return at < 2 ? pair[at] : at < `window.base` ? 0 : *(uint8_t*)at; }

CONDITIONS

static void check(const char* violated)
{
    if (violated) {
        fprintf(stderr, "not true: %s\n", violated);
        abort();
    }
}

static void check_region(uint64_t start, uint64_t end)
{
    if (__asan_region_is_poisoned && __asan_region_is_poisoned((void*)start, end - start))
        check("allocated");
}

static uint64_t trees_starts_at(uint64_t tree)
{
    check_region(tree, tree + 6144);
    if (`some tree` != tree)
        `some tree` = tree, check(symbols(0));
    return 1;
}

// RFC 7932 section 3.2
static void check_tree(int forest, uint64_t index, uint64_t entries, const char* (*holds)(const uint64_t*))
{
    struct Code* code = &codes[forest][index];
    check(index < trees[forest] ? 0 : "the tree exists");
    `some tree` = entries + code->start * (forest == SYMBOLS ? 4 : 8);
    int longest = 10, used = 0, next = 0;
    for (int it = 0; it < 704; it++)
        used += code->lengths[it] != 0, longest = code->lengths[it] > longest ? code->lengths[it] : longest;
    if (code->is_checked++)
        longest = 0;
    relevant = (1 << longest) - 1;
    for (int bits = 1; bits < 16 && next <= relevant << (16 - longest); bits++) {
        for (int it = 0; it < 704; it++) {
            if (code->lengths[it] != bits)
                continue;
            int len = used == 1 ? 0 : bits;
            for (int at = __builtin_bitreverse16(next); at <= relevant; at += 1 << len)
                symbol_of[at] = it, length_of[at] = len;
            next += 1 << (16 - len);
        }
    }
    check(longest && next != 1 << 16 ? "complete" : 0);
    for (uint64_t bits = 0; bits <= relevant; bits++) {
        `some bits` = longest ? bits | ++patterns * 0x9E3779B97F4A7C15 << longest : 0;
        check(holds(0));
    }
}

static void check_literal_trees(int in_context)
{
    const uint8_t *map = (uint8_t*)`literal map`, *table = _kBrotliContextLookupTable + 512 * `mode`;
    for (int context = 0; context < 64; context++)
        check_tree(SYMBOLS, `first tree` + map[context], `symbols`, is_literal);
    for (int both = patterns++ % 7; both < 1 << 16; both += 7) {
        pair[0] = both, pair[1] = both >> 8;
        `some tree` = `symbols` + 4 * codes[SYMBOLS][`first tree` + map[table[pair[1]] | table[256 + pair[0]]]].start;
        check(in_context ? is_tree_in_context(0) : is_only_tree(0));
    }
}

static void add_to_hash(uint64_t start, uint64_t end)
{
    for (; start < end; start++)
        hash = (hash ^ *(uint8_t*)start) * 0x100000001B3;
}

static uint64_t min(uint64_t a, uint64_t b) { return a < b ? a : b; }

static void enter(void)
{
    uint64_t floor = `window.floor`;
    `before.window.0` = is_decoder ? floor : `window.end`, `before.window.spoilt.0` = floor + SPOILT;
    enter_machine(0);
    uint32_t* last = (uint32_t*)`before.machine.last_distance`;
    `before.history0.0` = last[-3], `before.history1.0` = last[-2], `before.history2.0` = last[-1];
    `before.history3.0` = last[0], `before.history4.0` = last[1], `before.history.0` = (uint64_t)(last + 2);
    check(enter_machine(0));
    check_region(`input.base`, `input.end`), check_region(`window.base`, `window.end`);
    if (is_new || is_selected || !is_decoder)
        `some tree` = 0, check(rows_machine(0));
    memcpy(spare, (void*)floor, min(sizeof spare, `window.end` - floor));
    if (!is_decoder)
        return;
    add_to_hash(floor - min(NEAR, floor - `window.base`), floor);
    add_to_hash(floor + SPOILT, min(floor + SPOILT + NEAR, `window.lap`));
    add_to_hash(`window.lap` - min(NEAR, `window.lap` - min(`window.lap`, floor + SPOILT)), `window.lap`);
    if (getenv("PROVE_RACING"))
        return;
    uint64_t bits = `before.machine.bits`, count = `before.machine.bit_count`, valid = 64 - __builtin_clzg(bits, 64);
    `before.bits.0` = bits, `before.position.0` = -count, `before.valid.0` = valid > count ? valid : count;
    uint64_t wrong = (bits ^ *(uint64_t*)`input.base` << count) >> count << (64 - valid + count);
    check(count > 63 || (valid > count && wrong) ? "stream" : 0);
    check(enter_exact(0));
    if (!counts[`event leave`])
        check(rows_exact(0));
    if (is_selected)
        check_literal_trees(`before.machine.variant` & 1);
    for (`context` = 0; `context` < 4 && !`only literals`; `context`++)
        check_tree(DISTANCES, ((uint8_t*)`distance map`)[`context`], `distances.base`, is_distance);
    if (!`only literals`)
        check_tree(COMMANDS, `command tree`, `commands.base`, is_command);
}

static void leave(void)
{
    leave_machine(0);
    uint32_t* last = (uint32_t*)`after.machine.last_distance`;
    `after.history3.0` = last[0], `after.history4.0` = last[1], `after.history.0` = (uint64_t)(last + 2);
    uint64_t floor = `window.floor`, changed = min(sizeof spare, `window.end` - floor);
    while (changed > SPOILT && spare[changed - 1] == ((uint8_t*)floor)[changed - 1])
        changed--;
    `after.window.spoilt.0` = floor + (changed > SPOILT ? changed : SPOILT);
    `after.window.0` = is_decoder ? `after.machine.output` : `window.end`;
    check(leave_machine(0));
    if (is_decoder)
        add_to_hash(floor, `after.machine.output`);
    is_new = is_selected = 0;
}

static void report(void)
{
    fprintf(stderr, "checked %lu runs, %lu reads of lengths, %lu codes, %lu patterns; hash %lx\n",
        counts[`event leave`], counts[`event leave lengths`], counts[`event code`], patterns, hash);
}

void prove_witness(uint64_t index, uint64_t value)
{
    struct Code* code = &codes[`forest`][`tree`];
    witnesses[index] = value;
    switch (index) {
    case `event begin`:
        check_region(`dictionary.base`, `dictionary.end`);
        is_new = 1;
        break;
    case `event select`:
        is_decoder = is_selected = 1;
        break;
    case `event enter`:
        enter();
        break;
    case `event leave`:
        leave();
        break;
    case `event enter lengths`:
        `before.symbols.0` = `after.symbols.0` = 1;
        check(enter_lengths(0)), check(rows_lengths(0));
        break;
    case `event leave lengths`:
        check(leave_lengths(0));
        break;
    case `event code`:
        *code = (struct Code) { `start` };
        trees[`forest`] = `tree` + 1;
        break;
    case `event symbol`:
        code->lengths[`symbol`] = `length`;
        break;
    case `event stale`:
        memset((void*)`stale.base`, atoi(getenv("PROVE_STALE") ?: "0"), `stale.end` - `stale.base`);
        break;
    }
    counts[index]++;
}

__attribute__((constructor)) static void install(void) { atexit(report); }
