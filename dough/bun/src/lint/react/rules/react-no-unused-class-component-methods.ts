"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { crlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndBoolAndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { Class, type Key, KeyKindTag, Member, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { getPropertyNameNode, isAssignmentLhs } from "../util-ast.ts";
import { Pragmas, isEs5Component, isEs6Component } from "../util-component-util.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { getStaticStringValue, isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow declaring unused methods of component class */
export class NoUnusedClassComponentMethods implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unused-class-component-methods", Kind.None).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoUnusedClassComponentMethods {
    return new NoUnusedClassComponentMethods();
  }

  start(file: File): true | null {
    return file.hasStmts([StmtTag.Class]) || mentionsCreateClass(file, getCreateClassFromContext(file)) || null;
  }

  /**
   * Upstream has one `classInfo` and no stack, so anything nested in a component can replace or end it. To get the
   * same result, the listeners run in the order ESLint calls them.
   */
  finish(cx: Pinned<Cx<NoUnusedClassComponentMethods>>): void {
    const file = cx.base.file;
    const pragmas = Pragmas.new(file);
    const calls = pinned(new Vec<[[u32, boolean, u32], Listener]>());
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      if (!(class_.owner().kind === NodeKind.Stmt && isEs6Component(class_, pragmas))) continue;
      calls.push([entering(class_.span()), { kind: ListenerKind.Class, value: class_ }]);
    }
    if (mentionsCreateClass(file, pragmas.createClass)) {
      for (const item of file.exprsOf(ExprTag.Object)) {
        const object = groupedExpr(file, item);
        const kind = object.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          if (isEs5Component({ kind: NodeKind.Expr, value: object }, pragmas)) {
            calls.push([entering(object.span()), { kind: ListenerKind.Object, value: object }]);
            for (const it of properties.each(Prop)) calls.push([entering(it.span()), { kind: ListenerKind.Property, value: it }]);
            calls.push([leaving(object.span()), { kind: ListenerKind.ObjectExit, value: object }]);
          }
        }
      }
    }
    if (calls.length === 0) return;
    const fileEnd = file.hir.classes.length;
    for (let i = 0; i < fileEnd; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      if (class_.owner().kind === NodeKind.Stmt) calls.push([leaving(class_.span()), { kind: ListenerKind.ClassExit }]);
      for (const member of class_.members().each(Member)) {
        const typeName = estreeTypeName({ kind: NodeKind.Member, value: member });
        if (typeName === "MethodDefinition" || typeName === "PropertyDefinition") {
          calls.push([entering(member.span()), { kind: ListenerKind.Member, value: member }]);
          calls.push([leaving(member.span()), { kind: ListenerKind.MemberExit }]);
        }
      }
    }
    for (const Thi of file.exprsOf(ExprTag.This)) {
      const this_ = groupedExpr(file, Thi);
      const parent = this_.parent();
      if (parent.kind === NodeKind.Expr && parent.value.object()?.eq2(this_) === true && isMemberExpression(parent.value)) {
        const member = parent.value;
        calls.push([entering(member.span()), { kind: ListenerKind.MemberExpression, value: member }]);
      } else if (parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        if (declarator.init()?.eq2(this_) === true) {
          calls.push([entering(declarator.span()), { kind: ListenerKind.VariableDeclarator, value: declarator }]);
        }
      }
    }
    sortSliceByKey(calls.all(), it => it[0], u32AndBoolAndReverseU32CmpOrd2);
    let classInfo: Pinned<ClassInfo> | null = null;
    const listeners = calls.all();
    for (const [, listener] of listeners) {
      switch (listener.kind) {
        case ListenerKind.Class: {
          const node = listener.value;
          const id = node.getName();
          classInfo = new ClassInfo(
            /* object */ null,
            id,
            /* properties */ new Vec<[Span, Cow<Bytes, Pinned<Buf>>]>(),
            /* usedProperties */ HashSet.default2(OfCowU8s),
            /* inStatic */ false,
          );
          break;
        }
        case ListenerKind.Object: {
          const node = listener.value;
          classInfo = new ClassInfo(
            /* object */ node,
            /* id */ null,
            /* properties */ new Vec<[Span, Cow<Bytes, Pinned<Buf>>]>(),
            /* usedProperties */ HashSet.default2(OfCowU8s),
            /* inStatic */ false,
          );
          break;
        }
        case ListenerKind.ClassExit: {
          const ended = classInfo;
          classInfo = null;
          if (ended !== null) ended.reportUnusedProperties(cx);
          break;
        }
        case ListenerKind.ObjectExit: {
          const node = listener.value;
          const classInfo2 = classInfo;
          if (classInfo2 !== null && classInfo2.object !== null && classInfo2.object.eq2(node)) {
            const ended = classInfo;
            classInfo = null;
            if (ended !== null) ended.reportUnusedProperties(cx);
          }
          break;
        }
        default:
          if (classInfo !== null) classInfo.withCall(listener, file);
      }
    }
  }
}

