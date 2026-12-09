"use on demand";
"use among threads";
import { endsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, vecCopied } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray, u64, wrapU64 } from "dough";
import { OfMaybeNameName } from "../../../common/manuals.ts";
import { Class, type Func, KeyKindTag, Member, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { body, settings } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsExpr } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import {
  asCallExpression,
  asFunctionExpression,
  asMethodDefinition,
  asPropertyDefinition,
  calleeName,
  isReactComponentName,
  staticName,
} from "../../oxlint/ast-util.ts";
import {
  Returns,
  componentWrapperFunctions as reactComponentWrapperFunctions,
  expressionReturns,
  findInnermostFunctionWithJsx,
  functionReturns,
  functionReturnsHasJsx,
  isCreateElementCall,
  isEs6Component,
  isHocCall,
  reactVersion,
} from "../react.ts";
import { MODULE_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { unwrapTsAsExpression } from "../util-ast.ts";
import { type Pragmas, isEs5Component } from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import { AT_END, type ComponentId, OfComponentId, Queue, atEnter } from "../util-components-list.ts";
import { isCreateContext } from "../util-is-create-context.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { isDisplayNameDeclaration, isDisplayNameKey } from "../util-props.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Variables } from "../../semantic/variables.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { MEMO_OR_FORWARD_REF_BITS } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeParent, estreeSpan, estreeTypeName } from "../../utils/estree-compat.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonGet } from "../../../sema/json.ts";

const DISPLAY_NAME_BIT: u32 = bitOfName("displayName");

const CREATE_CONTEXT_BIT: u32 = bitOfName("createContext");

/** Disallow missing displayName in a React component definition. */
export class DisplayName implements Value {
  constructor(
    readonly ignoreTranspilerName: boolean,
    readonly checkContextObjects: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "display-name", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): DisplayName {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new DisplayName(objectBoolOr(options2, "ignoreTranspilerName", false), objectBoolOr(options2, "checkContextObjects", false));
  }

  start(file: File): true | null {
    const mayHaveContextObjects = this.checkContextObjects && mentionsBit(file, CREATE_CONTEXT_BIT);
    // oxlint iterates over the file's variables, upstream over its list of components.
    if (!file.language.isOxlint) return mayHaveContextObjects || Components.mayHaveAny(file) || null;
    if (file.hasExprs([ExprTag.Jsx]) || reactComponentWrapperFunctions(file).length !== 0) return true;
    // Without JSX, only a call can create a component or a context.
    const names = "createReactClass";
    const names2 = "memo";
    const names3 = "forwardRef";
    let holds: boolean =
      mentionsBit(file, CREATE_ELEMENT_BIT_2) ||
      bitsOfNames(["createClass", names, names2, names3]).some(x => mentionsBit(file, x)) ||
      mayHaveContextObjects;
    if (holds) {
      const groups = CALLS.callNameGroups();
      const x = groups[3] !== 0n;
      const x2 = (CALLS.exprs & wrapU64(1n << u64(ExprTag.Call))) !== 0n;
      const found = x
        ? pinned(file.named(ExprTag.Call, groups, file.mayHaveNamesOf(CALLS)))
        : !x && x2
          ? pinned(vecCopied(file.exprsOf(ExprTag.Call)))
          : pinned(new Vec<u32>());
      const found2 = found.all().some(item => {
        const call = groupedExpr(file, item).asCall();
        if (call === null) return false;
        const name = calleeName(call);
        return (
          name !== null &&
          (name.isAny(["createClass", names, names2, names3]) ||
            (name.is("createElement") && isCreateElementCall(call)) ||
            (mayHaveContextObjects && name.is("createContext")))
        );
      });
      holds = found2;
    }
    return holds ? true : null;
  }

  finish(cx: Pinned<Cx<DisplayName>>): void {
    "use inline";
    if (cx.base.file.language.isOxlint) {
      reactDisplayNameRunOnce(this, cx);
      return;
    }
    this.programExit(cx);
  }

