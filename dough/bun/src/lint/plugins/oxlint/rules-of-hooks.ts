"use on demand";
"use among threads";
import { type Bytes, NOTHING, isAsciiUpper, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { Vec, pinned, sortPart } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters } from "dough";
import type { Func } from "../../ast/decl.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import { settings } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsExpr, nodeAsFunc, nodeAsStmt, nodeEnclosingClass, nodeEq } from "../../ast/node.ts";
import { PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import {
  CALLBACK,
  CLASS,
  EFFECT_EVENT_FUNCTION,
  EFFECT_EVENT_PASSED_DOWN,
  FUNCTION,
  LOOP,
  type Memo,
  Ranges,
  type RulesOfHooks,
  type State,
  TOP_LEVEL,
  TRY_CATCH,
  isHookName,
} from "../rules/react-hooks-rules-of-hooks.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Message } from "../../rule.ts";
import { groupedExpr } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { BinOp, ExprTag, FLAGS_ACCESSOR, FnKind } from "../../../sema/hir.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

const CALLED_HERE: string = "Hook is called here";

const CONDITIONAL: Message = Message.new(
  "",
  'React Hook "{{hook}}" is called conditionally. React Hooks must be called in the exact same order in every component render.',
);

const ASYNC: Message = Message.new("", 'React Hook "{{hook}}" cannot be called in an async function. ');

/** The results of code path analysis for a call. */
export class Flow implements Value {
  constructor(
    readonly isReachable: boolean,
    /** True if it can be reached from itself. */
    readonly isCyclic: boolean,
    /** True if some path through the function skips it. */
    readonly isConditional: boolean,
  ) {}

  withIsReachable(value: boolean): Flow {
    "use inline";
    return new Flow(value, this.isCyclic, this.isConditional);
  }
}

function isComponentOrHookName(name: Bytes): boolean {
  "use inline";
  return (name.length > 0 && isAsciiUpper(name[0])) || isHookName(name);
}

function calleeName(call: Call): Name | null {
  const callee = call.callee();
  const kind = callee.kind();
  if (callee.isParenthesized()) return null;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value;
    case ExprKindTag.Dot: {
      const name = kind.name;
      if (!startsWithText(name.bytes(), "#")) return name.name;
      break;
    }
    case ExprKindTag.Index:
      return kind.index.asString();
  }
  return null;
}

/** `name(..)`, `React.name(..)` */
function isReactFunctionCall(call: Call, name: string): boolean {
  if (calleeName(call)?.is(name) !== true) return false;
  const kind = call.callee().kind();
  return !(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) || kind.obj.skipTypeWrappers().isIdent("React");
}

/** `Function` or `ArrowFunctionExpression` */
function isFunctionLike(func: Func): boolean {
  return func.hasBody() && func.kind() !== FnKind.StaticBlock;
}

function enclosingFunctionOf(node: Node, memo: Pinned<Memo>): Func | null {
  return memo.enclosingFunction.find(node, (given, parent) => {
    const func = nodeAsFunc(parent);
    return func !== null && isFunctionLike(func) ? func : null;
  });
}

/** The function's expression, if it isn't parenthesized. */
function bareExpression(func: Func): Expr | null {
  const expr = nodeAsExpr(func.owner());
  return expr !== null && !expr.isParenthesized() ? expr : null;
}

/** The name of a function declaration or a named function expression. */
function ownName(func: Func): Name | null {
  const name = func.getName();
  let ident: Ident | null;
  if (name !== null) {
    const kind = func.kind();
    ident = kind === FnKind.Decl || kind === FnKind.Expr ? name : null;
  } else {
    ident = null;
  }
  return ident !== null ? ident.name : null;
}

