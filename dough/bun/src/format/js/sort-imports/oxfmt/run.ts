"use on demand";
"use among threads";
import { trimAscii, trimAsciiEnd } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWith, startsWithText } from "../../../../../rust/bytes.ts";
import { Ref, USIZE_MAX } from "../../../../../rust/core.ts";
import { anyFrom, either } from "../../../../../rust/lists.ts";
import { Pulled, Vec, isSameList, pinned, roomy, vecOf } from "../../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, containsChar, immutableLastIndexOfChar, indexOfCharUsize } from "../../../../bun-core/string/immutable.ts";
import { sortSliceByKey3 } from "../../../../collections/index-sort.ts";
import { usizeCmp } from "../../../../common/answers.ts";
import { Interned, LineMode } from "../../../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter, equalsFormatElement } from "../../../ir/formatter.ts";
import { stmtAsAstNodes } from "../../ast-nodes.ts";
import type { CommentList } from "../../comments.ts";
import { natord } from "../compare.ts";
import { type SortImports, stableSortBy } from "../index.ts";
import { Modifier, type Options, Selector, modifierBit, selectorBit } from "./options.ts";
import { asLeadingComments, formatLeadingCommentsFmt } from "../../trivia.ts";
import { hasIgnorePragma, hasPragma } from "../../../pragma.ts";
import type { CommentsComment } from "../../../../lint/ast/comments.ts";
import { type Import, ImportSpec } from "../../../../lint/ast/decl.ts";
import { slice } from "../../../../lint/ast/index.ts";
import { type Stmt, StmtKindTag } from "../../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../../lint/ast/walk.ts";
import { isFileLevelComment } from "../../../../lint/fix.ts";
import { isFlowFile } from "../../../../lint/linter/syntax/index.ts";
import { Span } from "../../../../lint/span.ts";
import { isBuiltinModule } from "../../../../lint/utils/node.ts";

/** oxc's `SourceLine`. The ranges index the formatter's pool. */
const enum LineKind {
  /** An import, with the comments before and after it on its line. `index` is its position in the run. */
  Import,
  Empty,
  /** Only comments. */
  Comment,
}
type Line =
  | { readonly kind: LineKind.Import; readonly range: Interned; readonly index: u32 }
  | { readonly kind: LineKind.Empty }
  | { readonly kind: LineKind.Comment; readonly value: Interned };

function lineWrite(self: Line, out: Pinned<Vec<FormatElement>>, preservesEmptyLine: boolean): void {
  let range: Interned;
  switch (self.kind) {
    case LineKind.Empty:
      if (preservesEmptyLine) {
        out.push({ kind: FormatElementKind.Line, value: LineMode.Empty });
        return;
      }
      return;
    case LineKind.Import:
      range = self.range;
      break;
    case LineKind.Comment:
      range = self.value;
      break;
  }
  out.push({ kind: FormatElementKind.Interned, value: range });
  out.push({ kind: FormatElementKind.Line, value: LineMode.Hard });
}

/**
 * An import, and how oxc reads its output: it goes by the text in the document, where a comment is text like any
 * other.
 */
export class PrintedImport implements Value {
  constructor(
    /** The first text after the `from`, or after the `import` if there's no `from`. */
    readonly source: Bytes,
    readonly isSideEffect: boolean,
    readonly isTypeOnly: boolean,
    /** Also if there's a comment before the `*`. */
    readonly hasDefault: boolean,
    readonly hasNamespace: boolean,
    readonly hasNamed: boolean,
  ) {}

  withSource(value: Bytes): PrintedImport {
    "use inline";
    return new PrintedImport(/* source */ value, this.isSideEffect, this.isTypeOnly, this.hasDefault, this.hasNamespace, this.hasNamed);
  }

  withHasDefault(value: boolean): PrintedImport {
    "use inline";
    return new PrintedImport(this.source, this.isSideEffect, this.isTypeOnly, /* hasDefault */ value, this.hasNamespace, this.hasNamed);
  }

