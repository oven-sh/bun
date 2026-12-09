// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, u64, wrapI64 } from "dough";
import {
  NOTHING,
  bytesOf,
  isAsciiAlphanumeric,
  isAsciiUpper,
  isSame,
  isSameLowered,
  isText,
  startsWith,
  startsWithText,
  upper,
} from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, chunkBy, concat, lowered } from "./own/buf.ts";
import { stripPrefix } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Cursor, positionFrom, resize } from "../rust/lists.ts";
import { EOL, FEATURES_OPAQUE, FN_STRICT, I32, I64, IDENT } from "./constants-2.ts";
import { M_OBJ, M_UNDEF, NUM, STR, STRICT } from "./constants-3.ts";
import { T_INT, U8, UNOPTIMIZED, WRAPS } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Ex, FeaturesState } from "./records-2.ts";
import { Options } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { BYTES_20, BYTES_20_1_A, BYTES_23_DEFINE_20, BYTES_2C, BYTES_CRC, BYTES_FENV__ACCESS_20_ON_20 } from "./literals.ts";
import { BYTES_O, BYTES__, BYTES___ARM__FEATURE_, BYTES___GCC__HAVE__SYNC__COMPARE__AND__SW, BYTES___LAHF__SAHF__ } from "./literals-2.ts";
import { OF_ARM64, OF_X64, PROCESSORS_OF_ARM64, PROCESSORS_OF_X64 } from "./tables-2.ts";
import { NEHALEM } from "./tables-3.ts";
import { lexTextAdd, tokK } from "./lex.ts";
import { lexIdent, name } from "./lex-2.ts";
import { lexD, spell } from "./lex-4.ts";
import { addMacro, err } from "./pp.ts";
import { unquoted } from "./pp-3.ts";
import { iconst, rvx } from "./expr.ts";
import { tuExt } from "./expr-3.ts";
import { stringBytes } from "./expr-5.ts";
import { callRuntime } from "./expr-6.ts";

export function featuresBitOf(lines: string[], name: string): Wide {
  let i: usize = 0;
  for (;;) {
    const line = bytesOf(lines[i]);
    const at = name.length;
    if (at <= line.length && (line.length - at === 0 || (line.length - at >= 1 && line[at] === ch(" ")))) {
      const first: Bytes = line.subarray(0, at);
      if (isSameLowered(first, bytesOf(name))) return new Wide(1n, 0n).shl(i);
    }
    i++;
  }
}

export function impliedOnX64(names: Bytes): Wide {
  const all = new Wide(0n, 0n);
  let all2: Wide = all;
  let i: usize = 0;
  let end: usize = 0;
  while (end < names.length && names[end] !== ch(" ")) {
    end++;
  }
  const at = end;
  const name = names.subarray(0, at);
  const rest = names.subarray(at);
  const name2 = name;
  const rest2 = rest;
  while (i < OF_X64.length + PROCESSORS_OF_X64.length) {
    let line: Bytes;
    let own: Wide;
    const x = i < OF_X64.length;
    if (x) {
      line = bytesOf(OF_X64[i]);
      own = new Wide(1n, 0n).shl(i);
    } else {
      line = bytesOf(PROCESSORS_OF_X64[i - OF_X64.length]);
      own = new Wide(0n, 0n);
    }
    const at6 = end;
    done: {
      if (at6 <= line.length && line.length - at6 === 0) {
        const first: Bytes = line.subarray(0, at6);
        if (isSameLowered(first, name2)) {
          all2 = all2.or(own);
          break done;
        }
      }
      if (at6 <= line.length && line.length - at6 >= 1 && line[at6] === ch(" ")) {
        const first: Bytes = line.subarray(0, at6);
        const more: Bytes = line.subarray(at6 + 1);
        if (isSameLowered(first, name2)) all2 = all2.or(own.or(impliedOnX64(more)));
      }
    }
    i++;
  }
  if (rest2.length >= 1) {
    const more: Bytes = rest2.subarray(1);
    return all2.or(impliedOnX64(more));
  }
  return all2;
}

