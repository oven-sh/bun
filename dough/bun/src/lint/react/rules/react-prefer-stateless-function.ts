"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { Class, type Func, Modifier, Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { nodeAsExpr, nodeOwnerOrSelf } from "../../ast/node.ts";
import { PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { REF_BIT, RENDER_OR_RENDER_BITS } from "./tables.ts";
import { PropertyKind, getComponentProperties, getPropertyName, propertyName } from "../util-ast.ts";
import { isEs5Component, isEs6Component, isPureComponent, mayHaveExplicitComponents } from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import { AT_END, type ComponentId, OfComponentId, Queue, atEnter } from "../util-components-list.ts";
import { Branches } from "../util-jsx.ts";
import { getCreateClassFromContext, mentionsCreateClass as reactUtilPragmaMentionsCreateClass } from "../util-pragma.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { type Scope, nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeParent, estreeTypeName } from "../../utils/estree-compat.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CHILD_CONTEXT_TYPES_ETC_BITS: Lasting<u32[]> = bitsOfNames(["childContextTypes", "#childContextTypes"]);

/** Enforce stateless components to be written as a pure function */
export class PreferStatelessFunction implements Value {
  constructor(readonly ignorePureComponents: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "prefer-stateless-function", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** The nodes where one of upstream's listeners marks a component as unable to be a function. */
  marks(file: File, components: Pinned<Components>): Queue {
    const queue = pinned(Queue.default());
    // ClassDeclaration, ClassExpression
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      let holds: boolean = this.ignorePureComponents && isPureComponent(class_, components.getPragmas());
      if (!holds) {
        const iterator = class_.modifiers().iter();
        let found: Expr | null = null;
        for (const modifier of class_.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          found = decorator;
          break;
        }
        holds = found !== null;
      }
      if (holds) {
        const node: Node = { kind: NodeKind.Class, value: class_ };
        queue.push(atEnter(node), 0, node);
      }
    }
    // VariableDeclarator, MemberExpression: any use of `this` other than `props` and `context`
    for (const Thi of file.exprsOf(ExprTag.This)) {
      const this_ = groupedExpr(file, Thi);
      const parent = this_.parent();
      if (parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        const kind = declarator.pat().kind();
        if (kind.kind === PatKindTag.Object) {
          const properties = kind.value;
          if (properties.some(PatProp, property => !isPropsOrContext(getPropertyName({ kind: NodeKind.PatProp, value: property }))))
            queue.push(atEnter(parent), 0, parent);
        }
      } else if (parent.kind === NodeKind.Expr) {
        const member = parent.value;
        if (isMemberExpression(member)) {
          if (member.object()?.eq2(this_) === true) {
            const propertyName = getPropertyName(parent);
            let name: Bytes | null;
            if (propertyName !== null) {
              name = propertyName;
            } else {
              const f = (): Bytes | null => {
                const index = member.index();
                if (index === null) return null;
                const indexString = index.asString();
                if (indexString === null) return null;
                return indexString.bytes();
              };
              name = f();
            }
            if (!isPropsOrContext(name)) queue.push(atEnter(parent), 0, parent);
          }
        }
      }
    }
    // MemberExpression: `A.childContextTypes`
    if (CHILD_CONTEXT_TYPES_ETC_BITS.some(x => mentionsBit(file, x))) {
      for (const part of [ExprTag.Dot, ExprTag.Index] as const) {
        for (const item of file.exprsOf(part)) {
          const member = groupedExpr(file, item);
          const propertyName = getPropertyName({ kind: NodeKind.Expr, value: member });
          if (propertyName !== null && isText(propertyName, "childContextTypes") && !isMemberOfThis(member)) {
            const node: Node = { kind: NodeKind.Expr, value: member };
            queue.push(atEnter(node), 0, node);
          }
        }
      }
    }
    // JSXAttribute
    if (mentionsBit(file, REF_BIT)) {
      for (const item of file.exprsOf(ExprTag.Jsx)) {
        const kind = groupedExpr(file, item).kind();
        if (kind.kind !== ExprKindTag.Jsx) continue;
        const jsx = kind.value;
        for (const it of jsx.attrs().each(Prop)) {
          if (it.key()?.is("ref") !== true) continue;
          const node: Node = { kind: NodeKind.Prop, value: it };
          queue.push(atEnter(node), 0, node);
        }
      }
    }
    // ReturnStatement
    if (RENDER_OR_RENDER_BITS.some(x => mentionsBit(file, x))) {
      // Stateless components can return null since React 15
      const [x2, x3, x4]: [u64, u64, u64] = getReactVersionFromContext(file);
      const allowNull = (orderOf(x2, 15n) || orderOf(x3, 0n) || orderOf(x4, 0n)) >= 0;
      const branches = allowNull ? Branches.Any : Branches.All;
      for (const item of file.stmtsOf(StmtTag.Return)) {
        const statement = Stmt.fromRaw(file, item);
        const kind = statement.kind();
        if (kind.kind !== StmtKindTag.Return) continue;
        const argument = kind.value;
        const isReturningNull = argument !== null && holdsFor(argument.tag(), tag => tag === ExprTag.Null || tag === ExprTag.False);
        if (
          !(allowNull && isReturningNull) &&
          !components.isReturningJsx({ kind: NodeKind.Stmt, value: statement }, branches) &&
          isInRender(statement)
        ) {
          const node: Node = { kind: NodeKind.Stmt, value: statement };
          queue.push(atEnter(node), 0, node);
        }
      }
    }
    return queue.moved();
  }

  static new(options: Lasting<Json[]>): PreferStatelessFunction {
    "use inline";
    return new PreferStatelessFunction(objectBoolOr(optionsObject(options, 0), "ignorePureComponents", false));
  }

  start(file: File): true | null {
    return ((file.hasClasses() || mentionsCreateClass(file) || mayHaveExplicitComponents(file)) && Components.mayHaveAny(file)) || null;
  }

  finish(cx: Pinned<Cx<PreferStatelessFunction>>): void {
    const file = cx.base.file;
    const components = pinned(Components.new(file));
    const pragmas = components.getPragmas();
    // Only classes like this and `createClass` components can be reported.
    if (!mentionsCreateClass(file)) {
      const end = file.hir.classes.length;
      let found: boolean = false;
      for (let i = 0; i < end; i++) {
        const it = Class.fromRaw(file, i >>> 0);
        if (!it.isInTree()) continue;
        if (isEs6Component(it, pragmas) && !hasOtherProperties({ kind: NodeKind.Class, value: it })) {
          found = true;
          break;
        }
      }
      if (!found && !mayHaveExplicitComponents(file)) return;
    }
    const queue = pinned(this.marks(file, components));
    const marked = pinned(HashSet.default2<ComponentId, typeof OfComponentId>(OfComponentId));
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      components.advance(event.at);
      const eventNode = event.node;
      let node: Node | null;
      if (eventNode.kind === NodeKind.Expr && !isMemberOfThis(eventNode.value)) {
        const member = eventNode.value;
        const relatedComponent = components.getRelatedComponent(member);
        node = relatedComponent !== null ? components.component(relatedComponent).node : null;
      } else {
        node = eventNode;
      }
      const componentId = node !== null ? components.set(node) : null;
      marked.extend2(componentId);
    }
    components.finish();
    for (const id of components.getList().all()) {
      const node = components.component(id).node;
      if (!marked.has(id) && !hasOtherProperties(node) && (isEs5Component(node, pragmas) || components.isEs6Component(node))) {
        cx.report(components.component(id).span(), COMPONENT_SHOULD_BE_PURE).drop();
      }
    }
  }
}