  static new(statement: Stmt, import_: Import, f: Pinned<IrFormatterFormatter>): PrintedImport {
    const source = import_.specSpan() ?? Span.default();
    let printed: PrintedImport = new PrintedImport(
      slice(f.file(), source),
      import_.isSideEffect(),
      import_.isTypeOnly(),
      import_.default() !== null,
      import_.namespace() !== null,
      !import_.named().isEmpty(ImportSpec),
    );
    const beforeSource = Span.new(statement.span().start, source.start);
    if (f.comments().hasCommentInSpan(beforeSource)) {
      const keywordEnd = (statement.span().start + ("import".length >>> 0)) >>> 0;
      // Without a `from`, everything counts as after it.
      let isAfterFrom = import_.isSideEffect();
      let position: u32 = isAfterFrom ? keywordEnd : import_.clauseSpan().end;
      const iterator = pinned(f.comments().commentsInSpan(Span.before(position, source)).iter());
      let found: CommentsComment | null = null;
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        const more = contains(slice(f.file(), Span.before(position, comment.span())), letters("from"));
        isAfterFrom ||= more;
        position = comment.span().end;
        if (isAfterFrom) {
          found = comment;
          break;
        }
      }
      if (found !== null) {
        const text = slice(f.file(), found.span());
        const index = indexOfCharUsize(text, 10);
        printed = printed.withSource(index !== null ? trimAsciiEnd(cut(text, 0, index)) : text);
      }
      const namespaceSpan = import_.namespaceSpan();
      const star = namespaceSpan !== null && import_.default() === null ? namespaceSpan : null;
      const more = star !== null && !f.comments().commentsInSpan(Span.before(keywordEnd, star)).isEmpty();
      printed = printed.withHasDefault(either(printed.hasDefault, more));
    }
    return printed;
  }
}

/** oxc's `SortableImport` */
class Unit implements Value {
  constructor(
    /** The comments directly before it, with no empty line between: a range of the lines. */
    readonly leading: [usize, usize],
    readonly line: Line,
    readonly group: usize,
    readonly source: Bytes,
    readonly isSideEffect: boolean,
    /** It stays in place. */
    readonly isIgnored: boolean,
  ) {}
}

/** Comments that an empty line separates from the next import. They stay in place. */
class Orphan implements Value {
  constructor(
    readonly lines: Pinned<Vec<Line>>,
    /** The import it follows. `null` means before the first. */
    readonly afterSlot: usize | null,
  ) {}
}

/** `extract_source_path`: `"./a.js?b"` becomes `./a.js`. */
function sourcePath(rawSource: Bytes): Bytes {
  let source = rawSource;
  const all = "\"'";
  for (let i = 0; i < 2; i++) {
    const quote = all.charCodeAt(i);
    for (;;) {
      if (source.length < 1) break;
      const first = source[0];
      const rest = cut(source, 1);
      if (first !== quote) break;
      source = rest;
    }
    for (;;) {
      if (source.length < 1) break;
      const last = source[source.length - 1];
      const rest = cut(source, 0, source.length - 1);
      if (last !== quote) break;
      source = rest;
    }
  }
  const index = indexOfCharUsize(source, ch("?"));
  return index !== null ? cut(source, 0, index) : source;
}

/** True if `Path.new(source).extension()` is a style sheet's. */
function isStyle(source: Bytes): boolean {
  const x = source.length;
  let count = 0;
  for (let i = source.length - 1; i >= 0; i--) {
    if (source[i] !== ch("/")) break;
    count++;
  }
  const trimmed = x - count;
  const path = cut(source, 0, trimmed);
  const lastIndex = immutableLastIndexOfChar(path, ch("/"));
  const name = lastIndex !== null ? cut(path, lastIndex + 1) : path;
  const dot = immutableLastIndexOfChar(name, ch("."));
  if (dot !== null && dot > 0 && !isText(name, "..")) {
    const x = cut(name, dot + 1);
    if (
      isText(x, "css") ||
      isText(x, "scss") ||
      isText(x, "sass") ||
      isText(x, "less") ||
      isText(x, "styl") ||
      isText(x, "pcss") ||
      isText(x, "sss")
    )
      return true;
    return false;
  }
  return false;
}

