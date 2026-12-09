"use on demand";
"use among threads";
import { charIn, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiDigit, isAsciiUpper } from "../../../rust/bytes.ts";
import { isAsciiCode } from "../../../rust/formatting.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { isAlphanumericChar, isUppercaseChar } from "../../../rust/texts.ts";
import { searchBy, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1 } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { wtf8FirstCodepoint } from "../../bun-core/string/immutable/wtf8-text.ts";
import { type Func, type Import, type Key, type Member, Modifier, type Prop } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Jsx } from "../ast/expr.ts";
import { type List, endOfTokenBefore } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { nodeAncestors, nodeEq, nodeParent } from "../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { Global } from "../language.ts";
import type { File } from "../runner.ts";
import { type Declaration, DeclarationTag, type SemanticSymbol, newDeclaration, variables } from "../semantic/index.ts";
import { mentionsBit } from "../source.ts";
import type { Span } from "../span.ts";
import { bitOfName } from "../../model/lint/source.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { ExprTag, FLAGS_ACCESSOR, FnKind, MemberKind, PropKind, UnOp, VarKind } from "../../sema/hir.ts";

const GET_PRECEDENCE_WITHOUT_PARENTHESES_TABLE: Inline<Bytes, 26> = new Uint8Array([
  15, 15, 16, 16, 16, 17, 14, 14, 14, 11, 9, 10, 13, 13, 13, 13, 12, 12, 12, 12, 13, 13, 8, 7, 6, 1,
]);

/**
 * `Expression.getInnerExpression`: strips `as T`, `satisfies T`, `!`, a leading `<T>` and a trailing `<T>`. It
 * doesn't look inside a `ChainExpression`, so `a?.b!` is returned unchanged.
 */
export function getInnerExpression(e: Expr): Expr {
  "use inline";
  if (isTypeWrapper(e)) return withoutTypeWrappers(e);
  return e;
}

function isTypeWrapper(e: Expr): boolean {
  "use inline";
  switch (e.tag()) {
    case ExprTag.As:
    case ExprTag.AsConst:
    case ExprTag.Satisfies:
    case ExprTag.NonNull:
    case ExprTag.Instantiation:
      return true;
    default:
      return false;
  }
}

function withoutTypeWrappers(e: Expr): Expr {
  "use noinline";
  let at = e;
  while (isTypeWrapper(at) && !at.isChainRoot()) {
    const operand = at.operand();
    if (operand === null) break;
    at = operand;
  }
  return at;
}

/** `e.getInnerExpression()`, if that isn't a `ChainExpression`. */
export function getInnerExpressionUnlessChain(e: Expr): Expr | null {
  "use inline";
  const innerExpression = getInnerExpression(e);
  return !innerExpression.isChainRoot() ? innerExpression : null;
}

/** True if `e` is neither parenthesized nor a whole optional chain. */
function isPlain(e: Expr): boolean {
  "use inline";
  return !e.isParenthesized() && !e.isChainRoot();
}

/**
 * Returns `e` if oxlint sees the same node kind that we do, which means it's neither parenthesized nor a whole
 * optional chain.
 */
export function plain(e: Expr): Expr | null {
  return isPlain(e) ? e : null;
}

/**
 * `e`'s parent in oxc's tree, if it's also a node in ours. `null` if it's a `ParenthesizedExpression` or a
 * `ChainExpression`.
 */
export function parentNode(e: Expr): Node | null {
  "use inline";
  return isPlain(e) ? e.parent() : null;
}

/**
 * `Expression.asMemberExpression`: `e` if it's a `Dot` or an `Index`, and neither parenthesized nor a whole
 * optional chain.
 */
export function asMemberExpression(e: Expr): Expr | null {
  "use inline";
  const tag = e.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && isPlain(e) ? e : null;
}

/** `Expression.isNullOrUndefined` */
export function isNullOrUndefined(e: Expr): boolean {
  return !e.isParenthesized() && (e.tag() === ExprTag.Null || e.isIdent("undefined") || e.unaryOp() === UnOp.Void);
}

