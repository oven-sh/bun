"use on demand";
"use among threads";
import { ExprKindTag } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { exportDeclarationSpan } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid anonymous values as default exports. */
export class NoAnonymousDefaultExport implements Value {
  constructor(
    readonly allowArray: boolean,
    readonly allowArrowFunction: boolean,
    readonly allowAnonymousClass: boolean,
    readonly allowAnonymousFunction: boolean,
    readonly allowCallExpression: boolean,
    readonly allowNew: boolean,
    readonly allowLiteral: boolean,
    readonly allowObject: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-anonymous-default-export", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Fn, StmtTag.Class, StmtTag.ExportDefault]);
  }

  static new(options: Lasting<Json[]>): NoAnonymousDefaultExport {
    const options2 = optionsObject(options, 0);
    return new NoAnonymousDefaultExport(
      /* allowArray */ objectBoolOr(options2, "allowArray", false),
      /* allowArrowFunction */ objectBoolOr(options2, "allowArrowFunction", false),
      /* allowAnonymousClass */ objectBoolOr(options2, "allowAnonymousClass", false),
      /* allowAnonymousFunction */ objectBoolOr(options2, "allowAnonymousFunction", false),
      /* allowCallExpression */ objectBoolOr(options2, "allowCallExpression", true),
      /* allowNew */ objectBoolOr(options2, "allowNew", false),
      /* allowLiteral */ objectBoolOr(options2, "allowLiteral", false),
      /* allowObject */ objectBoolOr(options2, "allowObject", false),
    );
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoAnonymousDefaultExport>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.Fn || tag === StmtTag.Class) {
      const kind = stmt.kind();
      let message: Message;
      matched: {
        switch (kind.kind) {
          case StmtKindTag.Fn: {
            const func = kind.value;
            if (!func.hasBody() && !cx.base.file.language.isOxlint) return;
            const func2 = kind.value;
            if (func2.getName() === null && !this.allowAnonymousFunction) {
              message = ANONYMOUS_FUNCTION;
              break matched;
            }
            break;
          }
          case StmtKindTag.Class: {
            const class_ = kind.value;
            if (class_.getName() === null && !this.allowAnonymousClass) {
              message = ANONYMOUS_CLASS;
              break matched;
            }
            break;
          }
        }
        // An overload signature is a `TSDeclareFunction`. oxlint treats it as a function.
        return;
      }
      if (stmt.isDefaultExport()) {
        cx.report(exportDeclarationSpan(stmt), message).drop();
        return;
      }
      return;
    }
    if (tag === StmtTag.ExportDefault) this.exportDefault(stmt, cx);
  }

  exportDefault(stmt: Stmt, cx: Pinned<Cx<NoAnonymousDefaultExport>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.ExportDefault) return;
    const e = kind.value;
    // oxlint's AST keeps parentheses as a node.
    if (e.isParenthesized() && cx.base.file.language.isOxlint) return;
    const kind2 = e.kind();
    let isAllowed: boolean;
    let message: Message;
    switch (kind2.kind) {
      case ExprKindTag.Fn: {
        const func = kind2.value;
        if (func.isArrow()) {
          isAllowed = this.allowArrowFunction;
          message = ARROW_FUNCTION;
          break;
        }
        return;
      }
      case ExprKindTag.Object:
        isAllowed = this.allowObject;
        message = OBJECT;
        break;
      case ExprKindTag.Call:
        if (!e.isChainRoot()) {
          isAllowed = this.allowCallExpression;
          message = CALL;
          break;
        }
        return;
      case ExprKindTag.New:
        isAllowed = this.allowNew;
        message = NEW;
        break;
      case ExprKindTag.Array:
        isAllowed = this.allowArray;
        message = ARRAY;
        break;
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.String:
      case ExprKindTag.Template:
        isAllowed = this.allowLiteral;
        message = LITERAL;
        break;
      default:
        return;
    }
    if (!isAllowed) cx.report(stmt, message).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const ANONYMOUS_FUNCTION: Message = Message.new("", "Unexpected default export of anonymous function");
const ANONYMOUS_CLASS: Message = Message.new("", "Unexpected default export of anonymous class");
const ARROW_FUNCTION: Message = Message.new("", "Assign arrow function to a variable before exporting as module default");
const OBJECT: Message = Message.new("", "Assign object to a variable before exporting as module default");
const CALL: Message = Message.new("", "Assign call result to a variable before exporting as module default");
const NEW: Message = Message.new("", "Assign instance to a variable before exporting as module default");
const ARRAY: Message = Message.new("", "Assign array to a variable before exporting as module default");
const LITERAL: Message = Message.new("", "Assign literal to a variable before exporting as module default");
