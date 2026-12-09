"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isAsciiLetter } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOf, indexOfAnyPos, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import {
  type EnumMember,
  type ExportSpec,
  ImportEqualsTargetKind,
  type ImportSpec,
  type Key,
  KeyKindTag,
  type Member,
  ModuleNameKind,
  type Prop,
} from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { backslashes as astBackslashes } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow template literal placeholder syntax in regular strings. */
export class NoTemplateCurlyInString implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-template-curly-in-string", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.String])
      .props()
      .getMembers()
      .enumMembers()
      .withPats([PatTag.Object])
      .withTypes([TypeTag.StringLit])
      .importSpecs()
      .exportSpecs()
      .withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar, StmtTag.ImportEquals, StmtTag.Module]);
  }

  static new(given: Lasting<Json[]>): NoTemplateCurlyInString {
    return new NoTemplateCurlyInString();
  }

  start(file: File): Pinned<Vec<u32>> | null {
    const candidates = pinned(findCandidates(file));
    if (candidates.length === 0) return null;
    // Each template placeholder starts with its own `${`. If the counts are equal, no candidate is in a string.
    const all = file.exprsOf(ExprTag.Template);
    const typesOf = file.typesOf(TypeTag.Template);
    let sum: usize = 0;
    for (const item of all) {
      const template = groupedExpr(file, item).asTemplate();
      if (template === null) continue;
      sum += template.getExprs().getLen(Expr);
    }
    for (const item of typesOf) {
      const template = TypeNode.fromRaw(file, item).asTemplate();
      if (template === null) continue;
      sum += template.getTypes().getLen(TypeNode);
    }
    return sum !== candidates.length ? candidates : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    "use inline";
    if (hasCandidate(cx.state.all(), e.span())) checkString(e, cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    const kind = stmt.kind();
    let specifier: Name | null;
    switch (kind.kind) {
      case StmtKindTag.Import:
        specifier = kind.value.spec();
        break;
      case StmtKindTag.ExportNamed:
        specifier = kind.value.spec();
        break;
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const alias = kind.alias;
        if (alias !== null) checkIdent(alias, cx);
        specifier = spec;
        break;
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Require) {
          const spec = target.value;
          specifier = spec;
        } else {
          specifier = null;
        }
        break;
      }
      case StmtKindTag.Module: {
        const module = kind.value;
        const name = module.getName();
        if (name.kind === ModuleNameKind.String) {
          const name2 = name.value;
          checkIdent(name2, cx);
        }
        specifier = null;
        break;
      }
      default:
        specifier = null;
    }
    if (specifier !== null && hasPlaceholder(specifier.bytes(), cx.base.file.language.isOxlint)) {
      const span = stmt.moduleSpecifierSpan();
      if (span !== null) cx.report(span, UNEXPECTED_TEMPLATE_EXPRESSION).drop();
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    if (hasCandidate(cx.state.all(), ty.span())) {
      const kind = ty.kind();
      if (
        kind.kind === TypeKindTag.StringLit &&
        hasPlaceholder(kind.value.bytes(), cx.base.file.language.isOxlint) &&
        isQuoted(cx.base.file, ty.span())
      ) {
        cx.report(ty, UNEXPECTED_TEMPLATE_EXPRESSION).drop();
      }
    }
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    const kind = pat.kind();
    if (kind.kind === PatKindTag.Object) {
      const props = kind.value;
      for (const prop of props.each(PatProp)) checkKey(prop.key(), cx);
    }
  }

  onMember(member: Member, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    "use inline";
    checkKey(member.key(), cx);
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    "use inline";
    checkKey(prop.key(), cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    "use inline";
    checkKey(member.key(), cx);
  }

  onImportSpec(spec: ImportSpec, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    checkIdent(spec.imported(), cx);
  }

  onExportSpec(spec: ExportSpec, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
    checkIdent(spec.local(), cx);
    if (spec.isRenamed()) checkIdent(spec.exported(), cx);
  }
}

const UNEXPECTED_TEMPLATE_EXPRESSION: Message = Message.new("unexpectedTemplateExpression", "Unexpected template string expression.");

/** `/\$\{[^}]+\}/u.test(value)`. oxlint also accepts empty braces. */
function hasPlaceholder(value: Bytes, isOxlint: boolean): boolean {
  let rest = value;
  for (;;) {
    const at = indexOf(rest, letters("${"));
    if (at === null) break;
    const from = at + 2;
    rest = from <= rest.length ? cut(rest, from) : NOTHING;
    const index = indexOfCharUsize(rest, ch("}"));
    if (index === null) return false;
    if (!(index !== null && index === 0 && !isOxlint)) return true;
  }
  return false;
}

