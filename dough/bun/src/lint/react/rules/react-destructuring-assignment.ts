"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { letters, subarray } from "dough";
import { Func, Param } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsFunc, nodeEq } from "../../ast/node.ts";
import { PatKindTag, PatTag } from "../../ast/pat.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import type { TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStr, optionsObject, optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { getPropertyName, isAssignmentLhs } from "../util-ast.ts";
import { Components } from "../util-components.ts";
import { AT_END, Queue, atEnter, atExit, atIsExit } from "../util-components-list.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { nodeScope, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody, isMemberExpression, isPropertyDefinition } from "../../utils/ast-utils.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, mentionBit } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const BYTES_PROPTYPES_FOLDED: u32 = mentionBit(letters("propTypes"));

const BYTES_DEFAULTPROPS_FOLDED: u32 = mentionBit(letters("defaultProps"));

const BYTES_GETDEFAULTPROPS_FOLDED: u32 = mentionBit(letters("getDefaultProps"));

/** The names for which upstream calls `getRelatedComponent`, which turns any function into a component. */
const RELATED: [u32, u32, u32] = [BYTES_PROPTYPES_FOLDED, BYTES_DEFAULTPROPS_FOLDED, BYTES_GETDEFAULTPROPS_FOLDED];

const ADD_SFC_USAGES_TABLE: Lasting<u32[]> = [RELATED[0], RELATED[1], RELATED[2]];

const BYTES_23_CONTEXT_FOLDED: u32 = mentionBit(letters("#context"));

const BYTES_23_PROPS_FOLDED: u32 = mentionBit(letters("#props"));

const BYTES_23_STATE_FOLDED: u32 = mentionBit(letters("#state"));

const BYTES_CONTEXT_FOLDED: u32 = mentionBit(letters("context"));

const BYTES_PROPS_FOLDED: u32 = mentionBit(letters("props"));

const BYTES_STATE_FOLDED: u32 = mentionBit(letters("state"));

