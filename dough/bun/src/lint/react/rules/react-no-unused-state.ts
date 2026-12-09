"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { crlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Class, FnBodyKind, type Func, type Key, KeyKindTag, type Member, Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, ident, slice } from "../../ast/index.ts";
import { type Ident, type Name as AstNameName, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeAsFunc, nodeOwnerOrSelf, nodeSpan, nodeSpannedSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type EntityName, TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind, walkNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { getPropertyName, nameOfKey, unwrapTsAsExpression } from "../util-ast.ts";
import { Pragmas, isEs5Component, isEs6Component } from "../util-component-util.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Reference, type SemanticSymbol, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getStaticStringValue, isLiteral, isMemberExpression, isPropertyDefinition } from "../../utils/ast-utils.ts";
import {
  type Target,
  type TargetKind,
  TargetKindTag,
  TargetTag,
  estreeParent,
  estreeTypeName,
  getValueOfTargetKind,
  targetElements,
  targetKind as utilsEstreeCompatTargetKind,
} from "../../utils/estree-compat.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, type Name as SemaHirName, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const STATE_OR_SET_STATE_ETC_BITS: Lasting<u32[]> = bitsOfNames(["state", "setState", "getInitialState", "#getInitialState"]);

/** Disallow definitions of unused state */
export class NoUnusedState implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unused-state", Kind.None).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoUnusedState {
    return new NoUnusedState();
  }

  start(file: File): true | null {
    return (
      (STATE_OR_SET_STATE_ETC_BITS.some(x => mentionsBit(file, x)) &&
        (file.hasClasses() || mentionsCreateClass(file, getCreateClassFromContext(file)))) ||
      null
    );
  }

  /** Upstream's listeners do nothing outside a component, so only the components and their contents are walked. */
  finish(cx: Pinned<Cx<NoUnusedState>>): void {
    const file = cx.base.file;
    const pragmas = Pragmas.new(file);
    const end = file.hir.classes.length;
    const components = pinned(new Vec<Node>());
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      if (!isEs6Component(class_, pragmas)) continue;
      components.push({ kind: NodeKind.Class, value: class_ });
    }
    if (mentionsCreateClass(file, pragmas.createClass)) {
      for (const item of file.exprsOf(ExprTag.Object)) {
        const node: Node = { kind: NodeKind.Expr, value: groupedExpr(file, item) };
        if (!isEs5Component(node, pragmas)) continue;
        components.push(node);
      }
    }
    sortSliceUnstableByKey<Node, u32>(components.all(), it => nodeSpannedSpan(it).start, u32Cmp);
    const walk = pinned(
      new Walk(
        file,
        pragmas,
        /* classInfo */ null,
        /* stateParameters */ new Vec<AstNameName | null>(),
        /* enclosingFunctions */ AncestorMemo.default(),
        /* unused */ new Vec<[Prop, Cow<Bytes, Pinned<Buf>>]>(),
      ),
    );
    let walkedTo: u32 = 0;
    for (const component of components.all()) {
      if (nodeSpan(component).start < walkedTo) continue;
      walkedTo = nodeSpan(component).end;
      const iterator = pinned(walk.functionsEnclosing(component));
      const vec = pinned(new Vec<AstNameName | null>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        const parameter = stateParameter(next);
        if (parameter === undefined) continue;
        vec.push(parameter);
      }
      walk.stateParameters.become(vec);
      walkNode(component, walk);
    }
    const props = walk.unused.all();
    for (const [node, name] of props) cx.report(node, UNUSED_STATE_FIELD).data("name", name).drop();
  }
}

const UNUSED_STATE_FIELD: Message = Message.new("unusedStateField", "Unused state field: '{{name}}'");

/** `quasis[0].value.raw` for the text between the backticks. espree normalizes each line break in it to `\n`. */
function rawOf(file: File, rawText: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (usesTypescriptParser(file)) return { kind: CowKind.Borrowed, value: rawText };
  return crlfAsLf(rawText);
}

function getName(node: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return { kind: CowKind.Borrowed, value: name.bytes() };
  }
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    return template.getExprs().isEmpty(Expr) ? rawOf(node.file, template.raw(0)) : null;
  }
  return getStaticStringValue(node);
}