const UNUSED: Message = Message.new("unused", 'Unused method or property "{{name}}"');
const UNUSED_WITH_CLASS: Message = Message.new("unusedWithClass", 'Unused method or property "{{name}}" of class "{{className}}"');

/** `LIFECYCLE_METHODS`, with `ES6_LIFECYCLE` or `ES5_LIFECYCLE`. */
function isLifecycle(name: Bytes, isClass: boolean): boolean {
  if (
    isText(name, "constructor") ||
    isText(name, "componentDidCatch") ||
    isText(name, "componentDidMount") ||
    isText(name, "componentDidUpdate") ||
    isText(name, "componentWillMount") ||
    isText(name, "componentWillReceiveProps") ||
    isText(name, "componentWillUnmount") ||
    isText(name, "componentWillUpdate") ||
    isText(name, "getChildContext") ||
    isText(name, "getSnapshotBeforeUpdate") ||
    isText(name, "render") ||
    isText(name, "shouldComponentUpdate") ||
    isText(name, "UNSAFE_componentWillMount") ||
    isText(name, "UNSAFE_componentWillReceiveProps") ||
    isText(name, "UNSAFE_componentWillUpdate")
  )
    return true;
  if (isText(name, "state")) return isClass;
  if (isText(name, "getInitialState") || isText(name, "getDefaultProps") || isText(name, "mixins")) return !isClass;
  return false;
}

/** `quasis[0].value.raw` for the source text `rawText`. espree normalizes every line break in it to a line feed. */
function rawOfTemplate(file: File, rawText: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (usesTypescriptParser(file)) return { kind: CowKind.Borrowed, value: rawText };
  return crlfAsLf(rawText);
}

/** `getName` for a `Literal` or a `TemplateLiteral` without expressions. `null` for anything else. */
function getName(node: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    if (template.getExprs().isEmpty(Expr)) return rawOfTemplate(node.file, template.raw(0));
  }
  return getStaticStringValue(node);
}

/** `getName(key)`, if `isKeyLiteralLike(node, key)`. */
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
        return rawOfTemplate(file, rawText);
      }
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Private:
      return null;
    case KeyKindTag.Computed:
      return getName(kind.value);
  }
}

/** One of upstream's listeners, with the node it's called with. */
const enum ListenerKind {
  /** `ClassDeclaration`, for a component. */
  Class,
  /** `ClassDeclaration:exit` */
  ClassExit,
  /** `ObjectExpression`, for a component. */
  Object,
  /** `ObjectExpression:exit`, for a component. */
  ObjectExit,
  /** `Property`, of a component. */
  Property,
  /** `ClassProperty, MethodDefinition, PropertyDefinition` */
  Member,
  /** `exitMethod` */
  MemberExit,
  /** `MemberExpression`, of `this`. */
  MemberExpression,
  /** `VariableDeclarator`, of an `ObjectPattern` and `this`. */
  VariableDeclarator,
}
type Listener =
  | { readonly kind: ListenerKind.Class; readonly value: Class }
  | { readonly kind: ListenerKind.ClassExit }
  | { readonly kind: ListenerKind.Object; readonly value: Expr }
  | { readonly kind: ListenerKind.ObjectExit; readonly value: Expr }
  | { readonly kind: ListenerKind.Property; readonly value: Prop }
  | { readonly kind: ListenerKind.Member; readonly value: Member }
  | { readonly kind: ListenerKind.MemberExit }
  | { readonly kind: ListenerKind.MemberExpression; readonly value: Expr }
  | { readonly kind: ListenerKind.VariableDeclarator; readonly value: VarDecl };

function entering(node: Span): [u32, boolean, u32] {
  return [node.start, true, node.end];
}

function leaving(node: Span): [u32, boolean, u32] {
  return [node.end, false, node.start];
}

