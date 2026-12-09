// What functions that are to be short have in common is there once, and they call it.
import type { Bytes } from "../../rust/bytes.ts";
import { Emitted, IN_PART, Part } from "./emit.ts";
import { Base } from "./machine.ts";

/** Of what an instruction has become: the size in the lowest byte, then this. */
export const enum Unit {
  Plain = 0,
  /** What it belongs to jumps where it calls. */
  Call = 0x100,
  /** It can only be part of what ends a function. */
  Closing = 0x200,
  Last = 0x300,
  Jump = 0x400,
  Stays = 0x500,
  Kind = 0x700,
  /** A jump may lead there. */
  Goal = 0x800,
  /** Times where it says that its address is counted from the stack pointer, or zero. */
  Stack = 0x1000,
}

const MOST_UNITS = 14;
const LEAST_BYTES = 7;
const LEAST_TIMES = 3;
const CALL = 5;
const mixed = (hash: i32, more: int, by: i32): i32 => Math.imul((hash ^ more) | 0, by) ^ (hash >>> 15);

/** The units of one function. */
class Units {
  readonly at: Int32Array;
  readonly firstFix: Int32Array;
  private readonly one: Int32Array;
  private readonly other: Int32Array;

  constructor(readonly of: Emitted) {
    const { marks, bytes, fixes } = of;
    this.at = new Int32Array(marks.length + 1);
    this.firstFix = new Int32Array(marks.length + 1);
    this.one = new Int32Array(marks.length);
    this.other = new Int32Array(marks.length);
    for (let k = 0, fix = 0; k < marks.length; k++) {
      const [from, to] = [this.at[k], this.at[k] + (marks[k] & 255)];
      let [x, y]: [i32, i32] = [1, 2];
      for (let n = from; n < to; n++) [x, y] = [mixed(x, bytes[n], 0x01000193), mixed(y, bytes[n], 0x2c1b3c6d)];
      for (; fix < fixes.length && fixes[fix] < to; fix += 4)
        for (let n = 1; n < 4; n++) [x, y] = [mixed(x, fixes[fix + n], 0x01000193), mixed(y, fixes[fix + n], 0x2c1b3c6d)];
      this.one[k] = x;
      this.other[k] = y;
      this.at[k + 1] = to;
      this.firstFix[k + 1] = fix;
    }
  }

  /** The runs that begin with the unit, the shortest first, as long as `visit` wants more. `isWhole`: it could be there once. */
  eachRun(from: int, visit: (until: int, one: i32, other: i32, isWhole: boolean) => boolean): void {
    "use inline";
    const marks = this.of.marks;
    let [x, y, closes]: [i32, i32, boolean] = [3, 4, false];
    for (let k = from; k < marks.length && k < from + MOST_UNITS; k++) {
      const kind = marks[k] & Unit.Kind;
      if (kind >= Unit.Jump || (k > from && (marks[k] & Unit.Goal) !== 0)) return;
      [x, y] = [mixed(x, this.one[k], 0x297a2d39), mixed(y, this.other[k], 0x1b873593)];
      closes ||= kind === Unit.Closing;
      const isWhole = this.at[k + 1] - this.at[from] >= LEAST_BYTES && (!closes || kind === Unit.Last);
      if (!visit(k + 1, x, y, isWhole) || kind === Unit.Call || kind === Unit.Last) return;
    }
  }

  isLike(from: int, until: int, it: Piece): boolean {
    const [mine, model] = [this.of, it.model];
    const [at, size, fix, fixes] = [
      this.at[from],
      this.at[until] - this.at[from],
      this.firstFix[from],
      this.firstFix[until] - this.firstFix[from],
    ];
    if (size !== it.size || fixes !== it.fixes) return false;
    for (let n = 0; n < size; n++) if (mine.bytes[at + n] !== model.bytes[it.at + n]) return false;
    for (let n = 0; n < fixes; n++)
      if (mine.fixes[fix + n] - ((n & 3) === 0 ? at : 0) !== model.fixes[it.fix + n] - ((n & 3) === 0 ? it.at : 0)) return false;
    return true;
  }
}

class Piece {
  constructor(
    /** Where it has been found first. */
    readonly model: Emitted,
    readonly at: int,
    readonly size: int,
    readonly fix: int,
    readonly fixes: int,
    /** Among all pieces. */
    readonly place: i32,
  ) {}
}

const keyOf = (one: i32, other: i32): int => (one >>> 0) * 0x8000 + (other & 0x7fff);

class Outliner {
  /** By hash, about how often there is such a run. */
  private readonly times: Gc<Uint8Array>;
  private readonly pieces = new Map<int, Piece>();
  private readonly bytes: Gc<u8[]> = [];
  private readonly fixes: Gc<i32[]> = [];