/** Enforce consistent usage of destructuring assignment of props, state, and context. */
export class DestructuringAssignment implements Value {
  constructor(
    readonly configuration: Configuration,
    readonly ignoreClassFields: boolean,
    readonly destructureInSignature: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "destructuring-assignment", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]).funcs().varDecls().finish();
  }

  static new(options: Lasting<Json[]>): DestructuringAssignment {
    const optionsStr = lintOptionsOptionsStr(options, 0);
    const configuration = optionsStr !== null && optionsStr === "never" ? Configuration.Never : Configuration.Always;
    const options2 = optionsObject(options, 1);
    return new DestructuringAssignment(
      configuration,
      objectBoolOr(options2, "ignoreClassFields", false),
      objectStr(options2, "destructureInSignature") === "always",
    );
  }

  narrow(file: File): On {
    if (this.configuration === Configuration.Never) return On.new().funcs().varDecls().finish();
    let on: Pinned<On> = On.new().finish();
    if (THIS_MEMBERS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.This]);
    if (this.destructureInSignature) return on.varDecls();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    return Components.mayHaveAny(file)
      ? new State(
          Components.new(file),
          /* candidates */ new Vec<Node>(),
          new Vec<SfcParams>(),
          /* classProperties */ AncestorMemo.default(),
        )
      : null;
  }

  /** `this.props.a` */
  onExpr(this_: Expr, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    const parent = this_.parent();
    if (parent.kind === NodeKind.Expr) {
      const object = parent.value;
      const objectParent = object.parent();
      if (objectParent.kind === NodeKind.Expr) {
        const node = objectParent.value;
        if (node.object()?.eq2(object) === true && nameOfThisMember(object) !== null) {
          cx.state.candidates.push({ kind: NodeKind.Expr, value: node });
        }
      }
    }
  }

  onFunc(func: Func, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    if (isFunctionWithBody(func) && messageAboutParams(func) !== null) cx.state.candidates.push({ kind: NodeKind.Func, value: func });
  }

  onVarDecl(declarator: VarDecl, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    const destructured = destructuredFromDeclarator(declarator);
    let isCandidate: boolean;
    if (destructured !== null && destructured.kind === DestructuredKind.Sfc) {
      const name = destructured.value;
      isCandidate = this.configuration === Configuration.Never || name.is("props");
    } else if (destructured !== null && destructured.kind === DestructuredKind.Class) {
      isCandidate = this.configuration === Configuration.Never;
    } else {
      isCandidate = false;
    }
    if (isCandidate) cx.state.candidates.push({ kind: NodeKind.VarDecl, value: declarator });
  }

  /** Handles the candidates in ESLint's traversal order, each with the component list as it is at that point. */
  finish(cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    const file = cx.base.file;
    const hasSfcUsages = this.configuration === Configuration.Always && cx.state.addSfcUsages(file);
    if (cx.state.candidates.length === 0) return;
    const queue = pinned(Queue.default());
    for (const node of cx.state.candidates.taken().all()) queue.push(atEnter(node), 0, node);
    // `sfcParams` needs the functions' enter and exit events.
    if (hasSfcUsages) {
      const end = file.hir.fns.length;
      for (let i = 0; i < end; i++) {
        const func = Func.fromRaw(file, i >>> 0);
        if (!func.isInTree()) continue;
        if (!isFunctionWithBody(func)) continue;
        const node: Node = { kind: NodeKind.Func, value: func };
        queue.push(atEnter(node), 0, node);
        queue.push(atExit(node), 0, node);
      }
    }
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      cx.state.components.advance(event.at);
      const node = event.node;
      switch (node.kind) {
        case NodeKind.Func: {
          const func = node.value;
          this.handleStatelessComponent(func, event.at, cx);
          break;
        }
        case NodeKind.Expr:
          this.handleUsage(node.value, cx);
          break;
        case NodeKind.VarDecl: {
          const declarator = node.value;
          this.handleVariableDeclarator(declarator, cx);
          break;
        }
      }
    }
  }

  /** upstream's `handleStatelessComponent` and `handleStatelessComponentExit` */
  handleStatelessComponent(func: Func, at: Wide, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    if (cx.state.components.get({ kind: NodeKind.Func, value: func }) === null) return;
    if (this.configuration === Configuration.Never) {
      const message = messageAboutParams(func);
      if (message !== null) cx.report(func.estreeSpan(), message).drop();
      return;
    }
    if (atIsExit(at)) {
      if (cx.state.sfcParams.length > 0) cx.state.sfcParams.pop();
      return;
    }
    // Upstream uses the first function in the queue that has a name for the parameter.
    const outerParams = cx.state.sfcParams.length > 0 ? cx.state.sfcParams.room[cx.state.sfcParams.length - 1] : SfcParams.default();
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    const vec = pinned(new Vec<Param>());
    vec.add(all);
    for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
    let left = vec.all();
    let found: Name | null | undefined = undefined;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      found = evaluatedParamName(evaluatedParamFromParam(left2[0]));
      break;
    }
    const name2 = found !== undefined ? found : null;
    const propsName = name2 ?? outerParams.propsName;
    let name3: Name | null | undefined = undefined;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      name3 = evaluatedParamName(evaluatedParamFromParam(left2[0]));
      break;
    }
    const name5: Name | null = name3 !== undefined ? name3 : null;
    cx.state.sfcParams.push(new SfcParams(propsName, name5 ?? outerParams.contextName));
  }

  /** upstream's listeners for `MemberExpression` and `TSQualifiedName` */
  handleUsage(node: Expr, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    const object = node.object();
    if (object === null) return;
    const name = object.asIdent();
    if (name !== null) {
      handleSfcUsage(node, name, cx);
      return;
    }
    this.handleClassUsage(node, object, cx);
  }

  /** `this.props.aProp`, `this.context.aProp`, `this.state.aState` */
  handleClassUsage(node: Expr, object: Expr, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    const name = nameOfThisMember(object);
    if (name === null) return;
    if (
      isMemberExpression(node) &&
      !isAssignmentLhs(node) &&
      !(this.ignoreClassFields && cx.state.isInClassProperty(node)) &&
      cx.state.components.getParentComponent({ kind: NodeKind.Expr, value: node }) !== null
    ) {
      cx.report(node, USE_DESTRUCT_ASSIGNMENT).data("type", name).drop();
    }
  }

  handleVariableDeclarator(declarator: VarDecl, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
    const node: Node = { kind: NodeKind.VarDecl, value: declarator };
    const destructured = destructuredFromDeclarator(declarator);
    if (!(destructured !== null && destructured.kind === DestructuredKind.Sfc)) {
      if (destructured !== null && destructured.kind === DestructuredKind.Class) {
        const name = destructured.value;
        if (cx.state.components.getParentComponent(node) !== null) cx.report(declarator, NO_DESTRUCT_ASSIGNMENT).data("type", name).drop();
        return;
      }
      return;
    }
    const name = destructured.value;
    const scope = nodeScope(node);
    const sfcComponent = cx.state.components.get(scope.node());
    if (sfcComponent === null) return;
    if (this.configuration === Configuration.Never) {
      cx.report(declarator, NO_DESTRUCT_ASSIGNMENT).data("type", name).drop();
      return;
    }
    // Skip if props is used elsewhere
    const scopeSymbol = scope.get("props");
    if (scopeSymbol === null) return;
    const all = referenceList(scopeSymbol.file).ofVariable(scopeSymbol.index);
    referenceList(scopeSymbol.file).all.all();
    const ofVariable = referenceList(scopeSymbol.file).ofVariable(scopeSymbol.index);
    referenceList(scopeSymbol.file).all.all();
    if (ofVariable.length > 1) return;
    const sfcComponent2 = cx.state.components.component(sfcComponent).node;
    const gone = pinned(
      cx.report(declarator, DESTRUCTURE_IN_SIGNATURE).fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] | null => {
        const func = nodeAsFunc(sfcComponent2);
        if (func === null) return null;
        const thisParam = func.thisParam();
        const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
        const iterator = func.params().intoIter();
        const func2 = nodeAsFunc(sfcComponent2);
        if (func2 === null) return null;
        const thisParam2 = func2.thisParam();
        const params: Lasting<Param[]> = thisParam2 !== null ? [thisParam2] : [];
        const iterator2: Pinned<Iter<Param>> = func2.params().intoIter();
        let found: Param | null = null;
        outer: {
          for (const param of params) {
            found = param;
            break outer;
          }
          for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
            found = next;
            break outer;
          }
        }
        if (found === null) return null;
        const whole = estreeSpan({ kind: NodeKind.Param, value: found });
        // The annotation of a parameter with a default belongs to the left side of the `AssignmentPattern`.
        const hasAnnotation = found.default() === null && !found.isParameterProperty();
        const ty = found.ty();
        const annotation: TypeNode | null = ty !== null && hasAnnotation ? ty : null;
        const nameEnd = annotation !== null ? annotation.annotationSpan().start : whole.end;
        const id = slice(fixer, declarator.bindingSpan());
        return [fixerReplace(fixer, Span.new(whole.start, nameEnd), id), pinned(fixerRemove(fixer, estreeSpan(declarator.parent())))];
      }),
    );
    gone.drop();
  }
}

