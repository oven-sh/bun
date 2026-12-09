// What is known outside of a function. The tasks that optimize only read it.
import { i64, int, latin1, wrapI64 } from "dough";
import { bytesOf } from "../../rust/bytes.ts";
import type { Wide } from "../../rust/wide.ts";
import {
  Arch,
  areaNear,
  areaOf,
  BYTES_OF_PROGRAM,
  CONSTANTS,
  FIXED,
  G_COLD,
  G_CONSTANT,
  G_DEFINED,
  G_FUNC,
  G_PURE,
  G_READ_ONLY,
  G_STRICT,
  G_WEAK,
  Link,
  linkName,
  LSE,
  linkPiece,
  named,
} from "../all.ts";
import { FEATURES_OPAQUE, FIRST_PATH, SLOTS, WORDS_OF_PATTERN } from "../all.ts";
import { standingOf, Stands } from "./holes.ts";
import { Fl, Op, Ty } from "./ir.ts";
import { InLanes, lanesOf, opOf } from "./patterns.ts";
import type { Summary } from "./summary.ts";

export const enum Feature {
  Avx = 1,
  Avx2 = 2,
  Bmi = 4,
  Bmi2 = 8,
  Lzcnt = 16,
  Avx512 = 32,
  Sse4 = 64,
  Popcnt = 128,
  Prefetchw = 256,
  Avx512bw = 512,
  Avx512dq = 1024,
  Arm64 = 2048,
  /** Of arm64: one instruction changes memory at once. */
  Lse = 4096,
  /** Callers do not look into it. */
  Opaque = 8192,
}
const FEATURES = ["avx", "avx2", "bmi", "bmi2", "lzcnt", "avx512vl", "sse4.2", "popcnt", "prfchw", "avx512bw", "avx512dq"];

/** What a function of the C library does with memory. */
export const enum Library {
  Unknown,
  Nothing,
  /** It only reads what its arguments point to, and keeps none of them. */
  Reads,
  Memcpy,
  Memmove,
  Memset,
  Memcmp,
  /** What it returns is new. */
  Allocates,
  /** It has to be called, but the program does not see what it writes. */
  Unseen,
}
const LIBRARY: [Library, string][] = [
  [
    Library.Nothing,
    "sin cos tan asin acos atan atan2 sinh cosh tanh asinh acosh atanh exp exp2 expm1 log log2 log10 log1p pow fmod cbrt hypot" +
      " sqrt round fma fmin fmax",
  ],
  [Library.Reads, "strlen strcmp strncmp bcmp strnlen"],
  [Library.Memcpy, "memcpy"],
  [Library.Memmove, "memmove"],
  [Library.Memset, "memset"],
  [Library.Memcmp, "memcmp"],
  [Library.Allocates, "malloc calloc aligned_alloc"],
];

/** An instruction can name the place by the symbol, and it keeps its distance from the other. */
export function isBeside(g: u32, one: i64, other: i64): boolean {
  return g === 0 ? areaNear(one) === areaNear(other) : other > -0x1000000n && other < 0x10000000n;
}

const OF_FLOATS = new Set<string>(
  "clearexcept getenv getexceptflag getround holdexcept raiseexcept setenv setexceptflag setround testexcept updateenv enableexcept disableexcept"
    .split(" ")
    .map(it => "fe" + it),
);

export class World {
  /** By pattern: the first that is the same, and the operation that it stands for. */
  readonly samePattern: u32[] = [];
  readonly opOfPattern: Op[] = [];
  /** By pattern: for up to 32 bytes, for 64, and for 64 out of 32. */
  readonly lanesOfPattern: (InLanes | null)[] = [];
  /** By pattern: it begins with a move of its first operand into a mask register. */
  readonly takesMask: boolean[] = [];
  /** By pattern: it multiplies two operands and adds the third. */
  readonly fuses: boolean[] = [];
  /** By pattern: the last mask register that it may change, not counting the move, if one instruction follows that goes by it. */
  readonly lastMask: u8[] = [];
  /** Some processors wait for what was in the register of the result, though it does not matter. */
  readonly awaitsResult: boolean[] = [];
  /** The type of the first lane, if that is all that the first lane of the result comes from. */
  readonly firstOfPattern: Ty[] = [];
  /** By symbol. */
  readonly library: Library[] = [];
  readonly stands: u16[] = [];
  /** A place in the context, which stencils have in r13, and the numbers that lie there while they run. */
  readonly always: i64[] = [];
  /** See tags.ts */
  clothsKeepTags = false;
  /** By symbol: whether the function reads, writes, returns, as flags of a call. */
  readonly effects: u16[] = [];
  /** By symbol: the registers that the function changes, if it has been compiled. */
  readonly clobbers: int[] = [];
  /** By symbol: what can take the place of a call. */
  readonly finished: (Summary | null)[] = [];
  /** By symbol: nothing else leads to the function. */
  readonly isCalledOnce: boolean[] = [];
  readonly isCalledWidely: boolean[] = [];
  /** By symbol: where the counters of the function begin, or -1. Without `counts`, it is to count. */
  readonly firstCounter: i32[] = [];
  /** It counts what runs, or goes by that. */
  isTrained = false;
  /** The symbols of which the rest of the source may tell more. */
  readonly open: u32[] = [];
  counts: Gc<Float64Array> | null = null;
  /** From which count on a place is hot. */
  hot: number = Infinity;
  hottest: number = Infinity;
  private readonly patterns = new Map<string, u32>();
  private readonly functions = new Map<string, Library>();
  private readonly features: Wide[] = FEATURES.map(it => named(bytesOf(it), Arch.X64));
  memcpy: u32 = 0;
  memset: u32 = 0;
  /** See both.ts. Zero if functions are there once. */
  answer: u32 = 0;
  isAllShort = false;
  /** To find out who relies on what has not been set. */
  spoils = false;
  readonly isArm64: boolean;

