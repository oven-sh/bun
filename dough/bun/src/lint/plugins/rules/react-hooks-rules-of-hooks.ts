"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit, isAsciiUpper, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf, unreachable } from "../../../../rust/core.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { letters, subarray, swap, u64, wrapU64 } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { OfU32, OfUsize } from "../../../common/manuals.ts";
import { type Func, KeyKindTag } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { settings, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsFunc, nodeEq, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode, getValueOfNode_5 } from "../../ast/walk.ts";
import { StepKind, steps } from "../../code-path/analyzer.ts";
import { type CodePath, EventKind, type Segment, startsCodePath } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import { basename } from "../../paths.ts";
import { isFollowed } from "../oxlint/index.ts";
import { Flow, rulesOfHooksCheck } from "../oxlint/rules-of-hooks.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, NODE_TAGS_EMPTY, On, Plugin, nodeTagsFromHirExprTag } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { DeclarationTag, Reference, newDeclaration, referenceList, variables } from "../../semantic/index.ts";
import { ByName, lineOf, mentionsBit, mentionsHookName } from "../../source.ts";
import { Span } from "../../span.ts";
import { comments } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinaryHeap } from "../../../model/alloc/collections/binary-heap.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, EMPTY_ID_LIST, ExprTag, FLAGS_ACCESSOR, FnKind, MemberKind } from "../../../sema/hir.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

const USE_EFFECT_EVENT_BIT: u32 = bitOfName("useEffectEvent");

const ROOTS_IF_ALWAYS_CALLED_TABLE: Lasting<StmtTag[]> = [StmtTag.Throw, StmtTag.For, StmtTag.While, StmtTag.DoWhile];

