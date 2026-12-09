"use on demand";
"use among threads";
import { type Bytes, cut, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { aim, aimed } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, latin1, letters, subarray } from "dough";
import { contains } from "../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../bun-core/string/immutable/wtf8-text.ts";
import { Class, FnBodyKind, Func, type Key, KeyKindTag, Param } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, type List, settings } from "../ast/index.ts";
import { type Name, OfNameName } from "../ast/name.ts";
import { nodeAsExpr, nodeAsFunc, nodeOwnerOrSelf } from "../ast/node.ts";
import { Stmt, StmtKindTag, type VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { CREATE_ELEMENT_BIT_2 } from "./tables.ts";
import { getPropertyName } from "./util-ast.ts";
import {
  Pragmas,
  getParentEs5Component,
  getParentEs6Component,
  isEs5Component,
  isEs6Component,
  isExplicitComponentFunction,
  mayHaveExplicitComponents,
} from "./util-component-util.ts";
import {
  AT_END,
  type ComponentId,
  ComponentList,
  type ComponentsListComponent,
  Queue,
  atEnter,
  atExit,
  atIsExit,
} from "./util-components-list.ts";
import { Related } from "./util-components-related.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import { isDestructuredFromPragmaImport } from "./util-is-destructured-from-pragma-import.ts";
import { isFirstLetterCapitalized } from "./util-is-first-letter-capitalized.ts";
import { Branches, Nulls, isReturningJsx, isReturningOnlyNull } from "./util-jsx.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "./util-pragma.ts";
import { isDefaultPropsDeclaration, isPropTypesDeclaration } from "./util-props.ts";
import { type File, groupedExpr } from "../runner.ts";
import { type Scope, nodeScope } from "../semantic/index.ts";
import { mentionsBit } from "../source.ts";
import { comments } from "../tokens/index.ts";
import { IdMap } from "../types/id-set.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { isFunctionWithBody, isMemberExpression } from "../utils/ast-utils.ts";
import { estreeParent, lastSequenceExpression, normalize } from "../utils/estree-compat.ts";
import { isLowerCase } from "../utils/text.ts";
import { bitOfName, bitsOfNames } from "../../model/lint/source.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, FnKind, PropKind } from "../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet, jsonIsTruthy } from "../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../common/manuals.ts";

export abstract class Instructions {
  abstract nodes(a: File, b: (a: Node, b: Visit) => void): void;
  abstract enter(a: Node, b: Pinned<Components>): void;
  abstract exit(a: Node, b: Pinned<Components>): void;
  abstract programExit(a: Pinned<Components>): void;
}

const PROP_TYPES_OR_DEFAULT_PROPS_ETC_BITS: Lasting<u32[]> = bitsOfNames(["propTypes", "defaultProps", "getDefaultProps"]);

const NAMES: Lasting<string[]> = [
  "Component",
  "PureComponent",
  "createElement",
  "memo",
  "forwardRef",
  "propTypes",
  "defaultProps",
  "getDefaultProps",
];

const NAMES_BITS: Lasting<u32[]> = bitsOfNames(NAMES);

/** Which listeners an `Instructions` has for a node type `X`: only `X`, or `X:exit` as well. */
export const enum Visit {
  Enter,
  EnterAndExit,
}

/** Which `Instructions` method to call. */
const enum MomentKind {
  Enter,
  Exit,
  ProgramExit,
}
type Moment =
  | { readonly kind: MomentKind.Enter; readonly value: Node }
  | { readonly kind: MomentKind.Exit; readonly value: Node }
  | { readonly kind: MomentKind.ProgramExit };

/** An expression's `node.parent`, limited to the `type`s that upstream checks for. */
const enum ParentKind {
  VariableDeclarator,
  AssignmentExpression,
  /** A `Prop` or a `PatProp`. `node` is its value or its computed key. */
  Property,
  ReturnStatement,
  ExportDefaultDeclaration,
  /** `node` is its body. */
  ArrowFunctionExpression,
  SequenceExpression,
  CallExpression,
  Other,
}
type Parent =
  | { readonly kind: ParentKind.VariableDeclarator; readonly value: VarDecl }
  | { readonly kind: ParentKind.AssignmentExpression; readonly value: Expr }
  | { readonly kind: ParentKind.Property; readonly value: Node }
  | { readonly kind: ParentKind.ReturnStatement; readonly value: Stmt }
  | { readonly kind: ParentKind.ExportDefaultDeclaration }
  | { readonly kind: ParentKind.ArrowFunctionExpression; readonly value: Func }
  | { readonly kind: ParentKind.SequenceExpression; readonly value: Expr }
  | { readonly kind: ParentKind.CallExpression; readonly value: Expr }
  | { readonly kind: ParentKind.Other };

/** The expression that `node` appears as in the source. */
function parentAsExpression(node: Node): Expr | null {
  return nodeAsExpr(nodeOwnerOrSelf(node));
}

