"use on demand";
"use among threads";
import { type Bytes, bytesOf, cut, startsWithText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase, isSameLetter } from "../../../../rust/formatting.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Key, KeyKindTag, type Member, type Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import type { Literal } from "../../literal.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { parseStringLiteral } from "../../utils/char-source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `javascript:` URLs. */
export class NoScriptUrl implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-script-url", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .stringLiterals()
      .withExprs([ExprTag.Template])
      .withTypes([TypeTag.StringLit])
      .props()
      .getMembers()
      .withPats([PatTag.Object]);
  }

  static new(given: Lasting<Json[]>): NoScriptUrl {
    return new NoScriptUrl();
  }

  narrow(file: File): On {
    const on = pinned(On.new().stringLiterals());
    if (!mayHaveScriptUrlInTemplate(file.hir.text)) return on.copy();
    return on.withExprs([ExprTag.Template]).withTypes([TypeTag.StringLit]).props().getMembers().withPats([PatTag.Object]);
  }

  onStringLiteral(literal: Literal, cx: Pinned<Cx<NoScriptUrl>>): void {
    // Fast check: the quote is followed by the `j`, an escape, or an entity in JSX.
    const at = literal.span.start + 1;
    if (!(
      at < cx.base.file.hir.text.length &&
      (cx.base.file.hir.text[at] === 106 ||
        cx.base.file.hir.text[at] === 74 ||
        cx.base.file.hir.text[at] === 92 ||
        cx.base.file.hir.text[at] === 38)
    ))
      return;
    const owner = literal.owner;
    let found: boolean;
    if (owner.kind === NodeKind.Expr && cx.base.file.language.isOxlint && owner.value.isJsxAttributeString()) {
      const all = literal.text();
      const to = SCHEME.length + 1;
      found = 1 <= to && to <= all.length && eqIgnoreAsciiCase(cut(all, 1, to), SCHEME);
    } else if (owner.kind === NodeKind.Expr) {
      // A JSX attribute's value has different escapes, so compare the parsed value.
      const ownerString = owner.value.asString();
      found = ownerString !== null && isScriptUrl(ownerString);
    } else {
      found = isScriptUrlLiteral(literal.text());
    }
    if (found) cx.report(literal, UNEXPECTED_SCRIPT_URL).drop();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoScriptUrl>>): void {
    const template = e.asTemplate();
    if (template !== null) {
      const templateStatic = template.asStatic();
      if (templateStatic !== null && isScriptUrl(templateStatic)) {
        const parent = e.parent();
        if (!(parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate)) cx.report(e, UNEXPECTED_SCRIPT_URL).drop();
      }
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoScriptUrl>>): void {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.StringLit && isScriptUrl(kind.value) && startsWithText(ty.text(), "`")) {
      cx.report(ty, UNEXPECTED_SCRIPT_URL).drop();
    }
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoScriptUrl>>): void {
    "use inline";
    checkTemplateKey(prop.key(), cx);
  }

  onMember(member: Member, cx: Pinned<Cx<NoScriptUrl>>): void {
    checkTemplateKey(member.key(), cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoScriptUrl>>): void {
    const kind = pat.kind();
    if (kind.kind === PatKindTag.Object) {
      const props = kind.value;
      for (const prop of props.each(PatProp)) {
        checkTemplateKey(prop.key(), cx);
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_SCRIPT_URL: Message = Message.new("unexpectedScriptURL", "Script URL is a form of eval.");

const SCHEME: Bytes = bytesOf("javascript:");

function isScriptUrl(value: Name): boolean {
  "use inline";
  const all = value.bytes();
  return SCHEME.length <= all.length && eqIgnoreAsciiCase(cut(all, 0, SCHEME.length), SCHEME);
}

/** `raw` is a string's source text, including its quotes. */
function isScriptUrlLiteral(raw: Bytes): boolean {
  const to = SCHEME.length + 1;
  if (!(1 <= to && to <= raw.length)) return false;
  const start = cut(raw, 1, to);
  if (!containsChar(start, ch("\\"))) return eqIgnoreAsciiCase(start, SCHEME);
  const value = pinned(parseStringLiteral(raw));
  let holds = value.length >= SCHEME.length;
  if (holds) {
    const all = value.all();
    const count = Math.min(all.length, SCHEME.length);
    holds = allFrom(0, count, i => {
      const unit = all[i];
      const c = SCHEME[i];
      return unit.codeUnit <= 255 && isSameLetter(unit.codeUnit, c);
    });
  }
  return holds;
}

/** True if some backtick in `text` is followed by the scheme, or by a prefix of the scheme and then an escape. */
function mayHaveScriptUrlInTemplate(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    const at: usize | null = indexOfCharUsize(rest, ch("`"));
    if (at === null) break;
    rest = cut(rest, at + 1);
    const count = Math.min(rest.length, SCHEME.length);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const a = rest[i];
      const b = SCHEME[i];
      if (!isSameLetter(a, b)) break;
      count2++;
    }
    if (count2 === SCHEME.length || (count2 < rest.length && rest[count2] === ch("\\"))) return true;
  }
  return false;
}

/** Checks `` `a` ``, which is a `TemplateLiteral` in ESLint but not an expression here. */
function checkTemplateKey(key: Key | null, cx: Pinned<Cx<NoScriptUrl>>): void {
  if (key !== null) {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.ComputedString) {
      if (isScriptUrl(kind.value)) {
        const span = key.innerSpan(cx.base.file);
        if (startsWithText(slice(cx.base.file, span), "`")) {
          cx.report(span, UNEXPECTED_SCRIPT_URL).drop();
        }
      }
    }
  }
}
