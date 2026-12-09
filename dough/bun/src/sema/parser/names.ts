"use on demand";
"use among threads";
import { Buf, bytesOf64 } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { checkedAddU16, nextPowerOfTwo, rotateLeftU64 } from "../../../rust/integers.ts";
import { boxed } from "../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, only, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, ch, int, load64, subarray, u64, wrapU64 } from "dough";
import {
  ATOM_NONE,
  FIRST_ATOM_NOT_IN_FILE,
  Intern,
  KNOWN_TEXTS,
  OwnTexts,
  type SemaAtom,
  nextInternerNumber,
  ownTexts_NoInterner,
  word,
} from "../atom.ts";
import { HOOK_MENTION_BIT, mentionBit, mentionBitOf } from "../hir.ts";
import { filled256U64 } from "../members.ts";
import { KEYWORDS, TokenT, keyword } from "./token.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export class FileAtomsAsIntern extends Intern {
  constructor(readonly it: Gc<Ref<FileAtoms>>) {
    super();
  }

  intern(a: Bytes): u32 {
    return this.it.value.intern(a);
  }

  find(a: Bytes): u32 | null {
    return this.it.value.find(a);
  }

  bytes(a: u32): Bytes {
    return this.it.value.bytes(a);
  }

  number(): u64 {
    return this.it.value.names.of;
  }

  forCurrentThread(): Intern {
    return this.it.value.forCurrentThread();
  }

  ownTexts(): OwnTexts {
    return this.it.value.ownTexts();
  }
}

/** Masks for the leading bytes of two little-endian words, indexed by the number of bytes. */
const LEADING: Lasting<[u64, u64][]> = [
  [0n, 0n],
  [255n, 0n],
  [0xffffn, 0n],
  [0xffffffn, 0n],
  [0xffffffffn, 0n],
  [0xffffffffffn, 0n],
  [0xffffffffffffn, 0n],
  [0xffffffffffffffn, 0n],
  [0xffffffffffffffffn, 0n],
  [0xffffffffffffffffn, 255n],
  [0xffffffffffffffffn, 0xffffn],
  [0xffffffffffffffffn, 0xffffffn],
  [0xffffffffffffffffn, 0xffffffffn],
  [0xffffffffffffffffn, 0xffffffffffn],
  [0xffffffffffffffffn, 0xffffffffffffn],
  [0xffffffffffffffffn, 0xffffffffffffffn],
];

const NAMES_LEADING_AT_HAND: Inline<Lasting<[u64, u64][]>, 16> = LEADING.slice();

export class NoInternerAsIntern extends Intern {
  intern(a: Bytes): u32 {
    return noInternerIntern(a);
  }

  find(a: Bytes): u32 | null {
    return noInternerFind(a);
  }

  bytes(a: u32): Bytes {
    return noInternerBytes(a);
  }

  number(): u64 {
    return noInternerNumber();
  }

  forCurrentThread(): Intern {
    return noInternerForCurrentThread();
  }

  ownTexts(): OwnTexts {
    return ownTexts_NoInterner();
  }
}

/**
 * A text of at most 15 bytes, padded with zeros. It doesn't end with a zero byte, so the padded bytes determine the
 * length. An entry whose bytes are all zero is free.
 */
class Short implements Value {
  constructor(
    readonly words: [u64, u64],
    readonly atom: u32,
    readonly kind: TokenT,
  ) {}
}

/** A text of 16 to 32 bytes. An entry with length 0 is free. */
class Long implements Value {
  constructor(
    /** The first and the last 16 bytes, which may overlap. */
    readonly words: [u64, u64, u64, u64],
    readonly atom: u32,
    readonly len: u8,
  ) {}

  /** Compares word by word. `==` on the arrays would compare them in memory instead of in registers. */
  is(words: [u64, u64, u64, u64], len: usize): boolean {
    "use inline";
    const [a, b, c, d] = this.words;
    return ((a ^ words[0]) | (b ^ words[1]) | (c ^ words[2]) | (d ^ words[3])) === 0n && this.len === len;
  }
}

const MENTIONED_WORDS: usize = 0x100;

const SHORT_BITS: u32 = 14;

const LONG_BITS: u32 = 12;

const KNOWN_BITS: u32 = 10;

const KNOWN_LONG_BITS: u32 = 6;

/** The number of consecutive slots a text can be in, starting at its first slot. */
const WINDOW: usize = 8;

/** In `Names.spans`: the text is in `Names.cooked`, not in the source. */
const COOKED: u32 = 0x80000000;

/**
 * The `Names.spans` entries of `KNOWN_TEXTS`, which are concatenated at the start of `Names.cooked`, and their total
 * length.
 */