  constructor(
    units: int,
    private readonly symbol: u32,
  ) {
    this.times = new Uint8Array(1 << Math.min(35 - Math.clz32(units), 28));
  }

  count(it: Units): void {
    const [times, mask] = [this.times, this.times.length - 1];
    for (let k = 0; k < it.of.marks.length; k++)
      it.eachRun(k, (_, one) => {
        if (times[one & mask] < 255) times[one & mask]++;
        return true;
      });
  }

  /** The runs that save most, the last first: the first unit, that behind the last, the key. `known`: how often each has been chosen. */
  choose(it: Units, known: Map<int, i32> | null): int[] {
    const count = it.of.marks.length;
    const [saved, begins] = [new Float64Array(count + 1), new Int32Array(count + 1)];
    const [ones, others] = [new Int32Array(count + 1), new Int32Array(count + 1)];
    begins.fill(-1);
    for (let k = 0; k < count; k++) {
      if (saved[k] >= saved[k + 1]) [saved[k + 1], begins[k + 1]] = [saved[k], -1];
      it.eachRun(k, (until, one, other, isWhole) => {
        const guess = this.times[one & (this.times.length - 1)];
        if (guess < LEAST_TIMES) return false;
        const times = !isWhole ? 0 : known === null ? guess : (known.get(keyOf(one, other)) ?? 0);
        const size = it.at[until] - it.at[k];
        const all = times < 2 ? 0 : saved[k] + size - CALL - (size + 1) / times;
        if (all > saved[until]) [saved[until], begins[until], ones[until], others[until]] = [all, k, one, other];
        return true;
      });
    }
    const runs: int[] = [];
    for (let k = count; k > 0; k = begins[k] < 0 ? k - 1 : begins[k])
      if (begins[k] >= 0) runs.push(begins[k], k, keyOf(ones[k], others[k]));
    return runs;
  }

  tally(all: Emitted[], known: Map<int, i32> | null): Map<int, i32> {
    const chosen = new Map<int, i32>();
    for (const code of all) {
      const runs = this.choose(new Units(code), known);
      for (let n = 2; n < runs.length; n += 3) chosen.set(runs[n], (chosen.get(runs[n]) ?? 0) + 1);
    }
    return chosen;
  }

  /** The address to return to lies on the stack meanwhile. */
  private addPiece(it: Units, from: int, until: int): Piece {
    const [code, out] = [it.of, this.bytes];
    const [at, fix] = [it.at[from], it.firstFix[from]];
    const piece = new Piece(code, at, it.at[until] - at, fix, it.firstFix[until] - fix, out.length);
    const last = code.marks[until - 1] & Unit.Kind;
    for (let k = from; k < until; k++) {
      const by = out.length - it.at[k];
      for (let n = it.firstFix[k]; n < it.firstFix[k + 1]; n += 4)
        this.fixes.push(code.fixes[n] + by, code.fixes[n + 1], code.fixes[n + 2], code.fixes[n + 3]);
      const mode = last === Unit.Last || code.marks[k] < Unit.Stack ? -1 : it.at[k] + (code.marks[k] >> 12);
      for (let n = it.at[k]; n < it.at[k + 1]; n++) {
        if (n !== mode) {
          out.push(code.bytes[n]);
          continue;
        }
        const size = code.bytes[n] >> 6 === 2 ? 4 : code.bytes[n] >> 6;
        let distance = size === 1 ? (code.bytes[n + 2] << 24) >> 24 : 0;
        for (let b = 0; size === 4 && b < 4; b++) distance |= code.bytes[n + 2 + b] << (b * 8);
        distance += 8;
        const isNear = distance >= -128 && distance < 128;
        out.push((code.bytes[n] & 63) | (isNear ? 0x40 : 0x80), code.bytes[n + 1]);
        for (let b = 0; b < (isNear ? 1 : 4); b++) out.push((distance >> (b * 8)) & 255);
        n += 1 + size;
      }
    }
    if (last === Unit.Call) out[out.length - CALL] = 0xe9;
    else if (last !== Unit.Last) out.push(0xc3);
    return piece;
  }