  /**
   * Visits the nodes where one of upstream's listeners does something that depends on traversal order, in ESLint's
   * order. Then does what `Program:exit` does.
   */
  programExit(cx: Pinned<Cx<DisplayName>>): void {
    const file = cx.base.file;
    let version: [u64, u64, u64] | null = null;
    const queue = pinned(Queue.default());
    // ExpressionStatement, VariableDeclarator
    if (this.checkContextObjects && mentionsBit(file, CREATE_CONTEXT_BIT)) {
      if (version === null) version = getReactVersionFromContext(file);
      const [x, x2, x3]: [u64, u64, u64] = version;
      if ((orderOf(x, 16n) || orderOf(x2, 3n) || orderOf(x3, 0n)) >= 0) {
        const all = file.exprsOf(ExprTag.Call);
        const exprsOf = file.exprsOf(ExprTag.New);
        const list = mappedList<u32, Expr>(all, item => groupedExpr(file, item));
        const exprsOfMappedList = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
        const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), exprsOfMappedList.all()];
        for (const part of exprs) {
          for (const call of part) {
            const parent = estreeParent({ kind: NodeKind.Expr, value: call });
            const node =
              parent.kind === NodeKind.Expr && parent.value.right()?.eq2(call) === true
                ? estreeParent({ kind: NodeKind.Expr, value: parent.value })
                : parent;
            if (isCreateContext(node)) queue.push(atEnter(node), 0, node);
          }
        }
      }
    }
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      // ClassExpression, ClassDeclaration
      if (!this.ignoreTranspilerName && class_.getName() !== null) {
        const node: Node = { kind: NodeKind.Class, value: class_ };
        queue.push(atEnter(node), 0, node);
      }
      // PropertyDefinition, MethodDefinition
      for (const member of class_.members().each(Member)) {
        const member2: Node = { kind: NodeKind.Member, value: member };
        if (isDisplayNameDeclaration(member2) || isDisplayNameMethod(member2)) queue.push(atEnter(member2), 0, member2);
      }
    }
    // MemberExpression
    if (mentionsBit(file, DISPLAY_NAME_BIT)) {
      const all = file.exprsOf(ExprTag.Dot);
      const exprsOf = file.exprsOf(ExprTag.Index);
      const list = mappedList<u32, Expr>(all, item => groupedExpr(file, item));
      const exprsOfMappedList = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
      const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), exprsOfMappedList.all()];
      for (const part of exprs) {
        for (const e of part) {
          const kind = e.kind();
          const isDisplayName =
            kind.kind === ExprKindTag.Dot
              ? kind.name.name.is("displayName") && isMemberExpression(e)
              : kind.kind === ExprKindTag.Index
                ? isDisplayNameDeclaration({ kind: NodeKind.Expr, value: kind.index })
                : false;
          if (isDisplayName) {
            const node: Node = { kind: NodeKind.Expr, value: e };
            queue.push(atEnter(node), 0, node);
          }
        }
      }
    }
    // CallExpression
    if (
      MEMO_OR_FORWARD_REF_BITS.some(x => mentionsBit(file, x)) ||
      jsonGet(settings(file), letters("componentWrapperFunctions")) !== null
    ) {
      for (const item of file.exprsOf(ExprTag.Call)) {
        const e = groupedExpr(file, item);
        const call = e.asCall();
        const expr = call !== null ? call.args().first(Expr) : null;
        if (expr !== null && expr.asFn() !== null) {
          const node: Node = { kind: NodeKind.Expr, value: e };
          queue.push(atEnter(node), 0, node);
        }
      }
    }
    const components = pinned(Components.new(file));
    const ignoreTranspilerName = this.ignoreTranspilerName;
    const pragmas = components.getPragmas();
    const walk = pinned(
      new Walk(
        ignoreTranspilerName,
        components.moved(),
        pragmas,
        /* hasDisplayName */ HashSet.default2(OfComponentId),
        new Vec<ContextObject>(),
        /* contextObjectOf */ HashMap.default2(OfMaybeNameName),
      ),
    );
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      walk.components.advance(event.at);
      walk.enter(event.node);
    }
    walk.components.finish();
    for (const id of walk.components.getList().all()) {
      const node = walk.components.component(id).node;
      if (walk.hasDisplayName.has(id) || walk.hasDisplayNameByItself(node)) continue;
      // `reportMissingDisplayName`: "^0.14.10 || ^15.7.0 || >= 16.12.0"
      if (walk.isNestedMemo(node)) {
        if (version === null) version = getReactVersionFromContext(file);
        const version2 = version!;
        const bound: [u64, u64, u64] = [0n, 14n, 10n];
        const x = version2[0];
        const boundX = bound[0];
        const x2 = version2[1];
        const x3 = bound[1];
        const x4 = version2[2];
        const x5 = bound[2];
        const bound2: [u64, u64, u64] = [0n, 15n, 0n];
        const x6 = version2[0];
        const x7 = bound2[0];
        const x8 = version2[1];
        const x9 = bound2[1];
        const x10 = version2[2];
        const x11 = bound2[2];
        let holds: boolean =
          (orderOf(x, boundX) || orderOf(x2, x3) || orderOf(x4, x5)) >= 0 && (orderOf(x6, x7) || orderOf(x8, x9) || orderOf(x10, x11)) < 0;
        if (!holds) {
          const bound: [u64, u64, u64] = [15n, 7n, 0n];
          const x = version2[0];
          const boundX = bound[0];
          const x2 = version2[1];
          const x3 = bound[1];
          const x4 = version2[2];
          const x5 = bound[2];
          const bound2: [u64, u64, u64] = [16n, 0n, 0n];
          const x6 = version2[0];
          const x7 = bound2[0];
          const x8 = version2[1];
          const x9 = bound2[1];
          const x10 = version2[2];
          const x11 = bound2[2];
          holds =
            (orderOf(x, boundX) || orderOf(x2, x3) || orderOf(x4, x5)) >= 0 &&
            (orderOf(x6, x7) || orderOf(x8, x9) || orderOf(x10, x11)) < 0;
        }
        if (holds || (orderOf(version2[0], 16n) || orderOf(version2[1], 12n) || orderOf(version2[2], 0n)) >= 0) continue;
      }
      cx.report(walk.components.component(id).span(), NO_DISPLAY_NAME).atTheEnd().drop();
    }
    for (const contextObject of walk.contextObjects.all()) {
      if (contextObject.hasDisplayName) continue;
      cx.report(estreeSpan(contextObject.node), NO_CONTEXT_DISPLAY_NAME).atTheEnd().drop();
    }
  }
}

