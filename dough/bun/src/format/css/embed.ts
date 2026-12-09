"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiDigit, isAsciiUpper, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { allFrom } from "../../../rust/lists.ts";
import { saturatingMulUsize } from "../../../rust/rare.ts";
import { pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, split } from "../../bun-core/string/immutable.ts";
import { crlfAsLf, trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { type Doc, DocKind, Line, docIsEmptyText, textToDoc } from "./doc.ts";
import { Parser, parseAndPrint } from "./index.ts";
import { Memo } from "./memo.ts";
import { Sink } from "./sink.ts";
import { ThrownFormatError } from "../index.ts";
import {
  Condition,
  DedentMode,
  Group,
  GroupMode,
  LineMode,
  PrintMode,
  type Tag,
  TagKind,
  type TextWidth,
  textWidthFromText,
  textWidthIsMultiline,
  textWidthMultilineString,
  textWidthValue,
} from "../ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter } from "../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAsAstNodes, exprAstParent } from "../js/ast-nodes.ts";
import { writeEmbeddedTemplateExpression } from "../js/print/template.ts";
import { EmbeddedLanguageFormatting, Flavor, type FormatOptions, flavorIsOxfmt } from "../options.ts";
import { indexOfFrom } from "../text.ts";
import { KeyKindTag, Prop } from "../../lint/ast/decl.ts";
import { type Expr, type ExprKind, ExprKindTag, type Template, getValueOfExprKind } from "../../lint/ast/expr.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { PropKind } from "../../sema/hir.ts";

const PLACEHOLDER: Bytes = bytesOf("@prettier-placeholder-");

/** Finds the first match of `/@prettier-placeholder-(\d+)-id/` in `text`. Returns its start, its end and the number. */
function findPlaceholder(text: Bytes): [usize, usize, usize] | null {
  let from: usize = 0;
  for (;;) {
    const start = indexOfFrom(text, PLACEHOLDER, from);
    if (start === null) break;
    const digitsStart = start + PLACEHOLDER.length;
    let count = 0;
    for (let i = digitsStart; i < text.length; i++) {
      if (!isAsciiDigit(text[i])) break;
      count++;
    }
    const end = digitsStart + count;
    if (count > 0 && startsWithText(cut(text, end), "-id")) {
      let sum: usize = 0;
      for (let i = digitsStart; i < end; i++) sum = saturatingAddUsize(saturatingMulUsize(sum, 10), (text[i] - ch("0")) & 255);
      return [start, end + 3, sum];
    }
    from = digitsStart;
  }
  return null;
}

/** Counts the placeholders in `doc`'s strings. Returns `null` if a placeholder's number is `count` or more. */
function countPlaceholders(doc: Doc, count: usize): usize | null {
  const rest = pinned(vecOf([doc]));
  let found: usize = 0;
  while (rest.length > 0) {
    const doc = rest.pop();
    switch (doc.kind) {
      case DocKind.Text: {
        const text = doc.value;
        let text2 = cowDeref_U8s(text);
        for (;;) {
          const placeholder = findPlaceholder(text2);
          if (placeholder === null) break;
          const [, end, number] = placeholder;
          if (number >= count) return null;
          found++;
          text2 = cut(text2, end);
        }
        break;
      }
      case DocKind.Array: {
        const parts = doc.value;
        rest.add(parts.all());
        break;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        rest.add(parts.all());
        break;
      }
      case DocKind.Indent: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.Align: {
        const contents = doc.second;
        rest.push(contents.value);
        break;
      }
      case DocKind.Dedent: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.DedentToRoot: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.MarkAsRoot: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.LineSuffix: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.Group:
        rest.push(doc.contents.value);
        break;
      case DocKind.IfBreak: {
        const { breakContents, flatContents } = doc;
        rest.push(breakContents.value);
        rest.push(flatContents.value);
        break;
      }
      case DocKind.LineSuffixBoundary:
      case DocKind.BreakParent:
      case DocKind.Line:
      case DocKind.KeepTrailingWhitespace:
        break;
    }
  }
  return found;
}

class Writer implements Value {
  constructor(
    public hasPlaceholders: boolean,
    /** The template whose substitutions the placeholders replace. */
    readonly template: Template | null,
    /** The writer is inside an item of a `fill`, with no group in between. */
    public isDirectlyInFill: boolean,
    public isInLineSuffix: boolean,
  ) {}

