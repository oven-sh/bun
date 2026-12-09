"use on demand";
import { type Bytes, cut, isSame } from "../../rust/bytes.ts";
import { at4, with4 } from "../../rust/lists.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../bun-core/index.ts";
import { isAlphaNum } from "./helpers.ts";
import type { EmphDelim } from "./inlines.ts";

class Scheme implements Value {
  constructor(
    readonly name: Bytes,
    readonly suffix: Bytes,
  ) {}
}

const SCHEMES: [Scheme, Scheme, Scheme] = [
  new Scheme(letters("http"), letters("//")),
  new Scheme(letters("https"), letters("//")),
  new Scheme(letters("ftp"), letters("//")),
];

const FIND_PERMISSIVE_AUTOLINK_TABLE: Lasting<Scheme[]> = [SCHEMES[0], SCHEMES[1], SCHEMES[2]];

export function isListBullet(c: u8): boolean {
  "use inline";
  return c === ch("-") || c === ch("+") || c === ch("*");
}

export function isListItemMark(c: u8): boolean {
  "use inline";
  return c === ch("-") || c === ch("+") || c === ch("*") || c === ch(".") || c === ch(")");
}

export class AutolinksAutolink implements Value {
  constructor(
    readonly beg: usize,
    readonly end: usize,
  ) {}
}

/**
 * Check that emphasis chars at autolink boundaries are actually resolved delimiters.
 * Called when the relaxed (allow_emph) pass found an autolink but the strict pass didn't.
 */
export function isEmphBoundaryResolved(content: Bytes, al: AutolinksAutolink, resolved: Lasting<EmphDelim[]>): boolean {
  // Check left boundary: if it's an emphasis char, it must be a resolved delimiter
  if (al.beg > 0) {
    const prev = content[al.beg - 1];
    if (prev === ch("*") || prev === ch("_") || prev === ch("~")) {
      if (!checkLeftBoundary(content, al.beg, false)) {
        // Left boundary failed strict check, emphasis char caused the relaxed match.
        // Verify it's actually resolved.
        let foundResolved: boolean = false;
        for (const item of resolved) {
          if (item.pos < al.beg && al.beg - 1 < item.pos + item.count && item.openCount + item.closeCount > 0) {
            foundResolved = true;
            break;
          }
        }
        if (!foundResolved) return false;
      }
    }
  }
  // Check right boundary: if it's an emphasis char, it must be a resolved delimiter
  if (al.end < content.length) {
    const next = content[al.end];
    if (next === ch("*") || next === ch("_") || next === ch("~")) {
      if (!checkRightBoundary(content, al.end, false)) {
        let foundResolved: boolean = false;
        for (const item of resolved) {
          if (item.pos <= al.end && al.end < item.pos + item.count && item.openCount + item.closeCount > 0) {
            foundResolved = true;
            break;
          }
        }
        if (!foundResolved) return false;
      }
    }
  }
  return true;
}

class ScanResult implements Value {
  constructor(
    readonly end: usize,
    readonly ok: boolean,
  ) {}
}

/** Scan a URL component (host, path, query, or fragment) following md4c's URL_MAP. */
function scanUrlComponent(
  content: Bytes,
  start: usize,
  startChar: u8,
  delimChar: u8,
  allowedNonalnum: Bytes,
  minComponents: u32,
  optionalEndChar: u8,
): ScanResult {
  let pos: usize = start;
  let nComponents: u32 = 0;
  // Check start character
  if (startChar !== 0) {
    if (pos >= content.length || content[pos] !== startChar) return new ScanResult(pos, minComponents === 0);
    if (minComponents > 0 && (pos + 1 >= content.length || !isAlphaNum(content[pos + 1]))) return new ScanResult(pos, minComponents === 0);
    pos++;
  }
  while (pos < content.length) {
    if (isAlphaNum(content[pos])) {
      if (nComponents === 0) nComponents = 1;
      pos++;
    } else if (
      isInSet(content[pos], allowedNonalnum) &&
      ((pos > 0 && (isAlphaNum(content[pos - 1]) || content[pos - 1] === ch(")") || isInSet(content[pos - 1], allowedNonalnum))) ||
        content[pos] === ch("(")) &&
      ((pos + 1 < content.length &&
        (isAlphaNum(content[pos + 1]) || content[pos + 1] === ch("(") || isInSet(content[pos + 1], allowedNonalnum))) ||
        content[pos] === ch(")"))
    ) {
      if (content[pos] === delimChar) nComponents = (nComponents + 1) >>> 0;
      pos++;
    } else {
      break;
    }
  }
  if (pos < content.length && optionalEndChar !== 0 && content[pos] === optionalEndChar) pos++;
  if (nComponents < minComponents) return new ScanResult(pos, false);
  return new ScanResult(pos, true);
}

