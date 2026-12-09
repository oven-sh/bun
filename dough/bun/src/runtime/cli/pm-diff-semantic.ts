"use on demand";
import { Buf, orderOfBytes, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isAsciiAlphanumeric, isAsciiBlank, isSame, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Vec, filled, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray } from "dough";
import { immutableCountChar, indexOfAny } from "../../bun-core/string/immutable.ts";
import { vecU8CmpOrd } from "../../common/answers.ts";
import { ThrownUsizeAndUsize } from "../../common/records.ts";
import { placeOf, put } from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet } from "../../model/alloc/collections/btree/set.ts";
import { Lines, type PmDiffCommandThreads, threadsJoin_VecPmDiffSemanticOpPmDiffSemanticSideAndPmDi3i7fid } from "./pm-diff-command.ts";
import { type MapPoint, type Normalized, sameProgram } from "./pm-diff-normalize.ts";
import { Hunk, diffLines } from "../../text-diff/index.ts";

export const enum Operation {
  Equal,
  Delete,
  Insert,
}

/** One displayed line. Numbers are 1-based and real (they index the original files). */
export class Op implements Value {
  constructor(
    readonly kind: Operation,
    readonly oldNo: usize,
    readonly newNo: usize,
    readonly text: Bytes,
    /** An unchanged line whose canonical form nevertheless changed (it moved into or out of dead code). */
    readonly affected: boolean,
    /**
     * A line of closing brackets directly below the `+` lines that it was added with. It is shown
     * as an unchanged line, but it is not part of the old side.
     */
    readonly cameAlong: boolean,
  ) {}
}

export class Projection implements Value {
  constructor(
    readonly ops: Pinned<Vec<Op>>,
    /** Textually different lines that were folded away as equivalent. */
    readonly hidden: usize,
  ) {}

  /**
   * Checks all folded lines at once: the old side that the diff shows, which is `old` with the
   * folded lines in `new`'s text, has to be the same program as `old`.
   */
  holds(path: Bytes, old: Bytes, new_: Bytes, sameKey: boolean): boolean {
    const shown = pinned(new Buf(old.length));
    const removed = pinned(new Vec<u32>());
    const all = this.ops.all();
    let count = 0;
    for (const line of all) {
      if (!(line.kind !== Operation.Insert && !line.cameAlong)) continue;
      const i = count++;
      if ((line.kind as Operation) === Operation.Delete) removed.push(i >>> 0);
      shown.add(line.text);
      shown.push(10);
    }
    if (isSame(shown.bytes(), new_)) return sameKey;
    return isSame(shown.bytes(), old) || sameProgram(path, old, shown.bytes(), removed.all());
  }
}

/** A plain line diff as `Op`s — the skeleton every view starts from. */
export function lineOps(old: Bytes, new_: Bytes): Vec<Op> {
  const hunks = pinned(diffLines(old, new_));
  const lines = (text: Bytes): usize => immutableCountChar(text, 10) + 1;
  const all = hunks.all();
  let sum: usize = 0;
  for (const item of all) sum += lines(new_.subarray(item.bLo, item.bHi));
  const ops = pinned(roomy<Op>(lines(old) + sum));
  // A line is numbered by the position it occupies on each side; a side that did not advance keeps its last.
  let o: usize = 0;
  let n: usize = 0;
  let oa: usize = 0;
  const hunks2 = hunks.all();
  const hunks3: Lasting<Hunk[]> = [new Hunk(/* aLo */ old.length, /* aHi */ old.length, /* bLo */ new_.length, /* bHi */ new_.length)];
  const count = hunks2.length;
  const count2 = count + 1;
  for (let i = 0; i < count2; i++) {
    const h = i < count ? hunks2[i] : hunks3[i - count];
    const iterator: Pinned<Lines> = new Lines(old.subarray(oa, h.aLo));
    for (let line = iterator.next(); line !== null; line = iterator.next()) {
      o++;
      n++;
      ops.push(
        new Op(/* kind */ Operation.Equal, /* oldNo */ o, /* newNo */ n, /* text */ line, /* affected */ false, /* cameAlong */ false),
      );
    }
    const lines: Pinned<Lines> = new Lines(old.subarray(h.aLo, h.aHi));
    for (let line = lines.next(); line !== null; line = lines.next()) {
      o++;
      ops.push(
        new Op(/* kind */ Operation.Delete, /* oldNo */ o, /* newNo */ n, /* text */ line, /* affected */ false, /* cameAlong */ false),
      );
    }
    const iterator2: Pinned<Lines> = new Lines(new_.subarray(h.bLo, h.bHi));
    for (let line = iterator2.next(); line !== null; line = iterator2.next()) {
      n++;
      ops.push(
        new Op(/* kind */ Operation.Insert, /* oldNo */ o, /* newNo */ n, /* text */ line, /* affected */ false, /* cameAlong */ false),
      );
    }
    oa = h.aHi;
  }
  return ops.moved();
}