export function featuresWords(text: Bytes): Gc<Bytes[]> {
  const isInWord = (c: u8): boolean => isAsciiAlphanumeric(c) || c === 46 || c === 45 || c === 95;
  const all = chunkBy(text, (a: u8, b: u8): boolean => isInWord(a) === isInWord(b));
  const all2: Gc<Bytes[]> = [];
  for (const item of all) {
    if (!isInWord(item[0])) continue;
    all2.push(item);
  }
  return all2;
}

export function tables(arch: Arch): [Gc<string[]>, Gc<string[]>] {
  if (arch === Arch.X64) return [OF_X64, PROCESSORS_OF_X64];
  return [OF_ARM64, PROCESSORS_OF_ARM64];
}

/** With all that they imply. */
export function named(name: Bytes, arch: Arch): Wide {
  return addedTo(new Wide(0n, 0n), name, arch);
}

/** What is in `all` has what it implies there. */
export function addedTo(all: Wide, name: Bytes, arch: Arch): Wide {
  const x: [Gc<string[]>, Gc<string[]>] = tables(arch);
  const features: Gc<string[]> = x[0];
  const processors: Gc<string[]> = x[1];
  const all2: Gc<string[]> = [];
  for (const item of features) {
    all2.push(item);
  }
  for (const item of processors) {
    all2.push(item);
  }
  const all3 = all2;
  for (let i = 0; i < all3.length; i++) {
    const line = all3[i];
    if (!startsWith(bytesOf(line), name)) continue;
    const all4 = featuresWords(bytesOf(line));
    const words = new Cursor<Bytes>(all4);
    const x2: Bytes | null = words.next();
    if (x2 !== null && isSame(x2, name)) {
      const own = i < features.length ? new Wide(1n, 0n).shl(i) : new Wide(0n, 0n);
      if (!all.and(own).isZero()) return all;
      let sum: Wide = all.or(own);
      for (;;) {
        const item = words.next();
        if (item === null) break;
        sum = addedTo(sum, item, arch);
      }
      return sum;
    }
  }
  return all;
}

/** `list` is something like `arch=haswell,no-bmi` or `armv8-a+crc`. */
export function changedBy(list: Bytes, features: Wide, arch: Arch): Wide {
  let isTuning: boolean = false;
  const all = featuresWords(list);
  for (const word of all) {
    const x: Bytes | null = stripPrefix(word, "no-");
    const without: Bytes | null = x !== null ? x : stripPrefix(word, "no");
    const old = isTuning;
    isTuning = isText(word, "tune");
    if (old) continue;
    const x2: Bytes = stripPrefix(word, "-f") ?? word;
    if (isText(x2, "O0") || isText(x2, "-O0") || (x2.length === 1 && x2[0] === ch("0"))) {
      features = features.or(UNOPTIMIZED);
    } else if ((x2.length >= 1 && x2[0] === ch("O")) || (x2.length >= 2 && x2[0] === ch("-") && x2[1] === ch("O"))) {
      features = features.and(new Wide(0xffffffffffffffffn, 0x7fffffffffffffffn));
    } else if (isText(x2, "wrapv") || isText(x2, "no-strict-overflow")) {
      features = features.or(WRAPS);
    } else if (isText(x2, "rounding-math") || isText(x2, "trapping-math") || isText(x2, "signaling-nans")) {
      features = features.or(STRICT);
    } else if (isText(x2, "noipa")) {
      features = features.or(FEATURES_OPAQUE);
    }
    if (without === null) {
      features = features.or(named(word, arch));
      continue;
    }
    const isOwn = (line: string): boolean => {
      const all2 = featuresWords(bytesOf(line));
      return 0 < all2.length && isSame(all2[0], without);
    };
    const all2 = tables(arch)[0];
    const own: usize | null = positionFrom(0, all2.length, i => isOwn(all2[i]));
    const all3 = tables(arch)[0];
    for (let i = 0; i < all3.length; i++) {
      const line = all3[i];
      const all4 = featuresWords(bytesOf(line));
      const implied = 0 < all4.length ? named(all4[0], arch) : new Wide(0n, 0n);
      if (own !== null && !implied.shr(own).and(new Wide(1n, 0n)).isZero()) features = features.and(new Wide(1n, 0n).shl(i).not());
    }
  }
  return features;
}

