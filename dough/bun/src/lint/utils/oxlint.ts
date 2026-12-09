"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsJsLineBreak, trimUnicodeWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { type Func, type Key, KeyKindTag, type Member, Modifier, type Module, ModuleNameKind, type Prop } from "../ast/decl.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, body, endOfTokenBefore, slice } from "../ast/index.ts";
import { nodeAsFunc } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { type LanguageOptions, SourceType } from "../language.ts";
import { type File, groupedExpr } from "../runner.ts";
import { DeclarationTag, type Scope, ScopeKind, type SemanticSymbol, newDeclaration, variables } from "../semantic/index.ts";
import { Span } from "../span.ts";
import { skipTrivia, tokenLen } from "../tokens/index.ts";
import { AncestorMemo } from "./ancestor-memo.ts";
import { isGlobalReference } from "./ast-utils.ts";
import type { Decl } from "../../sema/bind/index.ts";
import {
  ExprTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FnKind,
  MemberKind,
  PropKind,
  VarKind,
} from "../../sema/hir.ts";

/**
 * In a file that can be a script or a module, an `await` outside any function makes the file a module if what follows
 * can only be its operand.
 */
function isUnambiguousAwait(e: Expr, inFunction: Pinned<AncestorMemo<true>>): boolean {
  const file = e.file;
  const after = (e.span().start + 5) >>> 0;
  const next = skipTrivia(file.hir.text, after);
  const rest = next <= file.hir.text.length ? cut(file.hir.text, next) : NOTHING;
  let startsOperand: boolean;
  if (rest.length > 0 && (rest[0] === ch('"') || rest[0] === ch("'") || (rest[0] >= ch("0") && rest[0] <= ch("9")))) {
    startsOperand = true;
  } else if (
    rest.length > 0 &&
    ((rest[0] >= ch("a") && rest[0] <= ch("z")) ||
      (rest[0] >= ch("A") && rest[0] <= ch("Z")) ||
      rest[0] === ch("_") ||
      rest[0] === ch("$") ||
      rest[0] === ch("\\") ||
      rest[0] >= 128)
  ) {
    const to = tokenLen(rest);
    startsOperand = !(
      to <= rest.length &&
      (isText(cut(rest, 0, to), "of") ||
        isText(cut(rest, 0, to), "using") ||
        isText(cut(rest, 0, to), "in") ||
        isText(cut(rest, 0, to), "instanceof"))
    );
  } else {
    startsOperand = false;
  }
  return (
    startsOperand &&
    !containsJsLineBreak(slice(file, Span.new(after, next))) &&
    inFunction.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null => {
      return nodeAsFunc(parent) !== null || null;
    }) === null
  );
}

/**
 * tsgolint's `rule.ListenerOnAllowPattern`: true if the `patternVisitor` of `visitLintNodes` reaches this array or
 * object. It starts at the left of a `=` and descends through elements, property values and spreads. It doesn't reach
 * the left of a default in a pattern or the head of a `for`.
 */
export function isVisitedAsPattern(node: Expr): boolean {
  let at = node;
  let allowsPattern: boolean = false;
  for (;;) {
    if (at.isParenthesized()) return allowsPattern;
    const parent = at.parent();
    let expr: Expr;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const assign = parent2.asAssign();
      if (assign !== null && assign[0] === null && assign[1].eq2(at)) {
        // The left side of an assignment that's itself in a pattern is visited as an expression.
        allowsPattern = !allowsPattern;
        expr = parent2;
      } else {
        if (assign !== null) return allowsPattern;
        const tag = parent2.tag();
        if (!(tag === ExprTag.Array || tag === ExprTag.Spread)) return allowsPattern;
        expr = parent2;
      }
    } else {
      done2: {
        if (parent.kind === NodeKind.Prop) {
          const property = parent.value;
          if (property.value()?.eq2(at) === true) {
            const kind = property.kind();
            if ((kind === PropKind.Init || kind === PropKind.Spread) && !property.isJsxAttribute()) {
              const parent = property.parent();
              if (parent.kind === NodeKind.Expr) expr = parent.value;
              else return allowsPattern;
              break done2;
            }
          }
        }
        return allowsPattern;
      }
    }
    at = expr;
  }
}