/** `compute_import_metadata`: the group, and true if the import stays in place. */
function classify(import_: PrintedImport, source: Bytes, options: Pinned<Options>): [usize, boolean] {
  const isSideEffect = import_.isSideEffect;
  const style = isStyle(source);
  let selectors: u16 = selectorBit(Selector.Import);
  const applies = isSideEffect && style;
  selectors |= applies ? selectorBit(Selector.SideEffectStyle) : 0;
  selectors |= isSideEffect ? selectorBit(Selector.SideEffect) : 0;
  selectors |= style ? selectorBit(Selector.Style) : 0;
  const applies2 = import_.isTypeOnly;
  selectors |= applies2 ? selectorBit(Selector.Type) : 0;
  const applies3 = startsWithText(source, "#");
  selectors |= applies3 ? selectorBit(Selector.Subpath) : 0;
  // `to_path_kind`
  let selector: Selector;
  if (startsWithText(source, "node:") || startsWithText(source, "bun:") || isBuiltinModule(source)) {
    selector = Selector.Builtin;
  } else if (
    (source.length === 1 && source[0] === ch(".")) ||
    isText(source, "./") ||
    isText(source, "./index") ||
    isText(source, "./index.js") ||
    isText(source, "./index.ts") ||
    isText(source, "./index.d.ts") ||
    isText(source, "./index.d.js")
  ) {
    selector = Selector.Index;
  } else if (startsWithText(source, "..")) {
    selector = Selector.Parent;
  } else if (startsWithText(source, ".")) {
    selector = Selector.Sibling;
  } else {
    if (options.internalPattern.all().some(x => startsWith(source, x.bytes()))) selector = Selector.Internal;
    else selector = Selector.External;
  }
  selectors |= selectorBit(selector);
  let modifiers: u8 = import_.isTypeOnly ? modifierBit(Modifier.Type) : modifierBit(Modifier.Value);
  modifiers |= isSideEffect ? modifierBit(Modifier.SideEffect) : 0;
  const applies4 = import_.hasDefault;
  modifiers |= applies4 ? modifierBit(Modifier.Default) : 0;
  const applies5 = import_.hasNamespace;
  modifiers |= applies5 ? modifierBit(Modifier.Wildcard) : 0;
  const applies6 = import_.hasNamed;
  modifiers |= applies6 ? modifierBit(Modifier.Named) : 0;
  const isIgnored = !options.sortSideEffects && isSideEffect && !options.regroupsSideEffect && !(style && options.regroupsSideEffectStyle);
  return [options.groupOf(source, selectors, modifiers), isIgnored];
}

/** `sortWithinGroup` */
function sortWithinGroup(indices: Lasting<usize[]>, units: Lasting<Unit[]>, options: Pinned<Options>): void {
  if (options.sortSideEffects) {
    stableSortBy(indices, (a, b) => {
      const order = natord(units[a].source, units[b].source, options.ignoreCase);
      if (options.isDescending) return 0 - order;
      return order;
    });
    return;
  }
  // Side-effect imports keep their positions among the others.
  const others2 = pinned(new Vec<usize>());
  for (const indice of indices) {
    if (!!units[indice].isSideEffect) continue;
    others2.push(indice);
  }
  const indices2 = others2.all();
  stableSortBy<usize>(indices2, (a, b) => {
    const order = natord(units[a].source, units[b].source, options.ignoreCase);
    if (options.isDescending) return 0 - order;
    return order;
  });
  const others = new Pulled<usize>(vecOf(others2.all()).all());
  for (let i = 0; i < indices.length; i++) {
    if (!!units[indices[i]].isSideEffect) continue;
    const x = others.has() ? others.take() : null;
    indices[i] = x ?? indices[i];
  }
}

