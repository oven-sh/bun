"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripSuffix, trimAsciiEnd, trimAsciiStart } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiLetter,
  isSame,
  isText,
  lower,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf, wrappingSub } from "../../../../rust/core.ts";
import { isAsciiCode, orderOfOptions } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver, roomyRecords } from "../../../../rust/records.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, indexOfAny, lastIndexOfAny } from "../../../bun-core/string/immutable.ts";
import { mergeSortSliceBy, sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { lowercase } from "./compare.ts";
import { stableSortBy } from "./index.ts";
import { type Export, ExportSpec, type Import, ImportSpec, ModuleNameKind, Prop } from "../../../lint/ast/decl.ts";
import { ExprKindTag } from "../../../lint/ast/expr.ts";
import { type Iter, type List, body as astBody, isDeclarationFile, programSpan, slice } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import { Stmt, StmtKindTag } from "../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";
import { Reference, nodeScope, referenceList, variables } from "../../../lint/semantic/index.ts";
import { Span } from "../../../lint/span.ts";
import { TokenKind, comments } from "../../../lint/tokens/index.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";

const IS_REFERENCED_IN_JSDOC_TABLE: Lasting<Bytes[]> = [
  letters("@see"),
  letters("@extends"),
  letters("@augments"),
  letters("@implements"),
  letters("@throws"),
];

function equalsSpecifier(specifier: Specifier, specifier2: Specifier): boolean {
  switch (specifier.kind) {
    case SpecifierKind.Existing:
      return specifier2.kind === SpecifierKind.Existing && specifier.value.eq(specifier2.value);
    case SpecifierKind.Default:
      return specifier2.kind === SpecifierKind.Default && specifier.value.equals(specifier2.value);
  }
}

export const enum TypeOrder {
  Last,
  Inline,
  First,
}

export class Options implements Value {
  constructor(
    /** `organizeImportsSkipDestructiveCodeActions`: don't remove anything. */
    readonly skipsDestructiveCodeActions: boolean,
    /** `organizeImportsTypeOrder` */
    readonly typeOrder: TypeOrder | null,
    /** The `tsconfig.json`'s `jsx` is `react` or `react-native`, so JSX uses the names in the next two fields. */
    readonly jsxNeedsImport: boolean,
    /** The first name in `jsxFactory`, or `reactNamespace`, or `React`. */
    readonly jsxNamespace: Bytes,
    /** The first name in `jsxFragmentFactory`. */
    readonly jsxFragmentFactory: Bytes | null,
  ) {}
}

/** `getOrganizeImportsOrdinalStringComparer` */
const enum Comparer {
  /** `compareStringsCaseInsensitiveEslintCompatible` */
  IgnoringCase,
  /** `compareStringsCaseSensitive` */
  CaseSensitive,
}

function comparerCompare(self: Comparer, a: Bytes, b: Bytes): int {
  switch (self) {
    case Comparer.CaseSensitive:
      return orderOfBytes(a, b);
    default: {
      if (isAscii(a) && isAscii(b)) {
        const all = pinned(new Buf());
        all.reserve(a.length);
        for (const item of a) all.push(lower(item));
        const buf = pinned(new Buf());
        buf.reserve(b.length);
        for (const item of b) buf.push(lower(item));
        return orderOfBytes(all.bytes(), buf.bytes());
      }
      const buffer = pinned(lowercase(a));
      return orderOfBytes(buffer.bytes(), lowercase(b).bytes());
    }
  }
}

const COMPARERS: [Comparer, Comparer] = [Comparer.IgnoringCase, Comparer.CaseSensitive];

/** An `ImportDeclaration` or an `ExportDeclaration`. */
class Declaration implements Value {
  constructor(
    readonly statement: Stmt,
    /** `getFullStart()`: the end of the previous token. */
    readonly fullStart: u32,
  ) {}

  span(): Span {
    return this.statement.span();
  }

  import(): Import | null {
    "use inline";
    const kind = this.statement.kind();
    if (kind.kind === StmtKindTag.Import) return kind.value;
    return null;
  }

  /** `getExternalModuleName(moduleSpecifier)` */
  module(): Bytes | null {
    const kind = this.statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Import:
        return kind.value.spec().bytes();
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const spec = export_.spec();
        return spec !== null ? spec.bytes() : null;
      }
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        return spec !== null ? spec.bytes() : null;
      }
      default:
        return null;
    }
  }
}

/** `measureSortedness` */
function measureSortedness<T>(items: Lasting<T[]>, compare: (a: T, b: T) => int): usize {
  const count = Math.min(items.length, items.length - 1);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = items[i];
    const b = items[1 + i];
    if (compare(a, b) !== 1) continue;
    count2++;
  }
  return count2;
}

/** `detectCaseSensitivityBySort` */
function detectCaseSensitivityBySort(groups: Lasting<Pinned<Vec<Bytes>>[]>): Comparer {
  let sum: usize = 0;
  for (const group of groups) sum += measureSortedness(group.all(), (a, b) => comparerCompare(Comparer.CaseSensitive, a, b));
  let sum2: usize = 0;
  for (const group of groups) sum2 += measureSortedness(group.all(), (a, b) => comparerCompare(Comparer.IgnoringCase, a, b));
  if (sum < sum2) return Comparer.CaseSensitive;
  return Comparer.IgnoringCase;
}

/** `compareImportOrExportSpecifiers` */
function compareSpecifiers(a: [boolean, Bytes], b: [boolean, Bytes], comparer: Comparer, typeOrder: TypeOrder): int {
  let byKind: int;
  switch (typeOrder) {
    case TypeOrder.First: {
      const x = b[0];
      const x2 = a[0];
      byKind = bitOf(x) - bitOf(x2);
      break;
    }
    case TypeOrder.Inline:
      byKind = 0;
      break;
    default: {
      const x = a[0];
      const x2 = b[0];
      byKind = bitOf(x) - bitOf(x2);
      break;
    }
  }
  return byKind !== 0 ? byKind : comparerCompare(comparer, a[1], b[1]);
}

/** `detectNamedImportOrganizationBySort` */
function detectNamedImportOrganizationBySort(
  imports: Lasting<Declaration[]>,
  orders: Lasting<TypeOrder[]>,
): [Comparer, TypeOrder | null] | null {
  const named = pinned(new Vec<Pinned<Vec<[boolean, Bytes]>>>());
  for (const import2 of imports) {
    const import_ = import2.import();
    if (import_ === null) continue;
    const vec = pinned(new Vec<[boolean, Bytes]>());
    for (const it of import_.named().each(ImportSpec)) vec.push([it.isTypeOnly(), it.local().bytes()]);
    if (vec.length === 0) continue;
    named.push(vec);
  }
  if (named.length === 0) return null;
  if (!named.all().some(item => item.all().some(x => x[0]) && item.all().some(x => !x[0]))) {
    const bytess = named.all();
    const names = pinned(new Vec<Pinned<Vec<Bytes>>>());
    names.reserve(bytess.length);
    for (const item of bytess) {
      const bytess2 = item.all();
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(bytess2.length);
      for (const item of bytess2) vec.push(item[1]);
      names.push(vec);
    }
    const detectCaseSensitivity = detectCaseSensitivityBySort(names.all());
    let typeOrder: TypeOrder | null;
    if (orders.length === 1) {
      const only = orders[0];
      typeOrder = only;
    } else {
      typeOrder = null;
    }
    return [detectCaseSensitivity, typeOrder];
  }
  // For each order, the comparer under which the existing specifiers are closest to sorted.
  const best2 = pinned(new Vec<[usize, Comparer, TypeOrder]>());
  best2.reserve(orders.length);
  for (const order of orders) {
    const comparer = COMPARERS[0];
    const bytess = named.all();
    let sum: usize = 0;
    for (const item of bytess) sum += measureSortedness(item.all(), (a, b) => compareSpecifiers(a, b, comparer, order));
    const comparer2 = COMPARERS[1];
    const namedBytess = named.all();
    let sum2: usize = 0;
    for (const item of namedBytess) sum2 += measureSortedness(item.all(), (a, b) => compareSpecifiers(a, b, comparer2, order));
    best2.push(sum2 < sum ? [sum2, COMPARERS[1], order] : [sum, COMPARERS[0], order]);
  }
  const comparers = best2.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const [item] of comparers) {
    if (top === null || orderOf(item, top) < 0) {
      best = item;
      top = item;
    }
  }
  const least = best;
  if (least === null) return null;
  const it = best2.all().find(item => item[0] === least) ?? null;
  return it !== null ? [it[1], it[2]] : null;
}