/** True if the file's name allows both a script and a module. The scripts in `.vue` and `.svelte` files are modules. */
export function canBeScriptOrModule(file: File): boolean {
  const path = file.path;
  return !(
    (path.length >= 4 &&
      path[path.length - 4] === ch(".") &&
      (path[path.length - 3] === ch("m") || path[path.length - 3] === ch("c")) &&
      (path[path.length - 2] === ch("j") || path[path.length - 2] === ch("t")) &&
      path[path.length - 1] === ch("s")) ||
    (path.length >= 4 &&
      path[path.length - 4] === ch(".") &&
      path[path.length - 3] === ch("v") &&
      path[path.length - 2] === ch("u") &&
      path[path.length - 1] === ch("e")) ||
    (path.length >= 7 &&
      path[path.length - 7] === ch(".") &&
      path[path.length - 6] === ch("s") &&
      path[path.length - 5] === ch("v") &&
      path[path.length - 4] === ch("e") &&
      path[path.length - 3] === ch("l") &&
      path[path.length - 2] === ch("t") &&
      path[path.length - 1] === ch("e"))
  );
}

/**
 * True if oxc treats the file as a script, where the `await` in an `await (a)` outside any function is a function's
 * name.
 */
export function isScript(file: File): boolean {
  "use inline";
  return canBeScriptOrModule(file) && !hasModuleSyntax(file);
}

/** `ModuleRecord.hasModuleSyntax` */
export function hasModuleSyntax(file: File): boolean {
  const inFunction = pinned(AncestorMemo.default<true>());
  let found: boolean = false;
  for (const stmt of body(file).each(Stmt)) {
    const tag = stmt.tag();
    let holds: boolean;
    switch (tag) {
      case StmtTag.Import:
      case StmtTag.ExportNamed:
      case StmtTag.ExportStar:
      case StmtTag.ExportDefault:
      case StmtTag.ExportAssign:
      case StmtTag.ExportAsNamespace:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds || stmt.isExported()) {
      found = true;
      break;
    }
  }
  if (found || file.hasExprs([ExprTag.ImportMeta])) return true;
  let holds: boolean = file.hasExprs([ExprTag.Await]) && canBeScriptOrModule(file);
  if (holds) {
    holds = file.exprsOf(ExprTag.Await).some(x => {
      const it = groupedExpr(file, x);
      return isUnambiguousAwait(it, inFunction);
    });
  }
  if (holds) return true;
  if (!canBeScriptOrModule(file)) return false;
  const all = file.stmtsOf(StmtTag.Var);
  let holds2: boolean = false;
  for (const item of all) {
    const stmt = Stmt.fromRaw(file, item);
    const declarations = stmt.asVar();
    if (declarations === null) continue;
    const varDecl = declarations.first(VarDecl);
    if (!(varDecl !== null && varDecl.varKind() === VarKind.AwaitUsing)) continue;
    if (
      inFunction.find({ kind: NodeKind.Stmt, value: stmt }, (given: Node, parent: Node): true | null => {
        return nodeAsFunc(parent) !== null || null;
      }) === null
    ) {
      holds2 = true;
      break;
    }
  }
  return holds2;
}

/**
 * `ctx.sourceType()`: what oxc treats the file as. `.mjs` and `.mts` are modules, and so are the scripts in `.vue`
 * and `.svelte` files. `.cjs` and `.cts` are CommonJS. Any other file is a module if it has an `import` or an
 * `export`, otherwise a script. `File.language` doesn't tell: with an oxlint configuration every file gets a
 * module's scopes, which is what oxc's scopes look like for any file. Few oxlint rules need this.
 */