const NO_DISPLAY_NAME: Message = Message.new("noDisplayName", "Component definition is missing display name");

const NO_CONTEXT_DISPLAY_NAME: Message = Message.new("noContextDisplayName", "Context definition is missing display name");

const COMPONENT_DISPLAY_NAME: Message = Message.new("", "Component definition is missing display name.");

const CONTEXT_DISPLAY_NAME: Message = Message.new("", "Context definition is missing display name.");

class ReactComponentInfo implements Value {
  constructor(
    readonly span: Span,
    readonly isContext: boolean,
    readonly name: Name | null,
  ) {}
}

/** The state of oxlint's rule. */
class State implements Value {
  constructor(
    readonly ignoreTranspilerName: boolean,
    /** True if the option is set and React is 16.3 or later. */
    readonly checkContextObjects: boolean,
    readonly memoForwardrefCompatible: boolean,
    readonly componentWrapperFunctions: Lasting<Json[]>,
    readonly returns: Inline<Pinned<Returns>>,
    /** Caches the innermost enclosing assignment. */
    readonly assignments: Inline<Pinned<AncestorMemo<Expr>>>,
  ) {}
}

const CALLS: Pinned<On> = On.new().callsNamed(["createClass", "createReactClass", "memo", "forwardRef", "createElement", "createContext"]);

/** A value of `contextObjects`. */
class ContextObject implements Value {
  constructor(
    readonly node: Node,
    readonly hasDisplayName: boolean,
  ) {}

  withHasDisplayName(value: boolean): ContextObject {
    "use inline";
    return new ContextObject(this.node, value);
  }
}

/** The state shared by upstream's listeners. */
class Walk implements Value {
  constructor(
    readonly ignoreTranspilerName: boolean,
    readonly components: Inline<Pinned<Components>>,
    readonly pragmas: Pragmas,
    /** The components with `hasDisplayName`. */
    readonly hasDisplayName: Inline<Pinned<HashSet<ComponentId, typeof OfComponentId>>>,
    /** The values of `contextObjects`, in key insertion order. */
    readonly contextObjects: Inline<Pinned<Vec<ContextObject>>>,
    /** Maps each key to its value's index in `contextObjects`. The key `null` is `undefined`. */
    readonly contextObjectOf: Inline<Pinned<HashMap<Name | null, usize, typeof OfMaybeNameName>>>,
  ) {}