/** Enforces the Rules of Hooks. */
export class RulesOfHooks implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.ReactHooks, "rules-of-hooks", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): RulesOfHooks {
    return new RulesOfHooks();
  }

  start(file: File): Pinned<State> | null {
    const state = pinned(State.default());
    // Cache by name, because a file has many times more calls than names.
    const hookNameCache = pinned(
      ByName.default<boolean, typeof HashMap, Vec<boolean>>(HashMap, () => HashMap.default2<u32, boolean, typeof OfU32>(OfU32)),
    );
    const mayCallAHook = mentionsHookName(file);
    for (const item of file.exprsOf(ExprTag.Call)) {
      const expr = groupedExpr(file, item);
      if (!mayCallAHook) continue;
      const call = expr.asCall();
      const callee = call !== null ? call.callee() : null;
      if (callee === null) continue;
      const ident = callee.asIdent();
      let name2: Name | null;
      if (ident !== null) {
        name2 = ident;
      } else {
        const memberName = callee.memberName();
        name2 = memberName !== null ? memberName.name : null;
      }
      if (name2 === null) continue;
      const name = name2;
      if (hookNameCache.getOrInsertWith(name, () => isHookName(name.bytes())) && callsHook(callee)) state.calls.push(expr);
    }
    if (state.calls.length === 0 && !checksEffectEvents(file)) return null;
    return state;
  }

  finish(cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>): void {
    if (cx.state.calls.length !== 0) this.check(cx);
    if (checksEffectEvents(cx.base.file)) this.checkEffectEvents(cx);
  }

  check(cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>): void {
    const calls = pinned(cx.state.calls.taken());
    const roots = rootsIfAlwaysCalled(cx.base.file, calls.all());
    if (roots === null) {
      this.analyze(cx);
      return;
    }
    const memo = pinned(Memo.default());
    const all = calls.all();
    const nodes = roots.all();
    const count = Math.min(all.length, nodes.length);
    for (let i = 0; i < count; i++) {
      const call = all[i];
      const root = nodes[i];
      const call2 = call.asCall();
      if (call2 !== null) this.checkHooks(root, [[null, call2.callee()]], null, memo, cx);
    }
  }

  /** Runs code path analysis on the file and does what upstream's listeners do. */
  analyze(cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>): void {
    const memo = pinned(Memo.default());
    const iterator = pinned(steps(cx.base.file, nodeTagsFromHirExprTag(ExprTag.Call), NODE_TAGS_EMPTY));
    for (let step = iterator.next(); step !== null; step = iterator.next()) {
      switch (step.kind) {
        case StepKind.Event: {
          const x = step.value;
          switch (x.kind) {
            case EventKind.SegmentStart: {
              const segment = x.first;
              cx.state.segments.push(segment);
              continue;
            }
            case EventKind.SegmentEnd:
              if (cx.state.segments.length > 0) cx.state.segments.pop();
              continue;
            case EventKind.CodePathStart:
              cx.state.starts.push(cx.state.hooks.length);
              continue;
            case EventKind.CodePathEnd: {
              const { first: codePath, second: node } = x;
              const x2 = cx.state.starts.length > 0 ? cx.state.starts.pop() : null;
              const start = x2 ?? 0;
              if (cx.state.hooks.length > start) {
                const hooks = pinned(cx.state.hooks.splitOff(start));
                this.checkHooks(node, hooks.all(), codePath, memo, cx);
              }
              continue;
            }
          }
          break;
        }
        case StepKind.Enter:
          if (step.value.kind === NodeKind.Expr) {
            const call = step.value.value.asCall();
            if (call !== null && callsHook(call.callee())) {
              const segment = cx.state.segments.length > 0 ? cx.state.segments.room[cx.state.segments.length - 1] : null;
              cx.state.hooks.push([segment, call.callee()]);
            }
            continue;
          }
          break;
      }
    }
  }

  /**
   * `node`: the node that starts the code path. `code_path`: `null` if every path through it runs each of `hooks`
   * exactly once.
   */
  checkHooks(
    node: Node,
    hooks: Lasting<[Segment | null, Expr][]>,
    codePath: CodePath | null,
    memo: Pinned<Memo>,
    cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>,
  ): void {
    // The path data, the number of paths from start to end, and the length of the shortest one.
    let paths: [Pinned<Paths>, Count, u32] | null;
    if (codePath !== null) {
      const all = codePath.thrownSegments().all();
      const set = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
      for (const item of all) set.insert(item.id);
      let outer: Segment | null = null;
      for (const [segment] of hooks) {
        if (segment !== null && !segment.codePath().eq(codePath)) {
          outer = segment;
          break;
        }
      }
      const paths2 = pinned(
        new Paths(
          /* thrown */ set.moved(),
          /* cyclic */ HashSet.default2(OfU32),
          /* fromStart */ HashMap.default2(OfU32),
          /* toEnd */ HashMap.default2(OfU32),
          /* shortest */ HashMap.default2(OfU32),
          outer,
        ),
      );
      const allPathsFromStartToEnd = paths2.count(codePath.initialSegment(), Direction.ToEnd);
      let shortestFinalPathLength: u32 = INFINITY;
      for (const segment of codePath.finalSegments().all()) {
        if (segment.isReachable()) shortestFinalPathLength = Math.min(shortestFinalPathLength, paths2.shortestPathLengthToStart(segment));
      }
      paths = [paths2, allPathsFromStartToEnd, shortestFinalPathLength];
    } else {
      paths = null;
    }
    const analyzed = paths;
    const func = nodeAsFunc(node);
    const functionName = func !== null ? getFunctionName(func) : null;
    const followsOxlint = isFollowed(cx.base.file);
    const isSomewhereInsideComponentOrHook = !followsOxlint && isInsideComponentOrHook(node, memo.insideComponentOrHook);
    const node2 = func !== null ? func.owner() : null;
    let functionExpr: Expr | null;
    if (node.kind === NodeKind.Expr || (node2 !== null && node2.kind === NodeKind.Expr)) {
      functionExpr =
        node.kind === NodeKind.Expr
          ? getValueOfNode_5(node)
          : node2 !== null && node2.kind === NodeKind.Expr
            ? getValueOfNode_5(node2)
            : unreachable();
    } else {
      functionExpr = null;
    }
    const isDirectlyInsideComponentOrHook =
      functionName !== null
        ? functionNameIsComponentOrHook(functionName) || isStoryRender(functionName, cx.base.file)
        : functionExpr !== null && isForwardRefOrMemoCallback(functionExpr);
    // True if it's the value of a class method or property.
    const node3 = func !== null ? func.owner() : null;
    const node4 = functionExpr !== null ? functionExpr.parent() : null;
    let isInClass: boolean;
    if (node3 !== null && node3.kind === NodeKind.Member) {
      const member = node3.value;
      isInClass = member.kind() !== MemberKind.StaticBlock;
    } else if (node4 !== null && node4.kind === NodeKind.Member) {
      const member = node4.value;
      const init = member.init();
      isInClass =
        (init === null || functionExpr === null ? init === null && functionExpr === null : init.eq2(functionExpr)) &&
        (member.flags() & FLAGS_ACCESSOR) === 0;
    } else {
      isInClass = false;
    }
    for (const [segment, hook] of hooks) {
      let possiblyHasEarlyReturn: boolean = false;
      let flow: Flow = new Flow(true, false, false);
      if (analyzed !== null) {
        const paths = analyzed[0];
        flow = flow.withIsReachable(false);
        if (segment !== null && segment.isReachable()) {
          const length = paths.shortestPathLengthToStart(segment);
          possiblyHasEarlyReturn =
            pinned(paths.neighbors(segment, Direction.ToEnd)).length === 0 ? analyzed[2] <= length : analyzed[2] < length;
          const pathsFromStartToEnd = paths.count(segment, Direction.FromStart).times(paths.count(segment, Direction.ToEnd));
          flow = new Flow(true, paths.cyclic.has(segment.id), !pathsFromStartToEnd.equals(analyzed[1]));
        }
      }
      if (followsOxlint) {
        const parent = hook.parent();
        if (parent.kind === NodeKind.Expr) {
          const call = parent.value;
          rulesOfHooksCheck(cx, call, node, flow, memo);
        }
        continue;
      }
      if (!flow.isReachable) continue;
      const isCycled = flow.isCyclic;
      const isUse = isReactFunction(hook, "use");
      const reports = pinned(new Vec<Message>(64));
      if (isUse && memo.isInsideTryCatch(hook)) reports.push(TRY_CATCH);
      if (!isUse && (isCycled || memo.isInsideDoWhileLoop(hook))) reports.push(LOOP);
      if (isDirectlyInsideComponentOrHook) {
        if (func !== null && func.isAsync()) reports.push(ASYNC);
        if (!isCycled && flow.isConditional && !isUse && !memo.isInsideDoWhileLoop(hook)) reports.push(CONDITIONAL);
      } else if (isInClass) {
        reports.push(CLASS);
      } else if (functionName !== null) {
        reports.push(FUNCTION);
      } else {
        if (node.kind === NodeKind.File) reports.push(TOP_LEVEL);
        else if (isSomewhereInsideComponentOrHook && !isUse) reports.push(CALLBACK);
      }
      if (reports.length === 0 || memo.hasFlowSuppression(hook)) continue;
      for (const message of reports.all()) {
        const hint = possiblyHasEarlyReturn ? " Did you accidentally call a React Hook after an early return?" : "";
        const gone = pinned(
          cx
            .report(hook, message)
            .data("hook", hook.text())
            .data("hint", hint)
            .data("function", functionName !== null ? slice(cx.base.file, functionNameSpan(functionName)) : NOTHING)
            .hintWith(() => {
              if (func === null) return null;
              const conditional = whyConditional(hook, func);
              return conditional !== null && message.text === CONDITIONAL.text ? conditional : null;
            }),
        );
        gone.drop();
      }
    }
  }

  /** The `useEffectEvent` checks, which upstream does during its traversal. */
  checkEffectEvents(cx: Pinned<Cx<RulesOfHooks, Pinned<State>>>): void {
    const file = cx.base.file;
    const json = jsonGet(settings(file), letters("react-hooks"));
    let bytes: Bytes | null;
    if (json !== null) {
      const f = (it: Json): Bytes | null => {
        const json = jsonGet(it, letters("additionalEffectHooks"));
        if (json === null) return null;
        return jsonAsStr(json);
      };
      bytes = f(json);
    } else {
      bytes = null;
    }
    let additionalEffectHooks: Pinned<Regex> | null;
    if (bytes !== null) {
      try {
        additionalEffectHooks = Regex.fromBytes(bytes, NOTHING);
      } catch (e) {
        if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
        additionalEffectHooks = null;
      }
    } else {
      additionalEffectHooks = null;
    }
    // The calls inside which such a function may be referenced, in the order the traversal enters them.
    const effects = pinned(new Vec<Span>());
    const functions = pinned(new Vec<Reference>());
    const insideComponentOrHook = pinned(AncestorMemo.default<true>());
    for (const item of file.exprsOf(ExprTag.Call)) {
      const e = groupedExpr(file, item);
      const kind = e.kind();
      if (kind.kind !== ExprKindTag.Call) continue;
      const call = kind.value;
      const name = nameWithoutReactNamespace(call.callee());
      if (name === null) continue;
      const isEffectEvent = name.is("useEffectEvent");
      const isEffect =
        name.isAny(["useEffect", "useLayoutEffect", "useInsertionEffect"]) ||
        (additionalEffectHooks !== null && additionalEffectHooks.test(name.bytes()));
      if ((isEffect || isEffectEvent) && !call.args().isEmpty(Expr)) effects.push(e.span());
      if (!isEffectEvent) continue;
      const parent = e.parent();
      const isExpressionStatement = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr && !parent.value.isWrapper();
      if (e.isChainRoot() || !(parent.kind === NodeKind.VarDecl || isExpressionStatement)) cx.report(e, EFFECT_EVENT_PASSED_DOWN).drop();
      // `recordAllUseEffectEventFunctions`
      if (parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        if (!e.isChainRoot() && call.callee().tag() === ExprTag.Ident && declarator.pat().tag() === PatTag.Ident) {
          const symbol = declarator.pat().symbol();
          if (symbol !== null) {
            const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
            const list = referenceList(symbol.file).all.all();
            let declaring: Reference | null = null;
            for (const item of ofVariable) {
              const reference = new Reference(symbol.file, list[item]);
              if (reference.spannedSpan().equals(declarator.pat().span())) {
                declaring = reference;
                break;
              }
            }
            if (declaring !== null) {
              const node = declaring.scope().node();
              if (node.kind === NodeKind.Func) {
                const func = node.value;
                const kind = func.kind();
                if (
                  (kind === FnKind.Decl || kind === FnKind.Arrow) &&
                  isInsideComponentOrHook({ kind: NodeKind.Func, value: func }, insideComponentOrHook)
                ) {
                  const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
                  const list = referenceList(symbol.file).all.all();
                  for (const item of ofVariable) {
                    const reference = new Reference(symbol.file, list[item]);
                    if (reference.eq(declaring)) continue;
                    functions.push(reference);
                  }
                }
              }
            }
          }
        }
      }
    }
    if (functions.length === 0) return;
    sortSliceUnstableByKey(effects.all(), (it: Span): [u32, u32] => [it.start, it.end], u32AndReverseU32CmpOrd2);
    sortSliceUnstableByKey(functions.all(), it => it.spannedSpan().start, u32Cmp);
    functions.dedup((x, y) => x.eq(y));
    for (const reference of functions.all()) {
      const expr = reference.expr();
      if (!(expr !== null && !expr.isJsxTagName())) continue;
      // The call entered last, if the traversal hasn't left it yet.
      const entered = partitionPoint(effects.room, 0, effects.length, it => it.start <= expr.span().start);
      let span: Span | null;
      if (entered >= 1) {
        const at = entered - 1;
        span = at < effects.length ? effects.room[at] : null;
      } else {
        span = null;
      }
      if (span !== null && span.contains(expr.span())) continue;
      const parent = expr.parent();
      const isCalled = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call;
      const hint = isCalled ? "" : " It cannot be assigned to a variable or passed down.";
      cx.report(expr, EFFECT_EVENT_FUNCTION).data("function", expr.text()).data("hint", hint).drop();
    }
  }
}