/** `isExternalModuleNameRelative` */
function isRelative(name: Bytes): boolean {
  if (
    (name.length === 1 && name[0] === ch(".")) ||
    isText(name, "..") ||
    (name.length >= 1 && (name[0] === ch("/") || name[0] === ch("\\"))) ||
    (name.length >= 2 && name[0] === ch(".") && (name[1] === ch("/") || name[1] === ch("\\"))) ||
    (name.length >= 3 && name[0] === ch(".") && name[1] === ch(".") && (name[2] === ch("/") || name[2] === ch("\\")))
  )
    return true;
  if (name.length >= 2 && name[1] === ch(":")) {
    const drive = name[0];
    return isAsciiLetter(drive);
  }
  return false;
}

/** `compareModuleSpecifiersWorker` */
function compareModuleSpecifiers(a: Bytes | null, b: Bytes | null, comparer: Comparer): int {
  const x = a === null;
  const x2 = b === null;
  const order = bitOf(x) - bitOf(x2);
  let x3: int;
  if (order !== 0) {
    x3 = order;
  } else {
    const x = a !== null && isRelative(a);
    const x2 = b !== null && isRelative(b);
    x3 = bitOf(x) - bitOf(x2);
  }
  return x3 !== 0 ? x3 : comparerCompare(comparer, a ?? NOTHING, b ?? NOTHING);
}

/** An element of `NamedImports`. */
const enum SpecifierKind {
  /** As in the source, except that `a as a` becomes `a`. */
  Existing,
  /** `default as name` */
  Default,
}
type Specifier =
  { readonly kind: SpecifierKind.Existing; readonly value: ImportSpec } | { readonly kind: SpecifierKind.Default; readonly value: Ident };

function specifierKey(self: Specifier): [boolean, Bytes] {
  if (self.kind === SpecifierKind.Existing) {
    const it = self.value;
    return [it.isTypeOnly(), it.local().bytes()];
  }
  const name = self.value;
  return [false, name.bytes()];
}

/** An `ImportDeclaration` that replaces the old ones. */
class NewImport implements Value {
  constructor(
    /** The declaration it updates. Its comments, module specifier and attributes come from there. */
    public base: Declaration,
    public name: Ident | null,
    public namespace: Ident | null,
    /** `Some` of an empty list is `{}`. */
    public named: Pinned<Vec<Specifier>> | null,
    /** The import whose `{ }` it reuses, and true if everything in those braces in the source is still in them. */
    public braces: [Import, boolean] | null,
  ) {}

  moved(): NewImport {
    return new NewImport(this.base, this.name, this.namespace, this.named, this.braces);
  }

  become(this: Pinned<NewImport>, other: NewImport): void {
    this.base = other.base;
    this.name = other.name;
    this.namespace = other.namespace;
    this.named = other.named;
    this.braces = other.braces;
  }

  clone(this: Pinned<NewImport>): NewImport {
    const named = this.named;
    return new NewImport(this.base, this.name, this.namespace, named !== null ? named.clone() : null, this.braces);
  }

  cloneClone(this: Pinned<NewImport>): Pinned<NewImport> {
    return this.clone();
  }

  static of(base: Declaration, import_: Import): NewImport {
    const name = import_.default();
    const namespace = import_.namespace();
    let named: Pinned<Vec<Specifier>> | null;
    if (import_.hasNamedImports()) {
      const all = pinned(new Vec<Specifier>());
      for (const importSpec of import_.named().each(ImportSpec)) all.push({ kind: SpecifierKind.Existing, value: importSpec });
      named = all;
    } else {
      named = null;
    }
    return new NewImport(base, name, namespace, named, /* braces */ import_.hasNamedImports() ? [import_, true] : null);
  }

  hasClause(this: Pinned<NewImport>): boolean {
    "use inline";
    return this.name !== null || this.namespace !== null || this.named !== null;
  }

  isTypeOnly(this: Pinned<NewImport>): boolean {
    return this.hasClause() && this.base.import()?.isTypeOnly() === true;
  }

  /** `getImportKindOrder` */
  kindOrder(this: Pinned<NewImport>): u8 {
    if (!this.hasClause()) return 0;
    if (this.isTypeOnly()) return 1;
    if (this.namespace !== null) return 2;
    if (this.name !== null) return 3;
    return 4;
  }

  /** True if it's the same import as `base`. */
  isUnchanged(this: Pinned<NewImport>): boolean {
    const import_ = this.base.import();
    if (import_ === null) return false;
    const a = this.name;
    const b = import_.default();
    const span = a !== null ? a.span() : null;
    const span2 = b !== null ? b.span() : null;
    if (!(span === null || span2 === null ? span === null && span2 === null : span.equals(span2))) return false;
    const a2 = this.namespace;
    const b2 = import_.namespace();
    const span3 = a2 !== null ? a2.span() : null;
    const span4 = b2 !== null ? b2.span() : null;
    if (!(span3 === null || span4 === null ? span3 === null && span4 === null : span3.equals(span4))) return false;
    const named = this.named;
    if (named === null) return !import_.hasNamedImports();
    if (!(import_.hasNamedImports() && named.length === import_.named().getLen(ImportSpec))) return false;
    const all = named.all();
    const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
    let found: boolean = true;
    let count = 0;
    while (count < all.length) {
      const old: ImportSpec | null = iterator.next(ImportSpec);
      if (old === null) break;
      const i = count++;
      const holds =
        equalsSpecifier(all[i], { kind: SpecifierKind.Existing, value: old }) &&
        !(old.isRenamed() && !old.imported().isString() && isSame(old.imported().bytes(), old.local().bytes()));
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }
}

/** An element of named imports or exports to print. */
class Element implements Value {
  constructor(
    /** Its span in the file, if it comes from the file. */
    readonly span: Span | null,
    readonly code: Pinned<Buf>,
    /** The start of the statement it's from, and its index in that statement. */
    readonly origin: [u32, usize],
  ) {}
}

/** Where `skipTrivia` stops: `stopAfterLineBreak`, `stopAtComments`. */
const enum Stops {
  AtToken,
  AfterLineBreak,
  AtComment,
  AfterLineBreakOrAtComment,
}

/** How the elements of named imports or exports are printed. */
class ListFormat implements Value {
  constructor(
    /** `ListFormat.PreferNewLine` */
    readonly prefersNewLines: boolean,
    readonly hasTrailingComma: boolean,
  ) {}
}

class Organizer implements Value {
  constructor(
    readonly file: File,
    readonly text: Bytes,
    readonly options: Options,
    readonly endOfLine: Bytes,
    /** The file's comments. */
    readonly comments: Inline<Pinned<Vec<[Span, boolean]>>>,
    public moduleComparer: Comparer,
    /** `null` if there's nothing to detect it from. */
    public namedComparer: Comparer | null,
    public typeOrder: TypeOrder,
    /** The names that JSX uses, if the file has JSX and it uses any. */
    readonly jsxNames: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Replacements: a span of the text and its new content. */
    readonly changes: Inline<Pinned<Vec<[Span, Pinned<Buf>]>>>,
  ) {}

  commentAt(this: Pinned<Organizer>, at: u32): [Span, boolean] | null {
    const index = partitionPoint(this.comments.room, 0, this.comments.length, comment => comment[0].start < at);
    return index < this.comments.length && this.comments.room[index][0].start === at ? this.comments.room[index] : null;
  }

  /** The end of the line break at `at`, if there is one. */
  lineBreakEnd(this: Pinned<Organizer>, at: u32): u32 | null {
    const bytes = at <= this.text.length ? cut(this.text, at) : NOTHING;
    if (bytes.length >= 2 && bytes[0] === 13 && bytes[1] === 10) return (at + 2) >>> 0;
    if (bytes.length >= 1 && (bytes[0] === 10 || bytes[0] === 13)) return (at + 1) >>> 0;
    if (bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 128 && (bytes[2] === 168 || bytes[2] === 169)) return (at + 3) >>> 0;
    return null;
  }

  spaceOrTabEnd(this: Pinned<Organizer>, at: u32): u32 | null {
    const bytes = at <= this.text.length ? cut(this.text, at) : NOTHING;
    if (bytes.length >= 1 && (bytes[0] === ch(" ") || bytes[0] === 9 || bytes[0] === 11 || bytes[0] === 12)) return (at + 1) >>> 0;
    if (bytes.length >= 2 && bytes[0] === 194 && bytes[1] === 160) return (at + 2) >>> 0;
    if (bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) return (at + 3) >>> 0;
    return null;
  }