/** `getName(node.key)` */
function getNameOfKey(file: File, key: Key): Cow<Bytes, Pinned<Buf>> | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.String: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Number: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedNumber: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedString: {
      const name = kind.value;
      // For a template literal, use the raw source text.
      const bytes = slice(file, key.innerSpan(file));
      if (bytes.length >= 2 && bytes[0] === ch("`") && bytes[bytes.length - 1] === ch("`")) {
        const rawText = cut(bytes, 1, bytes.length - 1);
        return rawOf(file, rawText);
      }
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Private:
      return null;
    case KeyKindTag.Computed:
      return getName(kind.value);
  }
}

/** `getName(node.property)` */
function getNameOfProperty(node: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const name = kind.name;
    if (!node.isPrivateMember()) return { kind: CowKind.Borrowed, value: name.bytes() };
  }
  if (kind.kind === ExprKindTag.Index) return getName(kind.index);
  return null;
}

function isThisExpression(node: Expr): boolean {
  "use inline";
  return unwrapTsAsExpression(node).tag() === ExprTag.This;
}

/**
 * True if `node`, as its parent sees it, is a `MemberExpression` on `this` whose property's `getName` is `name`. A
 * chain root doesn't count, because its parent sees a `ChainExpression`.
 */
function isMemberOfThis(node: Expr, name: Bytes): boolean {
  if (!(isMemberExpression(node) && !node.isChainRoot())) return false;
  const nodeObject = node.object();
  if (!(nodeObject !== null && isThisExpression(nodeObject))) return false;
  const cow = getNameOfProperty(node);
  return cow !== null && isSame(cowDeref_U8s(cow), name);
}

/** `isDirectStateReference`. Also matches `this[state]` and `this.#state`, but not `this["state"]`. */
function isDirectStateReference(node: Expr): boolean {
  const propertyName = getPropertyName({ kind: NodeKind.Expr, value: node });
  if (!(propertyName !== null && isText(propertyName, "state"))) return false;
  const nodeObject = node.object();
  return nodeObject !== null && isThisExpression(nodeObject);
}

/** True if ESTree has a node between `e` and `parent` that this AST doesn't have, other than a `ChainExpression`. */
function isWrapped(e: Expr, parent: Node): boolean {
  const isInBraces = e.jsxContainerSpan() !== null && e.tag() !== ExprTag.Spread;
  let holds = isInBraces;
  if (!holds) {
    if (parent.kind === NodeKind.Expr) {
      const above = parent.value;
      // Each `!` is a `TSNonNullExpression`.
      holds = above.nonNullCount() > 1;
    } else if (parent.kind === NodeKind.Class) {
      const class_ = parent.value;
      // A `Decorator`.
      holds = class_.extends()?.eq2(e) !== true;
    } else {
      holds = false;
    }
  }
  return holds;
}

/** `param.name` */
function nameOfParam(param: Param): AstNameName | null {
  const ident = param.pat().asIdent();
  return ident !== null && estreeTypeName({ kind: NodeKind.Param, value: param }) === "Identifier" ? ident : null;
}

/** The second parameter's `name`, if `function` has one and is a method that `isStateParameterReference` recognizes. */
function stateParameter(function_: Func): AstNameName | null | undefined {
  const owner = function_.owner();
  if (owner.kind !== NodeKind.Member) return undefined;
  const parent = owner.value;
  if (!function_.hasBody() || estreeTypeName({ kind: NodeKind.Member, value: parent }) !== "MethodDefinition") return undefined;
  const key = parent.key();
  if (key === null) return undefined;
  const name = nameOfKey(key);
  if (name === null) return undefined;
  const getsTheState = isText(name, "getDerivedStateFromProps")
    ? parent.isStatic()
    : isText(name, "shouldComponentUpdate") ||
      isText(name, "componentWillUpdate") ||
      isText(name, "UNSAFE_componentWillUpdate") ||
      isText(name, "getSnapshotBeforeUpdate") ||
      isText(name, "componentDidUpdate");
  function_.thisParam();
  const iterator = function_.params().intoIter();
  const thisParam = function_.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator2: Pinned<Iter<Param>> = function_.params().intoIter();
  let found: Param | null = null;
  let count = 0;
  outer: {
    for (const param of params) {
      if (!(count++ >= 1)) continue;
      found = param;
      break outer;
    }
    for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
      if (!(count++ >= 1)) continue;
      found = next;
      break outer;
    }
  }
  return found !== null && getsTheState ? nameOfParam(found) : undefined;
}