  /** Writes a string whose line breaks count as zero-width characters, as they do in Prettier. */
  writeString(this: Pinned<Writer>, text: Bytes, f: Pinned<IrFormatterFormatter>): void {
    if (text.length === 0) return;
    const width2 = textWidthFromText(text, 0);
    let width: TextWidth;
    if (!textWidthIsMultiline(width2)) {
      width = width2;
    } else {
      const iterator = split(text, letters("\n"));
      let sum: u32 = 0;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        sum += textWidthValue(textWidthFromText(next, 0));
      }
      width = textWidthMultilineString(sum);
    }
    f.writeText(text, width);
  }

  /** `replaceEndOfLine(text)` */
  writeWithLiteralLines(this: Pinned<Writer>, text: Bytes, f: Pinned<IrFormatterFormatter>): void {
    if (text.length === 0) return;
    f.writeText(text, null);
    if (containsChar(text, 10)) f.writeElement({ kind: FormatElementKind.ExpandParent });
  }

  writeBetween(this: Pinned<Writer>, start: Tag, contents: Doc, end: Tag, f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.Tag, value: start });
    this.write(contents, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: end });
  }

  write(this: Pinned<Writer>, doc: Doc, f: Pinned<IrFormatterFormatter>): void {
    if (!f.context.hasStackLeft()) return;
    let contents: Gc<Ref<Doc>>;
    switch (doc.kind) {
      case DocKind.Text: {
        const text = doc.value;
        if (!this.hasPlaceholders || findPlaceholder(cowDeref_U8s(text)) === null) {
          // Only a string with a placeholder in it gets split.
          this.writeString(cowDeref_U8s(text), f);
          return;
        }
        const docText = doc.value;
        let rest = cowDeref_U8s(docText);
        for (;;) {
          const placeholder = findPlaceholder(rest);
          if (placeholder === null) break;
          const [start, end, number] = placeholder;
          this.writeWithLiteralLines(cut(rest, 0, start), f);
          const template = this.template;
          if (template !== null) writeEmbeddedTemplateExpression(template, number, f);
          rest = cut(rest, end);
        }
        this.writeWithLiteralLines(rest, f);
        return;
      }
      case DocKind.Array: {
        const parts = doc.value;
        let from: usize = 0;
        for (;;) {
          if (from >= parts.length) break;
          const part = parts.room[from];
          // Two line breaks in a row make an empty line.
          const item = parts.length - from >= 4 ? parts.room[from] : null;
          const partsItem = parts.length - from >= 4 ? parts.room[from + 1] : null;
          const item2 = parts.length - from >= 4 ? parts.room[from + 2] : null;
          const item3 = parts.length - from >= 4 ? parts.room[from + 3] : null;
          if (
            parts.length - from >= 4 &&
            item !== null &&
            item.kind === DocKind.Line &&
            item.value === Line.Hard &&
            partsItem !== null &&
            partsItem.kind === DocKind.BreakParent &&
            item2 !== null &&
            item2.kind === DocKind.Line &&
            item2.value === Line.Hard &&
            item3 !== null &&
            item3.kind === DocKind.BreakParent
          ) {
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Empty });
            from += 4;
            continue;
          }
          // The `hardline` breaks the group, so this also prints two line breaks.
          const item4 = parts.length - from >= 3 ? parts.room[from] : null;
          const item5 = parts.length - from >= 3 ? parts.room[from + 1] : null;
          const item6 = parts.length - from >= 3 ? parts.room[from + 2] : null;
          if (
            parts.length - from >= 3 &&
            item4 !== null &&
            item4.kind === DocKind.Line &&
            item4.value === Line.Hard &&
            item5 !== null &&
            item5.kind === DocKind.BreakParent &&
            item6 !== null &&
            item6.kind === DocKind.Line &&
            (item6.value === Line.Space || item6.value === Line.Soft)
          ) {
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Empty });
            from += 3;
            continue;
          }
          // The same in the other order: declarations in an HTML `style` attribute with an empty line between
          // them.
          const item7 = parts.length - from >= 3 ? parts.room[from] : null;
          const item8 = parts.length - from >= 3 ? parts.room[from + 1] : null;
          const item9 = parts.length - from >= 3 ? parts.room[from + 2] : null;
          if (
            parts.length - from >= 3 &&
            item7 !== null &&
            item7.kind === DocKind.Line &&
            (item7.value === Line.Space || item7.value === Line.Soft) &&
            item8 !== null &&
            item8.kind === DocKind.Line &&
            item8.value === Line.Hard &&
            item9 !== null &&
            item9.kind === DocKind.BreakParent
          ) {
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Empty });
            from += 3;
            continue;
          }
          // `(` and `)` with nothing in between.
          const item10 = parts.length - from >= 2 ? parts.room[from] : null;
          const item11 = parts.length - from >= 2 ? parts.room[from + 1] : null;
          if (
            parts.length - from >= 2 &&
            item10 !== null &&
            item10.kind === DocKind.Indent &&
            item11 !== null &&
            item11.kind === DocKind.Line &&
            item11.value === Line.Soft
          ) {
            const contents = item10.value;
            const x = contents.value;
            if (x.kind === DocKind.Line && x.value === Line.Soft) {
              f.writeElement({ kind: FormatElementKind.Line, value: LineMode.SoftEmpty });
              from += 2;
              continue;
            }
          }
          this.write(part, f);
          from++;
        }
        return;
      }
      case DocKind.Indent: {
        const contents = doc.value;
        this.writeBetween({ kind: TagKind.StartIndent }, contents.value, { kind: TagKind.EndIndent }, f);
        return;
      }
      case DocKind.Dedent: {
        const contents = doc.value;
        this.writeBetween(
          { kind: TagKind.StartDedent, value: DedentMode.Level },
          contents.value,
          { kind: TagKind.EndDedent, value: DedentMode.Level },
          f,
        );
        return;
      }
      case DocKind.Align:
        contents = doc.second;
        break;
      case DocKind.DedentToRoot:
        contents = doc.value;
        break;
      case DocKind.MarkAsRoot:
        contents = doc.value;
        break;
      case DocKind.Group: {
        const contents = doc.contents;
        const mode = doc.shouldBreak ? GroupMode.Expand : GroupMode.Flat;
        const isDirectlyInFill = this.isDirectlyInFill;
        this.isDirectlyInFill = false;
        this.writeBetween(
          { kind: TagKind.StartGroup, value: Group.new().withWithMode(mode) },
          contents.value,
          { kind: TagKind.EndGroup },
          f,
        );
        this.isDirectlyInFill = isDirectlyInFill;
        return;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        // In Prettier, a `breakParent` only affects the groups around it. It doesn't affect whether an item
        // fits.
        if (!this.isDirectlyInFill && parts.all().some(x => hasBreakParentOutsideOfGroups(x))) {
          f.writeElement({ kind: FormatElementKind.ExpandParent });
        }
        const isDirectlyInFill = this.isDirectlyInFill;
        this.isDirectlyInFill = true;
        f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartFill } });
        for (const part of parts.all()) this.writeBetween({ kind: TagKind.StartEntry }, part, { kind: TagKind.EndEntry }, f);
        f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndFill } });
        this.isDirectlyInFill = isDirectlyInFill;
        return;
      }
      case DocKind.IfBreak: {
        const { breakContents, flatContents } = doc;
        const all: Lasting<[PrintMode, Gc<Ref<Doc>>][]> = [
          [PrintMode.Expanded, breakContents],
          [PrintMode.Flat, flatContents],
        ];
        for (const [mode, contents] of all) {
          if (!docIsEmptyText(contents.value)) {
            const start: Tag = { kind: TagKind.StartConditionalContent, value: Condition.new(mode) };
            this.writeBetween(start, contents.value, { kind: TagKind.EndConditionalContent }, f);
          }
        }
        return;
      }
      case DocKind.LineSuffix: {
        const contents = doc.value;
        if (this.isInLineSuffix) {
          // A nested line suffix is the same as a single one.
          this.write(contents.value, f);
          return;
        }
        const docContents = doc.value;
        this.isInLineSuffix = true;
        this.writeBetween({ kind: TagKind.StartLineSuffix }, docContents.value, { kind: TagKind.EndLineSuffix }, f);
        this.isInLineSuffix = false;
        return;
      }
      case DocKind.LineSuffixBoundary:
        f.writeElement({ kind: FormatElementKind.LineSuffixBoundary });
        return;
      case DocKind.BreakParent:
        if (this.isDirectlyInFill) return;
        f.writeElement({ kind: FormatElementKind.ExpandParent });
        return;
      case DocKind.Line:
        switch (doc.value) {
          case Line.Space:
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.SoftOrSpace });
            return;
          case Line.Soft:
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Soft });
            return;
          case Line.Hard:
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
            return;
          default:
            f.writeText(letters("\n"), null);
            // Style sheets never produce it.
            return;
        }
        unreachable();
      case DocKind.KeepTrailingWhitespace:
        return;
    }
    // Style sheets never produce these.
    this.write(contents.value, f);
  }
}

