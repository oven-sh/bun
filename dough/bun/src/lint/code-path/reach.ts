"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { pinned, vecOf } from "../../../rust/vec.ts";
import { subarray, u64, wrapU64 } from "dough";
import type { StackCheck } from "../../bun-core/util.ts";
import { FnBodyKind, type Func } from "../ast/decl.ts";
import type { Expr } from "../ast/expr.ts";
import { type List, body } from "../ast/index.ts";
import { nodeEq, nodeFile, nodeFromAstStmtStmt, nodeFromExprExpr, nodeFromStmtVarDecl } from "../ast/node.ts";
import { PatTag } from "../ast/pat.ts";
import { Case, Stmt, StmtKindTag, StmtTag, type VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../ast/walk.ts";
import {
  analyzerIsEndReachable,
  booleanValueIfSimpleConstant,
  hasCodePath,
  isBindingAReference,
  isBreakable,
  startsWithIdentifierReference,
} from "./analyzer.ts";
import { marksAdd, marksHas, marksIsAny, marksSet, newMarks } from "./matters.ts";
import type { File } from "../runner.ts";
import { isPropertyDefinition } from "../utils/ast-utils.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { ExprTag, FnKind, PropKind } from "../../sema/hir.ts";

/** Reachability results for a file. */
export class Reach implements Value {
  constructor(
    /** The unreachable statements. */
    public unreachable: Lasting<u64[]>,
    public hasUnreachable: boolean,
    /** The statements whose end is reachable. Not recorded where the full analysis was used. */
    public ends: Lasting<u64[]>,
    /** The loops that can start another iteration. */
    public repeating: Lasting<u64[]>,
    /** The cases whose end is reachable. */
    public caseEnds: Lasting<u64[]>,
    /** The functions whose end is reachable. */
    public fnEnds: Lasting<u64[]>,
    public isEndReachable: boolean,
    /** Initialized once for all functions. */
    readonly stack: StackCheck,
  ) {}

  moved(): Reach {
    return new Reach(
      this.unreachable,
      this.hasUnreachable,
      this.ends,
      this.repeating,
      this.caseEnds,
      this.fnEnds,
      this.isEndReachable,
      this.stack,
    );
  }

  static new(file: File): Reach {
    const reach = pinned(
      new Reach(
        /* unreachable */ newMarks(file.hir.stmts.length),
        /* hasUnreachable */ false,
        /* ends */ newMarks(file.hir.stmts.length),
        /* repeating */ newMarks(file.hir.stmts.length),
        /* caseEnds */ newMarks(file.hir.cases.length),
        /* fnEnds */ newMarks(file.hir.fns.length),
        /* isEndReachable */ true,
        init(),
      ),
    );
    reach.isEndReachable = isEndReachable({ kind: NodeKind.File, value: file }, reach);
    file.everyFunc(func => {
      if (func.hasBody() && isEndReachable({ kind: NodeKind.Func, value: func }, reach)) {
        const ref = new Ref<Lasting<u64[]>>(reach.fnEnds);
        marksAdd(ref, func.id);
        reach.fnEnds = ref.value;
        return;
      }
    });
    reach.hasUnreachable = marksIsAny(reach.unreachable);
    return reach.moved();
  }

  isReachable(this: Pinned<Reach>, stmt: Stmt): boolean {
    return !marksHas(this.unreachable, stmt.id);
  }

  isKnownToComplete(this: Pinned<Reach>, stmt: Stmt): boolean {
    return marksHas(this.ends, stmt.id);
  }

  isRepeating(this: Pinned<Reach>, stmt: Stmt): boolean {
    return marksHas(this.repeating, stmt.id);
  }

  isCaseEndReachable(this: Pinned<Reach>, case_: Case): boolean {
    return marksHas(this.caseEnds, case_.id);
  }

  isFnEndReachable(this: Pinned<Reach>, func: Func): boolean {
    return marksHas(this.fnEnds, func.id);
  }

  /** Records a result from the full analysis. */
  setStatement(this: Pinned<Reach>, stmt: Stmt, isReachable: boolean): void {
    this.unreachable = marksSet(this.unreachable, stmt.id, !isReachable);
    this.ends = marksSet(this.ends, stmt.id, false);
    this.repeating = marksSet(this.repeating, stmt.id, false);
  }

  /** Records a result from the full analysis. Call it after `Reach.setStatement`. */
  setRepeating(this: Pinned<Reach>, stmt: Stmt): void {
    const ref = new Ref<Lasting<u64[]>>(this.repeating);
    marksAdd(ref, stmt.id);
    this.repeating = ref.value;
  }

  /** Records a result from the full analysis. */
  setCaseEnd(this: Pinned<Reach>, case_: Case, isReachable: boolean): void {
    this.caseEnds = marksSet(this.caseEnds, case_.id, isReachable);
  }
}

/**
 * True if the end of `root`'s code path is reachable. `root` is a function or the file. Fills in
 * `reach` for that code path's statements and cases.
 */
export function isEndReachable(root: Node, reach: Pinned<Reach> | null): boolean {
  let statements: List<Stmt>;
  if (root.kind === NodeKind.File) {
    const file = root.value;
    statements = body(file);
  } else if (root.kind === NodeKind.Func) {
    const func = root.value;
    const funcBody = func.body();
    if (funcBody.kind === FnBodyKind.Block) statements = funcBody.value;
    else return true;
  } else {
    return true;
  }
  const stack = reach !== null ? reach.stack : init();
  const rootFile = nodeFile(root);
  const reach2 = reach;
  const isGenerator = root.kind === NodeKind.Func && root.value.isGenerator();
  const quick = pinned(
    new Quick(
      rootFile,
      reach2,
      /* head */ 1n,
      /* rest */ 0n,
      /* count */ 1,
      /* tries */ new Records<Try>(),
      /* targets */ new Records<Jumps>(),
      /* label */ null,
      stack,
      isGenerator,
      /* hasGivenUp */ false,
    ),
  );
  quick.statements(statements);
  if (!quick.hasGivenUp) return quick.head !== 0n;
  return analyzerIsEndReachable(root, reach);
}

const enum Position {
  Try,
  Catch,
  Finally,
}

/**
 * ESLint's `TryContext`. A fork context is `null` if it's empty, otherwise the result of its
 * `makeNext(0, -1)`.
 */
class Try implements Value {
  constructor(
    public hasFinalizer: boolean,
    public position: Position,
    public count: u32,
    public returned: u64 | null,
    public thrown: u64 | null,
  ) {}

  moved(): Try {
    return new Try(this.hasFinalizer, this.position, this.count, this.returned, this.thrown);
  }

  become(this: Pinned<Try>, other: Try): void {
    this.hasFinalizer = other.hasFinalizer;
    this.position = other.position;
    this.count = other.count;
    this.returned = other.returned;
    this.thrown = other.thrown;
  }
}

const enum Target {
  /** A labeled statement that's neither a loop nor a `switch`. */
  Label,
  Switch,
  /** A loop whose `continueDestSegments` are known when its body starts. */
  Loop,
  ForInOf,
  DoWhile,
}

/** ESLint's `BreakContext`, plus the `LoopContext` for a loop. */
class Jumps implements Value {
  constructor(
    public target: Target,
    public label: SemaAtom | null,
    public count: u32,
    /** `brokenForkContext` */
    public broken: u64,
    /** `continueForkContext` */
    public continued: u64,
    /** `continueDestSegments` */
    public continueDest: u64,
    /** True if a `continue` jumps back to `continueDest`. */
    public isRepeating: boolean,
  ) {}

  moved(): Jumps {
    return new Jumps(this.target, this.label, this.count, this.broken, this.continued, this.continueDest, this.isRepeating);
  }

  become(this: Pinned<Jumps>, other: Jumps): void {
    this.target = other.target;
    this.label = other.label;
    this.count = other.count;
    this.broken = other.broken;
    this.continued = other.continued;
    this.continueDest = other.continueDest;
    this.isRepeating = other.isRepeating;
  }
}

/** ESLint's `CodePathState`, with one bit in place of each segment. */
class Quick implements Value {
  constructor(
    readonly file: File,
    public reach: Pinned<Reach> | null,
    /** `forkContext.head`: one bit for each of the `count` parallel routes. */
    public head: u64,
    /** The other entries of `forkContext`, merged. It's only nonzero in a `catch` block. */
    public rest: u64,
    /** `forkContext.count` */
    public count: u32,
    readonly tries: Inline<Pinned<Records<Try>>>,
    readonly targets: Inline<Pinned<Records<Jumps>>>,
    /** The label of the statement that's about to be entered. */
    public label: SemaAtom | null,
    readonly stack: StackCheck,
    readonly isGenerator: boolean,
    public hasGivenUp: boolean,
  ) {}

  statements(this: Pinned<Quick>, statements: List<Stmt>): void {
    const ids = statements.listedIds();
    if (ids !== null) {
      for (const id of ids) this.statementOfList(Stmt.fromRaw(this.file, id));
      return;
    }
    for (const stmt of statements.each(Stmt)) this.statementOfList(stmt);
  }

  statementOfList(this: Pinned<Quick>, stmt: Stmt): void {
    // Most statements contain no other statement and don't jump anywhere, and whether they may
    // throw only matters in a `try` statement.
    let isPlain2 = this.tries.length === 0;
    if (isPlain2) {
      const tag = stmt.tag();
      let holds: boolean;
      switch (tag) {
        case StmtTag.Block:
        case StmtTag.Module:
        case StmtTag.Return:
        case StmtTag.Throw:
        case StmtTag.Break:
        case StmtTag.Continue:
        case StmtTag.If:
        case StmtTag.Labeled:
        case StmtTag.While:
        case StmtTag.DoWhile:
        case StmtTag.For:
        case StmtTag.ForIn:
        case StmtTag.ForOf:
        case StmtTag.Switch:
        case StmtTag.Try:
          holds = true;
          break;
        default:
          holds = false;
      }
      isPlain2 = !holds;
    }
    if (isPlain2) {
      this.plainStatement(stmt);
      return;
    }
    this.statement(stmt);
  }

  /** What `statement` does for a statement that doesn't change the state. */
  plainStatement(this: Pinned<Quick>, stmt: Stmt): void {
    const reach = this.reach;
    if (reach !== null && !this.hasGivenUp) {
      if (this.head === 0n) {
        const ref = new Ref<Lasting<u64[]>>(reach.unreachable);
        marksAdd(ref, stmt.id);
        reach.unreachable = ref.value;
      } else {
        const ref = new Ref<Lasting<u64[]>>(reach.ends);
        marksAdd(ref, stmt.id);
        reach.ends = ref.value;
      }
    }
  }

  enter(this: Pinned<Quick>, stmt: Stmt): void {
    if (this.head === 0n) {
      const reach = this.reach;
      if (reach !== null) {
        const ref = new Ref<Lasting<u64[]>>(reach.unreachable);
        marksAdd(ref, stmt.id);
        reach.unreachable = ref.value;
      }
    }
  }

  /** Handles the statement in a `for` head. */
  headOfFor(this: Pinned<Quick>, stmt: Stmt): void {
    if (!stmt.isWrapper()) this.enter(stmt);
    this.mayThrow(nodeFromAstStmtStmt(stmt));
  }

  statement(this: Pinned<Quick>, stmt: Stmt): void {
    if (this.hasGivenUp) return;
    this.enter(stmt);
    // Leave the rest to the full analysis, which doesn't recurse.
    if (!isSafeToRecurse(this.stack)) this.hasGivenUp = true;
    const label = this.label;
    this.label = null as u32 | null;
    const kind = stmt.kind();
    matched: {
      let left: Stmt;
      let expr: Expr;
      let body: Stmt;
      switch (kind.kind) {
        case StmtKindTag.Empty:
        case StmtKindTag.Debugger:
          break matched;
        case StmtKindTag.Expr:
          this.mayThrow(nodeFromExprExpr(kind.value));
          break matched;
        case StmtKindTag.Block: {
          const statements = kind.value;
          this.statements(statements);
          break matched;
        }
        case StmtKindTag.Module: {
          const module = kind.value;
          this.statements(module.innermost().body());
          break matched;
        }
        case StmtKindTag.Return:
          this.mayThrowIfAny(kind.value);
          this.makeReturn();
          break matched;
        case StmtKindTag.Throw:
          this.mayThrow(nodeFromExprExpr(kind.value));
          this.makeThrow();
          break matched;
        case StmtKindTag.Break: {
          const label = kind.value;
          this.makeBreak(label !== null ? label.atom : null);
          break matched;
        }
        case StmtKindTag.Continue: {
          const label = kind.value;
          this.makeContinue(label !== null ? label.atom : null);
          break matched;
        }
        case StmtKindTag.If: {
          const { test, yes } = kind;
          const no = kind.no;
          this.mayThrow(nodeFromExprExpr(test));
          const afterTest = this.head;
          this.statement(yes);
          const afterYes = this.head;
          this.head = afterTest;
          if (no !== null) this.statement(no);
          this.head |= afterYes;
          break matched;
        }
        case StmtKindTag.Labeled: {
          const { label, body } = kind;
          if (isBreakable(body)) {
            this.label = label.atom;
            this.statement(body);
          } else {
            this.push(Target.Label, label.atom);
            this.statement(body);
            const more = pinned(this.pop()).broken;
            this.head |= more;
          }
          break matched;
        }
        case StmtKindTag.With: {
          const { object, body } = kind;
          this.mayThrow(nodeFromExprExpr(object));
          this.statement(body);
          break matched;
        }
        case StmtKindTag.While: {
          const { test, body } = kind;
          this.push(Target.Loop, label);
          // `makeWhileTest` calls `makeNext` over all the entries.
          this.addRest();
          this.setContinueDest();
          this.mayThrow(nodeFromExprExpr(test));
          const afterTest = this.head;
          this.statement(body);
          this.head = pinned(this.popLoop(stmt, this.head, afterTest)).broken;
          if (booleanValueIfSimpleConstant(test) !== true) this.head |= afterTest;
          break matched;
        }
        case StmtKindTag.DoWhile: {
          const { body, test } = kind;
          this.push(Target.DoWhile, label);
          const entry = this.head;
          this.statement(body);
          this.head |= this.targets.length > 0 ? this.targets.room[this.targets.length - 1].continued : 0n;
          const jumps = pinned(this.popLoop(stmt, this.head, entry));
          this.mayThrow(nodeFromExprExpr(test));
          if (booleanValueIfSimpleConstant(test) === true) this.head = 0n;
          this.head |= jumps.broken;
          break matched;
        }
        case StmtKindTag.For: {
          const init = kind.init;
          const test = kind.test;
          const update = kind.update;
          const body = kind.body;
          this.push(Target.Loop, label);
          if (init !== null) this.headOfFor(init);
          this.mayThrowIfAny(test);
          this.mayThrowIfAny(update);
          const beforeBody = this.head;
          this.setContinueDest();
          this.statement(body);
          this.head = pinned(this.popLoop(stmt, this.head, beforeBody)).broken;
          if (test !== null && booleanValueIfSimpleConstant(test) !== true) this.head |= beforeBody;
          break matched;
        }
        case StmtKindTag.ForIn: {
          const { left: left2, expr: expr2, body: body2 } = kind;
          left = left2;
          expr = expr2;
          body = body2;
          break;
        }
        case StmtKindTag.ForOf: {
          const { left: left2, expr: expr2, body: body2 } = kind;
          left = left2;
          expr = expr2;
          body = body2;
          break;
        }
        case StmtKindTag.Switch:
          this.switch(kind.expr, kind.cases, label);
          break matched;
        case StmtKindTag.Try: {
          const block = kind.block;
          const param = kind.param;
          const handler = kind.handler;
          const finalizer = kind.finalizer;
          this.tryStatement(block, param, handler, finalizer);
          break matched;
        }
        default:
          this.mayThrow(nodeFromAstStmtStmt(stmt));
          break matched;
      }
      this.push(Target.ForInOf, label);
      this.setContinueDest();
      this.headOfFor(left);
      this.mayThrow(nodeFromExprExpr(expr));
      const beforeBody = this.head;
      // If the body is a `continue`, the rule mistakes the loop back from the right side
      // for one from the body.
      if (body.tag() === StmtTag.Continue) {
        const last = this.targets.length - 1;
        if (this.targets.length > 0) {
          const jumps = this.targets.room[last];
          jumps.isRepeating ||= (beforeBody & jumps.continueDest) !== 0n;
        }
      }
      this.statement(body);
      const more: u64 = beforeBody | pinned(this.popLoop(stmt, this.head, beforeBody)).broken;
      this.head |= more;
    }
    if (this.head !== 0n) {
      const reach = this.reach;
      if (reach !== null) {
        const ref = new Ref<Lasting<u64[]>>(reach.ends);
        marksAdd(ref, stmt.id);
        reach.ends = ref.value;
      }
    }
  }

  push(this: Pinned<Quick>, target: Target, label: SemaAtom | null): void {
    "use inline";
    this.targets.push(
      new Jumps(target, label, this.count, /* broken */ 0n, /* continued */ 0n, /* continueDest */ 0n, /* isRepeating */ false),
    );
  }

  /** The segments just created are the ones the loop jumps back to. */
  setContinueDest(this: Pinned<Quick>): void {
    "use inline";
    const last = this.targets.length - 1;
    if (this.targets.length > 0) {
      const jumps = this.targets.room[last];
      jumps.continueDest = this.head;
    }
  }

  /** Leaves a loop whose end, `from`, jumps back to `to`. */
  popLoop(this: Pinned<Quick>, stmt: Stmt, from: u64, to: u64): Jumps {
    const jumps = pinned(this.pop());
    if (jumps.isRepeating || (from & to) !== 0n) {
      const reach = this.reach;
      if (reach !== null) {
        const ref = new Ref<Lasting<u64[]>>(reach.repeating);
        marksAdd(ref, stmt.id);
        reach.repeating = ref.value;
      }
    }
    return jumps.moved();
  }

  pop(this: Pinned<Quick>): Jumps {
    "use inline";
    const jumps: Pinned<Jumps> | null = this.targets.length > 0 ? this.targets.pop() : null;
    return (
      jumps ??
      pinned(
        new Jumps(
          Target.Label,
          /* label */ null,
          /* count */ 1,
          /* broken */ 0n,
          /* continued */ 0n,
          /* continueDest */ 0n,
          /* isRepeating */ false,
        ),
      )
    ).moved();
  }

  makeBreak(this: Pinned<Quick>, label: SemaAtom | null): void {
    const all = this.targets.all();
    let jumps: Pinned<Jumps> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      if (label !== null ? it.label === label : it.target !== Target.Label) {
        jumps = it;
        break;
      }
    }
    if (jumps !== null) jumps.broken |= merge(this.head, this.count, jumps.count);
    this.head = 0n;
  }

  makeContinue(this: Pinned<Quick>, label: SemaAtom | null): void {
    let left = this.targets.all();
    let jumps: Pinned<Jumps> | null;
    if (label !== null) {
      let found: Pinned<Jumps> | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 0, left2.length - 1);
        const it = left2[left2.length - 1];
        const target = it.target;
        if (!!(target === Target.Label || target === Target.Switch)) continue;
        if (it.label === label) {
          found = it;
          break;
        }
      }
      jumps = found;
    } else {
      let found: Pinned<Jumps> | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 0, left2.length - 1);
        const it = left2[left2.length - 1];
        const target = it.target;
        if (!!(target === Target.Label || target === Target.Switch)) continue;
        found = it;
        break;
      }
      jumps = found;
    }
    if (jumps !== null) {
      const routes = merge(this.head, this.count, jumps.count);
      // `makeLooped` connects as many routes as both have.
      jumps.isRepeating ||= (this.head & jumps.continueDest) !== 0n;
      const target = jumps.target;
      if (target === Target.ForInOf) jumps.broken |= routes;
      else if (target === Target.DoWhile) jumps.continued |= routes;
    }
    this.head = 0n;
  }

  /** `getReturnContext(this).returnedForkContext.add(routes)` */
  addReturned(this: Pinned<Quick>, routes: u64, count: u32): void {
    const all = this.tries.all();
    let context: Pinned<Try> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      if (it.hasFinalizer && it.position !== Position.Finally) {
        context = it;
        break;
      }
    }
    if (context !== null) context.returned = add(context.returned, merge(routes, count, context.count));
  }

  /** `getThrowContext` */
  throwContext(this: Pinned<Quick>): Pinned<Try> | null {
    const all = this.tries.all();
    let found: Pinned<Try> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      if (it.position === Position.Try || (it.hasFinalizer && (it.position as Position) === Position.Catch)) {
        found = it;
        break;
      }
    }
    return found;
  }

  addThrown(this: Pinned<Quick>, routes: u64, count: u32): void {
    const context = this.throwContext();
    if (context !== null) context.thrown = add(context.thrown, merge(routes, count, context.count));
  }

  makeReturn(this: Pinned<Quick>): void {
    "use inline";
    if (this.head !== 0n) {
      this.addReturned(this.head, this.count);
      this.head = 0n;
    }
  }

  makeThrow(this: Pinned<Quick>): void {
    "use inline";
    if (this.head !== 0n) {
      this.addThrown(this.head, this.count);
      this.head = 0n;
    }
  }

  /**
   * In a `catch` block, ESLint also connects the end of the `try` block to a `while` loop and to
   * the first `case` of a `switch`. That can make code reachable that isn't reachable from what
   * precedes it. In that case a statement's end being reachable doesn't mean there's a path from
   * its start, which is what `Reach.isKnownToComplete` promises, so this gives up.
   */
  addRest(this: Pinned<Quick>): void {
    "use inline";
    if ((this.rest & wrapU64(~this.head)) !== 0n && this.reach !== null) this.hasGivenUp = true;
    this.head |= this.rest;
  }

  switch(this: Pinned<Quick>, expr: Expr, cases: List<Case>, label: SemaAtom | null): void {
    this.mayThrow(nodeFromExprExpr(expr));
    this.push(Target.Switch, label);
    const found = cases.some(Case, case2 => !case2.isDefault());
    const { head: tests, rest } = this;
    if (found) this.addRest();
    let endOfPrevious = rest;
    let hasDefaultBody: boolean = false;
    let foundEmptyDefault: boolean = false;
    let lastIsDefault: boolean = false;
    for (const case_ of cases.each(Case)) {
      const body = case_.body();
      if (found) {
        this.head = tests;
        this.mayThrowIfAny(case_.test());
        // `makeSwitchCaseBody`
        this.head = tests | endOfPrevious;
        this.rest = 0n;
        const isDefault = case_.isDefault();
        const isEmpty = body.isEmpty(Stmt);
        if (isDefault && isEmpty) {
          foundEmptyDefault = true;
        } else if (isDefault && !isEmpty) {
          hasDefaultBody = true;
        } else if (!isDefault && !isEmpty && foundEmptyDefault) {
          foundEmptyDefault = false;
          hasDefaultBody = true;
        }
        lastIsDefault = case_.isDefault();
      }
      this.statements(body);
      endOfPrevious = this.head;
      // No event is emitted for the start of an empty case's body.
      const current = found && body.isEmpty(Stmt) ? tests : this.head;
      if (current !== 0n) {
        const reach = this.reach;
        if (reach !== null) {
          const ref = new Ref<Lasting<u64[]>>(reach.caseEnds);
          marksAdd(ref, case_.id);
          reach.caseEnds = ref.value;
        }
      }
    }
    this.rest = rest;
    // `popSwitchContext`
    const more = pinned(this.pop()).broken;
    this.head |= more;
    if (found && !lastIsDefault && !hasDefaultBody) this.head |= tests;
  }

  tryStatement(this: Pinned<Quick>, block: Stmt, param: VarDecl | null, handler: Stmt | null, finalizer: Stmt | null): void {
    // A `yield` can exit through a `return` or a `throw`, and it's inside an expression, which
    // this doesn't look at.
    if (this.isGenerator) {
      this.hasGivenUp = true;
      return;
    }
    this.tries.push(new Try(finalizer !== null, Position.Try, this.count, /* returned */ null, /* thrown */ null));
    this.statement(block);
    const rest = this.rest;
    const last = this.tries.length - 1;
    if (handler !== null && this.tries.length > 0) {
      const context = this.tries.room[last];
      // `makeCatchBlock`
      context.position = Position.Catch;
      this.rest = this.head;
      const old = context.thrown;
      context.thrown = null;
      this.head |= old ?? 0n;
      if (param !== null) this.mayThrow(nodeFromStmtVarDecl(param));
      this.statement(handler);
    }
    const headOfLeaving = this.head;
    if (handler !== null) {
      // `popForkContext`
      this.head |= this.rest;
      this.rest = rest;
    }
    const last2 = this.tries.length - 1;
    if (this.tries.length === 0) return;
    const context = this.tries.room[last2];
    if (finalizer === null) {
      this.tries.length > 0 ? pinned(this.tries.pop()) : null;
      return;
    }
    // `makeFinallyBlock`
    context.position = Position.Finally;
    const { returned, thrown } = context;
    if (returned === null && thrown === null) {
      this.statement(finalizer);
      this.tries.length > 0 ? pinned(this.tries.pop()) : null;
      return;
    }
    const count = this.count;
    if (Math.imul(2, count) >>> 0 > 64) {
      this.hasGivenUp = true;
      return;
    }
    const leaving: u64 = headOfLeaving | (returned ?? 0n) | (thrown ?? 0n);
    this.head |= wrapU64(leaving << u64(count));
    this.count = Math.imul(2, count) >>> 0;
    this.rest = 0n;
    this.statement(finalizer);
    // `popTryContext`
    this.tries.length > 0 ? pinned(this.tries.pop()) : null;
    const leaving2: u64 = this.head >> u64(count);
    this.head &= wrapU64(wrapU64(1n << u64(count)) - 1n);
    this.count = count;
    this.rest = rest;
    if (returned !== null) this.addReturned(leaving2, count);
    if (thrown !== null) this.addThrown(leaving2, count);
  }

  mayThrowIfAny(this: Pinned<Quick>, e: Expr | null): void {
    "use inline";
    if (e !== null) this.mayThrow(nodeFromExprExpr(e));
  }

  /** `makeFirstThrowablePathInTryOrCatchBlock`, if something in `node` may throw. */
  mayThrow(this: Pinned<Quick>, node: Node): void {
    "use inline";
    if (this.tries.length !== 0 && this.head !== 0n) this.lookForFirstThrowable(node);
  }

  lookForFirstThrowable(this: Pinned<Quick>, node: Node): void {
    const { head, count } = this;
    const context = this.throwContext();
    if (!(context !== null && context.thrown === null)) return;
    const throwable = hasThrowable(node);
    if (throwable !== null && throwable) {
      context.thrown = merge(head, count, context.count);
      return;
    }
    if (throwable !== null && !throwable) return;
    this.hasGivenUp = true;
  }
}

