"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, mappedList, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u128Cmp, u32Cmp } from "../../../common/answers.ts";
import { OfU32AndUsize } from "../../../common/manuals.ts";
import { ImportSpec, type Member, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter, List } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectHas, objectStrings, optionsObject } from "../../options.ts";
import { PROP_TYPES_BIT_2, SHAPE_OR_SHAPE_BITS } from "./tables.ts";
import { findReturnStatement, getPropertyName } from "../util-ast.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { isPropWrapperFunction } from "../util-prop-wrapper.ts";
import { isChildContextTypesDeclaration, isContextTypesDeclaration, isPropTypesDeclaration, isRequiredPropType } from "../util-props.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, MemberKind, PropKind, mentionBit } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const PROP_TYPES_BIT: u32 = bitOfName("PropTypes");

const CONTEXT_TYPES_BIT: u32 = bitOfName("contextTypes");

const CHILD_CONTEXT_TYPES_BIT: u32 = bitOfName("childContextTypes");

const CHILD_CONTEXT_TYPES_BIT_2: u32 = bitOfName("#childContextTypes");

const PROP_TYPES_OR_PROPS_ETC_BITS: Lasting<u32[]> = bitsOfNames(["#propTypes", "props", "#props"]);

const CONTEXT_TYPES_OR_CONTEXT_ETC_BITS: Lasting<u32[]> = bitsOfNames(["#contextTypes", "context", "#context"]);

