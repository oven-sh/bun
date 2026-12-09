"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isAsciiLower, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, isSomeAnd, orNull } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { type Aim, type One, Ptr, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, reversePart, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { indexOf, split } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey, sortSlice_VecU8 } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { OfBuf, OfU32, OfU32AndBytes, OfUsize, OfUsizeAndBytes2 } from "../../../common/manuals.ts";
import type { Func } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { type List, settings } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeAsExpr, nodeEq } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatTag } from "../../ast/pat.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { Fix } from "../../fix.ts";
import { objectBoolOr, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { AREN_T_VALID } from "../literals.ts";
import { Memo, run } from "../oxlint/exhaustive-deps.ts";
import { isFollowed } from "../oxlint/index.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  scopeTree,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import type { VariablesVariable } from "../../semantic/variables.ts";
import { findName, lineOf, mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, Chain, ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

const ALWAYS_REQUIRES_DEPENDENCIES: Bytes = letters(
  " always requires dependencies. Please add a dependency array or an explicit `undefined`",
);

const DOES_NOTHING_WHEN: Bytes = letters(
  " does nothing when called with only one argument. Did you forget to pass an array of dependencies?",
);

const HAS_A_COMPLEX: Bytes = letters(
  " has a complex expression in the dependency array. Extract it to a separate variable so it can be statically checked.",
);

const HAS_A_SPREAD: Bytes = letters(
  " has a spread element in its dependency array. This means we can't statically verify whether you've passed the correct dependencies.",
);

const HOWEVER_PROPS_WILL: Bytes = letters(
  " However, 'props' will change when *any* prop changes, so the preferred fix is to destructure the 'props' object outside of the ",
);

const BYTES_LITERAL_IS_NOT_A_VALID_DEPEND: Bytes = letters(
  " literal is not a valid dependency because it never changes. Did you mean to include ",
);

const BYTES_LITERAL_IS_NOT_A_VALID_DEPEND_2: Bytes = letters(
  " literal is not a valid dependency because it never changes. You can safely remove it.",
);

const RECEIVED_A_FUNCTION: Bytes = letters(" received a function whose dependencies are unknown. Pass an inline function instead.");

const REQUIRES_AN_EFFECT: Bytes = letters(" requires an effect callback. Did you forget to pass a callback to the hook?");

const WAS_PASSED_A: Bytes = letters(
  " was passed a dependency list that is not an array literal. This means we can't statically verify whether you've passed the correct dependencies.",
);

const WILL_BE_LOST: Bytes = letters(
  " will be lost after each render. To preserve the value over time, store it in a useRef Hook and keep the mutable value in the '.current' property. Otherwise, you can move this variable directly inside ",
);

const YOU_CAN_ALSO_REPLACE_MULTIPLE: Bytes = letters(" You can also replace multiple useState variables with useReducer if '");

const CHANGES_TOO_OFTEN: Bytes = letters(
  "' changes too often, find the parent component that defines it and wrap that definition in useCallback.",
);

const YOU_CAN_ALSO_SWITCH_TO: Bytes = letters("', you can also switch to useReducer instead of useState and read '");

const WITHOUT_A_LIST: Bytes = letters(
  "'. Without a list of dependencies, this can lead to an infinite chain of updates. To fix this, pass [",
);

const CURRENT_TO_A: Bytes = letters(".current' to a variable inside the effect, and use that variable in the cleanup function.");

const CURRENT_WILL_LIKELY: Bytes = letters(
  ".current' will likely have changed by the time this effect cleanup function runs. If this ref points to a node rendered by React, copy '",
);

const FUNCTIONS_RETURNED_FROM: Bytes = letters(
  "Functions returned from `useEffectEvent` must not be included in the dependency array. Remove `",
);

/** The hooks that take dependencies regardless of the options. */
const HOOKS: [string, string, string, string, string] = ["useEffect", "useLayoutEffect", "useCallback", "useMemo", "useImperativeHandle"];

const NARROW_TABLE_16: Lasting<string[]> = [HOOKS[0], HOOKS[1], HOOKS[2], HOOKS[3], HOOKS[4]];

const NARROW_TABLE_16_BITS: Lasting<u32[]> = bitsOfNames(NARROW_TABLE_16);

class ToIsDuplicateOfDepTreeNode extends Ptr<boolean> {
  constructor(private readonly it: Pinned<DepTreeNode>) {
    super();
  }

  get(): boolean {
    return this.it.isDuplicate;
  }

  set(x: boolean): void {
    this.it.isDuplicate = x;
  }
}

class ToIsSuggestedOfDepTreeNode extends Ptr<boolean> {
  constructor(private readonly it: Pinned<DepTreeNode>) {
    super();
  }

  get(): boolean {
    return this.it.isSuggested;
  }

  set(x: boolean): void {
    this.it.isSuggested = x;
  }
}

class ToIsUnnecessaryOfDepTreeNode extends Ptr<boolean> {
  constructor(private readonly it: Pinned<DepTreeNode>) {
    super();
  }

  get(): boolean {
    return this.it.isUnnecessary;
  }

  set(x: boolean): void {
    this.it.isUnnecessary = x;
  }
}

/** Verifies the list of dependencies for Hooks like useEffect and similar. */
export class ExhaustiveDeps implements Value {
  constructor(
    readonly additionalHooks: Pinned<Regex> | null,
    readonly enableDangerousAutofixThisMayCauseInfiniteLoops: boolean,
    readonly experimentalAutoDependenciesHooks: Pinned<Vec<Bytes>>,
    readonly requireExplicitEffectDeps: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.ReactHooks, "exhaustive-deps", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).finish();
  }

  static new(options: Lasting<Json[]>): ExhaustiveDeps {
    const options2 = optionsObject(options, 0);
    const str2 = objectStr(options2, "additionalHooks");
    const additionalHooks: Pinned<Regex> | null =
      str2 !== null && str2 !== "" ? orNull(() => Regex.new(str2, ""), ThrownValidatorSyntaxError) : null;
    const enableDangerousAutofixThisMayCauseInfiniteLoops = objectBoolOr(
      options2,
      "enableDangerousAutofixThisMayCauseInfiniteLoops",
      false,
    );
    const experimentalAutoDependenciesHooks = mappedList<string, Bytes>(
      objectStrings(options2, "experimental_autoDependenciesHooks").all(),
      item => bytesNear(item),
    );
    return new ExhaustiveDeps(
      additionalHooks,
      enableDangerousAutofixThisMayCauseInfiniteLoops,
      experimentalAutoDependenciesHooks,
      /* requireExplicitEffectDeps */ objectBoolOr(options2, "requireExplicitEffectDeps", false),
    );
  }

  narrow(file: File): On {
    const followsOxlint = isFollowed(file);
    // A pattern can match any name.
    const hasPattern =
      this.additionalHooks !== null ||
      (!followsOxlint &&
        isSomeAnd(jsonGet(settings(file), letters("react-hooks")), json => jsonGet(json, letters("additionalEffectHooks")) !== null));
    let on: Pinned<On>;
    if (hasPattern) {
      on = On.new().withExprs([ExprTag.Call]);
    } else if (!hasPattern && NARROW_TABLE_16.some(x => findName(file, x) !== null)) {
      on = On.new().callsNamed(NARROW_TABLE_16);
    } else {
      return On.new();
    }
    if (followsOxlint) return on.copy();
    return on.finish();
  }

  start(file: File): Pinned<State> | null {
    const followsOxlint = isFollowed(file);
    let additionalHooks: Pinned<Regex> | null;
    if (this.additionalHooks === null && !followsOxlint) {
      const f = (): Pinned<Regex> | null => {
        const json = jsonGet(settings(file), letters("react-hooks"));
        if (json === null) return null;
        const json2 = jsonGet(json, letters("additionalEffectHooks"));
        if (json2 === null) return null;
        const pattern = jsonAsStr(json2);
        if (pattern === null) return null;
        return orNull(() => Regex.fromBytes(pattern, NOTHING), ThrownValidatorSyntaxError);
      };
      additionalHooks = f();
    } else {
      additionalHooks = null;
    }
    if (this.additionalHooks === null && additionalHooks === null && !NARROW_TABLE_16_BITS.some(x => mentionsBit(file, x))) return null;
    if (followsOxlint) return State.default();
    return new State(
      /* calls */ new Vec<Expr>(),
      additionalHooks,
      /* setStateCallSites */ HashMap.default2(OfU32),
      /* stateVariables */ HashSet.default2(OfU32),
      /* useEffectEventVariables */ HashSet.default2(OfU32),
      /* stableKnownValueCache */ HashMap.default2(OfUsize),
      /* functionWithoutCapturedValueCache */ HashMap.default2(OfUsize),
      /* enclosingCallOrFunction */ AncestorMemo.default(),
      /* oxlint */ Memo.default(),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>): void {
    if (isFollowed(cx.base.file)) {
      const call = e.asCall();
      if (call !== null && mayBeHook(call.callee())) run(cx, e, this.additionalHooks, cx.state.oxlint);
      return;
    }
    const call = e.asCall();
    if (call !== null && mayBeHook(call.callee()) && this.getReactiveHookCallbackIndex(call.callee(), cx.state) !== null) {
      cx.state.calls.push(e);
    }
  }

  finish(cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>): void {
    // Later calls use what earlier calls recorded, so they're checked in source order.
    const calls = pinned(cx.state.calls.taken());
    sortSliceUnstableByKey(calls.all(), (it: Expr): [u32, u32] => [it.spannedSpan().start, it.spannedSpan().end], u32AndReverseU32CmpOrd2);
    for (const call of calls.all()) {
      this.visitCallExpression(call, cx);
    }
  }

  /** Returns the index of the argument that's the function with dependencies, or `None` if it isn't such a hook. */
  getReactiveHookCallbackIndex(callee: Expr, state: Pinned<State>): usize | null {
    const calleeHookName = hookName(callee);
    if (calleeHookName === null) return null;
    const [name, isInNamespace] = calleeHookName;
    const name2 = name.bytes();
    if (isText(name2, "useEffect") || isText(name2, "useLayoutEffect") || isText(name2, "useCallback") || isText(name2, "useMemo"))
      return 0;
    if (isText(name2, "useImperativeHandle")) return 1;
    if (!isInNamespace) {
      const additionalHooks = this.additionalHooks ?? state.additionalHooks;
      if (additionalHooks === null) return null;
      return additionalHooks.test(name2) ? 0 : null;
    }
    return null;
  }

  reportProblem<U extends { span(): Span }>(
    cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
    at: U,
    message: Pinned<Buf>,
    suggestion: [Pinned<Buf>, Pinned<Vec<Pinned<Fix>>>] | null,
  ): void {
    this.reportProblemAt(cx, at.span(), message, suggestion);
  }

  reportProblemIdent(
    cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
    at: Ident,
    message: Pinned<Buf>,
    suggestion: [Pinned<Buf>, Pinned<Vec<Pinned<Fix>>>] | null,
  ): void {
    this.reportProblemAt(cx, at.spannedSpan(), message, suggestion);
  }

  reportProblemAt(
    cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
    at: Span,
    message: Pinned<Buf>,
    suggestion: [Pinned<Buf>, Pinned<Vec<Pinned<Fix>>>] | null,
  ): void {
    let report: Pinned<Report> = cx.report(at, TEXT).data("text", message);
    let reportLives = true;
    try {
      if (suggestion !== null) {
        const [description, fixes] = suggestion;
        if (this.enableDangerousAutofixThisMayCauseInfiniteLoops) {
          reportLives = false;
          const next = pinned(report.fix((given: File): Pinned<Vec<Pinned<Fix>>> => vecOf(fixes.all().map(x => pinned(x.clone())))));
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
        reportLives = false;
        const next = pinned(report.suggestBehaviorChange(TEXT, [["text", description.bytes()]], given => fixes));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      reportLives = false;
      report.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  visitCallExpression(node: Expr, cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>): void {
    const self = this;
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const reactiveHook = call.callee();
    const callbackIndex = self.getReactiveHookCallbackIndex(reactiveHook, cx.state);
    if (callbackIndex === null) return;
    const reactiveHookHookName = hookName(reactiveHook);
    if (reactiveHookHookName === null) return;
    const name = reactiveHookHookName[0];
    const reactiveHookName = name.bytes();
    const maybeNode = call.args().get(callbackIndex + 1, Expr);
    const declaredDependenciesNode = maybeNode !== null && !maybeNode.isIdent("undefined") ? maybeNode : null;
    const isEffect = isEffectName(reactiveHookName);
    const callback = call.args().get(callbackIndex, Expr);
    if (callback === null) {
      const message = pinned(text([letters("React Hook "), reactiveHookName, REQUIRES_AN_EFFECT]));
      self.reportProblem(cx, reactiveHook, message, null);
      return;
    }
    if (maybeNode === null && isEffect && self.requireExplicitEffectDeps) {
      const message = pinned(text([letters("React Hook "), reactiveHookName, ALWAYS_REQUIRES_DEPENDENCIES]));
      self.reportProblem(cx, reactiveHook, message, null);
    }
    const isAutoDepsHook = self.experimentalAutoDependenciesHooks.all().some(x => isSame(x, reactiveHookName));
    const hasNoDependencies = declaredDependenciesNode !== null ? isAutoDepsHook && declaredDependenciesNode.tag() === ExprTag.Null : true;
    if (hasNoDependencies && !isEffect) {
      if (isText(reactiveHookName, "useMemo") || isText(reactiveHookName, "useCallback")) {
        const message = pinned(text([letters("React Hook "), reactiveHookName, DOES_NOTHING_WHEN]));
        self.reportProblem(cx, reactiveHook, message, null);
      }
      return;
    }
    const callback2 = withoutAs(callback);
    const kind2 = callback2.kind();
    let function_: Func | null;
    if (kind2.kind === ExprKindTag.Fn) {
      function_ = kind2.value;
    } else if (kind2.kind === ExprKindTag.Ident) {
      const callbackName = kind2.value;
      if (!(declaredDependenciesNode !== null && !hasNoDependencies)) return;
      const kind = declaredDependenciesNode.kind();
      if (kind.kind === ExprKindTag.Array) {
        const elements = kind.value;
        if (elements.some(Expr, element => element.asIdent()?.eq2(callbackName) === true)) return;
      }
      const variable = nodeScope({ kind: NodeKind.Expr, value: callback2 }).getName(callbackName);
      if (variable === null) return;
      const file = variable.file;
      const variable2 = variable.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file).declarationsOf(variable2) : [];
      const variableFile = variable.file;
      const variable3 = variable.variable();
      const decls2: Lasting<Decl[]> = variable3 !== null ? semanticVariables(variableFile).declarationsOf(variable3) : [];
      let found: Declaration | null = null;
      for (const item of decls2) {
        found = newDeclaration(variableFile, item);
        break;
      }
      if (found !== null && found.kind === DeclarationTag.Param) {
        self.reportProblem(cx, reactiveHook, pinned(text([letters("React Hook "), reactiveHookName, RECEIVED_A_FUNCTION])), null);
        return;
      }
      if (found !== null && found.kind === DeclarationTag.Fn && found.value.kind() === FnKind.Decl && found.value.hasBody()) {
        function_ = found.value;
      } else if (found !== null && found.kind === DeclarationTag.Var) {
        const declarator = declaratorOf(variable);
        if (declarator !== null) {
          const f = (it: [VarDecl, Pat]): Func | null => {
            const init = it[0].init();
            if (init === null) return null;
            return init.asFn();
          };
          function_ = f(declarator);
        } else {
          function_ = null;
        }
      } else {
        function_ = null;
      }
    } else {
      self.reportProblem(cx, reactiveHook, pinned(text([letters("React Hook "), reactiveHookName, RECEIVED_A_FUNCTION])), null);
      return;
    }
    if (function_ !== null) {
      self.visitFunctionWithDependencies(function_, declaredDependenciesNode, reactiveHook, reactiveHookName, isEffect, isAutoDepsHook, cx);
      return;
    }
    // Something unusual: suggest the function itself as a dependency.
    const callbackName = callback2.asIdent();
    if (!(callbackName !== null && declaredDependenciesNode !== null)) return;
    const message = pinned(
      text([
        letters("React Hook "),
        reactiveHookName,
        letters(" has a missing dependency: '"),
        callbackName.bytes(),
        letters("'. Either include it or remove the dependency array."),
      ]),
    );
    const array = pinned(text([letters("["), callbackName.bytes(), letters("]")]));
    const fix = pinned(new Fix(declaredDependenciesNode.span(), array.clone()));
    const description = pinned(text([letters("Update the dependencies array to be: "), array.bytes()]));
    self.reportProblem(cx, reactiveHook, message, [description, pinned(vecOf([fix]))]);
  }

  /**
   * `const [state, setState] = useState()`, `const ref = useRef()` and the like: values that React returns unchanged
   * on every render.
   */
  static isStableKnownHookValue(resolved: SemanticSymbol, state: Pinned<State>): boolean {
    const known = state.stableKnownValueCache.lookUp(resolved.index);
    if (known !== undefined) {
      return known;
    }
    const result = ExhaustiveDeps.computeIsStableKnownHookValue(resolved, state);
    state.stableKnownValueCache.insert(resolved.index, result);
    return result;
  }

  static computeIsStableKnownHookValue(resolved: SemanticSymbol, state: Pinned<State>): boolean {
    const varDecl = declaratorOf(resolved);
    if (varDecl === null) return false;
    const [declarator, identifier] = varDecl;
    const declaratorInit = declarator.init();
    const init = declaratorInit !== null ? withoutAs(declaratorInit) : null;
    if (init === null) return false;
    if (declarator.varKind() === VarKind.Const) {
      const tag = init.tag();
      if (tag === ExprTag.String || tag === ExprTag.Number || tag === ExprTag.Null) return true;
    }
    const kind = init.kind();
    if (kind.kind !== ExprKindTag.Call) return false;
    const call = kind.value;
    if (init.isChainRoot()) return false;
    const hookName2 = hookName(call.callee());
    if (hookName2 === null) return false;
    const name = hookName2[0];
    const id = declarator.pat();
    // The two elements, if it's `[a, b]`. An element only counts as the variable if it's a plain identifier.
    const idKind = id.kind();
    let pair: [PatElem, PatElem] | null;
    if (idKind.kind === PatKindTag.Array && idKind.value.getLen(PatElem) === 2) {
      const elements = idKind.value;
      const patElem = elements.first(PatElem);
      const elementsPatElem = elements.last(PatElem);
      pair = patElem !== null && elementsPatElem !== null ? [patElem, elementsPatElem] : null;
    } else {
      pair = null;
    }
    const bytes = name.bytes();
    if (isText(bytes, "useRef") && id.tag() === PatTag.Ident) return true;
    if (isText(bytes, "useEffectEvent") && id.tag() === PatTag.Ident) {
      const all = referenceList(resolved.file).ofVariable(resolved.index);
      const list = referenceList(resolved.file).all.all();
      for (const item of all) {
        const value = new Reference(resolved.file, list[item]).span().start;
        state.useEffectEventVariables.insert(value);
      }
      return true;
    }
    if (isText(bytes, "useState") || isText(bytes, "useReducer") || isText(bytes, "useActionState")) {
      if (pair === null) return false;
      const [first, second] = pair;
      if (second.pat()?.eq(identifier) === true && second.default() === null && !second.isRest()) {
        if (name.is("useState")) {
          const pat = first.pat();
          let stateVariable: StateVariable;
          if (pat === null) {
            stateVariable = { kind: StateVariableKind.Missing };
          } else {
            const name = pat.asIdent();
            if (name !== null && first.default() === null && !first.isRest()) {
              stateVariable = { kind: StateVariableKind.Ident, value: name };
            } else {
              stateVariable = { kind: StateVariableKind.Other };
            }
          }
          let writeCount: u32 = 0;
          const all = referenceList(resolved.file).ofVariable(resolved.index);
          const list = referenceList(resolved.file).all.all();
          for (const item of all) {
            const reference = new Reference(resolved.file, list[item]);
            writeCount = (writeCount + bitOf(reference.isWrite())) >>> 0;
            if (writeCount > 1) return false;
            state.setStateCallSites.insert(reference.span().start, stateVariable);
          }
        }
        return true;
      }
      if (first.pat()?.eq(identifier) === true && first.default() === null && !first.isRest() && name.is("useState")) {
        const all = referenceList(resolved.file).ofVariable(resolved.index);
        const list = referenceList(resolved.file).all.all();
        for (const item of all) {
          const value = new Reference(resolved.file, list[item]).span().start;
          state.stateVariables.insert(value);
        }
      }
      return false;
    }
    if (isText(bytes, "useTransition")) {
      if (pair === null) return false;
      const element = pair[1];
      return element.pat()?.eq(identifier) === true && element.default() === null && !element.isRest();
    }
    return false;
  }

  /** True for a function in the component that doesn't refer to anything that changes. */
  static isFunctionWithoutCapturedValues(resolved: SemanticSymbol, visit: Visit, state: Pinned<State>): boolean {
    const known = state.functionWithoutCapturedValueCache.lookUp(resolved.index);
    if (known !== undefined) {
      return known;
    }
    const result = ExhaustiveDeps.computeIsFunctionWithoutCapturedValues(resolved, visit, state);
    state.functionWithoutCapturedValueCache.insert(resolved.index, result);
    return result;
  }

  static computeIsFunctionWithoutCapturedValues(resolved: SemanticSymbol, visit: Visit, state: Pinned<State>): boolean {
    // The node of the scope to look for among the component's direct child scopes.
    const file = resolved.file;
    const variable = resolved.variable();
    const all: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
    const resolvedFile = resolved.file;
    const resolvedVariable = resolved.variable();
    const decls: Lasting<Decl[]> = resolvedVariable !== null ? semanticVariables(resolvedFile).declarationsOf(resolvedVariable) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(resolvedFile, decl);
      break;
    }
    let block: Node;
    if (found !== null && found.kind === DeclarationTag.Fn && found.value.kind() === FnKind.Decl && found.value.hasBody()) {
      const func = found.value;
      block = { kind: NodeKind.Func, value: func };
    } else if (found !== null && found.kind === DeclarationTag.Var) {
      const declarator = declaratorOf(resolved);
      const expr = declarator !== null ? declarator[0].init() : null;
      const exprKind = expr !== null ? expr.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Fn) {
        const func = exprKind.value;
        block = { kind: NodeKind.Func, value: func };
      } else if (exprKind !== null && exprKind.kind === ExprKindTag.Class) {
        const class_ = exprKind.value;
        block = { kind: NodeKind.Class, value: class_ };
      } else {
        return false;
      }
    } else {
      return false;
    }
    const node = block as Node;
    const ownScope = node.kind === NodeKind.Func ? node.value.scope() : node.kind === NodeKind.Class ? node.value.scope() : null;
    const scope: Scope | null = ownScope !== null ? scopeWithName(ownScope) : null;
    const functionScope: Scope | null = scope !== null ? (scope.parent()?.eq2(visit.componentScope) === true ? scope : null) : null;
    if (functionScope === null) return false;
    const { file: file2, id } = functionScope;
    const tree = scopeTree(file2);
    const variables = semanticVariables(file2);
    const inIt = referenceList(file2).inScopesInSomeOrder(id, functionScope.data().last);
    const list = referenceList(file2).all.all();
    for (const item of inIt) {
      const it = new Reference(file2, list[item]);
      const at = it.raw.variable;
      if (at < variables.list.length) {
        const variable = variables.list.room[at];
        if (!!tree.contains(id, variable.scope)) continue;
      }
      const symbol = it.symbol();
      if (symbol !== null && visit.isPure(symbol.scope()) && !ExhaustiveDeps.isStableKnownHookValue(symbol, state)) return false;
    }
    return true;
  }

  visitFunctionWithDependencies(
    node: Func,
    declaredDependenciesNode: Expr | null,
    reactiveHook: Expr,
    reactiveHookName: Bytes,
    isEffect: boolean,
    isAutoDepsHook: boolean,
    cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
  ): void {
    const self = this;
    // You can await here\n    const response = await MyAPI.getData(someId);\n    // ...\n  }\n  fetchData();\n\
    // Or [] if effect doesn't need props or state\n\n\
    //react.dev/link/hooks-data-fetching";
    if (isEffect && node.isAsync()) {
      self.reportProblem(
        cx,
        node.estreeSpan(),
        pinned(
          Buf.ofText(
            "Effect callbacks are synchronous to prevent race conditions. Put the async function inside:\n\nuseEffect(() => {\n  async function fetchData() {\n    // You can await here\n    const response = await MyAPI.getData(someId);\n    // ...\n  }\n  fetchData();\n}, [someId]); // Or [] if effect doesn't need props or state\n\nLearn more about data fetching with Hooks: https://react.dev/link/hooks-data-fetching",
          ),
        ),
        null,
      );
    }
    const functionScope = node.scope();
    if (functionScope === null) return;
    const scope = scopeWithName(functionScope);
    const iterator = pinned(scope.chain());
    let found: Scope | null = null;
    let count = 0;
    for (let next: Scope | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      if (next.kind() === ScopeKind.Function) {
        found = next;
        break;
      }
    }
    const componentScope = found;
    if (componentScope === null) return;
    const visit = new Visit(scope, componentScope);
    const hookText = reactiveHook.text();
    const dependencies = pinned(new Records<Dependency>());
    // Each key's index in `dependencies`.
    const dependencyByKey = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    const optionalChains: Gc<Ref<Pinned<OptionalChains>>> = new Ref<Pinned<OptionalChains>>(OptionalChains.default());
    // `ref.current` in the cleanup function that an effect returns.
    const currentRefsInEffectCleanup = pinned(new Vec<[Pinned<Buf>, Reference, Ident]>());
    const currentRefByKey = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    const owner = node.owner();
    const callbackParent: Expr | null = owner.kind === NodeKind.Expr ? nodeAsExpr(owner.value.parent()) : null;
    const scopes = pinned(vecOf<Scope>([scope]));
    while (scopes.length > 0) {
      const current = scopes.pop();
      const all = referenceList(current.file).inScopes(current.file, current.id, current.id);
      const list = referenceList(current.file).all.all();
      for (const item of all) {
        const reference = new Reference(current.file, list[item]);
        const referenceSymbol = reference.symbol();
        if (!(referenceSymbol !== null && visit.isPure(referenceSymbol.scope()))) continue;
        const referenceNode = reference.expr();
        if (referenceNode === null) continue;
        const dependencyNode = getDependency(referenceNode);
        const dependency = analyzePropertyChain(dependencyNode, optionalChains.value);
        if (dependency === null) continue;
        if (isEffect && dependencyNode.tag() === ExprTag.Ident && !dependencyNode.isJsxTagName()) {
          const currentName = currentOf(dependencyNode);
          if (currentName !== null && isInsideEffectCleanup(reference, node)) {
            const at = currentRefByKey.lookUp(dependency);
            let one: One<[Pinned<Buf>, Reference, Ident]> | null;
            if (at !== undefined) {
              one =
                at < currentRefsInEffectCleanup.length ? oneOf<[Pinned<Buf>, Reference, Ident]>(currentRefsInEffectCleanup.room, at) : null;
            } else {
              one = null;
            }
            if (one !== null) {
              const existing = one;
              existing[0] = [existing[0][0], reference, existing[0][2]];
              existing[0] = [existing[0][0], existing[0][1], currentName];
            } else {
              currentRefByKey.insert(dependency.clone(), currentRefsInEffectCleanup.length);
              currentRefsInEffectCleanup.push([dependency.clone(), reference, currentName]);
            }
          }
        }
        // `typeof a` in a type.
        if (dependencyNode.parent().kind === NodeKind.Type) continue;
        // The function itself, which isn't defined yet.
        if (callbackParent !== null) {
          const declarator = declaratorOf(referenceSymbol);
          const expr: Expr | null = declarator !== null ? declarator[0].init() : null;
          if (expr === null || callbackParent === null ? expr === null && callbackParent === null : expr.eq2(callbackParent)) continue;
        }
        const file = referenceSymbol.file;
        const variable = referenceSymbol.variable();
        const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
        const referenceSymbolFile = referenceSymbol.file;
        const referenceSymbolVariable = referenceSymbol.variable();
        const decls2: Lasting<Decl[]> =
          referenceSymbolVariable !== null ? semanticVariables(referenceSymbolFile).declarationsOf(referenceSymbolVariable) : [];
        let declaration: Declaration | null = null;
        for (const item of decls2) {
          declaration = newDeclaration(referenceSymbolFile, item);
          break;
        }
        if (declaration === null) continue;
        const dependencyByKeyIsSame = dependencyByKey.lookUp(dependency);
        let existing: Pinned<Dependency> | null;
        if (dependencyByKeyIsSame !== undefined) {
          const at = dependencyByKeyIsSame;
          existing = at < dependencies.length ? dependencies.room[at] : null;
        } else {
          existing = null;
        }
        if (existing !== null) {
          existing.references.push(reference);
        } else {
          dependencyByKey.insert(dependency.clone(), dependencies.length);
          dependencies.push(
            new Dependency(
              dependency.moved(),
              ExhaustiveDeps.isStableKnownHookValue(referenceSymbol, cx.state) ||
                ExhaustiveDeps.isFunctionWithoutCapturedValues(referenceSymbol, visit, cx.state),
              vecOf<Reference>([reference]),
            ),
          );
        }
      }
      const at = scopes.length;
      const { file, id } = current;
      const scopes2 = scopeTree(file).scopes;
      const next = (id + 1) >>> 0;
      const last = current.data().last;
      let next2: u32 = next;
      const next3 = (): Scope | null => {
        while (next2 <= last) {
          const child = next2;
          if (child >= scopes2.length) return null;
          const data = scopes2.room[child];
          next2 = (data.last + 1) >>> 0;
          if (data.parent === id) return Scope.new(file, child);
        }
        return null;
      };
      for (let item = next3(); item !== null; item = next3()) {
        scopes.push(item);
      }
      reversePart(scopes.room, at, scopes.length);
    }
    const all = currentRefsInEffectCleanup.all();
    for (const [dependency, reference, currentName] of all) {
      // Check whether React sets the ref or the code does.
      const referenceSymbol = reference.symbol();
      if (referenceSymbol !== null) {
        const ofVariable = referenceList(referenceSymbol.file).ofVariable(referenceSymbol.index);
        const list = referenceList(referenceSymbol.file).all.all();
        const found = ofVariable.some(item => {
          const it = new Reference(referenceSymbol.file, list[item]);
          const expr = it.expr();
          return (
            expr !== null && currentOf(expr) !== null && isSomeAnd(parentMember(expr), parentMember2 => isLeftOfAssignment(parentMember2))
          );
        });
        if (found) continue;
      }
      const message = pinned(text([letters("The ref value '"), dependency.bytes(), CURRENT_WILL_LIKELY, dependency.bytes(), CURRENT_TO_A]));
      self.reportProblemIdent(cx, currentName, message, null);
    }
    // Assignments to the component's variables are lost after the render.
    let hasStaleAssignments: boolean = false;
    for (const dependency of dependencies.all()) {
      const references = dependency.references.all();
      let expr: Expr | null = null;
      for (const reference of references) {
        const writeExpr = reference.writeExpr();
        if (writeExpr !== null) {
          expr = writeExpr;
          break;
        }
      }
      const writeExpr = expr;
      if (writeExpr !== null) {
        hasStaleAssignments = true;
        const message = pinned(
          text([
            letters("Assignments to the '"),
            dependency.key.bytes(),
            letters("' variable from inside React Hook "),
            hookText,
            WILL_BE_LOST,
            hookText,
            letters("."),
          ]),
        );
        self.reportProblem(cx, writeExpr, message, null);
      }
    }
    if (hasStaleAssignments) return;
    if (declaredDependenciesNode === null) {
      if (isAutoDepsHook) return;
      // Calling `setState` directly in an effect without dependencies tends to loop.
      const dependencys = dependencies.all();
      let dependency: Pinned<Dependency> | null = null;
      for (const dependency2 of dependencys) {
        const references = dependency2.references.all();
        let holds: boolean = false;
        for (const reference of references) {
          const k = reference.spannedSpan().start;
          if (cx.state.setStateCallSites.has(k)) {
            const iterator = pinned(reference.scope().chain());
            let scope: Scope | null = null;
            for (let next: Scope | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
              if (next.kind() === ScopeKind.Function) {
                scope = next;
                break;
              }
            }
            if (scope !== null && nodeEq(scope.node(), { kind: NodeKind.Func, value: node })) {
              holds = true;
              break;
            }
          }
        }
        if (holds) {
          dependency = dependency2;
          break;
        }
      }
      if (dependency !== null) {
        const suggested = collectRecommendations(dependencies.all(), [], true).suggested;
        const list = pinned(join(suggested.all(), letters(", ")));
        const message = pinned(
          text([
            letters("React Hook "),
            reactiveHookName,
            letters(" contains a call to '"),
            dependency.key.bytes(),
            WITHOUT_A_LIST,
            list.bytes(),
            letters("] as a second argument to the "),
            reactiveHookName,
            letters(" Hook."),
          ]),
        );
        const fix = pinned(new Fix(Span.empty(node.estreeSpan().end), text([letters(", ["), list.bytes(), letters("]")])));
        const description = pinned(text([letters("Add dependencies array: ["), list.bytes(), letters("]")]));
        self.reportProblem(cx, reactiveHook, message, [description, pinned(vecOf<Pinned<Fix>>([fix]))]);
      }
      return;
    }
    if (isAutoDepsHook && declaredDependenciesNode.tag() === ExprTag.Null) return;
    const declaredDependencies = pinned(new Vec<DeclaredDependency>());
    const kind = declaredDependenciesNode.kind();
    let array: List<Expr> | null;
    switch (kind.kind) {
      case ExprKindTag.Array:
        array = kind.value;
        break;
      case ExprKindTag.As: {
        const expr = kind.expr;
        if (!declaredDependenciesNode.isAngleBracketAssertion()) {
          const kind = expr.kind();
          if (kind.kind === ExprKindTag.Array) {
            array = kind.value;
          } else {
            array = null;
          }
          break;
        }
        array = null;
        break;
      }
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        if (!declaredDependenciesNode.isAngleBracketAssertion()) {
          const kind = expr.kind();
          if (kind.kind === ExprKindTag.Array) {
            array = kind.value;
          } else {
            array = null;
          }
          break;
        }
        array = null;
        break;
      }
      default:
        array = null;
    }
    if (array === null) {
      const message = pinned(text([letters("React Hook "), hookText, WAS_PASSED_A]));
      self.reportProblem(cx, declaredDependenciesNode, message, null);
    }
    const lists: Lasting<List<Expr>[]> = array !== null ? [array] : [];
    for (const part of lists) {
      for (const declared of part.each(Expr)) {
        if (declared.isMissing()) continue;
        if (declared.tag() === ExprTag.Spread) {
          const message = pinned(text([letters("React Hook "), hookText, HAS_A_SPREAD]));
          self.reportProblem(cx, declared, message, null);
          continue;
        }
        if (declared.tag() === ExprTag.Ident) {
          const value = declared.span().start;
          if (cx.state.useEffectEventVariables.find(value) !== null) {
            const message = pinned(text([FUNCTIONS_RETURNED_FROM, declared.text(), letters("` from the list.")]));
            const fix = pinned(new Fix(declared.span(), new Buf()));
            const description = pinned(text([letters("Remove the dependency `"), declared.text(), letters("`")]));
            self.reportProblem(cx, declared, message, [description, pinned(vecOf<Pinned<Fix>>([fix]))]);
          }
        }
        const key: Pinned<Buf> | null = analyzePropertyChain(declared, null);
        if (key === null) {
          const tag = declared.tag();
          let isLiteral: boolean;
          switch (tag) {
            case ExprTag.String:
            case ExprTag.Number:
            case ExprTag.BigInt:
            case ExprTag.True:
            case ExprTag.False:
            case ExprTag.Null:
            case ExprTag.Regex:
              isLiteral = true;
              break;
            default:
              isLiteral = false;
          }
          const value: Name | null = declared.asString();
          let message: Pinned<Buf>;
          done2: {
            if (value !== null) {
              if (value.bytes().length !== 0) {
                const k: Bytes = value.bytes();
                const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
                state.writeUsize(k.length);
                state.write(k);
                if (
                  dependencyByKey.rows.places.find(state.finish(), (i: usize): boolean =>
                    isSame(dependencyByKey.rows.keys.room[i].bytes(), k),
                  ) !== null
                ) {
                  message = text([
                    letters("The "),
                    declared.text(),
                    BYTES_LITERAL_IS_NOT_A_VALID_DEPEND,
                    value.bytes(),
                    letters(" in the array instead?"),
                  ]);
                  break done2;
                }
              }
            }
            if (isLiteral) message = text([letters("The "), declared.text(), BYTES_LITERAL_IS_NOT_A_VALID_DEPEND_2]);
            else message = text([letters("React Hook "), hookText, HAS_A_COMPLEX]);
          }
          self.reportProblem(cx, declared, message, null);
          continue;
        }
        let maybeId: Expr = declared;
        for (;;) {
          const kind: ExprKind = maybeId.kind();
          if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) break;
          maybeId = kind.obj;
        }
        const reference: Reference | null = maybeId.reference();
        const isDeclaredInComponent =
          reference === null || isSomeAnd(reference.symbol(), symbol2 => componentScope.contains(symbol2.scope()));
        declaredDependencies.push(new DeclaredDependency(key, !isDeclaredInComponent));
      }
    }
    const recommendations = collectRecommendations(dependencies.all(), declaredDependencies.all(), isEffect);
    const { suggested, unnecessary, duplicate, missing } = recommendations;
    let suggestedDeps: Pinned<Vec<Pinned<Buf>>> = suggested;
    if (duplicate.length + missing.length + unnecessary.length === 0) {
      // Check for dependencies that are new on every render.
      self.reportConstructions(visit, declaredDependencies.all(), declaredDependenciesNode, reactiveHookName, cx);
      return;
    }
    // Only an effect can have a reason to list more dependencies than it uses.
    if (!isEffect && missing.length !== 0) suggestedDeps = collectRecommendations(dependencies.all(), [], isEffect).suggested;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, declaredDependencies.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (allFrom(from, end, i => orderOfBytes(declaredDependencies.room[i - 1].key.bytes(), declaredDependencies.room[i].key.bytes()) <= 0))
      sortSlice_VecU8(suggestedDeps.all());
    const dependencyWithKey = (key: Bytes): Pinned<Dependency> | null => {
      const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
      state.writeUsize(key.length);
      state.write(key);
      const dependencyByKeyIsSame: usize | null = dependencyByKey.rows.places.find(state.finish(), (i: usize): boolean =>
        isSame(dependencyByKey.rows.keys.room[i].bytes(), key),
      );
      if (dependencyByKeyIsSame !== null) {
        const at = dependencyByKey.rows.values.room[dependencyByKeyIsSame];
        return at < dependencies.length ? dependencies.room[at] : null;
      }
      return null;
    };
    const getWarningMessage = (deps: Lasting<Pinned<Buf>[]>, singlePrefix: string, label: string, fixVerb: string): Pinned<Buf> | null => {
      if (deps.length === 0) return null;
      const isMany = deps.length > 1;
      const sorted = pinned(vecOf<Pinned<Buf>>(deps.map(x => pinned(x.clone()))));
      sortSlice_VecU8(sorted.all());
      const bufs: Lasting<Pinned<Buf>[]> = sorted.all();
      const quoted = pinned(new Vec<Pinned<Buf>>());
      quoted.reserve(bufs.length);
      for (const buf of bufs) {
        const path = buf.bytes();
        quoted.push(text([letters("'"), optionalChains.value.format(path).bytes(), letters("'")]));
      }
      return text([
        isMany ? NOTHING : bytesNear(singlePrefix),
        isMany ? NOTHING : letters(" "),
        bytesNear(label),
        isMany ? letters(" dependencies: ") : letters(" dependency: "),
        joinEnglish(quoted.all()).bytes(),
        letters(". Either "),
        bytesNear(fixVerb),
        isMany ? letters(" them") : letters(" it"),
        letters(" or remove the dependency array."),
      ]);
    };
    let extraWarning: Pinned<Buf> = new Buf();
    if (unnecessary.length !== 0) {
      const badRef: Pinned<Buf> | null = unnecessary.all().find(item => endsWithText(item.bytes(), ".current")) ?? null;
      if (badRef !== null) {
        // Not for something that was just moved into the function.
        extraWarning = text([letters(" Mutable values like '"), badRef.bytes(), AREN_T_VALID]);
      } else {
        const declaredDependency: DeclaredDependency | null = declaredDependencies.all().find(item => item.isExternal) ?? null;
        if (declaredDependency !== null) {
          const dep = declaredDependency.key;
          if (scope.getBytes(dep.bytes()) === null) extraWarning = text([letters(" Outer scope values like '"), dep.bytes(), AREN_T_VALID]);
        }
      }
    }
    // `props.foo()` makes `props` a dependency, because it's the call's `this`.
    if (extraWarning.length === 0 && missing.all().some(x => isText(x.bytes(), "props"))) {
      const props: Pinned<Dependency> | null = dependencyWithKey(letters("props"));
      if (props !== null) {
        if (
          props.references.all().every(x => {
            const expr: Expr | null = x.expr();
            return expr !== null && parentMember(expr) !== null;
          })
        ) {
          extraWarning = text([
            HOWEVER_PROPS_WILL,
            reactiveHookName,
            letters(" call and refer to those specific props inside "),
            hookText,
            letters("."),
          ]);
        }
      }
    }
    if (extraWarning.length === 0) {
      // A prop that's called but not listed. Its author may not know about `useCallback`.
      const bufs: Lasting<Pinned<Buf>[]> = missing.all();
      let badRef: Pinned<Buf> | null = null;
      for (const buf2 of bufs) {
        const topScopeRef: SemanticSymbol | null = componentScope.getBytes(buf2.bytes());
        const usedDep: Pinned<Dependency> | null = dependencyWithKey(buf2.bytes());
        if (usedDep !== null) {
          const usedDepSymbol: SemanticSymbol | null = usedDep.references.length > 0 ? usedDep.references.room[0].symbol() : null;
          let holds: boolean =
            usedDepSymbol === null || topScopeRef === null ? usedDepSymbol === null && topScopeRef === null : usedDepSymbol.eq(topScopeRef);
          if (holds) {
            let declaration: Declaration | null;
            if (topScopeRef !== null) {
              const file = topScopeRef.file;
              const variable: VariablesVariable | null = topScopeRef.variable();
              const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
              const topScopeRefFile = topScopeRef.file;
              const topScopeRefVariable: VariablesVariable | null = topScopeRef.variable();
              const decls2: Lasting<Decl[]> =
                topScopeRefVariable !== null ? semanticVariables(topScopeRefFile).declarationsOf(topScopeRefVariable) : [];
              let declaration2: Declaration | null = null;
              for (const item of decls2) {
                declaration2 = newDeclaration(topScopeRefFile, item);
                break;
              }
              declaration = declaration2;
            } else {
              declaration = null;
            }
            holds = declaration !== null && declaration.kind === DeclarationTag.Param;
          }
          let holds2: boolean = holds;
          if (holds2) {
            holds2 = usedDep.references.all().some(x => {
              const expr: Expr | null = x.expr();
              return expr !== null && isCallee(expr);
            });
          }
          if (holds2) {
            badRef = buf2;
            break;
          }
        }
      }
      if (badRef !== null) extraWarning = text([letters(" If '"), badRef.bytes(), CHANGES_TOO_OFTEN]);
    }
    if (extraWarning.length === 0)
      extraWarning = setStateRecommendation(missing.all(), dependencyWithKey, componentScope, cx.state) ?? pinned(new Buf());
    const warningMessage: Pinned<Buf> | null = getWarningMessage(missing.all(), "a", "missing", "include");
    const warning: Pinned<Buf> | null =
      warningMessage ??
      getWarningMessage(unnecessary.all(), "an", "unnecessary", "exclude") ??
      getWarningMessage(duplicate.all(), "a", "duplicate", "omit");
    if (warning === null) return;
    const bufs: Lasting<Pinned<Buf>[]> = suggestedDeps.all();
    const quoted = pinned(new Vec<Pinned<Buf>>());
    quoted.reserve(bufs.length);
    for (const buf of bufs) {
      const path = buf.bytes();
      quoted.push(optionalChains.value.format(path));
    }
    const array2 = pinned(text([letters("["), join(quoted.all(), letters(", ")).bytes(), letters("]")]));
    const fix = pinned(new Fix(declaredDependenciesNode.span(), array2.clone()));
    const description = pinned(text([letters("Update the dependencies array to be: "), array2.bytes()]));
    const message = pinned(text([letters("React Hook "), hookText, letters(" has "), warning.bytes(), extraWarning.bytes()]));
    self.reportProblem(cx, declaredDependenciesNode, message, [description, pinned(vecOf<Pinned<Fix>>([fix]))]);
  }

  /** `scanForConstructions`, plus the reports about what it finds. */
  reportConstructions(
    visit: Visit,
    declaredDependencies: Lasting<DeclaredDependency[]>,
    declaredDependenciesNode: Expr,
    reactiveHookName: Bytes,
    cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
  ): void {
    const self = this;
    for (const declaredDependency of declaredDependencies) {
      const key = declaredDependency.key;
      const variable = visit.componentScope.getBytes(key.bytes());
      if (variable === null) continue;
      const file = variable.file;
      const variable2 = variable.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file).declarationsOf(variable2) : [];
      const variableFile = variable.file;
      const variable3 = variable.variable();
      const decls: Lasting<Decl[]> = variable3 !== null ? semanticVariables(variableFile).declarationsOf(variable3) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(variableFile, decl);
        break;
      }
      let construction: Span;
      let depType: string;
      let init: Expr | null;
      if (found !== null && found.kind === DeclarationTag.Var) {
        const varDecl = declaratorOf(variable);
        if (!(varDecl !== null && varDecl[0].pat().tag() === PatTag.Ident)) continue;
        const declarator = varDecl[0];
        const declaratorInit = declarator.init();
        if (declaratorInit === null) continue;
        const f = (it: Expr): [Expr, string] | null => {
          const constructionExpressionType = getConstructionExpressionType(it);
          if (constructionExpressionType === null) return null;
          return [it, constructionExpressionType];
        };
        const expr = f(declaratorInit);
        if (expr === null) continue;
        const [exprInit, exprDepType] = expr;
        construction = declarator.span();
        depType = exprDepType;
        init = exprInit;
      } else {
        if (found !== null && found.kind === DeclarationTag.Fn && found.value.kind() === FnKind.Decl && found.value.hasBody()) {
          construction = found.value.estreeSpan();
          depType = "function";
          init = null;
        } else if (found !== null && found.kind === DeclarationTag.Class && found.value.owner().kind === NodeKind.Stmt) {
          construction = found.value.estreeSpan();
          depType = "class";
          init = null;
        } else {
          continue;
        }
      }
      const isUsedOutside = isUsedOutsideOfHook(variable, visit.scope, declaredDependenciesNode);
      let wrapperHook: string;
      let constructionType: string;
      if (depType === "function") {
        wrapperHook = "useCallback";
        constructionType = "definition";
      } else {
        wrapperHook = "useMemo";
        constructionType = "initialization";
      }
      const defaultAdvice = pinned(
        text([
          letters("rap the "),
          bytesNear(constructionType),
          letters(" of '"),
          key.bytes(),
          letters("' in its own "),
          bytesNear(wrapperHook),
          letters("() Hook."),
        ]),
      );
      const advice = isUsedOutside
        ? pinned(text([letters("To fix this, w"), defaultAdvice.bytes()]))
        : pinned(text([letters("Move it inside the "), reactiveHookName, letters(" callback. Alternatively, w"), defaultAdvice.bytes()]));
      const causation = depType === "conditional" || depType === "logical expression" ? letters("could make") : letters("makes");
      const line = String(lineOf(cx.base.file, declaredDependenciesNode.span().start));
      const message = pinned(
        text([
          letters("The '"),
          key.bytes(),
          letters("' "),
          bytesNear(depType),
          letters(" "),
          causation,
          letters(" the dependencies of "),
          reactiveHookName,
          letters(" Hook (at line "),
          bytesNear(line),
          letters(") change on every render. "),
          advice.bytes(),
        ]),
      );
      // Only for a function stored in a variable, because an object may be mutated later and a declaration is
      // hoisted.
      let suggestion: [Pinned<Buf>, Pinned<Vec<Pinned<Fix>>>] | null;
      if (init !== null && isUsedOutside && depType === "function") {
        const fixes = pinned(
          vecOf<Pinned<Fix>>([
            new Fix(Span.empty(init.span().start), Buf.ofText("useCallback(")),
            new Fix(Span.empty(init.span().end), Buf.ofText(")")),
          ]),
        );
        suggestion = [text([letters("W"), defaultAdvice.bytes()]), fixes];
      } else {
        suggestion = null;
      }
      self.reportProblem(cx, construction, message, suggestion);
    }
  }
}

