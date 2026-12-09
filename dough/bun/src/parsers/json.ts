"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric, isAsciiBlank, isText } from "../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../rust/core.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  type ArrayJSON,
  EArray,
  EObject,
  EString,
  JsonTape,
  type JsonValue,
  JsonValueKind,
  Null,
  ObjectJSON,
  type TapeAlloc,
  TapeAllocKind,
  Undefined,
  jsonValueAsStr,
  ownKeyPropertyFlags,
} from "../ast/e.ts";
import { ErrorKind as AstErrorErrorKind, ThrownAstErrorError } from "../ast/error.ts";
import { DataKind, Expr } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import {
  AddErrorOptions,
  Indentation,
  IndentationCharacter,
  Kind0,
  LOC_EMPTY,
  type Loc,
  type Log,
  Source,
  usize2loc,
} from "../ast/index.ts";
import { storeRefGet, storeRefGet2 } from "../ast/nodes.ts";
import { MetadataKind } from "../ast/ts.ts";
import { Cursor, NewCodePointIterator, indexOf } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { parseClassic as parsersJsonParseClassic, rehome } from "../model/parsers/json.ts";
import { StructuralIndexNew } from "../model/parsers/json-index.ts";
import { ParserNew, intoTape } from "../model/parsers/json-stage2.ts";
import { ErrorKind as ParsersErrorErrorKind, type ParsersErrorError, ThrownParsersErrorError, errorFrom_1 } from "./error.ts";
import { type IndexError, IndexErrorKind, type StructuralIndex, isLsPs } from "./json-index.ts";
import { decodeAutoQuoted, isExoticWhitespace, parserUnexpectedHere } from "./json-stage2.ts";

export class JSONOptions implements Value {
  constructor(
    readonly allowComments: boolean,
    readonly allowTrailingCommas: boolean,
    readonly ignoreLeadingEscapeSequences: boolean,
    readonly jsonWarnDuplicateKeys: boolean,
    readonly wasOriginallyMacro: boolean,
    readonly guessIndentation: boolean,
    readonly recordValueLocs: boolean,
  ) {}

  withJsonWarnDuplicateKeys(value: boolean): JSONOptions {
    "use inline";
    return new JSONOptions(
      this.allowComments,
      this.allowTrailingCommas,
      this.ignoreLeadingEscapeSequences,
      /* jsonWarnDuplicateKeys */ value,
      this.wasOriginallyMacro,
      this.guessIndentation,
      this.recordValueLocs,
    );
  }
}

