"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, lower, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { mappedBytes } from "../../rust/rare.ts";
import { Records } from "../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { immutableCountChar, indexOf } from "../bun-core/string/immutable.ts";
import {
  charAndSize,
  endOfRun,
  isIdentifierStart,
  isTypeScriptIdentifierPart,
  isWhiteSpaceSingleLine,
  peekUnicodeEscape,
  scanIdentifierParts,
  startsWithLineBreak,
} from "../bun-core/string/index.ts";
import { OfBuf } from "../common/manuals.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import { lineEnd, unescapedIdentifier } from "./check/spans.ts";
import { type Project, resolveConfigFileNameOfProjectReference, startsWithConfigDirTemplate } from "./config.ts";
import { type ExprId, ExprKindTag, IdList, type PropId, exprIdFrom, isParenthesized } from "./hir.ts";
import {
  type Json,
  JsonKind,
  type TsConfigSourceFile,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonGet,
  jsonIntoString,
  jsonStringify,
} from "./json.ts";
import { COMPARE_PATHS_CASE_SENSITIVE, type FileId } from "./program.ts";
import {
  JsxEmit,
  ModuleKind,
  type Options,
  combinePaths,
  displayedPath,
  ensurePathIsNonModuleName,
  getRelativePathFromDirectory,
  getRootLength,
  moduleKindCmp,
  moduleKindIsNode,
  moduleKindName,
  parentDirectory,
  pathIsRelative,
  toPath,
} from "./resolve.ts";

export function cloneConfigLocation(configLocation: ConfigLocation): ConfigLocation {
  switch (configLocation.kind) {
    case ConfigLocationKind.Nowhere:
      return { kind: ConfigLocationKind.Nowhere };
    case ConfigLocationKind.CompilerOptions:
      return { kind: ConfigLocationKind.CompilerOptions };
    case ConfigLocationKind.Key:
      return { kind: ConfigLocationKind.Key, first: configLocation.first, second: configLocation.second };
    case ConfigLocationKind.Value:
      return { kind: ConfigLocationKind.Value, value: configLocation.value };
    case ConfigLocationKind.PathsKey:
      return { kind: ConfigLocationKind.PathsKey, value: pinned(configLocation.value.clone()) };
    case ConfigLocationKind.PathsValue:
      return { kind: ConfigLocationKind.PathsValue, value: pinned(configLocation.value.clone()) };
    case ConfigLocationKind.PathsElement:
      return { kind: ConfigLocationKind.PathsElement, first: pinned(configLocation.first.clone()), second: configLocation.second };
    case ConfigLocationKind.Top:
      return { kind: ConfigLocationKind.Top, value: configLocation.value };
    case ConfigLocationKind.TopElement:
      return { kind: ConfigLocationKind.TopElement, first: configLocation.first, second: pinned(configLocation.second.clone()) };
    case ConfigLocationKind.Reference:
      return { kind: ConfigLocationKind.Reference, value: configLocation.value };
    case ConfigLocationKind.Element:
      return { kind: ConfigLocationKind.Element, first: configLocation.first, second: pinned(configLocation.second.clone()) };
  }
}

/** `hasZeroOrOneAsteriskCharacter` */
function hasAtMostOneAsterisk(text: Bytes): boolean {
  "use inline";
  return immutableCountChar(text, ch("*")) <= 1;
}

/** `PathIsAbsolute` */
function pathIsAbsolute(path: Bytes): boolean {
  return getRootLength(path) !== 0;
}

/**
 * Returns a list option's elements as tsoptions parses them. `null` is Go's nil slice: `value` isn't an array, or it's a non-empty
 * array of only `null`s.
 */
function parsedList(value: Json): Lasting<Json[]> | null {
  const items = jsonAsArray(value);
  return items !== null && (items.length === 0 || items.some(x => x.kind !== JsonKind.Null)) ? items : null;
}

/** `IsIdentifierText` */
export function isIdentifierText(text: Bytes): boolean {
  const [first, size]: [i32, usize] = charAndSize(text, 0);
  return isIdentifierStart(first >>> 0) && endOfRun(text, size, isTypeScriptIdentifierPart) === text.length;
}

/** The token kinds that `parseEntityName` distinguishes. */
const enum Token {
  /** `KindIdentifier`, or a keyword. */
  Identifier,
  PrivateIdentifier,
  Dot,
  EndOfFile,
}

/** The part of `Scanner` that `ParseIsolatedEntityName` depends on. */
class Scanner implements Value {
  constructor(
    public text: Bytes,
    public tokenStart: usize,
    public pos: usize,
  ) {}

  /**
   * `scanIdentifier`, plus what `Scan` does at a `\`. Returns the end of the identifier that starts
   * at `at`, if there is one.
   */
  scanIdentifier(this: Pinned<Scanner>, at: usize): usize | null {
    if (at >= this.text.length) return null;
    let first: i32;
    let size: usize;
    if (this.text[at] === ch("\\")) {
      const unicodeEscape = peekUnicodeEscape(this.text, at);
      if (unicodeEscape === null) return null;
      first = unicodeEscape[0];
      size = unicodeEscape[1];
    } else {
      const andSize = charAndSize(this.text, at);
      first = andSize[0];
      size = andSize[1];
    }
    return isIdentifierStart(first >>> 0) ? scanIdentifierParts(this.text, at + size) : null;
  }

