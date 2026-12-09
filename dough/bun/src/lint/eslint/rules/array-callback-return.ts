"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { mappedList, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span, type SpannedPackedNode, type SpannedSpan } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  asFunction_AstNodeNode,
  getFunctionHeadLoc,
  getFunctionNameWithKind,
  getPrecedence,
  getStaticPropertyName,
  isArrayFromAsyncMethod,
  isArrayFromMethod,
  isCallee,
  isParenthesised,
} from "../../utils/ast-utils.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, EMPTY_ID_LIST, ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce `return` statements in callbacks of array methods. */
export class ArrayCallbackReturn implements Value {
  constructor(
    readonly allowImplicit: boolean,
    readonly checkForEach: boolean,
    readonly allowVoid: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("array-callback-return", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static report<U extends SpannedSpan & SpannedPackedNode>(
    cx: Pinned<Cx<ArrayCallbackReturn, Pinned<State>>>,
    at: U,
    message: Message,
    func: Func,
    arrayMethodName: string,
  ): Report {
    return cx
      .report(at, message)
      .data<Pinned<Buf>>("name", getFunctionNameWithKind(func))
      .data("arrayMethodName", fullMethodName(arrayMethodName));
  }

  /**
   * oxlint reports a callback once: at its body, or at its head if it ends with an `if` without `else` or a `switch`
   * without `default`.
   */
  checkAsOxlint(func: Func, given: [string, Expr], cx: Pinned<Cx<ArrayCallbackReturn, Pinned<State>>>): void {
    const [method, callee] = given;
    const funcBody = func.body();
    if (funcBody.kind !== FnBodyKind.Block) return;
    const body = funcBody.value;
    // An `async` function always returns something, unless its body is empty.
    if (func.isAsync() && (!body.isEmpty(Stmt) || this.allowImplicit)) return;
    const last = body.last(Stmt);
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    let returns: Lasting<Stmt[]> = mappedList<u32, Stmt>(ids, item => Stmt.new(file, item)).all();
    const stmtTag = last !== null ? last.tag() : null;
    const isEndReachable = !(stmtTag !== null && (stmtTag === StmtTag.Return || stmtTag === StmtTag.Throw)) && func.isEndReachable();
    if (!isEndReachable) {
      if (this.allowImplicit) return;
      let found: boolean = false;
      for (;;) {
        const left = returns;
        if (left.length === 0) break;
        returns = subarray(left, 1);
        const it = left[0];
        const return2 = it.asReturn();
        if (return2 !== undefined && return2 === null) {
          found = true;
          break;
        }
      }
      if (!found) return;
    }
    const stmtKind = last !== null ? last.kind() : null;
    let message: Message;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Switch && !stmtKind.cases.some(Case, case2 => case2.isDefault())) {
      message = MAY_FALL_THROUGH_SWITCH;
    } else {
      if (stmtKind !== null && stmtKind.kind === StmtKindTag.If && stmtKind.no === null) message = MAY_REACH_END_OF_IF;
      else message = EXPECTED_INSIDE;
    }
    const canRunPastTheLast = message.id !== EXPECTED_INSIDE.id;
    const start = func.estreeSpan().start;
    let reportSpan: Span | null;
    if (canRunPastTheLast && func.isArrow()) {
      reportSpan = func.arrowSpan();
    } else if (canRunPastTheLast) {
      const paramsSpan = func.paramsSpan();
      reportSpan = paramsSpan !== null ? Span.new(start, paramsSpan.start) : null;
    } else {
      reportSpan = func.bodySpan();
    }
    if (reportSpan !== null) {
      // The end of oxlint's `help`.
      const valueRequirement = this.allowImplicit ? "" : "\nReturn a value on each path (or enable `allowImplicit` to allow `return;`).";
      const note = this.allowImplicit
        ? "With `allowImplicit`, callbacks that don't explicitly return a value are considered to return `undefined`."
        : "";
      const gone = pinned(
        ArrayCallbackReturn.report(cx, reportSpan, message, func, method)
          .data("value_requirement", valueRequirement)
          .labelsWith(it => {
            it.note = { kind: CowKind.Borrowed, value: note } as Cow<string, string>;
            const called = methodLabelSpan(callee, method);
            if (canRunPastTheLast && last !== null && called !== null) {
              it.push(last, "This path may reach the end of the callback.");
              it.push_2(called, `"${fullMethodName(method)}" is called here.`);
              return;
            }
          }),
      );
      gone.drop();
    }
  }

  /** Reports a value returned on any path. `callee` is the `a.forEach`. */
  checkForEachCallback(func: Func, callee: Expr, cx: Pinned<Cx<ArrayCallbackReturn, Pinned<State>>>): void {
    // oxlint reports a callback once, at the method's name.
    const labelSpan = methodLabelSpan(callee, "forEach");
    const oxlintSpan = labelSpan !== null && cx.base.file.language.isOxlint ? labelSpan : null;
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const statement = Stmt.new(file, id);
      const argument = statement.asReturn();
      if (!(argument !== undefined && argument !== null)) continue;
      if (this.allowVoid && isExpressionVoid(argument)) continue;
      const reportSpan = oxlintSpan ?? statement.span();
      let report: Pinned<Report> = ArrayCallbackReturn.report(cx, reportSpan, EXPECTED_NO_RETURN_VALUE, func, "forEach").labelsWith(
        labels => {
          labels.first('"Array.prototype.forEach" is called here.');
          labels.push(argument.outerSpan(), this.allowVoid ? "Prepend `void` to the expression." : "This returned value is ignored.");
        },
      );
      let reportLives = true;
      try {
        if (this.allowVoid && oxlintSpan !== null) {
          reportLives = false;
          const next = pinned(report.helpString(EXPECTED_VOID));
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
        if (this.allowVoid) {
          const start = statement.span().start;
          const keyword = Span.new(start, (start + ("return".length >>> 0)) >>> 0);
          reportLives = false;
          report.suggest(PREPEND_VOID, fixer => voidPrependFixer(fixer, argument, keyword, true)).drop();
        }
        if (oxlintSpan !== null) return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const funcBody = func.body();
    if (funcBody.kind !== FnBodyKind.Expr) return;
    const body = funcBody.value;
    if (this.allowVoid && isExpressionVoid(body)) return;
    const head = oxlintSpan ?? getFunctionHeadLoc(func);
    let report: Pinned<Report> = ArrayCallbackReturn.report(cx, head, EXPECTED_NO_RETURN_VALUE, func, "forEach")
      .labelsWith(labels => {
        labels.first('"Array.prototype.forEach" is called here.');
        labels.push(body.outerSpan(), this.allowVoid ? "Prepend `void` to the expression." : "This returned value is ignored.");
      })
      .suggest(WRAP_BRACES, fixer => curlyWrapFixer(fixer, func));
    let reportLives = true;
    try {
      if (this.allowVoid && oxlintSpan !== null) {
        reportLives = false;
        const next = pinned(report.helpString(EXPECTED_VOID));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      if (this.allowVoid) {
        reportLives = false;
        const gone = pinned(
          report.suggest(PREPEND_VOID, (fixer): [Pinned<Fix>, Pinned<Fix>] | null => {
            const returnOrArrow = func.arrowSpan();
            if (returnOrArrow === null) return null;
            return voidPrependFixer(fixer, body, returnOrArrow, false);
          }),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): ArrayCallbackReturn {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new ArrayCallbackReturn(
      objectBoolOr(options2, "allowImplicit", false),
      objectBoolOr(options2, "checkForEach", false),
      objectBoolOr(options2, "allowVoid", false),
    );
  }

  start(file: File): Pinned<State> | null {
    if (!file.hasExprs([ExprTag.Call])) return null;
    return State.default();
  }

  onFunc(func: Func, cx: Pinned<Cx<ArrayCallbackReturn, Pinned<State>>>): void {
    "use inline";
    // Without a block body, only a `forEach` callback can be wrong.
    const kind = func.kind();
    if ((kind === FnKind.Expr || kind === FnKind.Arrow) && (this.checkForEach || func.body().kind === FnBodyKind.Block)) {
      this.check(func, cx);
    }
  }

  check(func: Func, cx: Pinned<Cx<ArrayCallbackReturn, Pinned<State>>>): void {
    "use noinline";
    const arrayMethodName = getArrayMethodName(func, cx.state);
    if (arrayMethodName === null) return;
    const [method, callee] = arrayMethodName;
    if (method === "forEach") {
      if (this.checkForEach) this.checkForEachCallback(func, callee, cx);
      return;
    }
    if (cx.base.file.language.isOxlint) {
      this.checkAsOxlint(func, [method, callee], cx);
      return;
    }
    let hasReturn: boolean = false;
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const statement = Stmt.new(file, id);
      hasReturn = true;
      if (!this.allowImplicit) {
        const statementReturn = statement.asReturn();
        if (statementReturn !== undefined && statementReturn === null) {
          ArrayCallbackReturn.report(cx, statement, EXPECTED_RETURN_VALUE, func, method).drop();
        }
      }
    }
    // If the end is reachable, there are paths which do not return or throw.
    const funcBody = func.body();
    if (funcBody.kind !== FnBodyKind.Block) return;
    const body = funcBody.value;
    const stmt = body.last(Stmt);
    const stmtTag = stmt !== null ? stmt.tag() : null;
    const endsWithJump = stmtTag !== null && (stmtTag === StmtTag.Return || stmtTag === StmtTag.Throw);
    if (!endsWithJump && func.isEndReachable()) {
      const message = hasReturn ? EXPECTED_AT_END : EXPECTED_INSIDE;
      ArrayCallbackReturn.report(cx, getFunctionHeadLoc(func), message, func, method).drop();
    }
  }
}

/** oxlint's messages for a last statement that's a `switch` without `default`, or an `if` without `else`. */
const MAY_FALL_THROUGH_SWITCH: Message = Message.new(
  "mayFallThroughSwitch",
  'Callback for array method "{{arrayMethodName}}" may fall through a `switch` without returning',
);

const MAY_REACH_END_OF_IF: Message = Message.new(
  "mayReachEndOfIf",
  'Callback for array method "{{arrayMethodName}}" may reach the end of an `if` without returning',
);

const EXPECTED_AT_END: Message = Message.new(
  "expectedAtEnd",
  "{{arrayMethodName}}() expects a value to be returned at the end of {{name}}.",
);

const EXPECTED_INSIDE: Message = Message.new("expectedInside", "{{arrayMethodName}}() expects a return value from {{name}}.");

const EXPECTED_RETURN_VALUE: Message = Message.new("expectedReturnValue", "{{arrayMethodName}}() expects a return value from {{name}}.");

const EXPECTED_NO_RETURN_VALUE: Message = Message.new(
  "expectedNoReturnValue",
  "{{arrayMethodName}}() expects no useless return value from {{name}}.",
);

/** oxlint's `help` with `allowVoid`. */
const EXPECTED_VOID: string = "Expected the return expression to be started with `void`";

const WRAP_BRACES: Message = Message.new("wrapBraces", "Wrap the expression in `{}`.");

const PREPEND_VOID: Message = Message.new("prependVoid", "Prepend `void` to the expression.");

const TARGET_METHODS: Lasting<string[]> = [
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "reduceRight",
  "some",
  "sort",
  "toSorted",
];

/** ESLint's `getPrecedence({ type: "UnaryExpression", operator: "void" })`. */
const PRECEDENCE_OF_VOID: i32 = 16;

/** Returns the entry of `TARGET_METHODS` that `callee` accesses. */
function getTargetMethod(callee: Expr): string | null {
  const name = getStaticPropertyName(callee);
  if (name === null) return null;
  const all = cowDeref_U8s(name);
  if (!(all.length > 0 && (all[0] === 101 || all[0] === 102 || all[0] === 109 || all[0] === 114 || all[0] === 115 || all[0] === 116)))
    return null;
  let found: string | null = null;
  for (const item of TARGET_METHODS) {
    if (isText(cowDeref_U8s(name), item)) {
      found = item;
      break;
    }
  }
  return found;
}

function fullMethodName(arrayMethodName: string): string {
  "use inline";
  const prefix = arrayMethodName === "from" || arrayMethodName === "fromAsync" ? "Array." : "Array.prototype.";
  return [prefix, arrayMethodName].join("");
}

/** Where oxlint labels the method call: at the method's name, or at all of `Array.from`. */
function methodLabelSpan(callee: Expr, arrayMethodName: string): Span | null {
  const kind = callee.kind();
  if (arrayMethodName === "from" || arrayMethodName === "fromAsync") return callee.span();
  if (kind.kind === ExprKindTag.Dot) return kind.name.span();
  if (kind.kind === ExprKindTag.Index) return kind.index.span();
  return null;
}

export class State implements Value {
  constructor(
    /**
     * The outermost `&&`, `||`, `??` or `?:` that an expression is an operand of, or the expression itself, plus that
     * node's parent.
     */
    readonly outermostLogical: Inline<Pinned<AncestorMemo<[Node, Node]>>>,
    /** ESLint's `getUpperFunction`. */
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  moved(): State {
    return new State(this.outermostLogical.moved(), this.functions.moved());
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default());
  }
}

/**
 * Returns the name of the array method that the function expression `func` is the callback of, and the callee.
 * Generators are excluded. Async functions are allowed only for `Array.fromAsync`.
 */
function getArrayMethodName(func: Func, state: Pinned<State>): [string, Expr] | null {
  if (func.isGenerator()) return null;
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return null;
  let current = owner.value;
  for (;;) {
    // `foo.every(nativeFoo || function foo() { .. })`
    const node = state.outermostLogical.find({ kind: NodeKind.Expr, value: current }, (child, parent) => {
      let isChoice: boolean = false;
      if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        if (
          parent2.tag() === ExprTag.Cond ||
          isSomeAnd(parent2.binaryOp(), binaryOp => binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish)
        ) {
          isChoice = true;
        }
      }
      return !isChoice ? [child, parent] : null;
    });
    if (node === null) return null;
    const [outermost, parent] = node;
    const expr = nodeAsExpr(outermost);
    if (expr === null) return null;
    current = expr;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const call = parent2.asCall();
      if (call === null) return null;
      const callee = call.callee();
      const args = call.args();
      const isSecond = args.get(1, Expr)?.eq2(current) === true;
      // oxlint only checks calls without extra arguments, and no `from` other than `Array.from`.
      if (current.file.language.isOxlint) {
        let holds = args.getLen(Expr) !== (isSecond ? 2 : 1);
        if (!holds) {
          holds = isSecond;
          if (holds) {
            const kind = callee.kind();
            const holds2 =
              kind.kind === ExprKindTag.Dot && kind.obj.isIdent("Array")
                ? true
                : kind.kind === ExprKindTag.Index && kind.obj.isIdent("Array")
                  ? true
                  : false;
            holds = !holds2;
          }
        }
        if (holds) return null;
      }
      if (!func.isAsync()) {
        if (isSecond && isArrayFromMethod(callee)) return ["from", callee];
        if (args.first(Expr)?.eq2(current) === true) {
          const name = getTargetMethod(callee);
          if (name !== null) return [name, callee];
        }
      }
      return isSecond && isArrayFromAsyncMethod(callee) ? ["fromAsync", callee] : null;
    }
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return) {
      const statement = parent.value;
      // The return value of an immediately invoked function ends up where the call is:
      // `foo.every((function() { return function callback() { .. }; })())`
      const function_ = state.functions.find({ kind: NodeKind.Stmt, value: statement }, (given: Node, it: Node): Func | null =>
        asFunction_AstNodeNode(it),
      );
      if (function_ === null) return null;
      const owner = function_.owner();
      if (owner.kind !== NodeKind.Expr) return null;
      const upper = owner.value;
      if (!isCallee(upper)) return null;
      const expr = nodeAsExpr(upper.parent());
      if (expr === null) return null;
      current = expr;
    } else {
      return null;
    }
  }
}

export function isExpressionVoid(e: Expr): boolean {
  return e.unaryOp() === UnOp.Void;
}

/** ESLint's `voidPrependFixer`. `returnOrArrow` is the `return` or the `=>` before `node`. */
export function voidPrependFixer(fixer: File, node: Expr, returnOrArrow: Span, isReturn: boolean): [Pinned<Fix>, Pinned<Fix>] {
  const requiresParens = getPrecedence(node) < PRECEDENCE_OF_VOID && !isParenthesised(node);
  const firstToken = skipTrivia(fixer.hir.text, returnOrArrow.end);
  // `=>` allows `void` to be adjacent.
  const prependSpace = isReturn && returnOrArrow.end === firstToken;
  const before = prependSpace ? " " : "";
  const before2 = "void ";
  const before3 = requiresParens ? "(" : "";
  return [
    pinned(fixerInsertBefore(fixer, Span.empty(firstToken), [before, before2, before3].join(""))),
    pinned(fixerInsertAfter(fixer, node, requiresParens ? ")" : "")),
  ];
}

/** Wraps the arrow function `func`'s body in `{}`. */
function curlyWrapFixer(fixer: File, func: Func): [Pinned<Fix>, Pinned<Fix>] | null {
  const arrowSpan = func.arrowSpan();
  if (arrowSpan === null) return null;
  const firstToken = skipTrivia(fixer.hir.text, arrowSpan.end);
  return [pinned(fixerInsertBefore(fixer, Span.empty(firstToken), "{")), pinned(fixerInsertAfter(fixer, func.estreeSpan(), "}"))];
}