function isInSet(c: u8, set: Bytes): boolean {
  "use inline";
  for (const s of set) if (c === s) return true;
  return false;
}

/**
 * 256-bit membership set over bytes; keeps the boundary checks below to a
 * couple of loads instead of per-call-site `match` jump tables.
 */
type AutolinksByteSet = [u64, u64, u64, u64];

function byteSetOf(bytes: Bytes): AutolinksByteSet {
  let words: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];
  let i: usize = 0;
  while (i < bytes.length) {
    const at = bytes[i] >> 6;
    words = with4(words, at, at4(words, at) | wrapU64(1n << u64(bytes[i] & 63)));
    i++;
  }
  return words;
}

function byteSetContains(self: AutolinksByteSet, c: u8): boolean {
  "use inline";
  return (at4(self, c >> 6) & wrapU64(1n << u64(c & 63))) !== 0n;
}

const EMPH_DELIMS: AutolinksByteSet = byteSetOf(letters("*_~"));
const LEFT_BOUNDARY: AutolinksByteSet = byteSetOf(letters(" \t\n\r\u000b\f({["));
const RIGHT_BOUNDARY: AutolinksByteSet = byteSetOf(letters(" \t\n\r\u000b\f)}]<.!?,;&"));

/**
 * Check left boundary for permissive autolinks.
 * When `allowEmph` is true, emphasis delimiters (*_~) are also valid boundaries.
 */
function checkLeftBoundary(content: Bytes, pos: usize, allowEmph: boolean): boolean {
  if (pos === 0) return true;
  const c = content[pos - 1];
  return byteSetContains(LEFT_BOUNDARY, c) || (allowEmph && byteSetContains(EMPH_DELIMS, c));
}

/**
 * Check right boundary for permissive autolinks.
 * When `allowEmph` is true, emphasis delimiters (*_~) are also valid boundaries.
 */
function checkRightBoundary(content: Bytes, pos: usize, allowEmph: boolean): boolean {
  if (pos >= content.length) return true;
  const c = content[pos];
  return byteSetContains(RIGHT_BOUNDARY, c) || (allowEmph && byteSetContains(EMPH_DELIMS, c));
}

/**
 * Detect permissive autolinks at the given position in content.
 * `pos` is the position of the trigger character ('@', ':', or '.').
 */
