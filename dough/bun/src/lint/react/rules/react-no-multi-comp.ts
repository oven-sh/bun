"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { letters } from "dough";
import { FnBodyKind, type Func, KeyKindTag, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { asFunctionExpression, asObjectProperty, calleeName, isReactComponentName } from "../../oxlint/ast-util.ts";
import {
  FunctionsWithJsx,
  componentWrapperFunctions as reactComponentWrapperFunctions,
  isEs5Component,
  isEs6Component,
  isHocCall,
  isJsx,
} from "../react.ts";
import { Components } from "../util-components.ts";
import {
  Kind,
  Message,
  Meta,
  NODE_TAGS_CLASS,
  NODE_TAGS_FUNC,
  NODE_TAGS_PROP,
  NODE_TAGS_VAR_DECL,
  On,
  Plugin,
  newNodeTags,
  nodeTagsExprs,
  nodeTagsStmts,
  nodeTagsUnion,
} from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow multiple component definition per file */
export class NoMultiComp implements Value {
  constructor(readonly ignoreStateless: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-multi-comp", Kind.None);
  }

  static get ON(): Pinned<On> {
    return NO_MULTI_COMP_ON;
  }

  static new(options: Lasting<Json[]>): NoMultiComp {
    "use inline";
    return new NoMultiComp(objectBoolOr(optionsObject(options, 0), "ignoreStateless", false));
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return NO_MULTI_COMP_ON.copy();
    return On.new().finish();
  }

  start(file: File): Pinned<State> | null {
    const state = pinned(
      new State(
        /* components */ new Vec<DetectedComponent>(),
        /* componentDepth */ 0,
        /* currentVarName */ null,
        new Vec<Entered>(),
        /* functionsWithJsx */ null,
        /* componentWrapperFunctions */ [],
      ),
    );
    if (!file.language.isOxlint) return Components.mayHaveAny(file) ? state : null;
    if (!isJsx(file)) return null;
    state.functionsWithJsx = FunctionsWithJsx.new(file);
    state.componentWrapperFunctions = reactComponentWrapperFunctions(file);
    return state;
  }

  enter(node: Node, cx: Pinned<Cx<NoMultiComp, Pinned<State>>>): void {
    const state = cx.state;
    const component = state.detect(node);
    let entered: Entered;
    if (component !== null) {
      if (state.componentDepth === 0) state.components.push(component);
      state.componentDepth = (state.componentDepth + 1) >>> 0;
      if (node.kind === NodeKind.VarDecl) {
        const decl = node.value;
        state.currentVarName = decl.pat().asIdent();
        entered = { kind: EnteredKind.ComponentDeclarator };
      } else {
        entered = { kind: EnteredKind.Component };
      }
    } else {
      if (component === null && node.kind === NodeKind.VarDecl && isVariableDeclarator(node.value)) {
        const decl = node.value;
        const next = decl.pat().asIdent();
        const old = state.currentVarName;
        state.currentVarName = next;
        entered = { kind: EnteredKind.Declarator, value: old };
      } else {
        entered = { kind: EnteredKind.Other };
      }
    }
    state.entered.push(entered);
  }

  exit(given: Node, cx: Pinned<Cx<NoMultiComp, Pinned<State>>>): void {
    const entered = cx.state.entered.length > 0 ? cx.state.entered.pop() : null;
    if (entered !== null && entered.kind === EnteredKind.Component) {
      cx.state.componentDepth = (cx.state.componentDepth - 1) >>> 0;
      return;
    }
    if (entered !== null && entered.kind === EnteredKind.ComponentDeclarator) {
      cx.state.componentDepth = (cx.state.componentDepth - 1) >>> 0;
      cx.state.currentVarName = null as Name | null;
      return;
    }
    if (entered !== null && entered.kind === EnteredKind.Declarator) {
      const oldName = entered.value;
      cx.state.currentVarName = oldName;
    }
  }

  finish(cx: Pinned<Cx<NoMultiComp, Pinned<State>>>): void {
    if (!cx.base.file.language.isOxlint) {
      this.reportDetected(cx);
      return;
    }
    const all = cx.state.components.all();
    let count = 0;
    for (const component of all) {
      if (!(!this.ignoreStateless || !component.isStateless)) continue;
      if (!(count++ >= 1)) continue;
      const name = component.name;
      const componentName = name !== null ? name.bytes() : letters("UnnamedComponent");
      cx.report(component.span, NO_MULTI_COMP).data("component_name", componentName).drop();
    }
  }

  /** Reports all but the first of the components that `Components.detect` finds. */
  reportDetected(cx: Pinned<Cx<NoMultiComp, Pinned<State>>>): void {
    const components = pinned(Components.new(cx.base.file));
    components.finish();
    if (components.getLength() <= 1) return;
    const all = components.getList().all();
    let count = 0;
    for (const componentSpan of all) {
      const node = components.component(componentSpan).node;
      // upstream's `isIgnored`
      const isIgnored = this.ignoreStateless && (node.kind === NodeKind.Func || components.isPragmaComponentWrapper(node));
      const componentSpan2 = !isIgnored ? components.component(componentSpan).span() : null;
      if (componentSpan2 === null) continue;
      if (!(count++ >= 1)) continue;
      cx.report(componentSpan2, ONLY_ONE_COMPONENT).atTheEnd().drop();
    }
  }
}

const ONLY_ONE_COMPONENT: Message = Message.new("onlyOneComponent", "Declare only one React component per file");
const NO_MULTI_COMP: Message = Message.new("", "Declare only one React component per file. Found: {{component_name}}");

class DetectedComponent implements Value {
  constructor(
    /** `null`: `UnnamedComponent` */
    readonly name: Name | null,
    readonly span: Span,
    readonly isStateless: boolean,
  ) {}
}

/** Records what has to be undone when a node is exited. */
const enum EnteredKind {
  Other,
  Component,
  /** A declarator that's a component. */
  ComponentDeclarator,
  /** Any other declarator, with the enclosing `currentVarName`. */
  Declarator,
}
type Entered =
  | { readonly kind: EnteredKind.Other }
  | { readonly kind: EnteredKind.Component }
  | { readonly kind: EnteredKind.ComponentDeclarator }
  | { readonly kind: EnteredKind.Declarator; readonly value: Name | null };

/** oxlint only. It detects components by name and by JSX anywhere in a function, in its own traversal. */
export class State implements Value {
  constructor(
    readonly components: Inline<Pinned<Vec<DetectedComponent>>>,
    /** The number of enclosing components. Nothing inside a component counts as one. */
    public componentDepth: u32,
    /** The name to use for a `createReactClass(..)`. */
    public currentVarName: Name | null,
    readonly entered: Inline<Pinned<Vec<Entered>>>,
    public functionsWithJsx: FunctionsWithJsx | null,
    public componentWrapperFunctions: Lasting<Json[]>,
  ) {}

  moved(): State {
    return new State(
      this.components.moved(),
      this.componentDepth,
      this.currentVarName,
      this.entered.moved(),
      this.functionsWithJsx,
      this.componentWrapperFunctions,
    );
  }

  functionContainsJsx(this: Pinned<State>, func: Func): boolean {
    "use inline";
    const functionsWithJsx = this.functionsWithJsx;
    return functionsWithJsx !== null && functionsWithJsx.functionContainsJsx(func);
  }

  /** For a function or arrow function that isn't parenthesized. */
  expressionContainsJsx(this: Pinned<State>, expr: Expr): boolean {
    const functionExpression = asFunctionExpression(expr);
    return functionExpression !== null && this.functionContainsJsx(functionExpression);
  }

  /** Returns the component that `node` is, regardless of where it is. */
  detect(this: Pinned<State>, node: Node): DetectedComponent | null {
    switch (node.kind) {
      case NodeKind.Class: {
        const class_ = node.value;
        if (isEs6Component(node)) {
          const name = class_.getName();
          return new DetectedComponent(name !== null ? name.name : null, class_.estreeSpan(), false);
        }
        break;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (!func.isArrow()) {
          // `function Foo() { return <div/> }`
          const funcName = func.getName();
          if (!(funcName !== null && isComponentName(funcName.name))) return null;
          const name = funcName.name;
          let detectedComponent: DetectedComponent | null | undefined;
          if (this.functionContainsJsx(func)) {
            const name2: Name | null = name;
            const span = func.estreeSpan();
            detectedComponent = new DetectedComponent(name2, span, true);
          } else {
            detectedComponent = undefined;
          }
          if (detectedComponent === undefined) return null;
          return detectedComponent;
        }
        break;
      }
      case NodeKind.VarDecl: {
        const decl = node.value;
        if (isVariableDeclarator(decl)) {
          const name = decl.pat().asIdent();
          if (!(name !== null && isComponentName(name))) return null;
          const init = decl.init();
          if (init === null) return null;
          const kind = init.kind();
          let isComponent: boolean;
          switch (kind.kind) {
            case ExprKindTag.Fn: {
              const func = kind.value;
              // Parentheses around the whole initializer don't matter.
              isComponent = this.functionContainsJsx(func) || isReturningNull(func);
              break;
            }
            case ExprKindTag.Binary:
              if (kind.op === BinOp.Comma) {
                const right = kind.right;
                // `(0, () => <div/>)`
                isComponent = this.expressionContainsJsx(right) || isFunctionReturningNull(right);
                break;
              }
              isComponent = false;
              break;
            case ExprKindTag.Call: {
              const call = kind.value;
              // `memo(() => <div/>)`
              isComponent = !init.isChainRoot() && this.isHocComponent(call);
              break;
            }
            default:
              isComponent = false;
          }
          let detectedComponent: DetectedComponent | null | undefined;
          if (isComponent) {
            const name2: Name | null = name;
            const span = decl.span();
            detectedComponent = new DetectedComponent(name2, span, true);
          } else {
            detectedComponent = undefined;
          }
          if (detectedComponent === undefined) return null;
          return detectedComponent;
        }
        break;
      }
      case NodeKind.Expr: {
        const e = node.value;
        // `createReactClass({..})`
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Call && this.componentDepth === 0 && isEs5Component(node))
          return new DetectedComponent(this.currentVarName, e.span(), false);
        if (kind.kind === ExprKindTag.Assign) {
          const { target, value } = kind;
          if (!e.isAssignmentTarget()) {
            // `exports.Foo = function () { return <div/> }`
            const kind = target.kind();
            if (kind.kind !== ExprKindTag.Dot) return null;
            const name = kind.name;
            if (!(!target.isPrivateMember() && isComponentName(name.name))) return null;
            const name2 = name.name;
            let expressionContainsJsx = this.expressionContainsJsx(value);
            if (!expressionContainsJsx) {
              const func = asFunctionExpression(value);
              if (func !== null && !func.isArrow()) {
                const body = func.body();
                const statements = body.kind === FnBodyKind.Block ? body.value : null;
                const all: Lasting<List<Stmt>[]> = statements !== null ? [statements] : [];
                let found: boolean = false;
                outer: for (const part of all) {
                  for (const it of part.each(Stmt)) {
                    const kind = it.kind();
                    const expr = kind.kind === StmtKindTag.Return ? kind.value : null;
                    if (expr === null) continue;
                    if (this.expressionContainsJsx(expr)) {
                      found = true;
                      break outer;
                    }
                  }
                }
                expressionContainsJsx = found;
              } else {
                expressionContainsJsx = false;
              }
            }
            let detectedComponent: DetectedComponent | null | undefined;
            if (expressionContainsJsx) {
              const name: Name | null = name2;
              const span = e.span();
              detectedComponent = new DetectedComponent(name, span, true);
            } else {
              detectedComponent = undefined;
            }
            if (detectedComponent === undefined) return null;
            return detectedComponent;
          }
        }
        return null;
      }
      case NodeKind.Stmt: {
        const statement = node.value;
        // `export default React.forwardRef(..)`
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.ExportDefault) {
          const e = kind.value;
          if (!e.isParenthesized() && !e.isChainRoot()) {
            const call = e.asCall();
            let detectedComponent: DetectedComponent | null | undefined;
            if (call !== null && this.isHocComponent(call)) {
              const span = statement.span();
              detectedComponent = new DetectedComponent(null, span, true);
            } else {
              detectedComponent = undefined;
            }
            if (detectedComponent === undefined) return null;
            return detectedComponent;
          }
        }
        return null;
      }
      case NodeKind.Prop: {
        const prop = node.value;
        // `{ RenderFoo() { return <div/> } }`
        const objectProperty = asObjectProperty(node);
        if (objectProperty === null) return null;
        const key = objectProperty.key();
        if (key === null) return null;
        const kind = key.kind;
        if (kind.kind !== KeyKindTag.Ident) return null;
        const name = kind.value;
        const expr = prop.value();
        const func = expr !== null ? asFunctionExpression(expr) : null;
        if (!(func !== null && !func.isArrow() && isComponentName(name))) return null;
        let detectedComponent: DetectedComponent | null | undefined;
        if (this.functionContainsJsx(func)) {
          const name2: Name | null = name;
          const span = prop.span();
          detectedComponent = new DetectedComponent(name2, span, true);
        } else {
          detectedComponent = undefined;
        }
        if (detectedComponent === undefined) return null;
        return detectedComponent;
      }
    }
    return null;
  }

  /** `memo(..)`, `forwardRef(..)` and the like around a function that contains JSX. */
  isHocComponent(this: Pinned<State>, call: Call): boolean {
    const name = calleeName(call);
    if (!(name !== null && isHocCall(name.bytes(), this.componentWrapperFunctions))) return false;
    const args = call.args().first(Expr);
    const func = args !== null ? asFunctionExpression(args) : null;
    return func !== null && !isPassthrough(func) && this.functionContainsJsx(func);
  }
}

