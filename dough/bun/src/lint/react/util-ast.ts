"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { containsChar, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { isAllJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { FnBodyKind, type Func, type Key, KeyKindTag, Member, Prop } from "../ast/decl.ts";
import { type Expr, type ExprKind, ExprKindTag } from "../ast/expr.ts";
import { type Iter, type List, slice } from "../ast/index.ts";
import type { Ident, Name } from "../ast/name.ts";
import { nodeFile } from "../ast/node.ts";
import { Case, Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { usesTypescriptParser } from "../linter/globals/index.ts";
import type { File } from "../runner.ts";
import { nodeScope } from "../semantic/index.ts";
import { lineOf } from "../source.ts";
import type { Span } from "../span.ts";
import { TokenKind, type TokensToken, tokensBefore } from "../tokens/index.ts";
import { getStaticStringValue, isFunctionWithBody, isMemberExpression } from "../utils/ast-utils.ts";
import { getNodeByRangeIndex, normalize } from "../utils/estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type ControlFlow, ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { ExprTag, MemberKind, PropKind } from "../../sema/hir.ts";

/** The action that a visitor's `enter` requests: nothing, `this.skip()` or `this.break()`. */
export const enum Enter {
  Children,
  Skip,
  Break,
}

/**
 * `traverse`, for a visitor with an `enter`. It only descends into the nodes that the plugin's
 * visitors descend into: the statements below, a `SwitchCase` and a `ConditionalExpression`.
 */
export function traverse(node: Node, enter: (a: Node) => Enter): void {
  const worklist = pinned(new Vec<Node>(128));
  worklist.push(node);
  traverseAll(worklist, enter);
}

function traverseAll(worklist: Pinned<Vec<Node>>, enter: (a: Node) => Enter): void {
  while (worklist.length > 0) {
    const node = worklist.pop();
    switch (enter(node)) {
      case Enter.Children:
        break;
      case Enter.Skip:
        continue;
      default:
        return;
    }
    const first = worklist.length;
    switch (node.kind) {
      case NodeKind.Stmt: {
        const statement = node.value;
        const kind = statement.kind();
        switch (kind.kind) {
          case StmtKindTag.Block: {
            const body = kind.value;
            for (const stmt of body.each(Stmt)) worklist.push({ kind: NodeKind.Stmt, value: stmt });
            break;
          }
          case StmtKindTag.If: {
            const { test, yes } = kind;
            const no = kind.no;
            worklist.push({ kind: NodeKind.Expr, value: test });
            worklist.push({ kind: NodeKind.Stmt, value: yes });
            if (no !== null) worklist.push({ kind: NodeKind.Stmt, value: no });
            break;
          }
          case StmtKindTag.For: {
            const init = kind.init;
            const test = kind.test;
            const update = kind.update;
            const body = kind.body;
            if (init !== null) {
              const kind = init.kind();
              const node: Node =
                kind.kind === StmtKindTag.Expr ? { kind: NodeKind.Expr, value: kind.value } : { kind: NodeKind.Stmt, value: init };
              if (node !== null) worklist.push(node);
            }
            const all: Lasting<Expr[]> = test !== null ? [test] : [];
            const exprs: Lasting<Expr[]> = update !== null ? [update] : [];
            for (const item of all) worklist.push({ kind: NodeKind.Expr, value: item });
            for (const expr of exprs) worklist.push({ kind: NodeKind.Expr, value: expr });
            worklist.push({ kind: NodeKind.Stmt, value: body });
            break;
          }
          case StmtKindTag.While: {
            const { test, body } = kind;
            worklist.push({ kind: NodeKind.Expr, value: test });
            worklist.push({ kind: NodeKind.Stmt, value: body });
            break;
          }
          case StmtKindTag.Switch: {
            const { expr, cases } = kind;
            worklist.push({ kind: NodeKind.Expr, value: expr });
            for (const case2 of cases.each(Case)) worklist.push({ kind: NodeKind.Case, value: case2 });
            break;
          }
        }
        break;
      }
      case NodeKind.Case: {
        const case_ = node.value;
        const test = case_.test();
        if (test !== null) worklist.push({ kind: NodeKind.Expr, value: test });
        for (const stmt of case_.body().each(Stmt)) worklist.push({ kind: NodeKind.Stmt, value: stmt });
        break;
      }
      case NodeKind.Expr: {
        const kind = node.value.kind();
        if (kind.kind === ExprKindTag.Cond) {
          const { test, yes, no } = kind;
          worklist.push({ kind: NodeKind.Expr, value: test });
          worklist.push({ kind: NodeKind.Expr, value: yes });
          worklist.push({ kind: NodeKind.Expr, value: no });
        }
        break;
      }
    }
    if (first <= worklist.length) {
      const children = subarray(worklist.room, first, worklist.length);
      reversePart(children, 0, children.length);
    }
  }
}

function loopNodes(nodes: List<Stmt>): Stmt | null {
  outer: for (;;) {
    const iterator: Pinned<Iter<Stmt>> = nodes.iter();
    for (let node: Stmt | null = iterator.nextBack(Stmt); node !== null; node = iterator.nextBack(Stmt)) {
      const kind = node.kind();
      if (kind.kind === StmtKindTag.Return) return node;
      if (kind.kind === StmtKindTag.Switch) {
        const last = kind.cases.last(Case);
        if (last !== null) {
          nodes = last.body();
          continue outer;
        }
      }
    }
    return null;
  }
}

/**
 * `findReturnStatement`, for a function, a `Member` or a `Prop`. Scans the body backwards for a
 * `return`. A `switch` that's found first moves the search into its last case.
 */
export function findReturnStatement(node: Node): Stmt | null {
  const nodeNormalize = normalize(node);
  let func: Func | null;
  switch (nodeNormalize.kind) {
    case NodeKind.Func: {
      const nodeNormalizeFunc = nodeNormalize.value;
      func = isFunctionWithBody(nodeNormalizeFunc) ? nodeNormalizeFunc : null;
      break;
    }
    case NodeKind.Member: {
      const member = nodeNormalize.value;
      func = propertyFunc({ kind: PropertyKind.Member, value: member });
      break;
    }
    case NodeKind.Prop: {
      const prop = nodeNormalize.value;
      func = propertyFunc({ kind: PropertyKind.Prop, value: prop });
      break;
    }
    default:
      func = null;
  }
  if (func === null) return null;
  const nodes = func.bodyStatements();
  if (nodes === null) return null;
  return loopNodes(nodes);
}

/**
 * `traverseReturns`, for a `return` statement or a function. It only looks into blocks, `if`,
 * `for`, `while` and `switch`. A `MethodDefinition` has no `body`, so nothing is called for a
 * `Member`.
 */
export function traverseReturns(node: Node, onReturn: (a: Expr | null) => ControlFlow<true, true>): void {
  const nodeNormalize = normalize(node);
  if (nodeNormalize.kind === NodeKind.Stmt) {
    const statement = nodeNormalize.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Return) {
      const argument = kind.value;
      onReturn(argument);
    }
    return;
  }
  if (!(nodeNormalize.kind === NodeKind.Func && isFunctionWithBody(nodeNormalize.value))) return;
  const body = nodeNormalize.value.body();
  let statements: List<Stmt>;
  switch (body.kind) {
    case FnBodyKind.Expr:
      onReturn(body.value);
      return;
    case FnBodyKind.Block:
      statements = body.value;
      break;
    case FnBodyKind.None:
      return;
  }
  const iterator: Pinned<Iter<Stmt>> = statements.iter();
  const worklist = pinned(new Vec<Node>(128));
  for (let next: Stmt | null = iterator.nextBack(Stmt); next !== null; next = iterator.nextBack(Stmt)) {
    worklist.push({ kind: NodeKind.Stmt, value: next });
  }
  traverseAll(worklist, node => {
    if (node.kind === NodeKind.Stmt) {
      const statement = node.value;
      const kind = statement.kind();
      switch (kind.kind) {
        case StmtKindTag.Return: {
          const argument = kind.value;
          if (onReturn(argument).kind === ControlFlowKind.Continue) return Enter.Skip;
          return Enter.Break;
        }
        case StmtKindTag.Block:
        case StmtKindTag.If:
        case StmtKindTag.For:
        case StmtKindTag.While:
        case StmtKindTag.Switch:
          return Enter.Children;
        default:
          return Enter.Skip;
      }
    } else {
      if (node.kind === NodeKind.Case) return Enter.Children;
      return Enter.Skip;
    }
  });
}