class ClassInfo implements Value {
  constructor(
    /** Each property with its key's `getName`. */
    readonly stateFields: Inline<Pinned<Vec<[Prop, Cow<Bytes, Pinned<Buf>>]>>>,
    readonly usedStateFields: Inline<Pinned<HashSet<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>>>,
    public aliases: Pinned<HashSet<AstNameName, typeof OfNameName>> | null,
  ) {}

  static default(): ClassInfo {
    "use inline";
    return new ClassInfo(new Vec<[Prop, Cow<Bytes, Pinned<Buf>>]>(), HashSet.default2(OfCowU8s), null);
  }
}

/**
 * Upstream's listeners. Upstream has one `classInfo` and no stack, so anything nested in a component can replace or
 * end it.
 */
class Walk implements Value {
  constructor(
    readonly file: File,
    readonly pragmas: Pragmas,
    public classInfo: Pinned<ClassInfo> | null,
    /** `stateParameter` of each function enclosing the current node. */
    readonly stateParameters: Inline<Pinned<Vec<AstNameName | null>>>,
    /** Innermost function enclosing a node. */
    readonly enclosingFunctions: Inline<Pinned<AncestorMemo<Func>>>,
    /** The fields to report. */
    readonly unused: Inline<Pinned<Vec<[Prop, Cow<Bytes, Pinned<Buf>>]>>>,
  ) {}

  /** Functions enclosing `node`, innermost first. */
  functionsEnclosing(this: Pinned<Walk>, node: Node): Successors<Func> {
    "use inline";
    return new Successors<Func>(
      this.enclosingFunctions.find(node, (given, parent) => nodeAsFunc(parent)),
      it => it.enclosing(),
    );
  }

  /** `isES5Component`, for an `ObjectExpression`. */
  isEs5Component(this: Pinned<Walk>, node: Expr): boolean {
    const parent = node.parent();
    return (
      parent.kind === NodeKind.Expr && parent.value.callee() !== null && isEs5Component({ kind: NodeKind.Expr, value: node }, this.pragmas)
    );
  }

  /** `isES5Component(node.parent.parent)`, where `node` is the `FunctionExpression` `function`. */
  isInEs5Component(this: Pinned<Walk>, function_: Expr): boolean {
    const parent = estreeParent({ kind: NodeKind.Expr, value: function_ });
    if (isWrapped(function_, parent)) {
      const isDeeper = parent.kind === NodeKind.Expr && parent.value.nonNullCount() > 2;
      return !isDeeper && isEs5Component(parent, this.pragmas);
    }
    const above = estreeParent(parent);
    const node = nodeOwnerOrSelf(parent);
    let grandparent: Node;
    switch (node.kind) {
      case NodeKind.Prop: {
        const property = node.value;
        if (property.isJsxAttribute()) return false;
        grandparent = above;
        break;
      }
      case NodeKind.Param:
        grandparent = above;
        break;
      case NodeKind.Expr: {
        const e = node.value;
        if (e.isChainRoot()) {
          // The grandparent is a `ChainExpression`, which this AST doesn't have. The enclosing call's callee has the
          // same parent, so it gets the same answer.
          const expr = nodeAsExpr(above);
          const callee = expr !== null ? expr.callee() : null;
          if (callee !== null && e.jsxContainerSpan() === null) grandparent = { kind: NodeKind.Expr, value: callee };
          else return false;
          break;
        }
        if (!isWrapped(node.value, above)) {
          grandparent = above;
          break;
        }
        return false;
      }
      default:
        return false;
    }
    return isEs5Component(grandparent, this.pragmas);
  }

  /**
   * `isAliasedStateReference || isStateParameterReference(node)`, for a node with this `name`. A node without a name
   * matches a state parameter without a name.
   */
  isNameOfState(this: Pinned<Walk>, name: AstNameName | null): boolean {
    const classInfo = this.classInfo;
    const aliases = classInfo !== null ? classInfo.aliases : null;
    let holds: boolean;
    if (name !== null) {
      if (aliases !== null) {
        holds = aliases.has(name);
      } else {
        holds = false;
      }
    } else {
      holds = false;
    }
    return (
      holds ||
      this.stateParameters.all().some(other => (other === null || name === null ? other === null && name === null : other.eq2(name)))
    );
  }

