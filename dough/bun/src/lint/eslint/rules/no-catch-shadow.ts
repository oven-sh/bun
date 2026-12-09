"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Class, Func } from "../../ast/decl.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { isConfiguredGlobal } from "../../utils/ast-utils.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `catch` clause parameters from shadowing variables in the outer scope. */
export class NoCatchShadow implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-catch-shadow", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Try]);
  }

  static new(given: Lasting<Json[]>): NoCatchShadow {
    return new NoCatchShadow();
  }

  start(given: File): Pinned<HashSet<Name, typeof OfNameName>> | null | undefined {
    return null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoCatchShadow, Pinned<HashSet<Name, typeof OfNameName>> | null>>): void {
    const kind = stmt.kind();
    if (!(kind.kind === StmtKindTag.Try && kind.param !== null)) return;
    const name = kind.param.pat().asIdent();
    if (name !== null && isDeclaredInEnclosingScope(stmt, name, cx)) {
      const clause = stmt.catchClauseSpan();
      if (clause !== null) cx.report(clause, MUTABLE).data("name", name).drop();
    }
  }
}

const MUTABLE: Message = Message.new("mutable", "Value of '{{name}}' may be overwritten in IE 8 and earlier.");

/**
 * ESLint's `getVariableByName(scope, name) !== null`, where `scope` is the scope that contains `stmt`. That also finds
 * things that aren't a scope's `Symbol` here: the name of an enclosing function or class expression, a function's
 * `arguments`, and the config's global variables.
 */
function isDeclaredInEnclosingScope(
  stmt: Stmt,
  name: Name,
  cx: Pinned<Cx<NoCatchShadow, Pinned<HashSet<Name, typeof OfNameName>> | null>>,
): boolean {
  const scope = nodeScope({ kind: NodeKind.Stmt, value: stmt });
  if (scope.resolveName(name) !== null) return true;
  const file = cx.base.file;
  if (cx.state === null) {
    const end = file.hir.fns.length;
    const fileEnd = file.hir.classes.length;
    const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
    for (let i = 0; i < end; i++) {
      const fromRaw = Func.fromRaw(file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      const name = fromRaw.getName();
      if (name === null) continue;
      const value = name.name;
      set.insert(value);
    }
    for (let i = 0; i < fileEnd; i++) {
      const fromRaw = Class.fromRaw(file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      const name = fromRaw.getName();
      if (name === null) continue;
      const value = name.name;
      set.insert(value);
    }
    cx.state = set;
  }
  const names = cx.state;
  const isArguments = name.is("arguments");
  // Every function and class around a statement has a scope.
  let holds = isArguments;
  if (!holds) {
    holds = names.has(name);
  }
  let holds2 = holds;
  if (holds2) {
    const iterator = pinned(scope.chain());
    let found: boolean = false;
    for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
      const node = it.node();
      const holds =
        node.kind === NodeKind.Func
          ? node.value.getName()?.name.eq2(name) === true ||
            (isArguments && !node.value.isArrow() && node.value.kind() !== FnKind.StaticBlock)
          : node.kind === NodeKind.Class
            ? node.value.getName()?.name.eq2(name) === true
            : false;
      if (holds) {
        found = true;
        break;
      }
    }
    holds2 = found;
  }
  return holds2 || isConfiguredGlobal(file, name.bytes());
}
