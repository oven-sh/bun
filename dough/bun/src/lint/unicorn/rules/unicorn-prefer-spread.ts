"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isAsciiLower, isAsciiUpper, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { Expr, ExprKindTag, OfExprExpr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { couldBeAsiHazard, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Codegen, printExpression } from "../../oxlint/codegen.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { fileNameOf, findName } from "../../source.ts";
import { commentsIn } from "../../tokens/index.ts";
import { TYPED_ARRAYS } from "../unicorn.ts";
import { isGlobal, isVisiblyIterable } from "../../utils/visible.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const IGNORED_SLICE_CALLEE: [string, string, string, string, string] = ["arrayBuffer", "blob", "buffer", "file", "this"];

const EXPR_TABLE_2: Lasting<string[]> = [
  IGNORED_SLICE_CALLEE[0],
  IGNORED_SLICE_CALLEE[1],
  IGNORED_SLICE_CALLEE[2],
  IGNORED_SLICE_CALLEE[3],
  IGNORED_SLICE_CALLEE[4],
];

const METHODS: [string, string, string, string] = ["from", "concat", "slice", "toSpliced"];
const START_TABLE_11: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3]];

/** Enforces the use of the spread operator (`...`) over outdated patterns. */
export class PreferSpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-spread", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["from", "concat", "slice", "toSpliced"]);
  }

  static new(given: Lasting<Json[]>): PreferSpread {
    return new PreferSpread();
  }

  start(file: File): [Name, Name, Name, Name] | null {
    return START_TABLE_11.some(x => findName(file, x) !== null)
      ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1]), fileNameOf(file, METHODS[2]), fileNameOf(file, METHODS[3])]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferSpread, [Name, Name, Name, Name]>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    // oxlint doesn't treat a whole optional chain, which is parenthesized here, as a member expression.
    const memberExpr = callExpr.callee();
    const memberName = memberExpr.memberName();
    if (memberName !== null) {
      const name = memberName.name;
      if (!(name.eq2(cx.state[0]) || name.eq2(cx.state[1]) || name.eq2(cx.state[2]) || name.eq2(cx.state[3]))) return;
    }
    const name = staticPropertyName(memberExpr);
    const object = memberExpr.object();
    if (!(name !== null && object !== null)) return;
    if (memberExpr.isChainRoot()) return;
    const args = callExpr.args();
    const firstArg = args.first(Expr);
    if (firstArg !== null && firstArg.tag() === ExprTag.Spread && !name.is("concat")) return;
    // The expression to spread instead.
    let badMethod: string;
    const bytes = name.bytes();
    let spread: Expr | null;
    if (isText(bytes, "from") && firstArg !== null && args.getLen(Expr) === 1) {
      if (memberExpr.tag() === ExprTag.Index || firstArg.tag() === ExprTag.Object || !object.isIdent("Array")) return;
      badMethod = "Array.from()";
      spread = firstArg;
    } else if (isText(bytes, "concat") && !isNotArray(object)) {
      badMethod = "array.concat()";
      spread = null;
    } else if (isText(bytes, "slice") && args.getLen(Expr) <= 1) {
      const tag = object.tag();
      let holds: boolean = tag === ExprTag.Array || tag === ExprTag.This;
      if (!holds) {
        let holds2: boolean;
        if (firstArg !== null) {
          const kind = firstArg.kind();
          holds2 = kind.kind === ExprKindTag.Number && kind.value === 0;
        } else {
          holds2 = true;
        }
        holds = !holds2;
      }
      if (holds || object.asIdent()?.isAny(EXPR_TABLE_2) === true || isTypedArrayOrBufferConstruction(object) || isNotArray(object)) return;
      badMethod = "array.slice()";
      spread = object;
    } else if (isText(bytes, "toSpliced") && firstArg === null && object.tag() !== ExprTag.Array) {
      badMethod = "array.toSpliced()";
      spread = object;
    } else {
      return;
    }
    const spread2 = spread;
    const report = pinned(cx.report(e, PREFER_SPREAD).data("bad_method", badMethod));
    let reportLives = true;
    try {
      if (spread2 !== null) {
        // `Array.from` also accepts `{ length: 2 }`, which can't be spread. Buffers, strings and blobs have a
        // `slice` too, and `slice` keeps an array's holes, which a spread doesn't. The printer drops comments.
        const isSafe = (): boolean => {
          return name.is("from") && isGlobal(object, "Array") && isVisiblyIterable(spread2) && commentsIn(e.file, e).next() === null;
        };
        reportLives = false;
        const gone = pinned(
          report.fixWhereSafe(isSafe, (fixer: File): Pinned<Fix> | null => {
            const codegen = pinned(Codegen.default());
            codegen.code.addText(couldBeAsiHazard(e) ? ";[..." : "[...");
            // The parentheses around it aren't printed.
            if (spread2.isParenthesized() && spread2.tag() === ExprTag.Fn) codegen.code.add(spread2.text());
            else printExpression(codegen, spread2);
            codegen.code.push(ch("]"));
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, codegen.code);
          }),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const PREFER_SPREAD: Message = Message.new("", "Prefer the spread operator (`...`) over {{bad_method}}");

function isTypedArrayOrBufferConstruction(expr: Expr): boolean {
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.New) return false;
  const newExpr = kind.value;
  if (newExpr.callee().isParenthesized()) return false;
  const it = newExpr.callee().asIdent();
  return it !== null && (it.isAny(["ArrayBuffer", "SharedArrayBuffer"]) || it.isAny(TYPED_ARRAYS));
}

/** `expr`'s own parentheses are ignored. */
function isNotArray(expr: Expr): boolean {
  let at = expr;
  let isParenthesized: boolean = false;
  // `var a = b, b = a` is a cycle.
  const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
  for (;;) {
    const kind = at.kind();
    let name: Name;
    switch (kind.kind) {
      case ExprKindTag.Template:
        return true;
      case ExprKindTag.Binary: {
        const { op, left } = kind;
        return (
          !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) && left.tag() !== ExprTag.PrivateIdentifier
        );
      }
    }
    if (at.isChainRoot()) return false;
    switch (kind.kind) {
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.String:
        // oxlint doesn't recognize these here when they're parenthesized.
        return !isParenthesized;
      case ExprKindTag.Call: {
        const callExpr = kind.value;
        const callee = callExpr.callee();
        return (
          !isParenthesized && callExpr.args().getLen(Expr) < 2 && !callee.isChainRoot() && staticPropertyName(callee)?.is("join") === true
        );
      }
      case ExprKindTag.Ident: {
        const name2 = kind.value;
        const it = at.symbol();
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
        const node2 = declaration !== null ? declarationNode(declaration) : null;
        if (node2 !== null && node2.kind === NodeKind.VarDecl) {
          const variableDeclarator = node2.value;
          const init = variableDeclarator.init();
          if (init !== null) {
            if (!seen.insert(init)) return false;
            const next = init.isParenthesized();
            at = init;
            isParenthesized = next;
            continue;
          }
        }
        name = name2;
        break;
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index: {
        const atName = staticPropertyName(at);
        if (atName !== null) name = atName;
        else return false;
        break;
      }
      default:
        return false;
    }
    // `Foo`, not `FOO`
    const name2 = name.bytes();
    return name2.length > 0 && isAsciiUpper(name2[0]) && name2.some(x => isAsciiLower(x));
  }
}
