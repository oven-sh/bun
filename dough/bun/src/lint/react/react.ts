"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, isSomeAnd, orderOf } from "../../../rust/core.ts";
import { parseU32 } from "../../../rust/integers.ts";
import { recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, type VecLike, pinned, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, latin1, letters, subarray, u64 } from "dough";
import { containsChar, split } from "../../bun-core/string/immutable.ts";
import { isAllUnicodeWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { optionAstNodeNodeAndBoolDefault, u8Default } from "../../common/answers.ts";
import type { OfAstNodeNodeAndBoolean, OfAstNodeNodeAndU8 } from "../../common/manuals.ts";
import { FnBodyKind, type Func, type Key } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { settings } from "../ast/index.ts";
import { nodeEq, nodeHash, nodeParent } from "../ast/node.ts";
import { Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../ast/walk.ts";
import {
  asCallExpression,
  asFunction,
  asFunctionExpression,
  asMemberExpression,
  asMethodDefinition,
  asObjectProperty,
  asPropertyDefinition,
  calleeName as astUtilCalleeName,
  getInnerExpression,
  staticName,
  staticPropertyName,
} from "../oxlint/ast-util.ts";
import { type Child, ChildKind } from "./jsx.ts";
import { type InsideArrayOrIterator, optionInsideArrayOrIteratorDefault } from "./rules/react-jsx-key.ts";
import { CREATE_ELEMENT_BIT_2 } from "./tables.ts";
import { type File, groupedExpr } from "../runner.ts";
import {
  type Declaration,
  type SemanticSymbol,
  declarationNode,
  newDeclaration,
  variables as semanticVariables,
} from "../semantic/index.ts";
import { mentionsBit } from "../source.ts";
import { IdMap, IdSet } from "../types/id-set.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { type ControlFlow, ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { BinOp, EMPTY_ID_LIST, ExprTag } from "../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../common/manuals.ts";

/** `ctx.sourceType().isJsx()`: oxlint parses JSX in every JavaScript file and in `.tsx`. */
export function isJsx(file: File): boolean {
  return file.isJs || endsWithText(file.path, ".tsx");
}

/** Whitespace that contains a line break, which React drops. */
export function isPaddingSpaces(child: Child): boolean {
  if (child.kind === ChildKind.Text) {
    const text = child.value;
    if (isAllUnicodeWhitespace(text) && containsChar(text, 10)) return true;
  }
  return false;
}

export function isCreateElementCall(call: Call): boolean {
  const callee = call.callee();
  if (callee.isParenthesized()) return false;
  const tag = callee.tag();
  if (tag === ExprTag.Ident) return callee.isIdent("createElement");
  if (tag === ExprTag.Dot || tag === ExprTag.Index) {
    if (staticPropertyName(callee)?.is("createElement") !== true) return false;
    const calleeObject = callee.object();
    return !(calleeObject !== null && getInnerExpression(calleeObject).isIdent("document"));
  }
  return false;
}

/** `React.name` or `name`, for one of `names`. */
export function isPragmaMemberOrIdentifier(e: Expr, names: Lasting<string[]>): boolean {
  const member = asMemberExpression(e);
  if (member !== null) {
    const object = member.object();
    if (object !== null && object.tag() === ExprTag.Ident && !object.isParenthesized()) {
      return object.isIdent("React") && staticPropertyName(member)?.isAny(names) === true;
    }
  }
  const ident = getInnerExpression(e).asIdent();
  return ident !== null && ident.isAny(names);
}

export function isEs5Component(node: Node): boolean {
  if (node.kind === NodeKind.Expr) {
    const call = node.value.asCall();
    if (call !== null && isPragmaMemberOrIdentifier(call.callee(), ["createReactClass"])) return true;
  }
  return false;
}

export function isEs6Component(node: Node): boolean {
  if (node.kind === NodeKind.Class) {
    const class_ = node.value;
    const extends2 = class_.extends();
    if (extends2 !== null && isPragmaMemberOrIdentifier(extends2, ["Component", "PureComponent"])) return true;
  }
  return false;
}

/** `memo`: the rule's own cache, used only for this lookup. */
export function getParentComponent(node: Node, memo: Pinned<AncestorMemo<Node>>): Node | null {
  "use inline";
  return memo.find(node, (given, parent) => (isEs5Component(parent) || isEs6Component(parent) ? parent : null));
}

/** Returns the callee of `this.setState(..)`. */
export function calleeOfThisSetState(call: Expr): Expr | null {
  const call2 = call.asCall();
  if (call2 === null) return null;
  const member = asMemberExpression(call2.callee());
  if (member === null) return null;
  const propertyName = staticPropertyName(member);
  if (propertyName === null) return null;
  return propertyName.is("setState") && isSomeAnd(member.object(), it => it.tag() === ExprTag.This && !it.isParenthesized())
    ? member
    : null;
}

/** The cache for `functionCountBeforeLifecycleComponent`. Always pass the same names with it. */
export class LifecycleWalk implements Value {
  constructor(
    /** The enclosing method with one of the names, and the number of functions between the node and it. */
    readonly methods: Inline<Pinned<HashMap<Node, [u32, Node] | null, typeof OfAstNodeNode>>>,
    readonly components: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): LifecycleWalk {
    return new LifecycleWalk(this.methods.moved(), this.components.moved());
  }

  static default(): LifecycleWalk {
    "use inline";
    return new LifecycleWalk(HashMap.default2(OfAstNodeNode), AncestorMemo.default());
  }
}

/**
 * Returns how many functions are between `node` and the enclosing component method that has one of these names.
 * `node`'s parent isn't checked.
 */
export function functionCountBeforeLifecycleComponent(
  node: Expr,
  lifecycleMethodNames: Lasting<string[]>,
  walk: Pinned<LifecycleWalk>,
): u32 | null {
  // In these cases oxlint has a node between it and its parent.
  const from: Node = node.isParenthesized() || node.isChainRoot() ? { kind: NodeKind.Expr, value: node } : node.parent();
  let child: Node = from;
  let functionCount: u32 = 0;
  let steps: usize = 0;
  // The nodes passed on the way up, each with the number of functions up to it.
  const passed = pinned(new Vec<[Node, u32]>());
  let found: [u32, Node] | null;
  for (;;) {
    if (child.kind === NodeKind.File) {
      found = null;
      break;
    }
    if (steps >= PLAIN_STEPS) {
      const known = walk.methods.lookUp(child);
      if (known !== undefined) {
        found = known !== null ? [(known[0] + functionCount) >>> 0, known[1]] : null;
        break;
      }
      passed.push([child, functionCount]);
    }
    const ancestor = nodeParent(child);
    if (isLifecycleComponentMethod(ancestor, lifecycleMethodNames)) {
      found = [functionCount, ancestor];
      break;
    }
    const more = bitOf(asFunction(ancestor) !== null);
    functionCount = (functionCount + more) >>> 0;
    child = ancestor;
    steps++;
  }
  for (const item of passed.all()) {
    const before = item[1];
    const k = item[0];
    const v: [u32, Node] | null = found !== null ? [(found[0] - before) >>> 0, found[1]] : null;
    walk.methods.insert_2(k, v);
  }
  if (found === null) return null;
  const [foundFunctionCount, method] = found;
  const x = walk.components.find(method, (given, ancestor) => isEs5Component(ancestor) || isEs6Component(ancestor) || null);
  return x !== null ? foundFunctionCount : null;
}

function isLifecycleComponentMethod(node: Node, lifecycleMethodNames: Lasting<string[]>): boolean {
  let key: Key | null;
  if (node.kind === NodeKind.Prop) {
    const objectProperty = asObjectProperty(node);
    key = objectProperty !== null ? objectProperty.key() : null;
  } else if (node.kind === NodeKind.Member) {
    const propertyDefinition = asMethodDefinition(node) ?? asPropertyDefinition(node);
    key = propertyDefinition !== null ? propertyDefinition.key() : null;
  } else {
    key = null;
  }
  const name = key !== null ? staticName(key) : null;
  return name !== null && name.isAny(lifecycleMethodNames);
}

/** `settings.react[key]`, if it's an array. */
function componentsFromSettings(file: File, key: Bytes): Lasting<Json[]> {
  const json = jsonGet(settings(file), letters("react"));
  let jsons: Lasting<Json[]> | null;
  if (json !== null) {
    const f = (it: Json): Lasting<Json[]> | null => {
      const json = jsonGet(it, key);
      if (json === null) return null;
      return jsonAsArray(json);
    };
    jsons = f(json);
  } else {
    jsons = null;
  }
  return jsons !== null ? jsons : [];
}

/** `settings.react.linkComponents`, for `getComponentAttrsByName` */
export function linkComponents(file: File): Lasting<Json[]> {
  return componentsFromSettings(file, letters("linkComponents"));
}

/** `settings.react.formComponents`, for `getComponentAttrsByName` */
export function formComponents(file: File): Lasting<Json[]> {
  return componentsFromSettings(file, letters("formComponents"));
}

/** The attributes of a component from the settings that hold a URL. */
export const enum ComponentAttrsKind {
  One,
  Many,
}
export type ComponentAttrs =
  | { readonly kind: ComponentAttrsKind.One; readonly value: Bytes }
  | { readonly kind: ComponentAttrsKind.Many; readonly value: Lasting<Json[]> };

export function componentAttrsContains(self: ComponentAttrs, attribute: Bytes): boolean {
  if (self.kind === ComponentAttrsKind.One) return isSame(self.value, attribute);
  return self.value.some(x => {
    const str = jsonAsStr(x);
    return str !== null && isSame(str, attribute);
  });
}

/**
 * `ctx.settings().react.get_link_component_attrs(name)`, `get_form_component_attrs(name)`. An element of `components`
 * is `"Name"`, `{ name, linkAttribute: "to" }` or `{ name, linkAttribute: ["to", "href"] }`.
 */
export function getComponentAttrsByName(components: Lasting<Json[]>, name: Bytes): ComponentAttrs | null {
  let found: ComponentAttrs | null = null;
  for (const component of components) {
    const f = (json: Json): ComponentAttrs | null => {
      const only = jsonAsStr(json);
      if (only !== null) return isSame(only, name) ? { kind: ComponentAttrsKind.Many, value: [] } : null;
      const json2 = jsonGet(json, letters("name"));
      if (json2 === null) return null;
      const str = jsonAsStr(json2);
      if (str === null) return null;
      if (!isSame(str, name)) return null;
      const json3 =
        jsonGet(json, letters("attribute")) ?? jsonGet(json, letters("formAttribute")) ?? jsonGet(json, letters("linkAttribute"));
      const bytes = json3 !== null ? jsonAsStr(json3) : null;
      if (bytes !== null) return { kind: ComponentAttrsKind.One, value: bytes };
      const json4 =
        jsonGet(json, letters("attributes")) ?? jsonGet(json, letters("formAttribute")) ?? jsonGet(json, letters("linkAttribute"));
      const jsons = json4 !== null ? jsonAsArray(json4) : null;
      return jsons !== null ? { kind: ComponentAttrsKind.Many, value: jsons } : null;
    };
    const componentAttrs = f(component);
    if (componentAttrs !== null) {
      found = componentAttrs;
      break;
    }
  }
  return found;
}

/** `ctx.settings().react.version`: major, minor and patch. Also `null` for a version that oxlint rejects. */
export function reactVersion(file: File): [u32, u32, u32] | null {
  const json = jsonGet(settings(file), letters("react"));
  if (json === null) return null;
  const json2 = jsonGet(json, letters("version"));
  if (json2 === null) return null;
  const version = jsonAsStr(json2);
  if (version === null) return null;
  const left = split(version, letters("."));
  let major: u32 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u32 | null => {
      if (!isUtf8(part)) return null;
      return parseU32(latin1(part), 10);
    };
    major = f(next);
    break;
  }
  if (major === undefined) return null;
  if (major === null) return null;
  let result: u32 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u32 | null => {
      if (!isUtf8(part)) return null;
      return parseU32(latin1(part), 10);
    };
    result = f(next);
    break;
  }
  const minor = result !== undefined ? result : 0;
  if (minor === null) return null;
  let found3: u32 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u32 | null => {
      if (!isUtf8(part)) return null;
      return parseU32(latin1(part), 10);
    };
    found3 = f(next);
    break;
  }
  const patch = found3 !== undefined ? found3 : 0;
  if (patch === null) return null;
  let found4: u32 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u32 | null => {
      if (!isUtf8(part)) return null;
      return parseU32(latin1(part), 10);
    };
    found4 = f(next);
    break;
  }
  return found4 === undefined ? [major, minor, patch] : null;
}