const KNOWN_SPANS: [Lasting<[u32, u32][]>, usize] = [
  [
    [0x80000000, 0],
    [0x80000000, 7],
    [0x80000007, 7],
    [0x8000000e, 7],
    [0x80000015, 12],
    [0x80000021, 4],
    [0x80000025, 9],
    [0x8000002e, 10],
    [0x80000038, 9],
    [0x80000041, 3],
    [0x80000044, 7],
    [0x8000004b, 7],
    [0x80000052, 9],
    [0x8000005b, 6],
    [0x80000061, 6],
    [0x80000067, 5],
    [0x8000006c, 5],
    [0x80000071, 4],
    [0x80000075, 9],
    [0x8000007e, 11],
    [0x80000089, 9],
    [0x80000092, 6],
    [0x80000098, 4],
    [0x8000009c, 4],
    [0x800000a0, 5],
    [0x800000a5, 4],
    [0x800000a9, 10],
    [0x800000b3, 7],
    [0x800000ba, 6],
    [0x800000c0, 7],
    [0x800000c7, 5],
    [0x800000cc, 13],
    [0x800000d9, 6],
    [0x800000df, 8],
    [0x800000e7, 16],
    [0x800000f7, 15],
    [0x80000106, 6],
    [0x8000010c, 6],
    [0x80000112, 7],
    [0x80000119, 6],
    [0x8000011f, 6],
    [0x80000125, 6],
    [0x8000012b, 7],
    [0x80000132, 11],
    [0x8000013d, 8],
    [0x80000145, 8],
    [0x8000014d, 16],
    [0x8000015d, 14],
    [0x8000016b, 13],
    [0x80000178, 13],
    [0x80000185, 21],
    [0x8000019a, 17],
    [0x800001ab, 19],
    [0x800001be, 9],
    [0x800001c7, 14],
    [0x800001d5, 10],
    [0x800001df, 20],
    [0x800001f3, 10],
    [0x800001fd, 5],
    [0x80000202, 3],
    [0x80000205, 3],
    [0x80000208, 7],
    [0x8000020f, 8],
    [0x80000217, 8],
    [0x8000021f, 4],
    [0x80000223, 4],
    [0x80000227, 6],
    [0x8000022d, 7],
    [0x80000234, 7],
    [0x8000023b, 11],
    [0x80000246, 10],
    [0x80000250, 10],
    [0x8000025a, 21],
    [0x8000026f, 12],
    [0x8000027b, 7],
    [0x80000282, 8],
    [0x8000028a, 7],
    [0x80000291, 9],
    [0x8000029a, 9],
    [0x800002a3, 10],
    [0x800002ad, 12],
    [0x800002b9, 7],
    [0x800002c0, 8],
    [0x800002c8, 13],
    [0x800002d5, 3],
    [0x800002d8, 7],
    [0x800002df, 17],
    [0x800002f0, 19],
    [0x80000303, 24],
    [0x8000031b, 24],
    [0x80000333, 25],
    [0x8000034c, 24],
    [0x80000364, 12],
    [0x80000370, 11],
    [0x8000037b, 8],
    [0x80000383, 5],
    [0x80000388, 6],
    [0x8000038e, 7],
    [0x80000395, 6],
    [0x8000039b, 7],
    [0x800003a2, 6],
    [0x800003a8, 6],
    [0x800003ae, 6],
    [0x800003b4, 8],
    [0x800003bc, 4],
    [0x800003c0, 7],
    [0x800003c7, 4],
    [0x800003cb, 5],
    [0x800003d0, 4],
    [0x800003d4, 4],
    [0x800003d8, 5],
    [0x800003dd, 5],
    [0x800003e2, 6],
    [0x800003e8, 9],
    [0x800003f1, 10],
    [0x800003fb, 6],
    [0x80000401, 3],
    [0x80000404, 3],
    [0x80000407, 14],
    [0x80000415, 3],
    [0x80000418, 3],
    [0x8000041b, 8],
    [0x80000423, 9],
    [0x8000042c, 7],
    [0x80000433, 9],
    [0x8000043c, 11],
    [0x80000447, 8],
    [0x8000044f, 12],
    [0x8000045b, 5],
    [0x80000460, 4],
    [0x80000464, 6],
    [0x8000046a, 5],
    [0x8000046f, 3],
    [0x80000472, 5],
    [0x80000477, 4],
    [0x8000047b, 7],
    [0x80000482, 7],
    [0x80000489, 7],
    [0x80000490, 10],
    [0x8000049a, 5],
    [0x8000049f, 15],
    [0x800004ae, 5],
    [0x800004b3, 6],
    [0x800004b9, 6],
    [0x800004bf, 9],
    [0x800004c8, 12],
    [0x800004d4, 14],
    [0x800004e2, 13],
    [0x800004ef, 20],
    [0x80000503, 3],
    [0x80000506, 7],
    [0x8000050d, 8],
    [0x80000515, 6],
    [0x8000051b, 4],
    [0x8000051f, 4],
    [0x80000523, 4],
    [0x80000527, 7],
    [0x8000052e, 4],
    [0x80000532, 8],
    [0x8000053a, 7],
    [0x80000541, 6],
    [0x80000547, 8],
    [0x8000054f, 5],
    [0x80000554, 7],
    [0x8000055b, 6],
    [0x80000561, 10],
    [0x8000056b, 11],
    [0x80000576, 10],
    [0x80000580, 10],
    [0x8000058a, 9],
    [0x80000593, 10],
    [0x8000059d, 7],
    [0x800005a4, 10],
    [0x800005ae, 7],
    [0x800005b5, 4],
    [0x800005b9, 4],
    [0x800005bd, 4],
    [0x800005c1, 5],
    [0x800005c6, 4],
    [0x800005ca, 5],
    [0x800005cf, 16],
    [0x800005df, 4],
    [0x800005e3, 4],
    [0x800005e7, 9],
    [0x800005f0, 5],
    [0x800005f5, 13],
    [0x80000602, 11],
    [0x8000060d, 3],
    [0x80000610, 8],
    [0x80000618, 13],
    [0x80000625, 3],
    [0x80000628, 8],
    [0x80000630, 3],
    [0x80000633, 7],
    [0x8000063a, 6],
    [0x80000640, 12],
    [0x8000064c, 4],
    [0x80000650, 4],
    [0x80000654, 2],
    [0x80000656, 8],
    [0x8000065e, 5],
    [0x80000663, 13],
    [0x80000670, 6],
    [0x80000676, 6],
    [0x8000067c, 12],
    [0x80000688, 10],
    [0x80000692, 13],
    [0x8000069f, 11],
    [0x800006aa, 20],
    [0x800006be, 6],
    [0x800006c4, 8],
    [0x800006cc, 8],
    [0x800006d4, 21],
    [0x800006e9, 34],
    [0x8000070b, 13],
    [0x80000718, 4],
    [0x8000071c, 6],
    [0x80000722, 4],
    [0x80000726, 5],
    [0x8000072b, 7],
    [0x80000732, 7],
    [0x80000739, 8],
    [0x80000741, 9],
    [0x8000074a, 14],
    [0x80000758, 18],
    [0x8000076a, 22],
    [0x80000780, 18],
    [0x80000792, 10],
    [0x8000079c, 12],
    [0x800007a8, 11],
    [0x800007b3, 6],
    [0x800007b9, 14],
    [0x800007c7, 19],
    [0x800007da, 7],
    [0x800007e1, 3],
    [0x800007e4, 10],
    [0x800007ee, 3],
    [0x800007f1, 10],
    [0x800007fb, 15],
    [0x8000080a, 7],
    [0x80000811, 0],
  ],
  2065,
];