export function sourceType(file: File): SourceType {
  if (file.lazy.oxcSourceType === null) {
    const path = file.path;
    file.lazy.oxcSourceType =
      (path.length >= 4 &&
        path[path.length - 4] === ch(".") &&
        path[path.length - 3] === ch("m") &&
        (path[path.length - 2] === ch("j") || path[path.length - 2] === ch("t")) &&
        path[path.length - 1] === ch("s")) ||
      (path.length >= 4 &&
        path[path.length - 4] === ch(".") &&
        path[path.length - 3] === ch("v") &&
        path[path.length - 2] === ch("u") &&
        path[path.length - 1] === ch("e"))
        ? SourceType.Module
        : path.length >= 7 &&
            path[path.length - 7] === ch(".") &&
            path[path.length - 6] === ch("s") &&
            path[path.length - 5] === ch("v") &&
            path[path.length - 4] === ch("e") &&
            path[path.length - 3] === ch("l") &&
            path[path.length - 2] === ch("t") &&
            path[path.length - 1] === ch("e")
          ? SourceType.Module
          : path.length >= 4 &&
              path[path.length - 4] === ch(".") &&
              path[path.length - 3] === ch("c") &&
              (path[path.length - 2] === ch("j") || path[path.length - 2] === ch("t")) &&
              path[path.length - 1] === ch("s")
            ? SourceType.CommonJs
            : hasModuleSyntax(file)
              ? SourceType.Module
              : SourceType.Script;
  }
  return file.lazy.oxcSourceType;
}

/**
 * `ScopeFlags::isStrictMode` of oxc's scope: in a module, in a class, or below a `"use strict"`.
 * `Scope.isStrict` treats every file as a module.
 */