function parentOf(node: Node): Parent {
  const e = parentAsExpression(node);
  if (e === null) return { kind: ParentKind.Other };
  // The parent is a `ChainExpression` or a `JSXExpressionContainer`.
  if (e.isChainRoot() || e.jsxContainerSpan() !== null) return { kind: ParentKind.Other };
  const parent = estreeParent({ kind: NodeKind.Expr, value: e });
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const declarator = parent.value;
      return { kind: ParentKind.VariableDeclarator, value: declarator };
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign:
          if (!parent2.isAssignmentTarget()) {
            // A default is in an `AssignmentPattern`.
            return { kind: ParentKind.AssignmentExpression, value: parent2 };
          }
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) return { kind: ParentKind.SequenceExpression, value: parent2 };
          break;
        case ExprKindTag.Call:
          return { kind: ParentKind.CallExpression, value: parent2 };
      }
      return { kind: ParentKind.Other };
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Return) return { kind: ParentKind.ReturnStatement, value: statement };
      if (kind.kind === StmtKindTag.ExportDefault) return { kind: ParentKind.ExportDefaultDeclaration };
      return { kind: ParentKind.Other };
    }
    case NodeKind.Func: {
      const arrow = parent.value;
      return { kind: ParentKind.ArrowFunctionExpression, value: arrow };
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (prop.kind() !== PropKind.Spread && !prop.isJsxAttribute()) return { kind: ParentKind.Property, value: parent };
      break;
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(e) !== true) return { kind: ParentKind.Property, value: parent };
      break;
    }
  }
  return { kind: ParentKind.Other };
}

/**
 * An `AssignmentExpression`'s `parent.left.name` or a `Property`'s `parent.key.name`. The
 * outer `null` means it's neither.
 */
function parentName(self: Parent): Bytes | null | undefined {
  if (self.kind === ParentKind.AssignmentExpression) {
    const assignment = self.value;
    const left = assignment.left();
    const name2 = left !== null ? left.asIdent() : null;
    return name2 !== null ? name2.bytes() : null;
  }
  if (self.kind === ParentKind.Property) {
    const property = self.value;
    return getPropertyName(property);
  }
  return undefined;
}

/** `property.key` */
function keyOf(property: Node): Key | null {
  if (property.kind === NodeKind.Prop) return property.value.key();
  if (property.kind === NodeKind.PatProp) return property.value.key();
  return null;
}

/** An element of `getWrapperFunctions`'s result. `null` is `undefined`, or a falsy `object`. */
class WrapperFunction implements Value {
  constructor(
    readonly object: Bytes | null,
    readonly property: Bytes | null,
  ) {}
}

/** `getWrapperFunctions`. Entries that can't equal any name are skipped. */
function getWrapperFunctions(file: File, pragma: Bytes): Vec<WrapperFunction> {
  const componentWrapperFunctions = jsonGet(settings(file), letters("componentWrapperFunctions"));
  const jsons = componentWrapperFunctions !== null ? jsonAsArray(componentWrapperFunctions) : null;
  const componentWrapperFunctions2: Lasting<Json[]> = jsons !== null ? jsons : [];
  const pragmaWrappers = new WrapperFunction(pragma, letters("forwardRef"));
  const pragmaWrappers2 = new WrapperFunction(pragma, letters("memo"));
  const vec = pinned(new Vec<WrapperFunction>());
  for (const item of componentWrapperFunctions2) {
    const f = (wrapperFunction: Json): WrapperFunction | null => {
      const property = jsonAsStr(wrapperFunction);
      if (property !== null) return new WrapperFunction(null, property);
      const property2 = jsonGet(wrapperFunction, letters("property"));
      let property3: Bytes | null;
      if (property2 !== null) {
        const str = jsonAsStr(property2);
        if (str === null) return null;
        property3 = str;
      } else {
        property3 = null;
      }
      const object2 = jsonGet(wrapperFunction, letters("object"));
      let object: Bytes | null;
      if (object2 !== null && jsonIsTruthy(object2)) {
        const str = jsonAsStr(object2);
        if (str === null) return null;
        object = str;
      } else {
        object = null;
      }
      const bytes: Bytes | null = object !== null ? (isText(object, "<pragma>") ? pragma : object) : null;
      return new WrapperFunction(bytes, property3);
    };
    const wrapperFunction = f(item);
    if (wrapperFunction === null) continue;
    vec.push(wrapperFunction);
  }
  for (const item of [pragmaWrappers, pragmaWrappers2] as const) vec.push(item);
  return vec.moved();
}

/** `getComponentNameFromJSXElement` */
function getComponentNameFromJsxElement(node: Expr): Name | null {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Jsx) {
    const jsx = kind.value;
    const tag = jsx.tag();
    if (tag === null) return null;
    return tag.asIdent();
  }
  return null;
}

/** `getNameOfWrappedComponent`: the name of the first JSX element. */
function getNameOfWrappedComponent(node: List<Expr>): Name | null {
  const expr = node.first(Expr);
  if (expr === null) return null;
  const fn = expr.asFn();
  if (fn === null) return null;
  const body = fn.body();
  switch (body.kind) {
    case FnBodyKind.Expr: {
      const body2 = body.value;
      return getComponentNameFromJsxElement(body2);
    }
    case FnBodyKind.Block: {
      const body2 = body.value;
      let node: Expr | null | undefined = undefined;
      for (const item of body2.each(Stmt)) {
        const kind = item.kind();
        const expr = kind.kind === StmtKindTag.Return ? kind.value : undefined;
        if (expr !== undefined) {
          node = expr;
          break;
        }
      }
      if (node === undefined) return null;
      return node !== null ? getComponentNameFromJsxElement(node) : null;
    }
    case FnBodyKind.None:
      return null;
  }
  unreachable();
}

