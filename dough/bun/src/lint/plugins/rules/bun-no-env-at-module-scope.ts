"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { type Expr, ExprKindTag, getOperandOfExprKind, getTargetOfExprKind } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isGlobalReference, isImportFromModule, isImportSymbol } from "../../oxlint/ast-util.ts";
import { isListed, listOption, runsWhileModuleIsEvaluated } from "../bun.ts";
import { ENV_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getStaticPropertyName, isMemberExpression } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const PROCESS_MODULES: [string, string] = ["node:process", "process"];
const START_TABLE_2: Lasting<string[]> = [PROCESS_MODULES[0], PROCESS_MODULES[1]];
const START_TABLE_2_BITS: Lasting<u32[]> = bitsOfNames(START_TABLE_2);

/** Disallow reading environment variables while the module is evaluated. */
export class NoEnvAtModuleScope implements Value {
  constructor(readonly allow: Lasting<Bytes[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-env-at-module-scope", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]);
  }

  allows(name: Bytes): boolean {
    return isListed(this.allow, name);
  }

  /**
   * Called when `environment` is used as a whole. True for `const { A, B } = process.env` if every name it reads is
   * allowed.
   */
  allowsAllOf(environment: Expr): boolean {
    const parent = environment.parent();
    if (parent.kind === NodeKind.VarDecl) {
      const declaration = parent.value;
      const kind = declaration.pat().kind();
      if (kind.kind === PatKindTag.Object) {
        const properties = kind.value;
        const found = properties.every(PatProp, property => {
          const key = property.key();
          const name = key !== null ? key.getName() : null;
          return name !== null && this.allows(name.bytes());
        });
        return found;
      }
      return false;
    }
    return false;
  }

  static new(options: Lasting<Json[]>): NoEnvAtModuleScope {
    return new NoEnvAtModuleScope(listOption(options, "allow", ["NODE_ENV"]));
  }

  start(file: File): State | null {
    return mentionsBit(file, ENV_BIT)
      ? new State(
          AncestorMemo.default(),
          START_TABLE_2_BITS.some(x => mentionsBit(file, x)),
        )
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoEnvAtModuleScope, State>>): void {
    // Skip a member access in a `typeof` type.
    if (!isMemberExpression(e)) return;
    const mentionsModule = cx.state.mentionsModule;
    const object2 = e.object();
    if (object2 !== null && isEnvironment(object2, mentionsModule)) {
      if (!isWritten(e)) {
        const cow = getStaticPropertyName(e);
        if (
          !(cow !== null && this.allows(cowDeref_U8s(cow))) &&
          runsWhileModuleIsEvaluated({ kind: NodeKind.Expr, value: e }, cx.state.runsLater)
        ) {
          cx.report(e, VARIABLE).data("text", e.text()).drop();
          return;
        }
      }
      return;
    }
    let environment = isEnvironment(e, mentionsModule);
    if (environment) {
      const parent = e.parent();
      environment = !(parent.kind === NodeKind.Expr && parent.value.object()?.eq2(e) === true);
    }
    if (environment && !this.allowsAllOf(e) && runsWhileModuleIsEvaluated({ kind: NodeKind.Expr, value: e }, cx.state.runsLater)) {
      cx.report(e, ENVIRONMENT).drop();
    }
  }
}

const VARIABLE: Message = Message.new(
  "variable",
  "`{{text}}` is read as soon as the module is imported. Read it inside the function that needs it.",
);

const ENVIRONMENT: Message = Message.new(
  "environment",
  "The environment is read as soon as the module is imported. Read it inside the function that needs it.",
);

export class State implements Value {
  constructor(
    readonly runsLater: Pinned<AncestorMemo<true>>,
    /** True if the file mentions one of `PROCESS_MODULES`. */
    readonly mentionsModule: boolean,
  ) {}
}

/** `process.env`, `Bun.env`, `import.meta.env`, and the `env` from `import { env } from "node:process"`. */
function isEnvironment(e: Expr, mentionsModule: boolean): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot && kind.name.name.is("env")) {
    const obj = kind.obj;
    const objKind = obj.kind();
    switch (objKind.kind) {
      case ExprKindTag.ImportMeta:
        return true;
      case ExprKindTag.Ident: {
        const owner = objKind.value;
        if (owner.is("Bun")) return isGlobalReference(obj);
        const objKindOwner = objKind.value;
        if (objKindOwner.is("process")) return isGlobalReference(obj) || START_TABLE_2.some(x => isImportFromModule(obj, x));
        break;
      }
    }
    return false;
  }
  if (kind.kind === ExprKindTag.Ident) return mentionsModule && START_TABLE_2.some(x => isImportSymbol(e, x, "env"));
  return false;
}

/** `e = 1`, `e ||= 1`, `delete e` */
function isWritten(e: Expr): boolean {
  const expr = nodeAsExpr(e.parent());
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind !== null && (exprKind.kind === ExprKindTag.Assign || (exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete))) {
    const operand =
      exprKind.kind === ExprKindTag.Assign
        ? getTargetOfExprKind(exprKind)
        : exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete
          ? getOperandOfExprKind(exprKind)
          : unreachable();
    if (operand.eq2(e)) return true;
  }
  return false;
}