  constructor(
    readonly link: Link,
    setsErrno: boolean,
    knowsLibrary: boolean,
    private readonly tellsTypesApart: boolean,
  ) {
    this.isArm64 = link.target === Arch.Arm64;
    for (const [what, names] of LIBRARY) {
      if (!knowsLibrary || (what === Library.Nothing && setsErrno)) continue;
      for (const name of names.split(" ")) this.functions.set(name, what);
    }
    for (const name of ["__tls_get_addr", "__bun_cc_thread_local"]) this.functions.set(name, Library.Nothing);
  }

  featuresIn(all: Wide): u32 {
    let found = all.and(FEATURES_OPAQUE).isZero() ? 0 : Feature.Opaque;
    if (this.isArm64)
      return (
        (found |
          Feature.Arm64 |
          Feature.Sse4 |
          Feature.Lzcnt |
          Feature.Bmi |
          Feature.Popcnt |
          (all.and(LSE).isZero() ? 0 : Feature.Lse)) >>>
        0
      );
    this.features.forEach((it, i) => {
      if ((it.low & all.low) === it.low && (it.high & all.high) === it.high) found |= 1 << i;
    });
    return found >>> 0;
  }

  /** With what the front end has added. */
  catchUp(): void {
    const link = this.link;
    const words = link.patterns.words;
    for (let at = this.samePattern.length; at < words.length; at = this.samePattern.length) {
      const end = at + WORDS_OF_PATTERN + (words[at + 3] & 0xffff) + (words[at + 3] >>> 16);
      const text = latin1(link.patterns.texts.room.subarray(words[at], words[at + 1]));
      const key = text + words.slice(at + 2, end).join();
      if (!this.patterns.has(key)) this.patterns.set(key, at);
      const op = opOf(text, words[at + 2], words[at + 3], words[end - 1]);
      const reads = (name: string): boolean => text.includes(name + (op === Op.F2I ? "2" : " "));
      const first = op !== Op.F2I && !text.startsWith(" vf") ? Ty.Void : reads("sd") ? Ty.F64 : reads("ss") ? Ty.F32 : Ty.Void;
      let lastMask = text.includes(".") || text.includes("call") ? 7 : 0;
      for (let k = 7; k > lastMask; k--) if (text.includes(`%k${k}`)) lastMask = k;
      const onlyReads = text.split(";").length === 2 && text.split("%k").length === 3 && text.includes("{%k1}");
      for (let i = at; i < end; i++) {
        this.lanesOfPattern.push(null);
        this.lastMask.push(onlyReads ? 0 : lastMask);
        this.takesMask.push(text.startsWith(" kmov") && text.startsWith(" \xff\x01\0,%k1;", 6) && (words[at + 3] & 0xffff) === 1);
        this.awaitsResult.push(text.endsWith("{z}") && (text.includes("compress") || text.includes("expand")));
        this.firstOfPattern.push(first);
        this.fuses.push(text.startsWith(" vfmadd213s") && text.slice(12) === " \xff\x03\0,\xff\x02\0,\xff\0\0");
        this.samePattern.push(this.patterns.get(key)!);
        this.opOfPattern.push(op);
      }
      if (this.samePattern[at] !== at || op !== Op.Insn || first !== Ty.Void || this.isArm64) continue;
      const here = at;
      const between = (ty: Ty, from: Ty): InLanes | null => lanesOf(link, here, text, ty, from);
      this.lanesOfPattern[at] = between(Ty.V128, Ty.V128) ?? between(Ty.V256, Ty.V256) ?? between(Ty.V128, Ty.V256);
      this.lanesOfPattern[at + 1] = between(Ty.V512, Ty.V512) ?? between(Ty.V256, Ty.V512) ?? between(Ty.V128, Ty.V512);
      this.lanesOfPattern[at + 2] = between(Ty.V512, Ty.V256);
    }
    for (const g of this.open.splice(0)) {
      if (link.syms[g].body !== 0 && this.library[g] !== Library.Unseen) this.library[g] = Library.Unknown;
      this.effects[g] = this.effectsOf(g);
    }
    for (let g = this.library.length; g < link.syms.length; g++) {
      const isElsewhere = (link.syms[g].fl & G_FUNC) !== 0 && link.syms[g].body === 0;
      const name = latin1(linkName(link, g));
      this.library.push(
        name.startsWith("__unseen") ? Library.Unseen : isElsewhere ? (this.functions.get(name) ?? Library.Unknown) : Library.Unknown,
      );
      if (isElsewhere && OF_FLOATS.has(latin1(linkName(link, g)))) link.syms[g].fl = (link.syms[g].fl | G_STRICT) >>> 0;
      this.stands.push(standingOf(latin1(linkName(link, g))));
      if (latin1(linkName(link, g)) === "__always") for (let at = 0; at < link.syms[g].size; at += 8) this.always.push(this.wordAt(g, at));
      this.clothsKeepTags ||= this.stands[g] === Stands.ForBare + 4;
      this.effects.push(this.effectsOf(g));
      this.clobbers.push(-1);
      this.finished.push(null);
      this.isCalledOnce.push(false);
      this.isCalledWidely.push(false);
      this.firstCounter.push(-1);
    }
  }