/** `Expression.CallExpression` */
export function asCallExpression(e: Expr): Call | null {
  const call = e.asCall();
  return call !== null && isPlain(e) ? call : null;
}

/** `Expression.FunctionExpression` or `Expression.ArrowFunctionExpression` */
export function asFunctionExpression(e: Expr): Func | null {
  const fn = e.asFn();
  return fn !== null && !e.isParenthesized() ? fn : null;
}

/** `Expression.ObjectExpression`: the properties, if `e` is an object literal that isn't parenthesized. */
export function asObjectExpression(e: Expr): List<Prop> | null {
  const object2 = e.asObject();
  return object2 !== null && !e.isParenthesized() ? object2 : null;
}

/** `Expression.isSpecificId` */
export function isSpecificId(e: Expr, name: string): boolean {
  "use inline";
  return getInnerExpression(e).isIdent(name);
}

/** The value of a string, or of a template without substitutions. */
export function staticString(e: Expr): Name | null {
  const value = e.asString();
  if (value !== null) return value;
  const template = e.asTemplate();
  if (template === null) return null;
  return template.asStatic();
}

/** `Expression.getMemberExpr`: `e` if it's a `Dot` or an `Index`, optional or not. */
export function getMemberExpr(e: Expr): Expr | null {
  "use inline";
  const it = getInnerExpression(e);
  const tag = it.tag();
  return tag === ExprTag.Dot || tag === ExprTag.Index ? it : null;
}

/** The `"b"` in `a["b"]` or the `` `b` `` in `` a`b` ``, and its value. */
function staticIndex(member: Expr): [Expr, Name] | null {
  const index = member.index();
  if (!(index !== null && !index.isParenthesized())) return null;
  const name = staticString(index);
  if (name === null) return null;
  return [index, name];
}

/** `MemberExpression.staticPropertyInfo`: the property name's span and the name. `null` for `a.#b`. */
export function staticPropertyInfo(member: Expr): [Span, Name] | null {
  const name = member.memberName();
  if (name !== null) return !member.isPrivateMember() ? [name.span(), name.name] : null;
  const index = staticIndex(member);
  return index !== null ? [index[0].span(), index[1]] : null;
}

/** `MemberExpression.staticPropertyName` */
export function staticPropertyName(member: Expr): Name | null {
  "use inline";
  const name = member.memberName();
  if (name !== null) return !member.isPrivateMember() ? name.name : null;
  const index = staticIndex(member);
  return index !== null ? index[1] : null;
}

/**
 * The full `MemberExpression.staticPropertyName`, where the name of `a[/b/]` is `/b/`. Use it where names are
 * compared with each other.
 */
export function staticPropertyNameOrRegex(member: Expr): Bytes | null {
  const it = member.index();
  if (it !== null && it.tag() === ExprTag.Regex && !it.isParenthesized()) return it.text();
  const propertyName = staticPropertyName(member);
  return propertyName !== null ? propertyName.bytes() : null;
}

/** `CallExpression.calleeName`: the `a` in `a()`, `b.a()` and `b["a"]()` */
export function calleeName(call: Call): Name | null {
  const callee = call.callee();
  const name = callee.asIdent();
  if (name !== null) return !callee.isParenthesized() ? name : null;
  const member = asMemberExpression(callee);
  return member !== null ? staticPropertyName(member) : null;
}

/** `MemberExpression.isComputed` */
export function isComputed(member: Expr): boolean {
  return member.tag() === ExprTag.Index;
}

function hasArgCount(call: Call, minArgCount: usize | null, maxArgCount: usize | null): boolean {
  const count = call.args().getLen(Expr);
  return (minArgCount === null || count >= minArgCount) && (maxArgCount === null || count <= maxArgCount);
}

/** `objects` lists the identifiers the method may be called on. `null` allows any object. */
export function isMethodCall(
  call: Call,
  objects: Lasting<string[]> | null,
  methods: Lasting<string[]> | null,
  minArgCount: usize | null,
  maxArgCount: usize | null,
): boolean {
  "use inline";
  return hasArgCount(call, minArgCount, maxArgCount) && callsMethodOf(call, objects, methods);
}