  /** `isStateReference`, for `node` as its parent sees it. */
  isStateReference(this: Pinned<Walk>, node: Expr): boolean {
    return (isDirectStateReference(node) && !node.isChainRoot()) || this.isNameOfState(node.asIdent());
  }

  hasAliases(this: Pinned<Walk>): boolean {
    "use inline";
    const classInfo = this.classInfo;
    return classInfo !== null && classInfo.aliases !== null;
  }

  setAliases(this: Pinned<Walk>, aliases: Pinned<HashSet<AstNameName, typeof OfNameName>> | null): void {
    "use inline";
    const classInfo = this.classInfo;
    if (classInfo !== null) classInfo.aliases = aliases;
  }

  /** `classInfo.aliases.add(name)`, if there are aliases. */
  addAlias(this: Pinned<Walk>, name: AstNameName): void {
    "use inline";
    const it = this.classInfo;
    const aliases = it !== null ? it.aliases : null;
    if (aliases !== null) aliases.insert(name);
  }

  /** `addStateFields`. Does nothing unless `node` is an `ObjectExpression`. */
  addStateFields(this: Pinned<Walk>, node: Expr): void {
    const classInfo = this.classInfo;
    const kind = node.kind();
    if (!(classInfo !== null && kind.kind === ExprKindTag.Object)) return;
    const properties = kind.value;
    for (const property of properties.each(Prop)) {
      const key = property.key();
      let key2: Key | null;
      if (key !== null) {
        const kind = key.kind;
        key2 = !(kind.kind === KeyKindTag.Computed && kind.value.tag() === ExprTag.Ident) ? key : null;
      } else {
        key2 = null;
      }
      const name = key2 !== null ? getNameOfKey(this.file, key2) : null;
      if (name !== null) classInfo.stateFields.push([property, name]);
    }
  }

  /** `addUsedStateField`, given the node's `getName`. */
  addUsedStateField(this: Pinned<Walk>, name: Cow<Bytes, Pinned<Buf>> | null): void {
    const classInfo = this.classInfo;
    if (classInfo !== null && name !== null && cowDeref_U8s(name).length !== 0) classInfo.usedStateFields.insert(name);
  }

  handleStateDestructuring(this: Pinned<Walk>, node: Target): void {
    for (const property of targetElements(node).all()) {
      const estreeCompatTarget = property.target;
      const key = property.key;
      const targetKind = estreeCompatTarget !== null ? utilsEstreeCompatTargetKind(estreeCompatTarget) : null;
      if (key !== null) {
        this.addUsedStateField(getNameOfKey(this.file, key));
      } else if (key === null && targetKind !== null && targetKind.kind === TargetKindTag.Ident) {
        const name = targetKind.value;
        this.addAlias(name);
      }
    }
  }

  handleAssignment(this: Pinned<Walk>, left: Target, right: Expr): void {
    const unwrappedRight = unwrapTsAsExpression(right);
    const targetKind = utilsEstreeCompatTargetKind(left);
    switch (targetKind.kind) {
      case TargetKindTag.Ident: {
        const name = targetKind.value;
        if (this.isStateReference(unwrappedRight)) {
          this.addAlias(name);
          return;
        }
        return;
      }
      case TargetKindTag.Object:
        if (this.isStateReference(unwrappedRight)) {
          this.handleStateDestructuring(left);
          return;
        }
        if (isThisExpression(unwrappedRight) && this.hasAliases()) {
          for (const property of targetElements(left).all()) {
            const key = property.key;
            const name = key !== null ? getNameOfKey(this.file, key) : null;
            // With a default, the value is an `AssignmentPattern`.
            if (!(name !== null && isText(cowDeref_U8s(name), "state")) || property.default_ !== null) continue;
            const value = property.target;
            const target: [Target, TargetKind] | null = value !== null ? [value, utilsEstreeCompatTargetKind(value)] : null;
            if (target !== null && target[1].kind === TargetKindTag.Ident) {
              const name = getValueOfTargetKind(target[1]);
              this.addAlias(name);
            } else if (target !== null && target[1].kind === TargetKindTag.Object) {
              this.handleStateDestructuring(target[0]);
            }
          }
          return;
        }
        break;
    }
  }