  enter(this: Pinned<Walk>, node: Node): void {
    switch (node.kind) {
      case NodeKind.Stmt: {
        const statement = node.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Expr) {
          const expression = kind.value;
          const left = expression.left();
          this.setContextObject(left !== null ? left.asIdent() : null, node);
          return;
        }
        return;
      }
      case NodeKind.VarDecl: {
        const declarator = node.value;
        this.setContextObject(declarator.pat().asIdent(), node);
        return;
      }
      case NodeKind.Expr: {
        const e = node.value;
        if (e.tag() === ExprTag.Call) {
          this.callExpression(e);
          return;
        }
        this.memberExpression(node.value);
        return;
      }
      default:
        this.markDisplayNameAsDeclared(node);
        return;
    }
  }

  /** `contextObjects.set(name, { node, hasDisplayName: false })` */
  setContextObject(this: Pinned<Walk>, name: Name | null, node: Node): void {
    const contextObject = new ContextObject(node, false);
    const next = this.contextObjects.length;
    const at = this.contextObjectOf.getOrInsert(name, next);
    if (at < this.contextObjects.length) {
      this.contextObjects.room[at] = contextObject;
      return;
    }
    this.contextObjects.push(contextObject);
  }

  markDisplayNameAsDeclared(this: Pinned<Walk>, node: Node): void {
    "use inline";
    this.hasDisplayName.extend2(this.components.set(node));
  }

  memberExpression(this: Pinned<Walk>, node: Expr): void {
    const nodeObject = node.object();
    const name = nodeObject !== null ? nodeObject.asIdent() : null;
    if (name !== null) {
      const state = fxBuildHasherBuildHasher();
      state.writeIsize(bitOf(true));
      name.hash2(state);
      const x = this.contextObjectOf.rows.places.find(state.finish(), i => {
        const key = this.contextObjectOf.rows.keys.room[i];
        return key !== null && key.eq2(name);
      });
      if (x !== null) {
        const at = this.contextObjectOf.rows.values.room[x];
        if (at < this.contextObjects.length) this.contextObjects.room[at] = this.contextObjects.room[at].withHasDisplayName(true);
      }
    }
    const component = this.components.getRelatedComponent(node);
    if (component === null) return;
    const componentNode2 = this.components.component(component).node;
    const componentNode: Node =
      componentNode2.kind === NodeKind.Expr ? { kind: NodeKind.Expr, value: unwrapTsAsExpression(componentNode2.value) } : componentNode2;
    this.markDisplayNameAsDeclared(componentNode);
  }

  callExpression(this: Pinned<Walk>, e: Expr): void {
    const node: Node = { kind: NodeKind.Expr, value: e };
    const call = e.asCall();
    const expr = call !== null ? call.args().first(Expr) : null;
    const function_ = expr !== null ? expr.asFn() : null;
    if (function_ === null) return;
    if (!this.components.isPragmaComponentWrapper(node)) return;
    // `React.memo(React.forwardRef(..))` gets one report, at the `memo` call.
    const isWrappedInAnotherPragma = this.components.getPragmaComponentWrapper(node) !== null;
    if (
      (isWrappedInAnotherPragma || this.hasTranspilerName({ kind: NodeKind.Func, value: function_ })) &&
      this.components.get(node) !== null
    ) {
      this.markDisplayNameAsDeclared(node);
    }
  }

  /**
   * The result of the listeners for functions and `ObjectExpression` for `node`. It can be computed at the end,
   * because `node` is in the list from the moment ESLint enters it.
   */
  hasDisplayNameByItself(this: Pinned<Walk>, node: Node): boolean {
    if (node.kind === NodeKind.Func) return this.hasTranspilerName(node);
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        if (this.hasTranspilerName(node)) return true;
        const found = properties.some(Prop, property => {
          const key = property.key();
          return key !== null && isDisplayNameKey(e.file, key);
        });
        return found;
      }
      return false;
    }
    return false;
  }

  /** `!ignoreTranspilerName && hasTranspilerName(node)`, for a function or an argument of `createClass`. */
  hasTranspilerName(this: Pinned<Walk>, node: Node): boolean {
    if (this.ignoreTranspilerName) return false;
    switch (node.kind) {
      case NodeKind.Func: {
        const func = node.value;
        if (func.getName() !== null) return true;
        const nodeFunc = node.value;
        // namedFunctionExpression
        const expr = nodeAsExpr(nodeFunc.owner());
        const node2 = expr !== null ? parentOf(expr) : null;
        if (node2 !== null && node2.kind === NodeKind.VarDecl) return true;
        if (node2 !== null && node2.kind === NodeKind.Prop) {
          const property = node2.value;
          return property.kind() !== PropKind.Spread && !property.isJsxAttribute() && !isEs5Component(property.parent(), this.pragmas);
        }
        if (node2 !== null && node2.kind === NodeKind.PatProp) {
          const property = node2.value;
          const expr = property.default();
          const expr2 = nodeAsExpr(nodeFunc.owner());
          return !(expr === null || expr2 === null ? expr === null && expr2 === null : expr.eq2(expr2));
        }
        return false;
      }
      case NodeKind.Expr: {
        const object = node.value;
        // namedObjectDeclaration
        const astNodeNode = parentOf(object);
        const expr = astNodeNode !== null ? nodeAsExpr(astNodeNode) : null;
        const node2 = expr !== null ? parentOf(expr) : null;
        if (node2 !== null && node2.kind === NodeKind.VarDecl) return true;
        if (node2 !== null && node2.kind === NodeKind.Expr) {
          const parent = node2.value;
          if (parent.tag() === ExprTag.Assign && !parent.isAssignmentTarget()) {
            // namedObjectAssignment
            const left = parent.left();
            return !(left !== null && left.object()?.isIdent("module") === true && isMemberCalled(left, "exports"));
          }
        }
        return false;
      }
      default:
        return false;
    }
  }

  isNestedMemo(this: Pinned<Walk>, node: Node): boolean {
    const expr = nodeAsExpr(node);
    const call = expr !== null ? expr.asCall() : null;
    const argument = call !== null ? call.args().first(Expr) : null;
    return (
      argument !== null && argument.tag() === ExprTag.Call && !argument.isChainRoot() && this.components.isPragmaComponentWrapper(node)
    );
  }
}