  /** `Scan`. Returns `null` for a token that can't be part of an entity name, or on a scanner error. */
  scan(this: Pinned<Scanner>): Token | null {
    const text = this.text;
    for (;;) {
      this.tokenStart = this.pos;
      const rest = cut(text, this.pos);
      if (rest.length === 0) return Token.EndOfFile;
      if (
        (rest.length >= 2 && rest[0] === ch(".") && rest[1] >= ch("0") && rest[1] <= ch("9")) ||
        (rest.length >= 3 && rest[0] === ch(".") && rest[1] === ch(".") && rest[2] === ch("."))
      )
        return null;
      if (rest.length >= 1 && rest[0] === ch(".")) {
        this.pos++;
        return Token.Dot;
      }
      if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("/")) {
        this.pos = lineEnd(text, this.pos + 2);
      } else if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("*")) {
        const index = indexOf(cut(rest, 2), letters("*/"));
        if (index === null) return null;
        this.pos += index + 4;
      } else if (rest.length >= 2 && rest[0] === ch("#") && rest[1] === ch("!") && this.pos === 0) {
        this.pos = lineEnd(text, 2);
      } else {
        if (rest.length >= 2 && rest[0] === ch("#") && rest[1] === ch("!")) return null;
        if (rest.length >= 1 && rest[0] === ch("#")) {
          const pos = this.scanIdentifier(this.pos + 1);
          if (pos === null) return null;
          this.pos = pos;
          return Token.PrivateIdentifier;
        }
        const end = this.scanIdentifier(this.pos);
        if (end !== null) {
          this.pos = end;
          return Token.Identifier;
        }
        const [ch_, size]: [i32, usize] = charAndSize(text, this.pos);
        const isTrivia = isWhiteSpaceSingleLine(ch_) || startsWithLineBreak(rest);
        if (!isTrivia) return null;
        this.pos += size;
      }
    }
  }

  /** `TokenValue` */
  tokenValue(this: Pinned<Scanner>): Cow<Bytes, Pinned<Buf>> {
    return unescapedIdentifier(cut(this.text, this.tokenStart, this.pos));
  }
}

/**
 * `ParseIsolatedEntityName`: returns the identifiers in `text`, from left to right, or `null` if
 * `text` is neither an identifier nor a qualified name.
 */
export function parseIsolatedEntityName(text: Bytes): Pinned<Vec<Cow<Bytes, Pinned<Buf>>>> | null {
  const scanner = pinned(new Scanner(text, 0, 0));
  // `tokenIsIdentifierOrKeyword` is true for a private identifier, so `parseEntityName` accepts
  // `#a` as the first name. `parseRightSideOfDot` rejects it after a dot. Its look-ahead rejects a
  // name followed by another name, which fails here anyway because the text doesn't end there.
  const first = scanner.scan();
  if (first === null) return null;
  if (first !== Token.Identifier && (first as Token) !== Token.PrivateIdentifier) return null;
  const entity = pinned(vecOf([scanner.tokenValue()]));
  for (;;) {
    const scan = scanner.scan();
    if (scan === null) return null;
    if (scan === Token.EndOfFile) return entity;
    if (scan !== Token.Dot) return null;
    const scannerScan = scanner.scan();
    if (scannerScan === null) return null;
    if (scannerScan !== Token.Identifier) return null;
    entity.push(scanner.tokenValue());
  }
}

/** Where in the configuration file an options diagnostic is reported. */
export const enum ConfigLocationKind {
  /** `NewCompilerDiagnostic` */
  Nowhere,
  /** `createCompilerOptionsDiagnostic`: at the property name `compilerOptions`. */
  CompilerOptions,
  /**
   * `createDiagnosticForOption`: at the name of whichever of two options appears first in the
   * file. The second may be `""`.
   */
  Key,
  /** At the option's value. */
  Value,
  /** `createDiagnosticForOptionPaths`: at a pattern in `paths`, or at its list of substitutions. */
  PathsKey,
  PathsValue,
  /** `createDiagnosticForOptionPathKeyValue`: at one of those substitutions. */
  PathsElement,
  /**
   * `ForEachTsConfigPropArray`: at the value of a property that is a sibling of
   * `compilerOptions`.
   */
  Top,
  /**
   * `GetTsConfigPropArrayElementValue`: at the string in that array. No location if it isn't in
   * this file.
   */
  TopElement,
  /**
   * `CreateDiagnosticAtReferenceSyntax`: at an element of `references`. No location if the index
   * is out of range.
   */
  Reference,
  /**
   * `GetOptionsSyntaxByArrayElementValue`: at the string in the array that is the option's value.
   * No location if the array doesn't contain it.
   */
  Element,
}
export type ConfigLocation =
  | { readonly kind: ConfigLocationKind.Nowhere }
  | { readonly kind: ConfigLocationKind.CompilerOptions }
  | { readonly kind: ConfigLocationKind.Key; readonly first: Bytes; readonly second: Bytes }
  | { readonly kind: ConfigLocationKind.Value; readonly value: Bytes }
  | { readonly kind: ConfigLocationKind.PathsKey; readonly value: Pinned<Buf> }
  | { readonly kind: ConfigLocationKind.PathsValue; readonly value: Pinned<Buf> }
  | { readonly kind: ConfigLocationKind.PathsElement; readonly first: Pinned<Buf>; readonly second: usize }
  | { readonly kind: ConfigLocationKind.Top; readonly value: Bytes }
  | { readonly kind: ConfigLocationKind.TopElement; readonly first: Bytes; readonly second: Pinned<Buf> }
  | { readonly kind: ConfigLocationKind.Reference; readonly value: usize }
  | { readonly kind: ConfigLocationKind.Element; readonly first: Bytes; readonly second: Pinned<Buf> };

/** A diagnostic about the options. */
export class Problem implements Value {
  constructor(
    public code: u32,
    readonly args: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * `AddMessageChain`: the chained messages below it, each as indentation level, code and message
     * arguments.
     */
    readonly chain: Inline<Pinned<Vec<[u32, u32, Pinned<Vec<Pinned<Buf>>>]>>>,
    public at: ConfigLocation,
    /**
     * `RelatedInformation`: the file, which can be `IN_CONFIGURATION`, the span, and the code of a
     * message without arguments.
     */
    readonly related: Inline<Pinned<Vec<[FileId, u32, u32, u32]>>>,
  ) {}

