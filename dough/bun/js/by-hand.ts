// What has not been translated, since it depends on addresses, on traits of other crates or on tables that are made while compiling
import { ch, fixedOf, offsetWithin, u64 } from "dough";
import { Cursor, bytesOf, display, hexDigitValue, wtf8SequenceLength } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { SourceRange } from "./ast.ts";
import type { Source } from "./ast.ts";
import { CallUnwrap } from "./ast-e.ts";
import { ExprTag } from "./ast-expr.ts";
import type { Expr, ExprData } from "./ast-expr.ts";
import type { Decl } from "./ast-g.ts";
import type { SLocal } from "./ast-s.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import { makeKeywords } from "./base/keywords.ts";
import type { Keyword } from "./base/keywords.ts";
import type { Log } from "./base/log.ts";
import { JSX_ENTITIES, KEYWORDS, PURE_GLOBALS } from "./base/names.ts";
import { MOST_SLICED, RefTag, newRef, refOfSlice } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { STRICT_MODE_RESERVED_WORDS, multibyteAt } from "./base/text.ts";
import { Format } from "./options-types-bundle-enums.ts";
import { DefineData, DefineOptions } from "./parser.ts";
import type { Define } from "./parser.ts";
import type { Lexer } from "./parser-lexer.ts";
import type { P } from "./parser-p.ts";

export function addLexerError(lexer: Lexer, loc: int, length: i32, text: string): void {
  "use cold";
  if (lexer.isLogDisabled || loc === lexer.prevErrorLoc) return;
  lexer.log.error(lexer.source, new SourceRange(loc as i32, length), text);
  lexer.prevErrorLoc = loc as i32;
}

export function addSyntaxError(lexer: Lexer, loc: int, text: string): never {
  "use cold";
  addLexerError(lexer, loc, 0, text);
  throw new ThrownFailure(Failure.SyntaxError);
}

export function syntaxError(lexer: Lexer): never {
  "use cold";
  if (lexer.log.errors === 0) addLexerError(lexer, lexer.start, 0, "Syntax Error");
  throw new ThrownFailure(Failure.SyntaxError);
}

export function invalidEscape(c: i32): string {
  if (c === ch('"')) return "Unexpected escaped double quote '\"'";
  if (c === ch("'")) return 'Unexpected escaped single quote "\'"';
  if (c === ch("`")) return "Unexpected escaped backtick '`'";
  return c === ch("\\") ? "Unexpected escaped backslash '\\'" : "Unexpected escape sequence";
}

function nextOfSeveralBytes(lexer: Lexer, contents: Uint8Array): i32 {
  "use noinline";
  const c = multibyteAt(contents, lexer.current);
  lexer.current += c === 0xfffd ? 1 : wtf8SequenceLength(contents[lexer.current]);
  return c;
}

export function nextCodePoint(lexer: Lexer, contents: Uint8Array): i32 {
  "use inline";
  const at = lexer.current;
  if (at >= contents.length) {
    lexer.end = contents.length;
    return -1;
  }
  lexer.end = at;
  const first = contents[at];
  if (first >= 0x80) return nextOfSeveralBytes(lexer, contents);
  lexer.current = at + 1;
  return first;
}

export function checkLength(source: Source, log: Log): void {
  if (source.contents.length <= 0x7fffffff) return;
  log.errorAt(source, -1, "File is too large to parse (2 GiB maximum)");
  throw new ThrownFailure(Failure.ParserError);
}

export function storeNameInRef(p: P, name: Bytes): SymbolRef {
  const uses = p.parsePassSymbolUses;
  if (p.typescript && p.scanOnly && uses !== null) {
    const at = uses.indexOf(name);
    if (at >= 0) uses.values[at] = uses.values[at].withUsed(true);
  }
  const offset = offsetWithin(p.lexer.contents, name);
  if (offset >= 0 && name.length <= MOST_SLICED) return refOfSlice(offset, name.length);
  return newRef(p.allocatedNames.push(name) - 1, p.source.index, RefTag.AllocatedName);
}