function callsMethodOf(call: Call, objects: Lasting<string[]> | null, methods: Lasting<string[]> | null): boolean {
  "use noinline";
  const member = getMemberExpr(call.callee());
  return member !== null && isMethodOf(member, objects, methods);
}

/** True if `member`, a `Dot` or an `Index`, accesses one of `methods` on one of `objects`. */
function isMethodOf(member: Expr, objects: Lasting<string[]> | null, methods: Lasting<string[]> | null): boolean {
  let holds: boolean;
  if (objects !== null) {
    const memberObject = member.object();
    const expr = memberObject !== null ? getInnerExpression(memberObject) : null;
    const name = expr !== null ? expr.asIdent() : null;
    holds = name !== null && name.isAny(objects);
  } else {
    holds = true;
  }
  return holds && (methods === null || staticPropertyName(member)?.isAny(methods) === true);
}

/** `newExpr` must come from a `New` expression. */
export function isNewExpression(newExpr: Call, names: Lasting<string[]>, minArgCount: usize | null, maxArgCount: usize | null): boolean {
  if (!hasArgCount(newExpr, minArgCount, maxArgCount)) return false;
  const ident = newExpr.callee().asIdent();
  return ident !== null && ident.isAny(names);
}

/** The called method's name span and name. */
export function callExprMethodCalleeInfo(call: Call): [Span, Name] | null {
  const callee = getInnerExpression(call.callee());
  // A `ChainExpression` isn't a member expression.
  if (callee.isChainRoot()) return null;
  return staticPropertyInfo(callee);
}

/** `IdentifierReference.isGlobalReference`: an identifier that nothing in the file declares. */
export function isGlobalReference(e: Expr): boolean {
  "use inline";
  return e.tag() === ExprTag.Ident && symbolOf(e) === null;
}

/**
 * The variable that `ident`, an identifier in value position, refers to. In oxc that's never a type-only declaration:
 * an interface, a type alias or an `import type` binding.
 */
export function symbolOf(ident: Expr): SemanticSymbol | null {
  const identSymbol = ident.symbol();
  if (identSymbol !== null) {
    const file = identSymbol.file;
    const variable = identSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const identSymbolFile = identSymbol.file;
    const identSymbolVariable = identSymbol.variable();
    const decls: Lasting<Decl[]> = identSymbolVariable !== null ? variables(identSymbolFile).declarationsOf(identSymbolVariable) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(identSymbolFile, decl);
      break;
    }
    let holds: boolean;
    if (found !== null && (found.kind === DeclarationTag.ImportDefault || found.kind === DeclarationTag.ImportNamespace)) {
      holds = found.value.isTypeOnly();
    } else if (found !== null && found.kind === DeclarationTag.ImportSpec) {
      const specifier = found.value;
      holds = specifier.isTypeOnly() || specifier.import().isTypeOnly();
    } else {
      holds = !identSymbol.isValueVariable();
    }
    return !holds ? identSymbol : null;
  }
  return null;
}

/** `Expression.isGlobalReferenceName`. A parenthesized identifier doesn't count as an identifier in oxc. */
export function isGlobalReferenceName(e: Expr, name: string): boolean {
  "use inline";
  return e.isIdent(name) && !e.isParenthesized() && symbolOf(e) === null;
}

/** `ctx.globals().get(name)`: the config's setting for a global variable. */
function configuredGlobal(file: File, name: Bytes): Global | null {
  const globals = file.language.globals;
  const result = searchBy(globals.all(), it => orderOfBytes(it[0], name));
  const bytes = !(result instanceof ThrownUsize) ? (result < globals.length ? globals.room[result] : null) : null;
  return bytes !== null ? bytes[1] : null;
}

/** `ctx.globals().get(name) == Some(GlobalValue::Off)`: the config turns this global variable off. */
export function isGlobalTurnedOff(file: File, name: string): boolean {
  "use inline";
  return configuredGlobal(file, bytesNear(name)) === Global.Off;
}

/**
 * `ctx.globals().isEnabled(name)`: the config's `globals` has a variable with that name. Globals defined by an `env`
 * don't count.
 */