/** `mergeExtraSegments`: merges the two halves of `routes` until only `to` routes remain. */
function merge(routes: u64, from: u32, to: u32): u64 {
  "use inline";
  while (from > to) {
    from = Math.trunc(from / 2);
    routes = (routes | (routes >> u64(from))) & wrapU64(wrapU64(1n << u64(from)) - 1n);
  }
  return routes;
}

/** `forkContext.add(routes)` */
function add(context: u64 | null, routes: u64): u64 | null {
  "use inline";
  context = (context ?? 0n) | routes;
  return context;
}

/**
 * Returns whether ESLint considers some node in `root` able to throw, ignoring anything that has
 * its own code path. `null` if that depends on more than this checks.
 */
function hasThrowable(root: Node): boolean | null {
  const todo = pinned(vecOf([root]));
  let isSure: boolean = true;
  while (todo.length > 0) {
    const node = todo.pop();
    if (startsWithIdentifierReference(node)) return true;
    switch (node.kind) {
      case NodeKind.Expr: {
        const e = node.value;
        switch (e.tag()) {
          case ExprTag.Call:
          case ExprTag.New:
          case ExprTag.Index:
          case ExprTag.ImportCall:
          case ExprTag.NewTarget:
          case ExprTag.ImportMeta:
          case ExprTag.AsConst:
            return true;
          case ExprTag.Dot:
            if (e.isJsxTagName()) continue;
            return true;
          case ExprTag.Ident: {
            if (e.isJsxTagName()) continue;
            // It can't throw in an `ArrayPattern` or a `RestElement`, which look like literals
            // here.
            const parent = e.parent();
            done: {
              if (parent.kind === NodeKind.Expr) {
                const parent2 = parent.value;
                const tag = parent2.tag();
                if (tag === ExprTag.Array || tag === ExprTag.Spread) {
                  isSure = false;
                  break done;
                }
              }
              if (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Spread) isSure = false;
              else return true;
            }
            break;
          }
          case ExprTag.Fn:
            continue;
          case ExprTag.Yield:
            isSure = false;
            break;
        }
        break;
      }
      case NodeKind.Pat: {
        const pat = node.value;
        if (pat.tag() === PatTag.Ident && isBindingAReference(pat)) return true;
        break;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (hasCodePath(func) || func.kind() === FnKind.StaticBlock) continue;
        break;
      }
      case NodeKind.Member: {
        const member = node.value;
        if (isPropertyDefinition(member)) {
          const memberInit = member.init();
          const init: Node | null = memberInit !== null ? { kind: NodeKind.Expr, value: memberInit } : null;
          nodeForEachChild(node, child => {
            if (!(init !== null && nodeEq(init, child))) {
              todo.push(child);
              return;
            }
          });
          continue;
        }
        break;
      }
    }
    nodeForEachChild(node, child => {
      todo.push(child);
    });
  }
  return isSure ? false : null;
}
