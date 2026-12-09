"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isText } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { type SplitIterator, containsChar, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { AlignmentKind, type Doc, DocKind, Line, textToDoc } from "../css/doc.ts";
import { ThrownFormatError, equalsFormatError } from "../index.ts";
import { Condition, DedentMode, Group, GroupMode, LineMode, PrintMode, type Tag, TagKind, textWidthMultiline } from "../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter } from "../ir/formatter.ts";
import { AstNodesKind, exprAstParent } from "../js/ast-nodes.ts";
import { Tree } from "./ast.ts";
import { Mode, withDocument } from "./index.ts";
import { EmbeddedLanguageFormatting } from "../options.ts";
import { type Expr, type ExprKind, ExprKindTag, type Template, getValueOfExprKind } from "../../lint/ast/expr.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";

/** Prettier's `isEmbedMarkdown`, plus the checks `embed` runs on every template. `e` is a template. */
function isCandidate(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): boolean {
  let holds: boolean = f.options().embeddedLanguageFormatting === EmbeddedLanguageFormatting.Auto && template.quasiCount() === 1;
  if (holds) {
    const parent = exprAstParent(e);
    done: {
      if (parent.kind === AstNodesKind.TaggedTemplateExpression) {
        const tagged = parent.value;
        const kind = tagged.kind();
        if (kind.kind === ExprKindTag.TaggedTemplate) {
          const call = kind.value;
          if (call.callee().kind().kind === ExprKindTag.Ident) {
            const text = call.callee().text();
            if (isText(text, "md") || isText(text, "markdown")) {
              holds = true;
              break done;
            }
          }
        }
      }
      holds = false;
    }
  }
  return holds && template.cooked(0) !== null;
}

function isBlank(template: Template): boolean {
  "use inline";
  return trimJsWhitespaceStart(template.raw(0)).length === 0;
}

/**
 * True if `e` is a template with the tag `md` or `markdown` that's more than ` `` `. In Prettier its document then has
 * the label `embed`.
 */
export function hasEmbedLabel(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.TaggedTemplate) return false;
  const call = kind.value;
  const callQuasi = call.template();
  const expr: [Expr, ExprKind] | null = callQuasi !== null ? [callQuasi, callQuasi.kind()] : null;
  if (!(expr !== null && expr[1].kind === ExprKindTag.Template)) return false;
  const quasi = expr[0];
  const template = getValueOfExprKind(expr[1]);
  return isCandidate(quasi, template, f) && !isBlank(template);
}

/** A part of a document, in print order. */
const enum OpKind {
  Text,
  Line,
  Element,
}
type Op =
  | { readonly kind: OpKind.Text; readonly value: Bytes }
  | { readonly kind: OpKind.Line; readonly value: Line }
  | { readonly kind: OpKind.Element; readonly value: FormatElement };

