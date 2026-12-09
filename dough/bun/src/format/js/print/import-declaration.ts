"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ownIteratorNext } from "../../../common/traits.ts";
import {
  type Line,
  emptyLine,
  group,
  inGroup,
  inSoftBlockIndentWithMaybeSpace,
  indent,
  maybeSpace,
  softLineBreakOrSpace,
  sourceText,
  space,
} from "../../ir/builders.ts";
import { type FormatFmt, type IrFormatterFormatter, formatFmt, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesSpan, exprAsAstNodes } from "../ast-nodes.ts";
import { type FormatSeparatedElement, FormatSeparatedIter, FormatSeparatedOptions } from "../builders.ts";
import { commentIsIndentableBlock } from "../comments.ts";
import { formatIgnorableName, formatName, formatNode, identifier } from "../format.ts";
import { importKind } from "./flow.ts";
import { isNextLineEmpty } from "./program.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { sourceTextContainsNewline, sourceTextTextFor } from "../source-text.ts";
import { FormatKey } from "../utils/object.ts";
import { FormatLiteralStringToken, StringLiteralParentKind, isNameWithoutQuotes } from "../utils/string.ts";
import { FormatTrailingCommas, flavorIsOxfmt, formatTrailingCommasTrailingSeparator, quotePropertiesIsConsistent } from "../../options.ts";
import { isPreviousLineEmpty } from "../../text.ts";
import { type Import, ImportSpec, KeyKindTag, Prop } from "../../../lint/ast/decl.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import type { Stmt } from "../../../lint/ast/stmt.ts";
import type { ImportAttributes } from "../../../lint/ast/ty.ts";
import type { File } from "../../../lint/runner.ts";
import { Span } from "../../../lint/span.ts";
import { ExprTag } from "../../../sema/hir.ts";

/** A module specifier: a string literal that isn't an expression. */
export class FormatStringLiteral implements Value {
  constructor(readonly span: Span) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    formatIgnorableName(this.span, f, f2 => {
      const string_ = sourceTextTextFor(f2.sourceText(), this.span);
      FormatLiteralStringToken.new(string_, false, StringLiteralParentKind.Expression).fmt(f2);
    });
  }
}

/** ESTree's `ModuleExportName`: `a`, or `"a"`. */
export function moduleExportName(name: Ident): FormatModuleExportName {
  return new FormatModuleExportName(name);
}

export class FormatModuleExportName implements Value {
  constructor(readonly name: Ident) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { name } = this;
    if (name.isString()) {
      new FormatStringLiteral(name.span()).fmt(f);
      return;
    }
    identifier(name).fmt(f);
  }
}

/** The `"source" with { type: "json" }` part of the import or export `statement`. */
export function formatImportAndExportSourceWithClause(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const span = statement.moduleSpecifierSpan();
  if (span === null) return;
  new FormatStringLiteral(span).fmt(f);
  const withClause = statement.importAttributes();
  if (withClause === null) return;
  writeWithClause(withClause, f);
}

export function writeImportDeclaration(statement: Stmt, import_: Import, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, "import ");
  const phase = import_.phase();
  if (phase !== null) write(f, phase, space());
  else if (import_.isTypeOnly()) write(f, importKind(import_.clauseSpan().start, f));
  if (!import_.isSideEffect()) {
    writeImportSpecifiers(import_, f);
    write(f, " from ");
  }
  formatImportAndExportSourceWithClause(statement, f);
  new OptionalSemicolon().fmt(f);
}

/** `a, * as b`, `a, { b, c }` */
function writeImportSpecifiers(import_: Import, f: Pinned<IrFormatterFormatter>): void {
  const named = import_.named();
  // `import a, {} from "a"` prints as `import a from "a"`.
  const hasBraces =
    import_.hasNamedImports() && !(named.isEmpty(ImportSpec) && (import_.default() !== null || import_.namespace() !== null));
  const default_ = import_.default();
  if (default_ !== null) {
    identifier(default_).fmt(f);
    if (import_.namespace() === null && !hasBraces) return;
    write(f, ",", space());
  }
  const namespace = import_.namespace();
  const span = import_.namespaceSpan();
  if (namespace !== null && span !== null) {
    formatIgnorableName(span, f, f2 => {
      write(f2, "*", space(), "as", space(), identifier(namespace));
    });
    if (!hasBraces) return;
    write(f, ",", space());
  }
  const shouldInsertSpaceAroundBrackets = f.options().bracketSpacing;
  const isOnlySpecifier = named.getLen(ImportSpec) === 1 && import_.default() === null && import_.namespace() === null;
  const only = named.first(ImportSpec);
  if (only === null) {
    write(f, "{}");
    return;
  }
  if (only !== null && isOnlySpecifier && (f.isQuiet() || !f.comments().hasComments({ kind: AstNodesKind.ImportSpecifier, value: only }))) {
    write(f, "{", maybeSpace(shouldInsertSpaceAroundBrackets), only, maybeSpace(shouldInsertSpaceAroundBrackets), "}");
    return;
  }
  write(
    f,
    "{",
    new FormatSpecifiers<ImportSpec, typeof ImportSpec>(
      named,
      a => {
        return { kind: AstNodesKind.ImportSpecifier, value: a };
      },
      ImportSpec,
    ),
    "}",
  );
}