function imageCmp(self: Image, other: Image): int {
  return orderOf(self, other);
}

/** What the key says about the printed lines that an original line produced. */
const enum Image {
  None,
  Equal,
  /** At least one of them changed. */
  Changed,
}

export class Side implements Value {
  constructor(
    /** Per original line (0-based). */
    readonly images: Pinned<Vec<Image>>,
    /** The original columns that carry a mapping (token starts that survived), by line and sorted. */
    readonly mapped: Pinned<Vec<u32>>,
    /** Per original line and one more: where its part of `mapped` starts. */
    readonly firstMapped: Pinned<Vec<u32>>,
  ) {}

  /** `keyChanged` says per printed line whether the key diff marked it changed. */
  static new(original: Bytes, norm: Pinned<Normalized>, keyChanged: Pinned<Vec<boolean>>): Side {
    // Comments the printer kept (`/*!`, `@license`) are judged by the text skeleton, not the key: a changed
    // banner must not mark the statement mapped next to it.
    const iterator: Pinned<Lines> = new Lines(norm.text.bytes());
    let count = 0;
    for (let line = iterator.next(); line !== null; line = iterator.next()) {
      const i = count++;
      const t = trimAsciiStart(line);
      // Only `*`, `* …`, `*/` continue a block comment; `*name(`, `*[Symbol.x](`, `*#p(`, `*"k"(` are generators.
      const continuesBlock =
        startsWithText(t, "*") && (1 >= t.length || (1 < t.length && (t[1] === 32 || t[1] === 42 || t[1] === 47 || t[1] === 9)));
      if ((startsWithText(t, "/*") || startsWithText(t, "//") || continuesBlock) && i < keyChanged.length) keyChanged.room[i] = false;
    }
    const lines = immutableCountChar(original, 10) + 1;
    const images = pinned(vecOf(filled(lines, Image.None)));
    for (const m of norm.map.all()) {
      const at = m.origLine;
      if (at < images.length) {
        const at2 = m.genLine;
        const other = images.room[at];
        const pmDiffSemanticImage = at2 < keyChanged.length && !keyChanged.room[at2] ? Image.Equal : Image.Changed;
        images.room[at] = imageCmp(pmDiffSemanticImage, other) < 0 ? other : pmDiffSemanticImage;
      }
    }
    // A counting sort by line. `first_mapped[line + 1]` is where the next column of `line` goes.
    const onALine = (): Lasting<MapPoint[]> => {
      const mapPoints = norm.map.all();
      const vec = pinned(new Vec<MapPoint>());
      for (const mapPoint of mapPoints) {
        if (mapPoint.origLine >= lines) continue;
        vec.push(mapPoint);
      }
      return vec.all();
    };
    const firstMapped = pinned(vecOf(filled<u32>(lines + 2, 0)));
    for (const m of onALine()) {
      const at = m.origLine + 2;
      firstMapped.room[at] = (firstMapped.room[at] + 1) >>> 0;
    }
    const end = firstMapped.length;
    for (let line = 2; line < end; line++) firstMapped.room[line] = (firstMapped.room[line] + firstMapped.room[line - 1]) >>> 0;
    const mapped = pinned(vecOf<u32>(filled<u32>(firstMapped.room[lines + 1], 0)));
    for (const m of onALine()) {
      const at = m.origLine + 1;
      mapped.room[firstMapped.room[at]] = m.origCol;
      firstMapped.room[at] = (firstMapped.room[at] + 1) >>> 0;
    }
    if (firstMapped.length > 0) firstMapped.pop();
    const count2 = Math.max(firstMapped.length + 1 - 2, 0);
    for (let i = 0; i < count2; i++) {
      const from = firstMapped.room[i];
      const to = firstMapped.room[i + 1];
      sortPart(mapped.room, from, to, (x, y) => orderOf(x, y));
    }
    return new Side(images, mapped, firstMapped);
  }