  rewrite(code: Emitted, known: Map<int, i32>): Emitted {
    const [it, marks] = [new Units(code), code.marks];
    const runs = this.choose(it, known);
    // By unit: its size from now on, the place of the piece that it goes to, or the unit that it jumps to.
    const [sizes, goals] = [new Int32Array(marks.length), new Int32Array(marks.length)];
    const unitAt = new Int32Array(code.pool + 1);
    const isGone = new Uint8Array(marks.length);
    for (let k = marks.length; k >= 0; k--) unitAt[it.at[k]] = k;
    for (let k = 0; k < marks.length; k++) {
      sizes[k] = marks[k] & 255;
      if ((marks[k] & Unit.Kind) !== Unit.Jump) continue;
      const end = it.at[k + 1];
      let distance = (code.bytes[end - 1] << 24) >> 24;
      for (let n = 2; sizes[k] > 2 && n <= 4; n++) distance = (distance << 8) | code.bytes[end - n];
      goals[k] = unitAt[end + distance];
      sizes[k] = 2;
    }
    for (let n = 0; n < runs.length; n += 3) {
      const [from, until, key] = [runs[n], runs[n + 1], runs[n + 2]];
      if (!this.pieces.has(key)) this.pieces.set(key, this.addPiece(it, from, until));
      if (!it.isLike(from, until, this.pieces.get(key)!)) continue;
      sizes.fill(0, from, until);
      isGone.fill(1, from, until);
      sizes[from] = CALL;
      goals[from] = this.pieces.get(key)!.place;
      isGone[from] = (marks[until - 1] & Unit.Kind) === Unit.Last ? 0xe9 : 0xe8;
    }
    const isAlways = (k: int): boolean => (code.bytes[it.at[k]] | 2) === 0xeb;
    const now = new Int32Array(marks.length + 1);
    for (let grows = true; grows;) {
      grows = false;
      for (let k = 0; k < marks.length; k++) now[k + 1] = now[k] + sizes[k];
      for (let k = 0; k < marks.length; k++) {
        const distance = (marks[k] & Unit.Kind) === Unit.Jump && sizes[k] === 2 ? now[goals[k]] - now[k + 1] : 0;
        if (distance >= -128 && distance < 128) continue;
        sizes[k] = isAlways(k) ? 5 : 6;
        grows = true;
      }
    }
    const end = now[marks.length];
    const bytes: Bytes = new Uint8Array(end + code.bytes.length - code.pool);
    const fixes: Gc<i32[]> = [];
    const keep = (n: int, by: int): void => {
      const [base, symbol] = [code.fixes[n + 1], code.fixes[n + 2]];
      fixes.push(code.fixes[n] + by, base, base === IN_PART + Part.Hot ? now[unitAt[symbol]] : symbol, code.fixes[n + 3]);
    };
    for (let k = 0; k < marks.length; k++) {
      let at = now[k];
      if (isGone[k] > 1) {
        bytes[at] = isGone[k];
        fixes.push(at + 1, Base.Symbol, this.symbol, goals[k] - 4);
      } else if ((marks[k] & Unit.Kind) === Unit.Jump) {
        const cc = code.bytes[it.at[k] + ((marks[k] & 255) === 6 ? 1 : 0)] & 15;
        if (sizes[k] === 6) bytes[at++] = 15;
        bytes[at++] = isAlways(k) ? (sizes[k] === 2 ? 0xeb : 0xe9) : (sizes[k] === 2 ? 0x70 : 0x80) | cc;
        for (let n = 0; at < now[k + 1]; n += 8) bytes[at++] = ((now[goals[k]] - now[k + 1]) >> n) & 255;
      } else if (isGone[k] === 0) {
        bytes.set(code.bytes.subarray(it.at[k], it.at[k + 1]), at);
        for (let n = it.firstFix[k]; n < it.firstFix[k + 1]; n += 4) keep(n, at - it.at[k]);
      }
    }
    bytes.set(code.bytes.subarray(code.pool), end);
    for (let n = it.firstFix[marks.length]; n < code.fixes.length; n += 4) keep(n, end - code.pool);
    return new Emitted(bytes, end, end, code.alignment, fixes, code.changes, code.pieces, new Uint16Array(0), [], code.numbers);
  }

  result(): Emitted {
    return new Emitted(new Uint8Array(this.bytes), this.bytes.length, this.bytes.length, 1, this.fixes, 0, new Uint8Array(0));
  }
}

/** Replaces those that are to be short. Returns what they have in common, which `symbol` is to stand for. */
export function outline(codes: Emitted[], symbol: u32): Emitted {
  const some = codes.filter(it => it.marks.length > 0);
  const outliner = new Outliner(
    some.reduce<int>((all, it) => all + it.marks.length, 1),
    symbol,
  );
  for (const it of some) outliner.count(new Units(it));
  const known = outliner.tally(some, outliner.tally(some, null));
  codes.forEach((it, k) => void (it.marks.length > 0 && (codes[k] = outliner.rewrite(it, known))));
  return outliner.result();
}
