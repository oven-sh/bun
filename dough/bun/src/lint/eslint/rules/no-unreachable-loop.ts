"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow loops with a body that allows only one iteration. */
export class NoUnreachableLoop implements Value {
  constructor(
    /** The kinds of loops that aren't ignored. */
    readonly checked: Pinned<Vec<StmtTag>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unreachable-loop", Kind.Problem).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.While, StmtTag.DoWhile, StmtTag.For, StmtTag.ForIn, StmtTag.ForOf]);
  }

  static new(options: Lasting<Json[]>): NoUnreachableLoop {
    const ignored = pinned(objectStrings(optionsObject(options, 0), "ignore"));
    const kinds: [[string, StmtTag], [string, StmtTag], [string, StmtTag], [string, StmtTag], [string, StmtTag]] = [
      ["WhileStatement", StmtTag.While],
      ["DoWhileStatement", StmtTag.DoWhile],
      ["ForStatement", StmtTag.For],
      ["ForInStatement", StmtTag.ForIn],
      ["ForOfStatement", StmtTag.ForOf],
    ];
    const checked = pinned(new Vec<StmtTag>());
    for (const item of [kinds[0], kinds[1], kinds[2], kinds[3], kinds[4]] as const) {
      const x = item[0];
      if (!!ignored.all().includes(x)) continue;
      checked.push(item[1]);
    }
    return new NoUnreachableLoop(checked);
  }

  narrow(given: File): On {
    return On.new().withStmts(this.checked.all());
  }

  onStmt(it: Stmt, cx: Pinned<Cx<NoUnreachableLoop>>): void {
    // The analysis doesn't have enough information about an unreachable loop.
    if (!it.isRepeatingLoop() && it.isReachable()) cx.report(it, INVALID).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const INVALID: Message = Message.new("invalid", "Invalid loop. Its body allows only one iteration.");
