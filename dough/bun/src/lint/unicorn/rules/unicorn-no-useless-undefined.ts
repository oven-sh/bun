"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { startsWithText } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsFunc } from "../../ast/node.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerKeepsComments, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isMethodCall } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import {
  NO_TYPEOF_UNDEFINED,
  UNICORN_NO_TYPEOF_NO_TYPEOF_UNDEFINED_META,
  UNICORN_NO_TYPEOF_NO_TYPEOF_UNDEFINED_ON,
} from "./unicorn-no-typeof-undefined.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinOp, ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow `typeof` comparisons with `undefined`. */
export class NoTypeofUndefined implements Value {
  constructor(readonly checkGlobalVariables: boolean) {}

  static get META(): Pinned<Meta> {
    return UNICORN_NO_TYPEOF_NO_TYPEOF_UNDEFINED_META;
  }

  static get ON(): Pinned<On> {
    return UNICORN_NO_TYPEOF_NO_TYPEOF_UNDEFINED_ON;
  }

  static new(options: Lasting<Json[]>): NoTypeofUndefined {
    "use inline";
    return new NoTypeofUndefined(objectBoolOr(optionsObject(options, 0), "checkGlobalVariables", false));
  }

  start(file: File): true | null {
    return findName(file, "undefined") !== null || null;
  }

  onUnary(left: Expr, cx: Pinned<Cx<NoTypeofUndefined>>): void {
    const argument = left.operand();
    const parent = left.parent();
    if (!(argument !== null && parent.kind === NodeKind.Expr)) return;
    const e = parent.value;
    const binary = e.asBinary();
    if (!(
      binary !== null &&
      (binary[0] === BinOp.EqEqEq || binary[0] === BinOp.NotEqEq || binary[0] === BinOp.EqEq || binary[0] === BinOp.NotEq)
    ))
      return;
    const [op, , right] = binary;
    if (e.left()?.eq2(left) !== true || left.isParenthesized() || right.isParenthesized() || right.asString()?.is("undefined") !== true)
      return;
    const isGlobalVariable = argument.tag() === ExprTag.Ident && !argument.isParenthesized() && argument.symbol() === null;
    if (isGlobalVariable && !this.checkGlobalVariables) return;
    const generateFix = (fixer: File): Pinned<Fix> => {
      const op2 = op === BinOp.EqEqEq || op === BinOp.EqEq ? letters(" === undefined") : letters(" !== undefined");
      return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(slice(fixer, argument.outerSpan()), op2));
    };
    if (isGlobalVariable) cx.report(e, NO_TYPEOF_UNDEFINED).suggest(NO_TYPEOF_UNDEFINED, generateFix).drop();
    else cx.report(e, NO_TYPEOF_UNDEFINED).fix(generateFix).drop();
  }
}

/** Disallow useless `undefined`. */
export class NoUselessUndefined implements Value {
  constructor(
    readonly checkArguments: boolean,
    readonly checkArrowFunctionBody: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-undefined", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Ident]);
  }

  static new(options: Lasting<Json[]>): NoUselessUndefined {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoUselessUndefined(objectBoolOr(options2, "checkArguments", true), objectBoolOr(options2, "checkArrowFunctionBody", true));
  }