/** True if `doc` has a `breakParent` that isn't inside one of its groups. */
function hasBreakParentOutsideOfGroups(doc: Doc): boolean {
  const rest = pinned(vecOf([doc]));
  while (rest.length > 0) {
    const doc = rest.pop();
    switch (doc.kind) {
      case DocKind.BreakParent:
        return true;
      case DocKind.Array: {
        const parts = doc.value;
        rest.add(parts.all());
        break;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        rest.add(parts.all());
        break;
      }
      case DocKind.Indent: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.Align: {
        const contents = doc.second;
        rest.push(contents.value);
        break;
      }
      case DocKind.Dedent: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.DedentToRoot: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.MarkAsRoot: {
        const contents = doc.value;
        rest.push(contents.value);
        break;
      }
      case DocKind.IfBreak: {
        const { breakContents, flatContents } = doc;
        rest.push(breakContents.value);
        rest.push(flatContents.value);
        break;
      }
      case DocKind.Text:
      case DocKind.Group:
      case DocKind.LineSuffix:
      case DocKind.LineSuffixBoundary:
      case DocKind.Line:
      case DocKind.KeepTrailingWhitespace:
        break;
    }
  }
  return false;
}

/** Writes a style sheet's `document` into the document that `f` is building. */
export function writeDocument(document: Doc, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const writer = pinned(
    new Writer(/* hasPlaceholders */ false, /* template */ null, /* isDirectlyInFill */ false, /* isInLineSuffix */ false),
  );
  writer.write(document, f);
}