/** The name `getDetectedComponents` lists `node` under. `node` is already `normalize`d. */
function nameOfDetectedComponent(node: Node): Name | null {
  if (node.kind === NodeKind.Class) {
    const class_ = node.value;
    if (class_.owner().kind === NodeKind.Stmt) {
      const name = class_.getName();
      return name !== null ? name.name : null;
    }
  }
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    if (func.isArrow()) {
      const parent = parentOf(node);
      if (parent.kind === ParentKind.VariableDeclarator) return parent.value.pat().asIdent();
      return null;
    }
  }
  return null;
}

/**
 * Cached results of `isReturningJSX`, `isReturningJSXOrNull` and `isReturningOnlyNull` for a
 * function, one bit per question.
 */
export class Returning implements Value {
  constructor(
    readonly computed: u8,
    readonly answers: u8,
  ) {}

  withComputed(value: u8): Returning {
    "use inline";
    return new Returning(value, this.answers);
  }

  withAnswers(value: u8): Returning {
    "use inline";
    return new Returning(this.computed, value);
  }

  static default(): Returning {
    return new Returning(0, 0);
  }
}

/** The two things `Components.detect` passes to a rule: `components` and `utils`. */
export class Components implements Value {
  constructor(
    readonly file: File,
    public pragmas: Pragmas | null,
    public wrapperFunctions: Pinned<Vec<WrapperFunction>> | null,
    readonly list: Inline<Pinned<ComponentList>>,
    /** The result of `getDetectedComponents`, by name. An entry may have been banned since it was added. */
    readonly detected: Inline<Pinned<HashMap<Name, Pinned<Vec<ComponentId>>, typeof OfNameName>>>,
    readonly related: Inline<Pinned<Related>>,
    readonly returning: Inline<Pinned<IdMap<Func, Returning>>>,
    readonly queue: Inline<Pinned<Queue>>,
    /** `null` while it's being called. */
    readonly stages: Inline<Pinned<Vec<Instructions | null>>>,
    public isStarted: boolean,
    public isFinished: boolean,
    /** See `Components.closestCandidate`. */
    readonly candidates: Inline<Pinned<IdMap<Scope, Scope | null>>>,
    /**
     * Cache of `Components.getPragmaComponentWrapper` for a function, where the result
     * doesn't depend on how far the walk is. Many nodes inside a function wrapped in many calls
     * look it up.
     */
    readonly wrappers: Inline<Pinned<IdMap<Func, Expr | null>>>,
    /** Cache of `getNameOfWrappedComponent`, by first argument. It scans a whole function body. */
    readonly wrapped: Inline<Pinned<IdMap<Expr, Name | null>>>,
    /** Cached `mayHaveExplicitComponents`. */
    public mayHaveExplicit: boolean | null,
    /** Cache for `isExplicitComponentFunction`. */
    readonly documentedAt: Inline<Pinned<AncestorMemo<u32 | null, u32 | null | undefined>>>,
  ) {}

  moved(): Components {
    return new Components(
      this.file,
      this.pragmas,
      this.wrapperFunctions,
      this.list.moved(),
      this.detected.moved(),
      this.related.moved(),
      this.returning.moved(),
      this.queue.moved(),
      this.stages.moved(),
      this.isStarted,
      this.isFinished,
      this.candidates.moved(),
      this.wrappers.moved(),
      this.wrapped.moved(),
      this.mayHaveExplicit,
      this.documentedAt.moved(),
    );
  }