  start(file: File): Pinned<UnicornNoUselessUndefinedState> | null {
    const undefined_ = findName(file, "undefined");
    if (undefined_ === null) return null;
    return new UnicornNoUselessUndefinedState(
      undefined_,
      AncestorMemo.default(),
      IdMap.default<Func, u32 | null>(() => HashMap.default2<u32, u32 | null, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }

  onExpr(expr: Expr, cx: Pinned<Cx<NoUselessUndefined, Pinned<UnicornNoUselessUndefinedState>>>): void {
    if (expr.asIdent()?.eq2(cx.state.undefined_) === true) this.checkIdentifier(expr, cx);
  }

  checkIdentifier(undefinedLiteral: Expr, cx: Pinned<Cx<NoUselessUndefined, Pinned<UnicornNoUselessUndefinedState>>>): void {
    const state = cx.state;
    const end = undefinedLiteral.span().end;
    // In TypeScript, a function that ends in `return;` returns `void`, not `undefined`, and `let a;` has no type.
    const isUntyped = undefinedLiteral.file.isJs;
    // The span to replace, the replacement, and whether the program still behaves the same and type checks
    // afterwards.
    let replaced: UnicornNoUselessUndefinedReplaced;
    const parent = undefinedLiteral.parent();
    let replacement: string;
    let isSafe: boolean;
    matched: {
      switch (parent.kind) {
        case NodeKind.Stmt: {
          const retStmt = parent.value;
          if (retStmt.tag() === StmtTag.Return) {
            // `return undefined`
            // `yield undefined`
            replaced = { kind: UnicornNoUselessUndefinedReplacedKind.AfterReturn, value: retStmt };
            replacement = "";
            isSafe = isUntyped;
            break matched;
          }
          break;
        }
        case NodeKind.Expr: {
          const yieldExpr = parent.value;
          const kind = yieldExpr.kind();
          if (kind.kind === ExprKindTag.Yield && !kind.star) {
            replaced = { kind: UnicornNoUselessUndefinedReplacedKind.Span, value: yieldExpr.span() };
            replacement = "yield";
            isSafe = true;
            break matched;
          }
          const call = parent.value;
          if (this.checkArguments && call.tag() === ExprTag.Call) {
            // `foo(undefined)`
            checkCall(call, undefinedLiteral, cx);
            return;
          }
          break;
        }
        case NodeKind.Func: {
          const arrow = parent.value;
          if (this.checkArrowFunctionBody && arrow.body().kind === FnBodyKind.Expr) {
            // `() => undefined`
            // `let foo = undefined` / `var foo = undefined`
            // A `var` without an initializer keeps its value from the previous loop iteration.
            // `const {foo = undefined} = {}`
            replaced = { kind: UnicornNoUselessUndefinedReplacedKind.Span, value: undefinedLiteral.outerSpan() };
            replacement = "{}";
            isSafe = isUntyped;
            break matched;
          }
          break;
        }
        case NodeKind.VarDecl: {
          const declarator = parent.value;
          if (declarator.init()?.eq2(undefinedLiteral) === true && declarator.varKind() !== VarKind.Const) {
            replaced = { kind: UnicornNoUselessUndefinedReplacedKind.Span, value: Span.new(declarator.pat().span().end, end) };
            replacement = "";
            isSafe = isUntyped && declarator.varKind() === VarKind.Let;
            break matched;
          }
          break;
        }
        case NodeKind.PatProp: {
          const property = parent.value;
          if (property.default()?.eq2(undefinedLiteral) === true) {
            replaced = { kind: UnicornNoUselessUndefinedReplacedKind.Span, value: Span.new(property.value().span().end, end) };
            replacement = "";
            isSafe = true;
            break matched;
          }
          break;
        }
        case NodeKind.PatElem: {
          const element = parent.value;
          if (element.default()?.eq2(undefinedLiteral) === true) {
            const left = element.pat();
            if (left !== null) {
              replaced = { kind: UnicornNoUselessUndefinedReplacedKind.Span, value: Span.new(left.span().end, end) };
              replacement = "";
              isSafe = true;
            } else {
              return;
            }
            break matched;
          }
          break;
        }
        case NodeKind.Param: {
          const parameter = parent.value;
          if (parameter.default()?.eq2(undefinedLiteral) === true && !undefinedLiteral.isParenthesized()) {
            // `function foo(bar = undefined) {}`
            // Without the default the parameter is required, which isn't allowed after an optional parameter.
            const func = parameter.func();
            if (func === null) return;
            const firstOptional = (): u32 | null => {
              const result = func.params().find(Param, it => !it.isRest() && it.isOptional());
              return result !== null ? result.span().start : null;
            };
            const len = func.params().getLen(Param);
            let firstOptional2: u32 | null;
            switch (len) {
              case 0:
              case 1:
              case 2:
              case 3:
              case 4:
              case 5:
              case 6:
              case 7:
              case 8:
                firstOptional2 = firstOptional();
                break;
              default: {
                const to = state.firstOptionalParameters.ids.getOrInsertWith_2(func.id, firstOptional);
                firstOptional2 = aimed(to);
              }
            }
            if (firstOptional2 !== null && firstOptional2 < parameter.span().start) return;
            const ty = parameter.ty();
            // A function's `length` counts the parameters before the first default, so removing a default can
            // change it.
            replaced = {
              kind: UnicornNoUselessUndefinedReplacedKind.Span,
              value: Span.new(ty !== null ? ty.annotationSpan().end : parameter.pat().span().end, end),
            };
            replacement = "";
            isSafe = false;
            break matched;
          }
          break;
        }
      }
      return;
    }
    const replaced2 = replaced;
    const replacement2 = replacement;
    const isSafe2 = isSafe;
    const isYield = replacement2 === "yield";
    if (!isYield && state.returnTypes.find({ kind: NodeKind.Expr, value: undefinedLiteral }, hasFunctionReturnType) === true) return;
    const gone = pinned(
      cx.report(undefinedLiteral, NO_USELESS_UNDEFINED).fixWhereSafe(
        () => isSafe2,
        fixer => {
          let span: Span;
          if (replaced2.kind === UnicornNoUselessUndefinedReplacedKind.Span) {
            span = replaced2.value;
          } else {
            const retStmt = replaced2.value;
            const nextBack = commentsIn(fixer, retStmt).nextBack();
            const start = nextBack !== null ? nextBack.raw.end : (retStmt.span().start + 6) >>> 0;
            span = Span.new(start, end);
          }
          const fix = span.start <= span.end ? pinned(fixerReplace(fixer, span, replacement2)) : null;
          return fix !== null && fixerKeepsComments(fixer, fix) ? fix : null;
        },
      ),
    );
    gone.drop();
  }
}

const NO_USELESS_UNDEFINED: Message = Message.new("", "Do not use useless `undefined`.");

export class UnicornNoUselessUndefinedState implements Value {
  constructor(
    readonly undefined_: Name,
    /** Caches whether the enclosing function has a return type. */
    readonly returnTypes: Inline<Pinned<AncestorMemo<boolean>>>,
    /** The start of the first optional parameter, for a function with many parameters. */
    readonly firstOptionalParameters: Inline<Pinned<IdMap<Func, u32 | null>>>,
  ) {}

  moved(): UnicornNoUselessUndefinedState {
    return new UnicornNoUselessUndefinedState(this.undefined_, this.returnTypes.moved(), this.firstOptionalParameters.moved());
  }
}

const enum UnicornNoUselessUndefinedReplacedKind {
  Span,
  /** Starts after the `return`, or after the last comment in the statement. */
  AfterReturn,
}
type UnicornNoUselessUndefinedReplaced =
  | { readonly kind: UnicornNoUselessUndefinedReplacedKind.Span; readonly value: Span }
  | { readonly kind: UnicornNoUselessUndefinedReplacedKind.AfterReturn; readonly value: Stmt };

function hasFunctionReturnType(given: Node, parent: Node): boolean | null {
  const func = nodeAsFunc(parent);
  if (func === null) return null;
  const kind = func.kind();
  let holds: boolean;
  switch (kind) {
    case FnKind.Decl:
    case FnKind.Expr:
    case FnKind.Arrow:
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter:
    case FnKind.Constructor:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds ? func.returnType() !== null : null;
}

const FUNCTION_NAMES: Lasting<string[]> = [
  "add",
  "createContext",
  "equal",
  "has",
  "include",
  "includes",
  "is",
  "not",
  "notEqual",
  "notPropertyVal",
  "notSame",
  "notStrictEqual",
  "property",
  "propertyVal",
  "push",
  "ref",
  "same",
  "set",
  "strictEqual",
  "strictNotSame",
  "strictSame",
  "toBe",
  "toContain",
  "toContainEqual",
  "toEqual",
  "toHaveBeenCalledWith",
  "unshift",
];

function shouldIgnore(callee: Expr): boolean {
  const kind = callee.kind();
  let name: Name;
  if (kind.kind === ExprKindTag.Ident) {
    name = kind.value;
  } else {
    if (kind.kind === ExprKindTag.Dot && !callee.isPrivateMember()) name = kind.name.name;
    else return false;
  }
  // `setState(undefined)`
  return !callee.isParenthesized() && (startsWithText(name.bytes(), "set") || name.isAny(FUNCTION_NAMES));
}

/** `e` is a call that directly contains an `undefined`. It's only checked once, for the last argument. */
function checkCall(e: Expr, undefinedLiteral: Expr, cx: Pinned<Cx<NoUselessUndefined, Pinned<UnicornNoUselessUndefinedState>>>): void {
  const callExpr = e.asCall();
  if (callExpr === null) return;
  const undefined_ = cx.state.undefined_;
  const arguments_ = callExpr.args();
  if (arguments_.last(Expr)?.eq2(undefinedLiteral) !== true) return;
  const iterator: Pinned<Iter<Expr>> = arguments_.iter();
  let count = 0;
  for (let it: Expr | null = iterator.nextBack(Expr); it !== null; it = iterator.nextBack(Expr)) {
    if (!(it.asIdent()?.eq2(undefined_) === true && !it.isParenthesized())) break;
    count++;
  }
  if (count === 0 || shouldIgnore(callExpr.callee())) return;
  // Skip the arguments of `Function#bind()`, except `this`.
  if (arguments_.getLen(Expr) !== 1 && !callExpr.isOptional() && isMethodCall(callExpr, null, ["bind"], null, null)) return;
  const remainingCount = arguments_.getLen(Expr) - count;
  const firstUndefined = arguments_.get(remainingCount, Expr);
  const lastUndefined = arguments_.last(Expr);
  if (!(firstUndefined !== null && lastUndefined !== null)) return;
  // oxlint's rule is called with the call.
  const report = pinned(cx.report(firstUndefined, NO_USELESS_UNDEFINED).calledWith(e));
  let reportLives = true;
  try {
    const iterator: Pinned<Iter<Expr>> = arguments_.iter();
    reportLives = false;
    let sum = report;
    let count = 0;
    for (let next: Expr | null = iterator.next(Expr); next !== null; next = iterator.next(Expr)) {
      if (!(count++ >= remainingCount + 1)) continue;
      const f = (report: Pinned<Report>, it: Expr): Pinned<Report> => {
        return pinned(report.label(it, ""));
      };
      sum = f(sum, next);
    }
    // `String(undefined)` isn't `String()`, and a function can check `arguments.length`.
    const gone = pinned(
      sum.fixDangerously(fixer => {
        // Including the trailing comma.
        const previousArgument = remainingCount >= 1 ? arguments_.get(remainingCount - 1, Expr) : null;
        return pinned(
          fixerRemove(
            fixer,
            previousArgument !== null
              ? Span.new(previousArgument.outerSpan().end, lastUndefined.span().end)
              : Span.new(firstUndefined.span().start, Math.max(e.span().end - 1, 0)),
          ),
        );
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
