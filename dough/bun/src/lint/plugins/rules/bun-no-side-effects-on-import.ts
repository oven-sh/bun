"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEnclosingFunction } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isGlobalReference } from "../../oxlint/ast-util.ts";
import { chainStart, isListed, listOption } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow top-level statements that call something or assign to a property, because they make importing the module
 * have side effects.
 *
 * Assignments to `module.exports` and `exports` are allowed, since that's how a CommonJS module exports. See "Modules:
 * CommonJS modules" in the Node.js documentation. By default `allow` lists the functions that declare tests, hooks and
 * mocks in `bun:test`, Jest, Vitest, Mocha and `node:test`.
 */
export class NoSideEffectsOnImport implements Value {
  constructor(readonly allow: Lasting<Bytes[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-side-effects-on-import", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Expr]);
  }

  /** `a.b` allows `a.b()`. `a` also allows every chain that starts with it: `a.b()`, `a.b()()`. */
  allows(callee: Expr): boolean {
    return isListed(this.allow, callee.text()) || isListed(this.allow, chainStart(callee).text());
  }

  /** The first part of `e` that has a side effect, and the message for it. */
  effectIn(e: Expr): [Expr, Message] | null {
    const pending = pinned(new Vec<Expr>(96));
    pending.push(e);
    // A stack with the next expression on top.
    while (pending.length > 0) {
      const e = pending.pop();
      const kind = e.skipTypeWrappers().kind();
      switch (kind.kind) {
        case ExprKindTag.Call: {
          const call = kind.value;
          if (call.callee().isIdent("require") || this.allows(call.callee())) continue;
          break;
        }
        case ExprKindTag.New:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.ImportCall:
          break;
        case ExprKindTag.Assign: {
          const { target, value } = kind;
          if (isMember(target) && !isCommonjsExport(target)) return [e, ASSIGNMENT];
          pending.push(value);
          continue;
        }
        case ExprKindTag.Unary: {
          switch (kind.op) {
            case UnOp.Delete:
            case UnOp.PreInc:
            case UnOp.PreDec:
            case UnOp.PostInc:
            case UnOp.PostDec:
              if (isMember(kind.operand)) return [e, ASSIGNMENT];
              break;
          }
          const operand = kind.operand;
          pending.push(operand);
          continue;
        }
        case ExprKindTag.Await: {
          const operand = kind.value;
          pending.push(operand);
          continue;
        }
        case ExprKindTag.Binary: {
          const { left, right } = kind;
          pending.pushAll(right, left);
          continue;
        }
        case ExprKindTag.Cond: {
          const { test, yes, no } = kind;
          pending.pushAll(no, yes, test);
          continue;
        }
        default:
          continue;
      }
      // `require()` is equivalent to `import`.
      return [e, CALL];
    }
    return null;
  }

  static new(options: Lasting<Json[]>): NoSideEffectsOnImport {
    return new NoSideEffectsOnImport(listOption(options, "allow", TEST_FUNCTIONS));
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoSideEffectsOnImport>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const e = kind.value;
      if (nodeEnclosingFunction({ kind: NodeKind.Stmt, value: statement }) === null) {
        const effectIn = this.effectIn(e);
        if (effectIn !== null) {
          const [effect, message] = effectIn;
          cx.report(effect, message).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const CALL: Message = Message.new("call", "This runs as soon as the module is imported. Move it into an exported function.");

const ASSIGNMENT: Message = Message.new(
  "assignment",
  "This changes an object as soon as the module is imported. Move it into an exported function.",
);

const TEST_FUNCTIONS: Lasting<string[]> = [
  "after",
  "afterAll",
  "afterEach",
  "before",
  "beforeAll",
  "beforeEach",
  "describe",
  "expect",
  "it",
  "jest",
  "mock",
  "suite",
  "test",
  "vi",
];

function isMember(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index) return true;
  return false;
}

/** `module.exports`, `exports.a`: how a CommonJS module exports. */
function isCommonjsExport(target: Expr): boolean {
  const start = chainStart(target);
  return start.asIdent()?.isAny(["module", "exports"]) === true && isGlobalReference(start);
}