/** Collects `doc`'s parts. Returns true if all of it can be written as part of a JavaScript document. */
function flatten(doc: Doc, ops: Pinned<Vec<Op>>, stackCheck: StackCheck): boolean {
  if (!isSafeToRecurse(stackCheck)) return false;
  let contents: Gc<Ref<Doc>>;
  arm: {
    switch (doc.kind) {
      case DocKind.Text: {
        const text = doc.value;
        if (cowDeref_U8s(text).length !== 0) ops.push({ kind: OpKind.Text, value: cowDeref_U8s(text) });
        return true;
      }
      case DocKind.Array: {
        const parts = doc.value;
        return parts.all().every(x => flatten(x, ops, stackCheck));
      }
      case DocKind.Indent: {
        const contents = doc.value;
        const start: Tag = { kind: TagKind.StartIndent };
        const contents2 = contents.value;
        const end: Tag = { kind: TagKind.EndIndent };
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: start } });
        const isDone = flatten(contents2, ops, stackCheck);
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: end } });
        return isDone;
      }
      case DocKind.Align: {
        const x = doc.first;
        switch (x.kind) {
          case AlignmentKind.Spaces: {
            if ((x.value as u32) === 0) {
              contents = doc.second;
              break arm;
            }
            const docContents = doc.second;
            const width = x.value as u32;
            const start: Tag = { kind: TagKind.StartAlign, value: width };
            const docContentsContents = docContents.value;
            const end: Tag = { kind: TagKind.EndAlign };
            ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: start } });
            const isDone = flatten(docContentsContents, ops, stackCheck);
            ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: end } });
            return isDone;
          }
          case AlignmentKind.Text:
          case AlignmentKind.IfBreak:
            return false;
        }
        unreachable();
      }
      case DocKind.MarkAsRoot:
        contents = doc.value;
        break arm;
      case DocKind.Group: {
        const contents = doc.contents;
        const mode = doc.shouldBreak ? GroupMode.Expand : GroupMode.Flat;
        const start: Tag = { kind: TagKind.StartGroup, value: Group.new().withWithMode(mode) };
        const contents2 = contents.value;
        const end: Tag = { kind: TagKind.EndGroup };
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: start } });
        const isDone = flatten(contents2, ops, stackCheck);
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: end } });
        return isDone;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: { kind: TagKind.StartFill } } });
        const found = parts.all().every(item => {
          const start: Tag = { kind: TagKind.StartEntry };
          const end: Tag = { kind: TagKind.EndEntry };
          ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: start } });
          const isDone = flatten(item, ops, stackCheck);
          ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: end } });
          return isDone;
        });
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: { kind: TagKind.EndFill } } });
        return found;
      }
      case DocKind.IfBreak:
        if ((doc.groupId as u32) === 0) {
          const { breakContents, flatContents } = doc;
          const start: Tag = { kind: TagKind.StartConditionalContent, value: Condition.new(PrintMode.Expanded) };
          const contents = breakContents.value;
          const end: Tag = { kind: TagKind.EndConditionalContent };
          ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: start } });
          const isDone = flatten(contents, ops, stackCheck);
          ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: end } });
          if (!isDone) return false;
          const start2: Tag = { kind: TagKind.StartConditionalContent, value: Condition.new(PrintMode.Flat) };
          const flatContentsContents = flatContents.value;
          const end2: Tag = { kind: TagKind.EndConditionalContent };
          ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: start2 } });
          const isDone2 = flatten(flatContentsContents, ops, stackCheck);
          ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.Tag, value: end2 } });
          return isDone2;
        }
        return false;
      case DocKind.Line: {
        const line = doc.value;
        ops.push({ kind: OpKind.Line, value: line });
        return true;
      }
      case DocKind.BreakParent:
        ops.push({ kind: OpKind.Element, value: { kind: FormatElementKind.ExpandParent } });
        return true;
      case DocKind.Dedent:
        // A block quote's lines start with a text, which the other document format can't express.
        return false;
      case DocKind.DedentToRoot:
      case DocKind.LineSuffix:
      case DocKind.LineSuffixBoundary:
      case DocKind.KeepTrailingWhitespace:
        return false;
    }
    unreachable();
  }
  return flatten(contents.value, ops, stackCheck);
}

/** Line breaks that are written as is, with nothing trimmed before them and nothing added after them. */
function writeLineBreaks(count: usize, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  f.writeText(Buf.filled(count, 10).bytes(), textWidthMultiline(0));
}

/** Prettier's `escapeTemplateCharacters(doc, true)`, for one text. */
function writeEscaped(text: Bytes, f: Pinned<IrFormatterFormatter>): void {
  if (!containsChar(text, ch("`"))) {
    f.writeText(text, null);
    return;
  }
  const escaped = pinned(new Buf(text.length + 8));
  let backslashes: usize = 0;
  for (const byte of text) {
    // The backslashes before it are doubled.
    if (byte === ch("`")) escaped.resize(escaped.length + backslashes + 1, ch("\\"));
    backslashes = byte === ch("\\") ? backslashes + 1 : 0;
    escaped.push(byte);
  }
  f.writeText(escaped.bytes(), null);
}

function writeOps(ops: Lasting<Op[]>, f: Pinned<IrFormatterFormatter>): void {
  let from: usize = 0;
  for (;;) {
    if (from >= ops.length) break;
    const op = ops[from];
    from++;
    switch (op.kind) {
      case OpKind.Text: {
        const text = op.value;
        writeEscaped(text, f);
        break;
      }
      case OpKind.Element: {
        const element = op.value;
        f.writeElement(element);
        break;
      }
      case OpKind.Line: {
        const first = op.value;
        switch (first) {
          case Line.Space:
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.SoftOrSpace });
            continue;
          case Line.Soft:
            f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Soft });
            continue;
          default: {
            // A literal line break is written as text so that the whitespace before it isn't trimmed.
            const isLiteral = (first as Line) === Line.Literal;
            // Several in a row, with nothing written between them, are empty lines. The last one determines the
            // next line's indentation.
            let count = 0;
            for (let i = from; i < ops.length; i++) {
              const op = ops[i];
              if (!((op.kind === OpKind.Line && op.value === Line.Hard) || op.kind === OpKind.Element)) break;
              count++;
            }
            const to = from + count;
            const last = lastPositionFrom(from, to, i => {
              const op = ops[i];
              return op.kind === OpKind.Line && op.value === Line.Hard;
            });
            if (last === null) {
              if (isLiteral) writeLineBreaks(1, f);
              f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
              continue;
            }
            const rest = subarray(ops, from, from + last);
            let count2 = 0;
            for (const item of rest) {
              if (item.kind !== OpKind.Line) continue;
              count2++;
            }
            const count3 = 2 + count2;
            // The printer collapses consecutive line breaks into at most one empty line. After a line break written
            // as text it doesn't even print that one, because the current line is empty.
            const isSingleEmptyLine = count3 === 2 && !isLiteral;
            if (isSingleEmptyLine) f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
            else writeLineBreaks(count3, f);
            for (const op of rest) {
              if (op.kind === OpKind.Element) {
                const element = op.value;
                f.writeElement(element);
              }
            }
            f.writeElement({ kind: FormatElementKind.Line, value: isSingleEmptyLine ? LineMode.Empty : LineMode.Hard });
            from += last + 1;
            continue;
          }
        }
        unreachable();
      }
    }
  }
}