const TAGS: Wide = nodeTagsUnion(
  nodeTagsUnion(
    nodeTagsUnion(nodeTagsUnion(nodeTagsUnion(NODE_TAGS_CLASS, NODE_TAGS_FUNC), NODE_TAGS_VAR_DECL), NODE_TAGS_PROP),
    nodeTagsExprs(newNodeTags(), [ExprTag.Call, ExprTag.Assign]),
  ),
  nodeTagsStmts(newNodeTags(), [StmtTag.ExportDefault]),
);

const NO_MULTI_COMP_ON: Pinned<On> = On.new().withEnter(TAGS).withExit(TAGS).finish();

/** False for a `catch` parameter. */
function isVariableDeclarator(decl: VarDecl): boolean {
  const parent = decl.parent();
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    if (statement.tag() === StmtTag.Var) return true;
  }
  return false;
}

function isComponentName(name: Name): boolean {
  return isReactComponentName(name.bytes());
}

/** True if the function only renders another component with its own props: `(props, ref) => <A {...props} ref={ref} />` */
function isPassthrough(func: Func): boolean {
  const body = func.body();
  switch (body.kind) {
    case FnBodyKind.Expr: {
      const body2 = body.value;
      return isSimpleJsxPassthrough(body2);
    }
    case FnBodyKind.Block: {
      const statements = body.value;
      const left = pinned(statements.iter());
      let found: Stmt | null = null;
      for (let next = left.next(Stmt); next !== null; next = left.next(Stmt)) {
        if (next.directive() !== null) continue;
        found = next;
        break;
      }
      const first = found !== null ? found.kind() : null;
      let stmt: Stmt | null = null;
      for (let next = left.next(Stmt); next !== null; next = left.next(Stmt)) {
        if (next.directive() !== null) continue;
        stmt = next;
        break;
      }
      if (first !== null && first.kind === StmtKindTag.Return && first.value !== null && stmt === null) {
        const argument = first.value;
        if (isSimpleJsxPassthrough(argument)) return true;
      }
      return false;
    }
    case FnBodyKind.None:
      return false;
  }
  unreachable();
}