export function findPermissiveAutolink(content: Bytes, pos: usize, allowEmph: boolean): AutolinksAutolink | null {
  if (pos >= content.length) return null;
  const c = content[pos];
  if (c === ch(":")) {
    // URL autolink: check for http://, https://, ftp://
    for (const scheme of FIND_PERMISSIVE_AUTOLINK_TABLE) {
      const slen = scheme.name.length;
      const suflen = scheme.suffix.length;
      if (pos >= slen && pos + 1 + suflen < content.length) {
        if (
          eqlCaseInsensitiveAsciiCheckLength(cut(content, pos - slen, pos), scheme.name) &&
          isSame(cut(content, pos + 1, pos + 1 + suflen), scheme.suffix)
        ) {
          const beg = pos - slen;
          if (!checkLeftBoundary(content, beg, allowEmph)) continue;
          let end: usize = pos + 1 + suflen;
          // Scan URL components: host (mandatory), path, query, fragment
          const host = scanUrlComponent(content, end, 0, ch("."), letters(".-_"), 2, 0);
          if (!host.ok) continue;
          end = host.end;
          const path = scanUrlComponent(content, end, ch("/"), ch("/"), letters("/.-_~*+%"), 0, ch("/"));
          end = path.end;
          const query = scanUrlComponent(content, end, ch("?"), ch("&"), letters("&.-+_=()~*%"), 1, 0);
          end = query.end;
          const frag = scanUrlComponent(content, end, ch("#"), 0, letters(".-+_~*%"), 1, 0);
          end = frag.end;
          end = postProcessAutolinkEnd(content, beg, end);
          if (!checkRightBoundary(content, end, allowEmph)) continue;
          return new AutolinksAutolink(beg, end);
        }
      }
    }
  } else {
    if (c === ch("@")) {
      // Email autolink: scan backward for username, forward for domain
      if (pos === 0 || pos + 3 >= content.length) return null;
      if (!isAlphaNum(content[pos - 1]) || !isAlphaNum(content[pos + 1])) return null;
      // Scan backward for username
      let beg: usize = pos;
      while (beg > 0) {
        if (
          isAlphaNum(content[beg - 1]) ||
          (beg >= 2 && isAlphaNum(content[beg - 2]) && isInSet(content[beg - 1], letters(".-_+")) && isAlphaNum(content[beg]))
        ) {
          beg--;
        } else {
          break;
        }
      }
      if (beg === pos) return null;
      if (!checkLeftBoundary(content, beg, allowEmph)) return null;
      // Scan forward for domain (host component only for email)
      const host = scanUrlComponent(content, pos + 1, 0, ch("."), letters(".-_"), 2, 0);
      if (!host.ok) return null;
      const end = host.end;
      if (!checkRightBoundary(content, end, allowEmph)) return null;
      return new AutolinksAutolink(beg, end);
    }
    if (c === ch(".")) {
      // WWW autolink: check for "www." prefix
      if (pos < 3) return null;
      if (!eqlCaseInsensitiveAsciiCheckLength(cut(content, pos - 3, pos), letters("www"))) return null;
      const beg = pos - 3;
      if (!checkLeftBoundary(content, beg, allowEmph)) return null;
      // Scan URL components starting from after the '.'
      let end: usize = pos + 1;
      const host = scanUrlComponent(content, end, 0, ch("."), letters(".-_"), 1, 0);
      if (!host.ok) return null;
      end = host.end;
      const path = scanUrlComponent(content, end, ch("/"), ch("/"), letters("/.-_~*+%"), 0, ch("/"));
      end = path.end;
      const query = scanUrlComponent(content, end, ch("?"), ch("&"), letters("&.-+_=()~*%"), 1, 0);
      end = query.end;
      const frag = scanUrlComponent(content, end, ch("#"), 0, letters(".-+_~*%"), 1, 0);
      end = frag.end;
      end = postProcessAutolinkEnd(content, beg, end);
      if (!checkRightBoundary(content, end, allowEmph)) return null;
      return new AutolinksAutolink(beg, end);
    }
  }
  // empty username
  return null;
}

/** GFM post-processing: trim trailing unbalanced `)` and entity-like suffixes from autolink URLs. */
function postProcessAutolinkEnd(content: Bytes, beg: usize, endIn: usize): usize {
  let end: usize = endIn;
  // Trim trailing entity-like suffixes.
  // GFM spec: "If an autolink ends in a semicolon (;), we check to see if it
  // appears to resemble an entity reference; if the preceding text is &
  // followed by one or more alphanumeric characters."
  // Case 1: URL itself ends with `;` (e.g., `&hl;` was fully scanned)
  if (end > beg && content[end - 1] === ch(";")) {
    let j: usize = end - 2;
    while (j > beg && isAlphaNum(content[j])) j--;
    if (j >= beg && content[j] === ch("&")) end = j;
  }
  // Case 2: `;` is the next char after URL end (scanner stopped before `;`)
  // e.g., URL = `commonmark&hl`, next char is `;` → trim `&hl`
  if (end < content.length && content[end] === ch(";") && end > beg) {
    let j: usize = end - 1;
    while (j > beg && isAlphaNum(content[j])) j--;
    if (j >= beg && content[j] === ch("&")) end = j;
  }
  // Trim trailing unbalanced `)`: count all ( and ) in the URL.
  // If closing > opening, remove trailing ) until balanced.
  let open: i32 = 0;
  let close: i32 = 0;
  for (let i = beg; i < end; i++) {
    const ch_ = content[i];
    if (ch_ === ch("(")) open = (open + 1) | 0;
    if (ch_ === ch(")")) close = (close + 1) | 0;
  }
  while (end > beg && content[end - 1] === ch(")") && close > open) {
    end--;
    close = (close - 1) | 0;
  }
  return end;
}