export function macrosFor(features: Wide, arch: Arch): Gc<Buf[]> {
  const all = tables(arch)[0];
  const all2: Gc<Buf[]> = [];
  for (let part = 0; part < all.length; part++) {
    if (!!features.shr(part).and(new Wide(1n, 0n)).isZero()) continue;
    const line = all[part];
    const all3 = featuresWords(bytesOf(line));
    const words = new Cursor<Bytes>(all3);
    const name: Bytes = words.next() ?? NOTHING;
    let x: Gc<Buf[]>;
    if (arch === Arch.X64 && isText(name, "cx16")) {
      x = [Buf.of(BYTES___GCC__HAVE__SYNC__COMPARE__AND__SW)];
    } else if (arch === Arch.X64 && isText(name, "sahf")) {
      x = [Buf.of(BYTES___LAHF__SAHF__)];
    } else if (arch === Arch.X64) {
      const all4 = new Buf();
      for (const item of name) {
        all4.push(item === ch(".") ? ch("_") : upper(item));
      }
      x = [concat(BYTES__, all4.bytes(), BYTES__)];
    } else {
      const all4: Gc<Buf[]> = [];
      for (;;) {
        const item = words.next();
        if (item === null) break;
        if (!isAsciiUpper(item[0])) continue;
        all4.push(concat(BYTES___ARM__FEATURE_, item));
      }
      x = all4;
    }
    for (const item of x) {
      all2.push(item);
    }
  }
  return all2;
}

/** What Bun itself cannot do without. */
export function ofTarget(target: Arch): Wide {
  if (target === Arch.X64) return NEHALEM;
  const name = BYTES_CRC;
  return named(name, target);
}

/** What follows `-m`. */
export function optionsTakeFlagForMachine(options: Options, flag: Bytes): void {
  if (!(isText(flag, "arch=native") || isText(flag, "cpu=native"))) {
    options.features = changedBy(flag, options.features, options.target);
    return;
  }
  options.features = options.features.or(ofTarget(options.target));
}

export function optionsDefinitionsForFeatures(options: Options): Buf {
  const lines: Gc<Buf[]> = macrosFor(options.features, options.target);
  const all = new Buf();
  for (const part of lines) {
    const buffer = concat(BYTES_23_DEFINE_20, part.bytes(), BYTES_20_1_A);
    for (const item of buffer.bytes()) {
      all.push(item);
    }
  }
  return all;
}

export function featuresStateDefault(): FeaturesState {
  return new FeaturesState(new Wide(0n, 0n), [], false, [], [], []);
}

export function newFeaturesState(now: Wide): FeaturesState {
  const base = featuresStateDefault();
  return new FeaturesState(now, base.pushed, base.hasBecomeStrict, base.ofFunctions, base.kinds, base.changes);
}

export function noteFeatures(tu: Tu, sym: u32, askedFor: u32): void {
  "use inline";
  if (askedFor !== 0 || !tu.features.now.equals(tu.g.options.features)) {
    noteOtherFeatures(tu, sym, askedFor);
    return;
  }
}

export function noteOtherFeatures(tu: Tu, sym: u32, askedFor: u32): void {
  "use cold";
  let features: Wide = featuresFor(tu, sym);
  if (askedFor !== 0) {
    const isIt = (it: [u32, Wide, Wide]): boolean => it[0] === askedFor && it[1].equals(features);
    let found: [u32, Wide, Wide] | null = null;
    for (const item of tu.features.changes) {
      if (isIt(item)) {
        found = item;
        break;
      }
    }
    let x: Wide;
    if (found !== null) {
      x = found[2];
    } else {
      const to = changedBy(name(tu, askedFor), features, tu.g.options.target);
      tu.features.changes.push([askedFor, features, to]);
      x = to;
    }
    features = x;
  }
  setFeatures(tu, sym, features.or(tu.features.now));
}