/** Upstream has no message ids and builds its messages by concatenation. */
const TEXT: Message = Message.new("", "{{text}}");

/** The first element of the pattern in `const [state, setState] = useState()`. */
const enum StateVariableKind {
  /** A hole. */
  Missing,
  Ident,
  Other,
}
type StateVariable =
  | { readonly kind: StateVariableKind.Missing }
  | { readonly kind: StateVariableKind.Ident; readonly value: Name }
  | { readonly kind: StateVariableKind.Other };

export class State implements Value {
  constructor(
    /** The calls to hooks that take dependencies. */
    readonly calls: Inline<Pinned<Vec<Expr>>>,
    /** `settings["react-hooks"].additionalEffectHooks` */
    readonly additionalHooks: Pinned<Regex> | null,
    /** The fields below carry over from one call to the next. An identifier is keyed by its start offset. */
    readonly setStateCallSites: Inline<Pinned<HashMap<u32, StateVariable, typeof OfU32>>>,
    readonly stateVariables: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    readonly useEffectEventVariables: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    readonly stableKnownValueCache: Inline<Pinned<HashMap<usize, boolean, typeof OfUsize>>>,
    readonly functionWithoutCapturedValueCache: Inline<Pinned<HashMap<usize, boolean, typeof OfUsize>>>,
    /** Caches the innermost enclosing function, or call whose callee is an identifier. */
    readonly enclosingCallOrFunction: Inline<Pinned<AncestorMemo<Node>>>,
    readonly oxlint: Inline<Pinned<Memo>>,
  ) {}