  moved(): Problem {
    return new Problem(this.code, this.args.moved(), this.chain.moved(), this.at, this.related.moved());
  }

  become(this: Pinned<Problem>, other: Problem): void {
    this.code = other.code;
    this.args.become(other.args);
    this.chain.become(other.chain);
    this.at = other.at;
    this.related.become(other.related);
  }

  clone(this: Pinned<Problem>): Problem {
    return new Problem(
      this.code,
      vecOf(this.args.all().map(x => pinned(x.clone()))),
      vecOf(this.chain.all().map(x => [x[0], x[1], pinned(vecOf(x[2].all().map(x => pinned(x.clone()))))])),
      cloneConfigLocation(this.at),
      this.related.clone(),
    );
  }

  static new(code: u32, args: Lasting<Bytes[]>, at: ConfigLocation): Problem {
    return new Problem(
      code,
      mappedList<Bytes, Pinned<Buf>>(args, item => Buf.of(item)).moved(),
      /* chain */ new Vec<[u32, u32, Pinned<Vec<Pinned<Buf>>>]>(),
      at,
      /* related */ new Vec<[u32, u32, u32, u32]>(),
    );
  }

  /** Appends `code` to the message chain at indentation `level`. */
  with(this: Pinned<Problem>, level: u32, code: u32, args: Lasting<Bytes[]>): Problem {
    const all = mappedList<Bytes, Pinned<Buf>>(args, item => Buf.of(item));
    this.chain.push([level, code, all]);
    return this.moved();
  }

  /** Returns its span in the configuration file, or `null` if it has no location there. */
  spanIn(this: Pinned<Problem>, file: Pinned<TsConfigSourceFile>): [u32, u32] | null {
    if (this.at.kind === ConfigLocationKind.Nowhere) return null;
    const root = file.objectLiteralExpression();
    if (root === null) return null;
    const x = this.at as ConfigLocation;
    if (x.kind === ConfigLocationKind.Reference) {
      const index = x.value;
      const f = (object: ExprId, name: Bytes): ExprId | null => {
        const property = file.property(object, name, null);
        if (property === null) return null;
        return file.initializer(property);
      };
      const list = f(root, letters("references"));
      if (list === null) return null;
      const kind = file.hir.exprs[list].kind;
      const items = kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, list) ? kind.value : IdList.default();
      const [from, to]: [usize, usize] = items.range();
      const fileKind = file.hir.exprs[list].kind;
      const items2 = fileKind.kind === ExprKindTag.Array && !isParenthesized(file.hir, list) ? fileKind.value : IdList.default();
      const range = items2.range();
      const ids = file.hir.ids;
      const [rangeFrom, rangeTo] = range;
      const from2 = rangeFrom + index;
      return from2 < rangeTo ? file.span(exprIdFrom(ids[from2])) : null;
    }
    const x2 = this.at as ConfigLocation;
    if (x2.kind === ConfigLocationKind.Top || x2.kind === ConfigLocationKind.TopElement) {
      const name = x2.kind === ConfigLocationKind.Top ? x2.value : x2.kind === ConfigLocationKind.TopElement ? x2.first : unreachable();
      const f = (object: ExprId, name: Bytes): ExprId | null => {
        const property = file.property(object, name, null);
        if (property === null) return null;
        return file.initializer(property);
      };
      const list = f(root, name);
      if (list === null) return null;
      const x = this.at as ConfigLocation;
      if (x.kind !== ConfigLocationKind.TopElement) return file.span(list);
      const specified = x.second;
      const kind = file.hir.exprs[list].kind;
      const items = kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, list) ? kind.value : IdList.default();
      const range = items.range();
      const all = file.hir.ids;
      const [from, to] = range;
      let found: u32 | null = null;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        const str = jsonAsStr(file.convertPropertyValueToJson(item));
        if (str !== null && isSame(str, specified.bytes())) {
          found = item;
          break;
        }
      }
      return found !== null ? file.span(found) : null;
    }
    const options = file.property(root, letters("compilerOptions"), null);
    if (options === null) return null;
    const optionsObject = file.initializer(options);
    const x3 = this.at as ConfigLocation;
    if (x3.kind === ConfigLocationKind.Element) {
      const { first: name, second: specified } = x3;
      const f = (object: ExprId, name: Bytes): ExprId | null => {
        const property = file.property(object, name, null);
        if (property === null) return null;
        return file.initializer(property);
      };
      const exprId = f(optionsObject, name);
      if (exprId === null) return null;
      const kind = file.hir.exprs[exprId].kind;
      const items = kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, exprId) ? kind.value : IdList.default();
      const range = items.range();
      const all = file.hir.ids;
      const [from, to] = range;
      let found: u32 | null = null;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        const str = jsonAsStr(file.convertPropertyValueToJson(item));
        if (str !== null && isSame(str, specified.bytes())) {
          found = item;
          break;
        }
      }
      return found !== null ? file.span(found) : null;
    }
    // `createOptionDiagnosticInObjectLiteralSyntax` always passes a second key.
    const emptyKey: Bytes | null = NOTHING;
    const x4 = this.at as ConfigLocation;
    let found: [u32, u32] | null;
    switch (x4.kind) {
      case ConfigLocationKind.Nowhere:
      case ConfigLocationKind.CompilerOptions:
      case ConfigLocationKind.Top:
      case ConfigLocationKind.TopElement:
      case ConfigLocationKind.Reference:
      case ConfigLocationKind.Element:
        found = null;
        break;
      case ConfigLocationKind.Key: {
        const name = x4.first;
        const property: PropId | null = file.property(optionsObject, name, x4.second);
        found = property !== null ? file.nameSpan(property) : null;
        break;
      }
      case ConfigLocationKind.Value: {
        const name = x4.value;
        const property: PropId | null = file.property(optionsObject, name, emptyKey);
        found = property !== null ? file.span(file.initializer(property)) : null;
        break;
      }
      case ConfigLocationKind.PathsKey: {
        const key = x4.value;
        const f = (key: Bytes, key22: Bytes | null): PropId | null => {
          const f2 = (object: ExprId, name: Bytes): ExprId | null => {
            const property = file.property(object, name, null);
            if (property === null) return null;
            return file.initializer(property);
          };
          const exprId = f2(optionsObject, letters("paths"));
          if (exprId === null) return null;
          return file.property(exprId, key, key22);
        };
        const propId: PropId | null = f(key.bytes(), emptyKey);
        found = propId !== null ? file.nameSpan(propId) : null;
        break;
      }
      case ConfigLocationKind.PathsValue: {
        const key = x4.value;
        const f = (key: Bytes, key22: Bytes | null): PropId | null => {
          const f2 = (object: ExprId, name: Bytes): ExprId | null => {
            const property = file.property(object, name, null);
            if (property === null) return null;
            return file.initializer(property);
          };
          const exprId = f2(optionsObject, letters("paths"));
          if (exprId === null) return null;
          return file.property(exprId, key, key22);
        };
        const propId: PropId | null = f(key.bytes(), emptyKey);
        found = propId !== null ? file.span(file.initializer(propId)) : null;
        break;
      }
      case ConfigLocationKind.PathsElement: {
        const { first: key, second: index } = x4;
        const f = (key: Bytes, key22: Bytes | null): PropId | null => {
          const f2 = (object: ExprId, name: Bytes): ExprId | null => {
            const property = file.property(object, name, null);
            if (property === null) return null;
            return file.initializer(property);
          };
          const exprId = f2(optionsObject, letters("paths"));
          if (exprId === null) return null;
          return file.property(exprId, key, key22);
        };
        const p = f(key.bytes(), null);
        let exprId: ExprId | null;
        if (p !== null) {
          const array = file.initializer(p);
          const kind = file.hir.exprs[array].kind;
          const items = kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, array) ? kind.value : IdList.default();
          const [from, to]: [usize, usize] = items.range();
          const fileArray = file.initializer(p);
          const fileKind = file.hir.exprs[fileArray].kind;
          const items2 = fileKind.kind === ExprKindTag.Array && !isParenthesized(file.hir, fileArray) ? fileKind.value : IdList.default();
          const range = items2.range();
          const ids = file.hir.ids;
          const [rangeFrom, rangeTo] = range;
          const from2 = rangeFrom + index;
          exprId = from2 < rangeTo ? exprIdFrom(ids[from2]) : null;
        } else {
          exprId = null;
        }
        found = exprId !== null ? file.span(exprId) : null;
        break;
      }
    }
    return found ?? file.nameSpan(options);
  }
}