/**
 * `ctx.settings().react.version.asRef().is_none_or(ReactVersion::supportsUnsafeLifecyclePrefix)`: React is 16.3 or
 * later.
 */
export function supportsUnsafeLifecyclePrefix(file: File): boolean {
  const version = reactVersion(file);
  return version === null || (orderOf(version[0], 16) || orderOf(version[1], 3) || orderOf(version[2], 0)) >= 0;
}

/** `expectedCall(..)`, `React.expectedCall(..)` */
export function isReactFunctionCall(call: Call, expectedCall: string): boolean {
  if (astUtilCalleeName(call)?.is(expectedCall) !== true) return false;
  const callObject = call.callee().object();
  return callObject === null || getInnerExpression(callObject).isIdent("React");
}

/**
 * From `ast_util.rs`: returns the `a.b` at the start of `a.b.c[d].e`. `assignment` is an assignment target, so the
 * parentheses around it aren't nodes for oxlint either.
 */
export function getOuterMemberExpression(assignment: Expr): Expr | null {
  const tag = assignment.tag();
  if (!(tag === ExprTag.Dot || tag === ExprTag.Index)) return null;
  let member = assignment;
  for (;;) {
    const memberObject = member.object();
    const object = memberObject !== null ? asMemberExpression(memberObject) : null;
    if (object === null) break;
    member = object;
  }
  return member.tag() === ExprTag.Dot && !member.isPrivateMember() ? member : null;
}

