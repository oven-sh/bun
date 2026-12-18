// Changes to the code under test, for the parts of a mode that have the same name; see README.md.

/** A string has to occur exactly once in the files, a regular expression at least once. */
export type Patch = [from: string | RegExp, to: string | ((...match: string[]) => string)];
/** By a glob for the files. */
export type Patches = Record<string, Patch[]>;

const kernels = (name: string) => `src/jsc/bindings/highway_${name}.cpp`;
const declares = (declaration: string): Patch => [/^/, `#include <stddef.h>\nextern "C" ${declaration};\n`];
const marks = ["forbid", "allow", "forget"].map(it => `fuzz_${it}`);
const declaresMarks = declares(`void ${marks.map(it => `${it}(const void*, size_t)`)}`);

const worksInPlaceSooner: Patches = {
  "src/brotli/encoder/quick.rs": [
    ["1 << 16..1 << 25", "1 << 9..1 << 25"],
    ["32_000", "9_000"],
  ],
  "src/brotli/encoder/params.rs": [["window_bits.min(16)", "window_bits.min(12)"]],
  "scripts/fuzz-compression/src/bin/brotli.rs": [["COPIED_UP_TO: usize = 1 << 16", "COPIED_UP_TO: usize = 1 << 12"]],
};

const oneByte = (word: string) => `[](uint64_t it) { return it & 0x21 ? it : it & 0xFF; }(${word})`;
const inFront = (at: string, room: string) => `${at} - (${room} >= 8 && (${at})[-1] & 2 ? 5 + (${at})[-2] % 4 : 0)`;
export const weak: Patches[] = [
  worksInPlaceSooner,
  {
    [kernels("brotli_quick")]: [
      ["entry = ShiftUp(hash, up) + (position", "entry = (position"],
      ["entry = ShiftUp(hash, up) + base +", "entry = base +"],
      [
        "offset = hn::ShiftRight<6>(hash) & mask[t]",
        "$& & hn::Set(d, input.bytes[at] % 2 ? ~0u : 0x4Cu << input.bytes[at] % 7)",
      ],
      [/\* factor >> 16\)/g, "* factor >> 16 & 0x9C0Full << 32)"],
      ["near >> (64 - settings.seam_bits)", "$& & 15"],
      ["hash >> (64 - settings.landmark_bits)", "$& & 3"],
      ["(hash >> 32 >> shift), hash >> shift & above_offsets", "(hash >> 32 >> shift & (63 | 0ull - shift % 2)), 0"],
    ],
    [kernels("brotli")]: [
      [/\(hash << bits\) \+ /g, ""],
      ["shift = 32 - rung.size_bits,", "shift = std::max(32 - rung.size_bits, w.bytes[kSpan] % 2 ? 0u : 27u),"],
    ],
    "src/brotli/encoder/*.rs": [
      [">> (48 + CASE_BITS)) as u16", "$& & 1"],
      ["START_BITS: u32 = 17", "START_BITS: u32 = 12"],
      [">> (64 - bucket_bits)) as usize", "$& & 0xFF"],
    ],
    [kernels("deflate")]: [
      declares("size_t fuzz_case_len"),
      ["constexpr uint32_t tagMask = 0 - maxDistance;", "#define tagMask ~(~0u >> fuzz_case_len % 4)"],
      ["std::popcount(tagMask)", "17"],
      ["vsriq_n_u32(gram[i].raw,", "vsriq_n_u32(gram[i].raw & tagMask,"],
      [/table\.mask/g, "($& & (32u << fuzz_case_len / 4 % 16) - 1)"],
    ],
    [kernels("zstd_stages")]: [
      [
        "const auto prepare = [bytes = reinterpret_cast<uintptr_t>",
        "const auto prepare = [&c, bytes = reinterpret_cast<uintptr_t>",
      ],
      [
        "reinterpret_cast<const void*>(bytes + index)",
        inFront("c.origin + (index - c.index)", "c.base + (index - c.index)"),
      ],
      ["hash = word * factor", `hash = ${oneByte("word")} * factor`],
      ["(Load<uint64_t>(bytes + at) & mask)", oneByte("Load<uint64_t>(bytes + at) & mask")],
      ["(Load<uint64_t>(bytes + at) & short_mask)", oneByte("Load<uint64_t>(bytes + at) & short_mask")],
      ["Load<uint64_t>(bytes + at) * kMultiplier", `${oneByte("Load<uint64_t>(bytes + at)")} * kMultiplier`],
    ],
    [kernels("zstd_ladder")]: [
      [
        "Store(slots + i % kRing,",
        "hashes = (WordsAt(at) & 0x21) != 0 ? hashes : WordsAt(at) << 24, Store(slots + i % kRing,",
      ],
      ["hash = key(bytes + at)", `hash = ${oneByte(`key(${inFront("bytes + at", "c.origin + at")})`)}`],
    ],
  },
];