/** -1 if it is no number, -2 if it does not fit. */
function numberOfEntity(text: Uint8Array, base: int): int {
  const digits = text.length > 0 && (text[0] === ch("+") || text[0] === ch("-")) ? text.subarray(1) : text;
  if (digits.length === 0 || digits[0] === ch("_") || digits[digits.length - 1] === ch("_")) return -1;
  let n = 0;
  for (const c of digits) {
    if (c === ch("_")) continue;
    const digit = hexDigitValue(c);
    if (digit === null || digit >= base) return -1;
    n = Math.min(n * base + digit, 0x110000);
  }
  return n > 0x10ffff || (n > 0 && text[0] === ch("-")) ? -2 : n;
}

let keywords: Fixed<Keyword> | null = null;
let entities: BytesMap<i32> | null = null;
let pureGlobals: BytesMap<DefineData> | null = null;

/** Tasks cannot make them. */
export const keywordTable = (): Fixed<Keyword> => keywords!;

export function makeTables(): void {
  if (entities !== null) return;
  keywords = makeKeywords();
  const byName = new BytesMap<i32>();
  for (const entity of JSX_ENTITIES.split(" "))
    byName.set(bytesOf(entity.slice(0, entity.indexOf("="))), Number(entity.slice(entity.indexOf("=") + 1)) | 0);
  entities = byName;
  const define = (value: ExprData, isValueless: boolean, canBeRemoved: boolean): DefineData =>
    DefineData.init(new DefineOptions(null, value, isValueless, canBeRemoved, CallUnwrap.Never, false));
  const globals = new BytesMap<DefineData>();
  const pure = define({ kind: ExprTag.EUndefined }, true, true);
  for (const name of PURE_GLOBALS.split(" ")) globals.set(bytesOf(name), pure);
  globals.set(bytesOf("undefined"), define({ kind: ExprTag.EUndefined }, false, true));
  globals.set(bytesOf("NaN"), define({ kind: ExprTag.ENumber, value: NaN }, false, false));
  globals.set(bytesOf("Infinity"), define({ kind: ExprTag.ENumber, value: Infinity }, false, false));
  pureGlobals = globals;
}

export function maybeDecodeJsxEntity(lexer: Lexer, text: Uint8Array, cursor: Cursor): void {
  const rest = text.subarray(cursor.i + cursor.width);
  const length = rest.indexOf(ch(";"));
  if (length <= 0) return;
  const entity = rest.subarray(0, length);
  if (entity[0] === ch("#")) {
    const isHex = length > 2 && entity[1] === ch("x");
    const c = numberOfEntity(entity.subarray(isHex ? 2 : 1), isHex ? 16 : 10);
    if (c < 0)
      addLexerError(lexer, lexer.start, 0, (c === -1 ? "Invalid JSX entity escape: " : "JSX entity escape is too big: ") + display(entity));
    cursor.c = c < 0 ? 0xfffd : c;
    cursor.i += length + 1;
    cursor.width = 1;
    return;
  }
  const c = entities!.get(entity);
  if (c === null) return;
  cursor.c = c;
  cursor.i += length + 1;
}

export function defineFor(define: Define, name: Uint8Array): DefineData | null {
  return define.identifiers.get(name) ?? pureGlobals!.get(name);
}

const placeInFilter = (name: Uint8Array): Int<0, 4095> =>
  name.length === 0 ? 0 : (Math.imul(name.length, 131) ^ (name[0] * 31) ^ (name[name.length - 1] * 7)) & 4095;

export function addToFilter(filter: Uint8Array, name: Uint8Array): void {
  filter[placeInFilter(name)] = 1;
}

export function mayBeInFilter(filter: Uint8Array, name: Uint8Array): boolean {
  return filter[placeInFilter(name)] !== 0;
}

export const macros = { areRefused: (): boolean => false };

export function callMacro(p: P, importRecord: u32, caller: Expr, name: Uint8Array): Expr {
  if (macros.areRefused()) p.log.errorAt(p.source, caller.loc, "Macros cannot be used with --disallow-code-generation-from-strings=strict");
  else p.log.errorAt(p.source, caller.loc, `Cannot run the macro "${display(name)}" of "${display(p.importRecords[importRecord].path.text)}"`);
  throw new ThrownFailure(Failure.MacroFailed);
}