function getDeclarationIdentifier(func: Func): Name | null {
  const name = ownName(func);
  if (name !== null) return name;
  const expression = bareExpression(func);
  if (expression === null) return null;
  const parent = expression.parent();
  switch (parent.kind) {
    case NodeKind.VarDecl:
      return parent.value.pat().asIdent();
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const target = kind.target;
        if (kind.value.eq2(expression) && !parent2.isAssignmentTarget()) {
          // Not a default in a destructuring assignment: `({ a = () => {} } = {})`.
          const name = target.asIdent();
          if (name !== null) return !target.isParenthesized() ? name : null;
          // The `b` in `a.b = () => {}`.
          return staticPropertyName(target);
        }
      }
      return null;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      const pat = element.pat();
      if (pat === null) return null;
      return pat.asIdent();
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(expression) === true) return prop.value().asIdent();
      break;
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (!prop.isJsxAttribute() && prop.value()?.eq2(expression) === true) {
        const key = prop.key();
        if (key === null) return null;
        return key.getName();
      }
      break;
    }
  }
  return null;
}

function isMemoOrForwardRefCall(node: Node): boolean {
  const expr = nodeAsExpr(node);
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Call) {
    const call = exprKind.value;
    return calleeName(call)?.isAny(["forwardRef", "memo"]) === true;
  }
  return false;
}

function isMemoOrForwardRefCallback(func: Func, memo: Pinned<Memo>): boolean {
  "use inline";
  return (
    memo.inMemoOrForwardRef.find({ kind: NodeKind.Func, value: func }, (given, parent) => isMemoOrForwardRefCall(parent) || null) !== null
  );
}

function isNamedLikeComponentOrHook(func: Func): boolean {
  const name = func.isArrow() ? getDeclarationIdentifier(func) : ownName(func);
  return name !== null && isComponentOrHookName(name.bytes());
}

/** True if a function enclosing `node` is named like a component or a hook, or is inside a `memo` or `forwardRef` call. */
function isSomewhereInsideComponentOrHook(node: Node, memo: Pinned<Memo>): boolean {
  // Start at the innermost function, whose ancestors include every outer function's.
  const innermost = enclosingFunctionOf(node, memo);
  if (innermost === null) return false;
  return (
    memo.insideComponentOrHook.find({ kind: NodeKind.Func, value: innermost }, (it: Node, given: Node): true | null => {
      const func = nodeAsFunc(it);
      return (func !== null && isFunctionLike(func) ? isNamedLikeComponentOrHook(func) : isMemoOrForwardRefCall(it)) || null;
    }) !== null
  );
}

/** True if the function is passed to a call (other than `memo` and `forwardRef`), a constructor or a JSX element. */
function isNonReactFuncArg(func: Func): boolean {
  const e = bareExpression(func);
  if (e === null) return false;
  if (e.jsxContainerSpan() !== null) return true;
  const expr = nodeAsExpr(e.parent());
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Call) {
    const call = exprKind.value;
    return !isReactFunctionCall(call, "forwardRef") && !isReactFunctionCall(call, "memo");
  }
  if (exprKind !== null && exprKind.kind === ExprKindTag.New) return true;
  return false;
}

function isEffectOrEffectEventCall(call: Call, additionalEffectHooks: Pinned<Regex> | null): boolean {
  const all: Lasting<string[]> = ["useEffect", "useLayoutEffect", "useInsertionEffect", "useEffectEvent"];
  if (all.some(x => isReactFunctionCall(call, x))) return true;
  const holds =
    additionalEffectHooks !== null &&
    isSomeAnd(
      calleeName(call),
      name =>
        additionalEffectHooks.test(name.bytes()) &&
        holdsFor(name.bytes(), bytes => isUtf8(bytes) && isReactFunctionCall(call, latin1(bytes))),
    );
  return holds;
}