const dice = (at: string) => `const uint32_t dice = (${at}) * 0x9E3779B97F4A7C15u >> 32;`;
export const chance: Patches[] = [
  {
    [kernels("zstd_stages")]: [
      [
        "const bool is_probe =",
        `${dice("from + r->len")}
      if (dice & 1) {
        const uint32_t idle = dice & 14 ? 0 : dice >> 4 & 15;
        const auto bit = [&](int it) { return (dice >> it & 1) != 0; };
        trend = { dice >> 8 & 255, idle, bit(21) ? ~0u : 0, uint16_t(34 + (dice >> 12) % 376), uint8_t(dice >> 22 & 15), bit(16), bit(17), bit(18), trend.is_text, bit(19), !idle && bit(20) };
      }
      const bool is_probe =`,
      ],
      [": kChunk);", ": dice >> 30 ? 40 + (dice >> 21 & 511) : kChunk);"],
      ["c.start) == 128)", "c.start) == 128 >> c.base % 8)"],
      ["at + 128);;", "at + (128 >> c.base % 8));;"],
      ["|| !is_same(from, candidate))", "|| !is_same(from, candidate) || (c.base & 8 && c.end - at < 24))"],
    ],
    [kernels("zstd_ladder")]: [
      ["len = at > known + 256 ? 256 : len;", `${dice("from + r.end")} len = 32 << dice % 7;`],
      [/memcpy(?=\(w\.)/g, "memmove"],
      [
        "if (static_cast<int32_t>(ladder.term) < 0 &&",
        "if ((static_cast<int32_t>(ladder.term) < 0 || dice >> 28 == 0) &&",
      ],
      ["const size_t floor = std::max({", "w.links.mostly_repeats = dice >> 8 & 1;\nconst size_t floor = std::max({"],
      ["if (links * (ladder.saved ? 4 : 12) < to - from + 256)", "if (has_time = dice >> 9 & 1; dice >> 10 & 1)"],
      [
        "if (at >= known + 100 && r.repeats[0] > 32)",
        "if (r.found != writer.first && (ladder.saved = dice >> 11 & 1))",
      ],
      ["if (idle >= r.patience &&", "if ((idle >= r.patience || (dice >> 12 & 15) == 0) &&"],
      ["return count * share + kBehind <", "return count * (c.start % 2 ? 4 : share) + kBehind <"],
      ["std::min(from + kChunk, r.end);", "std::min(from + (kChunk >> (from + r.end) % 6), r.end);"],
      ["U32x8(kFar - 1)", "U32x8(c.r.end % 4 ? kFar - 1 : 99)"],
      ["distance >= kFar", "distance >= (c.r.end % 4 ? kFar : 100)"],
      ["std::size(c.w.graph.far) - 1", "std::size(c.w.graph.far) - 1 >> c.r.end / 4 % 8"],
      ["step = at - r.start < 2048 ? 256 : 1024;", "step = 1024 >> at % 7;"],
      ["hops |= writer.hops;", "hops = (at + r.end) % 3;"],
      ["kApart = 2048", "kApart = 40"],
      ["kHopeless = 65536", "kHopeless = 6000"],
      ["kHasTime = 8192, kNoCoincidence = 12", "kHasTime = 300, kNoCoincidence = 3"],
      [
        "const bool is_on = IsOn(trail, recent),",
        `${dice("at + writer.r.end")}
    if (dice & 1)
        trail = { writer.anchor, writer.anchor, (dice & 2 ? recent : second) + (dice >> 2 & 63) - 32, dice >> 8 & 15, 0, dice >> 12 & 63 };
    $&`,
      ],
      ["if (!CanHop(c.r, trail.end,", "if ((end + i) % 3 && !CanHop(c.r, trail.end,"],
    ],
    // Bytes get dropped and added, too.
    "scripts/fuzz-compression/src/zstd/inputs.rs": [
      ["let (distances, spacing) =", "let (mut distances, spacing) ="],
      [
        "literals(&mut all, &mut noise, changed);",
        "$& distances = distances.map(|it| (it + [changed, 0][len % 2]).saturating_sub(len / 2 % 3 * (1 + len / 6 % 8 / 7 * 20)));",
      ],
    ],
  },
];

const soon = (tuning: string) => `(977 << (${tuning}.window_log + ${tuning}.hash_log) % 10)`;
export const small: Patches[] = [
  worksInPlaceSooner,
  {
    "src/brotli/encoder/*.rs": [
      ["GIB: u64 = 1 << 30", "GIB: u64 = 1 << 15"],
      ["(10.., 0) => window_bits.clamp(MIN_BLOCK_BITS, 18)", "(10.., 0) => window_bits.clamp(11, 13)"],
      ["(10.., bits) => bits.clamp(MIN_BLOCK_BITS as i32, 18)", "(10.., bits) => (bits - 5).clamp(11, 13)"],
      ["let block_bits = match", "let window_bits = window_bits.min(if quality >= 10 { 14 } else { 30 }); $&"],
      ["(..4, _) => 16", "(..4, _) => 13"],
      ["least.max(1 << params.window_bits)", "least.max(1 << (params.window_bits - 8))"],
      ["(_, 0) => 16", "(_, 0) => 14"],
      [".clamp(1 << 17, MAX_HISTORY)", ".clamp(1 << 12, MAX_HISTORY)"],
      ["MAX_HISTORY: usize = 1 << 29", "MAX_HISTORY: usize = 1 << 15"],
      ["input_size >> 14", "input_size >> 9"],
    ],
    "scripts/fuzz-compression/src/bin/brotli.rs": [["if self.is_large() {", "if self.quality() >= 10 { 14 } else $&"]],
    "src/highway/brotli_quick.rs": [["MAX_META_BLOCK_SIZE: usize = 1 << 24", "MAX_META_BLOCK_SIZE: usize = 20000"]],
    [kernels("brotli_quick")]: [["kFar = 1 << 17", "kFar = 1 << 13"]],
    "src/brotli/decoder/*.rs": [
      ["GROWTH: usize = 64 * 1024", "GROWTH: usize = 1024"],
      ["checked_sub(1 << 30)", "checked_sub(self.window_size)"],
      ["PILED_UP: usize = 256 * 1024", "PILED_UP: usize = 8 * 1024"],
    ],
    "src/highway/brotli_decoder.rs": [
      ["LARGE_WINDOW: usize = 1 << 17", "LARGE_WINDOW: usize = 1 << 11"],
      ["BATCH: usize = 1024", "BATCH: usize = 9"],
    ],
    "src/zstd/encoder/**/*.rs": [
      ["self.window.would_overflow(loaded_len + (16 << 20))", "true"],
      ["self.window.next = FIRST_INDEX;", `self.window.next = INDEX_MAX - loaded_len as u32 - ${soon("tuning")};`],
      ["state.reset(tuning, 0)?;\n        let mut entropy", "state.reset_tables()?;\n        let mut entropy"],
      ["fn reset_tables", "pub(crate) fn reset_tables"],
      ["if !input_len.is_some_and(is_worth_clearing)", "if !input_len.is_some_and(is_worth_clearing) || true"],
      [
        "self.window = dictionary.window;",
        `let by = INDEX_MAX - dictionary.window.next - ${soon("self.tuning")};
      self.tables.indices.get_mut::<u32>().iter_mut().filter(|it| **it != 0).for_each(|it| *it += by);
      self.ladder.iter_mut().for_each(|it| it.bias = it.bias.wrapping_sub(by));
      self.window = Window { next: dictionary.window.next + by, ..Window::starting_at(dictionary.window.prefix_start + by) };`,
      ],
      ["= dictionary.next_to_index;", "= dictionary.next_to_index + by;"],
      ["= dictionary.dictionary_end;", "= dictionary.dictionary_end + by * u32::from(dictionary.dictionary_end != 0);"],
      [
        "window: Window::starting_at(FIRST_INDEX),\n            entries",
        "window: Window::starting_at(crate::window::INDEX_MAX - FIRST_INDEX - (977 << parameters.min_match % 9)),\n            entries",
      ],
      ["checksum: (hash >> 32) as u32", "checksum: (hash >> 62) as u32"],
      ["const CHUNK_LEN: usize = 1 << 20;", "const CHUNK_LEN: usize = 1 << 12;"],
      [
        "memory.next += INDEX_GAP;",
        "memory.next = (memory.next + INDEX_GAP).max((1 << INDEX_BITS) - len * (1 + len % 4) - len / 2);",
      ],
      ["reach_log, room, 1);", `reach_log, room, 0u32.wrapping_sub${soon("tuning")});`],
      ["self.bias = 1u32", `self.bias = 0u32.wrapping_sub${soon("tuning")}`],
      ["JOB_LEN_MIN: usize = 512 << 10;", "JOB_LEN_MIN: usize = 3001;"],
      ["CHUNK_LEN: usize = 4 * BLOCK_LEN_MAX;", "CHUNK_LEN: usize = 1500;"],
      ["(tuning.window_log + 2).max(20)", "(tuning.window_log + 2).max(13)"],
      ["(tuning.cycle_log() + 3).max(21)", "(tuning.cycle_log() + 3).clamp(12, 16)"],
      [
        "word.wrapping_mul(self.multiplier)",
        "(if word & 0x21 != 0 { word } else { word & 0xFF }).wrapping_mul(self.multiplier)",
      ],
      ["Strategy::Ultra2 => (12,", "Strategy::Ultra2 => (10,"],
      [
        "described.min(8 * literals) +",
        "(end.bytes - start.bytes).wrapping_pow(2 - end.bytes % 2) % (1 << 24) + described.min(8 * literals) +",
      ],
    ],
  },
];

/** Takes the unions of a struct apart, puts a gap behind each array, and adds `Gaps`, which passes them to a function. */
function withGaps(name: string, { members = [] as string[], readInFront = 0 } = {}): Patch {
  const change = (_: string, head: string, body: string) => {
    const gaps = ["front"];
    const gap = (array: string) => (gaps.push(array), `char ${array}_gap[256 + -sizeof(${array}) % 64];`);
    const spread = (_: string, type: string, list: string) =>
      list.replace(/(\w+)((?:\[[^\]]*\])*)[,;]/g, (_, name, lens) => {
        // What is in front of the next array belongs to it.
        return `${type} ${name}${lens}; ${lens && !/^before\w/.test(name) ? gap(name) : ""}`;
      });
    body = body.replaceAll("union", "struct").replace(/^ *((?:alignas\(\d+\) )?\w+|\}) (\w.*\[.*;)$/gm, spread);
    const calls = gaps.map(it => `how(${it}_gap, sizeof(${it}_gap) - ${readInFront})`);
    calls.push(...members.map(it => `${it}.Gaps(how)`));
    return `${head}\nchar front_gap[256];${body}void Gaps(auto how) { ${calls}; }\n};`;
  };
  return [new RegExp(`^(struct (?:alignas\\(64\\) )?${name} \\{)$(.*?)^\\};$`, "ms"), change];
}
/** Until the function returns. */
const forbids = (gaps: string) => `const auto mark = [&](auto how) { ${gaps}; };
  mark(fuzz_forbid);
  const std::shared_ptr<void> unmark(nullptr, [&](void*) { mark(fuzz_allow); });\n$&`;