/** One thread's tables. */
export class Names implements Value {
  constructor(
    /** As long as the text calls for, so a thread that parses little touches little memory. */
    readonly short: Inline<Pinned<Vec<Short>>>,
    readonly long: Inline<Pinned<Vec<Long>>>,
    /** The file's own atoms for all other texts, and for texts that found no free slot in the tables above. */
    readonly other: Inline<Pinned<Table>>,
    /** The lengths of `short` and `long`, which are powers of two, less one. */
    public shortMask: usize,
    public longMask: usize,
    /** The greatest length that `short` has had. */
    public mostSlots: usize,
    /** How much text has been parsed with the shared interner `of`. */
    public sharedLen: usize,
    /** `Intern.number` of the interner the atoms belong to. */
    public of: u64,
    public isOwn: boolean,
    /** For a file with its own atoms: where each atom's text starts and its length, indexed by atom. */
    readonly spans: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `KNOWN_TEXTS`, followed by the texts that don't appear verbatim in the source. */
    readonly cooked: Inline<Pinned<Buf>>,
    /** The file's `hir::FileIn::mentioned`, if it has its own atoms. */
    public mentioned: Lasting<u64[]>,
    /** Which of `KNOWN_TEXTS` occur in the file, if it has its own atoms. */
    readonly knownInFile: Inline<Lasting<u64[]>, 4>,
    readonly known: Known,
    readonly late: Late,
  ) {}