/** `this.state` */
export function isStateMemberExpression(expression: Expr): boolean {
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.tag() === ExprTag.This && !obj.isParenthesized() && name.name.is("state")) return true;
  }
  return false;
}

/** `settings.react.componentWrapperFunctions`, for `isHocCall` */
export function componentWrapperFunctions(file: File): Lasting<Json[]> {
  return componentsFromSettings(file, letters("componentWrapperFunctions"));
}

/** `calleeName`: see `calleeName`. For `React.memo(..)` it's `memo`. */
export function isHocCall(calleeName: Bytes, componentWrapperFunctions: Lasting<Json[]>): boolean {
  return (
    isText(calleeName, "memo") ||
    isText(calleeName, "forwardRef") ||
    componentWrapperFunctions.some(x => {
      const str = jsonAsStr(x);
      return str !== null && isSame(str, calleeName);
    })
  );
}

/** The kinds of values a function can return. */
type FunctionReturns = u8;

const FUNCTION_RETURNS_JSX: u8 = 1 << 0;

const FUNCTION_RETURNS_NULL: u8 = 1 << 1;

export function functionReturnsHasJsx(self: FunctionReturns): boolean {
  return (self & FUNCTION_RETURNS_JSX) !== 0;
}

export function functionReturnsHasJsxOrNull(self: FunctionReturns): boolean {
  return self !== 0;
}