  moved(): State {
    return new State(
      this.calls.moved(),
      this.additionalHooks,
      this.setStateCallSites.moved(),
      this.stateVariables.moved(),
      this.useEffectEventVariables.moved(),
      this.stableKnownValueCache.moved(),
      this.functionWithoutCapturedValueCache.moved(),
      this.enclosingCallOrFunction.moved(),
      this.oxlint.moved(),
    );
  }

  static default(): State {
    "use inline";
    return new State(
      /* calls */ new Vec<Expr>(),
      /* additionalHooks */ null,
      /* setStateCallSites */ HashMap.default2(OfU32),
      /* stateVariables */ HashSet.default2(OfU32),
      /* useEffectEventVariables */ HashSet.default2(OfU32),
      /* stableKnownValueCache */ HashMap.default2(OfUsize),
      /* functionWithoutCapturedValueCache */ HashMap.default2(OfUsize),
      /* enclosingCallOrFunction */ AncestorMemo.default(),
      /* oxlint */ Memo.default(),
    );
  }
}

class Dependency implements Value {
  constructor(
    readonly key: Inline<Pinned<Buf>>,
    public isStable: boolean,
    readonly references: Inline<Pinned<Vec<Reference>>>,
  ) {}

  moved(): Dependency {
    return new Dependency(this.key.moved(), this.isStable, this.references.moved());
  }