export const TRY_CATCH: Message = Message.new("", 'React Hook "{{hook}}" cannot be called in a try/catch block.');

export const LOOP: Message = Message.new(
  "",
  'React Hook "{{hook}}" may be executed more than once. Possibly because it is called in a loop. React Hooks must be called in the exact same order in every component render.',
);

const ASYNC: Message = Message.new("", 'React Hook "{{hook}}" cannot be called in an async function.');

const CONDITIONAL: Message = Message.new(
  "",
  'React Hook "{{hook}}" is called conditionally. React Hooks must be called in the exact same order in every component render.{{hint}}',
);

export const CLASS: Message = Message.new(
  "",
  'React Hook "{{hook}}" cannot be called in a class component. React Hooks must be called in a React function component or a custom React Hook function.',
);

export const FUNCTION: Message = Message.new(
  "",
  'React Hook "{{hook}}" is called in function "{{function}}" that is neither a React function component nor a custom React Hook function. React component names must start with an uppercase letter. React Hook names must start with the word "use".',
);

export const TOP_LEVEL: Message = Message.new(
  "",
  'React Hook "{{hook}}" cannot be called at the top level. React Hooks must be called in a React function component or a custom React Hook function.',
);

export const CALLBACK: Message = Message.new(
  "",
  'React Hook "{{hook}}" cannot be called inside a callback. React Hooks must be called in a React function component or a custom React Hook function.',
);

export const EFFECT_EVENT_PASSED_DOWN: Message = Message.new(
  "",
  'React Hook "useEffectEvent" can only be called at the top level of your component. It cannot be passed down.',
);

export const EFFECT_EVENT_FUNCTION: Message = Message.new(
  "",
  '`{{function}}` is a function created with React Hook "useEffectEvent", and can only be called from Effects and Effect Events in the same component.{{hint}}',
);

/** `use`, or `use` followed by an uppercase Latin letter or a digit, which excludes `user`. */
export function isHookName(name: Bytes): boolean {
  const rest = stripPrefix(name, "use");
  if (rest !== null && rest.length === 0) return true;
  if (rest !== null && rest.length >= 1) {
    const next = rest[0];
    return isAsciiUpper(next) || isAsciiDigit(next);
  }
  return false;
}

function startsWithUppercase(name: Name): boolean {
  "use inline";
  const all = name.bytes();
  return all.length > 0 && isAsciiUpper(all[0]);
}

/** `useState`, `React.useState`: a hook name, optionally as a member of a PascalCase name. */
function isHook(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return isHookName(name.bytes());
  }
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    if (!isHookName(kind.name.bytes())) return false;
    const name = obj.asIdent();
    return name !== null && startsWithUppercase(name);
  }
  return false;
}

/**
 * True if `callee` is a `use` that the file declares itself, other than by importing it from React. Playwright passes
 * a function with that name to every fixture: `async ({ page }, use) => { await use(page); }`.
 */
function isLocallyDeclaredUse(callee: Expr): boolean {
  if (!callee.isIdent("use")) return false;
  const calleeSymbol = callee.symbol();
  if (calleeSymbol !== null) {
    const file = calleeSymbol.file;
    const variable = calleeSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const found = all.some(item => {
      const it = newDeclaration(file, item);
      return it.kind === DeclarationTag.ImportSpec && it.value.import().spec().is("react");
    });
    return !found;
  }
  return false;
}

/**
 * `isHook`, minus things that only have a hook's name. With an ESLint or oxlint config only the name counts, as in
 * the plugin.
 */
function callsHook(callee: Expr): boolean {
  "use inline";
  return isHook(callee) && !(callee.file.language.hasNoForeignConfig && isLocallyDeclaredUse(callee));
}