export function isEnabledGlobal(file: File, name: Bytes): boolean {
  return file.language.isEnabledOwnGlobal(name);
}

/** `LintContext.isReferenceToGlobalVariable`: nothing in the file declares it, and the config doesn't turn it off. */
export function isReferenceToGlobalVariable(ident: Expr): boolean {
  if (!isGlobalReference(ident)) return false;
  const ident2 = ident.asIdent();
  return (ident2 !== null ? configuredGlobal(ident.file, ident2.bytes()) : null) !== Global.Off;
}

/** The first declaration of the variable that the identifier `ident` refers to. */
export function getDeclarationOfVariable(ident: Expr): Declaration | null {
  const identSymbolOf = symbolOf(ident);
  if (identSymbolOf === null) return null;
  const file = identSymbolOf.file;
  const variable = identSymbolOf.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolOf2 = symbolOf(ident);
  if (symbolOf2 === null) return null;
  const file2 = symbolOf2.file;
  const variable2 = symbolOf2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(file2, decl);
    break;
  }
  return found;
}

/** The initializer of the `const` that the identifier `ident` refers to. */
export function getConstVariableInitializer(ident: Expr): Expr | null {
  const declarationOfVariable = getDeclarationOfVariable(ident);
  if (declarationOfVariable === null) return null;
  if (declarationOfVariable.kind !== DeclarationTag.Var) return null;
  const pat = declarationOfVariable.value;
  const parent = pat.parent();
  if (parent.kind !== NodeKind.VarDecl) return null;
  const declarator = parent.value;
  const init = declarator.init();
  return init !== null && declarator.varKind() === VarKind.Const ? init : null;
}

/**
 * True if `e` is the expression of a decorator `@e` on a class, a class member or a parameter. Decorators come before
 * everything else in their parent.
 */
export function isDecoratorExpression(e: Expr): boolean {
  const parent = e.parent();
  let modifiers: List<Modifier>;
  switch (parent.kind) {
    case NodeKind.Class:
      modifiers = parent.value.modifiers();
      break;
    case NodeKind.Member:
      modifiers = parent.value.modifiers();
      break;
    case NodeKind.Param:
      modifiers = parent.value.modifiers();
      break;
    default:
      return false;
  }
  const modifier = modifiers.last(Modifier);
  return modifier !== null && e.span().start < modifier.span().end;
}

/**
 * If `parent` creates the `oxc_semantic` scope that its child `child` is in, returns the node that owns the scope.
 * Every block and every `for` creates one. Use it to walk up to the innermost scope around a node.
 */
export function scopeOwner(child: Node, parent: Node): Node | null {
  switch (parent.kind) {
    case NodeKind.Func:
      return parent;
    case NodeKind.Case:
      // All cases of a `switch` share one scope. The discriminant is outside it.
      return nodeParent(parent);
    case NodeKind.Class:
      return !(child.kind === NodeKind.Expr && isDecoratorExpression(child.value)) ? parent : null;
    case NodeKind.Stmt: {
      const statement = parent.value;
      switch (statement.tag()) {
        case StmtTag.For:
        case StmtTag.ForIn:
        case StmtTag.ForOf:
        case StmtTag.Module:
        case StmtTag.Enum:
          return parent;
        case StmtTag.Block: {
          const kind = statement.kind();
          if (kind.kind === StmtKindTag.With) return !nodeEq({ kind: NodeKind.Expr, value: kind.object }, child) ? parent : null;
          return parent;
        }
        default:
          return null;
      }
      break;
    }
    default:
      return null;
  }
}

/**
 * True if the identifier `ident` refers to the binding of `import { imported_name } from "module_name"`, whatever its
 * local name.
 */
export function isImportSymbol(ident: Expr, moduleName: string, importedName: string): boolean {
  const declarationOfVariable = getDeclarationOfVariable(ident);
  if (declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.ImportSpec) {
    const specifier = declarationOfVariable.value;
    if (specifier.import().spec().is(moduleName) && specifier.imported().name.is(importedName)) return true;
  }
  return false;
}