export function fileUrl(path: Uint8Array): string {
  let url = "file://";
  for (const c of path) {
    const isPlain = c > 0x20 && c < 0x7f && !'"#%<>?\\^`{}'.includes(String.fromCharCode(c));
    url += isPlain ? String.fromCharCode(c) : "%" + c.toString(16).toUpperCase().padStart(2, "0");
  }
  return url;
}

export function truncatedHash(hash: u64): string {
  let text = "";
  for (let i = 0; i < 64; i += 8) text += "0123456789abcdefghjkmnpqrstvwxyz"[Number((hash >> u64(i)) & 31n) | 0];
  return text;
}

export function membersIfDifferent(original: Fixed<Bytes>, text: Bytes): Fixed<Bytes> | null {
  const members = display(text)
    .split(".")
    .filter(member => member !== "");
  return members.length === 0 ? null : fixedOf<Bytes>(members.map(member => new TextEncoder().encode(member)));
}

export function initialReservedNames(format: Format): BytesMap<u32> {
  const names = new BytesMap<u32>();
  const extras = (format === Format.Cjs ? "exports module " : "") + "Promise Require NaN Infinity undefined";
  for (const name of [...KEYWORDS.split(" "), ...STRICT_MODE_RESERVED_WORDS, ...extras.split(" ")]) names.set(bytesOf(name), 1);
  return names;
}

export function scanSmall(out: Inline<Int32Array, 256>, text: Uint8Array, delta: i32): void {
  for (const c of text) out[c] += delta;
}

/** A run of one byte does not wait for one counter. */
export function scanBig(out: Inline<Int32Array, 256>, text: Uint8Array, delta: i32): void {
  const counts: Inline<Int32Array, 1024> = new Int32Array(1024);
  let rest = text.subarray(0);
  for (; rest.length >= 8; rest = rest.subarray(8)) {
    counts[rest[0]]++;
    counts[256 + rest[1]]++;
    counts[512 + rest[2]]++;
    counts[768 + rest[3]]++;
    counts[rest[4]]++;
    counts[256 + rest[5]]++;
    counts[512 + rest[6]]++;
    counts[768 + rest[7]]++;
  }
  scanSmall(out, rest, delta);
  for (let c = 0; c < 256; c++) out[c] += Math.imul(counts[c] + counts[256 + c] + counts[512 + c] + counts[768 + c], delta);
}

/** How often there is each of the 64 bytes that names are made of */
export function inNames(counts: Inline<Int32Array, 256>): Int32Array {
  const out = new Int32Array(64);
  out.set(counts.subarray(ch("a"), ch("z") + 1));
  out.set(counts.subarray(ch("A"), ch("Z") + 1), 26);
  out.set(counts.subarray(ch("0"), ch("9") + 1), 52);
  out[62] = counts[ch("_")];
  out[63] = counts[ch("$")];
  return out;
}

/** The declarations of a statement while they are being added to and taken from */
export class OpenDecls implements Value {
  private owner: SLocal | null = null;
  private decls: Decl[] = [];

  count(local: SLocal): usize {
    return local === this.owner ? this.decls.length : local.decls.length;
  }

  last(local: SLocal): Decl {
    return local === this.owner ? this.decls[this.decls.length - 1] : local.decls[local.decls.length - 1];
  }

  close(): void {
    const owner = this.owner;
    if (owner !== null) owner.decls = fixedOf(this.decls);
    this.owner = null;
  }

  private open(local: SLocal): void {
    if (local === this.owner) return;
    this.close();
    this.decls.length = 0;
    for (const decl of local.decls) this.decls.push(decl);
    this.owner = local;
  }

  add(local: SLocal, more: Fixed<Decl>): void {
    this.open(local);
    for (const decl of more) this.decls.push(decl);
  }

  pop(local: SLocal): void {
    this.open(local);
    this.decls.pop();
  }
}