/** Storybook renders a story's `render` function as a component, so it can call hooks. */
function isStoryRender(name: FunctionName, file: File): boolean {
  return (
    name.kind === FunctionNameKind.Ident &&
    name.first.is("render") &&
    file.language.hasNoForeignConfig &&
    contains(basename(file.path), letters(".stories."))
  );
}

/** `name`, `React.name` */
function isReactFunction(e: Expr, function_: string): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value.is(function_);
    case ExprKindTag.Dot: {
      const { obj, name } = kind;
      return obj.isIdent("React") && name.name.is(function_);
    }
    case ExprKindTag.Index: {
      const { obj, index } = kind;
      return obj.isIdent("React") && index.isIdent(function_);
    }
    default:
      return false;
  }
}

/** `isForwardRefCallback(node) || isMemoCallback(node)` */
function isForwardRefOrMemoCallback(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!e.isChainRoot()) {
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
        const call = kind.value;
        return isReactFunction(call.callee(), "forwardRef") || isReactFunction(call.callee(), "memo");
      }
      return false;
    }
  }
  return false;
}

/** The result of `getFunctionName`. */
const enum FunctionNameKind {
  Ident,
  Expr,
  /** A pattern, or a key that's a string or a number. */
  Other,
}
type FunctionName =
  | { readonly kind: FunctionNameKind.Ident; readonly first: Name; readonly second: Span }
  | { readonly kind: FunctionNameKind.Expr; readonly value: Expr }
  | { readonly kind: FunctionNameKind.Other; readonly value: Span };

function functionNameFromPattern(pat: Pat, span: Span): FunctionName {
  const name = pat.asIdent();
  if (name !== null) return { kind: FunctionNameKind.Ident, first: name, second: span };
  return { kind: FunctionNameKind.Other, value: span };
}

function functionNameSpan(self: FunctionName): Span {
  if (self.kind === FunctionNameKind.Ident || self.kind === FunctionNameKind.Other) {
    const span = self.kind === FunctionNameKind.Ident ? self.second : self.kind === FunctionNameKind.Other ? self.value : unreachable();
    return span;
  }
  return self.value.span();
}

/** `isComponentName(name) || isHook(name)` */
function functionNameIsComponentOrHook(self: FunctionName): boolean {
  switch (self.kind) {
    case FunctionNameKind.Ident: {
      const name = self.first;
      return startsWithUppercase(name) || isHookName(name.bytes());
    }
    case FunctionNameKind.Expr: {
      const e = self.value;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        return startsWithUppercase(name) || isHookName(name.bytes());
      }
      return isHook(e);
    }
    case FunctionNameKind.Other:
      return false;
  }
}

/** Roughly the name that JavaScript gives the function. */
function getFunctionName(func: Func): FunctionName | null {
  const name = func.getName();
  if (name !== null) {
    const kind = func.kind();
    if (kind === FnKind.Decl || kind === FnKind.Expr) return { kind: FunctionNameKind.Ident, first: name.name, second: name.span() };
  }
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return null;
  const e = owner.value;
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const declarator = parent.value;
      return functionNameFromPattern(declarator.pat(), declarator.bindingSpan());
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const target = kind.target;
        if (kind.value.eq2(e)) return { kind: FunctionNameKind.Expr, value: target };
      }
      return null;
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (!prop.isJsxAttribute() && prop.value()?.eq2(e) === true) {
        const key = prop.key();
        if (key === null) return null;
        const kind = key.kind;
        if (kind.kind === KeyKindTag.Ident) {
          const name = kind.value;
          return { kind: FunctionNameKind.Ident, first: name, second: key.span(e.file) };
        }
        if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.Number) {
          return { kind: FunctionNameKind.Other, value: key.span(e.file) };
        }
        return null;
      }
      break;
    }
    case NodeKind.Param: {
      const param = parent.value;
      return functionNameFromPattern(param.pat(), param.bindingSpan());
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      const pat = element.pat();
      return pat !== null ? functionNameFromPattern(pat, pat.span()) : null;
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(e) === true) return functionNameFromPattern(prop.value(), prop.value().span());
      break;
    }
  }
  return null;
}

function isInsideComponentOrHook(node: Node, known: Pinned<AncestorMemo<true>>): boolean {
  return (
    known.find(node, (it, given) => {
      let holds: boolean;
      if (it.kind === NodeKind.Func) {
        const func = it.value;
        const functionName = getFunctionName(func);
        holds = functionName !== null && functionNameIsComponentOrHook(functionName);
      } else if (it.kind === NodeKind.Expr) {
        holds = isForwardRefOrMemoCallback(it.value);
      } else {
        holds = false;
      }
      return holds ? true : null;
    }) !== null
  );
}

/** A set of text ranges that can answer how many of them contain an offset. */
export class Ranges implements Value {
  constructor(
    /** Sorted. */
    readonly starts: Pinned<Vec<u32>>,
    /** Sorted. */
    readonly ends: Pinned<Vec<u32>>,
  ) {}

  countContaining(at: u32): usize {
    "use inline";
    return Math.max(
      partitionPoint(this.starts.room, 0, this.starts.length, it => it <= at) -
        partitionPoint(this.ends.room, 0, this.ends.length, it => it <= at),
      0,
    );
  }

  contains(at: u32): boolean {
    return this.countContaining(at) !== 0;
  }
}