/** A stack entry of the depth-first search in `VariableFlags.ofVariable`. */
class Visited implements Value {
  constructor(
    public variable: SemanticSymbol,
    public flags: u8,
    /** The variables in its initializer that haven't been visited yet. */
    readonly rest: Inline<Pinned<Vec<SemanticSymbol>>>,
    public index: usize,
    /** The lowest index of a variable it's known to reach (Tarjan's lowlink). */
    public low: usize,
  ) {}

  moved(): Visited {
    return new Visited(this.variable, this.flags, this.rest.moved(), this.index, this.low);
  }

  become(this: Pinned<Visited>, other: Visited): void {
    this.variable = other.variable;
    this.flags = other.flags;
    this.rest.become(other.rest);
    this.index = other.index;
    this.low = other.low;
  }
}

/**
 * Per-variable flags for a file. A variable has its own declaration's flags plus those of the variables in its
 * initializer: `const a = b || c`. Use a separate instance for each meaning of the flags.
 */
export class VariableFlags implements Value {
  constructor(readonly known: Inline<Pinned<IdMap<SemanticSymbol, u8, Buf>>>) {}

  moved(): VariableFlags {
    return new VariableFlags(this.known.moved());
  }

  static default(): VariableFlags {
    return new VariableFlags(IdMap.default(() => HashMap.default2_3<u32, typeof ManualsOfU32>(ManualsOfU32)));
  }