/** `node.parent`. `null` if that's a `ChainExpression` or a `JSXExpressionContainer`. */
function parentOf(e: Expr): Node | null {
  "use inline";
  return !e.isChainRoot() && e.jsxContainerSpan() === null ? estreeParent({ kind: NodeKind.Expr, value: e }) : null;
}

/** `isDisplayNameDeclaration(node.key)` for a `MethodDefinition`. */
function isDisplayNameMethod(node: Node): boolean {
  if (node.kind === NodeKind.Member) {
    const member = node.value;
    if (estreeTypeName(node) === "MethodDefinition") {
      const key = member.key();
      if (key !== null && isDisplayNameKey(member.file, key)) return true;
    }
  }
  return false;
}

function reactDisplayNameRunOnce(rule: DisplayName, cx: Pinned<Cx<DisplayName>>): void {
  const file = cx.base.file;
  const version = reactVersion(file);
  const ignoreTranspilerName = rule.ignoreTranspilerName;
  const checkContextObjects =
    rule.checkContextObjects && (version === null || (orderOf(version[0], 16) || orderOf(version[1], 3) || orderOf(version[2], 0)) >= 0);
  const memoForwardrefCompatible =
    version === null ||
    (version[0] === 0 && version[1] >= 14 && version[2] >= 10) ||
    (version[0] === 15 && version[1] >= 7) ||
    (orderOf(version[0], 16) || orderOf(version[1], 12)) >= 0;
  const state = pinned(
    new State(
      ignoreTranspilerName,
      checkContextObjects,
      memoForwardrefCompatible,
      reactComponentWrapperFunctions(file),
      Returns.default(),
      /* assignments */ AncestorMemo.default(),
    ),
  );
  // All the names in a pattern share one declarator, so its result is reused.
  let lastDeclarator: [VarDecl, ReactComponentInfo | null] | null = null as [VarDecl, ReactComponentInfo | null] | null;
  const all = variables(file).list.all();
  for (let symbol = 0; symbol < all.length; symbol++) {
    if (Variables.isImplicit(all[symbol])) continue;
    const symbol2 = SemanticSymbol.at(file, symbol >>> 0);
    const file2 = symbol2.file;
    const variable = symbol2.variable();
    const decls: Lasting<Decl[]> = variable !== null ? variables(file2).declarationsOf(variable) : [];
    let componentInfo2: ReactComponentInfo | null = null;
    for (const decl of decls) {
      const declaration = newDeclaration(file2, decl);
      const declarationNode = lintSemanticDeclarationNode(declaration);
      let reactComponentInfo: ReactComponentInfo | null;
      if (declaration.kind === DeclarationTag.Var && declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
        const declarator = declarationNode.value;
        done2: {
          if (lastDeclarator !== null) {
            const [last, info] = lastDeclarator;
            if (last.eq(declarator)) {
              reactComponentInfo = info;
              break done2;
            }
          }
          const info = isReactComponentDeclarator(declarator, state);
          lastDeclarator = [declarator, info];
          reactComponentInfo = info;
        }
      } else if (declaration.kind === DeclarationTag.Class) {
        const class_ = declaration.value;
        reactComponentInfo = isReactComponentClass(class_, state);
      } else if (declaration.kind === DeclarationTag.Fn) {
        const func = declaration.value;
        reactComponentInfo = isReactComponentFunction(func, state);
      } else {
        reactComponentInfo = null;
      }
      if (reactComponentInfo !== null) {
        componentInfo2 = reactComponentInfo;
        break;
      }
    }
    // The name counts as the display name.
    if (componentInfo2 !== null && componentInfo2.name !== null && !state.ignoreTranspilerName && !componentInfo2.isContext) continue;
    const componentInfo =
      componentInfo2 !== null
        ? componentInfo2
        : componentInfo2 === null && state.checkContextObjects
          ? checkContextAssignmentReferences(symbol2, state)
          : null;
    if (componentInfo !== null && !hasDisplayNameViaSemantic(symbol2, componentInfo.name)) {
      cx.report(componentInfo.span, componentInfo.isContext ? CONTEXT_DISPLAY_NAME : COMPONENT_DISPLAY_NAME).drop();
    }
  }
  const it = body(file).find(Stmt, it => it.tag() === StmtTag.ExportDefault || it.isDefaultExport());
  const span = it !== null ? isAnonymousExportComponent(it, state) : null;
  if (span !== null) {
    const info = new ReactComponentInfo(span, false, null);
    cx.report(info.span, info.isContext ? CONTEXT_DISPLAY_NAME : COMPONENT_DISPLAY_NAME).drop();
  }
  if (!mentionsBit(file, MODULE_BIT)) return;
  // Several `module` references can be in the same assignment, so its result is cached.
  const known = pinned(HashMap.default2<Node, ReactComponentInfo | null, typeof OfAstNodeNode>(OfAstNodeNode));
  const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(letters("module")));
  const list = referenceList(file).all.all();
  for (const item of unresolvedNamed) {
    const reference = new Reference(file, list[item]);
    const assign = state.assignments.find(reference.node(), (given, ancestor) => {
      const expr = nodeAsExpr(ancestor);
      return expr !== null && expr.tag() === ExprTag.Assign ? expr : null;
    });
    if (assign !== null) {
      const info = known.getOrInsertWith(
        {
          kind: NodeKind.Expr,
          value: assign,
        },
        () => isModuleExportsComponent(assign, state),
      );
      if (info !== null) cx.report(info.span, info.isContext ? CONTEXT_DISPLAY_NAME : COMPONENT_DISPLAY_NAME).drop();
    }
  }
}