/** Per-file data that every hook check needs, computed once. */
export class Memo implements Value {
  constructor(
    public doWhileLoops: Ranges | null,
    public tryStatements: Ranges | null,
    /** oxlint only: the calls inside which a function returned by `useEffectEvent` may be referenced. */
    public effects: Ranges | null,
    /** The sorted line numbers that follow a line where a `$FlowFixMe[react-rule-hook]` comment ends. */
    public suppressedLines: Pinned<Vec<u32>> | null,
    /** Caches whether a node is a component or a hook, or is inside one. */
    readonly insideComponentOrHook: Inline<Pinned<AncestorMemo<true>>>,
    /** oxlint only: caches a node's enclosing function. */
    readonly enclosingFunction: Inline<Pinned<AncestorMemo<Func>>>,
    /** oxlint only: caches whether a node is inside a `memo` or `forwardRef` call. */
    readonly inMemoOrForwardRef: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  static default(): Memo {
    "use inline";
    return new Memo(
      /* doWhileLoops */ null,
      /* tryStatements */ null,
      /* effects */ null,
      /* suppressedLines */ null,
      /* insideComponentOrHook */ AncestorMemo.default(),
      /* enclosingFunction */ AncestorMemo.default(),
      /* inMemoOrForwardRef */ AncestorMemo.default(),
    );
  }

  withDoWhileLoops(this: Pinned<Memo>, file: File): Ranges {
    if (this.doWhileLoops === null) {
      const all = file.stmtsOf(StmtTag.DoWhile);
      const starts = pinned(new Vec<u32>());
      const ends = pinned(new Vec<u32>());
      for (const item of all) {
        const it = Stmt.fromRaw(file, item).span();
        const { start: item2, end: item3 } = it;
        starts.push(item2);
        ends.push(item3);
      }
      sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
      sortPart(ends.room, 0, ends.length, (x, y) => orderOf(x, y));
      this.doWhileLoops = new Ranges(starts, ends);
    }
    return this.doWhileLoops;
  }

  withTryStatements(this: Pinned<Memo>, file: File): Ranges {
    if (this.tryStatements === null) {
      const all = file.stmtsOf(StmtTag.Try);
      const starts = pinned(new Vec<u32>());
      const ends = pinned(new Vec<u32>());
      for (const item of all) {
        const it = Stmt.fromRaw(file, item).span();
        const { start: item2, end: item3 } = it;
        starts.push(item2);
        ends.push(item3);
      }
      sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
      sortPart(ends.room, 0, ends.length, (x, y) => orderOf(x, y));
      this.tryStatements = new Ranges(starts, ends);
    }
    return this.tryStatements;
  }

  isInsideDoWhileLoop(this: Pinned<Memo>, e: Expr): boolean {
    "use inline";
    return this.withDoWhileLoops(e.file).contains(e.span().start);
  }

  isInsideTryCatch(this: Pinned<Memo>, e: Expr): boolean {
    "use inline";
    return this.withTryStatements(e.file).contains(e.span().start);
  }

  /** True if a `$FlowFixMe[react-rule-hook]` comment ends on the previous line. */
  hasFlowSuppression(this: Pinned<Memo>, hook: Expr): boolean {
    const file = hook.file;
    if (this.suppressedLines === null) {
      const f = (): Pinned<Vec<u32>> => {
        if (!contains(file.hir.text, SUPPRESSION)) return new Vec<u32>();
        const iterator = pinned(comments(file));
        const lines = pinned(new Vec<u32>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (!contains(next.value(), SUPPRESSION)) continue;
          lines.push((lineOf(file, next.raw.end) + 1) >>> 0);
        }
        sortPart(lines.room, 0, lines.length, (x, y) => orderOf(x, y));
        return lines;
      };
      this.suppressedLines = f();
    }
    const lines = this.suppressedLines;
    if (lines.length === 0) return false;
    const key = lineOf(file, hook.span().start);
    return !(searchBy(lines.all(), x => orderOf(x, key)) instanceof ThrownUsize);
  }
}

const SUPPRESSION: Bytes = bytesOf("$FlowFixMe[react-rule-hook]");

/** Returns the `useEffect` in `React.useEffect`. */
function nameWithoutReactNamespace(callee: Expr): Name | null {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Ident) return kind.value;
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.isIdent("React") && !startsWithText(name.bytes(), "#")) return name.name;
  }
  return null;
}

/**
 * The number of paths through part of a code path, which doubles with every `if`. It's only ever compared with 0 or
 * with another count, so it's stored modulo a prime.
 */
class Count implements Value {
  constructor(
    readonly residue: u64,
    readonly isZero: boolean,
  ) {}

  equals(count: Count): boolean {
    return this.residue === count.residue && this.isZero === count.isZero;
  }

  plus(other: Count): Count {
    "use inline";
    return new Count(wrapU64(this.residue + other.residue) % COUNT_MODULUS, this.isZero && other.isZero);
  }

  times(other: Count): Count {
    "use inline";
    return new Count(
      new Wide(this.residue, 0n).mul(new Wide(other.residue, 0n)).urem(new Wide(0x1fffffffffffffffn, 0n)).low,
      this.isZero || other.isZero,
    );
  }
}

const COUNT_MODULUS: u64 = 0x1fffffffffffffffn; // (1n << 61) - 1n

const COUNT_ZERO: Count = new Count(0n, true);

const COUNT_ONE: Count = new Count(1n, false);

const enum Direction {
  FromStart,
  ToEnd,
}

/** Per-segment data for one code path that contains hook calls. */
class Paths implements Value {
  constructor(
    /** The ids of the segments that end with a `throw`. */
    readonly thrown: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    /** The ids of the segments that are in a cycle. */
    readonly cyclic: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    readonly fromStart: Inline<Pinned<HashMap<u32, Count, typeof OfU32>>>,
    readonly toEnd: Inline<Pinned<HashMap<u32, Count, typeof OfU32>>>,
    /** `null` while it's being computed. */
    readonly shortest: Inline<Pinned<HashMap<u32, u32 | null, typeof OfU32>>>,
    /**
     * An unreachable call is counted against the segment of the enclosing code path that contains the function.
     * Upstream looks at that segment while its code path is still being analyzed, when it has no successors yet and no
     * later segment leads to it.
     */
    readonly outer: Segment | null,
  ) {}

  neighbors(this: Pinned<Paths>, segment: Segment, direction: Direction): Vec<Segment> {
    const all = direction === Direction.FromStart ? pinned(segment.prevSegments()) : pinned(segment.nextSegments());
    const outer = this.outer;
    if (outer !== null && outer.codePath().eq(segment.codePath())) {
      let kept = 0;
      for (let i = 0; i < all.length; i++) {
        if (all.room[i].id <= outer.id && (direction === Direction.FromStart || !segment.eq(outer))) swap(all.room, kept++, i);
      }
      all.length = kept;
    }
    return all.moved();
  }