  /**
   * `declaredWith`: returns the flags of a variable's declaration by itself, and the variables in its initializer.
   *
   * Each variable is visited once, no matter how many lookups there are. Variables that are initialized from each
   * other in a cycle share the same flags, so they're found like a graph's strongly connected components.
   */
  ofVariable(
    this: Pinned<VariableFlags>,
    variable: SemanticSymbol,
    declaredWith: (a: SemanticSymbol) => [u8, Pinned<Vec<SemanticSymbol>>],
  ): u8 {
    const known = this.known.get(variable);
    if (known !== null) return known;
    const [flags, rest]: [u8, Pinned<Vec<SemanticSymbol>>] = declaredWith(variable);
    if (rest.length === 0) {
      this.known.insertSymbol(variable, flags);
      return flags;
    }
    const path = pinned(recordsOver<Visited>(recordsOf<Visited>([new Visited(variable, flags, rest.moved(), /* index */ 0, /* low */ 0)])));
    const open = pinned(vecOf<SemanticSymbol>([variable]));
    // The variables whose component isn't complete yet.
    const indices = pinned(IdMap.default<SemanticSymbol, usize>(() => HashMap.default2<u32, usize, typeof ManualsOfU32>(ManualsOfU32)));
    indices.insert(variable, 0);
    for (;;) {
      const last = path.length - 1;
      if (path.length === 0) break;
      const at = path.room[last];
      const next = at.rest.length > 0 ? at.rest.pop() : null;
      if (next !== null) {
        const known = this.known.get(next);
        if (known !== null) {
          at.flags |= known;
        } else {
          const index = indices.get(next);
          if (index !== null) {
            at.low = Math.min(at.low, index);
          } else {
            const index = indices.len();
            indices.insert(next, index);
            open.push(next);
            const [flags, rest]: [u8, Pinned<Vec<SemanticSymbol>>] = declaredWith(next);
            path.push(new Visited(/* variable */ next, flags, rest.moved(), index, /* low */ index));
          }
        }
        continue;
      }
      if (path.length === 0) break;
      const done = path.pop();
      if (done.low === done.index) {
        while (open.length > 0) {
          const member = open.pop();
          this.known.insertSymbol(member, done.flags);
          if (member.eq(done.variable)) break;
        }
      }
      const pathLast = path.length - 1;
      if (path.length === 0) return done.flags;
      const before = path.room[pathLast];
      before.flags |= done.flags;
      before.low = Math.min(before.low, done.low);
    }
    return 0;
  }
}

/**
 * `FunctionReturns.addExpression`, except that the variables `expression` can evaluate to are added to `variables`
 * instead of being followed.
 */
function addExpression(expression: Expr, variables: Pinned<Vec<SemanticSymbol>>): u8 {
  let returns: u8 = 0;
  const pending = pinned(new Vec<Expr>(96));
  pending.push(expression);
  while (pending.length > 0) {
    const expression = pending.pop();
    const expression2 = getInnerExpression(expression);
    const kind = expression2.kind();
    switch (kind.kind) {
      case ExprKindTag.Jsx:
        returns |= FUNCTION_RETURNS_JSX;
        continue;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (isCreateElementCall(call) && !expression2.isChainRoot()) {
          returns |= FUNCTION_RETURNS_JSX;
          continue;
        }
        break;
      }
      case ExprKindTag.Null:
        returns |= FUNCTION_RETURNS_NULL;
        continue;
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        pending.pushAll(yes, no);
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          const { left, right } = kind;
          pending.pushAll(left, right);
          continue;
        }
        if (kind.op === BinOp.Comma) {
          const right = kind.right;
          pending.push(right);
          continue;
        }
        break;
      case ExprKindTag.Ident: {
        const symbol2 = expression2.symbol();
        if (symbol2 !== null) variables.push(symbol2);
        continue;
      }
    }
  }
  return returns;
}

/** Caches what a file's variables can evaluate to, for `functionReturns`. */
export class Returns implements Value {
  constructor(readonly variableFlags: Inline<Pinned<VariableFlags>>) {}

  moved(): Returns {
    return new Returns(this.variableFlags.moved());
  }

  static default(): Returns {
    return new Returns(VariableFlags.default());
  }