/**
 * Returns what `Problem.spanIn` finds for `ConfigLocation.TopElement(name, spec)`, for every `spec` in
 * one pass. `files` can have thousands of entries that each need a lookup.
 */
export function spansOfTopElements(file: Pinned<TsConfigSourceFile>, name: Bytes): HashMap<Pinned<Buf>, [u32, u32], typeof OfBuf> {
  const spans = pinned(HashMap.default2<Pinned<Buf>, [u32, u32], typeof OfBuf>(OfBuf));
  const root = file.objectLiteralExpression();
  const list = root !== null ? file.property(root, name, null) : null;
  const all: Lasting<u32[]> = list !== null ? [list] : [];
  for (const part of all) {
    const array = file.initializer(part);
    const kind = file.hir.exprs[array].kind;
    const items = kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, array) ? kind.value : IdList.default();
    const range = items.range();
    const ids = file.hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const e = exprIdFrom(ids[i]);
      const spec = jsonIntoString(file.convertPropertyValueToJson(e));
      if (spec !== null) {
        spans.findOrInsertWith(spec, () => file.span(e));
      }
    }
  }
  return spans.moved();
}

/** `GetRelativePathFromFile` for two absolute, normalized paths. */
export function relativeFromFile(from: Bytes, to: Bytes, isCaseSensitive: boolean): Buf {
  const fromDirectory = parentDirectory(from);
  const relative = pinned(getRelativePathFromDirectory(fromDirectory, to, isCaseSensitive));
  return ensurePathIsNonModuleName(relative);
}

/**
 * `verifyProjectReferences`: returns the diagnostics for the projects `root` references, directly
 * or transitively, each with the configuration file that references it. `resolved` is
 * `configToProjectReference`: it maps a configuration file's `tspath.Path` to its project, if the
 * file can be read.
 */
