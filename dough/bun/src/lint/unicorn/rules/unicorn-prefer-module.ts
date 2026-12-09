"use on demand";
"use among threads";
import { cut, isAsciiLower, isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsFunc } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isReferenceToGlobalVariable } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName, mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const COMMON_JS_GLOBALS: [string, string, string, string, string] = ["exports", "require", "module", "__filename", "__dirname"];

const NARROW_TABLE_17: Lasting<string[]> = [
  COMMON_JS_GLOBALS[0],
  COMMON_JS_GLOBALS[1],
  COMMON_JS_GLOBALS[2],
  COMMON_JS_GLOBALS[3],
  COMMON_JS_GLOBALS[4],
];

const NARROW_TABLE_17_BITS: Lasting<u32[]> = bitsOfNames(NARROW_TABLE_17);

/** Prefer JavaScript modules (ESM) over CommonJS. */
export class PreferModule implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-module", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Expr, StmtTag.Return]).withExprs([ExprTag.Ident]);
  }

  static new(given: Lasting<Json[]>): PreferModule {
    return new PreferModule();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Return]);
    if (findName(file, "use strict") !== null) on = on.withStmts([StmtTag.Expr]);
    if (NARROW_TABLE_17.some(x => findName(file, x) !== null)) on = on.withExprs([ExprTag.Ident]);
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    if (file.path.length >= 4 && eqIgnoreAsciiCase(cut(file.path, file.path.length - 4), letters(".cjs"))) return null;
    if (!NARROW_TABLE_17_BITS.some(x => mentionsBit(file, x))) return State.default();
    return new State(
      [
        fileNameOf(file, COMMON_JS_GLOBALS[0]),
        fileNameOf(file, COMMON_JS_GLOBALS[1]),
        fileNameOf(file, COMMON_JS_GLOBALS[2]),
        fileNameOf(file, COMMON_JS_GLOBALS[3]),
        fileNameOf(file, COMMON_JS_GLOBALS[4]),
      ],
      AncestorMemo.default(),
    );
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferModule, Pinned<State>>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.Expr) {
      this.expressionStatement(stmt, cx);
      return;
    }
    if (tag === StmtTag.Return) this.returnStatement(stmt, cx);
  }

  onExpr(identifier: Expr, cx: Pinned<Cx<PreferModule, Pinned<State>>>): void {
    const name = identifier.asIdent();
    const names = cx.state.commonJsGlobals;
    if (
      name !== null &&
      names !== null &&
      (name.eq2(names[0]) || name.eq2(names[1]) || name.eq2(names[2]) || name.eq2(names[3]) || name.eq2(names[4])) &&
      isReferenceToGlobalVariable(identifier)
    ) {
      if (!(identifier.isJsxTagName() && holdsFor(name.bytes(), all => all.length > 0 && isAsciiLower(all[0])))) {
        // `<module />` isn't a reference.
        cx.report(identifier, COMMON_JS_GLOBAL).data("name", name).drop();
      }
    }
  }

  expressionStatement(statement: Stmt, cx: Pinned<Cx<PreferModule, Pinned<State>>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr && kind.value.tag() === ExprTag.String) {
      const directive = statement.directive();
      if (directive !== null && isText(directive, "use strict")) cx.report(statement, USE_STRICT_DIRECTIVE).drop();
    }
  }

  returnStatement(returnStatement: Stmt, cx: Pinned<Cx<PreferModule, Pinned<State>>>): void {
    const isFunction = (given: Node, parent: Node): true | null => {
      const func = nodeAsFunc(parent);
      return (func !== null && func.kind() !== FnKind.StaticBlock) || null;
    };
    if (cx.state.functions.find({ kind: NodeKind.Stmt, value: returnStatement }, isFunction) === null) {
      cx.report(returnStatement, GLOBAL_RETURN).drop();
    }
  }
}

const USE_STRICT_DIRECTIVE: Message = Message.new("", 'Do not use "use strict" directive.');
const GLOBAL_RETURN: Message = Message.new("", '"return" should be used inside a function.');
const COMMON_JS_GLOBAL: Message = Message.new("", 'Do not use "{{name}}".');

export class State implements Value {
  constructor(
    readonly commonJsGlobals: [Name, Name, Name, Name, Name] | null,
    /** Caches which nodes are in a function. */
    readonly functions: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.commonJsGlobals, this.functions.moved());
  }

  static default(): State {
    return new State(null, AncestorMemo.default());
  }
}