const COMPONENT_SHOULD_BE_PURE: Message = Message.new("componentShouldBePure", "Component should be written as a pure function");

function isValidPair(ctorParam: Param, superArg: Expr): boolean {
  const kind = superArg.kind();
  let superArg2: Expr;
  if (kind.kind === ExprKindTag.Spread && ctorParam.isRest()) {
    superArg2 = kind.value;
  } else {
    if (ctorParam.isRest()) return false;
    superArg2 = superArg;
  }
  const ident = superArg2.asIdent();
  if (ident === null) return false;
  const ctorParamIdent = ctorParam.pat().asIdent();
  return ctorParamIdent !== null && ctorParamIdent.eq2(ident);
}

/** Upstream's `isRedundantSuperCall`, for a constructor's function. False if it has no body. */
function isRedundantSuperCall(constructor_: Func): boolean {
  const bodyStatements = constructor_.bodyStatements();
  const list = bodyStatements !== null && bodyStatements.getLen(Stmt) === 1 ? bodyStatements : null;
  const body = list !== null ? list.first(Stmt) : null;
  const stmtKind = body !== null ? body.kind() : null;
  if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Expr)) return false;
  const superCall = stmtKind.value.asCall();
  if (!(superCall !== null && superCall.callee().tag() === ExprTag.Super)) return false;
  const ctorParams = constructor_.params();
  const superArgs = superCall.args();
  let isSpreadArguments2 = superArgs.getLen(Expr) === 1;
  if (isSpreadArguments2) {
    const expr = superArgs.first(Expr);
    const exprKind = expr !== null ? expr.kind() : null;
    isSpreadArguments2 = exprKind !== null && exprKind.kind === ExprKindTag.Spread && exprKind.value.isIdent("arguments");
  }
  // A `this` parameter is an `Identifier` named `this`, which no argument can match.
  if (
    !ctorParams.every(Param, it => it.default() === null && !it.isParameterProperty() && (it.isRest() || it.pat().tag() === PatTag.Ident))
  )
    return false;
  if (isSpreadArguments2) return true;
  if (!(constructor_.thisParam() === null && ctorParams.getLen(Param) === superArgs.getLen(Expr))) return false;
  const iterator: Pinned<Iter<Param>> = ctorParams.iter();
  const collect = superArgs.collect(Expr).all();
  let holds: boolean = true;
  let count = 0;
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) {
    if (count >= collect.length) break;
    const i = count++;
    if (!isValidPair(next, collect[i])) {
      holds = false;
      break;
    }
  }
  return holds;
}