/** Disallow certain propTypes. */
export class ForbidPropTypes implements Value {
  constructor(
    readonly forbid: Pinned<Vec<Bytes>>,
    /** `mentionBit` of each name in `forbid`, and of the private name with the same text. */
    readonly bitsOfForbidden: Pinned<Vec<u32>>,
    readonly checkContextTypes: boolean,
    readonly checkChildContextTypes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "forbid-prop-types", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Assign, ExprTag.Binary, ExprTag.Call])
      .withStmts([StmtTag.ForIn, StmtTag.ForOf])
      .getMembers()
      .props()
      .finish();
  }

  static new(options: Lasting<Json[]>): ForbidPropTypes {
    const configuration = optionsObject(options, 0);
    const forbid = objectHas(configuration, "forbid")
      ? pinned(objectStrings(configuration, "forbid"))
      : pinned(vecOf(["any", "array", "object"]));
    const all = forbid.all();
    const bitsOfForbidden = pinned(new Vec<u32>());
    for (const part of all) {
      const all2: Lasting<u32[]> = [mentionBit(bytesNear(part)), mentionBit(bytesNear(`#${part}`))];
      for (const item of all2) bitsOfForbidden.push(item);
    }
    const list = mappedList<string, Bytes>(forbid.all(), item => bytesNear(item));
    const checkContextTypes = objectBoolOr(configuration, "checkContextTypes", false);
    const checkChildContextTypes = objectBoolOr(configuration, "checkChildContextTypes", false);
    return new ForbidPropTypes(/* forbid */ list, bitsOfForbidden, checkContextTypes, checkChildContextTypes);
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Assign, ExprTag.Binary]).withStmts([StmtTag.ForIn, StmtTag.ForOf]).finish();
    if (SHAPE_OR_SHAPE_BITS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.Call]);
    const { checkContextTypes: context, checkChildContextTypes: childContext } = this;
    if (
      mentionsBit(file, PROP_TYPES_BIT_2) ||
      (context && mentionsBit(file, CONTEXT_TYPES_BIT)) ||
      (childContext && mentionsBit(file, CHILD_CONTEXT_TYPES_BIT))
    )
      return on.getMembers().props();
    // Private names, and the fields with a type annotation that upstream treats as declarations.
    if (
      PROP_TYPES_OR_PROPS_ETC_BITS.some(x => mentionsBit(file, x)) ||
      (context && CONTEXT_TYPES_OR_CONTEXT_ETC_BITS.some(x => mentionsBit(file, x))) ||
      (childContext && mentionsBit(file, CHILD_CONTEXT_TYPES_BIT_2))
    )
      on = on.getMembers();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    if (!this.bitsOfForbidden.all().some(x => mentionsBit(file, x))) return null;
    return new State(importsOf(file), new Vec<Forbidden>(), HashMap.default2(OfU32AndUsize));
  }

  onExpr(e: Expr, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const call = e.asCall();
    if (call !== null) {
      this.callExpression(e, call, cx);
      return;
    }
    const left = e.left();
    const right = e.right();
    if (left !== null && right !== null && e.binaryOp() !== BinOp.Comma) this.memberExpression(left, right, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
      const { left, expr: right } = kind;
      const leftKind = left.kind();
      if (leftKind.kind === StmtKindTag.Expr) this.memberExpression(leftKind.value, right, cx);
    }
  }

  /** `PropertyDefinition`, `MethodDefinition` */
  onMember(member: Member, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const kind = member.kind();
    let isMethod: boolean;
    if (kind === MemberKind.Property) isMethod = false;
    else if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) isMethod = true;
    else return;
    if (!this.isCheckedDeclaration({ kind: NodeKind.Member, value: member })) return;
    let value: Expr | null;
    if (isMethod && (member.flags() & FLAGS_ABSTRACT) !== 0) {
      value = null;
    } else if (isMethod) {
      const it = findReturnStatement({ kind: NodeKind.Member, value: member });
      if (it !== null) {
        const kind = it.kind();
        const expr = kind.kind === StmtKindTag.Return ? kind.value : null;
        value = expr;
      } else {
        value = null;
      }
    } else if (!isMethod && isPropertyDefinition(member)) {
      value = member.init();
    } else {
      value = null;
    }
    if (value !== null) this.checkNode(value, cx.state.listenerNode(member.span()), cx);
  }

  /** `ObjectExpression`, for one of its properties. */
  onProp(property: Prop, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const value = property.value();
    if (value !== null) {
      const kind = value.kind();
      if (kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        if (this.isCheckedDeclaration({ kind: NodeKind.Prop, value: property })) {
          const parent = property.parent();
          if (parent.kind === NodeKind.Expr) {
            const object = parent.value;
            if (!object.isAssignmentTarget()) this.checkProperties(properties, cx.state.listenerNode(object.span()), cx);
          }
        }
      }
    }
  }

  finish(cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const forbidden = pinned(cx.state.forbidden.taken());
    sortSliceByKey(forbidden.all(), it => it.listenerNode.sortKey(0, 0), u128Cmp);
    for (const it of forbidden.all()) cx.report(it.declaration, FORBIDDEN_PROP_TYPE).data("target", it.target).drop();
  }

  /** The check that the listeners start with, minus `isPropTypesPackage`. */
  isCheckedDeclaration(node: Node): boolean {
    return (
      isPropTypesDeclaration(node) ||
      (this.checkContextTypes && isContextTypesDeclaration(node)) ||
      (this.checkChildContextTypes && isChildContextTypesDeclaration(node))
    );
  }

  reportIfForbidden(
    target: Bytes | null,
    declaration: Prop,
    listenerNode: Pinned<ListenerNode>,
    cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>,
  ): void {
    if (target !== null && this.forbid.all().some(x => isSame(target, x))) {
      cx.state.forbidden.push(new Forbidden(listenerNode.span, declaration.span(), target));
    }
  }

  checkProperties(declarations: List<Prop>, listenerNode: Pinned<ListenerNode>, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const packages = listenerNode.packages;
    for (const declaration of declarations.each(Prop)) {
      const expr = declaration.value();
      if (!(expr !== null && declaration.kind() !== PropKind.Spread)) continue;
      let node = expr;
      if (isRequiredPropType(node)) {
        const object = node.object();
        if (object !== null) node = object;
      }
      const call = node.asCall();
      if (call !== null && !node.isChainRoot()) {
        if (!packages.isPropTypesPackage(call.callee())) continue;
        for (const arg of call.args().each(Expr)) this.reportIfForbidden(reactForbidPropTypesNameOf(arg), declaration, listenerNode, cx);
        node = call.callee();
      }
      if (packages.isPropTypesPackage(node)) this.reportIfForbidden(reactForbidPropTypesNameOf(node), declaration, listenerNode, cx);
    }
  }

  /**
   * `checkProperties` of a variable's object literal. The result is cached, so only the first call walks the
   * properties.
   */
  checkPropertiesOfVariable(init: Expr, listenerNode: Pinned<ListenerNode>, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const kind = init.kind();
    if (kind.kind !== ExprKindTag.Object) return;
    const properties = kind.value;
    const key = init.span().start;
    const listenerNodeKey = listenerNode.imports;
    const x = cx.state.known.find([key, listenerNodeKey]);
    if (x === null) {
      const first = cx.state.forbidden.length;
      this.checkProperties(properties, listenerNode, cx);
      cx.state.known.insert([key, listenerNodeKey], [first, cx.state.forbidden.length]);
      return;
    }
    const known = cx.state.known.rows.values.room[x];
    cx.state.forbidden.addFromWithin(known[0], known[1]);
    const added = cx.state.forbidden.length - Math.max(known[1] - known[0], 0);
    const all = cx.state.forbidden.all();
    for (let i = added; i < all.length; i++) all[i] = all[i].withListenerNode(listenerNode.span);
  }

  checkNode(node: Expr, listenerNode: Pinned<ListenerNode>, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    for (;;) {
      const kind = node.kind();
      switch (kind.kind) {
        case ExprKindTag.Object: {
          const properties = kind.value;
          this.checkProperties(properties, listenerNode, cx);
          return;
        }
        case ExprKindTag.Ident: {
          const name = kind.value;
          const variableByName = findVariableByName({ kind: NodeKind.Expr, value: node }, name);
          if (variableByName !== null && variableByName.kind === FoundKind.Init) {
            const init = variableByName.value;
            this.checkPropertiesOfVariable(init, listenerNode, cx);
          }
          return;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (!node.isChainRoot()) {
            const innerNode = call.args().first(Expr);
            if (innerNode !== null && isPropWrapperFunction(cx.base.file, call.callee().text())) {
              node = innerNode;
              continue;
            }
            return;
          }
          break;
        }
      }
      return;
    }
  }

  /**
   * The `MemberExpression` listener, for a `node` that's its parent's `left`. If it's the `right`, upstream checks
   * the member expression itself, which does nothing.
   */
  memberExpression(node: Expr, right: Expr, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const tag = right.tag();
    const holds =
      !(tag === ExprTag.Object || tag === ExprTag.Ident || tag === ExprTag.Call) ||
      holdsFor(node.tag(), tag => !(tag === ExprTag.Dot || tag === ExprTag.Index));
    if (holds || node.isChainRoot()) return;
    const listenerNode = pinned(cx.state.listenerNode(node.span()));
    if (listenerNode.packages.isPropTypesPackage(node) || this.isCheckedDeclaration({ kind: NodeKind.Expr, value: node })) {
      this.checkNode(right, listenerNode, cx);
    }
  }

  /** The `CallExpression` listener. */
  callExpression(node: Expr, call: Call, cx: Pinned<Cx<ForbidPropTypes, Pinned<State>>>): void {
    const args = call.args().first(Expr);
    const exprKind = args !== null ? args.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
    const properties = exprKind.value;
    const callee = call.callee();
    if (!callee.isIdent("shape") && !isMemberCalled(callee, "shape")) return;
    const listenerNode = pinned(cx.state.listenerNode(node.span()));
    const calleeObject = callee.object();
    if (calleeObject === null || listenerNode.packages.isPropTypesPackage(calleeObject)) this.checkProperties(properties, listenerNode, cx);
  }
}