  become(this: Pinned<Dependency>, other: Dependency): void {
    this.key.become(other.key);
    this.isStable = other.isStable;
    this.references.become(other.references);
  }
}

class DeclaredDependency implements Value {
  constructor(
    readonly key: Pinned<Buf>,
    /** True if it's declared outside the component. */
    readonly isExternal: boolean,
  ) {}
}

function text(parts: Lasting<Bytes[]>): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  return all.moved();
}

function join(items: Lasting<Pinned<Buf>[]>, separator: Bytes): Buf {
  "use inline";
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of items) {
    if (!isFirst) all.add(separator);
    isFirst = false;
    all.add(item.bytes());
  }
  return all.moved();
}

function joinEnglish(items: Lasting<Pinned<Buf>[]>): Buf {
  const out = pinned(new Buf());
  for (let i = 0; i < items.length; i++) {
    out.add(items[i].bytes());
    if (i === 0 && items.length === 2) out.addShort(0x20646e6120n, 5);
    else if (i + 2 === items.length && items.length > 2) out.addShort(0x20646e61202cn, 6);
    else if (i + 1 < items.length) out.addShort(0x202cn, 2);
  }
  return out.moved();
}

/** Strips the `as T` wrappers. */
function withoutAs(e: Expr): Expr {
  for (;;) {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.As && !e.isAngleBracketAssertion()) e = kind.expr;
    else if (kind.kind === ExprKindTag.AsConst && !e.isAngleBracketAssertion()) e = kind.value;
    else return e;
  }
}