  /** `skipTrivia` */
  skipTrivia(this: Pinned<Organizer>, at: u32, stops: Stops): u32 {
    const stopsAfterLineBreak = stops === Stops.AfterLineBreak || stops === Stops.AfterLineBreakOrAtComment;
    const stopsAtComments = stops === Stops.AtComment || stops === Stops.AfterLineBreakOrAtComment;
    for (;;) {
      const end = this.lineBreakEnd(at);
      if (end !== null) {
        at = end;
        if (stopsAfterLineBreak) return at;
      } else {
        const end = this.spaceOrTabEnd(at);
        if (end !== null) {
          at = end;
        } else {
          const comment = this.commentAt(at);
          if (comment !== null && !stopsAtComments) at = comment[0].end;
          else return at;
        }
      }
    }
  }

  /** `getTrailingCommentRanges`: the comments from `at` to the end of the line. */
  trailingComments(this: Pinned<Organizer>, at: u32): Vec<[Span, boolean]> {
    const found = pinned(new Vec<[Span, boolean]>());
    for (;;) {
      const end = this.spaceOrTabEnd(at);
      if (end !== null) {
        at = end;
      } else {
        const comment = this.commentAt(at);
        if (comment !== null) {
          found.push(comment);
          at = comment[0].end;
        } else {
          return found.moved();
        }
      }
    }
  }

  /**
   * `getLeadingCommentRanges`: the comments from the first line break after `at`, or from the
   * start of the file, to the next token.
   */
  leadingComments(this: Pinned<Organizer>, at: u32): Vec<[Span, boolean]> {
    const found = pinned(new Vec<[Span, boolean]>());
    let isCollecting = at === 0;
    for (;;) {
      const end = this.lineBreakEnd(at);
      if (end !== null) {
        at = end;
        isCollecting = true;
      } else {
        const end = this.spaceOrTabEnd(at);
        if (end !== null) {
          at = end;
        } else {
          const comment = this.commentAt(at);
          if (comment !== null) {
            if (isCollecting) found.push(comment);
            at = comment[0].end;
          } else {
            return found.moved();
          }
        }
      }
    }
  }

  /** `getLineStartPositionForPosition` */
  lineStart(this: Pinned<Organizer>, at: u32): u32 {
    "use inline";
    const before = cut(this.text, 0, Math.min(at, this.text.length));
    const lastIndex = lastIndexOfAny(before, letters("\n\r"));
    return lastIndex !== null ? ((lastIndex >>> 0) + 1) >>> 0 : 0;
  }

  nextLineStart(this: Pinned<Organizer>, at: u32): u32 {
    const rest = at <= this.text.length ? cut(this.text, at) : NOTHING;
    const found = indexOfAny(rest, letters("\n\r"));
    if (found !== null) return this.lineBreakEnd((at + (found >>> 0)) >>> 0) ?? (((at + (found >>> 0)) >>> 0) + 1) >>> 0;
    return this.text.length >>> 0;
  }

  /** `getEndPositionOfMultilineTrailingComment` */
  endOfMultilineTrailingComment(this: Pinned<Organizer>, end: u32): u32 | null {
    const comments = pinned(this.trailingComments(end));
    const all = comments.all();
    let multiline: [Span, boolean] | null = null;
    for (const item of all) {
      if (!item[1]) break;
      if (indexOfAny(slice(this.file, item[0]), letters("\n\r")) !== null) {
        multiline = item;
        break;
      }
    }
    if (multiline === null) return null;
    return this.skipTrivia(multiline[0].end, Stops.AfterLineBreakOrAtComment);
  }

  /** `getAdjustedEndPosition` with `TrailingTriviaOption.Include` */
  adjustedEnd(this: Pinned<Organizer>, end: u32): u32 {
    "use inline";
    return this.endOfMultilineTrailingComment(end) ?? this.skipTrivia(end, Stops.AfterLineBreak);
  }

  /** `getAdjustedStartPosition` without a `leadingTriviaOption` */
  adjustedStart(this: Pinned<Organizer>, declaration: Declaration, hasTrailingComment: boolean): u32 {
    const fullStart = declaration.fullStart;
    const start = declaration.span().start;
    const fullStartLine = this.lineStart(fullStart);
    if (fullStart === start || this.lineStart(start) === fullStartLine) return start;
    if (hasTrailingComment) {
      const list = pinned(this.leadingComments(fullStart));
      let span: [Span, boolean] | null;
      if (list.length > 0) {
        span = list.room[0];
      } else {
        const list = pinned(this.trailingComments(fullStart));
        span = list.length > 0 ? list.room[0] : null;
      }
      if (span !== null) return this.skipTrivia(span[0].end, Stops.AfterLineBreakOrAtComment);
    }
    const line = fullStart > 0 ? this.nextLineStart(fullStartLine) : fullStartLine;
    return this.lineStart(this.skipTrivia(line, Stops.AtComment));
  }

  /** `isNewGroup`: true if there are two line breaks before `declaration`, not counting those in comments. */
  isNewGroup(this: Pinned<Organizer>, declaration: Declaration): boolean {
    let at: u32 = declaration.fullStart;
    let lineBreaks: i32 = 0;
    while (at < declaration.span().start) {
      const end = this.lineBreakEnd(at);
      if (end !== null) {
        at = end;
        lineBreaks = (lineBreaks + 1) | 0;
        if (lineBreaks >= 2) return true;
      } else {
        const comment = this.commentAt(at);
        if (comment !== null) at = comment[0].end;
        else at = (at + 1) >>> 0;
      }
    }
    return false;
  }

  /** `groupByNewlineContiguous` */
  groupByNewlineContiguous(this: Pinned<Organizer>, declarations: Lasting<Declaration[]>): Vec<Pinned<Vec<Declaration>>> {
    const groups = pinned(new Vec<Pinned<Vec<Declaration>>>());
    for (const declaration of declarations) {
      const last = groups.length - 1;
      if (groups.length > 0) {
        const group = groups.room[last];
        if (!this.isNewGroup(declaration)) {
          group.push(declaration);
          continue;
        }
      }
      groups.push(vecOf([declaration]));
    }
    return groups.moved();
  }