const enum Configuration {
  Always,
  Never,
}

const NO_DESTRUCT_PROPS_IN_SFC_ARG: Message = Message.new(
  "noDestructPropsInSFCArg",
  "Must never use destructuring props assignment in SFC argument",
);

const NO_DESTRUCT_CONTEXT_IN_SFC_ARG: Message = Message.new(
  "noDestructContextInSFCArg",
  "Must never use destructuring context assignment in SFC argument",
);

const NO_DESTRUCT_ASSIGNMENT: Message = Message.new("noDestructAssignment", "Must never use destructuring {{type}} assignment");

const USE_DESTRUCT_ASSIGNMENT: Message = Message.new("useDestructAssignment", "Must use destructuring {{type}} assignment");

const DESTRUCTURE_IN_SIGNATURE: Message = Message.new("destructureInSignature", "Must destructure props in the function signature.");

/** The names that can follow `this.`. A `PrivateIdentifier`'s `name` doesn't include the `#`. */
const THIS_MEMBERS: Lasting<u32[]> = [
  BYTES_PROPS_FOLDED,
  BYTES_CONTEXT_FOLDED,
  BYTES_STATE_FOLDED,
  BYTES_23_PROPS_FOLDED,
  BYTES_23_CONTEXT_FOLDED,
  BYTES_23_STATE_FOLDED,
];