/** `name` without a private name's `#`, which a `PrivateIdentifier`'s `name` doesn't include. */
function withoutHash(name: Bytes): Bytes {
  return stripPrefix(name, "#") ?? name;
}

/** `key.name`, for an `Identifier` (computed or not) and a `PrivateIdentifier`. */
export function nameOfKey(key: Key): Bytes | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident:
      return kind.value.bytes();
    case KeyKindTag.Private: {
      const name = kind.value;
      return withoutHash(name.bytes());
    }
    case KeyKindTag.Computed: {
      const ident = kind.value.asIdent();
      return ident !== null ? ident.bytes() : null;
    }
    default:
      return null;
  }
}

/** The result of `getPropertyNameNode`, and the `key` in `getKeyValue`. */
const enum NameNodeKind {
  Key,
  /** A constructor's `constructor` keyword, or the `b` in `a.b`. */
  Ident,
  /** The `b` in `a[b]`, or the `a` in `...a`. */
  Expr,
}
type NameNode =
  | { readonly kind: NameNodeKind.Key; readonly value: Key }
  | { readonly kind: NameNodeKind.Ident; readonly value: Ident }
  | { readonly kind: NameNodeKind.Expr; readonly value: Expr };

/** `node.key` */
function nameNodeKeyOf(node: Node): NameNode | null {
  switch (node.kind) {
    case NodeKind.Member: {
      const member = node.value;
      const keyword = member.constructorKeyword();
      if (keyword !== null) return { kind: NameNodeKind.Ident, value: keyword };
      const key = member.key();
      return key !== null ? { kind: NameNodeKind.Key, value: key } : null;
    }
    case NodeKind.Prop: {
      const prop = node.value;
      if (!prop.isJsxAttribute()) {
        const key = prop.key();
        return key !== null ? { kind: NameNodeKind.Key, value: key } : null;
      }
      break;
    }
    case NodeKind.PatProp: {
      const prop = node.value;
      const key = prop.key();
      return key !== null ? { kind: NameNodeKind.Key, value: key } : null;
    }
  }
  return null;
}