  /** `countPathsFromStart` and `countPathsToEnd`. They also find the segments that are in a cycle. */
  count(this: Pinned<Paths>, start: Segment, direction: Direction): Count {
    const stack = pinned(new Records<CountFrame>());
    // The stack index of each segment that's on the stack.
    const positions = pinned(HashMap.default2<u32, usize, typeof OfU32>(OfU32));
    const zeros = pinned(Zeros.default());
    let entering: Segment | null = start;
    let returned = COUNT_ZERO;
    for (;;) {
      const segment2 = entering;
      entering = null;
      if (segment2 !== null) {
        const cache = direction === Direction.FromStart ? this.fromStart : this.toEnd;
        const finish = positions.find(segment2.id);
        if (finish !== null) {
          const at = positions.rows.values.room[finish];
          const last = stack.length - 1;
          if (stack.length > 0) {
            const top = stack.room[last];
            top.cyclicFrom = Math.min(top.cyclicFrom, at + 1);
            if (direction === Direction.FromStart) top.backEdgeTargets.push(at);
          }
          returned = COUNT_ZERO;
        } else {
          const cached = cache.lookUp(segment2.id);
          if (cached !== undefined) {
            returned = cached;
          } else {
            const x = zeros.get(segment2.id);
            if (x !== null) {
              const [cyclicFrom, owner] = x;
              const last = stack.length - 1;
              if (stack.length > 0) {
                const top = stack.room[last];
                top.cyclicFrom = Math.min(top.cyclicFrom, cyclicFrom);
                top.backEdgeTargets.push(owner);
              }
              returned = COUNT_ZERO;
            } else {
              const isThrown = this.thrown.has(segment2.id);
              const neighbors = isThrown ? pinned(new Vec<Segment>(64)) : pinned(this.neighbors(segment2, direction));
              positions.insert(segment2.id, stack.length);
              stack.push(
                new CountFrame(
                  segment2,
                  neighbors.moved(),
                  /* next */ 0,
                  /* sum */ isThrown || neighbors.length !== 0 ? COUNT_ZERO : COUNT_ONE,
                  /* cyclicFrom */ USIZE_MAX,
                  /* backEdgeTargets */ new BinaryHeap<usize, typeof OfUsize>(new Vec<usize>(), OfUsize),
                  /* owned */ new Vec<usize>(),
                ),
              );
              returned = COUNT_ZERO;
            }
          }
        }
      }
      const last = stack.length - 1;
      if (stack.length === 0) return returned;
      const top = stack.room[last];
      top.sum = top.sum.plus(returned);
      returned = COUNT_ZERO;
      const at = top.next;
      if (at < top.neighbors.length) {
        const neighbor = top.neighbors.room[at];
        top.next++;
        entering = neighbor;
        continue;
      }
      if (stack.length === 0) return returned;
      const stackTop = pinned(stack.pop());
      const position = stack.length;
      const { segment, sum } = stackTop;
      const i = positions.find(segment.id);
      i !== null ? positions.rows.remove(i) : null;
      if (stackTop.cyclicFrom <= position) {
        this.cyclic.insert(segment.id);
        const last = stack.length - 1;
        if (stack.length > 0) {
          const below = stack.room[last];
          below.cyclicFrom = Math.min(below.cyclicFrom, stackTop.cyclicFrom);
        }
      }
      if (direction === Direction.FromStart) {
        while (stackTop.backEdgeTargets.all.length > 0 && stackTop.backEdgeTargets.all.room[0] >= position) {
          stackTop.backEdgeTargets.pop_2();
        }
        // A reachable segment always has a path from the start, so a zero only means the count was
        // requested from inside a cycle.
        if (segment.isReachable() && sum.isZero) {
          this.fromStart.delete(segment.id);
          if (stackTop.backEdgeTargets.all.length > 0) {
            const owner = stackTop.backEdgeTargets.all.room[0];
            const group = zeros.add(segment.id, stackTop.cyclicFrom, owner, stackTop.owned.all());
            if (owner < stack.length) {
              const frame = stack.room[owner];
              frame.owned.push(group);
            }
          } else {
            zeros.invalidate(stackTop.owned.all());
          }
        } else {
          this.fromStart.insert(segment.id, sum);
          zeros.invalidate(stackTop.owned.all());
        }
        const last = stack.length - 1;
        if (stack.length > 0) {
          const below = stack.room[last];
          const x = pinned(stackTop.backEdgeTargets.all.taken());
          below.backEdgeTargets.extend<Pinned<Vec<usize>>>(x);
        }
      } else {
        this.toEnd.insert(segment.id, sum);
      }
      if (stack.length === 0) return sum;
      returned = sum;
    }
  }

  shortestPathLengthToStart(this: Pinned<Paths>, start: Segment): u32 {
    const stack = pinned(new Records<ShortestPathLengthToStartFrame>());
    let entering: Segment | null = start;
    let returned: u32 = INFINITY;
    for (;;) {
      const segment = entering;
      entering = null;
      if (segment !== null) {
        const length: u32 | null | undefined = this.shortest.lookUp(segment.id);
        if (length !== undefined && length === null) {
          returned = INFINITY;
        } else if (length !== undefined && length !== null) {
          returned = length;
        } else {
          this.shortest.insert_2(segment.id, null);
          stack.push(
            new ShortestPathLengthToStartFrame(
              segment,
              /* prev */ this.neighbors(segment, Direction.FromStart),
              /* next */ 0,
              /* length */ INFINITY,
            ),
          );
          returned = INFINITY;
        }
      }
      const last = stack.length - 1;
      if (stack.length === 0) return returned;
      const top = stack.room[last];
      top.length = Math.min(top.length, returned);
      returned = INFINITY;
      const at = top.next;
      if (at < top.prev.length) {
        const prev = top.prev.room[at];
        top.next++;
        entering = prev;
        continue;
      }
      const length = top.prev.length === 0 ? 1 : saturatingAddU32(top.length, 1);
      this.shortest.insert_2(top.segment.id, length);
      stack.length > 0 ? pinned(stack.pop()) : null;
      if (stack.length === 0) return length;
      returned = length;
    }
  }
}

/**
 * The segments whose count from the start came out as zero during one top-level call to `count`.
 *
 * Upstream doesn't cache a zero count and recounts it every time, which in a loop doubles the work with every `if`. A
 * count is zero because every path from the start to the segment goes through segments that are on the stack. Until
 * the topmost of those is popped, a recount gives zero again, and the only new cycle members it can find are the stack
 * frames above the lowest of them. If the topmost one is itself popped with a zero count, the same holds for the
 * segments that made it zero, so its group absorbs the groups it owns.
 */
class Zeros implements Value {
  constructor(
    /** Maps each segment's id to its group. */
    readonly groupOf: Inline<Pinned<HashMap<u32, usize, typeof OfU32>>>,
    readonly groups: Inline<Pinned<Vec<ZeroGroup>>>,
  ) {}

  static default(): Zeros {
    "use inline";
    return new Zeros(HashMap.default2(OfU32), new Vec<ZeroGroup>());
  }

  find(this: Pinned<Zeros>, group: usize): usize {
    let root: usize = group;
    for (;;) {
      if (!(root < this.groups.length && this.groups.room[root].parent !== root)) break;
      const parent = this.groups.room[root].parent;
      root = parent;
    }
    let at: usize = group;
    for (;;) {
      if (!(at < this.groups.length && this.groups.room[at].parent !== root)) break;
      const old = this.groups.room[at].parent;
      this.groups.room[at] = this.groups.room[at].withParent(root);
      at = old;
    }
    return root;
  }

  /** Returns `cyclicFrom` and `owner` of `segment`'s group, if its count is still known to be zero. */
  get(this: Pinned<Zeros>, segment: u32): [usize, usize] | null {
    const group = this.groupOf.lookUp(segment);
    if (group === undefined) return null;
    const root = this.find(group);
    if (root < this.groups.length && this.groups.room[root].isValid) {
      const it = this.groups.room[root];
      return [it.cyclicFrom, it.owner];
    }
    return null;
  }