  /** All that only holds of what has just been compiled */
  forget(g: u32): void {
    this.clobbers[g] = -1;
    this.finished[g] = null;
    this.isCalledOnce[g] = this.isCalledWidely[g] = false;
  }

  private effectsOf(g: u32): u16 {
    const [what, fl] = [this.library[g], this.link.syms[g].fl];
    if (this.stands[g] >> 8 === Stands.ForListed >> 8 || this.stands[g] >> 8 === Stands.ForNever >> 8) return 0;
    if (this.stands[g] >> 8 === Stands.ForSeldom >> 8) return Fl.Stays;
    if (what === Library.Unseen) return Fl.Reads | Fl.Stays;
    const reads = what === Library.Reads || what === Library.Memcmp || (fl & G_PURE) !== 0;
    return (what === Library.Nothing ? 0 : reads ? Fl.Reads : Fl.Reads | Fl.Writes) | ((fl & G_COLD) !== 0 ? Fl.Cold : 0);
  }

  mayBeNull(g: u32): boolean {
    return (this.link.syms[g].fl & (G_WEAK | G_DEFINED)) === G_WEAK;
  }

  isReadOnly(g: u32, offset: i64): boolean {
    if (g !== 0) return (this.link.syms[g].fl & G_READ_ONLY) !== 0;
    if (offset < 0n || offset >= i64(BYTES_OF_PROGRAM)) return false;
    return areaOf(int(offset)) <= FIXED || areaOf(int(offset)) === SLOTS;
  }

  holds(g: u32, offset: i64, size: int): boolean {
    return g === 0 || (offset >= 0n && offset + i64(size) <= i64(this.link.syms[g].size) && (this.link.syms[g].fl & G_DEFINED) !== 0);
  }

  /** Of what is constant and holds no address. */
  byteAt(g: u32, offset: i64): int {
    const s = this.link.syms[g];
    if (g !== 0 && ((s.fl & G_CONSTANT) === 0 || offset < 0n || offset >= i64(s.size))) return -1;
    if (g === 0 && (offset < 0n || offset >= i64(BYTES_OF_PROGRAM) || areaOf(int(offset)) > CONSTANTS)) return -1;
    const at = int(s.addr - this.link.base) + int(offset);
    const piece = linkPiece(this.link, at);
    if (piece === null && this.link.memory !== null) return this.link.memory.byteAt(at);
    return piece === null || at - piece.at >= piece.bytes.length ? 0 : piece.bytes.room[at - piece.at];
  }

  private wordAt(g: u32, offset: int): i64 {
    let all: i64 = 0n;
    for (let k = 7; k >= 0; k--) all = wrapI64(all << 8n) | i64(this.byteAt(g, i64(offset + k)));
    return all;
  }

  /** By the types through which memory is accessed. */
  mayBeSame(one: u32, other: u32): boolean {
    if (one === other || one === 0 || other === 0 || !this.tellsTypesApart) return true;
    const paths = this.link.paths;
    if (one < FIRST_PATH || other < FIRST_PATH)
      return (one < FIRST_PATH ? one : paths[one][3]) === (other < FIRST_PATH ? other : paths[other][3]);
    return paths[one][3] === paths[other][3] && (this.isPartOf(one, other) || this.isPartOf(other, one));
  }

  private isPartOf(whole: u32, part: u32): boolean {
    const paths = this.link.paths;
    let [shape, offset] = [0, 0];
    for (let at = part; at !== 0; at = paths[at][0]) {
      shape = paths[at][1];
      offset += paths[at][2];
    }
    for (let at = whole; at !== 0; at = paths[at][0]) {
      offset -= paths[at][2];
      if (paths[at][1] === shape && offset === 0) return true;
    }
    return false;
  }
}