/** The action to take on a template's document. */
const enum ActionKind {
  /** Only check that the template can be formatted. */
  Check,
  Write,
}
type Action = { readonly kind: ActionKind.Check } | { readonly kind: ActionKind.Write; readonly value: Pinned<IrFormatterFormatter> };

/**
 * Prettier's `printEmbedCss`. Writes nothing and returns `false` if the text doesn't parse as SCSS, or if some
 * substitution isn't in the document exactly once.
 */
function printEmbedCss(template: Template, options: Pinned<FormatOptions>, action: Action): boolean {
  const count = Math.max(template.quasiCount() - 1, 0);
  const text = pinned(new Buf());
  const end = template.quasiCount();
  for (let index = 0; index < end; index++) {
    if (index > 0) {
      text.add(PLACEHOLDER);
      text.addText(String(index - 1));
      text.addShort(0x64692dn, 3);
    }
    text.add(template.raw(index));
  }
  const text2 = crlfAsLf(text.bytes());
  const memo = pinned(Memo.default());
  const sink = caught(
    (): Pinned<Sink> => parseAndPrint(cowDeref_U8s(text2), Parser.Scss, options, Sink.toDocument(), memo),
    ThrownFormatError,
  );
  if (!!(sink instanceof ThrownFormatError)) return false;
  const document = caught((): Doc => textToDoc(sink.intoDocument()), ThrownFormatError);
  if (!!(document instanceof ThrownFormatError)) return false;
  if (docIsEmptyText(document) || (count > 0 && countPlaceholders(document, count) !== count)) return false;
  if (action.kind === ActionKind.Write) {
    const f = action.value;
    f.writeToken("`");
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
    f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
    const writer = pinned(new Writer(/* hasPlaceholders */ count > 0, template, /* isDirectlyInFill */ false, /* isInLineSuffix */ false));
    writer.write(document, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
    f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Soft });
    f.writeToken("`");
  }
  return true;
}