function checkUseEffectEventUsage(cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>, node: Expr, memo: Pinned<Memo>): void {
  const parent = node.parent();
  if (!(parent.kind === NodeKind.VarDecl && !node.isParenthesized())) {
    if (parent.kind === NodeKind.Stmt) {
      const stmt = parent.value;
      if (stmt.tag() === StmtTag.Expr && !stmt.isWrapper() && !node.isParenthesized()) return;
    }
    cx.report(node, EFFECT_EVENT_PASSED_DOWN).firstLabel_2("Effect Event is passed directly instead of being assigned locally.").drop();
    return;
  }
  const declarator = parent.value;
  if (!isSomewhereInsideComponentOrHook({ kind: NodeKind.Expr, value: node }, memo)) return;
  const declaratorSymbol = declarator.pat().symbol();
  if (!(declaratorSymbol !== null && declarator.pat().tag() === PatTag.Ident)) return;
  if (memo.effects === null) {
    const json = jsonGet(settings(cx.base.file), letters("react-hooks"));
    let settings2: Bytes | null;
    if (json !== null) {
      const f = (it: Json): Bytes | null => {
        const json = jsonGet(it, letters("additionalEffectHooks"));
        if (json === null) return null;
        return jsonAsStr(json);
      };
      settings2 = f(json);
    } else {
      settings2 = null;
    }
    let additionalEffectHooks: Pinned<Regex> | null;
    if (settings2 !== null) {
      try {
        additionalEffectHooks = Regex.fromBytes(settings2, NOTHING);
      } catch (e) {
        if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
        additionalEffectHooks = null;
      }
    } else {
      additionalEffectHooks = null;
    }
    const all = cx.base.file.exprsOf(ExprTag.Call);
    const starts = pinned(new Vec<u32>());
    const ends = pinned(new Vec<u32>());
    for (const item of all) {
      const it = groupedExpr(cx.base.file, item);
      const call = it.asCall();
      if (!(call !== null && isEffectOrEffectEventCall(call, additionalEffectHooks))) continue;
      const span = it.span();
      const { start: item2, end: item3 } = span;
      starts.push(item2);
      ends.push(item3);
    }
    sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
    sortPart(ends.room, 0, ends.length, (x, y) => orderOf(x, y));
    memo.effects = new Ranges(starts, ends);
  }
  const effects = memo.effects;
  const all = referenceList(declaratorSymbol.file).ofVariable(declaratorSymbol.index);
  const list = referenceList(declaratorSymbol.file).all.all();
  for (const item of all) {
    const expr: Expr | null = new Reference(declaratorSymbol.file, list[item]).expr();
    if (expr === null) continue;
    if (effects.contains(expr.span().start)) continue;
    const expr2 = nodeAsExpr(expr.parent());
    const exprKind = expr2 !== null ? expr2.kind() : null;
    const isCalled = exprKind !== null && exprKind.kind === ExprKindTag.Call && exprKind.value.callee().outerSpan().equals(expr.span());
    const hint = isCalled ? "" : " It cannot be assigned to a variable or passed down.";
    cx.report(expr, EFFECT_EVENT_FUNCTION)
      .data("function", expr.text())
      .data("hint", hint)
      .firstLabel_2("Effect Event escapes its component or custom Hook.")
      .drop();
  }
}

