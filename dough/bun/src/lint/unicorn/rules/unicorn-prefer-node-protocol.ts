"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isBuiltinModule } from "../../utils/node.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer using the `node:` protocol when importing Node.js built-in modules. */
export class PreferNodeProtocol implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-node-protocol", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.ImportCall])
      .functionCalls(["require"])
      .withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ImportEquals]);
  }

  static new(given: Lasting<Json[]>): PreferNodeProtocol {
    return new PreferNodeProtocol();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferNodeProtocol>>): void {
    const kind = stmt.kind();
    let moduleName: Name | null;
    switch (kind.kind) {
      case StmtKindTag.Import:
        moduleName = kind.value.spec();
        break;
      case StmtKindTag.ExportNamed:
        moduleName = kind.value.spec();
        break;
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Require) {
          const targetModuleName = target.value;
          moduleName = targetModuleName;
        } else {
          moduleName = null;
        }
        break;
      }
      default:
        moduleName = null;
    }
    unicornPreferNodeProtocolCheck(moduleName, () => stmt.moduleSpecifierSpan(), cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferNodeProtocol>>): void {
    const tag = e.tag();
    if (tag === ExprTag.ImportCall) {
      const args = e.asImportCall();
      if (args !== null) {
        checkArgument(args.first(Expr), cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call !== null && call.args().getLen(Expr) === 1 && !call.isOptional() && getInnerExpression(call.callee()).isIdent("require")) {
        checkArgument(call.args().first(Expr), cx);
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_NODE_PROTOCOL: Message = Message.new("", "Prefer using the `node:` protocol when importing Node.js built-in modules.");

/** `span` is the string including its quotes. */
function unicornPreferNodeProtocolCheck(moduleName: Name | null, span: () => Span | null, cx: Pinned<Cx<PreferNodeProtocol>>): void {
  if (moduleName !== null) {
    const bytes = moduleName.bytes();
    if (
      !(
        (bytes.length >= 1 && (bytes[0] === ch(".") || bytes[0] === ch("/") || bytes[0] === ch("@"))) ||
        (bytes.length >= 5 &&
          bytes[0] === ch("n") &&
          bytes[1] === ch("o") &&
          bytes[2] === ch("d") &&
          bytes[3] === ch("e") &&
          bytes[4] === ch(":"))
      ) &&
      isBuiltinModule(moduleName.bytes())
    ) {
      const span2 = span();
      if (span2 !== null) {
        const gone = pinned(
          cx
            .report(span2, PREFER_NODE_PROTOCOL)
            .data("module_name", moduleName)
            .fix((fixer): Pinned<Fix> =>
              fixerReplace<Span, Pinned<Buf>>(fixer, span2.shrink(1, 1), concat(letters("node:"), moduleName.bytes())),
            ),
        );
        gone.drop();
      }
    }
  }
}

/** `e` is the only argument of `require(..)` or the first of `import(..)`. */
function checkArgument(e: Expr | null, cx: Pinned<Cx<PreferNodeProtocol>>): void {
  "use inline";
  if (e !== null && !e.isParenthesized()) unicornPreferNodeProtocolCheck(e.asString(), () => e.span(), cx);
}