  addExpression(this: Pinned<Returns>, expression: Expr, returns: Ref<FunctionReturns>): void {
    const variables = pinned(new Vec<SemanticSymbol>(64));
    const more = addExpression(expression, variables);
    returns.value |= more;
    for (const variable of variables.all()) {
      const more = this.variableFlags.ofVariable(variable, variable2 => {
        const variables2 = pinned(new Vec<SemanticSymbol>(64));
        const file = variable2.file;
        const variable3 = variable2.variable();
        const decls: Lasting<Decl[]> = variable3 !== null ? semanticVariables(file).declarationsOf(variable3) : [];
        const file2 = variable2.file;
        const variable4 = variable2.variable();
        const decls2: Lasting<Decl[]> = variable4 !== null ? semanticVariables(file2).declarationsOf(variable4) : [];
        let semanticDeclaration: Declaration | null = null;
        for (const item of decls2) {
          semanticDeclaration = newDeclaration(file2, item);
          break;
        }
        const declarator = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
        let returns: u8;
        if (declarator !== null && declarator.kind === NodeKind.VarDecl) {
          const declarator2 = declarator.value;
          const init = declarator2.init();
          returns = init !== null ? addExpression(init, variables2) : 0;
        } else {
          returns = 0;
        }
        return [returns, variables2];
      });
      returns.value |= more;
    }
  }
}

/**
 * Also `arrow_function_returns`. Collects what the reachable `return` statements return. oxlint uses its control flow
 * graph, where the code after a loop is always reachable.
 */
export function functionReturns(function_: Func, known: Pinned<Returns>): FunctionReturns {
  let returns: FunctionReturns = 0;
  const body = function_.body();
  switch (body.kind) {
    case FnBodyKind.None:
      break;
    case FnBodyKind.Expr: {
      const expression = body.value;
      const ref = new Ref<u8>(returns);
      known.addExpression(expression, ref);
      returns = ref.value;
      break;
    }
    case FnBodyKind.Block: {
      const { file, id: at } = function_;
      const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
      const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
      for (const id of ids) {
        const statement = Stmt.new(file, id);
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Return && kind.value !== null) {
          const argument = kind.value;
          const tag = getInnerExpression(argument).tag();
          let holds: boolean;
          switch (tag) {
            case ExprTag.Jsx:
            case ExprTag.Call:
            case ExprTag.Null:
            case ExprTag.Cond:
            case ExprTag.Binary:
            case ExprTag.Ident:
              holds = true;
              break;
            default:
              holds = false;
          }
          if (holds && statement.isReachable()) {
            const ref = new Ref<u8>(returns);
            known.addExpression(argument, ref);
            returns = ref.value;
          }
        }
      }
      break;
    }
  }
  return returns;
}

export function expressionReturns(expression: Expr, known: Pinned<Returns>): FunctionReturns {
  "use inline";
  const function_ = asFunctionExpression(expression);
  return function_ !== null ? functionReturns(function_, known) : 0;
}

/** Returns the function that returns JSX in `memo(forwardRef(() => () => <a />))`. */
export function findInnermostFunctionWithJsx(expr: Expr, componentWrapperFunctions: Lasting<Json[]>, known: Pinned<Returns>): Func | null {
  let expr2 = expr;
  for (;;) {
    const call = asCallExpression(expr2);
    if (call !== null) {
      const name = astUtilCalleeName(call);
      if (!(name !== null && isHocCall(name.bytes(), componentWrapperFunctions))) return null;
      const args = call.args().first(Expr);
      if (!(args !== null && args.tag() !== ExprTag.Spread)) return null;
      expr2 = args;
      continue;
    }
    const function_ = asFunctionExpression(expr2);
    if (function_ === null) return null;
    if (functionReturnsHasJsx(functionReturns(function_, known))) return function_;
    if (!function_.isArrow()) return null;
    const body = function_.body();
    let expr: Expr;
    switch (body.kind) {
      case FnBodyKind.None:
        return null;
      case FnBodyKind.Expr:
        expr = body.value;
        break;
      case FnBodyKind.Block: {
        const statements = body.value;
        let found: Expr | null = null;
        for (const it of statements.each(Stmt)) {
          const kind = it.kind();
          const expr = kind.kind === StmtKindTag.Return ? kind.value : null;
          if (expr !== null) {
            found = expr;
            break;
          }
        }
        if (found === null) return null;
        expr = found;
        break;
      }
    }
    expr2 = expr;
  }
}

/**
 * The functions with JSX or a `createElement` call directly in their body, not in a nested function. Those are the
 * ones for which oxlint's `functionContainsJsx` and `arrow_function_body_contains_jsx` return true.
 */
export class FunctionsWithJsx implements Value {
  constructor(readonly functions: Pinned<IdSet<Func>>) {}