/** `node` is a call whose callee is named like a hook. `root` is the node that starts the code path it's in. */
export function rulesOfHooksCheck(
  cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>,
  node: Expr,
  root: Node,
  flow: Flow,
  memo: Pinned<Memo>,
): void {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Call) return;
  const call = kind.value;
  const hook = calleeName(call);
  if (hook === null) return;
  const isUse = isReactFunctionCall(call, "use");
  const rootFunc = nodeAsFunc(root);
  const func = rootFunc !== null && isFunctionLike(rootFunc) ? rootFunc : enclosingFunctionOf(root, memo);
  if (func === null) {
    cx.report(node, TOP_LEVEL).data("hook", hook).firstLabel_2("This Hook call is outside a component or custom Hook.").drop();
    return;
  }
  if (isReactFunctionCall(call, "useEffectEvent")) checkUseEffectEventUsage(cx, node, memo);
  const owner = func.owner();
  let isInClass: boolean;
  if (owner.kind === NodeKind.Member) {
    isInClass = true;
  } else if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    isInClass = !e.isParenthesized();
    if (isInClass) {
      const parent = e.parent();
      isInClass = parent.kind === NodeKind.Member && (parent.value.flags() & FLAGS_ACCESSOR) === 0;
    }
  } else {
    isInClass = false;
  }
  if (isInClass) {
    const gone = pinned(
      cx
        .report(node, CLASS)
        .data("hook", hook)
        .firstLabel_2(CALLED_HERE)
        .labelsWith(labels => {
          const class_ = nodeEnclosingClass({ kind: NodeKind.Func, value: func });
          if (class_ !== null) {
            const name = class_.getName();
            const span = name !== null ? name.span() : class_.keywordSpan();
            labels.push(span, "Class component is defined here.");
            return;
          }
        }),
    );
    gone.drop();
    return;
  }
  const name = ownName(func);
  if (name !== null && !isComponentOrHookName(name.bytes())) {
    const funcName = func.getName();
    const span = funcName !== null ? funcName.span() : null;
    const outerFunction = span ?? Span.default();
    const name2 = name.bytes();
    cx.report(call.callee(), FUNCTION)
      .data("hook", hook)
      .data("function", name2)
      .firstLabel_2(CALLED_HERE)
      .label(outerFunction, "Outer function")
      .drop();
    return;
  }
  if (name === null && isNonReactFuncArg(func)) {
    // oxlint doesn't look for loops and conditions in a callback. The plugin reports a hook in a loop anywhere.
    if (!isUse && isSomewhereInsideComponentOrHook({ kind: NodeKind.Func, value: func }, memo)) {
      cx.report(node, CALLBACK).data("hook", hook).firstLabel_2("This Hook call is inside a nested callback.").drop();
    }
    return;
  }
  if (name === null && !(func.isArrow() && func.isAsync())) {
    const declarationIdentifier = getDeclarationIdentifier(func);
    if (declarationIdentifier !== null && !isComponentOrHookName(declarationIdentifier.bytes())) {
      const outerFunction = func.estreeSpan();
      const gone = pinned(
        cx
          .report(call.callee(), FUNCTION)
          .data("hook", hook)
          .data("function", letters("Anonymous"))
          .firstLabel_2(CALLED_HERE)
          .label(outerFunction, "Outer function"),
      );
      gone.drop();
      return;
    }
  } else if (func.isAsync()) {
    if (isNamedLikeComponentOrHook(func) || isMemoOrForwardRefCallback(func, memo)) {
      const start = func.estreeSpan().start;
      cx.report(node, ASYNC)
        .data("hook", hook)
        .firstLabel_2(CALLED_HERE)
        .label(Span.new(start, (start + 5) >>> 0), "This function is async.")
        .drop();
      return;
    }
    const declarationIdentifier = getDeclarationIdentifier(func);
    if (declarationIdentifier !== null && !isComponentOrHookName(declarationIdentifier.bytes())) {
      const outerFunction = func.estreeSpan();
      const gone = pinned(
        cx
          .report(call.callee(), FUNCTION)
          .data("hook", hook)
          .data("function", letters("Anonymous"))
          .firstLabel_2(CALLED_HERE)
          .label(outerFunction, "Outer function"),
      );
      gone.drop();
      return;
    }
  }
  // True if more of the statements enclose the call than enclose the function.
  const statements = memo.withTryStatements(cx.base.file);
  const isInsideTryCatch = statements.countContaining(node.span().start) > statements.countContaining(func.span().start);
  if (isUse) {
    if (isInsideTryCatch) cx.report(node, TRY_CATCH).data("hook", hook).firstLabel_2("This Hook call is inside a try/catch block.").drop();
    return;
  }
  const isCyclic =
    flow.isCyclic ||
    holdsFor(
      memo.withDoWhileLoops(cx.base.file),
      statements => statements.countContaining(node.span().start) > statements.countContaining(func.span().start),
    );
  if (!isInsideTryCatch && !flow.isReachable) return;
  if (isCyclic) {
    const gone = pinned(
      cx
        .report(node, LOOP)
        .data("hook", hook)
        .firstLabel_2(CALLED_HERE)
        .labelsWith(labels => {
          const keyword = loopKeywordSpan(node, func);
          if (keyword !== null) {
            labels.push(keyword, "This loop may execute the Hook more than once.");
            return;
          }
        }),
    );
    gone.drop();
    return;
  }
  if (isInsideTryCatch || flow.isConditional) {
    const gone = pinned(
      cx
        .report(node, CONDITIONAL)
        .data("hook", hook)
        .firstLabel_2("This Hook call is not reachable on every render path.")
        .labelsWith(labels => {
          const context = conditionalContext(node, func);
          if (context !== null) {
            const [span, text] = context;
            labels.push(span, text);
            return;
          }
        }),
    );
    gone.drop();
  }
}