/** One element of the array that upstream's `evalParams` returns. */
const enum EvaluatedParamKind {
  Destructuring,
  Name,
  Other,
}
type EvaluatedParam =
  | { readonly kind: EvaluatedParamKind.Destructuring }
  | { readonly kind: EvaluatedParamKind.Name; readonly value: Name }
  | { readonly kind: EvaluatedParamKind.Other };

function evaluatedParamFromParam(param: Param): EvaluatedParam {
  // An `AssignmentPattern`, a `RestElement`, a `TSParameterProperty`.
  if (param.default() !== null || param.isRest() || param.isParameterProperty()) return { kind: EvaluatedParamKind.Other };
  const kind = param.pat().kind();
  if (kind.kind === PatKindTag.Object) return { kind: EvaluatedParamKind.Destructuring };
  if (kind.kind === PatKindTag.Ident) {
    const name = kind.value;
    return { kind: EvaluatedParamKind.Name, value: name };
  }
  return { kind: EvaluatedParamKind.Other };
}

function evaluatedParamName(self: EvaluatedParam): Name | null {
  "use inline";
  if (self.kind === EvaluatedParamKind.Name) return self.value;
  return null;
}

/** Returns the message for a component with `func`'s parameters under the `never` option. */
function messageAboutParams(func: Func): Message | null {
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  const vec = pinned(new Vec<Param>());
  vec.add(all);
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
  let left = vec.all();
  let found: EvaluatedParam | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    found = evaluatedParamFromParam(left2[0]);
    break;
  }
  let evaluatedParam: EvaluatedParam | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    evaluatedParam = evaluatedParamFromParam(left2[0]);
    break;
  }
  if (found !== null && found.kind === EvaluatedParamKind.Destructuring) return NO_DESTRUCT_PROPS_IN_SFC_ARG;
  if (evaluatedParam !== null && evaluatedParam.kind === EvaluatedParamKind.Destructuring) return NO_DESTRUCT_CONTEXT_IN_SFC_ARG;
  return null;
}

/**
 * `node.property.name` of a `this.props`, `this.context` or `this.state`. Not for the root of an optional chain, which
 * is a `ChainExpression` when seen from its parent.
 */
function nameOfThisMember(node: Expr): Bytes | null {
  const nodeObject = node.object();
  if (nodeObject === null) return null;
  if (nodeObject.tag() !== ExprTag.This || node.isChainRoot()) return null;
  const it = getPropertyName({ kind: NodeKind.Expr, value: node });
  return it !== null && (isText(it, "props") || isText(it, "context") || isText(it, "state")) ? it : null;
}

/** The object that a `VariableDeclarator` destructures. */
const enum DestructuredKind {
  /** let {foo} = props; */
  Sfc,
  /** let {foo} = this.props; */
  Class,
}
type Destructured =
  { readonly kind: DestructuredKind.Sfc; readonly value: Name } | { readonly kind: DestructuredKind.Class; readonly value: Bytes };

function destructuredFromDeclarator(declarator: VarDecl): Destructured | null {
  const init = declarator.init();
  if (!(init !== null && declarator.pat().tag() === PatTag.Object)) return null;
  const name = init.asIdent();
  if (name !== null) return name.isAny(["props", "context"]) ? { kind: DestructuredKind.Sfc, value: name } : null;
  const initNameOfThisMember = nameOfThisMember(init);
  return initNameOfThisMember !== null ? { kind: DestructuredKind.Class, value: initNameOfThisMember } : null;
}

/** The names that upstream's `sfcParams` returns while a function is first in its queue. */
class SfcParams implements Value {
  constructor(
    readonly propsName: Name | null,
    readonly contextName: Name | null,
  ) {}

  static default(): SfcParams {
    return new SfcParams(null, null);
  }
}