  /** Creates a group for `segment` that absorbs the groups in `owned`. */
  add(this: Pinned<Zeros>, segment: u32, cyclicFrom: usize, owner: usize, owned: Lasting<usize[]>): usize {
    const group = this.groups.length;
    this.groups.push(new ZeroGroup(/* parent */ group, cyclicFrom, owner, /* isValid */ true));
    for (const it of owned) {
      const root = this.find(it);
      if (root < this.groups.length) this.groups.room[root] = this.groups.room[root].withParent(group);
    }
    this.groupOf.insert(segment, group);
    return group;
  }

  /** Invalidates the groups in `owned`, because the frame that owns them was popped with a nonzero count. */
  invalidate(this: Pinned<Zeros>, owned: Lasting<usize[]>): void {
    "use inline";
    for (const it of owned) {
      const root = this.find(it);
      if (root < this.groups.length) this.groups.room[root] = this.groups.room[root].withIsValid(false);
    }
  }
}

class ZeroGroup implements Value {
  constructor(
    /** The group that absorbed it, or itself. */
    readonly parent: usize,
    /** `Frame.cyclicFrom` of the frame it was created for. */
    readonly cyclicFrom: usize,
    /** The stack index of the frame that owns it. */
    readonly owner: usize,
    readonly isValid: boolean,
  ) {}

  withParent(value: usize): ZeroGroup {
    "use inline";
    return new ZeroGroup(/* parent */ value, this.cyclicFrom, this.owner, this.isValid);
  }

  withIsValid(value: boolean): ZeroGroup {
    "use inline";
    return new ZeroGroup(this.parent, this.cyclicFrom, this.owner, /* isValid */ value);
  }
}

const INFINITY: u32 = 0xffffffff;

class CountFrame implements Value {
  constructor(
    public segment: Segment,
    readonly neighbors: Inline<Pinned<Vec<Segment>>>,
    public next: usize,
    public sum: Count,
    /** The frames from this stack index up to this frame are in a cycle. */
    public cyclicFrom: usize,
    /**
     * The stack indices of the segments that paths from here have led back to. Only used when counting from
     * the start.
     */
    readonly backEdgeTargets: Inline<Pinned<BinaryHeap<usize, typeof OfUsize>>>,
    /** The groups in `zeros` that stay zero as long as this frame is on the stack. */
    readonly owned: Inline<Pinned<Vec<usize>>>,
  ) {}

  moved(): CountFrame {
    return new CountFrame(
      this.segment,
      this.neighbors.moved(),
      this.next,
      this.sum,
      this.cyclicFrom,
      this.backEdgeTargets.moved(),
      this.owned.moved(),
    );
  }

  become(this: Pinned<CountFrame>, other: CountFrame): void {
    this.segment = other.segment;
    this.neighbors.become(other.neighbors);
    this.next = other.next;
    this.sum = other.sum;
    this.cyclicFrom = other.cyclicFrom;
    this.backEdgeTargets.become(other.backEdgeTargets);
    this.owned.become(other.owned);
  }
}

class ShortestPathLengthToStartFrame implements Value {
  constructor(
    public segment: Segment,
    readonly prev: Inline<Pinned<Vec<Segment>>>,
    public next: usize,
    public length: u32,
  ) {}

  moved(): ShortestPathLengthToStartFrame {
    return new ShortestPathLengthToStartFrame(this.segment, this.prev.moved(), this.next, this.length);
  }

  become(this: Pinned<ShortestPathLengthToStartFrame>, other: ShortestPathLengthToStartFrame): void {
    this.segment = other.segment;
    this.prev.become(other.prev);
    this.next = other.next;
    this.length = other.length;
  }
}

export class State implements Value {
  constructor(
    /** The hook calls. */
    readonly calls: Inline<Pinned<Vec<Expr>>>,
    /** The segments of all code paths that have started but not ended. Only reachable ones. */
    readonly segments: Inline<Pinned<Vec<Segment>>>,
    /** The callees that are hooks, each with its segment, for the code paths that haven't ended. */
    readonly hooks: Inline<Pinned<Vec<[Segment | null, Expr]>>>,
    /** The index in `hooks` where each code path's entries start. */
    readonly starts: Inline<Pinned<Vec<usize>>>,
  ) {}

  moved(): State {
    return new State(this.calls.moved(), this.segments.moved(), this.hooks.moved(), this.starts.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* calls */ new Vec<Expr>(),
      /* segments */ new Vec<Segment>(),
      /* hooks */ new Vec<[Segment | null, Expr]>(),
      /* starts */ new Vec<usize>(),
    );
  }
}

/** The hint for a conditional hook. Points at the condition or early return that decides whether `func` calls `hook`. */
function whyConditional(hook: Expr, func: Func): string | null {
  const file = hook.file;
  let inner: Node = { kind: NodeKind.Expr, value: hook } as Node;
  const iterator = pinned(nodeAncestors(inner));
  for (let outer = iterator.next(); outer !== null; outer = iterator.next()) {
    if (nodeEq(outer, { kind: NodeKind.Func, value: func })) break;
    let decides: boolean;
    switch (outer.kind) {
      case NodeKind.Case:
        decides = true;
        break;
      case NodeKind.Stmt: {
        const outerIf = outer.value.asIf();
        decides = outerIf !== null && !nodeEq({ kind: NodeKind.Expr, value: outerIf[0] }, inner);
        break;
      }
      case NodeKind.Expr: {
        const kind = outer.value.kind();
        if (kind.kind === ExprKindTag.Cond) {
          decides = !nodeEq({ kind: NodeKind.Expr, value: kind.test }, inner);
        } else if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) {
          decides = nodeEq({ kind: NodeKind.Expr, value: kind.right }, inner);
        } else {
          decides = false;
        }
        break;
      }
      default:
        decides = false;
    }
    if (decides) {
      const line = lineOf(file, nodeSpan(outer).start);
      return `Depends on the condition on line ${line}.`;
    }
    inner = outer;
  }
  const { file: file2, id: at } = func;
  const [from, to]: [usize, usize] = (at < file2.bound.fns.length ? file2.bound.fns[at].returns : EMPTY_ID_LIST).range();
  const ids: Lasting<u32[]> = from <= to && to <= file2.bound.ids.length ? subarray(file2.bound.ids, from, to) : [];
  let best: Stmt | null = null;
  let top: u32 | null = null;
  for (const id of ids) {
    const item = Stmt.new(file2, id);
    if (!(item.spannedSpan().end <= hook.span().start)) continue;
    const key = item.spannedSpan().start;
    if (top === null || orderOf(key, top) < 0) {
      best = item;
      top = key;
    }
  }
  if (best === null) return null;
  const line = lineOf(file, best.span().start);
  return `The return on line ${line} can skip this hook.`;
}

