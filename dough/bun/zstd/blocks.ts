"use dough";
"use on demand";
// Compressed blocks, and what one leaves for the next
import { check, int, load32, u64, widest } from "dough";
import { DICTIONARY, Encoding, Kind, MOST_IN_BLOCK, MOST_LOG, MOST_SYMBOL, Problem, USUAL_COUNTS, USUAL_LOG } from "./format.ts";
import { bitsAt, Distribution } from "./fse.ts";
import { decodeLiterals, readTable, Tree } from "./literals.ts";
import { buildRleTable, buildTable, Sequences } from "./sequences.ts";
import { BLOCK, LITERALS, OWN, PER_KIND, WORK } from "./work.ts";

const TREE = 3;
const MOST_DESCRIBED = 160;

class Mark {}

class Bench {
  readonly work = new Uint8Array(WORK);
  readonly distribution = new Distribution();
  readonly tree = new Tree();
  /** Whose tables are there, by kind */
  readonly owners: (Blocks | null)[] = [null, null, null, null];
  readonly mark = new Mark();
}

let here: PerThread<Bench | null> = null;

export function forgetBench(): void {
  here = null;
}

function prepare(): Bench {
  "use noinline";
  const made = new Bench(), { work, distribution } = made;
  check(work.length >= WORK);
  for (const kind of [Kind.LiteralLength, Kind.Offset, Kind.MatchLength]) {
    distribution.counts.fill(0).set(USUAL_COUNTS[kind]);
    distribution.symbols = USUAL_COUNTS[kind].length;
    distribution.log = USUAL_LOG[kind];
    buildTable(work, PER_KIND * kind, kind, distribution);
  }
  return made;
}

export class Blocks {
  /** Where the output ends */
  written: usize = 0;
  /** Where in the dictionary what can be referred to starts */
  content: usize = 0;
  private readonly sequences = new Sequences();
  /** By kind: what a block can repeat, and how it was described */
  private readonly encodings: Inline<Uint8Array, 4> = new Uint8Array(4);
  private readonly descriptions: Inline<Uint8Array, 640> = new Uint8Array(640);
  private readonly lengths: Inline<Uint8Array, 4> = new Uint8Array(4);
  private readonly tables: Inline<Uint16Array, 4> = new Uint16Array(4);
  private readonly logs: Inline<Uint8Array, 4> = new Uint8Array(4);
  private last: Mark | null = null;

  /** What it has left on another one is out of date. */
  private bench(): Bench {
    const it = (here ??= prepare());
    if (this.last !== it.mark) (this.forget(), (this.last = it.mark));
    return it;
  }

  /** How many bytes the description takes, or -1 */
  private build(kind: Int<0, 3>, encoding: Encoding, input: Uint8Array): int {
    const { work, distribution, owners, tree } = this.bench();
    check(work.length >= WORK);
    owners[kind] = this;
    if (kind === TREE) return readTable(tree, input);
    const table = (this.tables[kind] = PER_KIND * kind + OWN);
    if (encoding === Encoding.Rle) {
      if (input.length === 0 || input[0] > MOST_SYMBOL[kind]) return -1;
      this.logs[kind] = 0;
      buildRleTable(work, table, kind as Kind, input[0]);
      return 1;
    }
    distribution.counts.fill(0, 0, 64);
    const used = widest(d => distribution.read(d, input, MOST_LOG[kind], MOST_SYMBOL[kind]));
    if (used < 0) return -1;
    this.logs[kind] = distribution.log;
    buildTable(work, table, kind as Kind, distribution);
    return used;
  }

  private choose(kind: Int<0, 3>, encoding: Encoding, input: Uint8Array): int {
    const at = MOST_DESCRIBED * kind;
    if (encoding === Encoding.Repeat) {
      const last = this.encodings[kind] as Encoding;
      if (last === Encoding.Repeat) return -1;
      if (last !== Encoding.Basic && this.bench().owners[kind] !== this) this.build(kind, last, this.descriptions.subarray(at, at + this.lengths[kind]));
      return 0;
    }
    this.encodings[kind] = encoding;
    if (encoding === Encoding.Basic) {
      this.tables[kind] = PER_KIND * kind;
      this.logs[kind] = USUAL_LOG[kind];
      return 0;
    }
    const used = this.build(kind, encoding, input);
    if (used < 0 || used > MOST_DESCRIBED) return -1;
    this.descriptions.set(input.subarray(0, used), at);
    this.lengths[kind] = used;
    return used;
  }

  /** Whether the dictionary is valid */
  startFrame(dictionary: Uint8Array): boolean {
    const repeats = this.sequences.repeats;
    this.encodings.fill(Encoding.Repeat);
    repeats[4] = 1;
    repeats[5] = 4;
    repeats[6] = 8;
    this.content = 0;
    if (dictionary.length < 8 || load32(dictionary, 0) !== DICTIONARY) return true;
    let at = 8;
    for (const kind of [TREE, Kind.Offset, Kind.MatchLength, Kind.LiteralLength] as const) {
      const used = this.choose(kind, Encoding.Compressed, dictionary.subarray(at));
      if (used < 0) return false;
      at += used;
    }
    if (at + 12 > dictionary.length) return false;
    this.content = at + 12;
    for (let i = 0; i < 3; i++) repeats[4 + i] = load32(dictionary, at + 4 * i);
    return Math.min(repeats[4], repeats[5], repeats[6]) > 0 && Math.max(repeats[4], repeats[5], repeats[6]) <= dictionary.length - at - 12;
  }

