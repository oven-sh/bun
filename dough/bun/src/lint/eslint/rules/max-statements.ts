"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Func } from "../../ast/decl.ts";
import { nodeAsFunc } from "../../ast/node.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  objectBoolOr,
  objectHas,
  objectUsize as lintOptionsObjectUsize,
  optionsNumber as lintOptionsOptionsNumber,
  optionsObject,
} from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getFunctionHeadLoc, getFunctionNameWithKind, isFunctionWithBody } from "../../utils/ast-utils.ts";
import { upperCaseFirst } from "../../utils/text.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum number of statements allowed in function blocks. */
export class MaxStatements implements Value {
  constructor(
    /** `null` for `{ "maximum": 0 }`, where upstream compares against `undefined`. */
    readonly max: usize | null,
    readonly ignoreTopLevelFunctions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-statements", Kind.Suggestion).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Block]).funcs().finish();
  }

  static report(func: Func, count: usize, max: usize, cx: Pinned<Cx<MaxStatements, Pinned<StatementsState>>>): void {
    "use cold";
    // oxlint reports the whole function, and only uses the function's own name.
    let name: Pinned<Buf>;
    const isOxlint = cx.base.file.language.isOxlint;
    const funcName = func.getName();
    let reportSpan: Span;
    if (isOxlint && funcName !== null) {
      name = concat(letters("function `"), funcName.bytes(), letters("`"));
      reportSpan = func.estreeSpan();
    } else if (isOxlint && funcName === null) {
      name = Buf.ofText("function");
      reportSpan = func.estreeSpan();
    } else {
      const name2 = pinned(getFunctionNameWithKind(func));
      // Before ESLint 10, the report covers the whole function.
      const reportSpan2 = cx.base.file.language.eslintMajor < 10 ? func.estreeSpan() : getFunctionHeadLoc(func);
      const caseFirst = upperCaseFirst(name2.bytes());
      const buf: Pinned<Buf> = caseFirst.kind === CowKind.Borrowed ? Buf.of(caseFirst.value) : caseFirst.value;
      name = buf;
      reportSpan = reportSpan2;
    }
    cx.report(reportSpan, EXCEED).data("name", name).data<usize>("count", count).data<usize>("max", max).drop();
  }

  static new(options: Lasting<Json[]>): MaxStatements {
    const object = optionsObject(options, 0);
    const x = objectHas(object, "maximum") || objectHas(object, "max");
    let max: usize | null;
    if (x) {
      const objectUsize = lintOptionsObjectUsize(object, "maximum");
      max = objectUsize !== null && objectUsize !== 0 ? objectUsize : lintOptionsObjectUsize(object, "max");
    } else {
      const optionsNumber = lintOptionsOptionsNumber(options, 0);
      max = optionsNumber !== null ? usizeOfFloat(optionsNumber) : 10;
    }
    return new MaxStatements(max, objectBoolOr(optionsObject(options, 1), "ignoreTopLevelFunctions", false));
  }

  narrow(given: File): On {
    const on = pinned(On.new().withStmts([StmtTag.Block]).funcs());
    if (this.ignoreTopLevelFunctions) return on.finish();
    return on.copy();
  }

  start(given: File): Pinned<StatementsState> | null {
    return StatementsState.default();
  }

  onStmt(block: Stmt, cx: Pinned<Cx<MaxStatements, Pinned<StatementsState>>>): void {
    // A `with` statement has the same tag.
    const block2 = block.asBlock();
    const len = block2 !== null ? block2.getLen(Stmt) : 0;
    if (len > 0) {
      const func = cx.state.enclosingFunctions.find({ kind: NodeKind.Stmt, value: block }, (given, parent) => nodeAsFunc(parent));
      if (func !== null) {
        const at = func.id;
        if (at >= cx.state.inBlocks.length) cx.state.inBlocks.resize(at + 1, 0);
        if (at < cx.state.inBlocks.length) cx.state.inBlocks.room[at] = (cx.state.inBlocks.room[at] + (len >>> 0)) >>> 0;
      }
    }
  }

  onFunc(func: Func, cx: Pinned<Cx<MaxStatements, Pinned<StatementsState>>>): void {
    if (!isFunctionWithBody(func)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // For oxlint, code inside a class isn't at the top level either.
    const isTopLevel =
      this.ignoreTopLevelFunctions &&
      cx.state.enclosed.find({ kind: NodeKind.Func, value: func }, (given: Node, it: Node): true | null => {
        return it.kind === NodeKind.Func || (isOxlint && it.kind === NodeKind.Class) ? true : null;
      }) === null;
    if (isTopLevel) cx.state.count++;
    const max = this.max;
    if (max === null) return;
    const at = func.id;
    const inBlocks = at < cx.state.inBlocks.length ? cx.state.inBlocks.room[at] : 0;
    const body = func.bodyStatements();
    // oxlint doesn't count directives.
    let directives: usize;
    if (isOxlint) {
      if (body !== null) {
        let count = 0;
        for (const stmt of body.each(Stmt)) {
          if (stmt.directive() === null) break;
          count++;
        }
        directives = count;
      } else {
        directives = 0;
      }
    } else {
      directives = 0;
    }
    const count = (body !== null ? body.getLen(Stmt) : 0) - directives + inBlocks;
    if (count <= max) return;
    if (isTopLevel) {
      cx.state.exceeding.push([func, count]);
      return;
    }
    MaxStatements.report(func, count, max, cx);
  }

  /** A single top-level function is assumed to be a module wrapper. */
  finish(cx: Pinned<Cx<MaxStatements, Pinned<StatementsState>>>): void {
    const max = this.max;
    if (max === null) return;
    // oxlint counts the functions that have too many statements instead.
    const count = cx.base.file.language.isOxlint ? cx.state.exceeding.length : cx.state.count;
    if (count === 1) return;
    const all = cx.state.exceeding.taken().all();
    for (const [func, count] of all) MaxStatements.report(func, count, max, cx);
  }
}

const EXCEED: Message = Message.new("exceed", "{{name}} has too many statements ({{count}}). Maximum allowed is {{max}}.");

export class StatementsState implements Value {
  constructor(
    /**
     * By the index of a function or static block: the total length of the `BlockStatement`s in it, not counting its
     * own body or anything in nested functions and static blocks.
     */
    readonly inBlocks: Inline<Pinned<Vec<u32>>>,
    /** The function or static block that contains a block. */
    readonly enclosingFunctions: Inline<Pinned<AncestorMemo<Func>>>,
    /** With `ignoreTopLevelFunctions`: how many functions aren't inside another function or static block. */
    public count: usize,
    /** The functions with too many statements, and how many each has. */
    readonly exceeding: Inline<Pinned<Vec<[Func, usize]>>>,
    /** Caches the nodes that are inside a function or static block. */
    readonly enclosed: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): StatementsState {
    return new StatementsState(
      this.inBlocks.moved(),
      this.enclosingFunctions.moved(),
      this.count,
      this.exceeding.moved(),
      this.enclosed.moved(),
    );
  }

  static default(): StatementsState {
    "use inline";
    return new StatementsState(
      /* inBlocks */ new Vec<u32>(),
      /* enclosingFunctions */ AncestorMemo.default(),
      /* count */ 0,
      /* exceeding */ new Vec<[Func, usize]>(),
      /* enclosed */ AncestorMemo.default(),
    );
  }
}