  /** `reportUnusedFields`. Also ends the `classInfo`. */
  reportUnusedFields(this: Pinned<Walk>): void {
    const old = this.classInfo;
    this.classInfo = null;
    if (old !== null) {
      const { stateFields, usedStateFields } = old;
      for (const stateField of stateFields.all()) {
        const name = stateField[1];
        const state = fxBuildHasherBuildHasher();
        const all = cowDeref_U8s(name);
        state.writeUsize(all.length);
        state.write(all);
        if (
          usedStateFields.places.find(state.finish(), i => isSame(cowDeref_U8s(usedStateFields.all.room[i]), cowDeref_U8s(name))) !== null
        )
          continue;
        this.unused.push(stateField);
      }
    }
  }

  callExpression(this: Pinned<Walk>, node: Expr): void {
    const call = node.asCall();
    if (call === null) return;
    // `isSetStateCall`
    if (!isMemberOfThis(unwrapTsAsExpression(call.callee()), letters("setState"))) return;
    const args = call.args().first(Expr);
    const argument = args !== null ? unwrapTsAsExpression(args) : null;
    if (argument === null) return;
    const function_ = argument.asFn();
    if (!(function_ !== null && function_.isArrow())) {
      this.addStateFields(argument);
      return;
    }
    const body = function_.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      this.addStateFields(unwrapTsAsExpression(body2));
    }
    const firstParam = function_.params().first(Param);
    if (!(firstParam !== null && this.hasAliases())) return;
    if (estreeTypeName({ kind: NodeKind.Param, value: firstParam }) === "ObjectPattern") {
      this.handleStateDestructuring({ kind: TargetTag.Pat, value: firstParam.pat() });
      return;
    }
    const name = nameOfParam(firstParam);
    if (name !== null) this.addAlias(name);
  }

  /** `ClassProperty, PropertyDefinition` and `PropertyDefinition, ClassProperty` */
  propertyDefinition(this: Pinned<Walk>, node: Member): void {
    const value = node.init();
    if (value === null) return;
    const key = node.key();
    const name = key !== null ? getNameOfKey(this.file, key) : null;
    const name2 = name !== null ? cowDeref_U8s(name) : null;
    const unwrappedValue = unwrapTsAsExpression(value);
    const kind = unwrappedValue.kind();
    if (node.isStatic()) {
      if (name2 !== null && isText(name2, "getDerivedStateFromProps")) {
        const function_ = value.asFn();
        if (function_ !== null) {
          this.getDerivedStateFromProps(function_);
          return;
        }
      }
      return;
    }
    if (kind.kind === ExprKindTag.Object && name2 !== null && isText(name2, "state")) {
      this.addStateFields(unwrappedValue);
      return;
    }
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      if (function_.isArrow()) this.setAliases(HashSet.default2(OfNameName));
    }
  }

  /** The `isGDSFP(node)` branch of the second of those listeners. `function` is `node.value`. */
  getDerivedStateFromProps(this: Pinned<Walk>, function_: Func): void {
    // For a named function expression, upstream finds the scope that declares only the function's name.
    if (function_.getName() !== null) return;
    function_.thisParam();
    const iterator = function_.params().intoIter();
    const thisParam = function_.thisParam();
    const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator2: Pinned<Iter<Param>> = function_.params().intoIter();
    let found: Param | null = null;
    let count = 0;
    outer: {
      for (const param of params) {
        if (!(count++ >= 1)) continue;
        found = param;
        break outer;
      }
      for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
        if (!(count++ >= 1)) continue;
        found = next;
        break outer;
      }
    }
    const stateArg = found !== null && nameOfParam(found) !== null ? found : null;
    const argVar: SemanticSymbol | null = stateArg !== null ? stateArg.pat().symbol() : null;
    if (argVar === null) return;
    const ofVariable = referenceList(argVar.file).ofVariable(argVar.index);
    const list = referenceList(argVar.file).all.all();
    for (const item of ofVariable) {
      const identifier: Expr | null = new Reference(argVar.file, list[item]).expr();
      if (identifier === null) continue;
      const parent = identifier.parent();
      if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        if (isMemberExpression(parent2)) this.addUsedStateField(getNameOfProperty(parent2));
      }
    }
  }

  functionExpression(this: Pinned<Walk>, node: Func): void {
    // A class method's `parent.parent` is a `ClassBody`, never an ES5 component.
    const owner = node.owner();
    if (owner.kind !== NodeKind.Expr) return;
    const function_ = owner.value;
    if (estreeTypeName({ kind: NodeKind.Func, value: node }) !== "FunctionExpression" || !this.isInEs5Component(function_)) return;
    const parent = function_.parent();
    const key = parent.kind === NodeKind.Prop ? parent.value.key() : null;
    const bytes = key !== null ? nameOfKey(key) : null;
    if (bytes !== null && isText(bytes, "getInitialState")) {
      const bodyStatements = node.bodyStatements();
      const lastBodyNode = bodyStatements !== null ? bodyStatements.last(Stmt) : null;
      if (lastBodyNode !== null) {
        const kind = lastBodyNode.kind();
        if (kind.kind === StmtKindTag.Return && kind.value !== null) {
          const argument = kind.value;
          this.addStateFields(argument);
          return;
        }
      }
      return;
    }
    this.setAliases(HashSet.default2(OfNameName));
  }

  assignmentExpression(this: Pinned<Walk>, node: Expr): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Assign) return;
    const { target, value } = kind;
    if (estreeTypeName({ kind: NodeKind.Expr, value: node }) !== "AssignmentExpression") return;
    const unwrappedLeft = unwrapTsAsExpression(target);
    const unwrappedRight = unwrapTsAsExpression(value);
    if (unwrappedRight.tag() === ExprTag.Object && isMemberOfThis(unwrappedLeft, letters("state"))) {
      const functions = pinned(this.functionsEnclosing({ kind: NodeKind.Expr, value: node }));
      let function_: Func | null = null;
      for (let next = functions.iteratorNext(); next !== null; next = functions.iteratorNext()) {
        if (estreeTypeName({ kind: NodeKind.Func, value: next }) === "FunctionExpression") {
          function_ = next;
          break;
        }
      }
      if (function_ !== null) {
        const owner = function_.owner();
        if (owner.kind === NodeKind.Member && owner.value.isConstructor()) {
          this.addStateFields(unwrappedRight);
          return;
        }
      }
      return;
    }
    if (unwrappedLeft.eq2(target) || unwrappedLeft.tag() !== ExprTag.Object) {
      // An object literal under an `as` isn't a pattern.
      this.handleAssignment({ kind: TargetTag.Expr, value: unwrappedLeft }, unwrappedRight);
    }
  }

  /** `MemberExpression, OptionalMemberExpression` */
  memberExpression(this: Pinned<Walk>, node: Expr): void {
    const nodeObject = node.object();
    if (!(nodeObject !== null && isMemberExpression(node))) return;
    if (this.isStateReference(unwrapTsAsExpression(nodeObject))) {
      const index = node.index();
      if (index !== null && !isLiteral(index)) {
        this.classInfo = null as Pinned<ClassInfo> | null;
        return;
      }
      this.addUsedStateField(getNameOfProperty(node));
      return;
    }
    if ((isDirectStateReference(node) || this.isNameOfState(null)) && !node.isChainRoot()) {
      const parent = node.parent();
      if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call) this.classInfo = null;
    }
  }

  /**
   * Same as `memberExpression`, for the `a.b.c` after `implements` or an interface's `extends`, which isn't an
   * expression in this AST.
   */
  qualifiedName(this: Pinned<Walk>, name: EntityName): void {
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 1; i < names.length; i++) {
      const namesName = names[i];
      const property = ident(file, namesName.text, namesName.pos());
      const nameIdent = name.first();
      const object: Ident | null = nameIdent !== null && i === 1 ? nameIdent : null;
      if (this.isNameOfState(object !== null ? object.name : null)) {
        this.addUsedStateField({ kind: CowKind.Borrowed, value: property.bytes() });
      }
    }
  }

  /** `JSXSpreadAttribute` and `ExperimentalSpreadProperty, SpreadElement` */
  spread(this: Pinned<Walk>, node: Node, argument: Expr | null): void {
    "use inline";
    const typeName = estreeTypeName(node);
    if ((typeName === "JSXSpreadAttribute" || typeName === "SpreadElement") && argument !== null && this.isStateReference(argument)) {
      this.classInfo = null;
    }
  }

  enter(this: Pinned<Walk>, node: Node): void {
    switch (node.kind) {
      case NodeKind.Class: {
        const class_ = node.value;
        if (isEs6Component(class_, this.pragmas)) {
          this.classInfo = ClassInfo.default();
          return;
        }
        return;
      }
      case NodeKind.Func: {
        const function_ = node.value;
        const parameter = stateParameter(function_);
        if (parameter !== undefined) this.stateParameters.push(parameter);
        if (this.classInfo !== null) {
          this.functionExpression(function_);
          return;
        }
        return;
      }
      case NodeKind.Expr: {
        const e = node.value;
        if (e.tag() === ExprTag.Object) {
          if (this.isEs5Component(e)) {
            this.classInfo = ClassInfo.default();
            return;
          }
          return;
        }
        break;
      }
    }
    if (this.classInfo === null) return;
    switch (node.kind) {
      case NodeKind.Expr: {
        const e = node.value;
        switch (e.tag()) {
          case ExprTag.Call:
            this.callExpression(e);
            return;
          case ExprTag.Assign:
            this.assignmentExpression(e);
            return;
          case ExprTag.Dot:
          case ExprTag.Index:
            this.memberExpression(e);
            return;
          case ExprTag.Spread:
            this.spread(node, e.operand());
            return;
          default:
            return;
        }
        return;
      }
      case NodeKind.Member: {
        const member = node.value;
        if (isPropertyDefinition(member)) {
          this.propertyDefinition(member);
          return;
        }
        if (estreeTypeName(node) === "MethodDefinition") {
          this.setAliases(HashSet.default2(OfNameName));
          return;
        }
        return;
      }
      case NodeKind.VarDecl: {
        const declarator = node.value;
        const init = declarator.init();
        if (init !== null) {
          this.handleAssignment({ kind: TargetTag.Pat, value: declarator.pat() }, init);
          return;
        }
        return;
      }
      case NodeKind.Prop: {
        const property = node.value;
        if (property.kind() === PropKind.Spread) {
          this.spread(node, property.value());
          return;
        }
        break;
      }
      case NodeKind.Type: {
        const kind = node.value.kind();
        if (kind.kind === TypeKindTag.Ref) {
          const name = kind.name;
          if (name.len() > 1) {
            const typeName = estreeTypeName(node);
            if (typeName === "TSClassImplements" || typeName === "TSInterfaceHeritage") {
              this.qualifiedName(name);
              return;
            }
          }
        }
        return;
      }
    }
    return;
  }

  exit(this: Pinned<Walk>, node: Node): void {
    switch (node.kind) {
      case NodeKind.Class:
        this.reportUnusedFields();
        return;
      case NodeKind.Func: {
        const function_ = node.value;
        if (stateParameter(function_) !== undefined) {
          this.stateParameters.length > 0 ? this.stateParameters.pop() : undefined;
          return;
        }
        return;
      }
      case NodeKind.Expr: {
        const e = node.value;
        if (e.tag() === ExprTag.Object) {
          if (this.classInfo !== null && this.isEs5Component(e)) {
            this.reportUnusedFields();
            return;
          }
          return;
        }
        break;
      }
      case NodeKind.Member: {
        const member = node.value;
        const propertyDefinition = isPropertyDefinition(member);
        let forgetsTheAliases: boolean;
        if (propertyDefinition) {
          forgetsTheAliases = !member.isStatic();
          if (forgetsTheAliases) {
            const init = member.init();
            const func = init !== null ? init.asFn() : null;
            forgetsTheAliases = func !== null && func.isArrow();
          }
        } else {
          forgetsTheAliases = estreeTypeName(node) === "MethodDefinition";
        }
        if (forgetsTheAliases) {
          this.setAliases(null);
          return;
        }
        return;
      }
    }
  }
}