/** `MemberExpression` */
function isMemberExpression(e: Expr): boolean {
  const tag = e.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && !e.isJsxTagName() && !e.isInTypeQuery();
}

/** Returns `e`'s parent if it's a `MemberExpression`. */
function parentMember(e: Expr): Expr | null {
  "use inline";
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!e.isChainRoot() && isMemberExpression(parent2)) return parent2;
  }
  return null;
}

/** True if `e.parent` is a call and `e` is its callee. */
function isCallee(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!e.isChainRoot()) {
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        if (call.callee().eq2(e)) return true;
      }
      return false;
    }
  }
  return false;
}

/** True if `e.parent` is an `AssignmentExpression` and `e` is its left side. */
function isLeftOfAssignment(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!e.isChainRoot()) {
      const kind = parent2.kind();
      return kind.kind === ExprKindTag.Assign && kind.target.eq2(e) && !parent2.isAssignmentTarget();
    }
  }
  return false;
}

/** Returns the `current` in `e.current`, where `e` is the object. */
function currentOf(e: Expr): Ident | null {
  const member = parentMember(e);
  if (member === null) return null;
  const kind = member.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.eq2(e) && name.name.is("current")) return name;
  }
  return null;
}

/**
 * With `()` marking the node passed in and the node returned: `(props)` returns `(props)`, `(props).foo` returns
 * `(props.foo)`, `(props).foo.bar` returns `(props.foo.bar)`.
 */