/** `import {⏎⏎// comment⏎a } from "b"`: oxfmt keeps the empty line, even right after the `{`. */
function keepsEmptyLineBeforeSpecifierComments(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** An import or export specifier. */
class FormatSpecifier<T extends FormatFmt> implements Value {
  constructor(
    readonly specifier: T,
    readonly node: AstNodes,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (!f.isQuiet() && keepsEmptyLineBeforeSpecifierComments(f)) {
      const first = f.comments().ofNode(this.node).leading.first();
      if (first !== null && first.span().start < astNodesSpan(this.node).start && isPreviousLineEmpty(f.sourceText(), first.span().start))
        emptyLine().fmt(f);
    }
    formatFmt(this.specifier, f);
  }
}

/** The specifiers between an import's or export's braces, and the `AstNodes` variant that wraps each one. */
export class FormatSpecifiers<
  T extends { span(): Span; isSynthetic(): boolean } & FormatFmt,
  U extends { fromRaw(file: File, id: u32): T },
> implements Value {
  constructor(
    readonly first: List<T>,
    readonly second: (a: T) => AstNodes,
    readonly classOfT: U,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { first: specifiers, second: asNode } = this;
    const formatSpecifiers = (f2: Pinned<IrFormatterFormatter>): void => {
      const trailingSeparator = formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f2.options());
      const iterator: Pinned<Iter<T>> = specifiers.iter();
      const room = pinned(f2.joinWith(softLineBreakOrSpace()));
      const all = pinned(new Vec<FormatSpecifier<T>>());
      for (;;) {
        const specifier: T | null = iterator.next(this.classOfT);
        if (specifier === null) break;
        all.push(new FormatSpecifier<T>(specifier, asNode(specifier)));
      }
      room.entries<
        FormatSeparatedElement<FormatSpecifier<T>>,
        Pinned<FormatSeparatedIter<Lasting<FormatSpecifier<T>[]>, FormatSpecifier<T>>>
      >(
        new FormatSeparatedIter<Lasting<FormatSpecifier<T>[]>, FormatSpecifier<T>>(
          /* next */ null,
          /* inner */ all.all(),
          /* separator */ ",",
          FormatSeparatedOptions.default(),
        ).withTrailingSeparator(trailingSeparator),
        ownIteratorNext,
      );
    };
    const needsSpace = f.options().bracketSpacing;
    inGroup(f, () => {
      inSoftBlockIndentWithMaybeSpace(f, formatSpecifiers, needsSpace);
    });
  }
}

/** `a`, `a as b`, `type a` */
export function writeImportSpecifier(specifier: ImportSpec, f: Pinned<IrFormatterFormatter>): void {
  const kind = specifier.isTypeOnly() ? importKind(specifier.span().start, f) : null;
  write(f, kind);
  const local = identifier(specifier.local());
  if (specifier.isRenamed()) {
    write(f, moduleExportName(specifier.imported()), space(), "as", space(), local);
    return;
  }
  local.fmt(f);
}

/** ` with { type: "json" }` */
function writeWithClause(withClause: ImportAttributes, f: Pinned<IrFormatterFormatter>): void {
  const entries = withClause.entries();
  const isConsistent = quotePropertiesIsConsistent(f.options().quoteProperties);
  if (isConsistent) {
    const found = entries.some(Prop, attribute => {
      const key = attribute.key();
      const holds =
        key !== null &&
        key.kind.kind === KeyKindTag.String &&
        !isNameWithoutQuotes(sourceTextTextFor(f.sourceText(), key.span(f.file()).shrink(1, 1)), f.options().flavor);
      return holds;
    });
    f.context.pushQuoteNeeded(found);
  }
  write(f, space(), sourceText(withClause.keywordSpan()), space());
  writeImportAttributes(entries, withClause.bracesSpan(), f);
  if (isConsistent) f.context.popQuoteNeeded();
}