/** True if the identifier `ident` refers to anything imported from `moduleName`: a named, default or namespace import. */
export function isImportFromModule(ident: Expr, moduleName: string): boolean {
  if (!mentionsBit(ident.file, bitOfName(moduleName))) return false;
  const declarationOfVariable = getDeclarationOfVariable(ident);
  let import_: Import;
  if (
    declarationOfVariable !== null &&
    (declarationOfVariable.kind === DeclarationTag.ImportDefault || declarationOfVariable.kind === DeclarationTag.ImportNamespace)
  ) {
    import_ = declarationOfVariable.value;
  } else if (declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.ImportSpec) {
    import_ = declarationOfVariable.value.import();
  } else {
    return false;
  }
  return import_.spec().is(moduleName);
}

/**
 * `PropertyKey.staticName`, for comparing with a property name. Returns the name of `a`, `"a"`, `["a"]` and `` `a`
 * ``, but not of `#a`.
 */
export function staticName(key: Key): Name | null {
  "use inline";
  const name = key.getName();
  return name !== null && !key.isPrivate() ? name : null;
}

/** `AstKind.ObjectProperty` */
export function asObjectProperty(node: Node): Prop | null {
  if (node.kind === NodeKind.Prop) {
    const prop = node.value;
    if (prop.kind() !== PropKind.Spread && !prop.isJsxAttribute()) return prop;
  }
  return null;
}

/** `AstKind.MethodDefinition` */
export function asMethodDefinition(node: Node): Member | null {
  if (node.kind === NodeKind.Member) {
    const member = node.value;
    const kind = member.kind();
    if (
      (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) &&
      !member.isSignature()
    )
      return member;
  }
  return null;
}

/** `AstKind.PropertyDefinition` */
export function asPropertyDefinition(node: Node): Member | null {
  if (node.kind === NodeKind.Member) {
    const member = node.value;
    if (member.kind() === MemberKind.Property && !member.isSignature() && (member.flags() & FLAGS_ACCESSOR) === 0) return member;
  }
  return null;
}

/** `AstKind.Function` or `AstKind.ArrowFunctionExpression` */
export function asFunction(node: Node): Func | null {
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    switch (func.kind()) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor: {
        const owner = func.owner();
        if (!(owner.kind === NodeKind.Member && owner.value.isSignature())) return func;
        break;
      }
    }
  }
  return null;
}

/** `JSXElementName::getIdentifierName`: the name of `<a>`, `<A>` and `<a-b>`. Not of `<a.b>`, `<a:b>` and `<this>`. */
export function getIdentifierName(jsx: Jsx): Name | null {
  const tag = jsx.tag();
  if (tag === null) return null;
  const kind = tag.kind();
  if (kind.kind === ExprKindTag.Ident) return kind.value;
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    return !containsChar(name.bytes(), ch(":")) ? name : null;
  }
  return null;
}

/** True if the name starts with an ASCII capital letter. */
export function isReactComponentName(name: Bytes): boolean {
  return name.length > 0 && isAsciiUpper(name[0]);
}

/** True for `use`, or `use` followed by a capital letter or a digit. */
function isReactHookName(name: Bytes): boolean {
  const rest = stripPrefix(name, "use");
  if (rest !== null) {
    if (rest.length === 0) return true;
    if (rest.length > 0) {
      const first = rest[0];
      if (isAsciiCode(first)) return isAsciiUpper(first) || isAsciiDigit(first);
    }
    const wtf8FirstCodepoint2 = wtf8FirstCodepoint(rest);
    const x = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
    return x !== null && isUppercaseChar(x);
  }
  return false;
}

/** `useState`, `React.useState` */
export function isReactHook(expr: Expr): boolean {
  if (expr.isParenthesized() || expr.isChainRoot()) return false;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    if (!(isReactHookName(kind.name.bytes()) && !obj.isParenthesized())) return false;
    const ident = obj.asIdent();
    return ident !== null && isReactComponentName(ident.bytes());
  }
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return isReactHookName(name.bytes());
  }
  return false;
}

/**
 * True if replacing `node` with text that starts with `[`, `(`, `/`, `+`, `-` or a backtick would continue the
 * previous statement.
 */