/** `SortSortableImports::sort`: the order of `units`. */
function sortedOrder(units: Lasting<Unit[]>, options: Pinned<Options>): Vec<usize> {
  const end = units.length;
  const sortable2 = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    if (!!units[item].isIgnored) continue;
    sortable2.push(item);
  }
  sortSliceByKey3(sortable2.all(), index => units[index].group, usizeCmp);
  let start: usize = 0;
  while (start < sortable2.length) {
    const group = units[sortable2.room[start]].group;
    let count = 0;
    for (let i = start; i < sortable2.length; i++) {
      if (units[sortable2.room[i]].group !== group) break;
      count++;
    }
    const end = start + count;
    sortWithinGroup(subarray(sortable2.room, start, end), units, options);
    start = end;
  }
  const sortable = new Pulled<usize>(vecOf(sortable2.all()).all());
  const unitsEnd = units.length;
  const vec = pinned(new Vec<usize>());
  vec.reserve(unitsEnd);
  for (let i = 0; i < unitsEnd; i++) {
    let x: usize;
    if (units[i].isIgnored) {
      x = i;
    } else {
      const sortableX = sortable.has() ? sortable.take() : null;
      x = sortableX ?? i;
    }
    vec.push(x);
  }
  return vec.moved();
}

/** `shouldInsertNewlineBetween` */
function shouldInsertNewlineBetween(options: Pinned<Options>, previous: usize, current: usize, slotHadLeadingBlank: boolean): boolean {
  if (previous > current) return slotHadLeadingBlank;
  if (options.newlineBoundaryOverrides.length === 0) return options.newlinesBetween;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([previous, current]);
  const from = ref.value[0];
  const end = ref.value[1];
  return anyFrom(from, end, i => {
    const x = i < options.newlineBoundaryOverrides.length ? options.newlineBoundaryOverrides.room[i] : null;
    return x ?? options.newlinesBetween;
  });
}

/** Writes the lines of a chunk, which has no boundary in it, with its imports sorted. */
function writeSorted(
  lines: Lasting<Line[]>,
  imports: Lasting<PrintedImport[]>,
  options: Pinned<Options>,
  isBeforeBoundary: boolean,
  out: Pinned<Vec<FormatElement>>,
): void {
  // `into_sorted_import_units`
  const units = pinned(roomy<Unit>(imports.length));
  const orphans = pinned(new Vec<Orphan>());
  const slotHadLeadingBlank = pinned(roomy<boolean>(imports.length));
  // The lines since the last import up to the last empty line, and the index where the lines after it start.
  let orphanPending: Pinned<Vec<Line>> = new Vec<Line>();
  let currentPending: usize = 0;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    switch (line.kind) {
      case LineKind.Import: {
        const index = line.index;
        slotHadLeadingBlank.push(orphanPending.all().some(x => x.kind === LineKind.Empty));
        const afterSlot: usize | null = units.length >= 1 ? units.length - 1 : null;
        const orphan = orphanPending;
        orphanPending = new Vec<Line>();
        if (afterSlot !== null) {
          orphan.retain(it => {
            if (it.kind === LineKind.Comment) return true;
            return false;
          });
        }
        if (orphan.length !== 0) orphans.push(new Orphan(orphan, afterSlot));
        if (index >= imports.length) continue;
        const printed = imports[index];
        const source = sourcePath(printed.source);
        const [group, isIgnored]: [usize, boolean] = classify(printed, source, options);
        units.push(new Unit(/* leading */ [currentPending, at], line, group, source, printed.isSideEffect, isIgnored));
        currentPending = at + 1;
        break;
      }
      case LineKind.Empty:
        orphanPending.add(subarray(lines, currentPending, at + 1));
        currentPending = at + 1;
        break;
      case LineKind.Comment:
        break;
    }
  }
  orphanPending.add(subarray(lines, currentPending));
  const order = pinned(sortedOrder(units.all(), options));
  for (const orphan of orphans.all()) {
    if (orphan.afterSlot !== null) continue;
    for (const line of orphan.lines.all()) lineWrite(line, out, true);
  }
  let previousGroup: usize | null = null;
  let hasSeenNotIgnored: boolean = false;
  const all = order.all();
  let count = 0;
  for (const slot of all) {
    if (slot >= units.length) continue;
    const i = count++;
    const unit = units.room[slot];
    if (
      previousGroup !== null &&
      previousGroup !== unit.group &&
      hasSeenNotIgnored &&
      shouldInsertNewlineBetween(options, previousGroup, unit.group, i < slotHadLeadingBlank.length && slotHadLeadingBlank.room[i])
    ) {
      out.push({ kind: FormatElementKind.Line, value: LineMode.Empty });
    }
    previousGroup = unit.group;
    hasSeenNotIgnored ||= !unit.isIgnored;
    const from = unit.leading[0];
    const to = unit.leading[1];
    for (let i2 = from; i2 < to; i2++) {
      const line = lines[i2];
      lineWrite(line, out, options.partitionByNewline);
    }
    lineWrite(unit.line, out, false);
    for (const orphan of orphans.all()) {
      if (orphan.afterSlot !== i) continue;
      for (const line of orphan.lines.all()) lineWrite(line, out, false);
    }
  }
  const trailingLines = orphanPending.all();
  for (let at = 0; at < trailingLines.length; at++) {
    const line = trailingLines[at];
    const isLastEmptyLine = at + 1 === orphanPending.length && line.kind === LineKind.Empty;
    lineWrite(line, out, !isLastEmptyLine || isBeforeBoundary);
  }
}