export function setFeatures(tu: Tu, sym: u32, to: Wide): void {
  const state = tu.features;
  if (!state.kinds.some(other => other.equals(to))) state.kinds.push(to);
  if (state.ofFunctions.length <= sym) resize(state.ofFunctions, sym + 1, 0);
  let count = 0;
  for (const item of state.kinds) {
    if (item.equals(to)) break;
    count++;
  }
  state.ofFunctions[sym] = (count >>> 0) + 1;
}

export function passFeaturesOn(tu: Tu, from: u32, to: u32, more: Wide): void {
  const features = featuresFor(tu, from).or(more);
  if (!features.equals(tu.g.options.features)) {
    setFeatures(tu, to, features);
    return;
  }
}

/** What a pragma says about that in the body of a function ends with it. */
export function withPragmasInBody(tu: Tu, sym: u32, read: (a: Tu) => void): void {
  const before = tu.features.now.and(STRICT);
  tu.features.hasBecomeStrict = false;
  read(tu);
  if (tu.features.hasBecomeStrict) {
    const features = featuresFor(tu, sym).or(STRICT);
    setFeatures(tu, sym, features);
  }
  tu.features.now = tu.features.now.and(new Wide(0xffffffffffffffffn, 0xefffffffffffffffn)).or(before);
}

export function cpuSupports(tu: Tu): Ex {
  const names = new Buf();
  if (tokK(tu.tok) !== STR) return err(tu, "string required");
  stringBytes(tu, names);
  names.length > 0 ? names.pop() : null;
  const wanted = new Wide(0n, 0n);
  const arch = tu.g.options.target;
  let wanted2: Wide = wanted;
  const all = featuresWords(names.bytes());
  for (const name of all) {
    const isCommon =
      isText(name, "cmov") ||
      isText(name, "cx8") ||
      isText(name, "fxsave") ||
      isText(name, "lm") ||
      isText(name, "mmx") ||
      isText(name, "sse") ||
      isText(name, "sse2") ||
      isText(name, "x86-64") ||
      isText(name, "fp") ||
      isText(name, "simd");
    const known = named(name, arch);
    wanted2 = wanted2.or(known.isZero() && !isCommon ? new Wide(0xffffffffffffffffn, 0xffffffffffffffffn) : known);
  }
  const all2 = tu.g.featuresOfMachine;
  let n: u32;
  if (all2.isZero() && !wanted2.isZero() && !wanted2.equals(new Wide(0xffffffffffffffffn, 0xffffffffffffffffn))) {
    const it = wanted2;
    const x = iconst(tu, I64, wrapI64(it.low));
    const it2 = wanted2.shr(64);
    const x2 = iconst(tu, I64, wrapI64(it2.low));
    const n2 = callRuntime(tu, "__bun_cc_machine_has", I32, [x, x2]);
    n = tuExt(tu, U8, n2);
  } else {
    n = iconst(tu, I32, i64(bitOf(wanted2.and(all2.not()).isZero())));
  }
  return rvx(n, T_INT);
}

export function featuresFor(tu: Tu, sym: u32): Wide {
  if (sym < tu.features.ofFunctions.length) {
    const kind = tu.features.ofFunctions[sym];
    if (kind !== 0) return tu.features.kinds[kind - 1];
  }
  return tu.g.options.features;
}

export function changeFeatures(tu: Tu, to: Wide, changesMacros: boolean): void {
  const from = tu.features.now;
  const arch = tu.g.options.target;
  tu.features.now = to;
  const all: [Wide, u8][] = [
    [to.and(from.not()), M_OBJ],
    [from.and(to.not()), M_UNDEF],
  ];
  for (const item of all) {
    const changed = item[0];
    const kind = item[1];
    const all2 = macrosFor(changed, arch);
    for (const name of all2) {
      if (!changesMacros) continue;
      const definition = lexTextAdd(tu.g.text, [name.bytes(), BYTES_20_1_A]);
      const x: [u32, usize] = lexIdent(tu, definition);
      const name2 = x[0];
      const value = x[1];
      addMacro(tu, name2, kind, value >>> 0);
    }
  }
}