export function couldBeAsiHazard(node: Expr): boolean {
  const start = node.span().start;
  let statement: Stmt | null = null;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Stmt) {
      const stmt = ancestor.value;
      if (stmt.tag() === StmtTag.Expr) {
        statement = stmt;
        break;
      }
    }
    if (ancestor.kind === NodeKind.Expr && ancestor.value.outerSpan().start === start) {
      // Expressions that can start with the node.
      switch (ancestor.value.tag()) {
        case ExprTag.Call:
        case ExprTag.Index:
        case ExprTag.Dot:
        case ExprTag.TaggedTemplate:
        case ExprTag.Binary:
        case ExprTag.Assign:
        case ExprTag.Cond:
        case ExprTag.Await:
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          break;
        default:
          return false;
      }
    } else {
      return false;
    }
  }
  if (!(statement !== null && statement.spannedSpan().start === start && start !== 0)) return false;
  const parent = statement.parent();
  let isBody: boolean;
  done: {
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      switch (parent2.kind().kind) {
        case StmtKindTag.If:
        case StmtKindTag.While:
        case StmtKindTag.DoWhile:
        case StmtKindTag.For:
        case StmtKindTag.ForIn:
        case StmtKindTag.ForOf:
        case StmtKindTag.With:
        case StmtKindTag.Labeled:
          isBody = true;
          break done;
      }
    }
    isBody = false;
  }
  // The body of one of these follows a `)` or a keyword.
  if (isBody) return false;
  const file = node.file;
  const to = endOfTokenBefore(file, start);
  const before = to <= file.hir.text.length ? cut(file.hir.text, 0, to) : NOTHING;
  const count = Math.min(before.length, 3);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    if ((before[before.length - 1 - i] & 192) !== 128) break;
    count2++;
  }
  const from = Math.max(before.length - (count2 + 1), 0);
  const last = from <= before.length ? cut(before, from) : NOTHING;
  if (!isUtf8(last)) return false;
  const it = latin1(last);
  let last2: u32 | null = null;
  for (let next: usize = 0; next < it.length;) {
    const char = charIn(it, next);
    next = next + char[1];
    last2 = char[0];
    break;
  }
  if (last2 === null) return false;
  let holds: boolean;
  switch (last2) {
    case 41:
    case 93:
    case 125:
    case 34:
    case 39:
    case 96:
    case 43:
    case 45:
    case 47:
    case 46:
    case 95:
    case 36:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || isAlphanumericChar(last2);
}

/** `oxc_syntax::precedence::Precedence.Member`, as a number. */
export const PRECEDENCE_MEMBER: u8 = 22;

/** `Precedence.Exponentiation` */
export const PRECEDENCE_EXPONENTIATION: u8 = 17;

/**
 * `getPrecedence` in `utils/unicorn.rs`, with the numbers of `oxc_syntax::precedence::Precedence`. `null` means it
 * never needs parentheses, which includes a parenthesized expression and a whole optional chain.
 */
export function getPrecedence(expr: Expr): u8 | null {
  "use inline";
  const precedenceWithoutParentheses = getPrecedenceWithoutParentheses(expr);
  return precedenceWithoutParentheses !== null && !expr.isParenthesized() ? precedenceWithoutParentheses : null;
}

/** `getPrecedence(expr.withoutParentheses())` */
export function getPrecedenceWithoutParentheses(expr: Expr): u8 | null {
  if (expr.isChainRoot()) return null;
  const kind = expr.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary:
      if (kind.left.tag() === ExprTag.PrivateIdentifier) return null;
      return GET_PRECEDENCE_WITHOUT_PARENTHESES_TABLE[kind.op];
    case ExprKindTag.Yield:
      return 3;
    case ExprKindTag.Assign:
      return 4;
    case ExprKindTag.Cond:
      return 5;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return 19;
      return 18;
    case ExprKindTag.Await:
      return 18;
    case ExprKindTag.New:
    case ExprKindTag.Call:
      return 21;
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return PRECEDENCE_MEMBER;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
    case ExprKindTag.Satisfies:
      return 0;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) return 0;
      break;
    }
  }
  return null;
}