  static default(): Names {
    const copied = pinned(vecCopied(KNOWN_SPANS[0]));
    const all = pinned(new Buf());
    for (const item of KNOWN_TEXTS) all.add(item);
    const mentioned = filled256U64(0n);
    const x: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];
    makeOnce(KNOWN, 0, () => Known.new());
    catchUp();
    return new Names(
      /* short */ new Vec<Short>(),
      /* long */ new Vec<Long>(),
      /* other */ Table.default2(),
      /* shortMask */ 0,
      /* longMask */ 0,
      /* mostSlots */ 0,
      /* sharedLen */ 0,
      /* of */ 0n,
      /* isOwn */ false,
      /* spans */ copied.moved(),
      /* cooked */ all.moved(),
      mentioned,
      /* knownInFile */ [x[0], x[1], x[2], x[3]],
      KNOWN[0]!,
      Late.default(),
    );
  }

  /** Call before parsing a file of `len` bytes whose atoms come from `atoms`. */
  useInterner(this: Pinned<Names>, atoms: Intern, len: usize): void {
    if (this.of !== atoms.number()) {
      this.short.length = 0;
      this.long.length = 0;
      this.of = atoms.number();
      this.isOwn = false;
      this.sharedLen = 0;
    }
    this.sharedLen = saturatingAddUsize(this.sharedLen, len);
    // An entry that a wider mask no longer finds is looked up in the interner again.
    this.growTo(Math.trunc(this.sharedLen / 32));
  }

  /** Adds free entries until `short` has about `slots`. */
  growTo(this: Pinned<Names>, slots: usize): void {
    const slots2 = nextPowerOfTwo(Math.min(Math.max(slots, 0x100), 1 << SHORT_BITS));
    if (slots2 > this.mostSlots) this.mostSlots = slots2;
    if (slots2 > 0x400) {
      this.short.growsTo(1 << SHORT_BITS);
      this.long.growsTo(1 << LONG_BITS);
    } else {
      this.short.reserve(0x400 - this.short.length);
      this.long.reserve((0x400 >> (SHORT_BITS - LONG_BITS)) - this.long.length);
    }
    this.short.resize(slots2, NO_SHORT);
    this.long.resize(int(u64(slots2) >> u64(SHORT_BITS - LONG_BITS)), NO_LONG);
    this.shortMask = this.short.length - 1;
    this.longMask = this.long.length - 1;
  }

  /** Call before parsing a file of `len` bytes that has its own atoms. */
  beginOwn(this: Pinned<Names>, len: usize): void {
    this.short.length = 0;
    this.long.length = 0;
    // One slot in `short` for every 8 bytes of text.
    this.growTo(Math.trunc(len / 8));
    this.of = nextInternerNumber();
    this.isOwn = true;
    this.spans.length = 0;
    this.spans.add(KNOWN_SPANS[0]);
    this.cooked.truncate(KNOWN_SPANS[1]);
    this.other.clear();
    this.mentioned.fill(0n);
    const group: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];
    this.knownInFile[0] = group[0];
    this.knownInFile[1] = group[1];
    this.knownInFile[2] = group[2];
    this.knownInFile[3] = group[3];
  }

  /** `hir::FileIn::mentioned` */
  getMentioned(this: Pinned<Names>): Lasting<u64[]> {
    "use inline";
    if (this.isOwn) return this.mentioned;
    return [];
  }

  /**
   * Creates the atom of a text that isn't in any table yet. `bit` is its `hir::mentionBit`. `known` is its number,
   * if that's fixed.
   */
  newAtom(this: Pinned<Names>, text: Text, bit: usize, known: u32 | null, atoms: Intern): SemaAtom {
    "use inline";
    const start = text.start;
    if (this.isOwn && known === null && start !== null) {
      this.mention(text.text, bit);
      this.spans.push([start, text.text.length >>> 0]);
      return (this.spans.length - 1) >>> 0;
    }
    return this.newAtomSlow(text, bit, known, atoms);
  }

  newAtomSlow(this: Pinned<Names>, text: Text, bit: usize, known: u32 | null, atoms: Intern): SemaAtom {
    "use noinline";
    if (!this.isOwn) return atoms.intern(text.text);
    this.mention(text.text, bit);
    if (known !== null) {
      this.knownInFile[Math.trunc(known / 64)] |= wrapU64(1n << u64(known % 64));
      const start = text.start;
      if (start !== null && known < this.spans.length) this.spans.room[known] = [start, this.spans.room[known][1]];
      return known;
    }
    const start = text.start;
    let start2: u32;
    if (start !== null) {
      start2 = start;
    } else {
      const start = this.cooked.length >>> 0;
      this.cooked.add(text.text);
      start2 = (start | COOKED) >>> 0;
    }
    this.spans.push([start2, text.text.length >>> 0]);
    return (this.spans.length - 1) >>> 0;
  }

  /** Records `text` in `mentioned`. `bit` is its `hir::mentionBit`. */
  mention(this: Pinned<Names>, text: Bytes, bit: usize): void {
    this.mentioned[Math.trunc(bit / 64) % MENTIONED_WORDS] |= wrapU64(1n << u64(bit % 64));
    if (text.length >= 3 && text[0] === ch("u") && text[1] === ch("s") && text[2] === ch("e")) {
      const rest = cut(text, 3);
      if (rest.length === 0 || (rest.length > 0 && ((rest[0] >= 65 && rest[0] <= 90) || (rest[0] >= 48 && rest[0] <= 57)))) {
        this.mentioned[Math.trunc(BIT / 64)] |= wrapU64(1n << u64(BIT % 64));
      }
    }
  }

  /** Returns the number of `text` if it's fixed. */
  withKnown(this: Pinned<Names>, text: Bytes): u32 | null {
    if (isShort(text)) return this.knownShort(padded(text))[0];
    const x = text.length;
    const words = longWords(text);
    if (x >= 16 && x <= 32 && words !== null) return this.knownLong(words, longSlot(words), text.length);
    return this.knownOther(text);
  }

  knownOther(this: Pinned<Names>, text: Bytes): u32 | null {
    const found = this.known.others.all().find(item => isSame(item[0], text)) ?? null;
    return found !== null && found[1] !== 0xffffffff ? found[1] : null;
  }

  /**
   * Returns the fixed number, if any, of the text with `len` bytes (16 to 32) and the words `words`. `homeSlot` is
   * their `longSlot`.
   */
  knownLong(this: Pinned<Names>, words: [u64, u64, u64, u64], homeSlot: usize, len: usize): u32 | null {
    let at: usize = int(u64(homeSlot) >> u64(LONG_BITS - KNOWN_LONG_BITS));
    for (;;) {
      const entry = this.known.long[at];
      if (entry.len === 0) return null;
      if (entry.is(words, len)) return entry.atom !== 0xffffffff ? entry.atom : null;
      at = (at + 1) % 64;
    }
  }

  /** Returns the fixed number, if any, of the text with the padded bytes `words`, and its token kind. */
  knownShort(this: Pinned<Names>, words: [u64, u64]): [u32 | null, TokenT] {
    let at: usize = knownSlot(words);
    for (;;) {
      const item = this.known.short[at];
      if (item[0][0] === 0n && item[0][1] === 0n) return [null, TokenT.Identifier];
      const [known, atom, kind] = item;
      if (known[0] === words[0] && known[1] === words[1]) return [atom !== 0xffffffff ? atom : null, kind];
      at = (at + 1) % 0x400;
    }
  }

  /** Returns the atom and token kind of the name with the padded bytes `words`, if it's in its first slot. */
  findShort(this: Pinned<Names>, words: [u64, u64]): [SemaAtom, TokenT] | null {
    "use inline";
    const entry = this.short.room[int(u64(shortSlot(words)) & u64(this.shortMask) & 0x7fffffffffffn)];
    return entry.words[0] === words[0] && entry.words[1] === words[1] ? [entry.atom, entry.kind] : null;
  }

  /** The slow path of `findShort`, for the name of `len` bytes at `start` in `source`. Adds the name if it's new. */
  shortNameSlow(this: Pinned<Names>, words: [u64, u64], source: Bytes, given: [usize, u32], atoms: Intern): [SemaAtom, TokenT] {
    const [start, len] = given;
    const bit = shortSlot(words);
    const at = int(u64(bit) & u64(this.shortMask) & 0x7fffffffffffn);
    // Usually the name is new to the file and its slot is free.
    if (this.isOwn) {
      const words2 = this.short.room[at].words;
      if (words2[0] === 0n && words2[1] === 0n) {
        const knownShort = this.knownShort(words);
        if (knownShort[0] === null) {
          const kind = knownShort[1];
          this.mention(cut(bytesOf64(words[0]), 0, Math.min(len, 8)), bit);
          this.spans.push([start >>> 0, len]);
          const atom = (this.spans.length - 1) >>> 0;
          this.short.room[at] = new Short(words, atom, kind);
          return [atom, kind];
        }
      }
    }
    const text = Text.fromSource(source, start, start + len);
    return this.shortSlow(words, text, atoms);
  }

  /** The slow path of `findShort` for any short text. Adds the text if it's new. */
  shortSlow(this: Pinned<Names>, words: [u64, u64], text: Text, atoms: Intern): [SemaAtom, TokenT] {
    const bit = shortSlot(words);
    const first = int(u64(bit) & u64(this.shortMask) & 0x7fffffffffffn);
    const mask = this.shortMask;
    let free: usize | null = null;
    const end = first + WINDOW;
    for (let i = first; i < end; i++) {
      const at = int(u64(i) & u64(mask) & 0x7fffffffffffn);
      const entry = this.short.room[at];
      if (entry.words[0] === 0n && entry.words[1] === 0n) {
        free = at as usize | null;
        break;
      }
      if (entry.words[0] === words[0] && entry.words[1] === words[1]) return [entry.atom, entry.kind];
    }
    const [known, kind] = this.knownShort(words);
    let at2: usize;
    if (free !== null) {
      at2 = free;
    } else {
      if (free === null && this.isOwn) return [this.withOther(text, atoms), kind];
      at2 = first;
    }
    // `shortSlot` is `hir::mentionBitOf`.
    const atom = this.newAtom(text, bit, known, atoms);
    this.short.room[at2] = new Short(words, atom, kind);
    return [atom, kind];
  }

  /** Returns the atom of any text: a name of any length or a string's value. */
  atom(this: Pinned<Names>, text: Text, atoms: Intern): SemaAtom {
    const x = text.text.length;
    if (isShort(text.text)) {
      const words = padded(text.text);
      const short = this.findShort(words);
      if (short !== null) {
        const atom = short[0];
        return atom;
      }
      return this.shortSlow(words, text, atoms)[0];
    }
    switch (x) {
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case 29:
      case 30:
      case 31:
      case 32:
        return this.withLong(text, atoms);
    }
    return this.withOther(text, atoms);
  }

  /** Returns the atom of a text of 16 to 32 bytes. */
  withLong(this: Pinned<Names>, text: Text, atoms: Intern): SemaAtom {
    const words = longWords(text.text);
    if (words !== null) {
      const entry = this.long.room[int(u64(longSlot(words)) & u64(this.longMask) & 0x7fffffffffffn)];
      if (entry.is(words, text.text.length)) return entry.atom;
    }
    return this.longSlow(text, atoms);
  }

  /** The slow path of `long`, for a text that isn't in its first slot. */
  longSlow(this: Pinned<Names>, text: Text, atoms: Intern): SemaAtom {
    "use noinline";
    const words = longWords(text.text);
    if (words === null) return this.withOther(text, atoms);
    const homeSlot = longSlot(words);
    const first = int(u64(homeSlot) & u64(this.longMask) & 0x7fffffffffffn);
    const mask = this.longMask;
    let free: usize | null = null;
    const end = first + WINDOW;
    for (let i = first; i < end; i++) {
      const at = int(u64(i) & u64(mask) & 0x7fffffffffffn);
      const entry = this.long.room[at];
      if (entry.len === 0) {
        free = at as usize | null;
        break;
      }
      if (entry.is(words, text.text.length)) return entry.atom;
    }
    let at2: usize;
    if (free !== null) {
      at2 = free;
    } else {
      if (free === null && this.isOwn) return this.withOther(text, atoms);
      at2 = first;
    }
    const bit = mentionBitOf([words[0], words[1]], text.text.length);
    const known = this.knownLong(words, homeSlot, text.text.length);
    const atom = this.newAtom(text, bit, known, atoms);
    this.long.room[at2] = new Long(words, atom, text.text.length & 255);
    return atom;
  }

  /** Returns the atom of a text that isn't stored in `short` or `long`. */
  withOther(this: Pinned<Names>, text: Text, atoms: Intern): SemaAtom {
    if (!this.isOwn) return atoms.intern(text.text);
    const hash = hashOf(text.text);
    const found = this.other.find(hash, atom => {
      return isSame(this.bytes(atom, text.source), text.text);
    });
    if (found !== null) return found;
    const words = longWords(text.text);
    const bit = words !== null ? mentionBitOf([words[0], words[1]], text.text.length) : mentionBit(text.text);
    const atom = this.newAtom(text, bit, this.withKnown(text.text), atoms);
    this.other.insert(hash, atom);
    return atom;
  }

  /** Returns the text of `atom`, which belongs to the file whose text is `source`. That file has its own atoms. */
  bytes(this: Pinned<Names>, atom: SemaAtom, source: Bytes): Bytes {
    if (atom >= this.spans.length) {
      if (atom >= FIRST_ATOM_NOT_IN_FILE) {
        const late = atom - FIRST_ATOM_NOT_IN_FILE;
        return this.late.bytes(late);
      }
      return NOTHING;
    }
    const start = this.spans.room[atom][0];
    const len = this.spans.room[atom][1];
    let from: Bytes;
    let start2: usize;
    if ((start & COOKED) !== 0) {
      from = this.cooked.bytes();
      start2 = start & ~COOKED;
    } else {
      from = source;
      start2 = start;
    }
    const to = start2 + len;
    return start2 <= to && to <= from.length ? cut(from, start2, to) : NOTHING;
  }

  /**
   * Returns the atom of `text` if it occurs in the file whose text is `source`, which has its own atoms. Otherwise
   * returns `Err` with the text's number, if that's fixed.
   */
  find(this: Pinned<Names>, text: Bytes, source: Bytes): SemaAtom | ThrownOptionU32 {
    let known: u32 | null;
    if (isShort(text)) {
      const words = padded(text);
      const known2 = this.knownShort(words)[0];
      if (known2 === null) {
        const first = int(u64(shortSlot(words)) & u64(this.shortMask) & 0x7fffffffffffn);
        const mask = this.shortMask;
        const end = first + WINDOW;
        for (let i = first; i < end; i++) {
          const at = int(u64(i) & u64(mask) & 0x7fffffffffffn);
          const entry = this.short.room[at];
          if (entry.words[0] === 0n && entry.words[1] === 0n) return new ThrownOptionU32(null);
          if (entry.words[0] === words[0] && entry.words[1] === words[1]) return entry.atom;
        }
      }
      known = known2;
    } else {
      const x = text.length;
      const words = longWords(text);
      if (x >= 16 && x <= 32 && words !== null) {
        const homeSlot = longSlot(words);
        const known2 = this.knownLong(words, homeSlot, text.length);
        if (known2 === null) {
          const first = int(u64(homeSlot) & u64(this.longMask) & 0x7fffffffffffn);
          const mask = this.longMask;
          const end = first + WINDOW;
          for (let i = first; i < end; i++) {
            const at = int(u64(i) & u64(mask) & 0x7fffffffffffn);
            const entry = this.long.room[at];
            if (entry.len === 0) return new ThrownOptionU32(null);
            if (entry.is(words, text.length)) return entry.atom;
          }
        }
        known = known2;
      } else {
        known = this.knownOther(text);
      }
    }
    if (known !== null) {
      const word = this.knownInFile[Math.trunc(known / 64)];
      if (((word >> u64(known % 64)) & 1n) !== 0n) return known;
      return new ThrownOptionU32(known);
    }
    const x = this.other.find(hashOf(text), atom => {
      return isSame(this.bytes(atom, source), text);
    });
    if (x === null) return new ThrownOptionU32(null);
    return x;
  }

  /** Returns the atoms of the last parsed file, which has its own atoms and whose text is `source`. */
  fileAtoms(this: Pinned<Names>, source: Bytes): FileAtoms {
    return new FileAtoms(this, source);
  }
}