  /**
   * True if a JSDoc comment mentions `name` where TypeScript treats it as a reference: in the type after a tag, as a
   * `{@link}` target, or after `@see` and similar tags.
   */
  isReferencedInJsdoc(this: Pinned<Organizer>, name: Bytes): boolean {
    const all = this.comments.all();
    let found: boolean = false;
    for (const item of all) {
      if (!item[1]) continue;
      let holds: boolean;
      block: {
        const text = slice(this.file, item[0]);
        // A comment that follows code on its line documents nothing, unless it precedes a parameter.
        const to = item[0].start;
        const before = trimAsciiEnd(to <= this.text.length ? cut(this.text, 0, to) : NOTHING);
        const startsLine = before.length === 0 || this.hasLineBreakIn(before.length >>> 0, item[0].start);
        if (
          !startsWithText(text, "/**") ||
          !(startsLine || (before.length > 0 && (before[before.length - 1] === 40 || before[before.length - 1] === 44)))
        ) {
          holds = false;
          break block;
        }
        let from: usize = 0;
        for (;;) {
          const found = indexOf(cut(text, from), name);
          if (found === null) break;
          const start = from + found;
          const end = from + found + name.length;
          from = end;
          const at = wrappingSub(start, 1);
          const byte = at < text.length ? text[at] : null;
          if (byte !== null && (isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || !isAsciiCode(byte))) continue;
          const byte2 = end < text.length ? text[end] : null;
          if (byte2 !== null && (isAsciiAlphanumeric(byte2) || byte2 === 95 || byte2 === 36 || !isAsciiCode(byte2))) continue;
          const at2 = wrappingSub(start, 1);
          if (at2 < text.length && text[at2] === ch(".")) continue;
          const before = trimAsciiEnd(cut(text, 0, start));
          const lastIndex = immutableLastIndexOfChar(before, ch("{"));
          const open =
            lastIndex !== null && orderOfOptions(immutableLastIndexOfChar(before, ch("}")), lastIndex, (x, y) => orderOf(x, y)) < 0
              ? lastIndex
              : null;
          let isReference: boolean;
          if (open !== null && before.length - (open + 1) >= 1 && before[open + 1] === ch("@")) {
            const tag = cut(before, open + 1 + 1);
            if (isText(tag, "link") || isText(tag, "linkcode") || isText(tag, "linkplain")) isReference = true;
            else isReference = false;
          } else if (open !== null) {
            const beforeBrace = trimAsciiEnd(cut(text, 0, open));
            // `@param {A}`
            const x = beforeBrace.length;
            let count = 0;
            for (let i = beforeBrace.length - 1; i >= 0; i--) {
              if (!isAsciiLetter(beforeBrace[i])) break;
              count++;
            }
            const word = x - count;
            isReference = word > 0 && word < beforeBrace.length && beforeBrace[word - 1] === ch("@");
          } else {
            isReference = IS_REFERENCED_IN_JSDOC_TABLE.some(x => endsWith(before, x));
          }
          if (isReference) {
            holds = true;
            break block;
          }
        }
        holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** `isDeclarationUsed` */
  isUsed(this: Pinned<Organizer>, name: Ident, statement: Stmt): boolean {
    const symbol = nodeScope({ kind: NodeKind.Stmt, value: statement }).getName(name.name);
    if (symbol === null) return true;
    // TypeScript doesn't treat either part of the tag `<a:b>` as a name.
    let holds = this.jsxNames.all().some(x => {
      const bytes = name.bytes();
      return isSame(x.bytes(), bytes);
    });
    if (!holds) {
      const file = symbol.file;
      const variable = symbol.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const symbolFile = symbol.file;
      const symbolVariable = symbol.variable();
      const decls2: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
      holds = decls2.length > 1;
    }
    let holds2 = holds;
    if (!holds2) {
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      let found: boolean = false;
      for (const item of ofVariable) {
        const it = new Reference(symbol.file, list[item]);
        if (!it.isJsxPragma()) {
          const node = it.node();
          if (!(node.kind === NodeKind.Expr && node.value.kind().kind === ExprKindTag.String)) {
            found = true;
            break;
          }
        }
      }
      holds2 = found;
    }
    return holds2 || this.isReferencedInJsdoc(name.bytes());
  }

  /** `removeUnusedImports` */
  removeUnusedImports(this: Pinned<Organizer>, imports: Pinned<Records<NewImport>>): Records<NewImport> {
    const used = pinned(roomyRecords<NewImport>(imports.length));
    for (const import2 of imports.all()) {
      if (!import2.hasClause()) {
        used.push(import2);
        continue;
      }
      const statement = import2.base.statement;
      const name = import2.name;
      import2.name = name !== null && this.isUsed(name, statement) ? name : null;
      const namespace = import2.namespace;
      import2.namespace = namespace !== null && this.isUsed(namespace, statement) ? namespace : null;
      const named = import2.named;
      if (named !== null) {
        const count = named.length;
        named.retain(it => {
          if (it.kind === SpecifierKind.Existing) {
            if (this.isUsed(it.value.local(), statement)) return true;
          }
          return false;
        });
        const braces = import2.braces;
        import2.braces = braces !== null ? [braces[0], named.length === count] : null;
        if (named.length === 0 && count > 0) import2.named = null as Pinned<Vec<Specifier>> | null;
      }
      if (import2.hasClause()) {
        used.push(import2);
      } else if (this.hasModuleDeclarationMatching(import2.base.module())) {
        // `declare module "m"` is only an augmentation if the file imports `"m"`.
        const declarationFile = isDeclarationFile(this.file);
        const original = import2.base.import();
        if (!declarationFile && original !== null) used.push(NewImport.of(import2.base, original));
        else used.push(import2);
      }
    }
    return used.moved();
  }

  /** `hasModuleDeclarationMatchingSpecifier` */
  hasModuleDeclarationMatching(this: Pinned<Organizer>, module: Bytes | null): boolean {
    let found: boolean = false;
    for (const statement of astBody(this.file).each(Stmt)) {
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Module) {
        const name = kind.value.getName();
        if (name.kind === ModuleNameKind.String) {
          const name2 = name.value;
          let holds: boolean = false;
          if (module !== null) holds = isSame(module, name2.bytes());
          if (holds) {
            found = true;
            break;
          }
        }
      }
    }
    return found;
  }

  /** The key that imports must share to be combined. */
  attributesKey(this: Pinned<Organizer>, declaration: Declaration): Buf {
    const attributes = declaration.statement.importAttributes();
    if (attributes === null) return new Buf();
    const entries = pinned(new Vec<[Bytes, Bytes]>());
    for (const entry of attributes.entries().each(Prop)) {
      const f = (it: Prop): [Bytes, Bytes] | null => {
        const key = it.key();
        if (key === null) return null;
        const name = key.getName();
        if (name === null) return null;
        const bytes = name.bytes();
        const expr = it.value();
        if (expr === null) return null;
        const all = slice(this.file, expr.span());
        if (1 > all.length) return null;
        if (all.length - 1 <= 0) return null;
        return [bytes, cut(all, 1, 1 + (all.length - 1 - 1))];
      };
      const entryF = f(entry);
      if (entryF === null) continue;
      entries.push(entryF);
    }
    mergeSortSliceBy<[Bytes, Bytes]>(entries.all(), (a, b) => orderOfBytes(a[0], b[0]));
    const key = pinned(concat(slice(this.file, attributes.keywordSpan()), letters(" ")));
    const bytess = entries.all();
    for (const [name, value] of bytess) key.add(concat(name, letters(':"'), value, letters('"')).bytes());
    return key.moved();
  }

  /** `coalesceImportsWorker` */
  coalesceImports(this: Pinned<Organizer>, imports: Pinned<Records<NewImport>>): Records<NewImport> {
    const byAttributes = pinned(new Vec<[Pinned<Buf>, Pinned<Records<NewImport>>]>());
    for (const import2 of imports.all()) {
      const key = pinned(this.attributesKey(import2.base));
      const bufs = byAttributes.all();
      let group: One<[Pinned<Buf>, Pinned<Records<NewImport>>]> | null = null;
      for (let i = 0; i < bufs.length; i++) {
        if (isSame(bufs[i][0].bytes(), key.bytes())) {
          group = oneOf(bufs, i);
          break;
        }
      }
      if (group !== null) group[0][1].push(import2);
      else byAttributes.push([key, recordsOver(recordsOf([import2]))]);
    }
    const coalesced = pinned(new Records<NewImport>());
    const bufs = byAttributes.all();
    for (const [, group] of bufs) {
      const result = group.all().find(item => !item.hasClause()) ?? null;
      if (result !== null) coalesced.push(result.clone());
      const all: Lasting<boolean[]> = [false, true];
      for (const isTypeOnly of all) {
        const newImports = group.all();
        const defaults = pinned(new Vec<Pinned<NewImport>>());
        for (const newImport of newImports) {
          if (!(newImport.hasClause() && newImport.isTypeOnly() === isTypeOnly)) continue;
          if (newImport.name === null) continue;
          defaults.push(newImport);
        }
        const groupNewImports = group.all();
        const namespaces = pinned(new Vec<Pinned<NewImport>>());
        for (const groupNewImport of groupNewImports) {
          if (!(groupNewImport.hasClause() && groupNewImport.isTypeOnly() === isTypeOnly)) continue;
          if (groupNewImport.namespace === null) continue;
          namespaces.push(groupNewImport);
        }
        const newImports2 = group.all();
        const named = pinned(new Vec<Pinned<NewImport>>());
        for (const item of newImports2) {
          if (!(item.hasClause() && item.isTypeOnly() === isTypeOnly)) continue;
          if (item.named === null) continue;
          named.push(item);
        }
        if (!isTypeOnly && defaults.length === 1 && namespaces.length === 1 && named.length === 0) {
          const default_ = defaults.room[0];
          const namespace = namespaces.room[0];
          const base = pinned(default_.clone());
          coalesced.push(new NewImport(base.base, base.name, namespace.namespace, /* named */ null, base.braces));
          continue;
        }
        stableSortBy(namespaces.all(), (a, b) => {
          const namespace = a.namespace;
          const bytes = namespace !== null ? namespace.bytes() : OF_TEXT_TABLE;
          const namespace2 = b.namespace;
          return comparerCompare(this.moduleComparer, bytes, namespace2 !== null ? namespace2.bytes() : OF_TEXT_TABLE);
        });
        for (const namespace of namespaces.all()) {
          const base = pinned(namespace.clone());
          coalesced.push(new NewImport(base.base, /* name */ null, base.namespace, /* named */ null, base.braces));
        }
        const base = defaults.length > 0 ? defaults.room[0] : named.length > 0 ? named.room[0] : null;
        if (base === null) continue;
        const specifiers = pinned(new Vec<Specifier>());
        let newDefault: Ident | null;
        if (defaults.length === 1) {
          const only = defaults.room[0];
          newDefault = only.name;
        } else {
          for (const default2 of defaults.all()) {
            const name = default2.name;
            if (name === null) continue;
            specifiers.push({ kind: SpecifierKind.Default, value: name });
          }
          newDefault = null;
        }
        for (const part of named.all()) {
          const partNamed = part.named;
          const specifiers2: Lasting<Pinned<Vec<Specifier>>[]> = partNamed !== null ? [partNamed] : [];
          for (const part of specifiers2) {
            for (const item of part.all()) specifiers.push(item);
          }
        }
        stableSortBy(specifiers.all(), (a, b) =>
          compareSpecifiers(specifierKey(a), specifierKey(b), this.namedComparer ?? Comparer.IgnoringCase, this.typeOrder),
        );
        const newNamed: Pinned<Vec<Specifier>> | null = specifiers.length !== 0 || newDefault === null ? specifiers : null;
        const braces: [Import, boolean] | null = named.length > 0 ? named.room[0].braces : null;
        if (isTypeOnly && newDefault !== null && newNamed !== null) {
          coalesced.push(new NewImport(base.base, /* name */ newDefault, /* namespace */ null, /* named */ null, braces));
          coalesced.push(
            new NewImport((named.length > 0 ? named.room[0] : base).base, /* name */ null, /* namespace */ null, newNamed, braces),
          );
        } else {
          coalesced.push(new NewImport(base.base, /* name */ newDefault, /* namespace */ null, newNamed, braces));
        }
      }
    }
    return coalesced.moved();
  }

  /** `declarations` grouped by module, with the groups sorted. */
  sortedByModule(this: Pinned<Organizer>, declarations: Lasting<Declaration[]>): Vec<Pinned<Vec<Declaration>>> {
    const byModule = pinned(new Vec<Pinned<Vec<Declaration>>>());
    for (const declaration of declarations) {
      const group =
        byModule.all().find(item => {
          const module = item.room[0].module();
          const declarationModule = declaration.module();
          return module === null || declarationModule === null
            ? module === null && declarationModule === null
            : isSame(module, declarationModule);
        }) ?? null;
      if (group !== null) group.push(declaration);
      else byModule.push(vecOf([declaration]));
    }
    const end = byModule.length;
    const order = pinned(new Vec<usize>());
    order.reserve(end);
    for (let item = 0; item < end; item++) order.push(item);
    stableSortBy(order.all(), (a, b) =>
      compareModuleSpecifiers(byModule.room[a].room[0].module(), byModule.room[b].room[0].module(), this.moduleComparer),
    );
    const all = order.all();
    const vec = pinned(new Vec<Pinned<Vec<Declaration>>>());
    vec.reserve(all.length);
    for (const item of all) {
      const old = byModule.room[item];
      byModule.room[item] = new Vec<Declaration>();
      vec.push(old);
    }
    return vec.moved();
  }

  /** Writes `code` with the comments that the printer emits before and after the declaration `base`. */
  withComments(this: Pinned<Organizer>, base: Declaration, hasLeadingComments: boolean, code: Bytes, out: Pinned<Buf>): void {
    if (hasLeadingComments) {
      const all = this.leadingComments(base.fullStart).all();
      for (const [span, isBlock] of all) {
        out.add(slice(this.file, span));
        const isOnItsOwnLine = !isBlock || this.lineBreakEnd(this.skipSpacesAndTabs(span.end)) !== null;
        out.add(isOnItsOwnLine ? this.endOfLine : letters(" "));
      }
    }
    out.add(code);
    const all = this.trailingComments(base.span().end).all();
    for (const [span] of all) {
      out.push(ch(" "));
      out.add(slice(this.file, span));
    }
  }

  skipSpacesAndTabs(this: Pinned<Organizer>, at: u32): u32 {
    "use inline";
    for (;;) {
      const end = this.spaceOrTabEnd(at);
      if (end === null) break;
      at = end;
    }
    return at;
  }

  /** `getFullStart()` of the node that starts at `start`: the end of the previous token. */
  fullStartOf(this: Pinned<Organizer>, start: u32): u32 {
    let at: u32 = start;
    for (;;) {
      at = trimAsciiEnd(cut(this.text, 0, at)).length >>> 0;
      const index = partitionPoint(this.comments.room, 0, this.comments.length, comment => comment[0].end < at);
      if (index < this.comments.length && this.comments.room[index][0].end === at) {
        const comment = this.comments.room[index];
        at = comment[0].start;
      } else {
        return at;
      }
    }
  }

  hasLineBreakIn(this: Pinned<Organizer>, from: u32, to: u32): boolean {
    "use inline";
    return indexOfAny(from <= to && to <= this.text.length ? cut(this.text, from, to) : NOTHING, letters("\n\r")) !== null;
  }

  writeComment(this: Pinned<Organizer>, comment: [Span, boolean], out: Pinned<Buf>): void {
    out.add(slice(this.file, comment[0]));
    const endsLine = !comment[1] || this.lineBreakEnd(this.skipSpacesAndTabs(comment[0].end)) !== null;
    out.add(endsLine ? this.endOfLine : letters(" "));
  }

  /** The comments on the lines after `at`, up to the next token: `emitLeadingCommentsOfPosition`. */
  writeLeadingComments(this: Pinned<Organizer>, at: u32, out: Pinned<Buf>): void {
    const leading = pinned(this.leadingComments(at));
    // `emitNewLineBeforeLeadingCommentOfPosition`
    if (leading.length !== 0) this.writeLine(out);
    for (const item of leading.all()) this.writeComment(item, out);
  }

  /** `writer.writeLine()`: a no-op at the start of a line. */
  writeLine(this: Pinned<Organizer>, out: Pinned<Buf>): void {
    "use inline";
    if (out.length > 0 && out.room[out.length - 1] === ch(" ")) out.length > 0 ? out.pop() : null;
    if (!endsWith(out.bytes(), this.endOfLine)) out.add(this.endOfLine);
  }

  /**
   * `emitNodeListItems` for the elements of named imports or exports, with the comments the printer emits with them.
   * `list` is the start of the statement whose braces these are.
   */
  writeElements(this: Pinned<Organizer>, elements: Lasting<Element[]>, list: u32, format: ListFormat, out: Pinned<Buf>): void {
    const { prefersNewLines, hasTrailingComma } = format;
    if (elements.length === 0) {
      out.addShort(0x7d207bn, 3);
      return;
    }
    out.push(ch("{"));
    // `getLeadingLineTerminatorCount`
    const startsOnNewLine2 =
      prefersNewLines ||
      isSomeAnd(elements.length > 0 && elements[0].origin[0] === list ? elements[0].span : null, span =>
        this.hasLineBreakIn(this.fullStartOf(span.start), span.start),
      );
    out.add(startsOnNewLine2 ? this.endOfLine : letters(" "));
    // True while the comments between the `,` before an element and the end of that line are printed.
    let writesInterveningComments = !startsOnNewLine2;
    let previous: Element | null = null;
    for (const element of elements) {
      const span = element.span;
      const fullStart = span !== null ? this.fullStartOf(span.start) : null;
      if (previous !== null) {
        const span = previous.span;
        if (span !== null) this.writeLeadingComments(span.end, out);
        out.push(ch(","));
        // `getSeparatingLineTerminatorCount`
        const before = previous.span;
        const elementSpan = element.span;
        const isOnNewLine =
          before !== null &&
          elementSpan !== null &&
          previous.origin[0] === element.origin[0] &&
          previous.origin[1] === wrappingSub(element.origin[1], 1)
            ? this.hasLineBreakIn(before.end, elementSpan.start)
            : prefersNewLines;
        if (isOnNewLine) {
          if (writesInterveningComments) this.writeTrailingComments(fullStart, out);
          this.writeLine(out);
          writesInterveningComments = false;
        } else {
          out.push(ch(" "));
        }
      }
      if (writesInterveningComments && fullStart !== null) {
        for (const item of this.trailingComments(fullStart).all()) this.writeComment(item, out);
      }
      writesInterveningComments = true;
      if (fullStart !== null) this.writeLeadingComments(fullStart, out);
      out.add(element.code.bytes());
      const elementSpan = element.span;
      this.writeTrailingComments(elementSpan !== null ? elementSpan.end : null, out);
      previous = element;
    }
    const last = previous !== null ? previous.span : null;
    if (last !== null && hasTrailingComma) {
      // `emitTokenWithComment`
      this.writeLeadingComments(last.end, out);
      out.push(ch(","));
      this.writeTrailingComments((this.skipTrivia(last.end, Stops.AtToken) + 1) >>> 0, out);
    } else if (last !== null) {
      this.writeLeadingComments(last.end, out);
    } else if (last === null && hasTrailingComma && previous !== null) {
      out.push(ch(","));
    }
    if (prefersNewLines) this.writeLine(out);
    else if (!endsWith(out.bytes(), this.endOfLine)) out.push(ch(" "));
    out.push(ch("}"));
  }

  /** The comments from `at` to the end of the line. */
  writeTrailingComments(this: Pinned<Organizer>, at: u32 | null, out: Pinned<Buf>): void {
    const spans: Pinned<Vec<[Span, boolean]>> | null = at !== null ? this.trailingComments(at) : null;
    const all: Lasting<[Span, boolean][]> = (spans ?? pinned(new Vec<[Span, boolean]>())).all();
    for (const [span, isBlock] of all) {
      out.push(ch(" "));
      out.add(slice(this.file, span));
      if (!isBlock) out.add(this.endOfLine);
    }
  }

  /** The `{ .. }` in `within`. */
  bracesIn(this: Pinned<Organizer>, within: Span): Span | null {
    let at: u32 = within.start;
    while (at < within.end) {
      const at2 = at;
      if (!!(at2 < this.text.length && this.text[at2] === ch("{"))) break;
      const commentAt = this.commentAt(at);
      at = commentAt !== null ? commentAt[0].end : (at + 1) >>> 0;
    }
    return at < within.end && holdsFor(within.end - 1, at => at < this.text.length && this.text[at] === ch("}"))
      ? Span.new(at, within.end)
      : null;
  }

  /** `"m" with { type: "json" };` */
  writeSource(this: Pinned<Organizer>, statement: Stmt, out: Pinned<Buf>): void {
    const source = statement.moduleSpecifierSpan();
    if (source === null) return;
    const importAttributes = statement.importAttributes();
    const end = importAttributes !== null ? importAttributes.bracesSpan().end : source.end;
    out.add(slice(this.file, Span.new(source.start, end)));
  }

  importCode(this: Pinned<Organizer>, import_: Pinned<NewImport>): Buf {
    if (this.printsSameAsSource(import_)) return this.sourceTextOf(import_.base);
    const original = import_.base.import();
    // The text before and after the braces is copied as is, with its comments.
    const import2 =
      original !== null ? (import_.named !== null && import_.braces !== null && import_.braces[0].eq(original) ? original : null) : null;
    const ownBraces = import2 !== null ? this.bracesIn(import2.clauseSpan()) : null;
    let hasSameName = import_.namespace === null;
    if (hasSameName) {
      const name = import_.name;
      const span = name !== null ? name.span() : null;
      const ident = original !== null ? original.default() : null;
      const span2 = ident !== null ? ident.span() : null;
      hasSameName = span === null || span2 === null ? span === null && span2 === null : span.equals(span2);
    }
    let out: Pinned<Buf>;
    if (ownBraces !== null && hasSameName) {
      out = Buf.of(slice(this.file, Span.new(import_.base.span().start, ownBraces.start)));
    } else {
      const out2 = pinned(Buf.ofText("import "));
      if (import_.isTypeOnly()) out2.addShort(0x2065707974n, 5);
      else if (import_.hasClause() && original !== null && original.isDeferred()) out2.addShort(0x207265666564n, 6);
      const name = import_.name;
      if (name !== null) {
        out2.add(slice(this.file, name.span()));
        if (import_.namespace !== null || import_.named !== null) out2.addShort(0x202cn, 2);
      }
      const namespace = import_.namespace;
      if (namespace !== null) {
        out2.addShort(0x207361202an, 5);
        out2.add(slice(this.file, namespace.span()));
      }
      out = out2;
    }
    const named = import_.named;
    if (named !== null) {
      const all = named.all();
      const elements = pinned(new Vec<Element>());
      elements.reserve(all.length);
      for (const item of all) {
        let element: Element;
        if (item.kind === SpecifierKind.Default) {
          const name = item.value;
          element = new Element(null, concat(letters("default as "), slice(this.file, name.span())), [0, 0]);
        } else {
          const it = item.value;
          const isRedundant = it.isRenamed() && !it.imported().isString() && isSame(it.imported().bytes(), it.local().bytes());
          const span = it.span();
          const code = isRedundant
            ? pinned(concat(it.isTypeOnly() ? letters("type ") : NOTHING, slice(this.file, it.local().span())))
            : pinned(Buf.of(slice(this.file, it.span())));
          const start = it.import().stmt().span().start;
          let found: usize | null = null;
          let count = 0;
          for (const importSpec of it.import().named().each(ImportSpec)) {
            if (importSpec.eq(it)) {
              found = count;
              break;
            }
            count++;
          }
          element = new Element(span, code, [start, found ?? 0]);
        }
        elements.push(element);
      }
      const braces = import_.braces;
      let braces2: [Import, boolean, Span] | null;
      if (braces !== null) {
        const f = (it: [Import, boolean]): [Import, boolean, Span] | null => {
          const [x, x2] = it;
          const bracesIn = this.bracesIn(it[0].clauseSpan());
          if (bracesIn === null) return null;
          return [x, x2, bracesIn];
        };
        braces2 = f(braces);
      } else {
        braces2 = null;
      }
      const isMultiLine = braces2 !== null && holdsFor(braces2, it => this.hasLineBreakIn(it[2].start, it[2].end));
      let hasTrailingComma: boolean;
      if (braces2 !== null) {
        const named = braces2[0].named().last(ImportSpec);
        const afterLast = named !== null ? this.skipTrivia(named.span().end, Stops.AtToken) : null;
        hasTrailingComma = braces2[1] && afterLast !== null && afterLast < this.text.length && this.text[afterLast] === ch(",");
      } else {
        hasTrailingComma = false;
      }
      this.writeElements(
        elements.all(),
        braces2 !== null ? braces2[0].stmt().span().start : 0,
        new ListFormat(isMultiLine, hasTrailingComma),
        out,
      );
    }
    if (ownBraces !== null) {
      out.add(slice(this.file, Span.new(ownBraces.end, import_.base.span().end)));
      if (!endsWithText(out.bytes(), ";")) out.push(ch(";"));
      return out.moved();
    }
    if (import_.hasClause()) out.addShort(0x206d6f726620n, 6);
    this.writeSource(import_.base.statement, out);
    out.push(ch(";"));
    return out.moved();
  }

  /**
   * `organizeDeclsWorker`, once the replacement for `old` is known. `new` holds, for each new declaration, the old
   * one whose comments it gets, and its code.
   */
  replace(this: Pinned<Organizer>, old: Lasting<Declaration[]>, new_: Lasting<[Declaration, Pinned<Buf>][]>): void {
    if (old.length === 0) return;
    const first = old[0];
    const rest = subarray(old, 1);
    if (new_.length === 0) {
      for (const declaration of old) {
        this.changes.push([Span.new(declaration.span().start, this.adjustedEnd(declaration.span().end)), new Buf()]);
      }
      return;
    }
    const text = pinned(new Buf());
    for (let index = 0; index < new_.length; index++) {
      const [base, code] = new_[index];
      if (index > 0) text.add(this.endOfLine);
      this.withComments(base, !base.span().equals(first.span()), code.bytes(), text);
    }
    text.add(this.endOfLine);
    this.changes.push([Span.new(first.span().start, this.adjustedEnd(first.span().end)), text]);
    let hasTrailingComment = this.endOfMultilineTrailingComment(first.span().end) !== null;
    for (const declaration of rest) {
      const start = this.adjustedStart(declaration, hasTrailingComment);
      this.changes.push([Span.new(start, this.adjustedEnd(declaration.span().end)), new Buf()]);
      hasTrailingComment = this.endOfMultilineTrailingComment(declaration.span().end) !== null;
    }
  }

  /**
   * True if reprinting `declarations` in the same order changes nothing: there's no other statement between them, no
   * comment that's printed with the second or a later one, and none has its `;` on a later line.
   */
  isPlain(this: Pinned<Organizer>, declarations: Lasting<Declaration[]>): boolean {
    let some = !declarations.some(x => this.beforeFarSemicolon(x) !== null);
    if (some) {
      const count = Math.min(declarations.length, declarations.length - 1);
      some = allFrom(0, count, i => {
        const b = declarations[1 + i];
        return (
          declarations[i].span().end === b.fullStart &&
          (this.comments.length === 0 || pinned(this.leadingComments(b.fullStart)).length === 0)
        );
      });
    }
    return some;
  }

  /** For a declaration with its `;` on a later line, returns the text before the `;`. */
  beforeFarSemicolon(this: Pinned<Organizer>, declaration: Declaration): Bytes | null {
    const text = stripSuffix(slice(this.file, declaration.span()), ";");
    if (text === null) return null;
    const before = trimAsciiEnd(text);
    const end = (declaration.span().start + (before.length >>> 0)) >>> 0;
    const at = partitionPoint(this.comments.room, 0, this.comments.length, it => it[0].end < end);
    const isAfterComment = at < this.comments.length && this.comments.room[at][0].end === end;
    return !isAfterComment && indexOfAny(cut(text, before.length), letters("\n\r")) !== null ? before : null;
  }

  /** `declaration` as in the source, with its `;` where the printer puts it. */
  sourceTextOf(this: Pinned<Organizer>, declaration: Declaration): Buf {
    const before = this.beforeFarSemicolon(declaration);
    if (before !== null) return concat(before, letters(";"));
    return Buf.of(slice(this.file, declaration.span()));
  }

  hasCommentIn(this: Pinned<Organizer>, span: Span): boolean {
    const next = partitionPoint(this.comments.room, 0, this.comments.length, comment => comment[0].start < span.start);
    return next < this.comments.length && this.comments.room[next][0].end <= span.end;
  }

  /**
   * True if the printer's output for `import` matches the source. The printer builds a new list from the braces'
   * contents and drops some of the comments there.
   */
  printsSameAsSource(this: Pinned<Organizer>, import_: Pinned<NewImport>): boolean {
    if (!import_.isUnchanged()) return false;
    const import2 = import_.base.import();
    const span = import2 !== null ? this.bracesIn(import2.clauseSpan()) : null;
    return !(span !== null && this.hasCommentIn(span));
  }

  /** `organizeImportsWorker` */
  organizeImports(this: Pinned<Organizer>, old: Lasting<Declaration[]>): void {
    const new_ = pinned(roomyRecords<NewImport>(old.length));
    for (const group of this.sortedByModule(old).all()) {
      const declarations = group.all();
      const records = pinned(new Records<NewImport>());
      for (const declaration of declarations) {
        const f = (it: Declaration): Pinned<NewImport> | null => {
          const import2 = it.import();
          if (import2 === null) return null;
          return NewImport.of(it, import2);
        };
        const newImport = f(declaration);
        if (newImport === null) continue;
        records.push(newImport);
      }
      let imports = records;
      if (!this.options.skipsDestructiveCodeActions) imports = this.removeUnusedImports(imports);
      imports = this.coalesceImports(imports);
      stableSortByClone(imports, (a, b) => {
        return orderOf(a.kindOrder(), b.kindOrder());
      });
      new_.add(imports.all());
    }
    let isSame2: boolean = new_.length === old.length && this.isPlain(old);
    if (isSame2) {
      const newImports = new_.all();
      const count = Math.min(newImports.length, old.length);
      isSame2 = allFrom(0, count, i => {
        const newImportsNew = newImports[i];
        return newImportsNew.base.span().equals(old[i].span()) && this.printsSameAsSource(newImportsNew);
      });
    }
    if (!isSame2) {
      const newImports = new_.all();
      const new_2 = pinned(new Vec<[Declaration, Pinned<Buf>]>());
      new_2.reserve(newImports.length);
      for (const newImport of newImports) new_2.push([newImport.base, this.importCode(newImport)]);
      this.replace(old, new_2.all());
    }
  }

  exportCode(this: Pinned<Organizer>, base: Declaration, export_: Export, items: Lasting<ExportSpec[]>): Buf {
    const out = export_.isTypeOnly() ? pinned(Buf.ofText("export type ")) : pinned(Buf.ofText("export "));
    const elements = pinned(new Vec<Element>());
    elements.reserve(items.length);
    for (const item of items) {
      const span = item.span();
      const code = pinned(Buf.of(slice(this.file, item.span())));
      const start = item.export().stmt().span().start;
      let found: usize | null = null;
      let count = 0;
      for (const item2 of item.export().items().each(ExportSpec)) {
        if (item2.eq(item)) {
          found = count;
          break;
        }
        count++;
      }
      elements.push(new Element(span, code, [start, found ?? 0]));
    }
    const format = new ListFormat(false, false);
    this.writeElements(elements.all(), base.span().start, format, out);
    if (export_.hasFrom()) {
      out.addShort(0x206d6f726620n, 6);
      this.writeSource(base.statement, out);
    }
    out.push(ch(";"));
    return out.moved();
  }

  /** `organizeExportsWorker` */
  organizeExports(this: Pinned<Organizer>, old: Lasting<Declaration[]>): void {
    const typeOrder = this.options.typeOrder ?? TypeOrder.Last;
    const new_ = pinned(roomy<[Declaration, Pinned<Buf>]>(old.length));
    let isSame: boolean = true;
    for (const group of this.sortedByModule(old).all()) {
      // `coalesceExportsWorker`
      const found =
        group.all().find(item => {
          const kind = item.statement.kind();
          return kind.kind === StmtKindTag.ExportStar && kind.alias === null;
        }) ?? null;
      const declaration: [Declaration, Pinned<Buf>] | null = found !== null ? [found, this.sourceTextOf(found)] : null;
      if (declaration !== null) new_.push(declaration);
      const declarations = group.all();
      let count = 0;
      for (const declaration of declarations) {
        const kind = declaration.statement.kind();
        if (!(kind.kind === StmtKindTag.ExportStar && kind.alias === null)) continue;
        count++;
      }
      isSame &&= count <= 1;
      const all: Lasting<boolean[]> = [false, true];
      for (const isTypeOnly of all) {
        const declarations = group.all();
        const sameKind = pinned(new Vec<Declaration>());
        for (const declaration of declarations) {
          const kind = declaration.statement.kind();
          const holds =
            kind.kind === StmtKindTag.ExportNamed
              ? kind.value.isTypeOnly() === isTypeOnly
              : kind.kind === StmtKindTag.ExportStar && kind.alias !== null
                ? kind.typeOnly === isTypeOnly
                : false;
          if (!holds) continue;
          sameKind.push(declaration);
        }
        if (sameKind.length === 0) continue;
        const first = sameKind.room[0];
        isSame &&= sameKind.length === 1;
        const kind = first.statement.kind();
        if (kind.kind !== StmtKindTag.ExportNamed) {
          new_.push([first, this.sourceTextOf(first)]);
          continue;
        }
        const export_ = kind.value;
        const sameKindDeclarations = sameKind.all();
        const sourceSpecs = pinned(new Vec<ExportSpec>());
        for (const part of sameKindDeclarations) {
          const kind = part.statement.kind();
          const list = kind.kind === StmtKindTag.ExportNamed ? kind.value.items() : null;
          if (list === null) continue;
          for (const exportSpec of list.each(ExportSpec)) sourceSpecs.push(exportSpec);
        }
        const items = pinned(sourceSpecs.clone());
        stableSortBy(items.all(), (a, b) =>
          compareSpecifiers(
            [a.isTypeOnly(), a.exported().bytes()],
            [b.isTypeOnly(), b.exported().bytes()],
            this.namedComparer ?? Comparer.CaseSensitive,
            typeOrder,
          ),
        );
        const exportSpecs = items.all();
        const sourceSpecsExportSpecs = sourceSpecs.all();
        const count = Math.min(exportSpecs.length, sourceSpecsExportSpecs.length);
        const isSorted =
          allFrom(0, count, i => exportSpecs[i].span().equals(sourceSpecsExportSpecs[i].span())) && !this.hasCommentIn(first.span());
        isSame &&= isSorted;
        new_.push([first, isSorted && sameKind.length === 1 ? this.sourceTextOf(first) : this.exportCode(first, export_, items.all())]);
      }
    }
    let holds: boolean = new_.length === old.length && this.isPlain(old);
    if (holds) {
      const declarations = new_.all();
      const count = Math.min(declarations.length, old.length);
      holds = allFrom(0, count, i => declarations[i][0].span().equals(old[i].span()));
    }
    isSame &&= holds;
    if (!isSame) this.replace(old, new_.all());
  }

  /**
   * The imports and the groups of exports (`getTopLevelExportGroups`) among `statements`. `start` is the end of the
   * token before the first statement.
   */
  declarationsIn(
    this: Pinned<Organizer>,
    statements: List<Stmt>,
    start: u32,
  ): [Pinned<Vec<Declaration>>, Pinned<Vec<Pinned<Vec<Declaration>>>>] {
    const imports = pinned(new Vec<Declaration>());
    const exports = pinned(vecOf<Pinned<Vec<Declaration>>>([new Vec<Declaration>()]));
    let fullStart: u32 = start;
    // A run of consecutive exports without a `from` ends a group.
    let isInLocalRun: boolean = false;
    for (const statement of statements.each(Stmt)) {
      const declaration: Declaration = new Declaration(statement, fullStart);
      fullStart = statement.span().end;
      const kind = statement.kind();
      const isExport = kind.kind === StmtKindTag.ExportNamed || kind.kind === StmtKindTag.ExportStar;
      if (isInLocalRun && !isExport) {
        isInLocalRun = false;
        exports.push(new Vec<Declaration>());
      }
      if (statement.kind().kind === StmtKindTag.Import) {
        imports.push(declaration);
      } else if (isExport) {
        const more = declaration.module() === null;
        isInLocalRun ||= more;
        const last = exports.length - 1;
        if (exports.length > 0) {
          const group = exports.room[last];
          group.push(declaration);
        }
      }
    }
    return [imports, exports];
  }
}

function stableSortByClone(items: Pinned<Records<NewImport>>, compare: (a: Pinned<NewImport>, b: Pinned<NewImport>) => int): void {
  const end = items.length;
  const order = pinned(new Vec<usize>());
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  stableSortBy<usize>(order.all(), (a, b) => compare(items.room[a], items.room[b]));
  const all = order.all();
  const records = pinned(new Records<NewImport>());
  records.reserve(all.length);
  for (const item of all) records.push(items.room[item].cloneClone());
  items.become(records);
}

/**
 * The text that the plugin hands to Prettier in place of `file`. Returns `null` if it's the same text, or one that
 * formats the same.
 */
export function preprocess(file: File, options: Options, endOfLine: Bytes): Pinned<Buf> | null {
  const text = file.hir.text;
  if (contains(text, letters("// organize-imports-ignore")) || contains(text, letters("// tslint:disable:ordered-imports"))) return null;
  const found = astBody(file).some(Stmt, it => {
    const kind = it.kind();
    return (
      kind.kind === StmtKindTag.Import ||
      kind.kind === StmtKindTag.ExportNamed ||
      kind.kind === StmtKindTag.ExportStar ||
      kind.kind === StmtKindTag.Module
    );
  });
  if (!found) return null;
  const iterator = pinned(comments(file));
  const all = pinned(new Vec<[Span, boolean]>());
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.raw.kind === TokenKind.Shebang) continue;
    all.push([it.span(), (it.raw.kind as TokenKind) === TokenKind.Block]);
  }
  const organizer = pinned(
    new Organizer(
      file,
      text,
      options,
      endOfLine,
      /* comments */ all.moved(),
      Comparer.IgnoringCase,
      /* namedComparer */ null,
      TypeOrder.Last,
      /* jsxNames */ new Vec<Pinned<Buf>>(),
      /* changes */ new Vec<[Span, Pinned<Buf>]>(),
    ),
  );
  const token = comments(file).next();
  const start = token !== null && token.raw.kind === TokenKind.Shebang ? token.span().end : 0;
  const [imports, exports]: [Pinned<Vec<Declaration>>, Pinned<Vec<Pinned<Vec<Declaration>>>>] = organizer.declarationsIn(
    astBody(file),
    start,
  );
  const groups = pinned(organizer.groupByNewlineContiguous(imports.all()));
  const declarations = groups.all();
  const names = pinned(new Vec<Pinned<Vec<Bytes>>>());
  names.reserve(declarations.length);
  for (const declaration of declarations) names.push(mappedList<Declaration, Bytes>(declaration.all(), item => item.module() ?? NOTHING));
  organizer.moduleComparer = detectCaseSensitivityBySort(names.all());
  const typeOrder = options.typeOrder;
  const orders = typeOrder !== null ? pinned(vecOf([typeOrder])) : pinned(vecOf([TypeOrder.Last, TypeOrder.Inline, TypeOrder.First]));
  const detected = detectNamedImportOrganizationBySort(imports.all(), orders.all());
  organizer.namedComparer = detected !== null ? detected[0] : null;
  const optionsTypeOrder = options.typeOrder ?? (detected !== null ? detected[1] : null);
  organizer.typeOrder = optionsTypeOrder ?? TypeOrder.Last;
  if (options.jsxNeedsImport && file.hasExprs([ExprTag.Jsx])) {
    const firstToken = programSpan(file).start;
    const spans = organizer.comments.all();
    let buf: Pinned<Buf> | null = null;
    for (const span of spans) {
      if (span[0].end > firstToken) break;
      if (!span[1]) continue;
      const f = (it: [Span, boolean]): Pinned<Buf> | null => {
        const text = slice(file, it[0]);
        const index = indexOf(text, letters("@jsx"));
        if (index === null) return null;
        const bytes = stripPrefix(cut(text, index + 4), " ");
        if (bytes === null) return null;
        const rest = trimAsciiStart(bytes);
        let count = 0;
        for (const item of rest) {
          if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36)) break;
          count++;
        }
        return Buf.of(cut(rest, 0, count));
      };
      const spanF = f(span);
      if (spanF !== null) {
        buf = spanF;
        break;
      }
    }
    const namespace = buf ?? pinned(Buf.of(options.jsxNamespace));
    // `/** @jsx h */`
    const firstToken2 = programSpan(file).start;
    const organizerSpans = organizer.comments.all();
    let buf2: Pinned<Buf> | null = null;
    for (const organizerSpan of organizerSpans) {
      if (organizerSpan[0].end > firstToken2) break;
      if (!organizerSpan[1]) continue;
      const f = (it: [Span, boolean]): Pinned<Buf> | null => {
        const text = slice(file, it[0]);
        const index = indexOf(text, letters("@jsxFrag"));
        if (index === null) return null;
        const bytes = stripPrefix(cut(text, index + 8), " ");
        if (bytes === null) return null;
        const rest = trimAsciiStart(bytes);
        let count = 0;
        for (const item of rest) {
          if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36)) break;
          count++;
        }
        return Buf.of(cut(rest, 0, count));
      };
      const buf = f(organizerSpan);
      if (buf !== null) {
        buf2 = buf;
        break;
      }
    }
    const fragmentFactory: Pinned<Buf> | null = buf2 ?? (options.jsxFragmentFactory !== null ? Buf.of(options.jsxFragmentFactory) : null);
    const bufs: Lasting<Pinned<Buf>[]> = [namespace];
    const bufs2: Lasting<Pinned<Buf>[]> = fragmentFactory !== null ? [fragmentFactory] : [];
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of [namespace] as const) vec.push(item);
    vec.add(bufs2);
    organizer.jsxNames.become(vec);
  }
  for (const group of groups.all()) organizer.organizeImports(group.all());
  const exportsDeclarations = exports.all();
  const vec = pinned(new Vec<Pinned<Vec<Declaration>>>());
  for (const part of exportsDeclarations) {
    for (const item of organizer.groupByNewlineContiguous(part.all()).all()) vec.push(item);
  }
  for (const group of vec.all()) organizer.organizeExports(group.all());
  for (const statement of astBody(file).each(Stmt)) {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Module) continue;
    const module = kind.value;
    const name = module.getName();
    const body = module.bodySpan();
    if (!((name.kind === ModuleNameKind.String || name.kind === ModuleNameKind.Global) && body !== null)) continue;
    const [imports, exports]: [Pinned<Vec<Declaration>>, Pinned<Vec<Pinned<Vec<Declaration>>>>] = organizer.declarationsIn(
      module.body(),
      (body.start + 1) >>> 0,
    );
    for (const group of organizer.groupByNewlineContiguous(imports.all()).all()) organizer.organizeImports(group.all());
    const declarations = exports.all();
    const exports2 = pinned(new Vec<Declaration>());
    for (const part of declarations) {
      for (const item of part.all()) exports2.push(item);
    }
    organizer.organizeExports(exports2.all());
  }
  if (organizer.changes.length === 0) return null;
  const changes = pinned(organizer.changes.moved());
  sortSliceByKey<[Span, Pinned<Buf>], u32>(changes.all(), change => change[0].start, u32Cmp);
  const out = pinned(new Buf(text.length));
  let at: usize = 0;
  const spans = changes.all();
  for (const [span, newText] of spans) {
    const to = Math.max(span.start, at);
    out.add(at <= to && to <= text.length ? cut(text, at, to) : NOTHING);
    out.add(newText.bytes());
    at = Math.max(at, span.end);
  }
  out.add(at <= text.length ? cut(text, at) : NOTHING);
  return out;
}
