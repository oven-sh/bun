// Made by tools/from-rust/cc.sh.
import { bitOf, ch, ctz64, int, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { bytesOf, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { ByteSet, utf8Of, zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { resizeWith } from "../rust/lists.ts";
import { fromU32 } from "../rust/integers.ts";
import { DONE, DOT } from "./constants.ts";
import { ELLIPSIS, HASH, HASHHASH, IDENT, IS_DIGRAPH, LB, LC, LP } from "./constants-2.ts";
import { OREQ, PERCENT, RB, RC, SPACE, STOP, STR } from "./constants-3.ts";
import { Ident, LexBlock } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { BYTES_22, BYTES_25_3A, BYTES_25_3A_25_3A, BYTES_25_3E, BYTES_3A_3E, BYTES_3C_25, BYTES_3C_3A } from "./literals.ts";
import { ID } from "./tables.ts";
import { SPELL } from "./tables-2.ts";
import { IDENT_FREE, IN_BRACES, IN_DIRECTIVE, IN_EITHER, IN_PARENTHESES, SWITCHED_OFF } from "./tables-3.ts";
import {
  behind,
  firstBytes,
  hash16,
  hashOfShort,
  identKey,
  identName,
  identSetKind,
  isId,
  isPrefixOfRawString,
  isSpliced,
  lexTextAdd,
  newTok,
  partsOfRawString,
  skipBlockComment,
  skipLineComment,
  skipQuoted,
  tokHas,
  tokWithK,
  tokWithV,
  withoutDigraph,
} from "./lex.ts";
import { table } from "./relocatable.ts";
import { unescape } from "./pp-5.ts";

/** To the newline that ends a directive. Also reports whether its braces fail to pair up. */
export function skipDirective(s: Bytes, p: usize, unbalanced: Ref<boolean>): usize {
  let depth: i32 = 0;
  outer: for (;;) {
    p = behind(IN_DIRECTIVE, s, p);
    const q = withoutDigraph(s, p);
    switch (q) {
      case 10: {
        if (!isSpliced(s, p)) break outer;
        p++;
        break;
      }
      case 0: {
        break outer;
      }
      case ch("/"): {
        const x2 = s[p + 1];
        p = x2 === ch("*") ? skipBlockComment(s, p + 2) : x2 === ch("/") ? skipLineComment(s, p) : p + 1;
        break;
      }
      case ch("{"): {
        depth++;
        p++;
        break;
      }
      case ch("}"): {
        depth--;
        unbalanced.value ||= depth < 0;
        p++;
        break;
      }
      case ch("#"):
      case ch("%"): {
        p++;
        break;
      }
      default: {
        p = skipQuoted(s, p + 1, q);
      }
    }
  }
  unbalanced.value ||= depth !== 0;
  return p;
}

export function startsLine(s: Bytes, hash: usize, afterComment: usize): boolean {
  "use inline";
  let q: usize = hash;
  for (;;) {
    if (q === afterComment) return true;
    q--;
    const x = s[q];
    if (x === 10) return !isSpliced(s, q);
    if (!(x === ch(" ") || x === 9)) return false;
  }
}

/** In text that an #if has switched off: to behind the next `#` that starts a directive, or to the end. */
export function skipToDirective(s: Bytes, p: usize): usize {
  let afterComment: usize = 0;
  for (;;) {
    p = behind(SWITCHED_OFF, s, p);
    const c = s[p];
    switch (c) {
      case 0: {
        return p;
      }
      case ch("#"):
      case ch("%"): {
        if (withoutDigraph(s, p) === ch("#") && startsLine(s, p, afterComment)) return p + 1 + bitOf(c === ch("%"));
        p++;
        break;
      }
      case ch("/"): {
        const x2 = s[p + 1];
        let x: usize;
        if (x2 === ch("*")) {
          const first = startsLine(s, p, afterComment);
          const e = skipBlockComment(s, p + 2);
          if (first) afterComment = e;
          x = e;
        } else if (x2 === ch("/")) {
          x = skipLineComment(s, p);
        } else {
          x = p + 1;
        }
        p = x;
        break;
      }
      default: {
        p = skipQuoted(s, p + 1, c);
      }
    }
  }
}

/** Pairs up brackets without making tokens. Stops behind the closing one (depth 0), behind the `#` of a directive, or at the end. */
export function skipNested(s: Bytes, p: usize, open: u8, close: u8, depth: Ref<i32>): usize {
  "use inline";
  let inside: ByteSet = open === ch("{") ? IN_BRACES : IN_PARENTHESES;
  const start = p;
  const start2 = depth.value;
  let afterComment: usize = 0;
  let parentheses: i32 | null = null;
  for (;;) {
    p = behind(inside, s, p);
    let c: u8 = withoutDigraph(s, p);
    if (c !== s[p] && c !== ch("#")) {
      if (parentheses === null && open === ch("{")) {
        const lhs = IN_EITHER;
        const lhs2: i32 | null = 0;
        p = start;
        depth.value = start2;
        inside = lhs;
        parentheses = lhs2;
        continue;
      }
      if (!(parentheses !== null && parentheses === 0)) c = ch("%");
    }
    if (c === open) {
      depth.value++;
      p++;
    } else if (c === close) {
      depth.value--;
      p += 1 + bitOf(s[p] === ch("%"));
      if (depth.value === 0) {
        return p;
      }
    } else if (c === ch("/")) {
      const x2 = s[p + 1];
      let x: usize;
      if (x2 === ch("*")) {
        const e = skipBlockComment(s, p + 2);
        if (s[e] !== 10 && startsLine(s, p, afterComment)) afterComment = e;
        x = e;
      } else if (x2 === ch("/")) {
        x = skipLineComment(s, p);
      } else {
        x = p + 1;
      }
      p = x;
    } else if (c === ch("#")) {
      p++;
      if (startsLine(s, p - 1, afterComment)) {
        return p + bitOf(s[p - 1] === ch("%"));
      }
    } else {
      if (c === 0) return p;
      if (c === 37 || c === 40 || c === 41) {
        const x: i32 | null = parentheses;
        parentheses = x !== null ? x + bitOf(c === ch("(")) - bitOf(c === ch(")")) : null;
        p++;
      } else {
        p = skipQuoted(s, p + 1, c);
      }
    }
  }
}

export function numEnd(s: Bytes, p: usize): usize {
  for (;;) {
    const c = s[p];
    let holds = !isId(c) && c !== ch(".");
    if (holds) {
      let holds2 = c === ch("+") || c === ch("-");
      if (holds2) {
        const x2 = s[p - 1] | 32;
        holds2 = x2 === 101 || x2 === 112;
      }
      holds = !(holds2 && s[p - 2] !== ch("'"));
    }
    if (holds && !(c === ch("'") && isId(s[p + 1]))) return p;
    p++;
  }
}

/** Up to 16. */
export function lengthAt(i: usize, goesOn: u64): usize {
  "use inline";
  return ctz64((wrapU64(~(goesOn >> u64(i))) & 0xfffffffffffffffen) | 0x10000n);
}

export function lexBlockPlace(lexBlock: LexBlock, i: usize): u64 {
  "use inline";
  return u64(((lexBlock.at + i) << 16) >>> 0) | ((lexBlock.spaced >> u64(i)) & wrapU64(u64(SPACE) << 8n));
}

/** Takes tokens for as long as they are where their hash points. Returns the starts that are left. */
export function lexBlockKnownTokens(
  lexBlock: LexBlock,
  starts: u64,
  table: Ident[],
  tableFrom: usize,
  tableTo: usize,
  batch: u64[],
  batchFrom: usize,
  batchTo: usize,
  out: Ref<u8>,
): u64 {
  "use noinline";
  const x = tableTo - tableFrom;
  const mask = x - 1;
  let next: u8 = out.value;
  while (starts !== 0n) {
    const i = ctz64(starts);
    const key = firstBytes(lexBlock.bytes.subarray(i, i + 16), lengthAt(i, lexBlock.goesOn));
    const first = ((hashOfShort(key) << 1) & mask) >>> 0;
    const id = int(u64(first + bitOf(!identKey(table[tableFrom + first]).equals(key))) & u64(mask) & 0x7fffffffffffn);
    if (!identKey(table[tableFrom + id]).equals(key)) break;
    const t: u64 = u64(table[tableFrom + id].token) | lexBlockPlace(lexBlock, i) | wrapU64(u64(id) << 32n);
    batch[batchFrom + next] = t;
    next++;
    starts &= starts - 1n;
    if (tokHas(t, STOP)) break;
  }
  out.value = next;
  return starts;
}

export function name(tu: Tu, id: u32): Bytes {
  return identName(tu.idents[id], tu.longNames.bytes());
}

export function internStr(tu: Tu, s: Bytes): u32 {
  const at = lexTextAdd(tu.g.text, [s]);
  if (s.length >= 16) return internLong(tu, at, at + s.length);
  return internShort(tu, firstBytes(tu.g.text.room.subarray(at, at + 16), s.length));
}

/** A table that is full stays where it is, and a larger one follows it. */
export function find(tu: Tu, h: u32, key: Wide, same: (a: Tu, b: Ident) => boolean): u32 {
  "use inline";
  let start: u32 = 0;
  let mask: u32 = tu.tableMask;
  for (;;) {
    let i: u32 = ((h << 1) & mask) >>> 0;
    for (;;) {
      const d = tu.idents[start + i];
      if (same(tu, d)) return start + i;
      if (identKey(d).low === 0n) break;
      i = ((i + 1) & mask) >>> 0;
    }
    if (start === tu.lastTable) {
      tu.idents[start + i] = new Ident(
        key,
        IDENT_FREE.mac,
        IDENT_FREE.sym,
        IDENT_FREE.tag,
        IDENT_FREE.special,
        IDENT_FREE.label,
        IDENT | (DONE << 8),
      );
      tu.room--;
      if (tu.room === 0) addTable(tu, start + mask + 1, (mask + 1) * 4);
      return start + i;
    }
    start += mask + 1;
    mask = mask * 4 + 3;
  }
}

export function addTable(tu: Tu, start: u32, entries: u32): void {
  "use cold";
  tu.lastTable = start;
  tu.room = (0 + Math.trunc(entries / 8)) * 5;
  resizeWith(tu.idents, start + entries, () => IDENT_FREE.copy());
}

export function lexLongIdent(tu: Tu, p: usize): [u32, usize] {
  "use noinline";
  const end = behind(ID, tu.g.text.bytes(), p + 16);
  return [internLong(tu, p, end), end];
}

export function internLong(tu: Tu, p: usize, end: usize): u32 {
  "use inline";
  const len = end - p;
  const s = tu.g.text.bytes();
  let h: u64 = hash16(Wide.load(s, p));
  let q: usize = p + 16;
  while (q + 16 < end) {
    h = hash16(Wide.load(s, q).xor(new Wide(h, 0n)));
    q += 16;
  }
  const at = end - 16;
  h = hash16(Wide.load(s, at).xor(new Wide(h, 0n)));
  const key = new Wide(h | 1n, 0n)
    .or(new Wide(u64(tu.longNames.length), 0n).shl(64))
    .or(new Wide(u64(len), 0n).shl(96))
    .or(new Wide(0n, 0x8000000000000000n));
  const v = find(
    tu,
    int(h >> 32n),
    key,
    (s2: Tu, d: Ident): boolean =>
      identKey(d).xor(key).and(new Wide(0xffffffffffffffffn, 0xffffffff00000000n)).isZero() &&
      isSame(identName(d, s2.longNames.bytes()), s2.g.text.room.subarray(p, end)),
  );
  if (identKey(tu.idents[v]).equals(key)) tu.longNames.add(tu.g.text.room.subarray(p, end));
  return v;
}

export function lexIdent(tu: Tu, p: usize): [u32, usize] {
  "use inline";
  const bytes: Bytes = tu.g.text.room.subarray(p, p + 16);
  const n = ID.prefixLength(bytes);
  if (n >= 16) return lexLongIdent(tu, p);
  return [internShort(tu, firstBytes(bytes, n)), p + n];
}

export function internShort(tu: Tu, key: Wide): u32 {
  "use inline";
  return find(tu, hashOfShort(key), key, (given: Tu, d: Ident): boolean => identKey(d).equals(key));
}

export function internPunctuators(tu: Tu): void {
  const end = OREQ + 1;
  for (let k = LP; k < end; k++) {
    const text: Bytes = zeros(16);
    const s = bytesOf(SPELL[k]);
    let holds = s.length !== 0;
    if (holds) {
      let x: boolean;
      switch (k) {
        case HASH:
        case HASHHASH:
        case DOT:
        case ELLIPSIS:
        case PERCENT: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
      holds = !x;
    }
    if (holds) {
      text.set(s);
      const id = internShort(tu, Wide.load(text, 0));
      identSetKind(tu.idents[id], k);
      if (k === LC) tu.idBrace = id;
    }
  }
}

/** The token keeps its spelling. */
export function digraphAt(tu: Tu, p: usize, fl: u8): u64 {
  "use cold";
  let k: u8;
  let spelling: Bytes;
  const x = tu.g.text.room.subarray(p, p + 4);
  if (isText(x, "%:%:")) {
    k = HASHHASH;
    spelling = BYTES_25_3A_25_3A;
  } else if (x[0] === ch("%") && x[1] === ch(":")) {
    k = HASH;
    spelling = BYTES_25_3A;
  } else if (x[0] === ch("%")) {
    k = RC;
    spelling = BYTES_25_3E;
  } else if (x[0] === ch(":")) {
    k = RB;
    spelling = BYTES_3A_3E;
  } else if (x[1] === ch(":")) {
    k = LB;
    spelling = BYTES_3C_3A;
  } else {
    k = LC;
    spelling = BYTES_3C_25;
  }
  tu.p = p + spelling.length;
  return newTok(k, fl, (lexTextAdd(tu.g.text, [spelling]) | IS_DIGRAPH) >>> 0);
}

export function identifierAt(tu: Tu, p: usize, fl: u8): u64 {
  "use inline";
  let v: u32;
  const x: [u32, usize] = lexIdent(tu, p);
  const lhs = x[0];
  const lhs2 = x[1];
  v = lhs;
  tu.p = lhs2;
  const x2 = tu.g.text.room[tu.p];
  if (x2 === ch('"') || x2 === ch("\\")) return moreThanIdentifier(tu, p, newTok(IDENT, fl, v));
  return newTok(IDENT, fl, v);
}

/** A raw string, or a name with characters that are given by their numbers. `t` is what lies between `start` and `p`. */
export function moreThanIdentifier(tu: Tu, start: usize, t: u64): u64 {
  "use cold";
  const s = tu.g.text.bytes();
  let p: usize = tu.p;
  if (s[p] === ch('"')) {
    const prefix: Bytes = s.subarray(start, p);
    const raw: [Bytes, usize] | null | undefined = isPrefixOfRawString(prefix) ? partsOfRawString(s, p + 1) : undefined;
    const x: [Bytes, usize] | null = raw !== undefined ? raw : null;
    if (x === null) return t;
    const characters: Bytes = x[0];
    const end = x[1];
    const cooked = concat(prefix.subarray(0, prefix.length - 1), BYTES_22);
    for (const c of characters) {
      if (c === ch('"') || c === ch("\\")) {
        cooked.pushAll(ch("\\"), c);
      } else if (c === 10) {
        cooked.addText("\\n");
      } else {
        cooked.push(c);
      }
    }
    tu.p = end;
    return tokWithV(tokWithK(t, STR), lexTextAdd(tu.g.text, [cooked.bytes(), BYTES_22]));
  }
  const name = Buf.of(s.subarray(start, p));
  for (;;) {
    if (isId(s[p])) {
      name.push(s[p]);
      p++;
    } else {
      const x2 = s.subarray(p, p + 2);
      if (isText(x2, "\\u") || isText(x2, "\\U")) {
        const lent = new Ref<usize>(p);
        const lent2 = new Ref<boolean>(false);
        const result = unescape(s, lent, true, lent2);
        p = lent.value;
        const c: u32 | null = result !== null ? fromU32(result) : null;
        const text = utf8Of(c ?? ch("_"));
        for (let i = 0; i < text.length; i++) {
          name.push(text.charCodeAt(i));
        }
      } else {
        break;
      }
    }
  }
  tu.p = p;
  return tokWithV(t, internStr(tu, name.bytes()));
}