export function verifyProjectReferences(
  root: Pinned<Project>,
  resolved: (a: Bytes) => Pinned<Project> | null,
): Vec<[Bytes, Pinned<Problem>]> {
  const buildInfoFileName = root.options.suppressOutputPathCheck ? pinned(new Buf()) : pinned(root.getBuildInfoFileName());
  const out = pinned(new Vec<[Bytes, Pinned<Problem>]>());
  const isCaseSensitive = root.options.useCaseSensitiveFileNames;
  // `rangeResolvedReferenceWorker`: a project and the index of its next reference.
  const fileName = root.configPath.bytes();
  const path = toPath(fileName, isCaseSensitive);
  const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
  const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  set.extend2_5<Pinned<Buf>, typeof OfBuf>([buf]);
  const pending = pinned(vecOf<[Pinned<Project>, usize]>([[root, 0]]));
  while (pending.length > 0) {
    const [parent, index] = pending.pop();
    if (index >= parent.references.length) continue;
    const reference = parent.references.room[index].path.bytes();
    pending.push([parent, index + 1]);
    const fileName = resolveConfigFileNameOfProjectReference(reference).bytes();
    const path = toPath(fileName, isCaseSensitive);
    const path2: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    const config = resolved(path2.bytes());
    if (!set.insert(path2)) continue;
    const reference2 = displayedPath(reference);
    if (config === null) {
      const code = 6053 as u32;
      const bytess: Lasting<Bytes[]> = [cowDeref_U8s(reference2)];
      const problem = pinned(Problem.new(code, bytess, { kind: ConfigLocationKind.Reference, value: index }));
      out.push([parent.configPath.bytes(), problem]);
      continue;
    }
    if (parent.files.length !== 0) {
      if (!config.options.composite) {
        const code = 6306 as u32;
        const bytess: Lasting<Bytes[]> = [cowDeref_U8s(reference2)];
        const problem = pinned(Problem.new(code, bytess, { kind: ConfigLocationKind.Reference, value: index }));
        out.push([parent.configPath.bytes(), problem]);
      }
      if (config.options.noEmit) {
        const code = 6310 as u32;
        const bytess: Lasting<Bytes[]> = [cowDeref_U8s(reference2)];
        const problem = pinned(Problem.new(code, bytess, { kind: ConfigLocationKind.Reference, value: index }));
        out.push([parent.configPath.bytes(), problem]);
      }
    }
    if (buildInfoFileName.length !== 0) {
      const buffer = pinned(config.getBuildInfoFileName());
      if (isSame(buildInfoFileName.bytes(), buffer.bytes())) {
        const code = 6377 as u32;
        const bytess: Lasting<Bytes[]> = [cowDeref_U8s(displayedPath(buildInfoFileName.bytes())), cowDeref_U8s(reference2)];
        const problem = pinned(Problem.new(code, bytess, { kind: ConfigLocationKind.Reference, value: index }));
        out.push([parent.configPath.bytes(), problem]);
      }
    }
    pending.push([config, 0]);
  }
  return out.moved();
}

/** `ModuleResolutionKind`: the values that `GetModuleResolutionKind` returns. */
const enum ModuleResolutionKind {
  Node16,
  NodeNext,
  Bundler,
}

/** `ModuleResolutionKind.String` */
function moduleResolutionKindName(self: ModuleResolutionKind): Bytes {
  "use inline";
  switch (self) {
    case ModuleResolutionKind.Node16:
      return letters("Node16");
    case ModuleResolutionKind.NodeNext:
      return letters("NodeNext");
    default:
      return letters("Bundler");
  }
}

/**
 * `verifyCompilerOptions`. `options` was built from `compiler`, the raw `compilerOptions` of the
 * configuration file at `configPath`, which is empty if there's no file.
 */