/**
 * Returns the offsets, in ascending order, where the source may start a `${` in a string's value: a literal `${`, or
 * either character written as an escape or, in JSX, as an entity.
 */
function findCandidates(file: File): Vec<u32> {
  const text = file.hir.text;
  const hasJsx = file.hasExprs([ExprTag.Jsx]);
  const found = pinned(new Vec<u32>());
  let backslashes = astBackslashes(file);
  for (;;) {
    const left = backslashes;
    if (left.length > 0) backslashes = subarray(left, 1);
    if (left.length === 0) break;
    const at = left[0];
    const at2 = at + 1;
    if (
      at2 < text.length &&
      (text[at2] === ch("$") || text[at2] === ch("x") || text[at2] === ch("u") || text[at2] === ch("0") || text[at2] === ch("4"))
    ) {
      found.push(at);
    } else if (at2 < text.length && text[at2] === ch("\\")) {
      // The second backslash doesn't start an escape.
      if (backslashes.length > 0) backslashes = subarray(backslashes, 1);
    }
  }
  const escapes = found.length;
  const starts = hasJsx ? letters("$&") : letters("$");
  let at: usize = 0;
  for (;;) {
    const next = indexOfAnyPos(text, starts, at);
    if (next === null) break;
    at = next + 1;
    let isCandidate: boolean;
    if (next < text.length && text[next] === ch("$") && at < text.length && (text[at] === ch("{") || text[at] === ch("\\"))) {
      isCandidate = true;
    } else if (next < text.length && text[next] === ch("$") && at < text.length && text[at] === ch("&")) {
      isCandidate = hasJsx;
    } else if (next < text.length && text[next] === ch("&") && at < text.length) {
      const after = text[at];
      isCandidate = after === ch("#") || isAsciiLetter(after);
    } else {
      isCandidate = false;
    }
    if (isCandidate) found.push(next >>> 0);
  }
  if (0 < escapes && escapes < found.length) sortPart(found.room, 0, found.length, (x, y) => orderOf(x, y));
  return found.moved();
}

/** True if one of `candidates` is in `span`. */
function hasCandidate(candidates: Lasting<u32[]>, span: Span): boolean {
  "use inline";
  const next = partitionPoint(candidates, 0, candidates.length, at => at < span.start);
  return next < candidates.length && candidates[next] < span.end;
}

/** True if the text at `span` is in quotes rather than backticks. */
function isQuoted(file: File, span: Span): boolean {
  "use inline";
  const at = span.start;
  if (at < file.hir.text.length && (file.hir.text[at] === 34 || file.hir.text[at] === 39)) return true;
  return false;
}

/** Checks a name that can be written as a string: an import or export specifier, or a module's name. */
function checkIdent(name: Ident, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
  if (name.isString() && hasPlaceholder(name.name.bytes(), cx.base.file.language.isOxlint)) {
    cx.report(name, UNEXPECTED_TEMPLATE_EXPRESSION).drop();
  }
}

function checkKey(key: Key | null, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
  "use inline";
  if (key !== null) {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) checkStringKey(key, kind.value, cx);
  }
}

function checkStringKey(key: Key, value: Name, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
  "use noinline";
  if (hasPlaceholder(value.bytes(), cx.base.file.language.isOxlint)) {
    const span = key.innerSpan(cx.base.file);
    if (isQuoted(cx.base.file, span)) cx.report(span, UNEXPECTED_TEMPLATE_EXPRESSION).drop();
  }
}

/** `e` is a string with a candidate in it. */
function checkString(e: Expr, cx: Pinned<Cx<NoTemplateCurlyInString, Pinned<Vec<u32>>>>): void {
  "use noinline";
  const isOxlint = cx.base.file.language.isOxlint;
  const usesRawText = isOxlint && e.isJsxAttributeString();
  const string2 = e.asString();
  const value: Bytes | null = string2 !== null ? (usesRawText ? e.text() : string2.bytes()) : null;
  const hasMatch = value !== null && hasPlaceholder(value, isOxlint);
  if (hasMatch && !e.isJsxText() && !e.isJsxTagName()) cx.report(e, UNEXPECTED_TEMPLATE_EXPRESSION).drop();
}