function loopKeywordSpan(hook: Expr, func: Func): Span | null {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: hook }));
  let statement: Stmt | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (nodeEq(it, { kind: NodeKind.Func, value: func })) break;
    const stmt = nodeAsStmt(it);
    if (stmt !== null && stmt.isLoop()) {
      statement = stmt;
      break;
    }
  }
  if (statement === null) return null;
  const start = statement.span().start;
  const tag = statement.tag();
  const len = tag === StmtTag.DoWhile ? 2 : tag === StmtTag.While ? 5 : 3;
  return Span.new(start, (start + len) >>> 0);
}

/**
 * The nearest condition that can skip `hook`, and the text of oxlint's label there. A hook inside the condition itself
 * doesn't count, because it's evaluated before the branch is taken.
 */
function conditionalContext(hook: Expr, func: Func): [Span, string] | null {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: hook }));
  let found: [Span, string] | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (nodeEq(next, { kind: NodeKind.Func, value: func })) break;
    const f = (ancestor: Node): [Span, string] | null => {
      let condition: Span;
      let text: string;
      switch (ancestor.kind) {
        case NodeKind.Stmt: {
          const statement = ancestor.value;
          const kind = statement.kind();
          if (kind.kind === StmtKindTag.If) {
            const test = kind.test;
            const no = kind.no;
            const outerSpan = test.outerSpan();
            const x = no !== null && no.span().contains(hook.span());
            condition = outerSpan;
            text = x ? "When this condition is true, this Hook is skipped." : "When this condition is false, this Hook is skipped.";
          } else {
            return null;
          }
          break;
        }
        case NodeKind.Expr: {
          const kind = ancestor.value.kind();
          if (kind.kind === ExprKindTag.Cond) {
            condition = kind.test.outerSpan();
            text = "Only one side of this conditional expression calls the Hook.";
          } else if (kind.kind === ExprKindTag.Binary) {
            const op = kind.op;
            const outerSpan = kind.left.outerSpan();
            let x: string;
            switch (op) {
              case BinOp.And:
                x = "This short-circuits when falsy, skipping the Hook call.";
                break;
              case BinOp.Or:
                x = "This short-circuits when truthy, skipping the Hook call.";
                break;
              case BinOp.Nullish:
                x = "This short-circuits when not nullish, skipping the Hook call.";
                break;
              default:
                return null;
            }
            condition = outerSpan;
            text = x;
          } else {
            return null;
          }
          break;
        }
        case NodeKind.Case: {
          const case_ = ancestor.value;
          const start = case_.span().start;
          const default_ = Span.new(start, (start + 7) >>> 0);
          const test = case_.test();
          condition = test !== null ? test.outerSpan() : default_;
          text = "Only this switch case calls the Hook.";
          break;
        }
        default:
          return null;
      }
      return !condition.contains(hook.span()) ? [condition, text] : null;
    };
    const span = f(next);
    if (span !== null) {
      found = span;
      break;
    }
  }
  return found;
}