  static new(file: File): FunctionsWithJsx {
    const functions = pinned(IdSet.new<Func>());
    // Caches a node's enclosing function. `null` inside a parameter, which isn't in any function's body.
    const enclosingFunction = pinned(AncestorMemo.default<Func | null, Func | null | undefined>());
    // A nested element is in the same function as its parent element.
    for (const item of file.exprsOf(ExprTag.Jsx)) {
      const expr = groupedExpr(file, item);
      const parent = expr.parent();
      if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Jsx) continue;
      const function_ = enclosingFunction.find_2({ kind: NodeKind.Expr, value: expr }, (child, parent) => {
        const func = asFunction(parent);
        return func !== null ? (child.kind !== NodeKind.Param ? func : null) : undefined;
      });
      const function2 = function_ !== undefined ? function_ : null;
      if (function2 !== null) functions.insert(function2);
    }
    if (mentionsBit(file, CREATE_ELEMENT_BIT_2)) {
      for (const item of file.exprsOf(ExprTag.Call)) {
        const expr = groupedExpr(file, item);
        const call = expr.asCall();
        if (!(call !== null && isCreateElementCall(call))) continue;
        const function_ = enclosingFunction.find_2({ kind: NodeKind.Expr, value: expr }, (child, parent) => {
          const func = asFunction(parent);
          const func2 = func !== null ? (child.kind !== NodeKind.Param ? func : null) : undefined;
          return func2;
        });
        const function2 = function_ !== undefined ? function_ : null;
        if (function2 !== null) functions.insert(function2);
      }
    }
    return new FunctionsWithJsx(functions);
  }

  /** `functionContainsJsx`, `arrow_function_body_contains_jsx` */
  functionContainsJsx(function_: Func): boolean {
    return this.functions.contains(function_);
  }
}

/** How many steps a walk takes before it starts consulting the cache. See `AncestorMemo`. */
const PLAIN_STEPS: usize = 32;

/**
 * A stateful walk from a node up to the ancestor that decides the answer, for use from many nodes. Walking up from
 * every link of `a, a, ..` or `a + a + ..` takes quadratic time. With this cache, all of a file's walks together take
 * time proportional to the number of walks plus nodes, as long as each node is reached in only a few different states.
 *
 * Use a separate instance for each question.
 */
export class AncestorWalk<
  S_,
  T_,
  U extends { hashOne(self: [Node, S_]): u64; eq(self: [Node, S_], other: [Node, S_]): boolean },
  V extends VecLike<T_>,