const JSONOPTIONS_DEFAULT: JSONOptions = new JSONOptions(
  /* allowComments */ false,
  /* allowTrailingCommas */ false,
  /* ignoreLeadingEscapeSequences */ false,
  /* jsonWarnDuplicateKeys */ true,
  /* wasOriginallyMacro */ false,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

const JSON_OPTS: JSONOptions = JSONOPTIONS_DEFAULT;

const DOTENV_JSON_OPTS: JSONOptions = new JSONOptions(
  /* allowComments */ false,
  /* allowTrailingCommas */ true,
  /* ignoreLeadingEscapeSequences */ true,
  /* jsonWarnDuplicateKeys */ true,
  /* wasOriginallyMacro */ false,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

const TSCONFIG_OPTS: JSONOptions = new JSONOptions(
  /* allowComments */ true,
  /* allowTrailingCommas */ true,
  /* ignoreLeadingEscapeSequences */ false,
  /* jsonWarnDuplicateKeys */ true,
  /* wasOriginallyMacro */ false,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

const MACRO_JSON_OPTS: JSONOptions = new JSONOptions(
  /* allowComments */ true,
  /* allowTrailingCommas */ true,
  /* ignoreLeadingEscapeSequences */ false,
  /* jsonWarnDuplicateKeys */ false,
  /* wasOriginallyMacro */ true,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

export const PACKAGE_JSON_OPTS: JSONOptions = new JSONOptions(
  /* allowComments */ true,
  /* allowTrailingCommas */ true,
  /* ignoreLeadingEscapeSequences */ false,
  /* jsonWarnDuplicateKeys */ true,
  /* wasOriginallyMacro */ false,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

function emptyObjectExpr(): Expr {
  return Expr.init(EObject.default2(), 0, ownIntoDataStore);
}

/** A parsed immutable-AST JSON document: the root expression plus the `E.JsonTape` it borrows. */
export class ParsedJson implements Value {
  constructor(
    readonly root: Expr,
    readonly tape: Pinned<JsonTape> | null,
  ) {}

  /** Strict JSON. */
  static parseJson(source: Pinned<Source>, log: Log): ParsedJson | ThrownParsersErrorError {
    "use inline";
    const result = parseToRows(source, log, JSON_OPTS, false);
    if (result instanceof ThrownParsersErrorError) return result;
    return result;
  }

  /** JSONC, with nothing but whitespace and comments after the value. */
  static parseJsoncDocument(source: Pinned<Source>, log: Log): ParsedJson | ThrownParsersErrorError {
    "use inline";
    const result = parseToRows(source, log, TSCONFIG_OPTS, true);
    if (result instanceof ThrownParsersErrorError) return result;
    return result;
  }

  /** A document fetched from an npm registry: strict JSON with no duplicate-key warnings. */
  static parseNpmManifest(source: Pinned<Source>, log: Log): ParsedJson | ThrownParsersErrorError {
    "use inline";
    const result = parseToRows(source, log, MANIFEST_OPTS, false);
    if (result instanceof ThrownParsersErrorError) return result;
    return result;
  }
}

export class ParseOutput implements Value {
  constructor(
    readonly root: Expr,
    readonly tape: Pinned<JsonTape> | null,
    readonly indentation: Indentation,
  ) {}

  withRoot(value: Expr): ParseOutput {
    "use inline";
    return new ParseOutput(value, this.tape, this.indentation);
  }

  withTape(value: Pinned<JsonTape> | null): ParseOutput {
    "use inline";
    return new ParseOutput(this.root, value, this.indentation);
  }
}

function parseImpl(source: Pinned<Source>, log: Log, opts: JSONOptions, checkLen: boolean): ParseOutput | ThrownParsersErrorError {
  "use inline";
  const result = parseImplIn(source, log, opts, checkLen, { kind: TapeAllocKind.Global });
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

function parseImplIn(
  source: Pinned<Source>,
  log: Log,
  opts: JSONOptions,
  checkLen: boolean,
  tapeAlloc: TapeAlloc,
): ParseOutput | ThrownParsersErrorError {
  const contents = cowDeref_U8s(source.contents);
  let opts2 = opts;
  if (opts2.jsonWarnDuplicateKeys && source.path.isNodeModule()) opts2 = opts2.withJsonWarnDuplicateKeys(false);
  const sidx = pinned(StructuralIndexNew(contents));
  const e = sidx.indexError;
  if (e !== null) return new ThrownParsersErrorError(reportIndexError(e, source, log));
  const logMark = log.errors;
  const logMark2 = log.msgs.length;
  const result = runStage2(source, log, sidx, opts2, checkLen, tapeAlloc);
  const sidxE = sidx.indexError;
  if (sidxE !== null) {
    const indexError = sidxE;
    const pos =
      indexError.kind === IndexErrorKind.UnterminatedBlockComment || indexError.kind === IndexErrorKind.UnexpectedSlash
        ? indexError.pos
        : 0;
    if (!(!opts2.allowComments && sidx.firstComment !== null && usizeOfInt(sidx.firstComment.loc) < pos)) {
      let found: boolean = false;
      for (let i = logMark2; i < log.msgs.length; i++) {
        const m = log.msgs.room[i];
        if (m.kind !== Kind0.Err) continue;
        const l = m.data.location;
        if (l === null) continue;
        if (l.offset + Math.max(l.length, 1) <= pos) {
          found = true;
          break;
        }
      }
      if (!found) {
        let i: usize = logMark2;
        while (i < log.msgs.length) {
          if (log.msgs.room[i].kind === Kind0.Err) log.msgs.remove(i);
          else i++;
        }
        log.errors = logMark;
        return new ThrownParsersErrorError(reportIndexError(sidxE, source, log));
      }
      return new ThrownParsersErrorError({ kind: ParsersErrorErrorKind.SyntaxError });
    }
  }
  if (!opts2.allowComments) {
    const range = sidx.firstComment;
    if (range !== null) {
      let best: usize | null = null;
      let top: usize | null = null;
      for (let i = logMark2; i < log.msgs.length; i++) {
        const m = log.msgs.room[i];
        if (m.kind !== Kind0.Err) continue;
        const location = m.data.location;
        if (location === null) continue;
        const key = location.offset;
        if (top === null || orderOf(key, top) < 0) {
          best = location.offset;
          top = key;
        }
      }
      if (best === null || (best | 0) >= range.loc) {
        let i: usize = logMark2;
        while (i < log.msgs.length) {
          if (log.msgs.room[i].kind === Kind0.Err) log.msgs.remove(i);
          else i++;
        }
        log.errors = logMark;
        log.addErrorFmtOpts(
          "JSON does not support comments",
          new AddErrorOptions(source, range.loc, range.len, /* redactSensitiveInformation */ false),
        );
        return new ThrownParsersErrorError({ kind: ParsersErrorErrorKind.SyntaxError });
      }
    }
  }
  if (sidx.indexError !== null || (!(result instanceof ThrownParsersErrorError) && log.errors > logMark)) {
    return new ThrownParsersErrorError({ kind: ParsersErrorErrorKind.SyntaxError });
  }
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

function runStage2(
  source: Pinned<Source>,
  log: Log,
  sidx: Pinned<StructuralIndex>,
  opts: JSONOptions,
  checkLen: boolean,
  tapeAlloc: TapeAlloc,
): ParseOutput | ThrownParsersErrorError {
  const parser = pinned(ParserNew(source, log, sidx, opts, tapeAlloc));
  const root = parser.parseValue();
  if (root instanceof ThrownParsersErrorError) return root;
  if (checkLen && !parser.atTrailingEnd()) return new ThrownParsersErrorError(parserUnexpectedHere(parser));
  return new ParseOutput(
    root,
    intoTape(parser),
    opts.guessIndentation ? guessIndentation(cowDeref_U8s(source.contents)) : Indentation.default(),
  );
}

function reportIndexError(err: IndexError, source: Pinned<Source>, log: Log): ParsersErrorError {
  "use cold";
  switch (err.kind) {
    case IndexErrorKind.UnterminatedBlockComment:
      log.addErrorFmtOpts(
        'Expected "*/" to terminate multi-line comment',
        new AddErrorOptions(source, usize2loc(cowDeref_U8s(source.contents).length), /* len */ 0, /* redactSensitiveInformation */ false),
      );
      break;
    case IndexErrorKind.UnexpectedSlash:
      log.addErrorFmtOpts(
        "Unsupported syntax: Operators are not allowed in JSON",
        new AddErrorOptions(source, usize2loc(err.pos + 1), /* len */ 0, /* redactSensitiveInformation */ false),
      );
      break;
    case IndexErrorKind.DocumentTooLarge:
      log.addErrorFmtOpts(
        "JSON document is too large to parse (2 GiB maximum)",
        new AddErrorOptions(source, /* loc */ 0, /* len */ 0, /* redactSensitiveInformation */ false),
      );
      break;
  }
  return { kind: ParsersErrorErrorKind.SyntaxError };
}

export function guessIndentation(s: Bytes): Indentation {
  let i: usize = 0;
  while (i < s.length) {
    if (s[i] === ch('"') || s[i] === ch("'")) {
      const q = s[i];
      i++;
      while (i < s.length && s[i] !== q) i += s[i] === ch("\\") ? 2 : 1;
      i++;
      continue;
    }
    if (s[i] === ch("/")) {
      const at = i + 1;
      if (at < s.length && s[at] === ch("/")) {
        i += 2;
        while (i < s.length && s[i] !== 10) i++;
        continue;
      }
    }
    if (s[i] === ch("/")) {
      const at = i + 1;
      if (at < s.length && s[at] === ch("*")) {
        const close = indexOf(cut(s, i + 2), letters("*/"));
        if (close === null) return Indentation.default();
        i += 2 + close + 2;
        continue;
      }
    }
    if (s[i] === 10) {
      i++;
      while (i < s.length && (s[i] === 10 || s[i] === 13)) i++;
      if (i < s.length && (s[i] === ch(" ") || s[i] === 9)) {
        const character = s[i] === ch(" ") ? IndentationCharacter.Space : IndentationCharacter.Tab;
        const ch_ = s[i];
        let scalar: usize = 0;
        while (i < s.length && s[i] === ch_) {
          i++;
          scalar++;
        }
        return new Indentation(scalar, 0, character);
      }
      continue;
    }
    i++;
  }
  return Indentation.default();
}

/** Parse JSON into the classic `E.Object` / `E.Array` AST, with every string stored as UTF-8. */
export function parseUtf8(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  const result = parseUtf8Impl(source, log, false);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

export function parseUtf8Impl<CHECK_LEN extends Exact<boolean>>(
  source: Pinned<Source>,
  log: Log,
  checkLen: CHECK_LEN,
): Expr | ThrownParsersErrorError {
  "use inline";
  if (cowDeref_U8s(source.contents).length === 0) return emptyObjectExpr();
  const result = parsersJsonParseClassic(source, log, JSON_OPTS, checkLen);
  if (result instanceof ThrownParsersErrorError) return result;
  return result.root;
}

export function parseClassic(
  source: Pinned<Source>,
  log: Log,
  opts: JSONOptions,
  checkLen: boolean,
): ParseOutput | ThrownParsersErrorError {
  const opts2 = new JSONOptions(
    opts.allowComments,
    opts.allowTrailingCommas,
    opts.ignoreLeadingEscapeSequences,
    opts.jsonWarnDuplicateKeys,
    opts.wasOriginallyMacro,
    opts.guessIndentation,
    /* recordValueLocs */ true,
  );
  const result = parseImpl(source, log, opts2, checkLen);
  if (result instanceof ThrownParsersErrorError) return result;
  let out = result;
  const root = materializeImpl(out.root, source, opts2.wasOriginallyMacro);
  if (root instanceof ThrownParsersErrorError) {
    const e = root.error;
    log.addErrorFmtOpts(
      "JSON document is too deeply nested",
      new AddErrorOptions(source, out.root.loc, /* len */ 0, /* redactSensitiveInformation */ false),
    );
    return new ThrownParsersErrorError(e);
  }
  out = out.withRoot(root);
  out = out.withTape(null);
  return out;
}

/** For a tree that outlives the next reset of the thread-local `Store`. */
export function cloneOutOfStore(root: Expr, source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  try {
    return root.deepClone();
  } catch (e) {
    if (!(e instanceof ThrownAstErrorError)) throw e;
    const err = e.error;
    let error: ParsersErrorError;
    if (err.kind === AstErrorErrorKind.Alloc) {
      error = errorFrom_1();
    } else {
      log.addErrorFmt(source, root.loc, "JSON document is too deeply nested");
      error = { kind: ParsersErrorErrorKind.StackOverflow };
    }
    return new ThrownParsersErrorError(error);
  }
}

/** JSONC (comments and trailing commas). */
export function parsedJsonParseJsonc(source: Pinned<Source>, log: Log): ParsedJson | ThrownParsersErrorError {
  "use inline";
  const result = parseToRows(source, log, TSCONFIG_OPTS, false);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

/** package.json (comments & trailing commas allowed). */
export function parsedJsonParsePackageJson(source: Pinned<Source>, log: Log): ParsedJson | ThrownParsersErrorError {
  "use inline";
  const result = parseToRows(source, log, PACKAGE_JSON_OPTS, false);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

const MANIFEST_OPTS: JSONOptions = new JSONOptions(
  /* allowComments */ false,
  /* allowTrailingCommas */ false,
  /* ignoreLeadingEscapeSequences */ false,
  /* jsonWarnDuplicateKeys */ false,
  /* wasOriginallyMacro */ false,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

/** `ParsedJson.parseJson`, with the whole document (tape included) allocated in `arena`. */
export function parseJsonIntoArena(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  "use inline";
  const result = parseToRowsIn(source, log, JSON_OPTS);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

/** `parseJsonIntoArena` for the JSONC dialect (comments, trailing commas). */
export function parseJsoncIntoArena(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  "use inline";
  const result = parseToRowsIn(source, log, TSCONFIG_OPTS);
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

function parseToRows(source: Pinned<Source>, log: Log, opts: JSONOptions, checkLen: boolean): ParsedJson | ThrownParsersErrorError {
  if (cowDeref_U8s(source.contents).length === 0) {
    const tape = pinned(JsonTape.empty());
    const root = Expr.init(ObjectJSON.new(tape.rootPtr(), 0, 0, true, LOC_EMPTY), 0, ownIntoDataStore);
    return new ParsedJson(root, tape);
  }
  const out = parseImpl(source, log, opts, checkLen);
  if (out instanceof ThrownParsersErrorError) return out;
  return new ParsedJson(out.root, out.tape);
}

function parseToRowsIn(source: Pinned<Source>, log: Log, opts: JSONOptions): Expr | ThrownParsersErrorError {
  const tapeAlloc: TapeAlloc = { kind: TapeAllocKind.Arena };
  if (cowDeref_U8s(source.contents).length === 0) {
    const tape = alloc<Pinned<JsonTape>>(JsonTape.emptyIn(tapeAlloc));
    return Expr.init(ObjectJSON.new(tape.rootPtr(), 0, 0, true, LOC_EMPTY), 0, ownIntoDataStore);
  }
  const result = parseImplIn(source, log, opts, false, tapeAlloc);
  if (result instanceof ThrownParsersErrorError) return result;
  return result.root;
}

/** Parse package.json (comments & trailing commas allowed) into the classic `E.Object` AST. */
export function parsePackageJsonUtf8(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  if (cowDeref_U8s(source.contents).length === 0) return emptyObjectExpr();
  const result = parsersJsonParseClassic(source, log, PACKAGE_JSON_OPTS, false);
  if (result instanceof ThrownParsersErrorError) return result;
  return result.root;
}

export class JsonResult implements Value {
  constructor(
    readonly root: Expr,
    readonly indentation: Indentation,
  ) {}
}

/** package.json with runtime options, into the classic AST plus the document's guessed indentation. */
export function parsePackageJsonUtf8WithOpts(opts: JSONOptions, source: Pinned<Source>, log: Log): JsonResult | ThrownParsersErrorError {
  if (cowDeref_U8s(source.contents).length === 0) return new JsonResult(emptyObjectExpr(), Indentation.default());
  const out = parsersJsonParseClassic(source, log, opts, false);
  if (out instanceof ThrownParsersErrorError) return out;
  return new JsonResult(out.root, out.indentation);
}

/** The strings of the result are in `bump`: `json` belongs to an object that the next macro can free. */
export function parseForMacro(json: Bytes, log: Log): Expr | ThrownParsersErrorError {
  if (json.length === 0) return emptyObjectExpr();
  const source = pinned(Source.initPathString(letters("fetch.json"), allocSliceCopy2(json)));
  const result = parsersJsonParseClassic(source, log, MACRO_JSON_OPTS, false);
  if (result instanceof ThrownParsersErrorError) return result;
  return result.root;
}

/** `tsconfig.json` / `.jsonc` (comments, trailing commas) into the classic `E.Object` AST. */
export function parseTsConfig(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  "use inline";
  if (cowDeref_U8s(source.contents).length === 0) return emptyObjectExpr();
  const result = parsersJsonParseClassic(source, log, TSCONFIG_OPTS, false);
  if (result instanceof ThrownParsersErrorError) return result;
  return result.root;
}

/** `.env` / `--define` values: JSON, keywords, or an implicitly-quoted string. */
export function parseEnvJson(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  const contents = cowDeref_U8s(source.contents);
  if (contents.length === 0) return emptyObjectExpr();
  if (contents.length >= 2 && contents[0] === ch("\\") && (contents[1] === 34 || contents[1] === 39)) {
    const quote = contents[1] as u8;
    const unescaped = pinned(new Buf(contents.length));
    unescaped.add(cut(contents, 1));
    const n = unescaped.length;
    if (n >= 3 && unescaped.room[n - 2] === ch("\\") && unescaped.room[n - 1] === quote) {
      unescaped.truncate(n - 2);
      unescaped.push(quote);
    }
    const rewritten = allocSliceCopy2(unescaped.bytes());
    const rwSource = pinned(Source.initPathStringString("", rewritten));
    const result = parsersJsonParseClassic(rwSource, log, DOTENV_JSON_OPTS, false);
    if (result instanceof ThrownParsersErrorError) return result;
    return result.root;
  }
  const x = contents[0];
  {
    switch (x) {
      case ch("{"):
      case ch("["):
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch('"'):
      case ch("'"): {
        const result = parsersJsonParseClassic(source, log, DOTENV_JSON_OPTS, false);
        if (result instanceof ThrownParsersErrorError) return result;
        return result.root;
      }
      case ch("-"):
      case ch("."):
        if (leadsANumber(contents)) {
          const result = parsersJsonParseClassic(source, log, DOTENV_JSON_OPTS, false);
          if (result instanceof ThrownParsersErrorError) return result;
          return result.root;
        }
        break;
    }
    const wordLen =
      positionFrom(0, contents.length, i => {
        const c = contents[i];
        return !isAsciiAlphanumeric(c) && c !== ch("_") && c !== ch("$");
      }) ?? contents.length;
    const x2 = cut(contents, 0, wordLen);
    if (isText(x2, "true")) return new Expr(0, { kind: DataKind.EBoolean, value: true });
    if (isText(x2, "false")) return new Expr(0, { kind: DataKind.EBoolean, value: false });
    if (isText(x2, "null")) return new Expr(0, { kind: DataKind.ENull, value: new Null() });
    if (isText(x2, "undefined")) return new Expr(0, { kind: DataKind.EUndefined, value: new Undefined() });
    const result = parseAutoQuotedString(source, log);
    if (result instanceof ThrownParsersErrorError) return result;
    return result;
  }
}

function leadsANumber(contents: Bytes): boolean {
  let afterSign: Bytes;
  if (contents[0] === ch("-")) {
    const p = skipWsAndComments(contents, 1);
    if (p !== null) afterSign = cut(contents, p);
    else return false;
  } else {
    afterSign = contents;
  }
  if (afterSign.length > 0 && afterSign[0] >= ch("0") && afterSign[0] <= ch("9")) return true;
  if (afterSign.length > 0 && afterSign[0] === ch(".")) {
    if (1 < afterSign.length && afterSign[1] >= 48 && afterSign[1] <= 57) return true;
    return false;
  }
  return false;
}

function parseAutoQuotedString(source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  const contents = cowDeref_U8s(source.contents);
  const loc = 0;
  let needsDecode: boolean = false;
  let i: usize = 0;
  while (i < contents.length) {
    const c = contents[i];
    if (c === ch("\\")) {
      needsDecode = true;
      i += 2;
    } else if (c >= 128) {
      needsDecode = true;
      i++;
    } else {
      i++;
    }
  }
  if (!needsDecode) return Expr.allocate(pinned(EString.init(contents)), loc);
  const opts = DOTENV_JSON_OPTS;
  const s = decodeAutoQuoted(source, log, contents, opts);
  if (!(s instanceof ThrownParsersErrorError)) return Expr.allocate(s, loc);
  return new ThrownParsersErrorError(s.error);
}

/** Extracts the top-level `name` and `version` strings from a package.json. */
export class PackageJSONVersionChecker {
  constructor(
    readonly source: Pinned<Source>,
    readonly log: Log,
    readonly foundVersionBuf: Inline<Bytes, 1024>,
    readonly foundNameBuf: Inline<Bytes, 1024>,
    public foundNameLen: usize,
    public foundVersionLen: usize,
    public hasFoundName: boolean,
    public hasFoundVersion: boolean,
  ) {}

  static init(source: Pinned<Source>, log: Log): PackageJSONVersionChecker {
    "use inline";
    return new PackageJSONVersionChecker(
      source,
      log,
      /* foundVersionBuf */ new Uint8Array(1024),
      /* foundNameBuf */ new Uint8Array(1024),
      /* foundNameLen */ 0,
      /* foundVersionLen */ 0,
      /* hasFoundName */ false,
      /* hasFoundVersion */ false,
    );
  }

  /** Whether the checker's exclusively-borrowed `Log` recorded any errors. */
  hasErrors(): boolean {
    return this.log.errors > 0;
  }

  foundName(): Bytes {
    return cut(this.foundNameBuf, 0, this.foundNameLen);
  }

  foundVersion(): Bytes {
    return cut(this.foundVersionBuf, 0, this.foundVersionLen);
  }

  /** Parse the document and record its first top-level string-valued `name` and `version`. */
  parse(): true | ThrownParsersErrorError {
    const parsed = parseToRows(this.source, this.log, PKG_JSON_CHECKER_OPTS, false);
    if (parsed instanceof ThrownParsersErrorError) return parsed;
    const data = parsed.root.data;
    if (data.kind !== DataKind.EObjectJSON) return true;
    const obj = data.value;
    for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
      const value = jsonValueAsStr(item.value);
      if (value === null) continue;
      if (!this.hasFoundName && isText(item.key, "name")) {
        const len = Math.min(value.length, 0x400);
        this.foundNameBuf.set(cut(value, 0, len));
        this.foundNameLen = len;
        this.hasFoundName = true;
      } else if (!this.hasFoundVersion && isText(item.key, "version")) {
        const len = Math.min(value.length, 0x400);
        this.foundVersionBuf.set(cut(value, 0, len));
        this.foundVersionLen = len;
        this.hasFoundVersion = true;
      }
      if (this.hasFoundName && this.hasFoundVersion) break;
    }
    return true;
  }
}

const PKG_JSON_CHECKER_OPTS: JSONOptions = new JSONOptions(
  /* allowComments */ true,
  /* allowTrailingCommas */ true,
  /* ignoreLeadingEscapeSequences */ false,
  /* jsonWarnDuplicateKeys */ false,
  /* wasOriginallyMacro */ false,
  /* guessIndentation */ false,
  /* recordValueLocs */ false,
);

/** Location of the first byte of the value of the property whose key string token starts at `keyLoc`. */
export function propertyValueLoc(contents: Bytes, keyLoc: Loc): Loc | null {
  if (keyLoc < 0) return null;
  const afterKey = skipStringToken(contents, keyLoc);
  if (afterKey === null) return null;
  const colon = skipWsAndComments(contents, afterKey);
  if (colon === null) return null;
  if (contents[colon] !== ch(":")) return null;
  const value = skipWsAndComments(contents, colon + 1);
  if (value === null) return null;
  return usize2loc(value);
}

/** `propertyValueLoc` with the key's location as the fallback. */
function propertyValueLocOrKey(contents: Bytes, keyLoc: Loc): Loc {
  return propertyValueLoc(contents, keyLoc) ?? keyLoc;
}

/** Location of the first byte of item `index` of the array whose `[` is at `arrayLoc`. */
export function arrayItemLoc(contents: Bytes, arrayLoc: Loc, index: usize): Loc | null {
  if (arrayLoc < 0) return null;
  const firstItem = arrayFirstItem(contents, arrayLoc);
  if (firstItem === null) return null;
  let p: usize = firstItem;
  for (let i = 0; i < index; i++) {
    const nextItem = arrayNextItem(contents, p);
    if (nextItem === null) return null;
    p = nextItem;
  }
  return usize2loc(p);
}

/** Source location of a property's value, re-scanning `contents` when it only carries its key's. */
export function valueLocOfProperty(contents: Bytes, keyLoc: Loc, value: Expr): Loc {
  "use inline";
  if (value.loc !== keyLoc) return value.loc;
  return propertyValueLocOrKey(contents, keyLoc);
}

/** Where an immutable-AST JSON value sits in its document, so its source location can be recovered. */
export const enum ValueLocationKind {
  Property,
  ArrayItem,
}
export type ValueLocation =
  | { readonly kind: ValueLocationKind.Property; readonly value: Loc }
  | { readonly kind: ValueLocationKind.ArrayItem; readonly first: Gc<Ref<ValueLocation>>; readonly second: usize };

/**
 * First byte of the value, falling back to the nearest key/container location.
 * Iterates instead of recursing so deeply nested arrays can't overflow the stack.
 */
export function valueLocationResolve(self: Gc<Ref<ValueLocation>>, contents: Bytes): Loc {
  const indices = pinned(new Vec<usize>());
  let cur = self;
  let keyLoc: Loc;
  for (;;) {
    const x = cur.value;
    if (x.kind === ValueLocationKind.Property) {
      keyLoc = x.value;
      break;
    }
    const array = x.first;
    const index = x.second;
    indices.push(index);
    cur = array;
  }
  let loc: Loc = propertyValueLocOrKey(contents, keyLoc);
  const all = indices.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const index = all[i];
    loc = arrayItemLoc(contents, loc, index) ?? loc;
  }
  return loc;
}

/** Location of the item after the one starting at `itemLoc`; `null` past the last item. */
export function arrayNextItemLoc(contents: Bytes, itemLoc: Loc): Loc | null {
  "use inline";
  if (itemLoc < 0) return null;
  const p = arrayNextItem(contents, itemLoc);
  if (p === null) return null;
  return usize2loc(p);
}

function arrayFirstItem(contents: Bytes, start: usize): usize | null {
  if (start >= contents.length) return null;
  if (contents[start] !== ch("[")) return null;
  const p = skipWsAndComments(contents, start + 1);
  if (p === null) return null;
  const c = contents[p];
  return !(c === 93 || c === 44) ? p : null;
}

function arrayNextItem(contents: Bytes, item: usize): usize | null {
  const p = skipJsonValue(contents, item);
  if (p === null) return null;
  const p2 = skipWsAndComments(contents, p);
  if (p2 === null) return null;
  if (contents[p2] !== ch(",")) return null;
  const p3 = skipWsAndComments(contents, p2 + 1);
  if (p3 === null) return null;
  const c = contents[p3];
  return !(c === 93 || c === 44) ? p3 : null;
}

function skipStringToken(contents: Bytes, start: usize): usize | null {
  if (start >= contents.length) return null;
  const quote = contents[start];
  if (quote !== ch('"') && quote !== ch("'")) return null;
  let p: usize = start + 1;
  while (p < contents.length) {
    const b = contents[p];
    if (b === ch("\\")) {
      p += 2;
    } else {
      if (b === quote) return p + 1;
      p++;
    }
  }
  return null;
}

export function skipWsAndComments(contents: Bytes, p: usize): usize | null {
  while (p < contents.length) {
    const b = contents[p];
    switch (b) {
      case ch(" "):
      case 9:
      case 10:
      case 13:
      case 11:
      case 12:
        p++;
        continue;
      case ch("/"): {
        const at = p + 1;
        if (at < contents.length && contents[at] === ch("/")) {
          p += 2;
          while (p < contents.length && holdsFor(contents[p], c => !(c === 10 || c === 13)) && !isLsPs(contents, p)) p++;
        } else if (at < contents.length && contents[at] === ch("*")) {
          const end = indexOf(cut(contents, p + 2), letters("*/"));
          if (end === null) return null;
          p += 2 + end + 2;
        } else {
          return p;
        }
        continue;
      }
    }
    if (b >= 128) {
      const iterator = NewCodePointIterator.init(cut(contents, p));
      let cursor = Cursor.default();
      const ref = new Ref<Cursor>(cursor);
      const result = iterator.next(ref);
      cursor = ref.value;
      if (!result || !isExoticWhitespace(cursor.c)) return p;
      p += Math.max(cursor.width, 1);
      continue;
    }
    return p;
  }
  return null;
}

function skipJsonValue(contents: Bytes, p: usize): usize | null {
  if (p >= contents.length) return null;
  const open = contents[p];
  if (open === ch('"') || open === ch("'")) return skipStringToken(contents, p);
  if (open === ch("{") || open === ch("[")) {
    let depth: usize = 0;
    let q: usize = p;
    while (q < contents.length) {
      const c = contents[q];
      switch (c) {
        case ch('"'):
        case ch("'"): {
          const stringToken = skipStringToken(contents, q);
          if (stringToken === null) return null;
          q = stringToken;
          continue;
        }
        case ch("/"): {
          const at = q + 1;
          if (at < contents.length && (contents[at] === 47 || contents[at] === 42)) {
            const contentsSkipWsAndComments = skipWsAndComments(contents, q);
            if (contentsSkipWsAndComments === null) return null;
            q = contentsSkipWsAndComments;
            continue;
          }
          break;
        }
        case ch("{"):
        case ch("["):
          depth++;
          q++;
          continue;
        case ch("}"):
        case ch("]"):
          depth--;
          if (depth === 0) return q + 1;
          q++;
          continue;
      }
      q++;
    }
    return null;
  }
  let q: usize = p;
  if (contents[q] === ch("-")) {
    const x = skipWsAndComments(contents, q + 1);
    if (x === null) return null;
    q = x;
  }
  outer: while (q < contents.length) {
    const b = contents[q];
    switch (b) {
      case ch(","):
      case ch("]"):
      case ch("}"):
      case ch(":"):
        break outer;
      case ch("/"): {
        const at = q + 1;
        if (at < contents.length && (contents[at] === 47 || contents[at] === 42)) break outer;
        break;
      }
    }
    if (isAsciiBlank(b) || b >= 128) break;
    q++;
  }
  return q > p ? q : null;
}

/** Deep-convert an immutable-AST document into the classic `E.Object` / `E.Array` tree. */
export function materialize(root: Expr, source: Pinned<Source>, log: Log): Expr | ThrownParsersErrorError {
  const impl = materializeImpl(root, source, false);
  let e: ThrownParsersErrorError;
  if (impl instanceof ThrownParsersErrorError) {
    e = impl;
    log.addErrorFmtOpts(
      "Document is too deeply nested",
      new AddErrorOptions(source, root.loc, /* len */ 0, /* redactSensitiveInformation */ false),
    );
    return new ThrownParsersErrorError(e.error);
  }
  return impl;
}

function materializeImpl(root: Expr, source: Pinned<Source>, wasOriginallyMacro: boolean): Expr | ThrownParsersErrorError {
  const m = pinned(new Materializer(cowDeref_U8s(source.contents), wasOriginallyMacro, init(), /* overflowed */ false));
  const out = m.expr(root, root.loc);
  if (m.overflowed) return new ThrownParsersErrorError({ kind: ParsersErrorErrorKind.StackOverflow });
  return out;
}

export class Materializer implements Value {
  constructor(
    public contents: Bytes,
    readonly wasOriginallyMacro: boolean,
    readonly stackCheck: StackCheck,
    public overflowed: boolean,
  ) {}

  expr(this: Pinned<Materializer>, e: Expr, loc: Loc): Expr {
    const data = e.data;
    switch (data.kind) {
      case DataKind.EObjectJSON:
        return Expr.init(this.object(storeRefGet2(data.value)), loc, ownIntoDataStore);
      case DataKind.EArrayJSON:
        return Expr.init(this.array(storeRefGet2(data.value), loc), loc, ownIntoDataStore);
      case DataKind.EString:
        return Expr.init(pinned(EString.init(rehome(this, storeRefGet(data.value).data))), loc, ownIntoDataStore);
      default:
        return new Expr(loc, e.data);
    }
  }

  object(this: Pinned<Materializer>, o: ObjectJSON): EObject {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.overflowed = true;
      return EObject.default2();
    }
    const rows = o.properties();
    const properties = pinned(roomy<Pinned<Property>>(rows.length));
    const valueLocs = o.valueLocs();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const key = Expr.init(
        pinned(
          new EString(
            /* data */ rehome(this, row.key),
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        row.keyLoc,
        ownIntoDataStore,
      );
      const valueLoc = valueLocs !== null ? valueLocs[i] : propertyValueLocOrKey(this.contents, row.keyLoc);
      const flags = ownKeyPropertyFlags(key);
      const value = this.jsonValue(row.value, valueLoc);
      properties.push(
        new Property(/* initializer */ null, PropertyKind.Normal, flags, /* classStaticBlock */ null, /* tsDecorators */ [], key, value, {
          kind: MetadataKind.MNone,
        }),
      );
    }
    return new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      o.isSingleLine,
      /* isParenthesized */ false,
      this.wasOriginallyMacro,
      o.closeBraceLoc,
    );
  }

  array(this: Pinned<Materializer>, a: ArrayJSON, loc: Loc): EArray {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.overflowed = true;
      return EArray.default();
    }
    const rows = a.items();
    const items = pinned(roomy<Expr>(rows.length));
    const itemLocs = a.itemLocs();
    let cursor: usize | null = itemLocs !== null ? null : loc >= 0 ? arrayFirstItem(this.contents, loc) : null;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const itemLoc: Loc = itemLocs !== null ? itemLocs[i] : cursor !== null ? usize2loc(cursor) : loc;
      items.push(this.jsonValue(row, itemLoc));
      if (itemLocs === null) cursor = cursor !== null ? arrayNextItem(this.contents, cursor) : null;
    }
    return new EArray(
      items.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      a.isSingleLine,
      /* isParenthesized */ false,
      this.wasOriginallyMacro,
      a.closeBracketLoc,
    );
  }

  jsonValue(this: Pinned<Materializer>, value: JsonValue, loc: Loc): Expr {
    switch (value.kind) {
      case JsonValueKind.Object:
        return Expr.init(this.object(storeRefGet2(value.value)), loc, ownIntoDataStore);
      case JsonValueKind.Array:
        return Expr.init(this.array(storeRefGet2(value.value), loc), loc, ownIntoDataStore);
      case JsonValueKind.String:
        return Expr.init(pinned(EString.init(rehome(this, value.value))), loc, ownIntoDataStore);
      default:
        return Expr.fromJsonValue(value, loc);
    }
  }
}