const FORBIDDEN_PROP_TYPE: Message = Message.new("forbiddenPropType", 'Prop type "{{target}}" is forbidden');

/** The variables that the `ImportDeclaration` listener sets. */
class Packages implements Value {
  constructor(
    readonly propTypesPackageName: Name | null,
    readonly reactPackageName: Name | null,
    readonly isForeignPropTypesPackage: boolean,
  ) {}

  withPropTypesPackageName(value: Name | null): Packages {
    "use inline";
    return new Packages(value, this.reactPackageName, this.isForeignPropTypesPackage);
  }

  withReactPackageName(value: Name | null): Packages {
    "use inline";
    return new Packages(this.propTypesPackageName, value, this.isForeignPropTypesPackage);
  }

  withIsForeignPropTypesPackage(value: boolean): Packages {
    "use inline";
    return new Packages(this.propTypesPackageName, this.reactPackageName, value);
  }

  static default(): Packages {
    return new Packages(null, null, false);
  }

  /** `isPropTypesPackage`. Seen from its parent, the root of an optional chain is a `ChainExpression`. */
  isPropTypesPackage(node: Expr): boolean {
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        return !this.isForeignPropTypesPackage || (this.propTypesPackageName !== null && this.propTypesPackageName.eq2(name));
      }
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!node.isChainRoot()) {
          if (!this.isForeignPropTypesPackage) return true;
          const ident = obj.asIdent();
          return ident !== null && this.reactPackageName !== null && this.reactPackageName.eq2(ident);
        }
        break;
      }
      case ExprKindTag.Index: {
        const obj = kind.obj;
        if (!node.isChainRoot()) {
          if (!this.isForeignPropTypesPackage) return true;
          const ident = obj.asIdent();
          return ident !== null && this.reactPackageName !== null && this.reactPackageName.eq2(ident);
        }
        break;
      }
    }
    return false;
  }
}

/**
 * An import that sets one of those variables. Only recorded once a foreign package has been imported, because the
 * names don't matter before that.
 */
