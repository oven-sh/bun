// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, latin1 } from "dough";
import { Ref, filled } from "../rust/core.ts";
import { NOTHING, bytesOf, isAsciiUpper, isSame, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, lastIndexOfChar, memmem, oneByte, rotateBytes, stripPrefixBytes, utf8Of } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { insert, partitionPoint, reversePart, rotate } from "../rust/lists.ts";
import { I32, I64, INTRINSIC_CHAINS, LEX_COMMA } from "./constants-2.ts";
import { RP } from "./constants-3.ts";
import { Arch, Body } from "./records.ts";
import { Description, Ex } from "./records-2.ts";
import { IntrinsicKindKind, IntrinsicState, MadeKind } from "./records-4.ts";
import type { IntrinsicKind, Made } from "./records-4.ts";
import { Order, Row } from "./records-5.ts";
import { Template } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { BYTES_20, BYTES_3A, BYTES_3B, BYTES_3D_26__RRO0TMMIN } from "./literals.ts";
import { BYTES___BUN__CC__END__OF__NEON, BYTES___FP16 } from "./literals-2.ts";
import { NAMES } from "./tables.ts";
import { BODY_NONE } from "./tables-2.ts";
import { instructionFrom, lane, tuSameBits } from "./vector-lanes.ts";
import { identName, lexTextAdd, tokK } from "./lex.ts";
import { internStr, name } from "./lex-2.ts";
import { isOutsideOfCode } from "./stmt.ts";
import { beginLate, endLate } from "./stmt-4.ts";
import { uVecAddBody } from "./util.ts";
import { vtOf } from "./ir.ts";
import { castVector, listOfElements, vectorFrom } from "./vector.ts";
import { arm64Make } from "./intrinsic-arm64-2.ts";
import { patternsDescribedBy } from "./asm-pattern.ts";
import { x64Make } from "./intrinsic-x64-2.ts";
import { err } from "./pp.ts";
import { rvx } from "./expr.ts";
import { conv, hold, release, tuExt } from "./expr-3.ts";
import { assignment } from "./expr-4.ts";
import { typeName } from "./decl-3.ts";
import { templateOf } from "./inline.ts";
import { inlineCall } from "./inline-2.ts";
import { hash, linkGlobal } from "./link.ts";
import { defines, setBody } from "./link-2.ts";
import { expect, next } from "./unit.ts";

export function isMark(c: u8): boolean {
  return isAsciiUpper(c) || c === 45 || c === 33 || c === 94;
}

export function splitAtChar(text: Bytes, c: u8): [Bytes, Bytes | null] {
  const at: usize | null = indexOfChar(text, c);
  if (at !== null) return [text.subarray(0, at), text.subarray(at + 1)];
  return [text, null];
}

/** The marks, the name, the word and the size. */
export function partsOfEntry(rest: Bytes): [Bytes, Bytes, Bytes | null, u32 | null] {
  let count = 0;
  for (const item of rest) {
    if (!(item > ch(" "))) break;
    count++;
  }
  const entry: Bytes = rest.subarray(0, count);
  let entry2: Bytes;
  let size: u32 | null;
  if (entry.length >= 2 && entry[entry.length - 2] === ch("/")) {
    const digit = entry[entry.length - 1];
    const entry3: Bytes = entry.subarray(0, entry.length - 2);
    entry2 = entry3;
    size = digit - ch("0");
  } else {
    entry2 = entry;
    size = null;
  }
  const x: [Bytes, Bytes | null] = splitAtChar(entry2, ch(":"));
  const name: Bytes = x[0];
  const word: Bytes | null = x[1];
  let count2 = 0;
  for (const item of name) {
    if (!isMark(item)) break;
    count2++;
  }
  const marks = name.subarray(0, count2);
  const name2 = name.subarray(count2);
  const marks2 = marks;
  const name3 = name2;
  return [marks2, name3, word, size];
}