/** oxc's `transform` */
function transform(
  lines: Lasting<Line[]>,
  imports: Lasting<PrintedImport[]>,
  options: Pinned<Options>,
  out: Pinned<Vec<FormatElement>>,
): void {
  let start: usize = 0;
  while (start < lines.length) {
    const line = lines[start];
    let holds: boolean;
    switch (line.kind) {
      case LineKind.Import: {
        const index = line.index;
        holds = options.stopsAtSideEffects && index < imports.length && imports[index].isSideEffect;
        break;
      }
      case LineKind.Empty:
        holds = options.partitionByNewline;
        break;
      case LineKind.Comment:
        holds = options.partitionByComment;
        break;
    }
    if (holds) {
      lineWrite(lines[start], out, true);
      start++;
      continue;
    }
    let count = 0;
    for (let i = start; i < lines.length; i++) {
      const line = lines[i];
      let holds: boolean;
      switch (line.kind) {
        case LineKind.Import: {
          const index = line.index;
          holds = options.stopsAtSideEffects && index < imports.length && imports[index].isSideEffect;
          break;
        }
        case LineKind.Empty:
          holds = options.partitionByNewline;
          break;
        case LineKind.Comment:
          holds = options.partitionByComment;
          break;
      }
      if (holds) break;
      count++;
    }
    const end = start + count;
    writeSorted(subarray(lines, start, end), imports, options, end < lines.length, out);
    start = end;
  }
  // Every line is written with a line break after it. Whatever follows the run writes its own.
  if (out.length > 0) out.pop();
}

/** A run of imports that are printed as they are. What's before the first one doesn't matter if that stays first. */
export class UnchangedImports implements Value {
  constructor(
    readonly lines: Inline<Pinned<Vec<Line>>>,
    readonly imports: Inline<Pinned<Vec<PrintedImport>>>,
  ) {}

  static default(): UnchangedImports {
    "use inline";
    return new UnchangedImports(new Vec<Line>(), new Vec<PrintedImport>());
  }

  nextRange(this: Pinned<UnchangedImports>): Interned {
    return new Interned(this.lines.length, 0);
  }

  isEmpty(this: Pinned<UnchangedImports>): boolean {
    return this.imports.length === 0;
  }

  emptyLine(this: Pinned<UnchangedImports>): void {
    this.lines.push({ kind: LineKind.Empty });
  }

  comment(this: Pinned<UnchangedImports>): void {
    this.lines.push({ kind: LineKind.Comment, value: this.nextRange() });
  }

  import(this: Pinned<UnchangedImports>, import_: PrintedImport): void {
    "use inline";
    this.lines.push({ kind: LineKind.Import, range: this.nextRange(), index: this.imports.length });
    this.imports.push(import_);
  }