/** `getPropertyNameNode(node)` */
function nameNodeOf(node: Node): NameNode | null {
  if (node.kind === NodeKind.Expr) {
    const e = node.value;
    if (isMemberExpression(e)) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Dot) return { kind: NameNodeKind.Ident, value: kind.name };
      if (kind.kind === ExprKindTag.Index) return { kind: NameNodeKind.Expr, value: kind.index };
      return null;
    }
  }
  return nameNodeKeyOf(node);
}

function nameNodeSpan(self: NameNode, file: File): Span {
  switch (self.kind) {
    case NameNodeKind.Key:
      return self.value.innerSpan(file);
    case NameNodeKind.Ident:
      return self.value.span();
    case NameNodeKind.Expr:
      return self.value.span();
  }
}

/** `nameNode.name` */
function nameNodeName(self: NameNode): Bytes | null {
  switch (self.kind) {
    case NameNodeKind.Key: {
      const key = self.value;
      return nameOfKey(key);
    }
    case NameNodeKind.Ident: {
      const name = self.value;
      return !name.isString() ? withoutHash(name.bytes()) : null;
    }
    case NameNodeKind.Expr: {
      const ident = self.value.asIdent();
      return ident !== null ? ident.bytes() : null;
    }
  }
}

/** `key.type === "Identifier" ? key.name : key.value`, the latter as `String(value)`. */
function nameNodeNameOrValue(self: NameNode, file: File): Cow<Bytes, Pinned<Buf>> | null {
  let e: Expr;
  switch (self.kind) {
    case NameNodeKind.Key: {
      const key = self.value;
      const kind = key.kind;
      matched2: {
        let name: Name;
        arm: {
          switch (kind.kind) {
            case KeyKindTag.Ident:
              name = kind.value;
              break arm;
            case KeyKindTag.String:
              name = kind.value;
              break arm;
            case KeyKindTag.Number:
              name = kind.value;
              break arm;
            case KeyKindTag.ComputedNumber:
              name = kind.value;
              break arm;
            case KeyKindTag.ComputedString: {
              const name = kind.value;
              // A `TemplateLiteral` has no `value`.
              const isTemplate = startsWithText(slice(file, key.innerSpan(file)), "`");
              return !isTemplate ? { kind: CowKind.Borrowed, value: name.bytes() } : null;
            }
            case KeyKindTag.Private:
              return null;
            case KeyKindTag.Computed:
              e = kind.value;
              break matched2;
          }
          unreachable();
        }
        return { kind: CowKind.Borrowed, value: name.bytes() };
      }
      break;
    }
    case NameNodeKind.Ident: {
      const name = self.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case NameNodeKind.Expr:
      e = self.value;
      break;
  }
  const kind: ExprKind = e.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return { kind: CowKind.Borrowed, value: name.bytes() };
  }
  if (kind.kind === ExprKindTag.Template) return null;
  return getStaticStringValue(e);
}