/** `Name.displayName = ..` */
function hasDisplayNameViaSemantic(symbol: SemanticSymbol, componentName: Name | null): boolean {
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let found: boolean = false;
  for (const item of all) {
    const reference = new Reference(symbol.file, list[item]);
    if (!reference.isRead()) continue;
    const reference2 = reference.expr();
    if (reference2 === null) continue;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: reference2 }));
    const vec = pinned(new Vec<Node>());
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.kind === NodeKind.Expr) {
        switch (it.value.tag()) {
          case ExprTag.As:
          case ExprTag.AsConst:
          case ExprTag.Satisfies:
          case ExprTag.NonNull:
          case ExprTag.Instantiation:
            continue;
        }
      }
      vec.push(it);
    }
    let parents = vec.all();
    const left = parents;
    if (left.length > 0) parents = subarray(left, 1);
    const node = left.length > 0 ? left[0] : null;
    const left2 = parents;
    if (left2.length > 0) parents = subarray(left2, 1);
    const node2 = left2.length > 0 ? left2[0] : null;
    if (node !== null && node.kind === NodeKind.Expr && node2 !== null && node2.kind === NodeKind.Expr) {
      const member = node.value;
      const assign = node2.value;
      // If there's a name, oxlint compares it with the object before the `.`, which has to be an unparenthesized
      // identifier.
      const holds =
        member.memberName()?.name.is("displayName") === true &&
        !member.isJsxTagName() &&
        assign.tag() === ExprTag.Assign &&
        assign.left()?.span().contains(reference2.span()) === true;
      if (holds && (componentName === null || isSomeAnd(member.object(), it => it.eq2(reference2) && !it.isParenthesized()))) {
        found = true;
        break;
      }
    }
  }
  return found;
}

function isCreateContextCall(call: Call): boolean {
  "use inline";
  return calleeName(call)?.is("createContext") === true;
}

function isCreateClassCall(call: Call): boolean {
  return calleeName(call)?.isAny(["createClass", "createReactClass"]) === true;
}

/** `var Hello; Hello = createContext();` */
function checkContextAssignmentReferences(symbol: SemanticSymbol, state: Pinned<State>): ReactComponentInfo | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let found: Name | null | undefined = undefined;
  for (const item of all) {
    const f = (declaration: Declaration): Name | null | undefined => {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode === null) return undefined;
      if (declarationNode.kind === NodeKind.VarDecl) {
        const declarator = declarationNode.value;
        if (declarator.init() === null) return declarator.pat().asIdent();
      }
      return undefined;
    };
    const name = f(newDeclaration(file, item));
    if (name !== undefined) {
      found = name;
      break;
    }
  }
  const name = found;
  if (name === undefined) return null;
  const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let reactComponentInfo: ReactComponentInfo | null = null;
  for (const item of ofVariable) {
    const reference = new Reference(symbol.file, list[item]);
    if (!reference.isWrite()) continue;
    const f = (reference: Reference): ReactComponentInfo | null => {
      const expr = state.assignments.find(reference.node(), (given, ancestor) => {
        const ancestorExpr = nodeAsExpr(ancestor);
        return ancestorExpr !== null && ancestorExpr.tag() === ExprTag.Assign ? ancestorExpr : null;
      });
      if (expr === null) return null;
      const right = expr.right();
      const call = right !== null ? asCallExpression(right) : null;
      if (!(call !== null && isCreateContextCall(call))) return null;
      return new ReactComponentInfo(expr.span(), true, name);
    };
    const referenceF = f(reference);
    if (referenceF !== null) {
      reactComponentInfo = referenceF;
      break;
    }
  }
  return reactComponentInfo;
}