  repeat(which: Int<0, 2>): u32 {
    return this.sequences.repeats[4 + which];
  }

  forget(): void {
    const owners = here?.owners;
    for (let i = 0; owners !== undefined && i < 4; i++) if (owners[i] === this) owners[i] = null;
  }

  /** What it stands for goes to `out` from `at` on, and is at most `most` bytes. The frame has `room` for so many. */
  decode(input: Uint8Array, out: Uint8Array, at: usize, most: int, room: int): Problem {
    const { work, tree } = this.bench();
    check(work.length >= WORK);
    const size = input.length;
    const bits = bitsAt(input, 0);
    const encoding = int(bits & 3n) as Encoding;
    const format = int((bits >> 2n) & 3n);
    const isCoded = encoding >= Encoding.Compressed;
    const header = isCoded ? Math.max(format, 1) + 2 : format === 1 ? 2 : format === 3 ? 3 : 1;
    const width = isCoded ? 4 * header - 2 : header === 1 ? 5 : 8 * header - 4;
    const count = int((bits >> (header === 1 ? 3n : 4n)) & 0xfffffn) & ((1 << width) - 1);
    const content = !isCoded ? (encoding === Encoding.Rle ? 1 : count) : int((bits >> u64(4 + width)) & 0x3ffffn) & ((1 << width) - 1);
    const section = header + content;
    if (encoding === Encoding.Repeat && this.encodings[TREE] === Encoding.Repeat && size >= 2) return Problem.DictionaryCorrupted;
    if (size < (isCoded ? 5 : encoding === Encoding.Rle ? header + 1 : Math.max(header, 2)) || count > most || count > MOST_IN_BLOCK)
      return Problem.Corruption;
    if (isCoded && format !== 0 && count < 6) return Problem.LiteralsHeaderWrong;
    if (count > room && (!isCoded || section <= size)) return Problem.DestinationTooSmall;
    if (section > input.length || at + count > out.length) return Problem.Corruption;
    const hasOnlyLiterals = section + 1 === input.length && input[section] === 0;
    const isDirect = hasOnlyLiterals && (!isCoded || at + count + 64 <= out.length);
    const literals = isDirect ? out.subarray(at) : work.subarray(LITERALS);
    if (!isDirect || isCoded) work.set(input, BLOCK);
    if (encoding === Encoding.Basic) literals.set(input.subarray(header, section));
    else if (encoding === Encoding.Rle) literals.fill(input[header], 0, count);
    else {
      const used = this.choose(TREE, encoding, input.subarray(header, section));
      const spare = isDirect ? work.subarray(LITERALS, BLOCK - 128) : out.subarray(at, at + 2 * MOST_IN_BLOCK);
      if (used < 0 || !decodeLiterals(tree, work, header + used, section, format === 0 ? 1 : 4, literals, count, spare))
        return Problem.Corruption;
    }
    this.written = at + count;
    return isDirect ? Problem.None : this.execute(input, section, count, out, at, Math.min(at + most, at + room, out.length), at + room);
  }

  private execute(
    input: Uint8Array,
    section: usize,
    literals: Int<0, 131072>,
    out: Uint8Array,
    at: usize,
    end: int,
    frameEnd: int,
  ): Problem {
    const work = this.bench().work;
    check(work.length >= WORK);
    const first = section < input.length ? input[section] : 0;
    let read = section + (first < 128 ? 1 : first < 255 ? 2 : 3);
    if (read > input.length) return Problem.SourceSizeWrong;
    const count =
      first < 128
        ? first
        : first < 255
          ? ((first - 128) << 8) | input[section + 1]
          : input[section + 1] + (input[section + 2] << 8) + 0x7f00;
    const sequences = this.sequences;
    sequences.at = at;
    sequences.literal = LITERALS;
    if (count === 0 && read < input.length) return Problem.Corruption;
    if (count > 0) {
      if (read === input.length) return Problem.SourceSizeWrong;
      const modes = input[read++];
      if ((modes & 3) !== 0) return Problem.Corruption;
      for (const kind of [Kind.LiteralLength, Kind.Offset, Kind.MatchLength] as const) {
        const used = this.choose(kind, ((modes >> (6 - 2 * kind)) & 3) as Encoding, input.subarray(read));
        if (used < 0) return Problem.Corruption;
        read += used;
      }
      if (at === frameEnd) return Problem.DestinationTooSmall;
      if (!sequences.run(BLOCK + read, BLOCK + input.length, count, this.tables, this.logs, work, literals, out, end)) {
        return sequences.wanted > frameEnd ? Problem.DestinationTooSmall : Problem.Corruption;
      }
    }
    const left = LITERALS + literals - sequences.literal;
    if (left < 0 || sequences.at + left > end) return sequences.at + left > frameEnd ? Problem.DestinationTooSmall : Problem.Corruption;
    out.set(work.subarray(sequences.literal, LITERALS + literals), sequences.at);
    this.written = sequences.at + left;
    return Problem.None;
  }
}