function getDependency(node: Expr): Expr {
  for (;;) {
    const parent = parentMember(node);
    if (parent !== null) {
      const kind = parent.kind();
      if (kind.kind === ExprKindTag.Dot) {
        const { obj, name } = kind;
        if (obj.eq2(node) && !name.name.is("current") && !startsWithText(name.bytes(), "#") && !isCallee(parent)) {
          node = parent;
          continue;
        }
      }
    }
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Dot) {
      const obj = kind.obj;
      if (isLeftOfAssignment(node)) return obj;
    }
    if (kind.kind === ExprKindTag.Index) {
      const obj = kind.obj;
      if (isLeftOfAssignment(node)) return obj;
    }
    return node;
  }
}

/**
 * For the paths `foo`, `foo.bar`, `foo.bar.baz`: whether every use of the last member is optional. Stored as a tree,
 * so a path of n members takes n entries.
 */
class OptionalChains implements Value {
  constructor(
    /** Maps (parent path's number, or 0 for a variable; last name) to the path's number. */
    readonly paths: Inline<Pinned<HashMap<[u32, Bytes], u32, typeof OfU32AndBytes>>>,
    /** Indexed by the path's number minus 1. `null` means the path only occurs as a prefix of other paths. */
    readonly isOptional: Inline<Pinned<Vec<boolean | null>>>,
  ) {}

  static default(): OptionalChains {
    "use inline";
    return new OptionalChains(HashMap.default2(OfU32AndBytes), new Vec<boolean | null>());
  }

  member(this: Pinned<OptionalChains>, parentPath: u32, name: Bytes): u32 {
    return this.paths.getOrInsertWith([parentPath, name], () => {
      this.isOptional.push(null);

      return this.isOptional.length;
    });
  }

  /** A path is optional only if all its uses are. */
  addUse(this: Pinned<OptionalChains>, path: u32, isOptional: boolean): void {
    if (path >= 1) {
      const it = path - 1;
      const known: Aim<boolean | null> | null = it < this.isOptional.length ? oneOf<boolean | null>(this.isOptional.room, it) : null;
      if (known !== null) aim<boolean | null>(known, isOptional && !(aimed<boolean | null>(known) === false));
    }
  }

  /** Prints `path` with `?.` wherever all uses of a member are optional. */
  format(this: Pinned<OptionalChains>, path: Bytes): Buf {
    const out = pinned(new Buf(path.length + 2));
    let at: u32 | null = 0;
    const iterator = split(path, letters("."));
    let count = 0;
    for (;;) {
      const member = iterator.iteratorNext();
      if (member === null) break;
      const i = count++;
      const x = at;
      if (x !== null) {
        at = this.paths.get([x, member]);
      } else {
        at = null;
      }
      if (i !== 0) {
        const x = at;
        let x2: boolean | null;
        if (x !== null) {
          const f = (at: u32): boolean | null => {
            const at2 = at - 1;
            if (at2 >= this.isOptional.length) return null;
            return this.isOptional.room[at2];
          };
          x2 = f(x);
        } else {
          x2 = null;
        }
        const isOptional = x2 === true;
        out.add(isOptional ? letters("?.") : letters("."));
      }
      out.add(member);
    }
    return out.moved();
  }
}

/** Returns the names in `foo.bar?.[baz.qux]`, in this order, or `null` where upstream throws. */
function namesOfPropertyChain(node: Expr): Pinned<Vec<Bytes>> | null {
  const names = pinned(new Vec<Bytes>(64));
  const stack = pinned(new Vec<Next>(80));
  stack.push({ kind: NextKind.Chain, value: node });
  while (stack.length > 0) {
    const next = stack.pop();
    if (next.kind !== NextKind.Chain) {
      const name = next.value;
      names.push(name);
      continue;
    }
    const node = next.value;
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        names.push(name.bytes());
        continue;
      }
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        if (!startsWithText(name.bytes(), "#")) {
          stack.push({ kind: NextKind.Name, value: name.bytes() });
          // Upstream doesn't check `computed` inside a `ChainExpression`.
          stack.push({ kind: NextKind.Chain, value: obj });
          continue;
        }
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        if (node.isChainRoot()) {
          stack.push({ kind: NextKind.Chain, value: index });
          stack.push({ kind: NextKind.Chain, value: obj });
          continue;
        }
        break;
      }
    }
    return null;
  }
  return names;
}