class Imported implements Value {
  constructor(
    readonly start: u32,
    /** The variables' values after this import. */
    readonly packages: Packages,
  ) {}
}

/** The node that one of upstream's listeners is called with. */
class ListenerNode implements Value {
  constructor(
    readonly span: Span,
    /** The number of `State.imports` before it. */
    public imports: usize,
    /** The variables' values at that point. */
    readonly packages: Packages,
  ) {}
}

class Forbidden implements Value {
  constructor(
    readonly listenerNode: Span,
    readonly declaration: Span,
    readonly target: Bytes,
  ) {}

  withListenerNode(value: Span): Forbidden {
    "use inline";
    return new Forbidden(value, this.declaration, this.target);
  }
}

export class State implements Value {
  constructor(
    /** In source order. */
    readonly imports: Inline<Pinned<Vec<Imported>>>,
    /** Reported in `finish`, so that two reports about the same property come in upstream's traversal order. */
    readonly forbidden: Inline<Pinned<Vec<Forbidden>>>,
    /**
     * Maps (start of a variable's object literal, `ListenerNode.imports`) to the range of `forbidden` that's about
     * it.
     */
    readonly known: Inline<Pinned<HashMap<[u32, usize], [usize, usize], typeof OfU32AndUsize>>>,
  ) {}

  moved(): State {
    return new State(this.imports.moved(), this.forbidden.moved(), this.known.moved());
  }

  listenerNode(this: Pinned<State>, span: Span): ListenerNode {
    const imports = partitionPoint(this.imports.room, 0, this.imports.length, it => it.start < span.start);
    let imported: Imported | null;
    if (imports >= 1) {
      const at = imports - 1;
      imported = at < this.imports.length ? this.imports.room[at] : null;
    } else {
      imported = null;
    }
    const packages = imported !== null ? imported.packages : null;
    return new ListenerNode(span, imports, packages ?? Packages.default());
  }
}

/** Does what the `ImportDeclaration` listener does, for the whole file. */
function importsOf(file: File): Vec<Imported> {
  if (!mentionsBit(file, PROP_TYPES_BIT)) return new Vec<Imported>();
  const statements = mappedList<u32, Stmt>(file.stmtsOf(StmtTag.Import), item => Stmt.fromRaw(file, item));
  sortSliceByKey(statements.all(), it => it.spannedSpan().start, u32Cmp);
  const imports = pinned(new Vec<Imported>());
  const packages = Packages.default();
  let packages2 = packages;
  for (const statement of statements.all()) {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Import) continue;
    const import_ = kind.value;
    const named = import_.named();
    const ident = import_.default();
    const idents: Lasting<Ident[]> = ident !== null ? [ident] : [];
    const namespace = import_.namespace();
    const idents2: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
    const iterator: Pinned<Iter<ImportSpec>> = named.iter();
    const vec = pinned(new Vec<Ident>());
    vec.add(idents);
    vec.add(idents2);
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) vec.push(next.local());
    let locals = vec.all();
    if (import_.spec().is("prop-types")) {
      const left = locals;
      if (left.length > 0) locals = subarray(left, 1);
      if (left.length === 0) continue;
      const first = left[0];
      packages2 = packages2.withPropTypesPackageName(first.name);
    } else if (import_.spec().is("react")) {
      const left = locals;
      if (left.length > 0) locals = subarray(left, 1);
      if (left.length === 0) continue;
      const first = left[0];
      packages2 = packages2.withReactPackageName(first.name);
      const propTypesSpecifier = named.find(ImportSpec, it => it.imported().name.is("PropTypes") && !it.imported().isString());
      if (propTypesSpecifier !== null) packages2 = packages2.withPropTypesPackageName(propTypesSpecifier.local().name);
    } else {
      let found: boolean = false;
      for (;;) {
        const left = locals;
        if (left.length === 0) break;
        locals = subarray(left, 1);
        if (left[0].name.is("PropTypes")) {
          found = true;
          break;
        }
      }
      if (found) packages2 = packages2.withIsForeignPropTypesPackage(true);
      else continue;
    }
    if (packages2.isForeignPropTypesPackage) imports.push(new Imported(statement.span().start, packages2));
  }
  return imports.moved();
}

/**
 * `node.type === "MemberExpression" ? node.property.name : node.name`. Seen from its parent, the root of an optional
 * chain is a `ChainExpression`, so it has neither.
 */
function reactForbidPropTypesNameOf(node: Expr): Bytes | null {
  const name = node.asIdent();
  if (name !== null) return name.bytes();
  if (name === null && node.isChainRoot()) return null;
  return getPropertyName({ kind: NodeKind.Expr, value: node });
}
