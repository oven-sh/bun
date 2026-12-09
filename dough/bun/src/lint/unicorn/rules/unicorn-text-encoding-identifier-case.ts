"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getIdentifierName, getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, newDeclaration, variables } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { isGlobal, visibleModule } from "../../utils/visible.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string] = ["readFile", "readFileSync"];
const IS_READ_AS_LABEL_TABLE: Lasting<string[]> = [METHODS[0], METHODS[1]];
const MODULES: [string, string, string, string] = ["fs", "node:fs", "fs/promises", "node:fs/promises"];
const IS_READ_AS_LABEL_TABLE_2: Lasting<string[]> = [MODULES[0], MODULES[1], MODULES[2], MODULES[3]];

/** Enforce consistent case for text encoding identifiers. */
export class TextEncodingIdentifierCase implements Value {
  constructor(readonly withDash: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "text-encoding-identifier-case", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().stringLiterals().withExprs([ExprTag.String]);
  }

  static new(options: Lasting<Json[]>): TextEncodingIdentifierCase {
    "use inline";
    return new TextEncodingIdentifierCase(objectBoolOr(optionsObject(options, 0), "withDash", false));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().stringLiterals();
    if (file.hasExprs([ExprTag.Jsx])) on = on.withExprs([ExprTag.String]);
    return on.copy();
  }

  onStringLiteral(stringLit: Literal, cx: Pinned<Cx<TextEncodingIdentifierCase>>): void {
    const span = stringLit.span;
    const len = span.len();
    if (len === 6 || len === 7) this.check(slice(cx.base.file, span.shrink(1, 1)), span, stringLit.owner, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<TextEncodingIdentifierCase>>): void {
    const len = e.span().len();
    if ((len === 4 || len === 5) && e.isJsxText()) this.check(e.text(), e.span(), { kind: NodeKind.Expr, value: e }, cx);
  }

  /** `s` is the source text, which equals the value unless it has an escape. */
  check(s: Bytes, span: Span, node: Node, cx: Pinned<Cx<TextEncodingIdentifierCase>>): void {
    let replacement: string;
    if (eqIgnoreAsciiCase(s, letters("utf8")) || eqIgnoreAsciiCase(s, letters("utf-8"))) {
      if (this.withDash || shouldEnforceDash(node)) replacement = "utf-8";
      else replacement = "utf8";
    } else if (eqIgnoreAsciiCase(s, letters("ascii"))) {
      replacement = "ascii";
    } else {
      return;
    }
    const replacement2 = replacement;
    if (!isText(s, replacement2)) {
      // The fix skips the first and last character, even for JSX text, which has no quotes.
      const gone = pinned(
        cx
          .report(span, TEXT_ENCODING_IDENTIFIER_CASE)
          .data("good_encoding", replacement2)
          .data("bad_encoding", s)
          .fixWhereSafe(
            () => isReadAsLabel(node),
            fixer => pinned(fixerReplace(fixer, span.shrink(1, 1), replacement2)),
          ),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const TEXT_ENCODING_IDENTIFIER_CASE: Message = Message.new("", "Prefer `{{good_encoding}}` over `{{bad_encoding}}`.");

/**
 * True where both spellings behave the same: `fs.readFile(path, "utf-8")`, `new TextDecoder("utf8")`. Anywhere else
 * the string could be compared with `decoder.encoding`, which is always `"utf-8"`, or sent as a `charset`. oxlint
 * rewrites it everywhere.
 */
function isReadAsLabel(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const e = node.value;
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const parent = parent2.value;
  const kind = parent.kind();
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    const args = call.args().first(Expr);
    return args !== null && args.eq2(e) && isGlobal(call.callee(), "TextDecoder");
  }
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const args = call.args().get(1, Expr);
    if (args !== null && args.eq2(e)) {
      const callArgs = call.args().first(Expr);
      if (callArgs !== null && callArgs.tag() !== ExprTag.Spread) {
        const callee = call.callee();
        const kind = callee.kind();
        if (kind.kind === ExprKindTag.Dot) {
          const obj = kind.obj;
          return kind.name.name.isAny(IS_READ_AS_LABEL_TABLE) && visibleModule(obj)?.isAny(IS_READ_AS_LABEL_TABLE_2) === true;
        }
        const it = callee.symbol();
        let declaration: Declaration | null;
        if (it !== null) {
          const file = it.file;
          const variable = it.variable();
          const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          const file2 = it.file;
          const variable2 = it.variable();
          const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
          let found: Declaration | null = null;
          for (const decl of decls) {
            found = newDeclaration(file2, decl);
            break;
          }
          declaration = found;
        } else {
          declaration = null;
        }
        if (declaration !== null && declaration.kind === DeclarationTag.ImportSpec) {
          const it = declaration.value;
          if (it.imported().name.isAny(IS_READ_AS_LABEL_TABLE) && it.import().spec().isAny(IS_READ_AS_LABEL_TABLE_2)) return true;
        }
        return false;
      }
    }
  }
  return false;
}

/** `<meta charset="..">`, `<form acceptCharset="..">`, `new TextDecoder("..")` */
function shouldEnforceDash(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const e = node.value;
  const parent = e.parent();
  if (parent.kind === NodeKind.Prop) {
    const jsxAttr = parent.value;
    if (jsxAttr.isJsxAttribute() && e.jsxContainerSpan() === null) {
      const key = jsxAttr.key();
      const name2 = key !== null ? key.getName() : null;
      const name = name2 !== null ? name2.bytes() : null;
      if (name === null) return false;
      let element: Bytes;
      if (eqIgnoreAsciiCase(name, letters("charset"))) {
        element = letters("meta");
      } else if (eqIgnoreAsciiCase(name, letters("acceptcharset")) || eqIgnoreAsciiCase(name, letters("accept-charset"))) {
        element = letters("form");
      } else {
        return false;
      }
      const parent = jsxAttr.parent();
      if (parent.kind === NodeKind.Expr) {
        const kind = parent.value.kind();
        if (kind.kind === ExprKindTag.Jsx) {
          const jsx = kind.value;
          const identifierName = getIdentifierName(jsx);
          if (identifierName !== null && eqIgnoreAsciiCase(identifierName.bytes(), element)) return true;
        }
      }
      return false;
    }
  }
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!e.isParenthesized()) {
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.New) {
        const newExpr = kind.value;
        const args = newExpr.args().first(Expr);
        if (args !== null && args.eq2(e) && getInnerExpression(newExpr.callee()).isIdent("TextDecoder")) return true;
      }
      return false;
    }
  }
  return false;
}
