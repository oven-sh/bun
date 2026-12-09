"use on demand";
"use among threads";
import { subarray } from "dough";
import type { Func } from "../../ast/decl.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { EMPTY_ID_LIST, FLAGS_STATIC, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow returning value from constructor. */
export class NoConstructorReturn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-constructor-return", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoConstructorReturn {
    return new NoConstructorReturn();
  }

  start(file: File): true | null {
    return file.hasClasses() ? true : null;
  }

  onFunc(func: Func, cx: Pinned<Cx<NoConstructorReturn>>): void {
    // `static constructor() {}` is a method.
    if (func.kind() !== FnKind.Constructor || (func.flags() & FLAGS_STATIC) !== 0) return;
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const stmt = Stmt.new(file, id);
      const stmtReturn = stmt.asReturn();
      if (stmtReturn !== undefined && stmtReturn !== null) cx.report(stmt, UNEXPECTED).drop();
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected return statement in constructor.");