  /** Ends the run. Returns true if sorting leaves it as it is. */
  finish(this: Pinned<UnchangedImports>, how: Pinned<SortImports>): boolean {
    let isSorted2: boolean = this.imports.length < 2;
    if (!isSorted2) {
      const options = how.asOxfmt();
      if (options !== null) {
        const before = pinned(new Vec<FormatElement>());
        const after = pinned(new Vec<FormatElement>());
        for (const line of this.lines.all()) lineWrite(line, before, true);
        if (before.length > 0) before.pop();
        transform(this.lines.all(), this.imports.all(), options, after);
        isSorted2 = isSameList(before.all(), after.all(), (x, y) => equalsFormatElement(x, y));
      } else {
        isSorted2 = false;
      }
    }
    this.lines.length = 0;
    this.imports.length = 0;
    return isSorted2;
  }
}

/**
 * Wraps `isFileLevelComment`. `// eslint-disable-next-line`, `// @ts-ignore` and `// @ts-expect-error` apply
 * to the next statement, so they don't count.
 */
function isAboutTheFile(comment: CommentsComment): boolean {
  const text = comment.text();
  // These pragmas decide how Prettier parses the file. It matches them loosely: `// @flow.` counts too.
  return (
    isFileLevelComment(text, comment.content()) ||
    (containsChar(text, ch("@")) && (isFlowFile(text, NOTHING) || hasPragma(text) || hasIgnorePragma(text)))
  );
}

/**
 * Sorts the runs of imports in a list of statements. The caller that prints the list announces each thing it's about
 * to print.
 */
export class ImportRun implements Value {
  constructor(
    /** `null` if imports aren't sorted this way. Everything here is then a no-op. */
    readonly how: Pinned<SortImports> | null,
    /** Where the capture of the current run starts. */
    public slot: usize | null,
    /** True if the next statement can be part of a run, if that's known yet. */
    public isNextSortable: boolean | null,
    public hasSeenImport: boolean,
    readonly lines: Inline<Pinned<Vec<Line>>>,
    readonly imports: Inline<Pinned<Vec<PrintedImport>>>,
    /** Where the current line starts. */
    public lineStart: usize,
  ) {}

  static new(f: Pinned<IrFormatterFormatter>): ImportRun {
    "use inline";
    const sortImports = f.options().sortImports;
    return new ImportRun(
      /* how */ sortImports !== null && sortImports.asOxfmt() !== null ? sortImports : null,
      /* slot */ null,
      /* isNextSortable */ null,
      /* hasSeenImport */ false,
      /* lines */ new Vec<Line>(),
      /* imports */ new Vec<PrintedImport>(),
      /* lineStart */ 0,
    );
  }

  /** An import that's copied verbatim from the source ends a run. */
  static isSortable(statement: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
    return statement.kind().kind === StmtKindTag.Import && !f.comments().isIgnored(stmtAsAstNodes(statement));
  }

  /**
   * Call this before printing the line break between the previous statement and `next`. `isPlain` means all
   * comments between the two are printed with `next`.
   */
  beforeSeparator(this: Pinned<ImportRun>, next: Stmt, isPlain2: boolean, f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (this.how !== null) this.endStatement(isPlain2 ? next : null, f);
  }

  /** Call this before printing `statement` and the comments before it. */
  beforeStatement(this: Pinned<ImportRun>, statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (this.how !== null) this.startStatement(statement, f);
  }

  /** Call this after the last statement. */
  finish(this: Pinned<ImportRun>, f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (this.how !== null) this.endStatement(null, f);
  }

  endStatement(this: Pinned<ImportRun>, next: Stmt | null, f: Pinned<IrFormatterFormatter>): void {
    "use cold";
    const isNextSortable = next !== null && ImportRun.isSortable(next, f);
    this.isNextSortable = isNextSortable;
    const slot = this.slot;
    if (slot === null) return;
    this.lines.push({ kind: LineKind.Import, range: this.lineUntil(f.elements().length), index: Math.max(this.imports.length - 1, 0) });
    if (isNextSortable) return;
    this.slot = null;
    const run = f.endCapture(slot);
    const how = this.how;
    const x = this.imports.length >= 2;
    const options = how !== null ? how.asOxfmt() : null;
    if (x && options !== null) {
      const out = f.takeVec();
      transform(this.lines.all(), this.imports.all(), options, out);
      for (const item of out.all()) f.writeElement(item);
      f.recycleVec(out);
    } else {
      f.writeElement({ kind: FormatElementKind.Interned, value: run });
    }
    this.lines.length = 0;
    this.imports.length = 0;
  }