  /** The line produced canonical output and none of it changed. */
  keyedEqual(line: usize): boolean {
    "use inline";
    return line < this.images.length && this.images.room[line] === Image.Equal;
  }

  noImage(line: usize): boolean {
    "use inline";
    return line >= this.images.length || this.images.room[line] === Image.None;
  }

  /** Some surviving token starts inside `[lo, hi)` on that line: the differing text is code the key vouched for. */
  mappedWithin(line: usize, lo: usize, hi: usize): boolean {
    const to = line + 2;
    if (!(line <= to && to <= this.firstMapped.length && to - line === 2)) return false;
    const from = this.firstMapped.room[line];
    const to2 = this.firstMapped.room[line + 1];
    const onLine = subarray(this.mapped.room, from, to2);
    const first = partitionPoint(onLine, 0, onLine.length, given => given < lo);
    return first < onLine.length && onLine[first] < hi;
  }
}

/** Only whitespace and grouping punctuation: a line the printer may add or drop without meaning anything. */
function trivial(text: Bytes): boolean {
  let found: boolean = true;
  for (const item of text) {
    let asciiBlank = isAsciiBlank(item);
    if (!asciiBlank) {
      switch (item) {
        case 40:
        case 41:
        case 123:
        case 125:
        case 91:
        case 93:
        case 59:
        case 44:
          asciiBlank = true;
          break;
        default:
          asciiBlank = false;
      }
    }
    if (!asciiBlank) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * For lines the key has no opinion on (directives, lone comments): equal once whitespace, semicolons and quote
 * style are ignored.
 */
function loose(text: Bytes): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const item of text) {
    if (!(!isAsciiBlank(item) && item !== ch(";"))) continue;
    all.push(item === ch("'") ? ch('"') : item);
  }
  return all.moved();
}

function changedLines(a: Bytes, b: Bytes): [Pinned<Vec<boolean>>, Pinned<Vec<boolean>>] {
  const count = (t: Bytes): usize => {
    if (t.length === 0) return 0;
    return immutableCountChar(t, 10) + bitOf(!endsWithText(t, "\n"));
  };
  const ca = pinned(vecOf<boolean>(filled<boolean>(count(a), false)));
  const cb = pinned(vecOf<boolean>(filled<boolean>(count(b), false)));
  let la: usize = 0;
  let lb: usize = 0;
  let oa: usize = 0;
  let ob: usize = 0;
  for (const h of diffLines(a, b).all()) {
    const more = count(a.subarray(oa, h.aLo));
    la += more;
    const more2 = count(b.subarray(ob, h.bLo));
    lb += more2;
    const to = la + count(a.subarray(h.aLo, h.aHi));
    for (let i = la; i < to; i++) ca.room[i] = true;
    const to2 = lb + count(b.subarray(h.bLo, h.bHi));
    for (let i = lb; i < to2; i++) cb.room[i] = true;
    const more3 = count(a.subarray(h.aLo, h.aHi));
    la += more3;
    const more4 = count(b.subarray(h.bLo, h.bHi));
    lb += more4;
    oa = h.aHi;
    ob = h.bHi;
  }
  return [ca, cb];
}

function widen(text: Bytes, given: [usize, usize]): [usize, usize] {
  let lo: usize = given[0];
  let hi: usize = given[1];
  const ident = (b: u8): boolean => isAsciiAlphanumeric(b) || b === ch("_") || b === ch("$") || (b & 128) !== 0;
  while (lo > 0 && ident(text[lo - 1])) {
    if (!(lo < text.length && ident(text[lo]))) break;
    lo--;
  }
  while (hi < text.length && ident(text[hi]) && hi > 0 && ident(text[hi - 1])) hi++;
  return [lo, hi];
}

/** The differing byte span of `a` against `b` (common prefix/suffix removed). */
function span(a: Bytes, b: Bytes): [usize, usize] {
  const count = Math.min(a.length, b.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = a[i];
    const y = b[i];
    if (item !== y) break;
    count2++;
  }
  const maxSuffix = Math.min(a.length, b.length) - count2;
  const count3 = Math.min(a.length, b.length);
  const count4 = Math.min(count3, maxSuffix);
  let count5 = 0;
  for (let i = 0; i < count4; i++) {
    const item = a[a.length - 1 - i];
    const y = b[b.length - 1 - i];
    if (item !== y) break;
    count5++;
  }
  return [count2, a.length - count5];
}

