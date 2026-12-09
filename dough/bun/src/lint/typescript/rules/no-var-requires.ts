"use on demand";
"use among threads";
import { orNull } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { requiredPath } from "./no-require-imports.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `require` statements except in import statements. */
export class NoVarRequires implements Value {
  constructor(readonly allow: Pinned<Vec<Pinned<Regex>>>) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-var-requires", Kind.Problem).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["require"]);
  }

  check(e: Expr, cx: Pinned<Cx<NoVarRequires>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    if (!callee.isIdent("require") || callee.symbol() !== null) return;
    // For oxc `(require)` isn't an identifier.
    if (cx.base.file.language.isOxlint && callee.isParenthesized()) return;
    const parent = e.parent();
    if (cx.base.file.language.isOxlint) {
      // For oxlint it's used wherever it isn't a statement, as long as it has one argument.
      const isStatement = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr;
      if (!(call.args().getLen(Expr) === 1 && (!isStatement || e.isParenthesized()))) return;
    } else if (parent.kind === NodeKind.VarDecl) {
    } else if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      switch (parent2.kind().kind) {
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
        case ExprKindTag.As:
        case ExprKindTag.AsConst:
          break;
        default:
          return;
      }
    } else {
      return;
    }
    const path = requiredPath(call);
    if (path !== null && this.allow.all().some(x => x.test(path.bytes()))) return;
    // Upstream looks up `require` by name only, so a type with that name counts too.
    if (nodeScope({ kind: NodeKind.Expr, value: e }).resolve("require") === null) cx.report(e, NO_VAR_REQS).drop();
  }

  static new(options: Lasting<Json[]>): NoVarRequires {
    const all = objectStrings(optionsObject(options, 0), "allow").all();
    const allow = pinned(new Vec<Pinned<Regex>>());
    for (const item of all) {
      const result: Pinned<Regex> | null = orNull(() => Regex.new(item, "u"), ThrownValidatorSyntaxError);
      if (result === null) continue;
      allow.push(result);
    }
    return new NoVarRequires(allow);
  }

  start(file: File): true | null {
    return mentionsBit(file, REQUIRE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoVarRequires>>): void {
    this.check(e, cx);
  }
}

const NO_VAR_REQS: Message = Message.new("noVarReqs", "Require statement not part of import statement.");