const enum NextKind {
  Chain,
  Name,
}
type Next = { readonly kind: NextKind.Chain; readonly value: Expr } | { readonly kind: NextKind.Name; readonly value: Bytes };

/**
 * `foo` returns `foo`, `foo.bar` returns `foo.bar`, `foo?.bar.baz` returns `foo.bar.baz`. Returns `null` where
 * upstream throws.
 */
function analyzePropertyChain(node: Expr, optionalChains: Pinned<OptionalChains> | null): Pinned<Buf> | null {
  if (optionalChains === null) {
    const names = namesOfPropertyChain(node);
    if (names !== null) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const name of names.all()) {
        if (!isFirst) all.push(ch("."));
        isFirst = false;
        all.add(name);
      }
      return all;
    }
    return null;
  }
  // Each member's names and whether it's optional, last member first.
  const members = pinned(new Vec<[Pinned<Vec<Bytes>>, boolean]>(64));
  let object = node;
  let variable: Bytes;
  outer: for (;;) {
    const kind = object.kind();
    let expr: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Ident:
          variable = kind.value.bytes();
          break outer;
        case ExprKindTag.Dot: {
          const { obj, name, chain } = kind;
          if (!startsWithText(name.bytes(), "#")) {
            const bytess = pinned(new Vec<Bytes>(64));
            bytess.push(name.bytes());
            members.push([bytess, chain === Chain.Start]);
            expr = obj;
            break matched;
          }
          break;
        }
        case ExprKindTag.Index: {
          const { obj, index, chain } = kind;
          if (object.isChainRoot()) {
            const names = namesOfPropertyChain(index);
            if (names === null) return null;
            members.push([names, chain === Chain.Start]);
            expr = obj;
            break matched;
          }
          break;
        }
      }
      return null;
    }
    object = expr;
  }
  const result = pinned(Buf.of(variable));
  let path: u32 = optionalChains.member(0, variable);
  optionalChains.addUse(path, false);
  const all = members.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const [names, isOptional] = all[i];
    for (const name of names.all()) {
      result.push(ch("."));
      result.add(name);
      path = optionalChains.member(path, name);
    }
    optionalChains.addUse(path, isOptional);
  }
  return result;
}

/** Fast pre-check: the callee is an identifier or a member of one. Two loads rule out nearly every other call. */
function mayBeHook(callee: Expr): boolean {
  "use inline";
  const tag = callee.tag();
  if (tag === ExprTag.Ident) return true;
  if (tag === ExprTag.Dot) {
    const calleeObject = callee.object();
    return calleeObject !== null && calleeObject.tag() === ExprTag.Ident;
  }
  return false;
}

/** Returns the name of the hook that `callee` refers to, and whether it's written `React.name`. */
function hookName(callee: Expr): [Name, boolean] | null {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return [name, false];
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.isIdent("React") && !startsWithText(name.bytes(), "#")) return [name.name, true];
  }
  return null;
}

/** `/Effect($|[^a-z])/.test(name)` */
function isEffectName(name: Bytes): boolean {
  let rest = name;
  for (;;) {
    const at = indexOf(rest, letters("Effect"));
    if (at === null) break;
    rest = cut(rest, at + 6);
    if (!(rest.length > 0 && isAsciiLower(rest[0]))) return true;
  }
  return false;
}

/** Returns the kind of value the expression creates, if it creates a new one every time it runs. */
function getConstructionExpressionType(e: Expr): string | null {
  const isConstruction = (first: Expr, second: Expr | null): boolean => {
    // True if one of the values that `first` or `second` can evaluate to is of such a kind.
    const exprs: Lasting<Expr[]> = second !== null ? [second] : [];
    const values = pinned(new Vec<Expr>(96));
    for (const item of [first] as const) values.push(item);
    values.add(exprs);
    while (values.length > 0) {
      const value = values.pop();
      const kind = withoutAs(value).kind();
      switch (kind.kind) {
        case ExprKindTag.Cond:
          values.pushAll(kind.yes, kind.no);
          continue;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            values.pushAll(kind.left, kind.right);
            continue;
          }
          break;
        case ExprKindTag.Assign:
          values.push(kind.value);
          continue;
        case ExprKindTag.Object:
        case ExprKindTag.Array:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Jsx:
        case ExprKindTag.New:
        case ExprKindTag.Regex:
          return true;
      }
    }
    return false;
  };
  const kind = withoutAs(e).kind();
  switch (kind.kind) {
    case ExprKindTag.Object:
      return "object";
    case ExprKindTag.Array:
      return "array";
    case ExprKindTag.Fn:
      return "function";
    case ExprKindTag.Class:
      return "class";
    case ExprKindTag.Cond:
      return isConstruction(kind.yes, kind.no) ? "conditional" : null;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
        return isConstruction(kind.left, kind.right) ? "logical expression" : null;
      }
      break;
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      return jsx.isFragment() ? "JSX fragment" : "JSX element";
    }
    case ExprKindTag.Assign:
      return isConstruction(kind.value, null) ? "assignment expression" : null;
    case ExprKindTag.New:
      return "object construction";
    case ExprKindTag.Regex:
      return "regular expression";
  }
  return null;
}

class DepTreeNode implements Value {
  constructor(
    /** Used in the code. */
    public isUsed: boolean,
    /** Listed in the dependencies. */
    public isSatisfiedRecursively: boolean,
    /** Something deeper is used in the code. */
    public isSubtreeUsed: boolean,
    /** Listed in the dependencies, and it or something deeper is used in the code. */
    public isSatisfying: boolean,
    /** Listed in the dependencies, and declared outside the component. */
    public isExternal: boolean,
    public isSuggested: boolean,
    public isDuplicate: boolean,
    public isUnnecessary: boolean,
    /** In insertion order. */
    readonly children: Inline<Pinned<Vec<[Bytes, usize]>>>,
  ) {}

  moved(): DepTreeNode {
    return new DepTreeNode(
      this.isUsed,
      this.isSatisfiedRecursively,
      this.isSubtreeUsed,
      this.isSatisfying,
      this.isExternal,
      this.isSuggested,
      this.isDuplicate,
      this.isUnnecessary,
      this.children.moved(),
    );
  }

  become(this: Pinned<DepTreeNode>, other: DepTreeNode): void {
    this.isUsed = other.isUsed;
    this.isSatisfiedRecursively = other.isSatisfiedRecursively;
    this.isSubtreeUsed = other.isSubtreeUsed;
    this.isSatisfying = other.isSatisfying;
    this.isExternal = other.isExternal;
    this.isSuggested = other.isSuggested;
    this.isDuplicate = other.isDuplicate;
    this.isUnnecessary = other.isUnnecessary;
    this.children.become(other.children);
  }

  static default(): DepTreeNode {
    "use inline";
    return new DepTreeNode(
      /* isUsed */ false,
      /* isSatisfiedRecursively */ false,
      /* isSubtreeUsed */ false,
      /* isSatisfying */ false,
      /* isExternal */ false,
      /* isSuggested */ false,
      /* isDuplicate */ false,
      /* isUnnecessary */ false,
      /* children */ new Vec<[Bytes, usize]>(),
    );
  }
}

class DepTree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<DepTreeNode>>>,
    /** Maps (node, name) to the child. */
    readonly child: Inline<Pinned<HashMap<[usize, Bytes], usize, typeof OfUsizeAndBytes2>>>,
  ) {}

  getOrCreateNodeByPath(this: Pinned<DepTree>, path: Bytes, visitNode: (a: Pinned<DepTreeNode>) => void): usize {
    let at: usize = 0;
    const iterator = split(path, letters("."));
    for (let key = iterator.next(); key !== null; key = iterator.next()) {
      at = this.child.getOrInsertWith([at, key], () => {
        const child = this.nodes.length;
        this.nodes.push(DepTreeNode.default());
        this.nodes.room[at].children.push([key, child]);

        return child;
      });
      visitNode(this.nodes.room[at]);
    }
    return at;
  }

  /** Returns the missing dependencies, and marks the satisfying ones. */
  scan(this: Pinned<DepTree>): Vec<Pinned<Buf>> {
    const missing = pinned(new Vec<Pinned<Buf>>());
    // The path of the node on top of the stack, or of one of its children.
    const path = pinned(new Buf());
    const stack = pinned(vecOf<[usize, usize, usize]>([[0, 0, 0]]));
    // (node, number of its children already visited, length of its path)
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const [at, next, length] = stack.room[last];
      stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1, stack.room[last][2]];
      const all = this.nodes.room[at].children;
      if (next >= all.length) {
        if (stack.length > 0) stack.pop();
        continue;
      }
      const key = all.room[next][0];
      const child = all.room[next][1];
      path.truncate(length);
      if (length !== 0) path.push(ch("."));
      path.add(key);
      const childNode = this.nodes.room[child];
      if (childNode.isSatisfiedRecursively) childNode.isSatisfying = childNode.isSubtreeUsed;
      else if (childNode.isUsed) missing.push(path.clone());
      else stack.push([child, 0, path.length]);
    }
    return missing.moved();
  }
}

class Recommendations implements Value {
  constructor(
    readonly suggested: Pinned<Vec<Pinned<Buf>>>,
    readonly unnecessary: Pinned<Vec<Pinned<Buf>>>,
    readonly duplicate: Pinned<Vec<Pinned<Buf>>>,
    readonly missing: Pinned<Vec<Pinned<Buf>>>,
  ) {}
}