/** Also returns the plain line diff, with nothing folded away. */
export function project(
  old: Bytes,
  new_: Bytes,
  keyOld: Pinned<Normalized>,
  keyNew: Pinned<Normalized>,
  threads: PmDiffCommandThreads,
): [Projection, Pinned<Vec<Op>>] {
  const ops2 = threadsJoin_VecPmDiffSemanticOpPmDiffSemanticSideAndPmDi3i7fid(
    threads,
    old.length + new_.length,
    () => lineOps(old, new_),
    () => {
      const [kco, kcn]: [Pinned<Vec<boolean>>, Pinned<Vec<boolean>>] = changedLines(keyOld.text.bytes(), keyNew.text.bytes());
      return [Side.new(old, keyOld, kco), Side.new(new_, keyNew, kcn)];
    },
  );
  const raw = ops2[0];
  const so = ops2[1][0];
  const sn = ops2[1][1];
  const ops = pinned(roomy<Op>(raw.length));
  let hidden: usize = 0;
  let i: usize = 0;
  while (i < raw.length) {
    if (raw.room[i].kind === Operation.Equal) {
      const op = raw.room[i];
      // Same text on both sides but only one side produced code from it: it went dead, or came alive.
      const affected = !trivial(op.text) && so.noImage(op.oldNo - 1) !== sn.noImage(op.newNo - 1);
      ops.push(new Op(op.kind, op.oldNo, op.newNo, op.text, affected, op.cameAlong));
      i++;
      continue;
    }
    const start = i;
    while (i < raw.length && raw.room[i].kind !== Operation.Equal) i++;
    const run = subarray(raw.room, start, i);
    const dels = pinned(new Vec<Op>());
    for (const item of run) {
      if (item.kind !== Operation.Delete) continue;
      dels.push(item);
    }
    const ins = pinned(new Vec<Op>());
    for (const item of run) {
      if (item.kind !== Operation.Insert) continue;
      ins.push(item);
    }
    // A line may fold away when the key vouches for it, it is only punctuation, or (having no image at all —
    // a directive, a lone comment) it loosely equals an image-less line on the other side.
    const delsOps = dels.all();
    const all = pinned(new Vec<Pinned<Buf>>());
    for (const delsOp of delsOps) {
      if (!(so.noImage(delsOp.oldNo - 1) && !trivial(delsOp.text))) continue;
      all.push(loose(delsOp.text));
    }
    sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    all.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const set = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), all.length));
    for (const it of all.all()) {
      const end = set.all.length;
      put<Pinned<Buf>>(set.all, [end, 0], it);
    }
    const insOps = ins.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const insOp of insOps) {
      if (!(sn.noImage(insOp.newNo - 1) && !trivial(insOp.text))) continue;
      vec.push(loose(insOp.text));
    }
    sortPart(vec.room, 0, vec.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    vec.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const set2 = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), vec.length));
    for (const it of vec.all()) {
      const end = set2.all.length;
      put<Pinned<Buf>>(set2.all, [end, 0], it);
    }
    const ok = (side: Side, line: usize, text: Bytes, others: Pinned<BTreeSet<Pinned<Buf>>>): boolean => {
      if (side.noImage(line)) {
        if (trivial(text)) return true;
        const value = pinned(loose(text));
        return !(placeOf<Pinned<Buf>>(others.all.all(), value, vecU8CmpOrd) instanceof ThrownUsizeAndUsize);
      }
      return side.keyedEqual(line);
    };
    if (dels.length === ins.length) {
      // Line against line: beyond both being vouched for, the differing span itself must be code the key saw
      // (or whitespace) — otherwise it is a type annotation or inline comment riding on an unchanged statement.
      // Kept pairs stay adjacent (`-` then `+`); hidden ones become the new side's line as context, in place.
      const keepD = pinned(new Vec<Op>());
      const keepN = pinned(new Vec<Op>());
      const flush = (ops: Pinned<Vec<Op>>, keepD: Pinned<Vec<Op>>, keepN: Pinned<Vec<Op>>): void => {
        ops.add(keepD.all());
        keepD.length = 0;
        ops.add(keepN.all());
        keepN.length = 0;
      };
      const delsOps = dels.all();
      const insOps = ins.all();
      const count = Math.min(delsOps.length, insOps.length);
      for (let i2 = 0; i2 < count; i2++) {
        const d = delsOps[i2];
        const n = insOps[i2];
        const dl = d.oldNo - 1;
        const nl = n.newNo - 1;
        let hide: boolean = ok(so, dl, d.text, set2) && ok(sn, nl, n.text, set);
        if (hide && !so.noImage(dl) && !sn.noImage(nl)) {
          // Out to token edges, so a renamed identifier is judged by its own mapping (`utils` → `utils$1`).
          const [dlo, dhi]: [usize, usize] = widen(d.text, span(d.text, n.text));
          const [nlo, nhi]: [usize, usize] = widen(n.text, span(n.text, d.text));
          // A differing span of only whitespace / grouping punctuation is layout, whichever side it is on.
          const ws = (t: Bytes, lo: usize, hi: usize): boolean => trivial(t.subarray(lo, hi));
          hide = (ws(d.text, dlo, dhi) || so.mappedWithin(dl, dlo, dhi)) && (ws(n.text, nlo, nhi) || sn.mappedWithin(nl, nlo, nhi));
        }
        if (hide) {
          const more = bitOf(!trivial(d.text));
          hidden += more;
          flush(ops, keepD, keepN);
          ops.push(new Op(/* kind */ Operation.Equal, n.oldNo, n.newNo, n.text, n.affected, n.cameAlong));
        } else {
          keepD.push(d);
          keepN.push(n);
        }
      }
      flush(ops, keepD, keepN);
    } else {
      // Uneven run: beyond being key-vouched, an image-bearing line only folds against some image-bearing line
      // on the other side that differs from it purely in code the key saw — the paired case's guard, so a
      // type annotation or inline comment edit riding along with an added sibling is not swallowed.
      // A differing span of only whitespace / grouping punctuation is layout, whichever side it is on.
      const ws = (t: Bytes, lo: usize, hi: usize): boolean => trivial(t.subarray(lo, hi));
      const codeOnly = (a: Op, aside: Side, al: usize, b: Op, bside: Side, bl: usize): boolean => {
        const [alo, ahi]: [usize, usize] = widen(a.text, span(a.text, b.text));
        const [blo, bhi]: [usize, usize] = widen(b.text, span(b.text, a.text));
        return (ws(a.text, alo, ahi) || aside.mappedWithin(al, alo, ahi)) && (ws(b.text, blo, bhi) || bside.mappedWithin(bl, blo, bhi));
      };
      const foldOld = (d: Op): boolean => {
        const dl = d.oldNo - 1;
        return (
          ok(so, dl, d.text, set2) &&
          (so.noImage(dl) || ins.length === 0 || ins.all().some(x => !sn.noImage(x.newNo - 1) && codeOnly(d, so, dl, x, sn, x.newNo - 1)))
        );
      };
      const foldNew = (n: Op): boolean => {
        const nl = n.newNo - 1;
        return (
          ok(sn, nl, n.text, set) &&
          (sn.noImage(nl) || dels.length === 0 || dels.all().some(x => !so.noImage(x.oldNo - 1) && codeOnly(n, sn, nl, x, so, x.oldNo - 1)))
        );
      };
      // If the run starts with folded lines on both sides, the new side's folded lines are
      // shown as unchanged lines in place of the old side's, before the first `-` line.
      let lead: usize;
      if (dels.length > 0 && foldOld(dels.room[0])) {
        const ops = ins.all();
        let count = 0;
        for (const op of ops) {
          if (!foldNew(op)) break;
          count++;
        }
        lead = count;
      } else {
        lead = 0;
      }
      const head = subarray(ins.room, 0, lead);
      const rest = subarray(ins.room, lead, ins.length);
      for (const item of head) {
        ops.push(new Op(/* kind */ Operation.Equal, item.oldNo, item.newNo, item.text, item.affected, item.cameAlong));
      }
      // Closing brackets are removed or added together with the lines directly above them.
      const closes = (text: Bytes): boolean => trivial(text) && indexOfAny(text, letters("(){}[]")) !== null;
      let afterRemoved: boolean = false;
      for (const d of dels.all()) {
        afterRemoved = !foldOld(d) || (afterRemoved && closes(d.text));
        if (afterRemoved) {
          ops.push(d);
        } else {
          const more = bitOf(!trivial(d.text));
          hidden += more;
        }
      }
      let afterAdded: boolean = false;
      for (const n of rest) {
        if (foldNew(n)) {
          afterAdded = afterAdded && closes(n.text);
          ops.push(new Op(/* kind */ Operation.Equal, n.oldNo, n.newNo, n.text, n.affected, /* cameAlong */ afterAdded));
        } else {
          afterAdded = true;
          ops.push(n);
        }
      }
    }
  }
  return [new Projection(ops, hidden), raw];
}