class Known implements Value {
  constructor(
    /**
     * The keywords and the short `KNOWN_TEXTS`. Each entry has the padded bytes, the atom if its number is fixed, and
     * the token kind. An entry whose bytes are all zero is free.
     */
    readonly short: Lasting<[[u64, u64], u32, TokenT][]>,
    /** The ones of 16 to 32 bytes. */
    readonly long: Lasting<Long[]>,
    /** The rest. */
    readonly others: Pinned<Vec<[Bytes, u32]>>,
  ) {}

  static new(): Known {
    const known = boxed_U64s2AndU32AndTokenT1024([[0n, 0n], 0xffffffff, TokenT.Identifier]);
    const knownLong = namesBoxed(NO_LONG);
    const knownOthers = pinned(new Vec<[Bytes, u32]>());
    // Without `Atom.NONE`, which no text names.
    const count = Math.min(KNOWN_TEXTS.length, ATOM_NONE);
    const count2 = count + KEYWORDS.length;
    for (let i = 0; i < count2; i++) {
      const bytes: [Bytes, u32] = i < count ? [KNOWN_TEXTS[i], i] : [KEYWORDS[i - count][0], 0xffffffff];
      const [text, atom] = bytes;
      const x = text.length;
      const words = longWords(text);
      if (x >= 16 && x <= 32 && words !== null) {
        let at: usize = int(u64(longSlot(words)) >> u64(LONG_BITS - KNOWN_LONG_BITS));
        while (knownLong[at].len !== 0) at = (at + 1) % 64;
        knownLong[at] = new Long(words, atom, text.length & 255);
        continue;
      }
      if (!isShort(text)) {
        knownOthers.push([text, atom]);
        continue;
      }
      const words2 = padded(text);
      let at: usize = knownSlot(words2);
      for (;;) {
        const pair = known[at][0];
        if (pair[0] === 0n && pair[1] === 0n) break;
        const knownPair = known[at][0];
        if (!!(knownPair[0] === words2[0] && knownPair[1] === words2[1])) break;
        at = (at + 1) % 0x400;
      }
      // A keyword with a fixed number is already in the table.
      const pair = known[at][0];
      if (!(pair[0] === words2[0] && pair[1] === words2[1])) known[at] = [words2, atom, keyword(text)];
    }
    return new Known(known, knownLong, knownOthers);
  }
}

