"use on demand";
"use among threads";
import { isAsciiDigit, isText, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { parseU64 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, u64 } from "dough";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { PatTag } from "../../ast/pat.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getMemberExpr, isMethodCall, staticString } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  declarationIsCatchParameter,
  declarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, Chain, ExprTag, Keyword, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Warns when a single-character string access is compared with a string of length greater than 1. */
export class BadCharAtComparison implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "bad-char-at-comparison", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq]);
  }

  static new(given: Lasting<Json[]>): BadCharAtComparison {
    return new BadCharAtComparison();
  }

  onBinary(e: Expr, cx: Pinned<Cx<BadCharAtComparison>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [, left, right] = binary2;
    let characterAccess: Expr;
    let comparedString: Expr;
    if (isBadCharAtComparison(left, right)) {
      characterAccess = left;
      comparedString = right;
    } else if (isBadCharAtComparison(right, left)) {
      characterAccess = right;
      comparedString = left;
    } else {
      return;
    }
    const comparedString2 = comparedString;
    const gone = pinned(
      cx.report(characterAccess, BAD_CHAR_AT_COMPARISON).labelsWith(labels => {
        const name = staticString(comparedString2);
        const len = name !== null ? wtf8LenUtf16(name.bytes()) : 0;
        labels.first("A single character is accessed here");
        labels.push_2(comparedString2, `And compared with a string of length ${len} here`);
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const BAD_CHAR_AT_COMPARISON: Message = Message.new("", "Invalid character comparison");

function isBadCharAtComparison(characterAccess: Expr, comparedString: Expr): boolean {
  "use inline";
  return isInvalidComparisonString(comparedString) && isSingleCharacterAccess(characterAccess);
}

function isInvalidComparisonString(e: Expr): boolean {
  "use inline";
  const name = staticString(e);
  return name !== null && wtf8LenUtf16(name.bytes()) > 1;
}

function isSingleCharacterAccess(e: Expr): boolean {
  // In oxlint's AST an optional chain is neither a call nor a member expression.
  if (e.chain() !== Chain.No) return false;
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const holds =
      isMethodCall(call, null, ["charAt"], 1, 1) ||
      (isMethodCall(call, null, ["at"], 1, 1) &&
        isSomeAnd(
          getMemberExpr(call.callee()),
          member => !member.isOptional() && isSomeAnd(member.object(), object2 => isDefinitelyString(object2)),
        ));
    return holds;
  }
  if (kind.kind === ExprKindTag.Index) {
    const obj = kind.obj;
    return isStaticStringIndex(kind.index) && isDefinitelyString(obj);
  }
  return false;
}

function isDefinitelyString(e: Expr): boolean {
  const tag = e.tag();
  if (tag === ExprTag.String) return true;
  if (tag === ExprTag.Ident) {
    const symbol2 = e.symbol();
    let declaration: Declaration | null;
    if (symbol2 !== null) {
      const file = symbol2.file;
      const variable = symbol2.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = symbol2.file;
      const variable2 = symbol2.variable();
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
    if (declaration !== null && declaration.kind === DeclarationTag.Var) {
      const declaration2 = declaration as Declaration;
      if (!declarationIsCatchParameter(declaration2)) {
        const node2 = declarationNode(declaration2);
        if (node2 !== null && node2.kind === NodeKind.VarDecl) {
          const declarator = node2.value;
          if (isDefinitelyStringDeclarator(declarator)) return true;
        }
        return false;
      }
    }
    return false;
  }
  return false;
}

function isDefinitelyStringDeclarator(declarator: VarDecl): boolean {
  const ty = declarator.ty();
  if (ty !== null && ty.isKeyword(Keyword.String) && !ty.isParenthesized()) return true;
  if (!(declarator.varKind() === VarKind.Const && declarator.pat().tag() === PatTag.Ident)) return false;
  const init = declarator.init();
  return init !== null && init.tag() === ExprTag.String;
}

const MAX_SAFE_INTEGER: u64 = 0x1fffffffffffffn;

function isStaticStringIndex(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Number) return true;
  if (kind.kind === ExprKindTag.String) {
    const value = kind.value.bytes();
    if (isText(value, "0")) return true;
    const holds =
      !startsWithText(value, "0") &&
      value.every(x => isAsciiDigit(x)) &&
      isSomeAnd(isUtf8(value) ? parseU64(latin1(value), 10) : null, it => it <= MAX_SAFE_INTEGER);
    return holds;
  }
  return false;
}