function isReactComponentDeclarator(decl: VarDecl, state: Pinned<State>): ReactComponentInfo | null {
  const name = decl.pat().asIdent();
  const init = decl.init();
  if (init === null) return null;
  const call = asCallExpression(init);
  if (call !== null) {
    const calleeNameOfCall = calleeName(call);
    if (calleeNameOfCall !== null) {
      if (isCreateContextCall(call)) {
        const reactComponentInfo = new ReactComponentInfo(decl.pat().span(), true, name);
        return state.checkContextObjects ? reactComponentInfo : null;
      }
      if (isHocCall(calleeNameOfCall.bytes(), state.componentWrapperFunctions)) {
        const args = call.args().first(Expr);
        const firstArg = args !== null && !args.isParenthesized() ? args : null;
        // `React.memo(React.forwardRef(..))`
        if (endsWithText(calleeNameOfCall.bytes(), "memo")) {
          const call = firstArg !== null ? asCallExpression(firstArg) : null;
          const name = call !== null ? calleeName(call) : null;
          if (name !== null && isHocCall(name.bytes(), state.componentWrapperFunctions) && state.memoForwardrefCompatible) return null;
        }
        let innerHasName: boolean;
        if (firstArg !== null) {
          const kind = firstArg.kind();
          const holds = kind.kind === ExprKindTag.Fn ? kind.value.getName() !== null : kind.kind === ExprKindTag.Ident ? true : false;
          innerHasName = holds;
        } else {
          innerHasName = false;
        }
        const name2 = name !== null && innerHasName ? name : null;
        return new ReactComponentInfo(decl.pat().span(), false, name2);
      }
      if (isCreateClassCall(call)) {
        const reactComponentInfo = new ReactComponentInfo(decl.pat().span(), false, name);
        return !hasCreateReactClassDisplayName(call, state.ignoreTranspilerName) ? reactComponentInfo : null;
      }
    }
  }
  if (functionReturnsHasJsx(expressionReturns(init, state.returns))) {
    const reactComponentInfo = new ReactComponentInfo(decl.pat().span(), false, name);
    return name !== null && isReactComponentName(name.bytes()) ? reactComponentInfo : null;
  }
  // A function that returns a component.
  const innermost = findInnermostFunctionWithJsx(init, state.componentWrapperFunctions, state.returns);
  if (innermost !== null) {
    const start = innermost.estreeSpan().start;
    const paramsSpan = innermost.paramsSpan();
    const span = Span.new(start, paramsSpan !== null ? paramsSpan.end : start);
    return innermost.getName() === null ? new ReactComponentInfo(span, false, null) : null;
  }
  const kind = init.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    const holds =
      !init.isParenthesized() && name !== null && state.ignoreTranspilerName && properties.some(Prop, it => isComponentMethod(it, state));
    if (holds) return new ReactComponentInfo(decl.pat().span(), false, name);
  }
  return null;
}

/** `Name() { return <a />; }` in an object */
function isComponentMethod(property: Prop, state: Pinned<State>): boolean {
  if (property.kind() !== PropKind.Method) return false;
  const key = property.key();
  const keyKind = key !== null ? key.kind : null;
  if (!(keyKind !== null && keyKind.kind === KeyKindTag.Ident && isReactComponentName(keyKind.value.bytes()))) return false;
  const func = property.func();
  return func !== null && functionReturnsHasJsx(functionReturns(func, state.returns));
}

function isReactComponentClass(class_: Class, state: Pinned<State>): ReactComponentInfo | null {
  const name2 = class_.getName();
  if (name2 === null) return null;
  const name = name2.name;
  return isReactComponentName(name.bytes()) && !classHasStaticDisplayName(class_) && classReturnsJsx(class_, state)
    ? new ReactComponentInfo(class_.estreeSpan(), false, name)
    : null;
}

function isReactComponentFunction(func: Func, state: Pinned<State>): ReactComponentInfo | null {
  const funcName = func.getName();
  if (!(funcName !== null && isReactComponentName(funcName.name.bytes()))) return null;
  const name = funcName.name;
  if (functionReturnsHasJsx(functionReturns(func, state.returns))) {
    const name2: Name | null = name;
    return new ReactComponentInfo(func.estreeSpan(), false, name2);
  }
  const bodyStatements = func.bodyStatements();
  if (bodyStatements === null) return null;
  for (const statement of bodyStatements.each(Stmt)) {
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.Return && kind.value !== null)) continue;
    const expr = kind.value;
    // The name of a function that returns a component isn't the component's name.
    if (findInnermostFunctionWithJsx(expr, state.componentWrapperFunctions, state.returns) !== null)
      return new ReactComponentInfo(func.estreeSpan(), false, null);
    const call = asCallExpression(expr);
    if (call !== null && isCreateClassCall(call)) {
      const name2: Name | null = name;
      const reactComponentInfo = new ReactComponentInfo(func.estreeSpan(), false, name2);
      return !hasCreateReactClassDisplayName(call, state.ignoreTranspilerName) ? reactComponentInfo : null;
    }
  }
  return null;
}