const NO_SHORT: Short = new Short([0n, 0n], 0, TokenT.Eof);

const NO_LONG: Long = new Long([0n, 0n, 0n, 0n], 0, 0);

function namesBoxed(entry: Long): Lasting<Long[]> {
  let array: Lasting<Long[]> | ThrownBoxLongs;
  try {
    const list = pinned(vecOf(filled(64, entry)));
    if (list.length !== 64) throw new ThrownBoxLongs(list.all());
    array = list.all();
  } catch (e) {
    if (!(e instanceof ThrownBoxLongs)) throw e;
    array = e;
  }
  if (!(array instanceof ThrownBoxLongs)) return array;
  unreachable();
}

function boxed_U64s2AndU32AndTokenT1024(entry: [[u64, u64], u32, TokenT]): Lasting<[[u64, u64], u32, TokenT][]> {
  let array: Lasting<[[u64, u64], u32, TokenT][]> | ThrownBoxU64s2AndU32AndTokenTs;
  try {
    const list = pinned(vecOf(filled(0x400, entry)));
    if (list.length !== 1024) throw new ThrownBoxU64s2AndU32AndTokenTs(list.all());
    array = list.all();
  } catch (e) {
    if (!(e instanceof ThrownBoxU64s2AndU32AndTokenTs)) throw e;
    array = e;
  }
  if (!(array instanceof ThrownBoxU64s2AndU32AndTokenTs)) return array;
  unreachable();
}

const KNOWN: Lasting<(Known | null)[]> = only<Known | null>(null);

const MULTIPLIER: u64 = 0x9e3779b97f4a7c15n;