export function intrinsicIndexOf(table: Bytes): Gc<u32[]> {
  const all: Gc<u32[]> = filled<u32>(INTRINSIC_CHAINS, 0);
  let header: u32 = 0;
  let at: usize = 0;
  for (;;) {
    const x: [Bytes, Bytes | null] = splitAtChar(table.subarray(at), 10);
    if (!(x[1] !== null)) break;
    const line: Bytes = x[0];
    if (startsWithText(line, " ")) {
      const end = line.length;
      for (let i = 0; i < end; i++) {
        if (line[i] !== ch(" ")) continue;
        const chain = hash(partsOfEntry(line.subarray(i + 1))[1]) % INTRINSIC_CHAINS;
        const before = all[chain];
        all[chain] = all.length;
        all.push((at + i + 1) >>> 0, header, before);
      }
    } else {
      header = at >>> 0;
    }
    at += line.length + 1;
  }
  return all;
}

/** Of the entries whose marks are all right, the one that has the most. */
export function indexFind(index: u32[], table: Bytes, name: Bytes, holds: (a: u8) => boolean): Row | null {
  const at = index[hash(name) % INTRINSIC_CHAINS];
  let at6: usize = at;
  let best: usize = 0;
  let most: usize = 0;
  while (at6 !== 0) {
    const x: [Bytes, Bytes, Bytes | null, u32 | null] = partsOfEntry(table.subarray(index[at6]));
    const marks: Bytes = x[0];
    const found: Bytes = x[1];
    if (isSame(found, name) && marks.length >= most && marks.every(x2 => holds(x2))) {
      best = at6;
      most = marks.length + 1;
    }
    at6 = index[at6 + 2];
  }
  if (best === 0) return null;
  const x: [Bytes, Bytes, Bytes | null, u32 | null] = partsOfEntry(table.subarray(index[best]));
  const word: Bytes | null = x[2];
  const size: u32 | null = x[3];
  const line: Bytes = splitAtChar(table.subarray(index[best + 1]), 10)[0];
  const x2: [Bytes, Bytes | null] = splitAtChar(line, ch(" "));
  const signature: Bytes = x2[0];
  const body: Bytes | null = x2[1];
  return new Row(signature, body ?? NOTHING, word, size);
}