class ClassInfo implements Value {
  constructor(
    /** `classNode`, unless `isClass`. */
    readonly object: Expr | null,
    /** `classNode.id` */
    readonly id: Ident | null,
    /** Each property's span and `getName`. */
    readonly properties: Inline<Pinned<Vec<[Span, Cow<Bytes, Pinned<Buf>>]>>>,
    readonly usedProperties: Inline<Pinned<HashSet<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>>>,
    public inStatic: boolean,
  ) {}

  /**
   * `addProperty(key)`, if `isKeyLiteralLike(node, key)`. A constructor has no key in this AST, but it's never
   * reported anyway.
   */
  addKey(this: Pinned<ClassInfo>, file: File, key: Key | null): void {
    if (key !== null) {
      const f = (key: Key): [Span, Cow<Bytes, Pinned<Buf>>] | null => {
        const innerSpan = key.innerSpan(file);
        const nameOfKey = getNameOfKey(file, key);
        if (nameOfKey === null) return null;
        return [innerSpan, nameOfKey];
      };
      const span = f(key);
      if (span !== null) this.properties.push(span);
    }
  }

  addUsedProperty(this: Pinned<ClassInfo>, name: Cow<Bytes, Pinned<Buf>>): void {
    "use inline";
    if (cowDeref_U8s(name).length !== 0) this.usedProperties.insert(name);
  }

  /** Runs a listener that neither creates nor ends a `classInfo`. */
  withCall(this: Pinned<ClassInfo>, listener: Listener, file: File): void {
    switch (listener.kind) {
      case ListenerKind.Property: {
        const node = listener.value;
        const parent = node.parent();
        if (parent.kind === NodeKind.Expr && this.object !== null && this.object.eq2(parent.value)) {
          this.addKey(file, node.key());
          return;
        }
        return;
      }
      case ListenerKind.Member: {
        const node = listener.value;
        if (node.isStatic()) {
          this.inStatic = true;
          return;
        }
        const listenerNode = listener.value;
        this.addKey(file, listenerNode.key());
        return;
      }
      case ListenerKind.MemberExit:
        this.inStatic = false;
        return;
    }
    if (this.inStatic) return;
    switch (listener.kind) {
      case ListenerKind.MemberExpression: {
        const node = listener.value;
        const kind = node.kind();
        const name: Cow<Bytes, Pinned<Buf>> | null =
          kind.kind === ExprKindTag.Dot && !node.isPrivateMember()
            ? { kind: CowKind.Borrowed, value: kind.name.bytes() }
            : kind.kind === ExprKindTag.Index
              ? getName(kind.index)
              : null;
        if (name === null) return;
        if (isAssignmentLhs(node)) {
          const propertyNameNode = getPropertyNameNode({ kind: NodeKind.Expr, value: node });
          if (propertyNameNode !== null) this.properties.push([propertyNameNode, name]);
          return;
        }
        this.addUsedProperty(name);
        return;
      }
      case ListenerKind.VariableDeclarator: {
        const node = listener.value;
        const kind = node.pat().kind();
        if (kind.kind === PatKindTag.Object) {
          const properties = kind.value;
          for (const property of properties.each(PatProp)) {
            const f = (it: PatProp): Cow<Bytes, Pinned<Buf>> | null => {
              const key = it.key();
              if (key === null) return null;
              return getNameOfKey(file, key);
            };
            const name = f(property);
            if (name === null) continue;
            this.addUsedProperty(name);
          }
          return;
        }
        return;
      }
    }
  }

  reportUnusedProperties(this: Pinned<ClassInfo>, cx: Pinned<Cx<NoUnusedClassComponentMethods>>): void {
    const all = this.properties.all();
    for (const [node, name] of all) {
      const state = fxBuildHasherBuildHasher();
      const all2 = cowDeref_U8s(name);
      state.writeUsize(all2.length);
      state.write(all2);
      if (
        this.usedProperties.places.find(state.finish(), i => isSame(cowDeref_U8s(this.usedProperties.all.room[i]), cowDeref_U8s(name))) !==
          null ||
        isLifecycle(cowDeref_U8s(name), this.object === null)
      )
        continue;
      const id = this.id;
      if (id !== null) cx.report(node, UNUSED_WITH_CLASS).data("name", name).data("className", id).drop();
      else cx.report(node, UNUSED).data("name", name).data("className", "").drop();
    }
  }
}