export function isStrictMode(scope: Scope, file: File): boolean {
  if (sourceType(file) === SourceType.Module) return true;
  const iterator = pinned(scope.chain());
  let found: boolean = false;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    const kind = it.kind();
    const node = it.node();
    let holds: boolean;
    if (kind === ScopeKind.Class) {
      holds = true;
    } else if (node.kind === NodeKind.Func) {
      const func = node.value;
      const statements = func.bodyStatements();
      if (statements !== null) {
        let holds2: boolean = false;
        for (const stmt of statements.each(Stmt)) {
          const directive = stmt.directive();
          if (directive === null) break;
          if (isText(directive, "use strict")) {
            holds2 = true;
            break;
          }
        }
        holds = holds2;
      } else {
        holds = false;
      }
    } else if (node.kind === NodeKind.File) {
      const file = node.value;
      const statements = body(file);
      let holds2: boolean = false;
      for (const statement of statements.each(Stmt)) {
        const directive = statement.directive();
        if (directive === null) break;
        if (isText(directive, "use strict")) {
          holds2 = true;
          break;
        }
      }
      holds = holds2;
    } else {
      holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if a rule that now resolves what `Boolean`, `Promise` or `NaN` refers to should only check the name. Its oxlint
 * port does that, and so did the rule before ESLint 10. ESLint 8 configurations only have `Promise` if `env` enables
 * it.
 */
export function checksNameOnly(language: Pinned<LanguageOptions>): boolean {
  return language.isOxlint || language.eslintMajor < 10;
}

/**
 * `isGlobalReference` for such a rule. Where it `checksNameOnly`, any `e` counts, because the caller has
 * already checked the name.
 */
export function isGlobalByName(e: Expr): boolean {
  "use inline";
  return checksNameOnly(e.file.language) || isGlobalReference(e);
}

/**
 * True if `scope` belongs to a class, or to a function or file that begins with `"use strict"`. oxc then treats it and
 * everything in it as strict, whatever the file is. It's for a rule that checks many scopes of a file that it knows
 * isn't a module.
 */
export function makesStrict(scope: Scope): boolean {
  const kind = scope.kind();
  const node = scope.node();
  if (kind === ScopeKind.Class) return true;
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    const statements = func.bodyStatements();
    return statements !== null && hasUseStrict(statements);
  }
  if (node.kind === NodeKind.File) {
    const file = node.value;
    return hasUseStrict(body(file));
  }
  return false;
}

function hasUseStrict(statements: List<Stmt>): boolean {
  let found: boolean = false;
  for (const statement of statements.each(Stmt)) {
    const directive = statement.directive();
    if (directive === null) break;
    if (isText(directive, "use strict")) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * tsgolint 7.0's `GetFunctionHeadLoc`. For an arrow function it's the `=>` plus whatever is between it and the
 * previous token. For any other function it runs from the first modifier that isn't a decorator, or else from the
 * first token, to the `(`. It doesn't include the key of a property whose value is the function.
 */
export function tsgolintFunctionHeadLoc(func: Func): Span {
  const arrow = func.arrowSpan();
  if (arrow !== null) {
    const start = endOfTokenBefore(func.file, arrow.start);
    return Span.new(start, arrow.end);
  }
  const whole = func.span();
  const owner = func.owner();
  const modifier =
    owner.kind === NodeKind.Member ? owner.value.modifiers().find(Modifier, modifier => modifier.decorator() === null) : null;
  const start = modifier !== null ? modifier.span().start : whole.start;
  const end = func.openParen();
  if (end !== null && start <= end) return Span.new(start, end);
  return whole;
}

/** True if every declaration of `symbol` is a namespace that contains only types. oxc then doesn't treat it as a value. */
export function isNamespaceOfTypes(symbol: SemanticSymbol): boolean {
  const pending = pinned(new Vec<Module>());
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  for (const item of all) {
    const declaration = newDeclaration(file, item);
    if (declaration.kind !== DeclarationTag.Module) return false;
    const module = declaration.value;
    pending.push(module);
  }
  const isDeclared = pending.length !== 0;
  while (pending.length > 0) {
    const module = pending.pop();
    for (const statement of module.innermost().body().each(Stmt)) {
      const kind = statement.kind();
      switch (kind.kind) {
        case StmtKindTag.Interface:
        case StmtKindTag.TypeAlias:
          continue;
        case StmtKindTag.ImportEquals:
          if ((statement.flags() & FLAGS_EXPORT) === 0) continue;
          break;
        case StmtKindTag.Module: {
          const inner = kind.value;
          pending.push(inner);
          continue;
        }
      }
      return false;
    }
  }
  return isDeclared;
}

/** True if `node` is in a `declare namespace`, a `declare module` or a `global`. */
export function ambientAncestorsHasAmbientTypescriptAncestor(self: Pinned<AncestorMemo<true>>, node: Node): boolean {
  const isAmbient = (given: Node, parent: Node): true | null => {
    if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      const module = statement.asModule();
      if (module !== null) {
        const isAmbient = module.getName().kind === ModuleNameKind.Global || (statement.flags() & FLAGS_AMBIENT) !== 0;
        return isAmbient ? true : null;
      }
      return null;
    }
    return null;
  };
  return self.find(node, isAmbient) !== null;
}

/** A function's parent in oxlint, where a parenthesized function's parent is the parentheses. */
export const enum FunctionParentKind {
  MethodDefinition,
  /** The function is the value of the field. */
  PropertyDefinition,
  ObjectProperty,
  VariableDeclarator,
  Other,
}
export type FunctionParent =
  | { readonly kind: FunctionParentKind.MethodDefinition; readonly value: Member }
  | { readonly kind: FunctionParentKind.PropertyDefinition; readonly value: Member }
  | { readonly kind: FunctionParentKind.ObjectProperty; readonly value: Prop }
  | { readonly kind: FunctionParentKind.VariableDeclarator; readonly value: VarDecl }
  | { readonly kind: FunctionParentKind.Other };

export function functionParentOf(func: Func): FunctionParent {
  const owner = func.owner();
  switch (owner.kind) {
    case NodeKind.Member: {
      const member = owner.value;
      if (member.parent().kind === NodeKind.Class && func.kind() !== FnKind.StaticBlock) {
        return { kind: FunctionParentKind.MethodDefinition, value: member };
      }
      break;
    }
    case NodeKind.Prop: {
      const prop = owner.value;
      return { kind: FunctionParentKind.ObjectProperty, value: prop };
    }
    case NodeKind.Expr: {
      const e = owner.value;
      if (!e.isParenthesized()) {
        const parent = e.parent();
        switch (parent.kind) {
          case NodeKind.Member: {
            const member = parent.value;
            if (member.parent().kind === NodeKind.Class && member.init()?.eq2(e) === true && (member.flags() & FLAGS_ACCESSOR) === 0) {
              return { kind: FunctionParentKind.PropertyDefinition, value: member };
            }
            break;
          }
          case NodeKind.Prop: {
            const prop = parent.value;
            if (!prop.isJsxAttribute() && prop.kind() !== PropKind.Spread) return { kind: FunctionParentKind.ObjectProperty, value: prop };
            break;
          }
          case NodeKind.VarDecl: {
            const declarator = parent.value;
            return { kind: FunctionParentKind.VariableDeclarator, value: declarator };
          }
        }
        return { kind: FunctionParentKind.Other };
      }
      break;
    }
  }
  return { kind: FunctionParentKind.Other };
}

/** The name of a computed key that's a literal other than a string or a number: `[null]`, `[/a/]`, `[1n]`. */
function nameOfComputedLiteral(e: Expr): Bytes | null {
  const kind = e.kind();
  if (e.isParenthesized()) return null;
  switch (kind.kind) {
    case ExprKindTag.Null:
      return letters("null");
    case ExprKindTag.Regex:
      return e.text();
    case ExprKindTag.BigInt:
      return stripSuffix(e.text(), "n");
  }
  return null;
}

/** `PropertyKey.name`, for a key that's a name or a literal. For `#a` it's `a`. */
export function propertyKeyName(key: Key): Bytes | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Private: {
      const name = kind.value;
      const name2 = name.bytes();
      return stripPrefix(name2, "#") ?? name2;
    }
    case KeyKindTag.Ident:
      return kind.value.bytes();
    case KeyKindTag.String:
      return kind.value.bytes();
    case KeyKindTag.Number:
      return kind.value.bytes();
    case KeyKindTag.ComputedString:
      return kind.value.bytes();
    case KeyKindTag.ComputedNumber:
      return kind.value.bytes();
    case KeyKindTag.Computed:
      return nameOfComputedLiteral(kind.value);
  }
}