export class State implements Value {
  constructor(
    readonly components: Inline<Pinned<Components>>,
    /** Nodes that are reported if they turn out to be in a component. */
    readonly candidates: Inline<Pinned<Vec<Node>>>,
    readonly sfcParams: Inline<Pinned<Vec<SfcParams>>>,
    /** Caches whether a node is inside a `PropertyDefinition`. */
    readonly classProperties: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.components.moved(), this.candidates.moved(), this.sfcParams.moved(), this.classProperties.moved());
  }

  /** Adds a candidate for each `x.a` where `sfcParams` can return `x`. Returns true if it added any. */
  addSfcUsages(this: Pinned<State>, file: File): boolean {
    const isAnyRelated = ADD_SFC_USAGES_TABLE.some(x => mentionsBit(file, x));
    const namesOfParams = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const func = Func.fromRaw(file, i >>> 0);
      if (!func.isInTree()) continue;
      if (!isFunctionWithBody(func)) continue;
      const node: Node = { kind: NodeKind.Func, value: func };
      const thisParam = func.thisParam();
      const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator: Pinned<Iter<Param>> = func.params().intoIter();
      const vec = pinned(new Vec<Name>());
      let count = 0;
      outer2: {
        for (const item of all) {
          if (count >= 2) break outer2;
          count++;
          const name2 = evaluatedParamName(evaluatedParamFromParam(item));
          if (name2 === null) continue;
          vec.push(name2);
        }
        for (;;) {
          if (count >= 2) break outer2;
          const next: Param | null = iterator.next(Param);
          if (next === null) break;
          count++;
          const name2 = evaluatedParamName(evaluatedParamFromParam(next));
          if (name2 === null) continue;
          vec.push(name2);
        }
      }
      const names = vec.all();
      if (
        names.length > 0 &&
        (isAnyRelated || isSomeAnd(this.components.getStatelessComponent(node), statelessComponent => nodeEq(statelessComponent, node)))
      ) {
        for (const value of names) namesOfParams.insert(value);
      }
    }
    if (namesOfParams.all.length === 0) return false;
    const previousCount = this.candidates.length;
    const all = file.exprsOf(ExprTag.Dot);
    const exprsOf = file.exprsOf(ExprTag.Index);
    const list = mappedList<u32, Expr>(all, item => groupedExpr(file, item));
    const exprsOfMappedList = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
    const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), exprsOfMappedList.all()];
    for (const part of exprs) {
      for (const e of part) {
        const object2 = e.object();
        const name2 = object2 !== null ? object2.asIdent() : null;
        if (name2 !== null) {
          if (namesOfParams.has(name2)) {
            this.candidates.push({ kind: NodeKind.Expr, value: e });
          }
        }
      }
    }
    return this.candidates.length > previousCount;
  }

  isInClassProperty(this: Pinned<State>, node: Expr): boolean {
    const found = this.classProperties.find({ kind: NodeKind.Expr, value: node }, (given: Node, parent: Node): true | null => {
      return parent.kind === NodeKind.Member && isPropertyDefinition(parent.value) ? true : null;
    });
    return found !== null;
  }
}

/** `props.aProp`, `context.aProp`, and the `props.a` in `typeof props.a.b` */
function handleSfcUsage(node: Expr, name: Name, cx: Pinned<Cx<DestructuringAssignment, Pinned<State>>>): void {
  if (cx.state.sfcParams.length === 0) return;
  const sfcParams = cx.state.sfcParams.room[cx.state.sfcParams.length - 1];
  const isProps = sfcParams.propsName !== null && sfcParams.propsName.eq2(name);
  const isContext = sfcParams.contextName !== null && sfcParams.contextName.eq2(name);
  const isTypeQuery = node.isInTypeQuery();
  const isPropUsed = isTypeQuery ? isProps : (isProps || isContext) && !node.isOptional() && !node.isJsxTagName() && !isAssignmentLhs(node);
  if (isPropUsed && cx.state.components.getParentStatelessComponent({ kind: NodeKind.Expr, value: node }) !== null) {
    const name2 = isTypeQuery ? letters("props") : name.bytes();
    cx.report(node, USE_DESTRUCT_ASSIGNMENT).data("type", name2).drop();
  }
}