/** Returns the first `len` bytes of `chunk`, padded with zeros. `len` is less than 16. */
export function shortWords(chunk: Bytes, len: u32): [u64, u64] {
  "use inline";
  const low = cut(chunk, 0, 8);
  const high = cut(chunk, 8, 16);
  const low2 = low.length === 8 ? load64(low, 0) : 0n;
  const high2 = high.length === 8 ? load64(high, 0) : 0n;
  const masks = NAMES_LEADING_AT_HAND[len & 15];
  return [low2 & masks[0], high2 & masks[1]];
}

function shortHash(words: [u64, u64]): u64 {
  "use inline";
  return wrapU64((words[0] ^ rotateLeftU64(words[1], 29)) * MULTIPLIER);
}

function shortSlot(words: [u64, u64]): usize {
  "use inline";
  return mentionBitOf(words, 0);
}

function knownSlot(words: [u64, u64]): usize {
  "use inline";
  return int(shortHash(words) >> u64(64 - KNOWN_BITS));
}

/** True if `text` fits in a `Short`. */
function isShort(text: Bytes): boolean {
  "use inline";
  let holds: boolean;
  switch (text.length) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds && !(text.length > 0 && text[text.length - 1] === 0);
}

/** Pads `text`, which must be short, with zeros. */
function padded(text: Bytes): [u64, u64] {
  return [word(text, 0), word(text, 8)];
}

/** Returns the first and last 16 bytes of `text`, or `null` if it has fewer than 16. */
function longWords(text: Bytes): [u64, u64, u64, u64] | null {
  "use inline";
  if (text.length < 16) return null;
  if (text.length < 16) return null;
  const first = cut(text, 0, 16);
  const last = cut(text, text.length - 16);
  const bytes = cut(first, 0, 8);
  const bytes2 = cut(first, 8, 16);
  const bytes3 = cut(last, 0, 8);
  const bytes4 = cut(last, 8, 16);
  return [
    bytes.length === 8 ? load64(bytes, 0) : 0n,
    bytes2.length === 8 ? load64(bytes2, 0) : 0n,
    bytes3.length === 8 ? load64(bytes3, 0) : 0n,
    bytes4.length === 8 ? load64(bytes4, 0) : 0n,
  ];
}

function longSlot(words: [u64, u64, u64, u64]): usize {
  "use inline";
  const mixed: u64 = wrapU64((words[0] ^ rotateLeftU64(words[1], 29)) * MULTIPLIER) ^ (words[2] ^ rotateLeftU64(words[3], 29));
  return int(wrapU64(mixed * MULTIPLIER) >> u64(64 - LONG_BITS));
}

function hashOf(text: Bytes): u32 {
  const length = text.length;
  const count = Math.trunc(length / 8);
  const rest = cut(text, length - (length % 8));
  let hash = u64(text.length);
  for (let i = 0; i < count; i++) {
    const bytes = text.subarray(i * 8, (i + 1) * 8);
    hash = wrapU64((rotateLeftU64(hash, 5) ^ load64(bytes, 0)) * MULTIPLIER);
  }
  hash = wrapU64((rotateLeftU64(hash, 5) ^ word(rest, 0)) * MULTIPLIER);
  return int(hash >> 32n);
}

/** A text, plus the source of the file being parsed. */
export class Text implements Value {
  constructor(
    readonly source: Bytes,
    /** Where the text starts in the source, if it appears there verbatim. */
    readonly start: u32 | null,
    readonly text: Bytes,
  ) {}

  static fromSource(source: Bytes, start: usize, end: usize): Text {
    "use inline";
    return new Text(source, start >>> 0, start <= end && end <= source.length ? cut(source, start, end) : NOTHING);
  }

  static notInSource(source: Bytes, text: Bytes): Text {
    return new Text(source, null, text);
  }
}

const BIT: usize = HOOK_MENTION_BIT;

/** A growable table from a text's hash to a number. The texts themselves aren't stored in the table. */
class Table implements Value {
  constructor(
    /** The length is a power of two, or 0. At most half of the slots are taken. */
    readonly slots: Inline<Pinned<Vec<Slot>>>,
    public occupied: usize,
    /** A slot from another generation is free. Never 0 once there are slots. */
    public generation: u16,
  ) {}

  moved(): Table {
    return new Table(this.slots.moved(), this.occupied, this.generation);
  }

  static default(): Pinned<Table> {
    return Table.default2();
  }

  static default2(): Table {
    return new Table(new Vec<Slot>(), 0, 0);
  }

  clear(this: Pinned<Table>): void {
    this.occupied = 0;
    const next = checkedAddU16(this.generation, 1);
    let generation: u16;
    if (next !== null) {
      generation = next;
    } else {
      this.slots.room.fill(Slot.default(), 0, this.slots.length);
      generation = 1;
    }
    this.generation = generation;
  }

  find(this: Pinned<Table>, hash: u32, isMatch: (a: u32) => boolean): u32 | null {
    "use inline";
    if (this.slots.length < 1) return null;
    const mask = this.slots.length - 1;
    let at: usize = (hash & mask) >>> 0;
    for (;;) {
      const slot = this.slots.room[at];
      if (slot.generation !== this.generation) return null;
      if (slot.hash === hash && isMatch(slot.number)) return slot.number;
      at = int(u64(at + 1) & u64(mask) & 0x7fffffffffffn);
    }
  }

  /** Adds `number` for a text with the hash `hash`. The text must not be in the table yet. */
  insert(this: Pinned<Table>, hash: u32, number: u32): void {
    if (this.generation === 0) this.generation = 1;
    if ((this.occupied + 1) * 2 > this.slots.length) {
      const old = pinned(this.slots.taken());
      this.slots.become(vecOf(filled(Math.max(old.length * 2, 0x100), Slot.default())));
      const generation = this.generation;
      for (const slot of old.all()) {
        if (slot.generation !== generation) continue;
        this.put(slot);
      }
    }
    this.occupied++;
    this.put(new Slot(hash, number, this.generation));
  }