function isIdentifier(e: Expr, name: Bytes): boolean {
  return e.kind().kind === ExprKindTag.Ident && isSame(e.text(), name);
}

/** Returns `e`'s object if `e` is a `MemberExpression`. */
function memberObject(e: Expr): Expr | null {
  "use inline";
  const astNodes = exprAsAstNodes(e);
  if (astNodes.kind === AstNodesKind.StaticMemberExpression || astNodes.kind === AstNodesKind.ComputedMemberExpression) return e.object();
  return null;
}

/** Returns `e`'s callee if `e` is a `CallExpression`. */
function callCallee(e: Expr): Expr | null {
  "use inline";
  if (exprAsAstNodes(e).kind === AstNodesKind.CallExpression) return e.callee();
  return null;
}

/** `Component.extend` */
function isStyledExtend(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (memberObject(e) !== null && isText(name.bytes(), "extend") && obj.kind().kind === ExprKindTag.Ident) {
      const all = obj.text();
      if (all.length > 0 && isAsciiUpper(all[0])) return true;
    }
  }
  return false;
}

function isStyledObject(e: Expr): boolean {
  const expr = memberObject(e);
  return (expr !== null && isIdentifier(expr, letters("styled"))) || isStyledExtend(e);
}

/** `isStyledComponents` and the first half of `isStyledJsx`. `tag` is the template's tag. */
function isStyledTag(tag: Expr): boolean {
  // css``, css.global``, css.resolve``
  if (isIdentifier(tag, letters("css"))) return true;
  const kind = tag.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (memberObject(tag) !== null && isIdentifier(obj, letters("css"))) {
      const bytes = name.bytes();
      if (isText(bytes, "global") || isText(bytes, "resolve")) return true;
    }
  }
  // styled.foo``, Component.extend``
  if (isStyledObject(tag)) return true;
  const callee = callCallee(tag);
  if (callee === null) return false;
  // styled(Component)``
  // styled.foo.attrs({})``, Component.extend.attrs({})``, styled(Component).attrs({})``
  if (isIdentifier(callee, letters("styled"))) return true;
  const expr = memberObject(callee);
  return (
    expr !== null && (isStyledObject(expr) || isSomeAnd(callCallee(expr), callCallee2 => isIdentifier(callCallee2, letters("styled"))))
  );
}

function hasName(prop: Prop, name: Bytes): boolean {
  const key = prop.key();
  const keyKind = key !== null ? key.kind : null;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
    const key = keyKind.value;
    if (isSame(key.bytes(), name)) return true;
  }
  return false;
}

/** `isAngularComponentStyles`: `@Component({ styles: `..` })`. `parent` is the template's parent. */
function isAngularComponentStyles(parent: AstNodes): boolean {
  "use inline";
  const property = parent.kind === AstNodesKind.ArrayExpression ? astNodesParent(parent) : parent;
  return isAngularComponentProperty(property, letters("styles"));
}

/** True if `property` is the property `name` of the object in `@Component({ .. })`. */
export function isAngularComponentProperty(property: AstNodes, name: Bytes): boolean {
  if (property.kind !== AstNodesKind.ObjectProperty) return false;
  const prop = property.value;
  const astNodes = astNodesParent(property);
  if (astNodes.kind !== AstNodesKind.ObjectExpression) return false;
  const object = astNodes.value;
  const call = astNodesParent(astNodesParent(property));
  // Compare the name last. The cheaper checks have already rejected nearly every property.
  let holds: boolean = false;
  if (call.kind === AstNodesKind.CallExpression) {
    const call2 = call.value;
    const callee = call2.callee();
    if (callee !== null && !callee.eq2(object) && isIdentifier(callee, letters("Component"))) holds = true;
  }
  return holds && astNodesParent(call).kind === AstNodesKind.Decorator && prop.kind() === PropKind.Init && hasName(prop, name);
}

/**
 * oxc's `get_tag_name`: the identifier a tag starts with, like `a` in `a.b(c)[d]`, looking through TypeScript
 * wrappers. oxfmt picks the template's language from that name only.
 */