  lineUntil(this: Pinned<ImportRun>, end: usize): Interned {
    "use inline";
    return new Interned(this.lineStart >>> 0, Math.max(end - this.lineStart, 0) >>> 0);
  }

  startStatement(this: Pinned<ImportRun>, statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
    "use cold";
    const old = this.isNextSortable;
    this.isNextSortable = null;
    const isSortable = old !== null ? old : ImportRun.isSortable(statement, f);
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const oldHasSeenImport = this.hasSeenImport;
    this.hasSeenImport = true;
    const isFirstOfFile = !oldHasSeenImport && statement.parent().kind === NodeKind.File;
    if (!isSortable) return;
    // In `// @ts-nocheck⏎import b from "b";⏎import a from "a";` oxfmt moves the comment along with `b`, and
    // TypeScript no longer reads it there. Here it stays at the top, along with every comment above it. They're
    // printed before the run starts.
    let comments = f.comments().ofNode(stmtAsAstNodes(statement)).leading;
    if (isFirstOfFile) {
      const iterator = pinned(comments.iter());
      const all = pinned(new Vec<CommentsComment>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
      const allComments = all.all();
      const count = allComments.length;
      let count2: usize | null = null;
      for (let item = count - 1; item >= 0; item--) {
        if (isAboutTheFile(allComments[item])) {
          count2 = item;
          break;
        }
      }
      const [aboutTheFile, others]: [CommentList, CommentList] = comments.splitAt(count2 !== null ? count2 + 1 : 0);
      formatLeadingCommentsFmt(asLeadingComments(aboutTheFile), f);
      comments = others;
    }
    const slot = this.slot;
    if (slot === null) {
      this.slot = f.startCapture();
    } else if (slot !== null) {
      const all = f.elements();
      if (all.length > 0 && equalsFormatElement(all[all.length - 1], { kind: FormatElementKind.Line, value: LineMode.Empty })) {
        this.lines.push({ kind: LineKind.Empty });
      }
    }
    this.imports.push(PrintedImport.new(statement, import_, f));
    this.lineStart = f.elements().length;
    // One line at a time. What's left for the statement to print is its own line.
    for (let first = comments.first(); first !== null; first = comments.first()) {
      // Comments with nothing between them belong together.
      let end: u32 = first.span().end;
      const iterator = pinned(comments.slice(1, USIZE_MAX).iter());
      let count = 0;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const span = next.span();
        const old = end;
        end = span.end;
        if (old !== next.span().start) break;
        count++;
      }
      const count2 = 1 + count;
      const [now, later]: [CommentList, CommentList] = comments.splitAt(count2);
      comments = later;
      formatLeadingCommentsFmt(asLeadingComments(now), f);
      // oxc doesn't see the line break after a block comment at the start of the file.
      const all = f.elements();
      if (all.length > 0 && equalsFormatElement(all[all.length - 1], { kind: FormatElementKind.Line, value: LineMode.Hard })) {
        const it = now.last();
        if (it !== null && it.isBlock() && trimAscii(cut(f.file().hir.text, 0, it.span().start)).length === 0) continue;
      }
      const elements = f.elements();
      const formatElement = elements.length > 0 ? elements[elements.length - 1] : null;
      if (
        formatElement !== null &&
        formatElement.kind === FormatElementKind.Line &&
        (formatElement.value === LineMode.Hard || formatElement.value === LineMode.Empty)
      ) {
        const mode = formatElement.value;
        this.lines.push({ kind: LineKind.Comment, value: this.lineUntil(f.elements().length - 1) });
        if (mode === LineMode.Empty) this.lines.push({ kind: LineKind.Empty });
        this.lineStart = f.elements().length;
      }
    }
  }
}