function isSimpleJsxPassthrough(expr: Expr): boolean {
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Jsx) return false;
  const jsx = kind.value;
  const attrs = jsx.attrs();
  let isParenthesized = !expr.isParenthesized();
  if (isParenthesized) {
    const tag = jsx.tag();
    const name = tag !== null ? tag.asIdent() : null;
    isParenthesized = name !== null && isComponentName(name);
  }
  return isParenthesized && attrs.getLen(Prop) <= 2 && attrs.some(Prop, attr => attr.kind() === PropKind.Spread);
}

/** `() => null`, `function () { return null; }` */
function isFunctionReturningNull(expr: Expr): boolean {
  "use inline";
  const func = asFunctionExpression(expr);
  return func !== null && isReturningNull(func);
}

function isReturningNull(func: Func): boolean {
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    return body2.tag() === ExprTag.Null && !body2.isParenthesized();
  }
  const funcBody = func.body();
  const statements = funcBody.kind === FnBodyKind.Block ? funcBody.value : null;
  const all: Lasting<List<Stmt>[]> = statements !== null ? [statements] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    for (const it of part.each(Stmt)) {
      const kind = it.kind();
      const expr = kind.kind === StmtKindTag.Return ? kind.value : null;
      if (expr === null) continue;
      if (expr.tag() === ExprTag.Null && !expr.isParenthesized()) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}