/** The first one. */
export function nameWithWord(table: Bytes, word: Bytes): Bytes | null {
  const all = " \n/";
  let found: Bytes | null = null;
  for (let i = 0; i < 3; i++) {
    const f = (given: u8): Bytes | null => {
      const x: usize | null = memmem(table, concat(BYTES_3A, word, oneByte(given)).bytes());
      if (x === null) return null;
      const ahead: Bytes = table.subarray(0, x);
      const x2: usize | null = lastIndexOfChar(ahead, ch(" "));
      if (x2 === null) return null;
      return partsOfEntry(ahead.subarray(x2 + 1))[1];
    };
    const x: Bytes | null = f(all.charCodeAt(i));
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found;
}

export function intrinsicStateDefault(): IntrinsicState {
  return new IntrinsicState([], []);
}

export function typeOfFunction(result: string, parameters: string[]): string {
  const count = Math.min(parameters.length, NAMES.length);
  const all: Gc<string[]> = [];
  for (let i = 0; i < count; i++) {
    all.push(`${parameters[i]} ${utf8Of(NAMES[i])}`);
  }
  const none = all.length === 0 ? "void" : "";
  return `${result}(${none}${all.join(",")})`;
}

export function descriptionOf(all: Bytes): Description {
  const x: [Bytes, Bytes | null] = splitAtChar(all, ch(" "));
  const letters: Bytes = x[0];
  const text: Bytes | null = x[1];
  const isForOperand = (c: u8): boolean => indexOfChar(BYTES_3D_26__RRO0TMMIN, c) !== null;
  const yes = new Buf();
  const no = new Buf();
  for (const item of letters) {
    if (isForOperand(item)) {
      yes.push(item);
    } else {
      no.push(item);
    }
  }
  return new Description(yes, no, text ?? NOTHING);
}

/** With other numbers for the operands. */
export function renumbered(text: Bytes, new_: (a: u8) => u8): Buf {
  const all = Buf.of(text);
  let at: usize = 0;
  for (;;) {
    const found: usize | null = indexOfChar(all.room.subarray(at, all.length), ch("%"));
    if (found === null) break;
    at += found + 1;
    const x = all.room.subarray(at, all.length);
    if (x.length >= 1 && x[0] === ch("%")) {
      at++;
    } else if (x.length >= 1 && x[0] >= ch("1") && x[0] <= ch("9")) {
      const digit = x[0];
      const next = new_(digit - ch("0")) + ch("0");
      all.room[at] = next;
    } else if (x.length >= 2 && x[1] >= ch("1") && x[1] <= ch("9")) {
      const digit = x[1];
      const next = new_(digit - ch("0")) + ch("0");
      all.room[at + 1] = next;
    }
  }
  return all;
}

export function replaced(text: Bytes, c: u8, with_: Bytes): Buf {
  const all = new Buf(text.length + with_.length);
  let rest: Bytes = text;
  for (;;) {
    const x: [Bytes, Bytes | null] = splitAtChar(rest, c);
    if (!(x[1] !== null)) break;
    const ahead: Bytes = x[0];
    const behind: Bytes = x[1];
    all.add(ahead);
    all.add(with_);
    rest = behind;
  }
  all.add(rest);
  return all;
}

/** Zero if the header has not been read. */
export function endOfNeon(tu: Tu): u32 {
  const name = internStr(tu, BYTES___BUN__CC__END__OF__NEON);
  return tu.idents[name].sym;
}

export function makeIntrinsic(tu: Tu, id: u32, features: Wide): Made | null {
  const hasNeon = endOfNeon(tu) !== 0;
  const name: Bytes = identName(tu.idents[id], tu.longNames.bytes());
  const target = tu.g.options.target;
  if (target === Arch.X64) {
    const lent = new Ref<Gc<u32[]> | null>(tu.g.intrinsics);
    const result = x64Make(lent, name, features, target);
    tu.g.intrinsics = lent.value;
    return result;
  }
  const lent = new Ref<Gc<u32[]> | null>(tu.g.intrinsics);
  const result = arm64Make(lent, name, hasNeon, target);
  tu.g.intrinsics = lent.value;
  return result;
}

export function isIntrinsic(tu: Tu, id: u32): boolean {
  return makeIntrinsic(tu, id, new Wide(0n, 0n)) !== null;
}

/** Microsoft's headers declare what they use. */
export function onlyAnnouncesIntrinsic(tu: Tu, id: u32): boolean {
  return false;
}

export function placeOfText(tu: Tu, text: Bytes): u32 {
  const key = hash(text);
  const known = tu.intrinsics.texts;
  const at: usize = partitionPoint(known, 0, known.length, (it: [u32, u32]): boolean => it[0] < key);
  const isThere = (it: [u32, u32]): boolean => {
    const rest: Bytes | null = stripPrefixBytes(tu.g.text.room.subarray(it[1], tu.g.text.length), text);
    return it[0] === key && rest !== null && rest.length >= 1 && rest[0] === 0;
  };
  if (at < known.length && isThere(known[at])) {
    const it = known[at];
    return it[1];
  }
  const place = lexTextAdd(tu.g.text, [text]);
  insert(known, at, [key, place]);
  return place;
}

/** Sees nothing of the program but types. */
export function lastPredefined(tu: Tu): u32 {
  const name = internStr(tu, BYTES___FP16);
  let s: u32 = tu.idents[name].sym;
  while (tu.syms[s].prev !== 0) {
    s = tu.syms[s].prev;
  }
  return s;
}

export function bodyWith(tu: Tu, text: Bytes): Body {
  tu.block = 0;
  const lastPredefined2 = lastPredefined(tu);
  const tu2 = tu.index;
  const p = placeOfText(tu, text);
  const bytes = (text.length >>> 0) - 1;
  const file = tu.file;
  const dir = tu.dir;
  const syms = Math.max(lastPredefined2, endOfNeon(tu)) + 1;
  const presumed = tu.presumed;
  return new Body(
    tu2,
    BODY_NONE.sym,
    BODY_NONE.ty,
    p,
    BODY_NONE.toks,
    BODY_NONE.ntoks,
    file,
    dir,
    BODY_NONE.level,
    BODY_NONE.macros,
    syms,
    BODY_NONE.once,
    presumed,
    BODY_NONE.pack,
    BODY_NONE.packPushed,
    BODY_NONE.state,
    bytes,
    BODY_NONE.templates,
    BODY_NONE.statics,
    BODY_NONE.head,
    BODY_NONE.forCalls,
    BODY_NONE.counter,
    BODY_NONE.size,
    BODY_NONE.homes,
    BODY_NONE.hashOfVariables,
    BODY_NONE.labels,
    BODY_NONE.exit,
    BODY_NONE.flags,
    BODY_NONE.isRefused,
  );
}

export function typeInText(tu: Tu, text: string): u32 {
  const body = bodyWith(tu, concat(bytesOf(text), BYTES_3B).bytes());
  const outer = beginLate(tu, body);
  next(tu);
  const ty = typeName(tu);
  endLate(tu, outer);
  return ty;
}

export function functionInText(tu: Tu, ty: string, body: string): u32 {
  const ty2 = typeInText(tu, ty);
  const base = bodyWith(tu, bytesOf(body.slice(1, body.length)));
  const body2 = new Body(
    base.tu,
    base.sym,
    ty2,
    base.p,
    base.toks,
    base.ntoks,
    base.file,
    base.dir,
    base.level,
    base.macros,
    base.syms,
    base.once,
    base.presumed,
    base.pack,
    base.packPushed,
    base.state,
    base.bytes,
    base.templates,
    base.statics,
    base.head,
    base.forCalls,
    base.counter,
    base.size,
    base.homes,
    base.hashOfVariables,
    base.labels,
    base.exit,
    base.flags,
    base.isRefused,
  );
  return uVecAddBody(tu.g.bodies, body2);
}

/** A function that is compiled if it is called. `text` gives the type and the body. */
export function defineUnlessDefined(tu: Tu, name: string, text: () => [string, string]): void {
  const g = linkGlobal(tu.g.link, bytesOf(name), true);
  if (!defines(tu.g.link, g)) {
    const x: [string, string] = text();
    const ty = x[0];
    const body = x[1];
    const body2 = functionInText(tu, ty, body);
    setBody(tu.g.link, g, body2, false);
  }
}

export function readIntrinsic(tu: Tu, made: Made): [u32, IntrinsicKind] {
  let x: [u32, IntrinsicKind];
  switch (made.kind) {
    case MadeKind.Instruction: {
      const ty = made.first;
      const letters = made.second[0];
      const flags = made.second[1];
      const text = made.second[2];
      const moved = made.third;
      const end = letters.length;
      let found: usize | null = null;
      for (let item = 1; item < end; item++) {
        const x3 = letters.room[item];
        if (x3 === 116 || x3 === 48) {
          found = item;
          break;
        }
      }
      const first = Math.min(found ?? 1, letters.length - 1);
      const from = Math.min(1, first);
      const to = first + 1;
      rotateBytes(letters.room, from, to, to - from - bitOf(first > 1));
      const first2 = first & 255;
      const text2 = renumbered(text.bytes(), (it: u8): u8 => {
        if (it === first2) return 1;
        return it + bitOf(it < first2);
      });
      const description = concat(letters.bytes(), flags.bytes(), BYTES_20, text2.bytes());
      const arch = tu.g.options.target;
      const pattern: u32 | null = patternsDescribedBy(tu.g.link.patterns, description.bytes(), arch);
      if (pattern === null) return err(tu, "there is no such instruction");
      x = [typeInText(tu, ty), { kind: IntrinsicKindKind.Instruction, first: pattern, second: first2, third: moved }];
      break;
    }
    case MadeKind.Function: {
      const ty = made.first;
      const body = made.second;
      const body2 = functionInText(tu, ty, body);
      x = [tu.g.bodies[body2].ty, { kind: IntrinsicKindKind.Function, value: body2 }];
      break;
    }
    case MadeKind.List: {
      const ty = made.first;
      const order = made.second;
      x = [typeInText(tu, ty), { kind: IntrinsicKindKind.List, value: order }];
      break;
    }
  }
  return x;
}

/** The name has been read, and the parenthesis comes next. */
export function intrinsic(tu: Tu, id: u32): Ex | null {
  const features = tu.f.features.or(tu.g.featuresOfMachine);
  const known = tu.intrinsics.known;
  const at: usize = partitionPoint(known, 0, known.length, (it: [u32, Wide, u32, IntrinsicKind]): boolean => {
    const x = it[0];
    const x2 = it[1];
    return ((x < id ? -1 : bitOf(x > id)) || (x2.isBelow(features) ? -1 : bitOf(features.isBelow(x2)))) < 0;
  });
  let ty: u32;
  let kind: IntrinsicKind;
  done: {
    if (at < known.length) {
      const it = known[at];
      if (it[0] === id && it[1].equals(features)) {
        ty = it[2];
        kind = it[3];
        break done;
      }
    }
    const made: Made | null = makeIntrinsic(tu, id, features);
    if (made === null) return null;
    const x: [u32, IntrinsicKind] = readIntrinsic(tu, made);
    const ty2 = x[0];
    const kind2: IntrinsicKind = x[1];
    insert(tu.intrinsics.known, at, [id, features, ty2, kind2]);
    ty = ty2;
    kind = kind2;
  }
  let x: Ex;
  switch (kind.kind) {
    case IntrinsicKindKind.Instruction: {
      const pattern = kind.first;
      const first = kind.second;
      const moved = kind.third;
      x = callOfInstruction(tu, ty, pattern, first, moved);
      break;
    }
    case IntrinsicKindKind.List: {
      const order = kind.value;
      x = callWithElements(tu, ty, order);
      break;
    }
    case IntrinsicKindKind.Function: {
      const body = kind.value;
      const isInCode = !isOutsideOfCode(tu);
      const x2: Template | null = templateOf(tu, body);
      if (x2 !== null && isInCode) {
        x = inlineCall(tu, x2, ty);
      } else {
        return err(tu, `${latin1(name(tu, id))} cannot be used here`);
      }
      break;
    }
  }
  return x;
}

export function callOfInstruction(tu: Tu, ty: u32, pattern: u32, first: u32, moved: u8): Ex {
  const base = tu.args.length;
  const slots: Gc<u32[]> = filled<u32>(7, 0);
  const f = tu.types[ty >>> 2].copy();
  next(tu);
  const end = f.n;
  for (let i = 0; i < end; i++) {
    if (tokK(tu.tok) === RP) return err(tu, "too few arguments");
    if (i !== 0) expect(tu, LEX_COMMA);
    const e = assignment(tu);
    let n: u32 = conv(tu, e, tu.params[f.first + i].ty);
    if (((moved >> (i + 1)) & 1) !== 0 && tu.ir.nodes[n].ty <= I64) n = tuSameBits(tu, n, tu.ir.nodes[n].ty + 2);
    const next2 = hold(tu, n);
    slots[i] = next2;
    tu.args.push(n);
  }
  if (tokK(tu.tok) === LEX_COMMA) return err(tu, "too many arguments");
  expect(tu, RP);
  const end2 = f.n;
  for (let i = end2 - 1; i >= 0; i--) {
    const next2 = release(tu, slots[i], tu.args[base + i]);
    const at = base + i;
    tu.args[at] = next2;
  }
  if (first > 1) {
    const to = base + first;
    rotate(tu.args, base, to, to - base - 1);
  }
  const mt = tu.types[f.base >>> 2].mt;
  if ((moved & 1) !== 0 && mt <= I64) {
    const n = instructionFrom(tu, pattern, vtOf(mt) + 2, base);
    return rvx(lane(tu, n, mt, 0), f.base);
  }
  const n = instructionFrom(tu, pattern, vtOf(mt), base);
  return rvx(mt < I32 ? tuExt(tu, mt, n) : n, f.base);
}

export function callWithElements(tu: Tu, ty: u32, order: Order): Ex {
  const f = tu.types[ty >>> 2].copy();
  const vector = tu.params[f.first].ty;
  next(tu);
  const elements: Gc<Ex[]> = listOfElements(tu, RP);
  if (i64(elements.length) !== tu.types[vector >>> 2].len) return err(tu, "wrong number of arguments");
  if (order === Order.HighestFirst) reversePart(elements, 0, elements.length);
  const e = vectorFrom(tu, vector, elements);
  return castVector(tu, e, f.base);
}