/** The range of `getPropertyNameNode`'s result, for a `Member`, `Prop`, `PatProp`, `Dot` or `Index`. */
export function getPropertyNameNode(node: Node): Span | null {
  "use inline";
  const nameNode = nameNodeOf(node);
  if (nameNode === null) return null;
  return nameNodeSpan(nameNode, nodeFile(node));
}

/** `getPropertyName`. `None` where upstream has `""` or `undefined`. */
export function getPropertyName(node: Node): Bytes | null {
  "use inline";
  const nameNode = nameNodeOf(node);
  if (nameNode === null) return null;
  return nameNodeName(nameNode);
}

/** An element of `getComponentProperties`'s result. */
export const enum PropertyKind {
  Member,
  Prop,
}
export type Property =
  { readonly kind: PropertyKind.Member; readonly value: Member } | { readonly kind: PropertyKind.Prop; readonly value: Prop };

export function propertyNode(self: Property): Node {
  "use inline";
  if (self.kind === PropertyKind.Member) {
    return { kind: NodeKind.Member, value: self.value };
  }
  return { kind: NodeKind.Prop, value: self.value };
}

/** Also `None` for a constructor. See [`Member::constructor_keyword`]. */
export function propertyKey(self: Property): Key | null {
  if (self.kind === PropertyKind.Member) {
    return self.value.key();
  }
  return self.value.key();
}

/** `getPropertyName(property)` */
export function propertyName(self: Property): Bytes | null {
  return getPropertyName(propertyNode(self));
}

/** `property.value`. A class method's value isn't an expression, so it only has [`Self::func`]. */
export function propertyValue(self: Property): Expr | null {
  switch (self.kind) {
    case PropertyKind.Member:
      return self.value.init();
    case PropertyKind.Prop: {
      const it = self.value;
      if (it.kind() === PropKind.Spread || it.isJsxAttribute()) return null;
      return self.value.value();
    }
  }
}

/** `property.value`, if it's a `FunctionExpression` or an `ArrowFunctionExpression`. */
export function propertyFunc(self: Property): Func | null {
  let func: Func | null;
  if (self.kind === PropertyKind.Member) {
    const it = self.value;
    const kind = it.kind();
    if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) {
      func = it.func();
    } else {
      const init = it.init();
      func = init !== null ? init.asFn() : null;
    }
  } else {
    const expr = propertyValue(self);
    func = expr !== null ? expr.asFn() : null;
  }
  return func !== null && isFunctionWithBody(func) ? func : null;
}

/** `property.static` */
export function propertyIsStatic(self: Property): boolean {
  "use inline";
  if (self.kind === PropertyKind.Member) {
    const it = self.value;
    return it.kind() !== MemberKind.StaticBlock && it.isStatic();
  }
  return false;
}

/** `getComponentProperties`, for a class or an object literal. Empty for anything else. */
export function getComponentProperties(node: Node): Vec<Property> {
  const nodeNormalize = normalize(node);
  if (nodeNormalize.kind === NodeKind.Class) {
    const class_ = nodeNormalize.value;
    const all = pinned(new Vec<Property>(128));
    for (const member of class_.members().each(Member)) {
      all.push({ kind: PropertyKind.Member, value: member });
    }
    return all.moved();
  }
  if (nodeNormalize.kind === NodeKind.Expr) {
    const e = nodeNormalize.value;
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      if (!e.isAssignmentTarget()) {
        const all = pinned(new Vec<Property>(128));
        for (const property of properties.each(Prop)) {
          all.push({ kind: PropertyKind.Prop, value: property });
        }
        return all.moved();
      }
    }
    return new Vec<Property>(128);
  }
  return new Vec<Property>(128);
}