/** `statement`: an `export default`. Returns the span to report if it exports an unnamed component. */
function isAnonymousExportComponent(statement: Stmt, state: Pinned<State>): Span | null {
  const kind = statement.kind();
  let isComponent: boolean;
  switch (kind.kind) {
    case StmtKindTag.ExportDefault: {
      const func = asFunctionExpression(kind.value);
      isComponent = func !== null && func.isArrow() && functionReturnsHasJsx(functionReturns(func, state.returns));
      break;
    }
    case StmtKindTag.Fn: {
      const func = kind.value;
      isComponent = func.getName() === null && functionReturnsHasJsx(functionReturns(func, state.returns));
      break;
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      isComponent =
        class_.getName() === null &&
        !classHasStaticDisplayName(class_) &&
        classReturnsJsx(class_, state) &&
        (state.ignoreTranspilerName || isEs6Component({ kind: NodeKind.Class, value: class_ }));
      break;
    }
    default:
      isComponent = false;
  }
  return isComponent ? (statement.exportSpan() ?? statement.span()) : null;
}

/** `module.exports = ..` */
function isModuleExportsComponent(assign: Expr, state: Pinned<State>): ReactComponentInfo | null {
  const kind = assign.kind();
  if (kind.kind !== ExprKindTag.Assign) return null;
  const { target, value } = kind;
  const targetKind = target.kind();
  if (targetKind.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = targetKind;
  if (!obj.isIdent("module") || obj.isParenthesized() || !name.name.is("exports")) return null;
  const func = asFunctionExpression(value);
  if (func !== null) {
    const hasNoName = func.getName() === null || state.ignoreTranspilerName;
    const reactComponentInfo = new ReactComponentInfo(assign.span(), false, null);
    return hasNoName && functionReturnsHasJsx(functionReturns(func, state.returns)) ? reactComponentInfo : null;
  }
  const call = asCallExpression(value);
  if (call === null) return null;
  if (isCreateClassCall(call)) {
    const reactComponentInfo = new ReactComponentInfo(assign.span(), false, null);
    return !hasCreateReactClassDisplayName(call, state.ignoreTranspilerName) ? reactComponentInfo : null;
  }
  const reactComponentInfo = new ReactComponentInfo(assign.span(), true, null);
  return isCreateContextCall(call) && state.checkContextObjects ? reactComponentInfo : null;
}

/** True if an argument is an object with `displayName: ..`, or with `name: ..`. */
function hasCreateReactClassDisplayName(call: Call, ignoreTranspilerName: boolean): boolean {
  let found: boolean = false;
  for (const arg of call.args().each(Expr)) {
    const kind = arg.kind();
    let holds: boolean = false;
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      if (!arg.isParenthesized()) {
        let holds2: boolean = false;
        for (const property of properties.each(Prop)) {
          if (property.kind() !== PropKind.Shorthand) {
            const key = property.key();
            const keyKind = key !== null ? key.kind : null;
            if (
              keyKind !== null &&
              (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String) &&
              (keyKind.value.is("displayName") || (!ignoreTranspilerName && keyKind.value.is("name")))
            ) {
              holds2 = true;
              break;
            }
          }
        }
        if (holds2) holds = true;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function classHasStaticDisplayName(class_: Class): boolean {
  let found: boolean = false;
  for (const member of class_.members().each(Member)) {
    if (
      member.isStatic() &&
      (asMethodDefinition({ kind: NodeKind.Member, value: member }) !== null ||
        asPropertyDefinition({ kind: NodeKind.Member, value: member }) !== null)
    ) {
      const key = member.key();
      const name = key !== null ? staticName(key) : null;
      if (name !== null && name.is("displayName")) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** True if one of the class's methods returns JSX. */
function classReturnsJsx(class_: Class, state: Pinned<State>): boolean {
  let found: boolean = false;
  for (const member of class_.members().each(Member)) {
    const f = (it: Member): Func | null => {
      const methodDefinition = asMethodDefinition({ kind: NodeKind.Member, value: it });
      if (methodDefinition === null) return null;
      return methodDefinition.func();
    };
    const func = f(member);
    if (func === null) continue;
    if (functionReturnsHasJsx(functionReturns(func, state.returns))) {
      found = true;
      break;
    }
  }
  return found;
}