/** A `PropertyKey`'s span, which excludes the brackets but includes the parentheses inside them. */
export function propertyKeySpan(key: Key, file: File): Span {
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Computed) return kind.value.outerSpan();
  return key.innerSpan(file);
}

/** `propertyKeyName` of a class member's key. In oxlint a constructor has one too. */
export function memberKeyName(member: Member): Bytes | null {
  const key = member.key();
  if (key !== null) return propertyKeyName(key);
  const constructorKeyword = member.constructorKeyword();
  return constructorKeyword !== null ? constructorKeyword.bytes() : null;
}

/** `getStaticPropertyName` of the key. A string or a number has none. */
function getStaticPropertyName(key: Key, file: File): Bytes | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident:
    case KeyKindTag.Private:
      return propertyKeyName(key);
    case KeyKindTag.Number: {
      const name = kind.value;
      if (endsWithText(slice(file, key.innerSpan(file)), "n")) return name.bytes();
      break;
    }
    case KeyKindTag.ComputedString: {
      const name = kind.value;
      if (startsWithText(slice(file, key.innerSpan(file)), "`")) return name.bytes();
      break;
    }
    case KeyKindTag.Computed:
      return nameOfComputedLiteral(kind.value);
  }
  return null;
}

/**
 * `get_function_name_with_kind`: ``function `a` ``, ``private static async method `b` ``. An arrow function is a
 * `function`.
 */
