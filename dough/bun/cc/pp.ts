// Made by tools/from-rust/cc.sh.
import { ch, u64 } from "dough";
import { truncate } from "../rust/core.ts";
import { NOTHING, endsWithText, isSame, isText, startsWith, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { countChar, indexOfChar, lastIndexOfChar, memmem, stripPrefix, stripPrefixBytes, stripSuffix } from "../rust/buf.ts";
import { insert, partitionPoint } from "../rust/lists.ts";
import { BOL, DONE } from "./constants.ts";
import { EOF, HASH, IDENT, IDENTIFIERS_AHEAD, KW0, LP } from "./constants-2.ts";
import { MOST_BYTES_OF_LIST_OF_PARTS, M_BUILTIN, M_UNDEF, NOEXP, PACK, STEP } from "./constants-3.ts";
import { TOK_END } from "./constants-4.ts";
import { Arch, AtKind } from "./records.ts";
import type { At } from "./records.ts";
import { Ctx, Diagnostic, Embedded, Failed, File } from "./records-2.ts";
import { Global } from "./records-3.ts";
import { PpMacro, Presumed } from "./records-5.ts";
import { Source } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import {
  BYTES_23_INCLUDE_20_3C_ARM__NEON_2E_H_3E_A,
  BYTES_23_INCLUDE_20_3C_IMMINTRIN_2E_H_3E_A,
  BYTES_2E_FRAMEWORK_2F,
  BYTES_INCLUDE,
} from "./literals.ts";
import { BYTES_UNTER__ } from "./literals-2.ts";
import { SURROGATES } from "./tables-2.ts";
import { INCLUDE, OWN, OWN_HEADERS } from "./tables-3.ts";
import { commentThatGoesBeyond, identKind, identSetFl, lexTextAddFile, tokFl, tokHas, tokK, tokPlus, tokV, tokWithK } from "./lex.ts";
import { lex } from "./lex-3.ts";
import { lexD, placeOf, refill, spell } from "./lex-4.ts";
import { uVecAddPpMacro, uVecAddU64 } from "./util.ts";
import { sinkWithRoom } from "./program.ts";
import { expandTok } from "./pp-2.ts";
import { popFile } from "./pp-3.ts";
import { directive } from "./pp-4.ts";
import { hash } from "./link.ts";

export function presumedDefault(): Presumed {
  return new Presumed(0, 0);
}

export function directoryOf(path: Bytes): Bytes {
  const behind = (c: u8): usize => {
    const x: usize | null = lastIndexOfChar(path, c);
    return x !== null ? x + 1 : 0;
  };
  const other = ch("/");
  return path.subarray(0, Math.max(behind(ch("/")), behind(other)));
}

export function isAbsolute(path: Bytes): boolean {
  return startsWithText(path, "/");
}

export function embeddedDefault(): Embedded {
  return new Embedded(new Buf(), new Buf(), new Buf(), new Buf());
}

export function fileText(file: File, all: Bytes): Bytes {
  return all.subarray(file.start, file.start + file.len);
}

export function fileDir(file: File): Bytes {
  return directoryOf(file.path.bytes());
}

/** The path of the outermost one in which it lies. */
export function fileFramework(file: File): Bytes | null {
  const x: usize | null = memmem(file.path.bytes(), BYTES_2E_FRAMEWORK_2F);
  if (x === null) return null;
  return file.path.room.subarray(0, x + 10);
}

export function ownHeader(name: Bytes): Bytes | null {
  const ofNode: Bytes | null = stripPrefix(name, "node/");
  const isOfNode = (it: Bytes): boolean => startsWithText(it, "node_") || startsWithText(it, "js_");
  const x2: Bytes | null = ofNode !== null && isOfNode(ofNode) ? ofNode : null;
  const name2: Bytes = x2 !== null ? x2 : name;
  let x: Bytes;
  if (isPartOfImmintrin(name2)) {
    x = BYTES_23_INCLUDE_20_3C_IMMINTRIN_2E_H_3E_A;
  } else if (isText(name2, "arm_fp16.h") || isText(name2, "arm_bf16.h") || isText(name2, "arm64_neon.h")) {
    x = BYTES_23_INCLUDE_20_3C_ARM__NEON_2E_H_3E_A;
  } else {
    let found: [Bytes, Bytes] | null = null;
    for (const item of OWN) {
      if (isSame(item[0], name2)) {
        found = item;
        break;
      }
    }
    if (found === null) return null;
    return found[1];
  }
  return x;
}

export function isPartOfImmintrin(name: Bytes): boolean {
  const x: Bytes = stripSuffix(name, "intrin.h") ?? NOTHING;
  if (
    (x.length >= 3 && x[0] === ch("a") && x[1] === ch("v") && x[2] === ch("x")) ||
    isText(x, "adx") ||
    isText(x, "amm") ||
    isText(x, "bmi") ||
    isText(x, "bmi2") ||
    isText(x, "emm") ||
    isText(x, "f16c") ||
    isText(x, "fma") ||
    isText(x, "fma4") ||
    isText(x, "ia32") ||
    isText(x, "lzcnt") ||
    isText(x, "mm") ||
    isText(x, "nmm") ||
    isText(x, "pmm") ||
    isText(x, "popcnt") ||
    isText(x, "prfchw") ||
    isText(x, "rdseed") ||
    isText(x, "sha") ||
    isText(x, "smm") ||
    isText(x, "tmm") ||
    isText(x, "wmm") ||
    isText(x, "x86") ||
    isText(x, "x86gpr") ||
    isText(x, "xmm") ||
    isText(x, "xop") ||
    isText(x, "xsave")
  )
    return true;
  return false;
}

export function isFeature(name: Bytes, target: Arch): boolean {
  const x: Bytes | null = stripPrefix(name, "__");
  const bare: Bytes | null = x !== null ? stripSuffix(x, "__") : null;
  const name2: Bytes = bare ?? name;
  if (isText(name2, "enumerator_attributes")) return true;
  if (
    isText(name2, "attribute_deprecated_with_message") ||
    isText(name2, "attribute_unavailable_with_message") ||
    isText(name2, "c_alignas") ||
    isText(name2, "c_alignof") ||
    isText(name2, "c_atomic") ||
    isText(name2, "c_generic_selections") ||
    isText(name2, "c_static_assert") ||
    isText(name2, "c_thread_local") ||
    isText(name2, "gnu_asm") ||
    isText(name2, "gnu_asm_goto_with_outputs") ||
    isText(name2, "tls")
  )
    return true;
  return false;
}

export function namesNoCharacter(c: u32): boolean {
  return c >= SURROGATES[0] && c < SURROGATES[1];
}

export function globalOpenFile(global: Global, path: Bytes): u32 | null {
  const contents: Bytes | null = null;
  return globalOpenSource(global, new Source(path, contents));
}

export function globalIsSameFile(global: Global, a: u32, b: u32): boolean {
  const x = global.files[a];
  const y = global.files[b];
  return (
    a === b ||
    (isSame(fileText(x, global.text.bytes()), fileText(y, global.text.bytes())) &&
      global.link.host.isSameFile(x.path.bytes(), y.path.bytes()))
  );
}

/** About three times those of the prelude and of the headers */
export function globalIdentifiersAheadOf(global: Global, file: u32): u32 {
  const text: Bytes = fileText(global.files[file], global.text.bytes());
  let text2: Bytes = text;
  let sum: u32 = 2250;
  while (sum < IDENTIFIERS_AHEAD) {
    const at: usize | null = memmem(text2, BYTES_INCLUDE);
    if (at === null) break;
    text2 = text2.subarray(at + 7);
    const isSmall = startsWithText(text2, " <std") || startsWithText(text2, " <string.h");
    sum += isSmall ? 1500 : IDENTIFIERS_AHEAD;
  }
  return Math.min(sum, IDENTIFIERS_AHEAD);
}

/** A file that includes `.c` files is as large as they are, which is better known from the start. */
export function globalOpenPartsOf(global: Global, file: u32): void {
  let lists: [usize, usize] = [file, file + 1];
  for (let i = 0; i < 2; i++) {
    const parts: Gc<Buf[]> = [];
    const from = lists[0];
    const to = lists[1];
    for (let i2 = from; i2 < to; i2++) {
      const f = global.files[i2];
      let text: Bytes = fileText(f, global.text.bytes());
      while (f.len <= MOST_BYTES_OF_LIST_OF_PARTS) {
        const at: usize | null = memmem(text, INCLUDE);
        if (at === null) break;
        text = text.subarray(at + INCLUDE.length);
        const name: Bytes = text.subarray(0, indexOfChar(text, ch('"')) ?? 0);
        if (endsWithText(name, ".c")) {
          const isRelative = !startsWithText(name, "/");
          parts.push(concat(isRelative ? fileDir(f) : NOTHING, name));
        }
      }
    }
    const known = global.files.length;
    for (const part of parts) {
      globalOpenFile(global, part.bytes());
    }
    lists = [known, global.files.length];
  }
}

export function globalOpenSource(global: Global, given: Source): u32 | null {
  const path = given.path;
  const contents = given.contents;
  const hash2 = hash(path);
  const at: usize = partitionPoint(global.fileIndex, 0, global.fileIndex.length, (known: [u32, u32, Buf]): boolean => known[0] < hash2);
  let found: [u32, u32, Buf] | null = null;
  for (let i = at; i < global.fileIndex.length; i++) {
    const item = global.fileIndex[i];
    if (item[0] !== hash2) break;
    if (isSame(item[2].bytes(), path)) {
      found = item;
      break;
    }
  }
  if (found !== null) return found[1] !== 0xffffffff ? found[1] : null;
  const x: Bytes | null = stripPrefixBytes(path, OWN_HEADERS);
  const own: Bytes | null | undefined = x !== null ? ownHeader(x) : undefined;
  const loaded: [u32, u32] | null = lexTextAddFile(global.text, (text: Buf): boolean => {
    const atHand: Bytes | null | undefined = contents !== null ? contents : own;
    if (atHand === undefined) return global.link.host.readFile(path, text);
    let holds: boolean;
    if (atHand !== null) {
      const room: Buf | null = sinkWithRoom(text, atHand.length);
      let x2: true | null;
      if (room !== null) {
        room.add(atHand);
        x2 = true;
      } else {
        x2 = null;
      }
      holds = x2 !== null;
    } else {
      holds = false;
    }
    return holds;
  });
  let x2: u32 | null;
  if (loaded !== null) {
    const start = loaded[0];
    const len = loaded[1];
    global.bytesRead += u64(len);
    const file = new File(Buf.of(path), start, len, 0, []);
    global.expandsBodies ||= memmem(fileText(file, global.text.bytes()), BYTES_UNTER__) !== null;
    global.files.push(file);
    x2 = global.files.length - 1;
  } else {
    x2 = null;
  }
  insert(global.fileIndex, at, [hash2, x2 ?? 0xffffffff, Buf.of(path)]);
  return x2;
}

export function lineAt(tu: Tu, file: u32, p: usize): u32 {
  const f = tu.g.files[file];
  const text: Bytes = fileText(f, tu.g.text.bytes());
  const count = (from: usize, to: usize): u32 => countChar(text.subarray(from, to), 10) >>> 0;
  const off = Math.min(Math.max(p - f.start, 0), text.length);
  while (f.lines.length <= 0 + Math.trunc(off / STEP)) {
    const i = f.lines.length;
    const n = i === 0 ? 1 : f.lines[i - 1] + count((i - 1) * STEP, i * STEP);
    f.lines.push(n);
  }
  return f.lines[0 + Math.trunc(off / STEP)] + count((0 + Math.trunc(off / STEP)) * STEP, off);
}

export function err(tu: Tu, msg: string): never {
  "use inline";
  return errAt(tu, { kind: AtKind.Token }, msg);
}

export function errAt(tu: Tu, at: At, msg: string): never {
  "use inline";
  noteError(tu, at, msg);
  throw new Failed();
}

export function noteError(tu: Tu, at: At, msg: string): void {
  "use cold";
  let at6: usize;
  matched: {
    switch (at.kind) {
      case AtKind.Previous: {
        const t = at.value;
        if (startsWith(tu.g.text.room.subarray(placeOf(tu, t), tu.g.text.length), spell(tu, t))) {
          at6 = placeOf(tu, t);
          break matched;
        }
        break;
      }
      case AtKind.Macro: {
        at6 = tu.macroAt;
        break matched;
      }
    }
    if (tu.ctxs.length !== 0) {
      at6 = tu.macroAt;
      break matched;
    }
    switch (at.kind) {
      case AtKind.Token:
      case AtKind.Previous: {
        if (!tu.inDirective) {
          at6 = placeOf(tu, tu.tok);
          break matched;
        }
        break;
      }
    }
    at6 = tu.p;
  }
  const f = tu.g.files[tu.file];
  const start = f.start;
  const end = f.start + f.len;
  let at7: usize;
  let msg2: string;
  done: {
    if (tu.frames.length > 0) {
      const it = tu.frames[tu.frames.length - 1];
      if (it.file === tu.file && at6 > end) {
        at7 = it.p;
        msg2 = msg;
        break done;
      }
    }
    if (at6 < end) {
      at7 = at6;
      msg2 = msg;
    } else {
      const x: usize | null = commentThatGoesBeyond(tu.g.text.bytes(), start, end);
      const pair: [usize, string] = x !== null ? [x, "unterminated comment"] : [at6, msg];
      at7 = pair[0];
      msg2 = pair[1];
    }
  }
  const line = lineAt(tu, tu.file, at7);
  const f2 = tu.g.files[tu.file];
  const text: Bytes = fileText(f2, tu.g.text.bytes());
  const off = Math.min(Math.max(at7 - f2.start, 0), text.length);
  const x: usize | null = lastIndexOfChar(text.subarray(0, off), 10);
  const start2 = x !== null ? x + 1 : 0;
  const x2: usize | null = indexOfChar(text.subarray(off), 10);
  const end2 = x2 !== null ? off + x2 : text.length;
  tu.g.error = new Diagnostic(msg2, f2.path.clone(), line, ((off - start2) >>> 0) + 1, Buf.of(text.subarray(start2, end2)));
}

export function macOf(tu: Tu, m: u32): u32 {
  "use inline";
  while (m > tu.macLimit) {
    const d = tu.macros[m];
    m = d.leap > tu.macLimit ? d.leap : d.prev;
  }
  return m;
}

export function isDefined(tu: Tu, id: u32): boolean {
  return tu.macros[macOf(tu, tu.idents[id].mac)].kind !== M_UNDEF;
}

export function addMacro(tu: Tu, id: u32, kind: u8, at: u32): void {
  if (tu.macLimit !== 0xffffffff) {
    tu.macLimit++;
    return;
  }
  const prev = tu.idents[id].mac;
  const near = tu.macros[prev].copy();
  const far = tu.macros[near.leap].copy();
  const isEven = near.depth - far.depth === far.depth - tu.macros[far.leap].depth;
  const m = uVecAddPpMacro(
    tu.macros,
    new PpMacro(prev, isEven ? far.leap : prev, near.depth + 1, at, 0, 0, 0, kind, kind === M_BUILTIN, false, false, false, false),
  );
  tu.idents[id].mac = m;
  identSetFl(tu.idents[id], 0);
}

export function pushCtx(tu: Tu, cp: u32, ce: u32, mac: u32, spent: u32): void {
  "use inline";
  tu.ctxs.push(new Ctx(tu.cp, tu.ce, mac, spent));
  tu.cp = cp;
  tu.ce = ce;
}

/** The tokens from `start` to the top of the stack are next. */
export function readTop(tu: Tu, start: u32, spent: u32, mac: u32): void {
  "use inline";
  const end = uVecAddU64(tu.toks, TOK_END);
  pushCtx(tu, start, end, mac, spent);
}

export function popCtx(tu: Tu): void {
  "use inline";
  const c = tu.ctxs.pop()!;
  tu.macros[c.mac].busy = false;
  if (tu.collecting === 0) {
    if (tu.ctxs.length === 0) {
      truncate(tu.toks, tu.sbase);
    } else if (tu.ce + 1 === tu.toks.length) {
      truncate(tu.toks, c.spent);
    }
  }
  tu.cp = c.cp;
  tu.ce = c.ce;
}

export function dropCtxs(tu: Tu): void {
  while (tu.ctxs.length !== 0) {
    popCtx(tu);
  }
}

/** The next token with macros replaced. For the parser, keywords have kinds of their own. */
export function ppNext(tu: Tu): u64 {
  "use inline";
  for (;;) {
    let t: u64;
    if (tu.cp !== tu.ce) {
      t = tokPlus(tu.toks[tu.cp], tu.sp);
      tu.cp++;
      tu.sp = 0;
    } else {
      if (tu.ctxs.length !== 0) {
        popCtx(tu);
        continue;
      }
      if (refill(tu)) continue;
      t = lexN(tu);
      if (tokK(t) === HASH) {
        if ((tokFl(t) & BOL) !== 0) {
          directive(tu);
          continue;
        }
      } else if (tokK(t) === EOF && popFile(tu)) {
        continue;
      }
    }
    if ((tokFl(t) & DONE) === 0 && (tokK(t) === IDENT || tokK(t) >= KW0)) {
      const d = tu.idents[tokV(t)];
      const kind = identKind(d);
      const m = d.mac;
      if (m !== 0 && (tokFl(t) & NOEXP) === 0) {
        t = expandTok(tu, t, m);
        if (tokK(t) === 255) continue;
      }
      if (tokK(t) === IDENT) {
        t = tokWithK(t, kind);
      }
    } else if (tokK(t) === PACK) {
      tu.pack = tokV(t) & 255;
      continue;
    }
    return t;
  }
}

/** The next token with macros replaced. For the parser, keywords have kinds of their own. */
export function ppNextFalse(tu: Tu): u64 {
  "use inline";
  for (;;) {
    let t: u64;
    if (tu.cp !== tu.ce) {
      t = tokPlus(tu.toks[tu.cp], tu.sp);
      tu.cp++;
      tu.sp = 0;
    } else {
      if (tu.ctxs.length !== 0) {
        popCtx(tu);
        continue;
      }
      if (tu.inDirective) {
        t = lexD(tu);
      } else {
        if (refill(tu)) continue;
        t = lexN(tu);
        if (tokK(t) === HASH) {
          if ((tokFl(t) & BOL) !== 0) {
            directive(tu);
            continue;
          }
        } else if (tokK(t) === EOF && popFile(tu)) {
          continue;
        }
      }
    }
    if ((tokFl(t) & DONE) === 0 && (tokK(t) === IDENT || tokK(t) >= KW0)) {
      const d = tu.idents[tokV(t)];
      const m = d.mac;
      if (m !== 0 && (tokFl(t) & NOEXP) === 0) {
        t = expandTok(tu, t, m);
        if (tokK(t) === 255) continue;
      }
    }
    return t;
  }
}

export function nextX(tu: Tu): u64 {
  "use noinline";
  return ppNextFalse(tu);
}

export function raw(tu: Tu): u64 {
  "use inline";
  for (;;) {
    if (tu.cp !== tu.ce) {
      tu.cp++;
      return tu.toks[tu.cp - 1];
    }
    if (tu.ctxs.length !== 0) {
      popCtx(tu);
      continue;
    }
    if (tu.inDirective) return lexD(tu);
    if (refill(tu)) continue;
    const t: u64 = lexN(tu);
    if (tokK(t) === HASH && tokHas(t, BOL)) {
      const arguments_ = tu.toks.length;
      directive(tu);
      truncate(tu.toks, arguments_);
      continue;
    }
    return t;
  }
}

export function rawX(tu: Tu): u64 {
  "use noinline";
  return raw(tu);
}

export function eatLparen(tu: Tu): boolean {
  for (;;) {
    if (tu.cp !== tu.ce) {
      if (tokK(tu.toks[tu.cp]) !== LP) return false;
      tu.cp++;
      return true;
    }
    if (tu.ctxs.length === 0) break;
    popCtx(tu);
  }
  const p = tu.p;
  if (tu.g.text.room[p] === ch("(")) {
    tu.p = p + 1;
    return true;
  }
  const t: u64 = tu.inDirective ? lexD(tu) : lexN(tu);
  if (tokK(t) !== LP) tu.p = p;
  return tokK(t) === LP;
}

export function lexN(tu: Tu): u64 {
  "use noinline";
  return lex(tu);
}