/** Writes the template `e` as Markdown, if Prettier treats it as Markdown. Returns true if it did. */
export function writeTemplate(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): boolean {
  if (!isCandidate(e, template, f)) return false;
  if (isBlank(template)) {
    f.writeToken("``");
    return true;
  }
  // `\`` is a backtick, and the backslashes before it are escaped.
  const raw = template.raw(0);
  let text: Pinned<Buf> = new Buf(raw.length);
  let backslashes: usize = 0;
  for (let index = 0; index < raw.length; index++) {
    const byte = raw[index];
    let byte2: u8;
    switch (byte) {
      case ch("`"):
        text.truncate(text.length - divCeil(backslashes, 2));
        byte2 = byte;
        break;
      case 13: {
        const at = index + 1;
        if (at < raw.length && raw[at] === 10) continue;
        byte2 = 10;
        break;
      }
      default:
        byte2 = byte;
    }
    backslashes = byte2 === ch("\\") ? backslashes + 1 : 0;
    text.push(byte2);
  }
  // The indentation of the first non-blank line is stripped from all lines.
  const iterator: Pinned<SplitIterator> = split(text.bytes(), letters("\n"));
  let found: Bytes | null = null as Bytes | null;
  for (;;) {
    const line: Bytes | null = iterator.iteratorNext();
    if (line === null) break;
    if (!line.every(x => isAsciiBlank(x))) {
      found = line;
      break;
    }
  }
  const line: Bytes | null = found;
  let buf: Pinned<Buf> | null;
  if (line !== null) {
    let count = 0;
    for (const item of line) {
      if (!(isAsciiBlank(item) && item !== 10)) break;
      count++;
    }
    buf = Buf.of(cut(line, 0, count));
  } else {
    buf = null;
  }
  const indentation = buf ?? pinned(new Buf());
  if (indentation.length !== 0) {
    const dedented = pinned(new Buf(text.length));
    const iterator: Pinned<SplitIterator> = split(text.bytes(), letters("\n"));
    let count = 0;
    for (let line: Bytes | null = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) dedented.push(10);
      dedented.add(stripPrefixBytes(line, indentation.bytes()) ?? line);
    }
    text = dedented;
  }
  const options = pinned(f.options().clone());
  const tree = pinned(Tree.default());
  const mode = new Mode(true, false);
  let isWritten: boolean | ThrownFormatError;
  try {
    isWritten = withDocument(text.bytes(), options, tree, mode, null, (document: Doc): boolean => {
      const document2 = caught((): Doc => textToDoc(document), ThrownFormatError);
      if (!!(document2 instanceof ThrownFormatError)) return false;
      const ops = pinned(new Vec<Op>());
      if (!flatten(document2, ops, init())) return false;
      f.writeToken("`");
      if (indentation.length === 0) {
        writeLineBreaks(1, f);
        f.writeElement({ kind: FormatElementKind.ExpandParent });
        f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartDedent, value: DedentMode.Root } });
        writeOps(ops.all(), f);
        f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndDedent, value: DedentMode.Root } });
      } else {
        f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
        f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Soft });
        writeOps(ops.all(), f);
        f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
      }
      f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Soft });
      f.writeToken("`");
      return true;
    });
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    isWritten = e;
  }
  const y = true as boolean | ThrownFormatError;
  return isWritten instanceof ThrownFormatError
    ? y instanceof ThrownFormatError && equalsFormatError(isWritten.error, y.error)
    : !(y instanceof ThrownFormatError) && isWritten === y;
}