  /** Returns false only if nothing but banned entries can get into this file's list. */
  static mayHaveAny(file: File): boolean {
    if (
      NAMES_BITS.some(x => mentionsBit(file, x)) ||
      file.hasExprsHirExprTagAndHirExprTag([ExprTag.Jsx, ExprTag.Null]) ||
      mentionsCreateClass(file, getCreateClassFromContext(file)) ||
      jsonGet(settings(file), letters("componentWrapperFunctions")) !== null
    )
      return true;
    // `@extends React.Component`
    const left = pinned(comments(file));
    if (!file.hasClasses()) return false;
    let found: boolean = false;
    for (let next = left.next(); next !== null; next = left.next()) {
      if (contains(next.commentValue(), letters("React."))) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Does no work until the first query. */
  static new(file: File): Components {
    return new Components(
      file,
      /* pragmas */ null,
      /* wrapperFunctions */ null,
      ComponentList.default(),
      /* detected */ HashMap.default2(OfNameName),
      Related.default(),
      IdMap.default<Func, Returning>(() => HashMap.default2<u32, Returning, typeof ManualsOfU32>(ManualsOfU32)),
      Queue.default(),
      /* stages */ new Vec<Instructions | null>(),
      /* isStarted */ false,
      /* isFinished */ false,
      /* candidates */ IdMap.default_2<Scope, Scope | null>(),
      /* wrappers */ IdMap.default_2<Func, Expr | null>(),
      /* wrapped */ IdMap.default_2<Expr, Name | null>(),
      /* mayHaveExplicit */ null,
      /* documentedAt */ AncestorMemo.default(),
    );
  }

  /** `componentUtil.isES6Component(node, context)`, for a node in the list. */
  isEs6Component(this: Pinned<Components>, node: Node): boolean {
    if (node.kind === NodeKind.Class) {
      const class_ = node.value;
      return isEs6Component(class_, this.getPragmas());
    }
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      const file = this.file;
      this.mayHaveExplicit ??= mayHaveExplicitComponents(file);
      return this.mayHaveExplicit && isExplicitComponentFunction(func, this.documentedAt);
    }
    return false;
  }

  /** Adds one more visitor between the detection and the rule. Add them in upstream's order. */
  with(this: Pinned<Components>, stage: Instructions): Components {
    "use inline";
    this.stages.push(stage);
    return this.moved();
  }

  getPragmas(this: Pinned<Components>): Pragmas {
    return (this.pragmas ??= Pragmas.new(this.file));
  }

  getWrapperFunctions(this: Pinned<Components>): Lasting<WrapperFunction[]> {
    "use inline";
    this.wrapperFunctions ??= getWrapperFunctions(this.file, this.getPragmas().pragma);
    return this.wrapperFunctions.all();
  }

  /** Queues `node` for `detectionInstructions`. */
  push(this: Pinned<Components>, node: Node): void {
    this.queue.push(atEnter(node), 0, node);
  }

  /** `callee.property.name` or `callee.name` */
  static nameOfCallee(callee: Expr): Bytes | null {
    const tag = callee.tag();
    if ((tag === ExprTag.Dot || tag === ExprTag.Index) && !callee.isChainRoot()) {
      return getPropertyName({ kind: NodeKind.Expr, value: callee });
    }
    const ident = callee.asIdent();
    return ident !== null ? ident.bytes() : null;
  }

  /** Collects the nodes where upstream's visitors do something. */
  start(this: Pinned<Components>): void {
    const old = this.isStarted;
    this.isStarted = true;
    if (old) return;
    const file = this.file;
    const pragmas = this.getPragmas();
    // With a stage, the timing of `components.list()` calls is observable, so no node can be skipped.
    const hasStages = this.stages.length !== 0;
    // CallExpression
    const all = this.getWrapperFunctions();
    if (
      all.some(x => {
        const name = x.property;
        return name === null || (isUtf8(name) && mentionsBit(file, bitOfName(latin1(name))));
      })
    ) {
      const properties = pinned(new Vec<Bytes | null>(80));
      properties.reserve(all.length);
      for (const item of all) properties.push(item.property);
      for (const item of file.exprsOf(ExprTag.Call)) {
        const call = groupedExpr(file, item);
        const callee2 = call.callee();
        const callee = callee2 !== null ? Components.nameOfCallee(callee2) : null;
        if (
          properties.all().some(other => (other === null || callee === null ? other === null && callee === null : isSame(other, callee)))
        ) {
          this.push({ kind: NodeKind.Expr, value: call });
        }
      }
    }
    // ClassExpression, ClassDeclaration
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      if (isEs6Component(class_, pragmas)) this.push({ kind: NodeKind.Class, value: class_ });
    }
    // ObjectExpression
    if (mentionsCreateClass(file, pragmas.createClass)) {
      const exprsOf = file.exprsOf(ExprTag.Call);
      const fileExprsOf = file.exprsOf(ExprTag.New);
      const list = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
      const fileExprsOfMappedList = mappedList<u32, Expr>(fileExprsOf, item => groupedExpr(file, item));
      const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), fileExprsOfMappedList.all()];
      for (const part of exprs) {
        for (const call of part) {
          const call2 = call.asCallLike();
          if (call2 === null) continue;
          for (const argument of call2.args().each(Expr)) {
            const node: Node = { kind: NodeKind.Expr, value: argument };
            if (argument.tag() === ExprTag.Object && isEs5Component(node, pragmas)) this.push(node);
          }
        }
      }
    }
    // FunctionExpression, FunctionDeclaration, ArrowFunctionExpression
    const canReturnJsxOrNull = file.hasExprsHirExprTagAndHirExprTag([ExprTag.Jsx, ExprTag.Null]) || mentionsBit(file, CREATE_ELEMENT_BIT_2);
    const fileEnd = file.hir.fns.length;
    for (let i = 0; i < fileEnd; i++) {
      const func = Func.fromRaw(file, i >>> 0);
      if (!func.isInTree()) continue;
      if (!isFunctionWithBody(func)) continue;
      const node: Node = { kind: NodeKind.Func, value: func };
      // A function that doesn't return JSX or `null` is never a component.
      if (hasStages || (func.isAsync() && func.isGenerator()) || (canReturnJsxOrNull && this.isReturningJsxOrNull(node, Branches.Any)))
        this.push(node);
    }
    // ThisExpression
    if (hasStages) {
      for (const Thi of file.exprsOf(ExprTag.This)) {
        const expr = groupedExpr(file, Thi);
        if (expr.isJsxTagName()) continue;
        this.push({ kind: NodeKind.Expr, value: expr });
      }
    }
    // MemberExpression of propTypes.js and defaultProps.js
    if (PROP_TYPES_OR_DEFAULT_PROPS_ETC_BITS.some(x => mentionsBit(file, x))) {
      const exprsOf = file.exprsOf(ExprTag.Dot);
      const fileExprsOf = file.exprsOf(ExprTag.Index);
      const list = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
      const fileExprsOfMappedList = mappedList<u32, Expr>(fileExprsOf, item => groupedExpr(file, item));
      const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), fileExprsOfMappedList.all()];
      for (const part of exprs) {
        for (const node of part) {
          const node2: Node = { kind: NodeKind.Expr, value: node };
          if (isPropTypesDeclaration(node2) || isDefaultPropsDeclaration(node2)) this.push(node2);
        }
      }
    }
    const queue = this.queue;
    const instructionss = this.stages.all();
    const vec = pinned(new Vec<Instructions>());
    for (const item of instructionss) {
      if (item === null) continue;
      vec.push(item);
    }
    const vecInstructionss = vec.all();
    const count = vecInstructionss.length;
    for (let i = 0; i < count; i++) {
      const rank = 1 + i;
      const stage = vecInstructionss[i];
      stage.nodes(file, (node, visit) => {
        queue.push(atEnter(node), rank, node);
        if (visit === Visit.EnterAndExit) {
          queue.push(atExit(node), rank, node);
          return;
        }
      });
    }
  }

  /** `detectionInstructions`, plus the one thing propTypes.js and defaultProps.js do to the list. */
  detect(this: Pinned<Components>, node: Node): void {
    switch (node.kind) {
      case NodeKind.Expr: {
        const e = node.value;
        const kind = e.kind();
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const call = kind.value;
            if (this.isPragmaComponentWrapper(node)) {
              const args = call.args().first(Expr);
              if (args !== null && args.asFn() !== null) {
                this.add(node, 2);
                return;
              }
            }
            return;
          }
          case ExprKindTag.Object:
            this.add(node, 2);
            return;
          case ExprKindTag.This:
            // The `this` that upstream bans here is never looked up, so only the search runs.
            // It can call `list()`, which has side effects.
            this.getParentStatelessComponent(node);
            return;
          default:
            this.getRelatedComponent(e);
            return;
        }
        break;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (func.isAsync() && func.isGenerator()) {
          this.add(node, 0);
          return;
        }
        const component = this.getStatelessComponent(node);
        if (component !== null) {
          this.add(component, 2);
          return;
        }
        return;
      }
      default:
        this.add(node, 2);
        return;
    }
  }

  instruct(this: Pinned<Components>, stage: usize, moment: Moment): void {
    if (stage >= this.stages.length) return;
    const instructions = this.stages.room[stage];
    this.stages.room[stage] = null;
    if (instructions === null) return;
    switch (moment.kind) {
      case MomentKind.Enter: {
        const node = moment.value;
        instructions.enter(node, this);
        break;
      }
      case MomentKind.Exit: {
        const node = moment.value;
        instructions.exit(node, this);
        break;
      }
      case MomentKind.ProgramExit:
        instructions.programExit(this);
        break;
    }
    if (stage < this.stages.length) this.stages.room[stage] = instructions;
  }

  /**
   * Runs everything upstream's visitors have done by the time the rule's listener is called at
   * `to`. It never moves backwards.
   */
  advance(this: Pinned<Components>, to: Wide): void {
    this.start();
    for (let event = this.queue.popUntil(to); event !== null; event = this.queue.popUntil(to)) {
      if (event.rank < 1) {
        this.detect(event.node);
      } else {
        if (event.rank >= 1) {
          const stage = event.rank - 1;
          if (atIsExit(event.at)) {
            this.instruct(stage, { kind: MomentKind.Exit, value: event.node });
            continue;
          }
        }
        if (event.rank < 1) unreachable();
        const stage = event.rank - 1;
        this.instruct(stage, { kind: MomentKind.Enter, value: event.node });
      }
    }
  }

  /** Runs the rest of the walk, then the stages' `Program:exit`. */
  finish(this: Pinned<Components>): void {
    this.advance(AT_END);
    const old = this.isFinished;
    this.isFinished = true;
    if (old) return;
    const end = this.stages.length;
    for (let stage = 0; stage < end; stage++) this.instruct(stage, { kind: MomentKind.ProgramExit });
  }

  add(this: Pinned<Components>, node: Node, confidence: u8): ComponentId {
    const id = this.list.add(node, confidence);
    if (confidence >= 2) {
      const name = nameOfDetectedComponent(normalize(node));
      if (name !== null) {
        const detected = this.detected.getOrInsertWith(name, () => new Vec<u32>(64));
        if (!(detected.length > 0 && detected.room[detected.length - 1] === id)) detected.push(id);
      }
    }
    return id;
  }

  get(this: Pinned<Components>, node: Node): ComponentId | null {
    return this.list.get(node);
  }

  set(this: Pinned<Components>, node: Node): ComponentId | null {
    return this.list.set(node);
  }

  getList(this: Pinned<Components>): Vec<ComponentId> {
    return this.list.getList();
  }

  getLength(this: Pinned<Components>): usize {
    "use inline";
    return this.list.getLength();
  }

  component(this: Pinned<Components>, id: ComponentId): Pinned<ComponentsListComponent> {
    return this.list.component(id);
  }

  componentMut(this: Pinned<Components>, id: ComponentId): Pinned<ComponentsListComponent> {
    return this.list.componentMut(id);
  }

  isDestructuredFromPragmaImport(this: Pinned<Components>, node: Node, variable: Name): boolean {
    return isDestructuredFromPragmaImport(node, variable, this.getPragmas().pragma);
  }

  /** `ask(node)`. For a function, the result is cached as the answer to `question`. */
  isReturning(this: Pinned<Components>, node: Node, question: u8, ask: (a: Node) => boolean): boolean {
    const nodeNormalize = normalize(node);
    if (nodeNormalize.kind !== NodeKind.Func) return ask(node);
    const func = nodeNormalize.value;
    const bit = (1 << question) & 255;
    const known = this.returning.get(func);
    if (known !== null && (known.computed & bit) !== 0) return (known.answers & bit) !== 0;
    const answer = ask(node);
    const to = this.returning.ids.getOrInsertWithVec(func.id, () => {
      return Returning.default();
    });
    aim<Returning>(to, aimed<Returning>(to).withComputed(aimed<Returning>(to).computed | bit));
    aim<Returning>(to, aimed<Returning>(to).withAnswers(aimed<Returning>(to).answers | ((bitOf(answer) << question) & 255)));
    return answer;
  }

  /** `isReturningJSX` */
  isReturningJsx(this: Pinned<Components>, node: Node, branches: Branches): boolean {
    "use inline";
    const pragma = this.getPragmas().pragma;
    return this.isReturning(node, bitOf(branches === Branches.All), node => isReturningJsx(node, pragma, branches, Nulls.Ignore));
  }

  /** `isReturningJSXOrNull` */
  isReturningJsxOrNull(this: Pinned<Components>, node: Node, branches: Branches): boolean {
    "use inline";
    const pragma = this.getPragmas().pragma;
    return this.isReturning(node, 2 + bitOf(branches === Branches.All), node => isReturningJsx(node, pragma, branches, Nulls.Count));
  }

  isReturningOnlyNull(this: Pinned<Components>, node: Node): boolean {
    return this.isReturning(node, 4, isReturningOnlyNull);
  }

  /** `getPragmaComponentWrapper`. Returns the outermost wrapper function call around `node`. */
  getPragmaComponentWrapper(this: Pinned<Components>, node: Node): Expr | null {
    const func = nodeAsFunc(node);
    const known = func !== null ? this.wrappers.get_3(func) : undefined;
    if (known !== undefined) return known;
    let currentNode = node;
    let prevNode: Expr | null = null;
    // The answer for `a.memo(..)` depends on how far the walk is, so it isn't cached.
    let isCertain2: boolean = true;
    for (;;) {
      const parent = parentOf(currentNode);
      if (parent.kind !== ParentKind.CallExpression) break;
      const call = parent.value;
      const callee2 = call.callee();
      const callee = callee2 !== null ? callee2.tag() : null;
      isCertain2 &&= !(callee !== null && (callee === ExprTag.Dot || callee === ExprTag.Index));
      if (!this.isPragmaComponentWrapper({ kind: NodeKind.Expr, value: call })) break;
      currentNode = { kind: NodeKind.Expr, value: call } as Node;
      prevNode = call;
    }
    if (isCertain2 && func !== null) this.wrappers.insert_2(func, prevNode);
    return prevNode;
  }

  /**
   * `nodeWrapsComponent`. True if `memo` or `forwardRef` wraps a component that's already
   * detected, false if it creates a new one.
   */
  nodeWrapsComponent(this: Pinned<Components>, node: Call): boolean {
    const first = node.args().first(Expr);
    let name: Name | null;
    if (first !== null) {
      const name2 = (): Name | null => getNameOfWrappedComponent(node.args());
      const to = this.wrapped.ids.getOrInsertWith_2(first.id, name2);
      name = aimed(to);
    } else {
      name = null;
    }
    const childComponent = name;
    // `getDetectedComponents` calls `list()`, which copies used props to the enclosing components.
    if (this.stages.length !== 0) pinned(this.list.getList());
    if (childComponent === null) return false;
    const componentIds = this.detected.get(childComponent);
    if (componentIds === null) return false;
    let left = componentIds.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      if (this.list.component(left2[0]).confidence >= 2) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** `isPragmaComponentWrapper`. The result depends on how far the walk is. */
  isPragmaComponentWrapper(this: Pinned<Components>, node: Node): boolean {
    const expr = nodeAsExpr(node);
    const call = expr !== null ? expr.asCall() : null;
    if (call === null) return false;
    const callee = call.callee();
    const name = Components.nameOfCallee(callee);
    const tag = callee.tag();
    if ((tag === ExprTag.Dot || tag === ExprTag.Index) && !callee.isChainRoot()) {
      const calleeObject = callee.object();
      const name2 = calleeObject !== null ? calleeObject.asIdent() : null;
      const object = name2 !== null ? name2.bytes() : null;
      const all = this.getWrapperFunctions();
      const isWrapper = all.some(
        x =>
          x.object !== null &&
          (x.object === null || object === null ? x.object === null && object === null : isSame(x.object, object)) &&
          (x.property === null || name === null ? x.property === null && name === null : isSame(x.property, name)),
      );
      return isWrapper && !this.nodeWrapsComponent(call);
    }
    const pragma = this.getPragmas().pragma;
    const found = this.getWrapperFunctions().some(item => {
      if (!(item.property === null || name === null ? item.property === null && name === null : isSame(item.property, name))) return false;
      const object2 = item.object;
      if (object2 !== null) {
        // Functions coming from the current pragma need special handling
        const ident = callee.asIdent();
        const name = ident !== null && isSame(object2, pragma) ? ident : null;
        return name !== null && this.isDestructuredFromPragmaImport(node, name);
      }
      return true;
    });
    return found;
  }

  getParentComponent(this: Pinned<Components>, node: Node): Node | null {
    const pragmas = this.getPragmas();
    const parentEs6Component = getParentEs6Component(node, pragmas);
    let node2: Node | null;
    if (parentEs6Component !== null) {
      node2 = { kind: NodeKind.Class, value: parentEs6Component };
    } else {
      const parentEs5Component = getParentEs5Component(node, pragmas);
      node2 = parentEs5Component !== null ? { kind: NodeKind.Expr, value: parentEs5Component } : null;
    }
    return node2 ?? this.getParentStatelessComponent(node);
  }

  static isInAllowedPositionForComponent(node: Node): boolean {
    for (;;) {
      const parent = parentOf(node);
      switch (parent.kind) {
        case ParentKind.VariableDeclarator:
        case ParentKind.AssignmentExpression:
        case ParentKind.Property:
        case ParentKind.ReturnStatement:
        case ParentKind.ExportDefaultDeclaration:
        case ParentKind.ArrowFunctionExpression:
          return true;
        case ParentKind.SequenceExpression: {
          const sequence = parent.value;
          if (parentAsExpression(node)?.eq2(lastSequenceExpression(sequence)) === true) {
            node = { kind: NodeKind.Expr, value: sequence } as Node;
            continue;
          }
          break;
        }
      }
      return false;
    }
  }

  /**
   * `getStatelessComponent`. Returns `node` if it's a stateless component, or the `memo` or
   * `forwardRef` call around it.
   */
  getStatelessComponent(this: Pinned<Components>, node: Node): Node | null {
    const node2 = normalize(node);
    const func = nodeAsFunc(node2);
    if (!(func !== null && isFunctionWithBody(func))) return null;
    const funcName = func.getName();
    const id = funcName !== null ? funcName.bytes() : null;
    if (func.kind() === FnKind.Decl)
      return (id === null || isFirstLetterCapitalized(id)) && this.isReturningJsxOrNull(node2, Branches.Any) ? node2 : null;
    const parent = parentOf(node2);
    const left = parent.kind === ParentKind.AssignmentExpression ? parent.value.left() : null;
    const memberOnTheLeft = left !== null && isMemberExpression(left) ? left : null;
    const isPropertyAssignment = memberOnTheLeft !== null;
    const isModuleExportsAssignment =
      memberOnTheLeft !== null && memberOnTheLeft.object()?.isIdent("module") === true && isMemberCalled(memberOnTheLeft, "exports");
    switch (parent.kind) {
      case ParentKind.ExportDefaultDeclaration:
        return this.isReturningJsx(node2, Branches.Any) ? node2 : null;
      case ParentKind.VariableDeclarator: {
        const declarator = parent.value;
        if (this.isReturningJsxOrNull(node2, Branches.Any)) {
          const ident = declarator.pat().asIdent();
          const name = ident !== null ? ident.bytes() : null;
          // case: const any = () => { return (props) => null }
          // case: const any = () => (props) => null
          return isFirstLetterCapitalized(name) ? node2 : null;
        }
        break;
      }
      case ParentKind.ReturnStatement:
      case ParentKind.ArrowFunctionExpression:
        if (!this.isReturningJsx(node2, Branches.Any)) return null;
        break;
    }
    // case: any = () => { return => null }
    // case: any = () => null
    if (left !== null) {
      if (!isPropertyAssignment && this.isReturningJsxOrNull(node2, Branches.Any)) {
        const ident = left.asIdent();
        const name = ident !== null ? ident.bytes() : null;
        return isFirstLetterCapitalized(name) ? node2 : null;
      }
    }
    let enclosingFunction: Func | null;
    if (parent.kind === ParentKind.ArrowFunctionExpression) {
      // case: any = () => () => null
      // case: { any: () => () => null }
      enclosingFunction = parent.value;
    } else if (parent.kind === ParentKind.ReturnStatement) {
      const statement = parent.value;
      // case: any = function() {return function() {return null;};}
      // case: { any: function() {return function() {return null;};} }
      if (isFirstLetterCapitalized(id)) return node2;
      // `node.parent.parent.parent`, if the `return` is directly in a function's block.
      enclosingFunction = nodeAsFunc(statement.parent());
    } else {
      enclosingFunction = null;
    }
    const name = enclosingFunction !== null ? parentName(parentOf({ kind: NodeKind.Func, value: enclosingFunction })) : undefined;
    if (name !== undefined && this.isReturningJsxOrNull(node2, Branches.Any)) return isFirstLetterCapitalized(name) ? node2 : null;
    if (parent.kind === ParentKind.Property) {
      const property = parent.value;
      const key = keyOf(property);
      // for case abc = { [someobject.somekey]: props => { ... return not-jsx } }
      const keyKind = key !== null ? key.kind : null;
      const x =
        keyKind !== null && keyKind.kind === KeyKindTag.Computed && isMemberExpression(keyKind.value) && !keyKind.value.isChainRoot();
      if (x && !this.isReturningJsx(node2, Branches.Any) && !this.isReturningOnlyNull(node2)) return null;
      // case: { f() { return ... } }
      // case: { f: () => ... }
      if (id === null && !(key !== null && key.isComputed()))
        return isFirstLetterCapitalized(getPropertyName(property)) && this.isReturningJsx(node2, Branches.Any) ? node2 : null;
    }
    // Case like `React.memo(() => <></>)` or `React.forwardRef(...)`
    const pragmaComponentWrapper = this.getPragmaComponentWrapper(node2);
    if (pragmaComponentWrapper !== null && this.isReturningJsxOrNull(node2, Branches.Any)) {
      return { kind: NodeKind.Expr, value: pragmaComponentWrapper };
    }
    if (!(Components.isInAllowedPositionForComponent(node2) && this.isReturningJsxOrNull(node2, Branches.Any))) return null;
    if (Components.isParentComponentNotStatelessComponent(func, parent)) return null;
    if (id !== null) return isFirstLetterCapitalized(id) ? node2 : null;
    if (
      memberOnTheLeft !== null &&
      !isModuleExportsAssignment &&
      !isFirstLetterCapitalized(getPropertyName({ kind: NodeKind.Expr, value: memberOnTheLeft }))
    )
      return null;
    if (parent.kind === ParentKind.Property && this.isReturningOnlyNull(node2)) return null;
    return node2;
  }

  /**
   * True if `node` is passed to a call whose callee has a wrapper function's name. Only then
   * does `getStatelessComponent`'s result depend on how far the walk is, and only then does it
   * call `list()`.
   */
  isPassedToWrapper(this: Pinned<Components>, node: Node): boolean {
    const parent = parentOf(normalize(node));
    if (parent.kind !== ParentKind.CallExpression) return false;
    const call = parent.value;
    const callee = call.callee();
    const name = callee !== null ? Components.nameOfCallee(callee) : null;
    return this.getWrapperFunctions().some(x =>
      x.property === null || name === null ? x.property === null && name === null : isSame(x.property, name),
    );
  }

  /**
   * The closest scope at or above `scope` whose function is a stateless component or is passed
   * to a wrapper. It's cached, so many nodes under many nested functions climb each scope only
   * once.
   */
  closestCandidate(this: Pinned<Components>, scope: Scope): Scope | null {
    const passed = pinned(new Vec<Scope>(96));
    let current: Scope | null = scope;
    let found: Scope | null;
    for (;;) {
      if (current === null) {
        found = null;
        break;
      }
      const known = this.candidates.get_3(current);
      if (known !== undefined) {
        found = known;
        break;
      }
      passed.push(current);
      const node = current.node();
      if (this.isPassedToWrapper(node) || this.getStatelessComponent(node) !== null) {
        found = current;
        break;
      }
      current = current.parent();
    }
    for (const item of passed.all()) this.candidates.insert_2(item, found);
    return found;
  }

  getParentStatelessComponent(this: Pinned<Components>, node: Node): Node | null {
    let scope: Scope | null = nodeScope(node);
    for (;;) {
      const candidate: Scope | null = scope !== null ? this.closestCandidate(scope) : null;
      if (candidate === null) break;
      const found = this.getStatelessComponent(candidate.node());
      if (found !== null) return found;
      scope = candidate.parent();
    }
    return null;
  }

  /** `getRelatedComponent`, for a `MemberExpression`. Adds what it finds to the list. */
  getRelatedComponent(this: Pinned<Components>, member: Expr): ComponentId | null {
    "use inline";
    const componentNode = this.related.componentNode(member);
    if (componentNode === null) return null;
    return this.add(componentNode, 1);
  }

  /** `isParentComponentNotStatelessComponent`. `parent` is `node`'s parent. */
  static isParentComponentNotStatelessComponent(node: Func, parent: Parent): boolean {
    if (parent.kind !== ParentKind.Property) return false;
    const property = parent.value;
    // custom component functions must start with a capital letter
    // For a character outside the BMP, `charAt(0)` is a lone surrogate, which has no case.
    const name = getPropertyName(property);
    if (name === null) return false;
    const [first, size]: [u32, usize] = wtf8CodepointAt(name, 0);
    // react render function cannot have params
    if (!(first > 0xffff || (size <= name.length && isLowerCase(cut(name, 0, size))))) return false;
    node.thisParam();
    const iterator = node.params().intoIter();
    const thisParam = node.thisParam();
    const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const nodeIterator: Pinned<Iter<Param>> = node.params().intoIter();
    let found: Param | null = null;
    outer: {
      for (const param of params) {
        found = param;
        break outer;
      }
      for (let next: Param | null = nodeIterator.next(Param); next !== null; next = nodeIterator.next(Param)) {
        found = next;
        break outer;
      }
    }
    return found !== null;
  }
}