/**
 * `token.value` of a `JSXText`. espree decodes `&nbsp;` and the like in the text between tags,
 * typescript-estree keeps the raw text.
 */
function valueOfJsxText(file: File, token: TokensToken): Cow<Bytes, Pinned<Buf>> {
  const isDecoded = containsChar(token.text(), ch("&")) && file.isJs && !usesTypescriptParser(file);
  const node = isDecoded ? getNodeByRangeIndex(file, token.raw.start) : null;
  const decoded = node !== null && node.kind === NodeKind.Expr ? node.value.jsxTextValue() : null;
  return decoded ?? { kind: CowKind.Borrowed, value: token.text() };
}

/**
 * `getFirstNodeInLine`. Returns the token before `node`, skipping JSX text whose last line is
 * blank. `None` if there's no such token, where upstream throws.
 */
export function getFirstNodeInLine(file: File, node: Span): TokensToken | null {
  const iterator = pinned(tokensBefore(file, node));
  let found: TokensToken | null = null;
  for (let token = iterator.next(); token !== null; token = iterator.next()) {
    let holds: boolean;
    if (token.raw.kind !== TokenKind.JsxText) {
      holds = true;
    } else {
      const cow = valueOfJsxText(file, token);
      const lastIndex = immutableLastIndexOfChar(cowDeref_U8s(cow), 10);
      const lastLine = lastIndex !== null ? lastIndex + 1 : 0;
      const all = cowDeref_U8s(cow);
      holds = !isAllJsWhitespace(lastLine <= all.length ? cut(all, lastLine) : NOTHING);
    }
    if (holds) {
      found = token;
      break;
    }
  }
  return found;
}

export function isNodeFirstInLine(file: File, node: Span): boolean {
  "use inline";
  const firstNodeInLine = getFirstNodeInLine(file, node);
  return firstNodeInLine === null || lineOf(file, node.start) !== lineOf(file, firstNodeInLine.raw.end);
}

export function inConstructor(node: Node): boolean {
  const iterator = pinned(nodeScope(node).chain());
  let found: boolean = false;
  for (let iteratorScope = iterator.iteratorNext(); iteratorScope !== null; iteratorScope = iterator.iteratorNext()) {
    const node = iteratorScope.node();
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      const owner = func.owner();
      if (owner.kind === NodeKind.Member && owner.value.isConstructor()) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/**
 * `getKeyValue`, for a `Member`, a `Prop` or a `PatProp`. A value that isn't a string is returned
 * as `String(value)`. Upstream's callers treat the keys `0` and `0n` as missing.
 */
export function getKeyValue(node: Node): Cow<Bytes, Pinned<Buf>> | null {
  if (node.kind === NodeKind.PatProp) {
    const prop = node.value;
    if (prop.isRest()) {
      const ident = prop.value().asIdent();
      if (ident === null) return null;
      return { kind: CowKind.Borrowed, value: ident.bytes() };
    }
  }
  const key = nameNodeKeyOf(node);
  let nameNode: NameNode | null;
  if (key !== null) {
    nameNode = key;
  } else {
    const expr = node.kind === NodeKind.Prop && node.value.kind() === PropKind.Spread ? node.value.value() : null;
    nameNode = expr !== null ? { kind: NameNodeKind.Expr, value: expr } : null;
  }
  if (nameNode === null) return null;
  return nameNodeNameOrValue(nameNode, nodeFile(node));
}

/** `isAssignmentLHS` */
export function isAssignmentLhs(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (parent2.tag() === ExprTag.Assign && parent2.left()?.eq2(e) === true && !e.isChainRoot() && !parent2.isAssignmentTarget())
      return true;
  }
  return false;
}

/** `unwrapTSAsExpression`. Unwraps one `as`, but not a `<T>e`. */
export function unwrapTsAsExpression(e: Expr): Expr {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.As) {
    const expr = kind.expr;
    if (!e.isAngleBracketAssertion()) return expr;
  }
  if (kind.kind === ExprKindTag.AsConst) {
    const expr = kind.value;
    if (!e.isAngleBracketAssertion()) return expr;
  }
  return e;
}