function hasOtherProperties(node: Node): boolean {
  const found = getComponentProperties(node)
    .all()
    .some(item => {
      const name2 = propertyName(item);
      if (
        name2 !== null &&
        (isText(name2, "displayName") ||
          isText(name2, "propTypes") ||
          isText(name2, "contextTypes") ||
          isText(name2, "defaultProps") ||
          isText(name2, "render"))
      ) {
        return false;
      }
      if (name2 !== null && isText(name2, "props") && item.kind === PropertyKind.Member && item.value.ty() !== null) return false;
      if (item.kind === PropertyKind.Member) {
        const member = item.value;
        return !(member.isConstructor() && isSomeAnd(member.func(), func => isRedundantSuperCall(func)));
      }
      return true;
    });
  return found;
}

/** True if the file may contain a `createClass` call. */
function mentionsCreateClass(file: File): boolean {
  "use inline";
  return reactUtilPragmaMentionsCreateClass(file, getCreateClassFromContext(file));
}

function isPropsOrContext(name: Bytes | null): boolean {
  "use inline";
  if (name !== null && (isText(name, "props") || isText(name, "context"))) return true;
  return false;
}

/**
 * Walks the scopes enclosing `statement` up to the first one whose block is a direct child of a `MethodDefinition` or
 * `Property`. True if that parent is named `render`.
 */
function isInRender(statement: Stmt): boolean {
  const iterator = pinned(nodeScope({ kind: NodeKind.Stmt, value: statement }).chain());
  let found: Node | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const f = (scope: Scope): Node | null => {
      const it = scope.node();
      if (!(it.kind === NodeKind.Func || it.kind === NodeKind.Class)) return null;
      const parent = estreeParent(it);
      // ESTree has a `Decorator` or an `AssignmentPattern` in between.
      const e = nodeAsExpr(nodeOwnerOrSelf(it));
      let hasNodeBetween: boolean;
      if (parent.kind === NodeKind.Member && e !== null) {
        const member = parent.value;
        const found = member.modifiers().some(Modifier, modifier => {
          const decorator = modifier.decorator();
          if (decorator === null) return false;
          return decorator.eq2(e);
        });
        hasNodeBetween = found;
      } else if (parent.kind === NodeKind.PatProp) {
        const property = parent.value;
        const expr = property.default();
        hasNodeBetween = expr === null || e === null ? expr === null && e === null : expr.eq2(e);
      } else {
        hasNodeBetween = false;
      }
      return !hasNodeBetween &&
        holdsFor(estreeTypeName(parent), estreeTypeName2 => estreeTypeName2 === "MethodDefinition" || estreeTypeName2 === "Property")
        ? parent
        : null;
    };
    const node = f(next);
    if (node !== null) {
      found = node;
      break;
    }
  }
  const blockNode = found;
  const bytes = blockNode !== null ? getPropertyName(blockNode) : null;
  return bytes !== null && isText(bytes, "render");
}

function isMemberOfThis(member: Expr): boolean {
  "use inline";
  const memberObject = member.object();
  return memberObject !== null && memberObject.tag() === ExprTag.This;
}