function collectRecommendations(
  dependencies: Lasting<Dependency[]>,
  declared: Lasting<DeclaredDependency[]>,
  isEffect: boolean,
): Recommendations {
  const tree = pinned(
    new DepTree(recordsOver<DepTreeNode>(recordsOf<DepTreeNode>([DepTreeNode.default()])), HashMap.default2(OfUsizeAndBytes2)),
  );
  for (const dependency of dependencies) {
    const node = tree.getOrCreateNodeByPath(dependency.key.bytes(), it => {
      it.isSubtreeUsed = true;
    });
    tree.nodes.room[node].isUsed = true;
  }
  const nodesOfDeclared = pinned(roomy<usize>(declared.length));
  for (const dependency of declared) {
    const node = tree.getOrCreateNodeByPath(dependency.key.bytes(), given => {});
    tree.nodes.room[node].isSatisfiedRecursively = true;
    tree.nodes.room[node].isExternal ||= dependency.isExternal;
    nodesOfDeclared.push(node);
  }
  for (const dependency of dependencies) {
    if (!dependency.isStable) continue;
    const node = tree.getOrCreateNodeByPath(dependency.key.bytes(), given => {});
    tree.nodes.room[node].isSatisfiedRecursively = true;
  }
  const missing = pinned(tree.scan());
  const suggested = pinned(new Vec<Pinned<Buf>>());
  const unnecessary = pinned(new Vec<Pinned<Buf>>());
  const duplicate = pinned(new Vec<Pinned<Buf>>());
  const all = nodesOfDeclared.all();
  const count = Math.min(declared.length, all.length);
  for (let i = 0; i < count; i++) {
    const key = declared[i].key;
    const node = all[i];
    const treeNode = tree.nodes.room[node];
    // A key goes into each list at most once.
    // An effect may list more dependencies than it uses.
    const bufs: [Pinned<Vec<Pinned<Buf>>>, Aim<boolean>] =
      treeNode.isSatisfying && treeNode.isSuggested
        ? [duplicate, new ToIsDuplicateOfDepTreeNode(treeNode)]
        : treeNode.isSatisfying || (isEffect && !endsWithText(key.bytes(), ".current") && !treeNode.isExternal)
          ? [suggested, new ToIsSuggestedOfDepTreeNode(treeNode)]
          : [unnecessary, new ToIsUnnecessaryOfDepTreeNode(treeNode)];
    const [list, isInList] = bufs;
    const old = aimed<boolean>(isInList);
    aim<boolean>(isInList, true);
    if (!old) list.push(key.clone());
  }
  for (const item of missing.all()) suggested.push(item.clone());
  return new Recommendations(suggested, unnecessary, duplicate, missing);
}

/** State shared by all of `visitFunctionWithDependencies`. */
class Visit implements Value {
  constructor(
    /** `scopeManager.acquire(node)` */
    readonly scope: Scope,
    readonly componentScope: Scope,
  ) {}

  /** True if it's one of the scopes around the function, up to and including the component's. */
  isPure(scope: Scope): boolean {
    return !scope.eq2(this.scope) && scope.contains(this.scope) && this.componentScope.contains(scope);
  }
}

/** For a named function expression, ESLint has a scope for the name around the function's scope, with the same node. */
function scopeWithName(functionScope: Scope): Scope {
  const parent = functionScope.parent();
  if (parent !== null && parent.kind() === ScopeKind.FunctionExpressionName) return parent;
  return functionScope;
}

/** Returns the `VariableDeclarator` that's `defs[0].node`, and the identifier in it that declares the variable. */
function declaratorOf(symbol: SemanticSymbol): [VarDecl, Pat] | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? semanticVariables(symbolFile).declarationsOf(symbolVariable) : [];
  let declaration: Declaration | null = null;
  for (const decl of decls) {
    declaration = newDeclaration(symbolFile, decl);
    break;
  }
  if (declaration === null) return null;
  if (declaration.kind === DeclarationTag.Var) {
    const pat = declaration.value;
    if (!declarationIsCatchParameter(declaration)) {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode === null) return null;
      if (declarationNode.kind === NodeKind.VarDecl) {
        const declarator = declarationNode.value;
        return [declarator, pat];
      }
      return null;
    }
  }
  return null;
}

/** True if the outermost function around the reference, inside the effect, is the one the effect returns. */
function isInsideEffectCleanup(reference: Reference, effect: Func): boolean {
  let isInReturnedFunction: boolean = false;
  const iterator = pinned(reference.scope().chain());
  for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
    if (!!nodeEq(scope.node(), { kind: NodeKind.Func, value: effect })) break;
    if (scope.kind() === ScopeKind.Function) {
      const node = scope.node();
      if (node.kind === NodeKind.Func) {
        const func = node.value;
        const owner = func.owner();
        if (owner.kind === NodeKind.Expr) {
          const parent = owner.value.parent();
          if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return) isInReturnedFunction = true;
          else isInReturnedFunction = false;
        } else {
          isInReturnedFunction = false;
        }
      }
    }
  }
  return isInReturnedFunction;
}

function isUsedOutsideOfHook(variable: SemanticSymbol, scope: Scope, declaredDependenciesNode: Expr): boolean {
  // ESLint has a separate variable for a class's name inside the class.
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file).declarationsOf(variable2) : [];
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? semanticVariables(variableFile).declarationsOf(variable3) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(variableFile, decl);
    break;
  }
  const ownScope = found !== null && found.kind === DeclarationTag.Class ? found.value.scope() : null;
  let foundWriteExpr: boolean = false;
  const ofVariable = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  for (const item of ofVariable) {
    const reference = new Reference(variable.file, list[item]);
    if (ownScope !== null && ownScope.contains(reference.scope())) continue;
    if (reference.writeExpr() !== null) {
      if (foundWriteExpr) return true;
      // The first write isn't a use.
      foundWriteExpr = true;
      continue;
    }
    if (!scope.contains(reference.scope()) && !declaredDependenciesNode.span().contains(reference.span())) return true;
  }
  return false;
}

function isCallOfNameOrFunction(node: Node): boolean {
  if (node.kind === NodeKind.Func) return true;
  if (node.kind === NodeKind.Expr) {
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (call.callee().tag() === ExprTag.Ident) return true;
    }
    return false;
  }
  return false;
}

/** Returns the advice for `setState(something(missingDep))`. */
function setStateRecommendation(
  missing: Lasting<Pinned<Buf>[]>,
  dependencyWithKey: (a: Bytes) => Pinned<Dependency> | null,
  componentScope: Scope,
  state: Pinned<State>,
): Pinned<Buf> | null {
  const component = componentScope.node();
  for (const missingDep of missing) {
    const usedDep = dependencyWithKey(missingDep.bytes());
    if (usedDep === null) return null;
    for (const reference of usedDep.references.all()) {
      const id = reference.expr();
      if (id === null) continue;
      // Find the innermost enclosing call, within the component, to a state setter. Which names are setters is
      // learned from one hook call to the next, so the cache only stores where the calls to identifiers are.
      let at: Node = { kind: NodeKind.Expr, value: id };
      let found: [Name, StateVariable] | null;
      for (;;) {
        const enclosing = state.enclosingCallOrFunction.find(at, (given, it) => (isCallOfNameOrFunction(it) ? it : null));
        if (!(enclosing !== null && !nodeEq(enclosing, component))) {
          found = null;
          break;
        }
        const expr = nodeAsExpr(enclosing);
        const exprKind = expr !== null ? expr.kind() : null;
        if (exprKind !== null && exprKind.kind === ExprKindTag.Call) {
          const call = exprKind.value;
          const setter = call.callee().asIdent();
          if (setter !== null) {
            const k = call.callee().span().start;
            const stateVariable = state.setStateCallSites.lookUp(k);
            if (stateVariable !== undefined) {
              if (stateVariable.kind !== StateVariableKind.Missing) {
                found = [setter, stateVariable];
                break;
              }
            }
          }
        }
        at = enclosing;
      }
      if (found !== null) {
        const [setter, stateVariable] = found;
        const setter2 = setter.bytes();
        if (stateVariable.kind === StateVariableKind.Ident && isSame(stateVariable.value.bytes(), missingDep.bytes())) {
          // `setCount(count + 1)`
          const length =
            missingDep.length > 0 && missingDep.room[0] >= 240
              ? 4
              : missingDep.length > 0 && missingDep.room[0] >= 224
                ? 3
                : missingDep.length > 0 && missingDep.room[0] >= 192
                  ? 2
                  : 1;
          const first = length <= missingDep.length ? cut(missingDep.room, 0, length) : missingDep.bytes();
          // `setCount(count + increment)`
          return text([
            letters(" You can also do a functional update '"),
            setter2,
            letters("("),
            first,
            letters(" => ...)' if you only need '"),
            missingDep.bytes(),
            letters("' in the '"),
            setter2,
            letters("' call."),
          ]);
        }
        const value = id.span().start;
        if (state.stateVariables.has(value))
          return text([
            YOU_CAN_ALSO_REPLACE_MULTIPLE,
            setter2,
            letters("' needs the current value of '"),
            missingDep.bytes(),
            letters("'."),
          ]);
        // A missing parameter is a prop, or part of one.
        const it = reference.symbol();
        let declaration: Declaration | null;
        if (it !== null) {
          const file = it.file;
          const variable = it.variable();
          const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
          const file2 = it.file;
          const variable2 = it.variable();
          const decls2: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file2).declarationsOf(variable2) : [];
          let declaration2: Declaration | null = null;
          for (const item of decls2) {
            declaration2 = newDeclaration(file2, item);
            break;
          }
          declaration = declaration2;
        } else {
          declaration = null;
        }
        if (declaration !== null && declaration.kind === DeclarationTag.Param)
          return text([
            letters(" If '"),
            setter2,
            letters("' needs the current value of '"),
            missingDep.bytes(),
            YOU_CAN_ALSO_SWITCH_TO,
            missingDep.bytes(),
            letters("' in the reducer."),
          ]);
      }
    }
  }
  return null;
}