  put(this: Pinned<Table>, slot: Slot): void {
    "use inline";
    const mask = this.slots.length - 1;
    let at: usize = slot.hash & mask;
    while (this.slots.room[at].generation === this.generation) at = (at + 1) & mask;
    this.slots.room[at] = slot;
  }
}

class Slot implements Value {
  constructor(
    readonly hash: u32,
    readonly number: u32,
    readonly generation: u16,
  ) {}

  static default(): Slot {
    return new Slot(0, 0, 0);
  }
}

/**
 * Texts that are looked up but don't occur in the current file, such as the names a lint rule searches for. They
 * persist from file to file, and new ones are added while others are being read.
 */
class Late implements Value {
  constructor(
    readonly numbers: Pinned<GuardedBy<Pinned<Table>, never>>,
    readonly texts: Pinned<Chunk>,
  ) {}

  static default(): Late {
    "use inline";
    return new Late(GuardedBy.default_2(Table.default), Chunk.default());
  }

  textCell(number: u32): Lasting<(Bytes | null)[]> {
    let chunk = this.texts;
    let number2: usize = number;
    while (number2 >= chunk.texts.length) {
      const room = chunk.texts.length;
      number2 -= room;
      if (chunk.nextAt[0] === null) {
        const turn = beginOnce(addressOfElement(chunk.nextAt, 0));
        try {
          if (chunk.nextAt[0] === null) {
            chunk.nextAt[0] = null;
            chunk.nextAt[0] = pinned(Chunk.withCapacity(room * 2));
          }
        } finally {
          endOnce(turn);
        }
      }
      chunk = chunk.nextAt[0]!;
    }
    return subarray(chunk.texts, number2, number2 + 1);
  }

  bytes(number: u32): Bytes {
    let chunk = this.texts;
    let number2: usize = number;
    while (number2 >= chunk.texts.length) {
      number2 -= chunk.texts.length;
      const next = chunk.nextAt[0];
      if (next !== null) chunk = next;
      else return NOTHING;
    }
    const isSet = chunk.texts[number2] !== null;
    catchUp();
    return isSet ? chunk.texts[number2]! : NOTHING;
  }

  intern(text: Bytes): u32 {
    const hash = hashOf(text);
    using numbers = this.numbers.lock();
    const number = numbers.unsynchronizedValue.find(hash, number => {
      return isSame(this.bytes(number), text);
    });
    if (number !== null) return number;
    const numbersNumber = numbers.unsynchronizedValue.occupied >>> 0;
    const to = this.textCell(numbersNumber);
    const given = kept(text);
    let isSet = false;
    const turn = beginOnce(addressOfElement(to, 0));
    try {
      if (to[0] === null) {
        to[0] = given;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    numbers.unsynchronizedValue.insert(hash, numbersNumber);
    return numbersNumber;
  }
}

/**
 * A list that can grow while its elements are borrowed. Each chunk has twice the capacity of the previous one, so
 * reaching an element only walks a few chunks.
 */
class Chunk implements Value {
  readonly nextAt: Inline<Lasting<(Pinned<Chunk> | null)[]>, 1>;

  get next(): Pinned<Chunk> | null {
    return this.nextAt[0];
  }

  set next(x: Pinned<Chunk> | null) {
    this.nextAt[0] = x;
  }

  constructor(
    readonly texts: Lasting<(Bytes | null)[]>,
    next: Pinned<Chunk> | null,
  ) {
    this.nextAt = [next];
  }

  static withCapacity(room: usize): Chunk {
    const all = pinned(new Vec<Bytes | null>());
    all.reserve(room);
    for (let i = 0; i < room; i++) all.push(null);
    return new Chunk(all.all(), null);
  }

  static default(): Chunk {
    return Chunk.withCapacity(64);
  }
}

/**
 * The atoms of a file that has its own atoms. It behaves like an interner that has already seen the file's texts. Any
 * other text interned through it is numbered from `FIRST_ATOM_NOT_IN_FILE` up.
 */
export class FileAtoms implements Value {
  constructor(
    readonly names: Pinned<Names>,
    readonly source: Bytes,
  ) {}

  intern(text: Bytes): SemaAtom {
    const atom = this.names.find(text, this.source);
    if (!(atom instanceof ThrownOptionU32)) return atom;
    if (atom instanceof ThrownOptionU32 && atom.error !== null) return atom.error;
    return (FIRST_ATOM_NOT_IN_FILE + this.names.late.intern(text)) >>> 0;
  }

  find(text: Bytes): SemaAtom | null {
    const result = this.names.find(text, this.source);
    if (result instanceof ThrownOptionU32) return null;
    return result;
  }

  bytes(atom: SemaAtom): Bytes {
    return this.names.bytes(atom, this.source);
  }

  forCurrentThread(): Intern {
    return new FileAtomsAsIntern(boxed(this));
  }

  ownTexts(): OwnTexts {
    "use inline";
    return OwnTexts.new(this.names.spans.all(), this.source);
  }
}

function noInternerIntern(given: Bytes): SemaAtom {
  return ATOM_NONE;
}

function noInternerFind(given: Bytes): SemaAtom | null {
  return null;
}

function noInternerBytes(given: SemaAtom): Bytes {
  return NOTHING;
}

function noInternerNumber(): u64 {
  return 0n;
}

function noInternerForCurrentThread(): Intern {
  return new NoInternerAsIntern();
}

class ThrownBoxLongs {
  constructor(readonly error: Lasting<Long[]>) {}
}

class ThrownBoxU64s2AndU32AndTokenTs {
  constructor(readonly error: Lasting<[[u64, u64], u32, TokenT][]>) {}
}

class ThrownOptionU32 implements Value {
  constructor(readonly error: u32 | null) {}
}