function checksEffectEvents(file: File): boolean {
  "use inline";
  return mentionsBit(file, USE_EFFECT_EVENT_BIT) && !isFollowed(file);
}

/** A call in a top-level statement of a code path, in a part of the statement that's always evaluated. */
class TopLevelCall implements Value {
  constructor(
    /** The node that starts the code path. */
    readonly root: Node,
    /** From the start of the code path to the statement. Empty in an arrow function's expression body. */
    readonly before: Span,
  ) {}
}

/** `steps`: the remaining budget of levels to climb. */
function asTopLevelCall(call: Expr, steps: Ref<usize>): TopLevelCall | null {
  let child = call;
  let statement: Stmt;
  outer: for (;;) {
    if (steps.value < 1) return null;
    steps.value -= 1;
    if (child.isInOptionalChain()) return null;
    const parent = child.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        let isAlwaysEvaluated: boolean;
        switch (kind.kind) {
          case ExprKindTag.Call:
          case ExprKindTag.New:
          case ExprKindTag.Dot:
          case ExprKindTag.Index:
          case ExprKindTag.As:
          case ExprKindTag.AsConst:
          case ExprKindTag.Satisfies:
          case ExprKindTag.NonNull:
          case ExprKindTag.Array:
          case ExprKindTag.Spread:
          case ExprKindTag.Unary:
          case ExprKindTag.Await:
            isAlwaysEvaluated = !parent2.isAssignmentTarget();
            break;
          case ExprKindTag.Binary: {
            const op = kind.op;
            const left = kind.left;
            isAlwaysEvaluated = !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) || left.eq2(child);
            break;
          }
          case ExprKindTag.Cond:
            isAlwaysEvaluated = kind.test.eq2(child);
            break;
          case ExprKindTag.Assign:
            if (kind.op === 255) {
              isAlwaysEvaluated = kind.value.eq2(child) && !parent2.isAssignmentTarget();
              break;
            }
            isAlwaysEvaluated = false;
            break;
          default:
            isAlwaysEvaluated = false;
        }
        if (!isAlwaysEvaluated) return null;
        child = parent2;
        continue;
      }
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        if (declarator.init()?.eq2(child) === true) {
          const parent = declarator.parent();
          if (parent.kind === NodeKind.Stmt) {
            const parentStatement = parent.value;
            if (!parentStatement.isWrapper()) {
              statement = parentStatement;
              break outer;
            }
          }
          return null;
        }
        break;
      }
      case NodeKind.Stmt: {
        const parentStatement = parent.value;
        const tag = parentStatement.tag();
        if ((tag === StmtTag.Expr || tag === StmtTag.Return) && !parentStatement.isWrapper()) {
          statement = parentStatement;
          break outer;
        }
        break;
      }
      case NodeKind.Func: {
        const func = parent.value;
        // An arrow function's expression body.
        return new TopLevelCall({ kind: NodeKind.Func, value: func }, Span.empty(0));
      }
    }
    return null;
  }
  const root = statement.parent();
  let start: u32;
  if (root.kind === NodeKind.Func && root.value.kind() !== FnKind.StaticBlock) {
    const func = root.value;
    const bodySpan = func.bodySpan();
    if (bodySpan === null) return null;
    start = bodySpan.start;
  } else if (root.kind === NodeKind.File) {
    start = 0;
  } else {
    return null;
  }
  return new TopLevelCall(root, Span.new(start, statement.span().start));
}

/**
 * Fast path that skips code path analysis. Returns the node that starts the code path of each of `calls`, if the
 * syntax alone shows that every path through it runs the call exactly once. That means the call is at the top level of
 * the code path and nothing before it can end the code path or loop forever, which is true for nearly every hook call.
 * Gives up if the code is nested so deeply that the analysis would be cheaper, so its cost stays proportional to the
 * number of calls and statements.
 */
function rootsIfAlwaysCalled(file: File, calls: Lasting<Expr[]>): Pinned<Vec<Node>> | null {
  let steps: usize = STEPS_FOR_EACH * (calls.length + 8);
  const calls2 = pinned(new Vec<TopLevelCall>());
  let found: boolean = true;
  for (const call of calls) {
    const ref = new Ref<usize>(steps);
    const result = asTopLevelCall(call, ref);
    steps = ref.value;
    if (result !== null) calls2.push(result);
    if (result === null) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  // For each code path, the start of the last of those statements.
  const last = pinned(HashMap.default2<Node, u32, typeof OfAstNodeNode>(OfAstNodeNode));
  for (const call of calls2.all()) {
    const x = last.findOrInsert(call.root, 0);
    last.rows.values.room[x] = Math.max(call.before.end, last.rows.values.room[x]);
  }
  const iterator = pinned(last.iter<u32, u32>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [root, before] = next;
    if (root.kind === NodeKind.Func) {
      const func = root.value;
      const { file, id: at } = func;
      const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
      const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
      if (
        ids.some(x => {
          return Stmt.new(file, x).span().start < before;
        })
      ) {
        return null;
      }
    }
  }
  const topLevelCalls = calls2.all();
  const starts = pinned(new Vec<u32>());
  const ends = pinned(new Vec<u32>());
  for (const topLevelCall of topLevelCalls) {
    const it = topLevelCall.before;
    const { start: item, end: item2 } = it;
    starts.push(item);
    ends.push(item2);
  }
  sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
  sortPart(ends.room, 0, ends.length, (x, y) => orderOf(x, y));
  const before = new Ranges(starts, ends);
  for (const part of ROOTS_IF_ALWAYS_CALLED_TABLE) {
    for (const item of file.stmtsOf(part)) {
      const statement = Stmt.fromRaw(file, item);
      if (!before.contains(statement.spannedSpan().start)) continue;
      steps += STEPS_FOR_EACH;
      const enclosingNodes = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: statement }));
      let root: Node | null;
      for (;;) {
        if (steps < 1) return null;
        steps -= 1;
        const it = enclosingNodes.next();
        if (!(it !== null && !startsCodePath(it))) {
          root = it;
          break;
        }
      }
      const root2 = root;
      const x: u32 | null = root2 !== null ? last.get(root2) : null;
      if (x !== null && statement.span().start < x) return null;
    }
  }
  return mappedList<TopLevelCall, Node>(calls2.all(), item => item.root);
}

const STEPS_FOR_EACH: usize = 32;