/** Prettier's `printObject` for import attributes. `braces` is the span of the `{ .. }`. */
function writeImportAttributes(entries: List<Prop>, braces: Span, f: Pinned<IrFormatterFormatter>): void {
  const first = entries.first(Prop);
  if (first === null) {
    write(f, "{}");
    return;
  }
  const needsSpace = f.options().bracketSpacing;
  if (entries.getLen(Prop) === 1 && isTypeAttributeWithoutComments(first, f)) {
    write(f, "{", maybeSpace(needsSpace), new FormatImportAttribute(first), maybeSpace(needsSpace), "}");
    return;
  }
  const formatAttributes = (f2: Pinned<IrFormatterFormatter>): void => {
    const trailingSeparator = formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f2.options());
    const iterator: Pinned<Iter<Prop>> = entries.iter();
    let previousEnd: u32 | null = null;
    const all = pinned(new Vec<FormatImportAttribute>());
    for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) all.push(new FormatImportAttribute(next));
    const withTrailingSeparator = pinned(
      new FormatSeparatedIter<Lasting<FormatImportAttribute[]>, FormatImportAttribute>(
        /* next */ null,
        /* inner */ all.all(),
        /* separator */ ",",
        FormatSeparatedOptions.default(),
      ).withTrailingSeparator(trailingSeparator),
    );
    for (let attribute = withTrailingSeparator.iteratorNext(); attribute !== null; attribute = withTrailingSeparator.iteratorNext()) {
      if (previousEnd !== null && isNextLineEmpty(f2.sourceText(), previousEnd)) emptyLine().fmt(f2);
      else if (previousEnd !== null) softLineBreakOrSpace().fmt(f2);
      previousEnd = attribute.span().end;
      attribute.fmt(f2);
    }
  };
  const part1 = sourceTextContainsNewline(f.sourceText(), Span.before(braces.start, first.span()));
  inGroup(
    f,
    () => {
      write(f, "{");
      inSoftBlockIndentWithMaybeSpace(f, formatAttributes, needsSpace);
      write(f, "}");
    },
    null,
    part1,
  );
}

/** Prettier's `isSingleTypeImportAttributes`: `type: "json"` */
function isTypeAttributeWithoutComments(attribute: Prop, f: Pinned<IrFormatterFormatter>): boolean {
  const key = attribute.key();
  const value = attribute.value();
  if (!(key !== null && value !== null)) return false;
  if (!key.is("type") || value.tag() !== ExprTag.String) return false;
  if (f.isQuiet()) return true;
  const keyComments = f.comments().ofName(key.span(f.file()).start);
  return (
    keyComments.leading.isEmpty() &&
    keyComments.trailing.isEmpty() &&
    !f.comments().hasComments({ kind: AstNodesKind.ObjectProperty, value: attribute }) &&
    !f.comments().hasComments(exprAsAstNodes(value))
  );
}

/** `type: "json"` */
class FormatImportAttribute implements Value {
  constructor(readonly value: Prop) {}

  span(): Span {
    return this.value.span();
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const attribute = this.value;
    formatNode({ kind: AstNodesKind.ObjectProperty, value: attribute }, f, (f2: Pinned<IrFormatterFormatter>): void => {
      writeImportAttribute(attribute, f2);
    });
  }
}

function writeImportAttribute(attribute: Prop, f: Pinned<IrFormatterFormatter>): void {
  const key = attribute.key();
  if (key !== null && key.kind.kind === KeyKindTag.String) {
    const span = key.span(f.file());
    const string_ = sourceTextTextFor(f.sourceText(), span);
    const format = FormatLiteralStringToken.new(string_, false, StringLiteralParentKind.ImportAttribute).cleanText(f);
    formatName(span, f, f2 => {
      format.fmt(f2);
    });
  } else if (key !== null) {
    FormatKey.new(key, { kind: AstNodesKind.ObjectProperty, value: attribute }).fmt(f);
  }
  write(f, ":");
  const value = attribute.value();
  if (value === null) return;
  // Prettier's `chooseLayout`: `break-after-operator`, or else `never-break-after-operator`.
  let breaksAfterColon = !f.isQuiet();
  if (breaksAfterColon) {
    const iterator = pinned(f.comments().ofNode(exprAsAstNodes(value)).leading.iter());
    let found: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.hasNewlineAfter() || commentIsIndentableBlock(comment)) {
        found = true;
        break;
      }
    }
    breaksAfterColon = found;
  }
  if (breaksAfterColon) {
    group(indent<[Line, Expr]>([softLineBreakOrSpace(), value])).fmt(f);
    return;
  }
  write(f, space(), value);
}