export function verifyCompilerOptions(compiler: Json, options: Pinned<Options>, configPath: Bytes): Records<Problem> {
  const out = pinned(new Records<Problem>());
  // `createDiagnosticForOptionName`
  // `createRemovedOptionDiagnostic`
  // Removed options.
  const json = jsonGet(compiler, letters("baseUrl"));
  const bytes = json !== null ? jsonAsStr(json) : null;
  if ((bytes ?? NOTHING).length !== 0) {
    const useInstead = pinned(new Buf());
    if (configPath.length !== 0) {
      const json = jsonGet(compiler, letters("baseUrl"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      const baseUrl = bytes ?? NOTHING;
      const relative = pinned(relativeFromFile(configPath, baseUrl, COMPARE_PATHS_CASE_SENSITIVE));
      // So `..` becomes `./..`.
      if (!(startsWithText(relative.bytes(), "./") || startsWithText(relative.bytes(), "../"))) {
        const all = "./";
        const buf = pinned(new Buf());
        buf.reserve(2);
        for (let i = 0; i < 2; i++) buf.push(all.charCodeAt(i));
        relative.splice(0, 0, buf);
      }
      const suggestion: Json = { kind: JsonKind.String, value: combinePaths(relative.bytes(), letters("*")) };
      useInstead.addText('"paths": {"*": [');
      jsonStringify(suggestion, useInstead);
      useInstead.addShort(0x7d5dn, 2);
    }
    removed(out, letters("baseUrl"), NOTHING, useInstead.bytes());
  }
  const json2 = jsonGet(compiler, letters("outFile"));
  const bytes2 = json2 !== null ? jsonAsStr(json2) : null;
  if ((bytes2 ?? NOTHING).length !== 0) removed(out, letters("outFile"), NOTHING, NOTHING);
  const json3 = jsonGet(compiler, letters("target"));
  const bytes3 = json3 !== null ? jsonAsStr(json3) : null;
  const buffer = pinned(mappedBytes(bytes3 ?? NOTHING, lower));
  if (isText(buffer.bytes(), "es5")) removed(out, letters("target"), letters("ES5"), NOTHING);
  const json4 = jsonGet(compiler, letters("module"));
  const bytes4 = json4 !== null ? jsonAsStr(json4) : null;
  const buffer2 = pinned(mappedBytes(bytes4 ?? NOTHING, lower));
  if (isText(buffer2.bytes(), "amd")) removed(out, letters("module"), letters("AMD"), NOTHING);
  else if (isText(buffer2.bytes(), "system")) removed(out, letters("module"), letters("System"), NOTHING);
  else if (isText(buffer2.bytes(), "umd")) removed(out, letters("module"), letters("UMD"), NOTHING);
  const json5 = jsonGet(compiler, letters("moduleResolution"));
  const bytes5 = json5 !== null ? jsonAsStr(json5) : null;
  const resolutionReported = pinned(mappedBytes(bytes5 ?? NOTHING, lower));
  if (isText(resolutionReported.bytes(), "classic")) removed(out, letters("moduleResolution"), letters("Classic"), NOTHING);
  const json6 = jsonGet(compiler, letters("alwaysStrict"));
  if ((json6 !== null ? jsonAsBool(json6) : null) === false) removed(out, letters("alwaysStrict"), letters("false"), NOTHING);
  const json7 = jsonGet(compiler, letters("esModuleInterop"));
  if ((json7 !== null ? jsonAsBool(json7) : null) === false) removed(out, letters("esModuleInterop"), letters("false"), NOTHING);
  const json8 = jsonGet(compiler, letters("allowSyntheticDefaultImports"));
  if ((json8 !== null ? jsonAsBool(json8) : null) === false)
    removed(out, letters("allowSyntheticDefaultImports"), letters("false"), NOTHING);
  if (isText(resolutionReported.bytes(), "node10") || isText(resolutionReported.bytes(), "node"))
    removed(out, letters("moduleResolution"), letters("node10"), NOTHING);
  const json9 = jsonGet(compiler, letters("downlevelIteration"));
  if ((json9 !== null ? jsonAsBool(json9) : null) !== null) removed(out, letters("downlevelIteration"), NOTHING, NOTHING);
  const all: Lasting<Bytes[]> = [letters("strictPropertyInitialization"), letters("exactOptionalPropertyTypes")];
  for (const name of [letters("strictPropertyInitialization"), letters("exactOptionalPropertyTypes")] as const) {
    const json = jsonGet(compiler, name);
    if ((json !== null ? jsonAsBool(json) : null) === true && !options.strictNullChecks)
      about(out, 5052, name, letters("strictNullChecks"), []);
  }
  // `GetEmitDeclarations`
  const json10 = jsonGet(compiler, letters("declaration"));
  let emitsDeclarations: boolean = (json10 !== null ? jsonAsBool(json10) : null) === true;
  if (!emitsDeclarations) {
    const json = jsonGet(compiler, letters("composite"));
    emitsDeclarations = (json !== null ? jsonAsBool(json) : null) === true;
  }
  const json11 = jsonGet(compiler, letters("isolatedDeclarations"));
  if ((json11 !== null ? jsonAsBool(json11) : null) === true) {
    if (options.allowJs) about(out, 5053, letters("allowJs"), letters("isolatedDeclarations"), []);
    if (!emitsDeclarations) about(out, 5069, letters("isolatedDeclarations"), letters("declaration"), [letters("composite")]);
  }
  const json12 = jsonGet(compiler, letters("inlineSourceMap"));
  if ((json12 !== null ? jsonAsBool(json12) : null) === true) {
    const json = jsonGet(compiler, letters("sourceMap"));
    if ((json !== null ? jsonAsBool(json) : null) === true) about(out, 5053, letters("sourceMap"), letters("inlineSourceMap"), []);
    const json2 = jsonGet(compiler, letters("mapRoot"));
    const bytes = json2 !== null ? jsonAsStr(json2) : null;
    if ((bytes ?? NOTHING).length !== 0) about(out, 5053, letters("mapRoot"), letters("inlineSourceMap"), []);
  }
  const json13 = jsonGet(compiler, letters("composite"));
  if ((json13 !== null ? jsonAsBool(json13) : null) === true) {
    const json = jsonGet(compiler, letters("declaration"));
    if ((json !== null ? jsonAsBool(json) : null) === false) about(out, 6304, letters("declaration"), NOTHING, []);
    const json2 = jsonGet(compiler, letters("incremental"));
    if ((json2 !== null ? jsonAsBool(json2) : null) === false) about(out, 6379, letters("declaration"), NOTHING, []);
  }
  const json14 = jsonGet(compiler, letters("tsBuildInfoFile"));
  const bytes6 = json14 !== null ? jsonAsStr(json14) : null;
  if ((bytes6 ?? NOTHING).length === 0) {
    const json = jsonGet(compiler, letters("incremental"));
    if ((json !== null ? jsonAsBool(json) : null) === true && configPath.length === 0) {
      out.push(Problem.new(5074, [], { kind: ConfigLocationKind.CompilerOptions }));
    }
  }
  const json15 = jsonGet(compiler, letters("paths"));
  const paths = json15 !== null ? jsonAsObject(json15) : null;
  if (paths !== null) {
    for (const [pattern, value] of paths) {
      if (!hasAtMostOneAsterisk(pattern.bytes())) {
        out.push(Problem.new(5061, [pattern.bytes()], { kind: ConfigLocationKind.PathsKey, value: pinned(pattern.clone()) }));
      }
      const items = parsedList(value);
      if (items === null) {
        out.push(Problem.new(5063, [pattern.bytes()], { kind: ConfigLocationKind.PathsValue, value: pinned(pattern.clone()) }));
        continue;
      }
      // `options.Paths` keeps only the strings in each list.
      const substitutions = pinned(new Vec<Bytes>());
      for (const item of items) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        substitutions.push(str);
      }
      if (substitutions.length === 0) {
        out.push(Problem.new(5066, [pattern.bytes()], { kind: ConfigLocationKind.PathsValue, value: pinned(pattern.clone()) }));
      }
      const bytess = substitutions.all();
      for (let index = 0; index < bytess.length; index++) {
        const substitution = bytess[index];
        if (!hasAtMostOneAsterisk(substitution)) {
          out.push(
            Problem.new(5062, [substitution, pattern.bytes()], {
              kind: ConfigLocationKind.PathsElement,
              first: pinned(pattern.clone()),
              second: index,
            }),
          );
        }
        if (!pathIsRelative(substitution) && !pathIsAbsolute(substitution) && !startsWithConfigDirTemplate(substitution)) {
          out.push(Problem.new(5090, [], { kind: ConfigLocationKind.PathsElement, first: pinned(pattern.clone()), second: index }));
        }
      }
    }
  }
  const json16 = jsonGet(compiler, letters("sourceMap"));
  if ((json16 !== null ? jsonAsBool(json16) : null) !== true) {
    const json = jsonGet(compiler, letters("inlineSourceMap"));
    if ((json !== null ? jsonAsBool(json) : null) !== true) {
      const json2 = jsonGet(compiler, letters("inlineSources"));
      if ((json2 !== null ? jsonAsBool(json2) : null) === true) about(out, 5051, letters("inlineSources"), NOTHING, []);
      const json3 = jsonGet(compiler, letters("sourceRoot"));
      const bytes = json3 !== null ? jsonAsStr(json3) : null;
      if ((bytes ?? NOTHING).length !== 0) about(out, 5051, letters("sourceRoot"), NOTHING, []);
    }
  }
  const json17 = jsonGet(compiler, letters("mapRoot"));
  const bytes7 = json17 !== null ? jsonAsStr(json17) : null;
  if ((bytes7 ?? NOTHING).length !== 0) {
    const json = jsonGet(compiler, letters("sourceMap"));
    if ((json !== null ? jsonAsBool(json) : null) !== true) {
      const json2 = jsonGet(compiler, letters("declarationMap"));
      if (!((json2 !== null ? jsonAsBool(json2) : null) === true))
        about(out, 5069, letters("mapRoot"), letters("sourceMap"), [letters("declarationMap")]);
    }
  }
  const json18 = jsonGet(compiler, letters("declarationDir"));
  const bytes8 = json18 !== null ? jsonAsStr(json18) : null;
  if ((bytes8 ?? NOTHING).length !== 0 && !emitsDeclarations)
    about(out, 5069, letters("declarationDir"), letters("declaration"), [letters("composite")]);
  const json19 = jsonGet(compiler, letters("declarationMap"));
  if ((json19 !== null ? jsonAsBool(json19) : null) === true && !emitsDeclarations)
    about(out, 5069, letters("declarationMap"), letters("declaration"), [letters("composite")]);
  // `options.Lib != nil`
  const json20 = jsonGet(compiler, letters("lib"));
  if ((json20 !== null ? parsedList(json20) : null) !== null) {
    const json = jsonGet(compiler, letters("noLib"));
    if ((json !== null ? jsonAsBool(json) : null) === true) about(out, 5053, letters("lib"), letters("noLib"), []);
  }
  const json21 = jsonGet(compiler, letters("isolatedModules"));
  let holds: boolean = (json21 !== null ? jsonAsBool(json21) : null) === true;
  if (!holds) {
    const json = jsonGet(compiler, letters("verbatimModuleSyntax"));
    holds = (json !== null ? jsonAsBool(json) : null) === true;
  }
  if (holds) {
    const json = jsonGet(compiler, letters("preserveConstEnums"));
    if ((json !== null ? jsonAsBool(json) : null) === false) {
      const json2 = jsonGet(compiler, letters("verbatimModuleSyntax"));
      const by = (json2 !== null ? jsonAsBool(json2) : null) === true ? letters("verbatimModuleSyntax") : letters("isolatedModules");
      about(out, 5091, by, letters("preserveConstEnums"), []);
    }
  }
  const json22 = jsonGet(compiler, letters("checkJs"));
  if ((json22 !== null ? jsonAsBool(json22) : null) === true && !options.allowJs)
    about(out, 5052, letters("checkJs"), letters("allowJs"), []);
  const json23 = jsonGet(compiler, letters("emitDeclarationOnly"));
  if ((json23 !== null ? jsonAsBool(json23) : null) === true && !emitsDeclarations)
    about(out, 5069, letters("emitDeclarationOnly"), letters("declaration"), [letters("composite")]);
  const json24 = jsonGet(compiler, letters("emitDecoratorMetadata"));
  if ((json24 !== null ? jsonAsBool(json24) : null) === true) {
    const json = jsonGet(compiler, letters("experimentalDecorators"));
    if ((json !== null ? jsonAsBool(json) : null) !== true)
      about(out, 5052, letters("emitDecoratorMetadata"), letters("experimentalDecorators"), []);
  }
  // `JsxEmit.String`. 5089 passes it to `createDiagnosticForOptionName` as the second option.
  const jsx = options.jsx;
  let jsx2: Bytes;
  switch (jsx) {
    case JsxEmit.ReactJsx:
      jsx2 = letters("react-jsx");
      break;
    case JsxEmit.ReactJsxDev:
      jsx2 = letters("react-jsxdev");
      break;
    case JsxEmit.React:
      jsx2 = letters("react");
      break;
    default:
      jsx2 = NOTHING;
  }
  const optionsJsx = options.jsx;
  const isAutomatic = optionsJsx === JsxEmit.ReactJsx || optionsJsx === JsxEmit.ReactJsxDev;
  const json25 = jsonGet(compiler, letters("jsxFactory"));
  const bytes9 = json25 !== null ? jsonAsStr(json25) : null;
  if ((bytes9 ?? NOTHING).length !== 0) {
    const json = jsonGet(compiler, letters("reactNamespace"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    if ((bytes ?? NOTHING).length !== 0) about(out, 5053, letters("reactNamespace"), letters("jsxFactory"), []);
    if (isAutomatic) about(out, 5089, letters("jsxFactory"), jsx2, []);
    const json2 = jsonGet(compiler, letters("jsxFactory"));
    const bytes2 = json2 !== null ? jsonAsStr(json2) : null;
    if (parseIsolatedEntityName(bytes2 ?? NOTHING) === null) {
      const json = jsonGet(compiler, letters("jsxFactory"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      out.push(Problem.new(5067, [bytes ?? NOTHING], { kind: ConfigLocationKind.Value, value: letters("jsxFactory") }));
    }
  } else {
    const json = jsonGet(compiler, letters("reactNamespace"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    if ((bytes ?? NOTHING).length !== 0) {
      const json = jsonGet(compiler, letters("reactNamespace"));
      const bytes2 = json !== null ? jsonAsStr(json) : null;
      if (!isIdentifierText(bytes2 ?? NOTHING)) {
        const json = jsonGet(compiler, letters("reactNamespace"));
        const bytes = json !== null ? jsonAsStr(json) : null;
        out.push(Problem.new(5059, [bytes ?? NOTHING], { kind: ConfigLocationKind.Value, value: letters("reactNamespace") }));
      }
    }
  }
  const json26 = jsonGet(compiler, letters("jsxFragmentFactory"));
  const bytes10 = json26 !== null ? jsonAsStr(json26) : null;
  if ((bytes10 ?? NOTHING).length !== 0) {
    const json = jsonGet(compiler, letters("jsxFactory"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    if ((bytes ?? NOTHING).length === 0) about(out, 5052, letters("jsxFragmentFactory"), letters("jsxFactory"), []);
    if (isAutomatic) about(out, 5089, letters("jsxFragmentFactory"), jsx2, []);
    const json2 = jsonGet(compiler, letters("jsxFragmentFactory"));
    const bytes2 = json2 !== null ? jsonAsStr(json2) : null;
    if (parseIsolatedEntityName(bytes2 ?? NOTHING) === null) {
      const json = jsonGet(compiler, letters("jsxFragmentFactory"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      out.push(Problem.new(18035, [bytes ?? NOTHING], { kind: ConfigLocationKind.Value, value: letters("jsxFragmentFactory") }));
    }
  }
  const json27 = jsonGet(compiler, letters("reactNamespace"));
  const bytes11 = json27 !== null ? jsonAsStr(json27) : null;
  if ((bytes11 ?? NOTHING).length !== 0 && isAutomatic) about(out, 5089, letters("reactNamespace"), jsx2, []);
  const json28 = jsonGet(compiler, letters("jsxImportSource"));
  const bytes12 = json28 !== null ? jsonAsStr(json28) : null;
  if ((bytes12 ?? NOTHING).length !== 0 && options.jsx === JsxEmit.React) about(out, 5089, letters("jsxImportSource"), jsx2, []);
  const json29 = jsonGet(compiler, letters("allowImportingTsExtensions"));
  if ((json29 !== null ? jsonAsBool(json29) : null) === true) {
    const json = jsonGet(compiler, letters("noEmit"));
    if ((json !== null ? jsonAsBool(json) : null) !== true) {
      const json2 = jsonGet(compiler, letters("emitDeclarationOnly"));
      if (!((json2 !== null ? jsonAsBool(json2) : null) === true)) {
        const json = jsonGet(compiler, letters("rewriteRelativeImportExtensions"));
        if (!((json !== null ? jsonAsBool(json) : null) === true)) {
          out.push(Problem.new(5096, [], { kind: ConfigLocationKind.Value, value: letters("allowImportingTsExtensions") }));
        }
      }
    }
  }
  // `GetModuleResolutionKind`: `classic` and `node10` are treated as unspecified.
  const module = options.module;
  const resolution = isText(resolutionReported.bytes(), "node16")
    ? ModuleResolutionKind.Node16
    : isText(resolutionReported.bytes(), "nodenext")
      ? ModuleResolutionKind.NodeNext
      : isText(resolutionReported.bytes(), "bundler")
        ? ModuleResolutionKind.Bundler
        : module === ModuleKind.NodeNext
          ? ModuleResolutionKind.NodeNext
          : moduleKindIsNode(module)
            ? ModuleResolutionKind.Node16
            : ModuleResolutionKind.Bundler;
  if (
    (resolution as ModuleResolutionKind) === ModuleResolutionKind.Bundler &&
    !(moduleKindCmp(module, ModuleKind.Es2015) >= 0 && moduleKindCmp(module, ModuleKind.EsNext) <= 0) &&
    module !== ModuleKind.Preserve &&
    module !== ModuleKind.CommonJs
  ) {
    out.push(Problem.new(5095, [letters("bundler")], { kind: ConfigLocationKind.Value, value: letters("moduleResolution") }));
  }
  const resolvesLikeNode = (resolution as ModuleResolutionKind) !== ModuleResolutionKind.Bundler;
  if (moduleKindIsNode(module) && !resolvesLikeNode) {
    // `ModuleKindToModuleResolutionKind`
    const expected = module === ModuleKind.NodeNext ? letters("NodeNext") : letters("Node16");
    out.push(Problem.new(5109, [expected, moduleKindName(module)], { kind: ConfigLocationKind.Value, value: letters("moduleResolution") }));
  } else if (resolvesLikeNode && !moduleKindIsNode(module)) {
    out.push(
      Problem.new(5110, [moduleResolutionKindName(resolution), moduleResolutionKindName(resolution)], {
        kind: ConfigLocationKind.Value,
        value: letters("module"),
      }),
    );
  }
  return out.moved();
}

function about(out: Pinned<Records<Problem>>, code: u32, one: Bytes, other: Bytes, more: Lasting<Bytes[]>): void {
  "use inline";
  const args = pinned(vecOf([one, other]));
  args.add(more);
  out.push(Problem.new(code, args.all(), { kind: ConfigLocationKind.Key, first: one, second: other }));
}

function removed(out: Pinned<Records<Problem>>, name: Bytes, value: Bytes, useInstead: Bytes): void {
  const problem =
    value.length === 0
      ? pinned(Problem.new(5102, [name], { kind: ConfigLocationKind.Key, first: name, second: NOTHING }))
      : pinned(Problem.new(5108, [name, value], { kind: ConfigLocationKind.Value, value: name }));
  out.push(useInstead.length === 0 ? problem : problem.with(1, 5106, [useInstead]));
}

// From src/sema/verify.rs:
// A port of `verifyCompilerOptions` (TypeScript 7.0.2, compiler/program.go) without the checks that depend on output paths.