/** Behind `#pragma GCC` or `#pragma clang`, or what has been read of the rest. */
export function pragmaForFeatures(tu: Tu, isOfGcc: boolean, soFar: Bytes): void {
  "use cold";
  const names = Buf.of(soFar);
  const list = new Buf();
  outer: for (;;) {
    const t: u64 = lexD(tu);
    const x = tokK(t);
    matched: {
      switch (x) {
        case EOL: {
          break outer;
        }
        case STR: {
          const buffer = unquoted(tu, t);
          const buffer2 = concat(buffer.bytes(), BYTES_2C);
          list.add(buffer2.bytes());
          break matched;
        }
        case NUM: {
          const buffer = concat(BYTES_O, spell(tu, t), BYTES_2C);
          list.add(buffer.bytes());
          break matched;
        }
      }
      if (x >= 72 || x === IDENT) {
        const buffer = concat(spell(tu, t), BYTES_20);
        names.add(buffer.bytes());
        break matched;
      }
    }
  }
  const now = tu.features.now;
  const arch = tu.g.options.target;
  const makesStrict =
    isSameLowered(names.bytes(), BYTES_FENV__ACCESS_20_ON_20) ||
    startsWithText(names.bytes(), "float_control except on ") ||
    startsWithText(names.bytes(), "FENV_ROUND ") ||
    isText(names.bytes(), "fp exceptions strict ") ||
    isText(names.bytes(), "fp exceptions maytrap ");
  tu.f.flags = (tu.f.flags | (bitOf(makesStrict) * FN_STRICT)) >>> 0;
  if (tu.macLimit !== 0xffffffff) return;
  if (isText(names.bytes(), "push_options ") || startsWithText(names.bytes(), "attribute push ")) tu.features.pushed.push(now);
  if (isText(names.bytes(), "pop_options ") || isText(names.bytes(), "attribute pop ")) {
    const former: Wide | null = tu.features.pushed.length > 0 ? tu.features.pushed.pop()! : null;
    changeFeatures(
      tu,
      (former !== null ? former : now).and(new Wide(0xffffffffffffffffn, 0xefffffffffffffffn)).or(now.and(STRICT)),
      isOfGcc,
    );
    return;
  }
  if (isText(names.bytes(), "reset_options ")) {
    changeFeatures(tu, tu.g.options.features.and(new Wide(0xffffffffffffffffn, 0xefffffffffffffffn)).or(now.and(STRICT)), isOfGcc);
    return;
  }
  if (makesStrict) {
    tu.features.now = tu.features.now.or(STRICT);
    tu.features.hasBecomeStrict = true;
    return;
  }
  const buffer = lowered(names.bytes());
  if (startsWithText(buffer.bytes(), "fenv_access ")) {
    tu.features.now = tu.features.now.and(new Wide(0xffffffffffffffffn, 0xefffffffffffffffn));
    return;
  }
  if (isText(names.bytes(), "optimize on ")) {
    tu.features.now = tu.features.now.and(new Wide(0xffffffffffffffffn, 0x7fffffffffffffffn));
    return;
  }
  let holds = isText(names.bytes(), "optimize off ");
  if (!holds) {
    const all = featuresWords(names.bytes());
    holds = all.some(x => isText(x, "optnone"));
  }
  if (holds) {
    tu.features.now = tu.features.now.or(UNOPTIMIZED);
    return;
  }
  const all = featuresWords(names.bytes());
  if (all.some(x => isText(x, "target") || isText(x, "__target__") || isText(x, "optimize"))) {
    changeFeatures(tu, changedBy(list.bytes(), now, arch), isOfGcc);
    return;
  }
}