const renews = (vec: string, size: number, kept = "0") =>
  `for it in [fuzz_allow, fuzz_forget] {
    it(self.${vec}.as_ptr().wrapping_add(${kept}).cast(), (self.${vec}.capacity() - (${kept})) * ${size});
  } $&`;
export const gaps: Patches[] = [
  {
    [kernels("*")]: [declaresMarks, [/^/, "#include <memory>\n"]],
    [kernels("brotli_quick")]: [
      withGaps("Path", { readInFront: 8 }),
      withGaps("ParseScratch", { members: ["paths[0]", "paths[1]"] }),
      withGaps("WriteScratch"),
      ["union Scratch {", "struct Scratch {"],
      ["3210 * 64", "9000 * 64"],
      [/^    while \(at < end\) \{(?=\n.*Pending)/gm, "$& fuzz_forget(&both, sizeof(Scratch));"],
      [/^.*DISPATCH.*\*scratch.*$/gm, "fuzz_forget(scratch, sizeof(Scratch));\n$&"],
      [/^.*DISPATCH.*\*scratch.*$/gm, forbids("scratch->parse.Gaps(how), scratch->write.Gaps(how)")],
    ],
    "src/highway/brotli_quick.rs": [
      ['unsafe extern "C" {', `$& ${marks.map(it => `safe fn ${it}(start: *const u8, len: usize);`).join("")}`],
      ["SCRATCH_LINES: usize = 3210", "SCRATCH_LINES: usize = 9000"],
      ["room / 64 * 15", "$& + 4 * 16"],
      [
        "self.room / 64 * start);",
        `(self.room / 64 + 4) * start + 4);
        for (start, len) in [(8, 1), (9, 4), (13, 2)] {
          fuzz_forbid(part(start).wrapping_sub(4).cast(), 256);
          fuzz_forbid(part(start).wrapping_add(self.room / 64 * len).cast(), 256);
        }`,
      ],
      ["self.state.now.covered = start", renews("work", 64)],
      [
        "let (raw, at) = (input.raw(), self.parsed);",
        `$& let (room, Mark { commands, literals, .. }) = (self.room, self.state().now);
        let [commands, literals] = [commands as usize, literals as usize];
        fuzz_forbid(memory.codes.wrapping_add(8 * CODES_LINES + room).cast(), 256);
        fuzz_forget(memory.codes.cast(), 64 * CODES_LINES);
        fuzz_forget(memory.codes.wrapping_add(8 * CODES_LINES + 2 * commands).cast(), 8 * (room - 2 * commands));
        fuzz_forget(memory.literal_ends.wrapping_add(commands).cast(), 2 * (room / 2 - commands));
        fuzz_forget(memory.literals.wrapping_add(literals).cast(), 4 * (room - 8 - literals));
        fuzz_forget(memory.items.wrapping_add(literals + 2 * commands).cast(), 2 * (room - literals - 2 * commands));`,
      ],
      ["(1 << bits) + 32", "$& + 64"],
      ["offset += size;", "$& fuzz_forbid(table.wrapping_add(size - 64).cast(), 256);"],
      [
        "(self.state.indexed, self.state.table_bits) =",
        renews("tables", 4, "usize::from(self.state.is_prepared) << settings.prepared_bits"),
      ],
    ],
    [kernels("brotli")]: [
      withGaps("Work"),
      ["sizeof(Work) == 8 * 11270", "sizeof(Work) <= 8 * 12000"],
      // Lengths are measured beyond both ends of the copy, and cut afterwards.
      ["memcpy(w.bytes + kSpan - before", "memset(w.bytes, tables[0], sizeof(w.bytes));\n$&"],
      ["BUN_HWY_DISPATCH(BrotliFindMatches)", forbids("work->Gaps(how)")],
    ],
    // It is initialized, so what is left may matter for arguments that the encoder does not pass.
    "src/brotli/encoder/optimal/finder.rs": [
      [
        "        find_matches(",
        `unsafe extern "C" { safe fn fuzz_forget(start: *const u64, len: usize); }
        fuzz_forget(self.scratch.as_ptr(), 8 * self.scratch.len());\n$&`,
      ],
    ],
    "src/highway/brotli.rs": [["= 11270", "= 12000"]],
    [kernels("deflate")]: [
      withGaps("Found"),
      withGaps("Scratch", { members: ["found"] }),
      withGaps("Ladder"),
      [/static_assert\(sizeof\((Scratch|Ladder)\).*/g, ""],
      [
        "BUN_HWY_DISPATCH(Parse)",
        `static Scratch* const own = new Scratch;
        static Ladder* const ladder = new Ladder;
        Batch copy = *std::exchange(batch, &copy);
        fuzz_forget(scratch = own, sizeof(Scratch));
        if (copy.ladder) fuzz_forget(copy.ladder = ladder, sizeof(Ladder));
        own->Gaps(fuzz_forbid), ladder->Gaps(fuzz_forbid);\n$&`,
      ],
      ["return BUN_HWY_DISPATCH(MakeCodes)", "fuzz_forget(dynamic, sizeof(Dynamic)); $&"],
    ],
    [kernels("inflate")]: [
      [
        /return (BUN_HWY_DISPATCH\(InflateBuild\).*)/,
        `const char* const links = reinterpret_cast<char*>(entries) + kLinks;
        fuzz_forget(draft, 16 * kLanes * kRows), fuzz_forget(entries, 65536);
        fuzz_forget(links, 16384), fuzz_forget(links + 16386, 16382);
        const uint32_t result = $1
        memset(draft, 0, 16 * kLanes * kRows);
        for (size_t lane = 0; lane < kLanes; lane++) fuzz_forget(draft + 4 * lane * kRows, 8 * kRows);
        return result;`,
      ],
      [
        "BUN_HWY_DISPATCH(InflateLookUp)",
        `for (size_t lane = 0; lane < kLanes && to == entries + (kLinks + 32768) / 4; lane++)
          fuzz_forget(to + 4 * lane * kRows, 8 * kRows);\n$&`,
      ],
    ],
    [kernels("zstd_ladder")]: [
      withGaps("Links"),
      withGaps("Graph"),
      withGaps("Work", { members: ["links", "graph"] }),
      [/^.*DISPATCH.*work.*$/gm, forbids("work->Gaps(how)")],
      [/^.*DISPATCH.*work.*$/gm, "fuzz_forget(work, sizeof(Work));\n$&"],
    ],
    [kernels("zstd_stages")]: [
      [/= k\w+ \+ (kRoom( \/ 4)?|kFewer)(?=[,;])/g, "$& + 64"],
      ["*const steps = scratch + kPositions", "steps[2 * kRoom - 8]"],
      ["<= 21700", "<= 22300"],
      ["open_from = from; from + 8 < r->len;) {", "$& fuzz_forget(r->scratch, 22300 * 4);"],
      [/^    if \(request->len >= kLenMin/gm, "fuzz_forget(request->scratch, 22300 * 4);\n$&"],
      // The 8 entries in front of a list belong to it.
      [
        /^    if \(request->len >= kLenMin/gm,
        forbids(`for (size_t it : { kDistances, kOffsets, kSpans, kChosenSpans, kChosenOffsets, kSymbols, kRanks, kMasks, kMasks + kRoom / 32 + 89 })
          how(request->scratch + -uintptr_t(request->scratch) % 64 / 4 + it - 72, 256)`),
      ],
    ],
    "src/highway/zstd_stages.rs": [["21_700", "22_300"]],
  },
];

export const roundtrip: Patches[] = [
  {
    "src/bun_core/round_trip.rs": [
      ["cfg!(any(bun_debug, bun_asan))", "true"],
      ["BUN_INTERNAL_CHECK_COMPRESSION.get() != Some(true)", "[BUN_INTERNAL_CHECK_COMPRESSION.get()].is_empty()"],
    ],
  },
];

/** How many loads there are must not depend on addresses. */
export const race: Patches[] = [
  { "src/zlib/checksum.rs": [["to.wrapping_sub(bytes.as_ptr().addr()) % 4096", "(bytes.len() | to & 0) % 64"]] },
];

/** MemorySanitizer does not see what assembly stores. */
export const msan: Patches[] = [
  {
    "src/highway/brotli_decoder.rs": [["miri => false", "all() => false"]],
    "src/highway/unzstd/**/*.rs": [[/\bmiri\b/g, "all()"]],
    [kernels("inflate")]: [
      ["#if HWY_ARCH_X86_64\n\n// The index goes", "#if 0\n//"],
      ['asm volatile("" : "+x"(v.raw));', ""],
    ],
    [kernels("zstd_stages")]: [['asm("" : "+x"(part));', ""]],
  },
];

const counter = (count: string) => `.pushsection __libfuzzer_extra_counters, "aw"\n97: .quad 0\n.popsection\n${count}`;
/** For both ways of what is conditional, and behind the labels of handlers. */
function counted(jump: string, jumpIf: string, jumps: RegExp, selects: RegExp, count: string): Patch[] {
  const either = (test: string, taken: string) => `${test}98f\n${count}\n${jump} 96f\n98:\n${count}\n${taken}\n96:\n`;
  return [
    [jumps, (_, test, target) => either(test, `${jump} ${target}`)],
    [selects, (all, condition) => either(`${jumpIf}${condition} `, "") + all],
    [/^ *\\[LV]\\\(\)(?!handlers).*:$/gm, `$&\n${count}`],
  ];
}
const x64 = counted("jmp", "j", /^ *(j(?!mp)\w+ )(.*)$/gm, /^ *cmov(\w+) /gm, counter("mov byte ptr [rip + 97b], 1"));
const arm64 = counted(
  "b",
  "b.",
  /^ *(b\.\w+ |[ct]bn?z .*, )(\S+)$/gm,
  /^ *(?:csel|ccmp) .*, (\w+)$/gm,
  counter("stp x0, x1, [sp, #-16]!\nmov w1, #1\nadrp x0, 97b\nstrb w1, [x0, :lo12:97b]\nldp x0, x1, [sp], #16"),
);
export const asm: Patches[] = [
  {
    "src/highway/brotli_*_x64.s": x64,
    "src/highway/brotli_decoder_arm64.s": arm64,
    "src/highway/brotli_decoder_*.s": [[/^ *\.rept \(\\start.*$/gm, ".org \\V\\()handlers+\\start, 0\n.rept 0"]],
    "src/highway/brotli_decoder.rs": [["starts[i] + sizes[i]", "starts[i] + 3 * sizes[i] + 512"]],
    // Behind labels and conditional jumps, where it only goes on to use the carry flag.
    "src/highway/unzstd/**/{checksum,literals,x86_64}.rs": [
      [/^ +(concat!\()?"(j(?!mp)|\d.*:").*$/gm, `$& ${JSON.stringify(counter("inc byte ptr [rip + 97b]"))},`],
    ],
  },
];