export function rootNameOfTag(tag: Expr): Bytes | null {
  for (;;) {
    const kind = tag.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return tag.text();
      case ExprKindTag.Dot:
        expr = kind.obj;
        break;
      case ExprKindTag.Index:
        expr = kind.obj;
        break;
      case ExprKindTag.Call:
        expr = kind.value.callee();
        break;
      case ExprKindTag.As:
        expr = kind.expr;
        break;
      case ExprKindTag.Satisfies:
        expr = kind.expr;
        break;
      case ExprKindTag.AsConst:
        expr = kind.value;
        break;
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      default:
        return null;
    }
    tag = expr;
  }
}

/** Prettier's `isEmbedCss`. `e` is a template. */
export function isEmbedCss(e: Expr): boolean {
  return isEmbedCssFor(e, Flavor.Prettier);
}

function isEmbedCssFor(e: Expr, flavor: Flavor): boolean {
  const parent = exprAstParent(e);
  if (parent.kind === AstNodesKind.TaggedTemplateExpression) {
    const tagged = parent.value;
    const kind = tagged.kind();
    if (kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      let eq2 = !call.callee().eq2(e);
      if (eq2) {
        if (flavorIsOxfmt(flavor)) {
          const rootName = rootNameOfTag(call.callee());
          if (rootName !== null && (isText(rootName, "css") || isText(rootName, "styled"))) eq2 = true;
          else eq2 = false;
        } else {
          eq2 = isStyledTag(call.callee());
        }
      }
      if (eq2) return true;
    }
    return false;
  }
  if (parent.kind === AstNodesKind.JSXExpressionContainer) {
    const astNodes = astNodesParent(parent);
    if (astNodes.kind === AstNodesKind.JSXElement) {
      const element = astNodes.value;
      const kind = element.kind();
      if (kind.kind === ExprKindTag.Jsx) {
        const jsx = kind.value;
        const tag = jsx.tag();
        if (tag !== null && isIdentifier(tag, letters("style")) && jsx.attrs().some(Prop, attr => hasName(attr, letters("jsx"))))
          return true;
      }
      return false;
    }
    if (astNodes.kind === AstNodesKind.JSXAttribute) {
      const attribute = astNodes.value;
      // <style jsx>{`div{color:red}`}</style>
      // <div css={`color: red`} />
      return hasName(attribute, letters("css"));
    }
    return false;
  }
  return isAngularComponentStyles(parent);
}

/** True if Prettier's `embed` would try to format the template `e`. */
function isCandidate(e: Expr, template: Template, options: Pinned<FormatOptions>): boolean {
  let holds = options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Auto;
  if (holds) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
    const from = ref.value[0];
    const end = ref.value[1];
    holds = allFrom(from, end, i => template.cooked(i) !== null);
  }
  return holds && isEmbedCssFor(e, options.flavor);
}

/** True if `template` is printed as ` `` `. */
export function isBlank(template: Template): boolean {
  return template.quasiCount() === 1 && trimJsWhitespace(template.raw(0)).length === 0;
}

/** Prettier's `embed`, for the languages that have a formatter here. Returns true if it wrote the template `e`. */
export function writeTemplate(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): boolean {
  if (!isCandidate(e, template, f.options())) return false;
  if (isBlank(template)) {
    f.writeToken("``");
    return true;
  }
  const options = pinned(f.options().clone());
  return printEmbedCss(template, options, { kind: ActionKind.Write, value: f });
}

/**
 * True if `e`'s document has the label `embed`, which means `e` is a template, tagged or not, that's formatted as its
 * embedded language.
 */
export function hasEmbedLabel(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = e.kind();
  const quasi = kind.kind === ExprKindTag.TaggedTemplate ? kind.value.template() : e;
  const expr: [Expr, ExprKind] | null = quasi !== null ? [quasi, quasi.kind()] : null;
  if (!(expr !== null && expr[1].kind === ExprKindTag.Template)) return false;
  const quasi2 = expr[0];
  const template = getValueOfExprKind(expr[1]);
  return (
    isCandidate(quasi2, template, f.options()) &&
    (tagAloneDecidesTemplateLayout(f) || (!isBlank(template) && printEmbedCss(template, f.options(), { kind: ActionKind.Check })))
  );
}

/**
 * oxc's `embed_hug`: oxfmt lays out a template with a language's tag in a call or after `=>` as if it were formatted
 * as that language, even when it doesn't parse and is printed verbatim.
 */
export function tagAloneDecidesTemplateLayout(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}