> implements Value {
  constructor(readonly known: Inline<Pinned<HashMap<[Node, S_], T_, U, V>>>) {}

  moved(): AncestorWalk<S_, T_, U, V> {
    return new AncestorWalk<S_, T_, U, V>(this.known.moved());
  }

  static default<
    S_,
    T_,
    U extends { hashOne(self: [Node, S_]): u64; eq(self: [Node, S_], other: [Node, S_]): boolean },
    V extends VecLike<T_>,
  >(default2: () => HashMap<[Node, S_], T_, U, V>): AncestorWalk<S_, T_, U, V> {
    return new AncestorWalk<S_, T_, U, V>(default2());
  }

  /**
   * Calls `step(child, parent, state)` with `node` and its parent, then with the parent and its parent, and so on
   * until `parent` is the file. `step` returns either the answer or the state to continue with. If no call gives an
   * answer, the result is the default. `step`'s result must depend only on its arguments.
   */
  runBoolean(
    this: Pinned<AncestorWalk<boolean, [Node, boolean] | null, typeof OfAstNodeNodeAndBoolean, Vec<[Node, boolean] | null>>>,
    node: Node,
    start: boolean,
    step: (a: Node, b: Node, c: boolean) => ControlFlow<[Node, boolean] | null, boolean>,
  ): [Node, boolean] | null {
    let child = node;
    let state = start;
    let steps: usize = 0;
    const passed = pinned(new Vec<[Node, boolean]>());
    let answer: [Node, boolean] | null;
    for (;;) {
      if (child.kind === NodeKind.File) {
        answer = optionAstNodeNodeAndBoolDefault();
        break;
      }
      if (steps >= PLAIN_STEPS) {
        const k: Node = child;
        const k2 = state;
        const state2: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        nodeHash(k, state2);
        state2.writeU8(bitOf(k2));
        const x: usize | null = this.known.rows.places.find(state2.finish(), i => {
          const key = this.known.rows.keys.room[i];
          return nodeEq(key[0], k) && key[1] === k2;
        });
        if (x !== null) {
          const known = this.known.rows.values.room[x];
          answer = known;
          break;
        }
        passed.push([child, state]);
      }
      const parent = nodeParent(child);
      const controlFlow = step(child, parent, state);
      if (controlFlow.kind === ControlFlowKind.Break) {
        const controlFlowAnswer = controlFlow.value;
        answer = controlFlowAnswer;
        break;
      }
      state = controlFlow.value;
      child = parent;
      steps++;
    }
    for (const item of passed.all()) this.known.insert_2(item, answer);
    return answer;
  }

  /**
   * Calls `step(child, parent, state)` with `node` and its parent, then with the parent and its parent, and so on
   * until `parent` is the file. `step` returns either the answer or the state to continue with. If no call gives an
   * answer, the result is the default. `step`'s result must depend only on its arguments.
   */
  run(
    this: Pinned<AncestorWalk<u8, InsideArrayOrIterator | null, typeof OfAstNodeNodeAndU8, Vec<InsideArrayOrIterator | null>>>,
    node: Node,
    start: u8,
    step: (a: Node, b: Node, c: u8) => ControlFlow<InsideArrayOrIterator | null, u8>,
  ): InsideArrayOrIterator | null {
    let child = node;
    let state: u8 = start;
    let steps: usize = 0;
    const passed = pinned(new Vec<[Node, u8]>());
    let answer: InsideArrayOrIterator | null;
    for (;;) {
      if (child.kind === NodeKind.File) {
        answer = optionInsideArrayOrIteratorDefault();
        break;
      }
      if (steps >= PLAIN_STEPS) {
        const k: Node = child;
        const k2 = state;
        const state2: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        nodeHash(k, state2);
        state2.writeU8(k2);
        const x: usize | null = this.known.rows.places.find(state2.finish(), i => {
          const key = this.known.rows.keys.room[i];
          return nodeEq(key[0], k) && key[1] === k2;
        });
        if (x !== null) {
          const known = this.known.rows.values.room[x];
          answer = known;
          break;
        }
        passed.push([child, state]);
      }
      const parent = nodeParent(child);
      const controlFlow = step(child, parent, state);
      if (controlFlow.kind === ControlFlowKind.Break) {
        const controlFlowAnswer = controlFlow.value;
        answer = controlFlowAnswer;
        break;
      }
      state = controlFlow.value;
      child = parent;
      steps++;
    }
    for (const item of passed.all()) this.known.insert_2(item, answer);
    return answer;
  }

  /**
   * Calls `step(child, parent, state)` with `node` and its parent, then with the parent and its parent, and so on
   * until `parent` is the file. `step` returns either the answer or the state to continue with. If no call gives an
   * answer, the result is the default. `step`'s result must depend only on its arguments.
   */
  runU8(
    this: Pinned<AncestorWalk<u8, u8, typeof OfAstNodeNodeAndU8, Buf>>,
    node: Node,
    start: u8,
    step: (a: Node, b: Node, c: u8) => ControlFlow<u8, u8>,
  ): u8 {
    let child = node;
    let state: u8 = start;
    let steps: usize = 0;
    const passed = pinned(new Vec<[Node, u8]>());
    let answer: u8;
    for (;;) {
      if (child.kind === NodeKind.File) {
        answer = u8Default();
        break;
      }
      if (steps >= PLAIN_STEPS) {
        const k: Node = child;
        const k2 = state;
        const state2: Pinned<FxHasher> = fxBuildHasherBuildHasher();
        nodeHash(k, state2);
        state2.writeU8(k2);
        const x: usize | null = this.known.rows.places.find(state2.finish(), i => {
          const key = this.known.rows.keys.room[i];
          return nodeEq(key[0], k) && key[1] === k2;
        });
        if (x !== null) {
          const known = this.known.rows.values.room[x];
          answer = known;
          break;
        }
        passed.push([child, state]);
      }
      const parent = nodeParent(child);
      const controlFlow = step(child, parent, state);
      if (controlFlow.kind === ControlFlowKind.Break) {
        const controlFlowAnswer = controlFlow.value;
        answer = controlFlowAnswer;
        break;
      }
      state = controlFlow.value;
      child = parent;
      steps++;
    }
    for (const item of passed.all()) this.known.insert(item, answer);
    return answer;
  }
}