export function getFunctionNameWithKind(func: Func): Buf {
  const file = func.file;
  const parent = functionParentOf(func);
  const tokens = pinned(new Vec<Bytes>(96));
  let keyName: Bytes | null = null;
  matched: {
    let member: Member;
    switch (parent.kind) {
      case FunctionParentKind.MethodDefinition:
        member = parent.value;
        break;
      case FunctionParentKind.PropertyDefinition:
        member = parent.value;
        break;
      case FunctionParentKind.ObjectProperty: {
        const prop = parent.value;
        const key = prop.key();
        keyName = key !== null ? getStaticPropertyName(key, file) : null;
        break matched;
      }
      case FunctionParentKind.VariableDeclarator:
      case FunctionParentKind.Other:
        break matched;
    }
    const flags = member.flags();
    if (member.key()?.isPrivate() === true || (flags & FLAGS_PRIVATE) !== 0) {
      tokens.push(letters("private"));
    } else if ((flags & FLAGS_PROTECTED) !== 0) {
      tokens.push(letters("protected"));
    } else if ((flags & FLAGS_PUBLIC) !== 0) {
      tokens.push(letters("public"));
    }
    if (member.isStatic()) tokens.push(letters("static"));
    const key = member.key();
    if (key !== null) {
      keyName = getStaticPropertyName(key, file);
    } else {
      const constructorKeyword = member.constructorKeyword();
      keyName = constructorKeyword !== null && !constructorKeyword.isString() ? constructorKeyword.bytes() : null;
    }
  }
  if (func.isAsync()) tokens.push(letters("async"));
  if (func.isGenerator()) tokens.push(letters("generator"));
  let bytes: Bytes;
  if (parent.kind === FunctionParentKind.MethodDefinition) {
    const member = parent.value;
    const kind = member.kind();
    if (member.isConstructor()) {
      bytes = letters("constructor");
    } else if (kind === MemberKind.Getter) {
      bytes = letters("getter");
    } else if (kind === MemberKind.Setter) {
      bytes = letters("setter");
    } else {
      bytes = letters("method");
    }
  } else if (parent.kind === FunctionParentKind.PropertyDefinition) {
    bytes = letters("method");
  } else {
    bytes = letters("function");
  }
  tokens.push(bytes);
  const out = pinned(new Buf());
  let isFirst = true;
  for (const token of tokens.all()) {
    if (!isFirst) out.push(ch(" "));
    isFirst = false;
    out.add(token);
  }
  let bytes3: Bytes | null;
  if (keyName !== null) {
    bytes3 = keyName;
  } else {
    const name = func.getName();
    bytes3 = name !== null ? name.bytes() : null;
  }
  if (bytes3 !== null) {
    out.addShort(0x6020n, 2);
    out.add(bytes3);
    out.push(ch("`"));
  }
  return out.moved();
}

/**
 * The position where oxlint looks for `@ts-ignore` and the like in a line of a comment: after any number of `/`, and
 * of `*` in a block comment, with whitespace between them.
 */
export function afterCommentDecoration(line: Bytes, isBlock: boolean): Bytes {
  for (;;) {
    const trimmed = trimUnicodeWhitespaceStart(line);
    if (trimmed.length >= 1 && trimmed[0] === ch("/")) {
      const after = cut(trimmed, 1);
      line = after;
    } else {
      if (trimmed.length >= 1 && trimmed[0] === ch("*")) {
        const after = cut(trimmed, 1);
        if (isBlock) {
          line = after;
          continue;
        }
      }
      return trimmed;
    }
  }
}

/** `formatWordList`: `a`, `a and b`, `a, b, and c`. */
export function formatWordList(words: Lasting<Bytes[]>): Buf {
  const out = pinned(new Buf());
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (i !== 0) {
      if (i + 1 < words.length) out.addShort(0x202cn, 2);
      else if (words.length === 2) out.addShort(0x20646e6120n, 5);
      else out.addShort(0x20646e61202cn, 6);
    }
    out.add(word);
  }
  return out.moved();
}
