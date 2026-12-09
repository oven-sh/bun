"use on demand";
"use among threads";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow reassigning exceptions in `catch` clauses. */
export class NoExAssign implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-ex-assign", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Try]);
  }

  static new(given: Lasting<Json[]>): NoExAssign {
    return new NoExAssign();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoExAssign>>): void {
    const kind = stmt.kind();
    if (!(kind.kind === StmtKindTag.Try && kind.param !== null)) return;
    kind.param.pat().forEachBinding(pat => {
      const patSymbol = pat.symbol();
      if (!(patSymbol !== null && patSymbol.hasModifyingReferences())) return;
      const all = referenceList(patSymbol.file).ofVariable(patSymbol.index);
      const list = referenceList(patSymbol.file).all.all();
      let previous: Span | null = null;
      for (const item of all) {
        const reference = new Reference(patSymbol.file, list[item]);
        const span = reference.spannedSpan();
        const old = previous;
        previous = span;
        const isOtherIdentifier = !(old !== null && old.equals(span));
        if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
        cx.reportReference(reference, UNEXPECTED).drop();
      }
    });
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Do not assign to the exception parameter.");
