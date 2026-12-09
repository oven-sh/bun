"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../rust/core.ts";
import { either } from "../../../rust/lists.ts";
import { aimed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, containsChar, split } from "../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { reverseU32Cmp } from "../../common/answers.ts";
import { FnBodyKind, type Func, ImportSpec, Modifier, Param } from "../ast/decl.ts";
import { type Call, Expr, type ExprKind, ExprKindTag, getValueOfExprKind_2 } from "../ast/expr.ts";
import { type Iter, body, slice } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { nodeAncestors, nodeAsStmt, nodeParent } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../ast/walk.ts";
import { type Fix, fixerReplace } from "../fix.ts";
import {
  type Ctx,
  type JestFnKind,
  JestFnKindTag,
  JestGeneralFnKind,
  ParsedJestFnCallKind,
  PossibleJestNode,
  Runner,
  getNodeName,
  isTypeOfJestFnCall,
  mentionBits,
  mentionBits_4,
  mentionsAny,
  parentExpression,
  parseJestFnCallIn,
  printExpression,
} from "./jest.ts";
import { optionsObject } from "../options.ts";
import { asMemberExpression, staticPropertyInfo } from "../oxlint/ast-util.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../oxlint/import.ts";
import { Message } from "../rule.ts";
import { type File, groupedExpr } from "../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  referenceList,
  topLevelScope,
  variables,
} from "../semantic/index.ts";
import { findName, mentionsBit } from "../source.ts";
import { Span } from "../span.ts";
import { REQUIRE_BIT, PROMISE_BIT } from "../tables.ts";
import { IdMap } from "../types/id-set.ts";
import { bitOfName } from "../../model/lint/source.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { ExprTag, UnOp, VarKind } from "../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../common/manuals.ts";

const FN_BIT: u32 = bitOfName("fn");

const MOCK_BIT: u32 = bitOfName("mock");

const PREFER_MOCK_PROMISE_SHORTHAND_METHODS: [string, string, string, string] = [
  "mockReturnValue",
  "mockReturnValueOnce",
  "mockImplementation",
  "mockImplementationOnce",
];

const PREFER_MOCK_PROMISE_SHORTHAND_METHODS_BITS: [u32, u32, u32, u32] = mentionBits_4(PREFER_MOCK_PROMISE_SHORTHAND_METHODS);

const PREFER_MOCK_RETURN_SHORTHAND_METHODS: [string, string] = ["mockImplementation", "mockImplementationOnce"];

const PREFER_MOCK_RETURN_SHORTHAND_METHODS_BITS: [u32, u32] = mentionBits(PREFER_MOCK_RETURN_SHORTHAND_METHODS);

const RUN_ONCE_TABLE_2: Lasting<string[]> = [
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS[0],
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS[1],
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS[2],
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS[3],
];

const RUN_ONCE_TABLE_3: Lasting<string[]> = [PREFER_MOCK_RETURN_SHORTHAND_METHODS[0], PREFER_MOCK_RETURN_SHORTHAND_METHODS[1]];

const SHOULD_RUN_TABLE: Lasting<u32[]> = [
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS_BITS[0],
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS_BITS[1],
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS_BITS[2],
  PREFER_MOCK_PROMISE_SHORTHAND_METHODS_BITS[3],
];

const SHOULD_RUN_TABLE_2: Lasting<u32[]> = [PREFER_MOCK_RETURN_SHORTHAND_METHODS_BITS[0], PREFER_MOCK_RETURN_SHORTHAND_METHODS_BITS[1]];

/** True if `e` isn't parenthesized and isn't the root of an optional chain. */
function isPlain(e: Expr): boolean {
  "use inline";
  return !e.isParenthesized() && !e.isChainRoot();
}

/** The entries of `names` that the file mentions. */
function findNames(file: File, names: Lasting<string[]>): Vec<Name> {
  "use inline";
  const all = pinned(new Vec<Name>(64));
  for (const name of names) {
    const name2 = findName(file, name);
    if (name2 === null) continue;
    all.push(name2);
  }
  return all.moved();
}

/**
 * For `a.mockImplementation(..)`, returns the method name's span, the name (one of `names`), and the first argument,
 * which can't be `...a`.
 */
function methodCallWithArgument(node: Expr, names: Lasting<Name[]>): [Span, Name, Expr] | null {
  const callExpr = node.asCall();
  if (callExpr === null) return null;
  const callee = callExpr.callee();
  const memberName = callee.memberName();
  if (memberName !== null) {
    const name = memberName.name;
    if (!names.some(other => other.eq2(name))) return null;
  }
  const member = asMemberExpression(callee);
  if (member === null) return null;
  const propertyInfo = staticPropertyInfo(member);
  if (propertyInfo === null) return null;
  const x = propertyInfo[1];
  const span = names.some(other => other.eq2(x)) ? propertyInfo : null;
  if (span === null) return null;
  const [propertySpan, propertyName] = span;
  const args = callExpr.args().first(Expr);
  if (!(args !== null && args.tag() !== ExprTag.Spread)) return null;
  return [propertySpan, propertyName, args];
}

const NO_MOCKS_IMPORT: Message = Message.new("", "Mocks should not be manually imported from a `__mocks__` directory.");

export function noMocksImportRunOnce(ctx: Ctx): void {
  for (const stmt of body(ctx.file).each(Stmt)) {
    const declaration = stmt.asImport();
    if (declaration === null) continue;
    if (containsMocksDir(declaration.spec().bytes())) {
      const span = declaration.specSpan();
      if (span !== null) {
        // Reported once per imported name.
        const ident = declaration.default();
        const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
        const namespace = declaration.namespace();
        const importImportNames: Lasting<ImportImportName[]> =
          namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
        const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
        for (const item of all) ctx.withReport(span, NO_MOCKS_IMPORT).drop();
        for (const importImportName of importImportNames) ctx.withReport(span, NO_MOCKS_IMPORT).drop();
        while (iterator.next(ImportSpec) !== null) ctx.withReport(span, NO_MOCKS_IMPORT).drop();
      }
    }
  }
  if (!mentionsBit(ctx.file, REQUIRE_BIT)) return;
  // Stops at the first `require` that isn't called with a string.
  const all = referenceList(ctx.file).unresolvedNamed(ctx.file.atoms.intern(letters("require")));
  const list = referenceList(ctx.file).all.all();
  for (const item of all) {
    const reference = new Reference(ctx.file, list[item]);
    const expr = reference.expr();
    const expr2 = expr !== null ? parentExpression(expr) : null;
    const callExpr: Call | null = expr2 !== null ? expr2.asCall() : null;
    const argument: Expr | null = callExpr !== null ? callExpr.args().first(Expr) : null;
    const it: Expr | null = argument !== null && !argument.isParenthesized() ? argument : null;
    const expr3: [Expr, ExprKind] | null = it !== null ? [it, it.kind()] : null;
    if (!(expr3 !== null && expr3[1].kind === ExprKindTag.String)) return;
    const argument2 = expr3[0];
    if (containsMocksDir(getValueOfExprKind_2(expr3[1]).bytes())) ctx.withReport(argument2, NO_MOCKS_IMPORT).drop();
  }
}

function containsMocksDir(value: Bytes): boolean {
  if (!(containsChar(value, ch("_")) && contains(value, letters("__mocks__")))) return false;
  const iterator = split(value, letters("/"));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isText(next, "__mocks__")) {
      found = true;
      break;
    }
  }
  return found;
}

const RESTRICTED_JEST_METHOD: Message = Message.new("", "Use of `{{method_name}}` is not allowed");

const RESTRICTED_JEST_METHOD_WITH_MESSAGE: Message = Message.new("", "{{message}}");

export class NoRestrictedTestMethodsConfig implements Value {
  constructor(
    /** Each method with its message, if it has one. */
    readonly restrictedMethods: Pinned<Vec<[Pinned<Buf>, Pinned<Buf> | null]>>,
  ) {}

  static new(options: Lasting<Json[]>): NoRestrictedTestMethodsConfig {
    const all = optionsObject(options, 0);
    const restrictedMethods = pinned(new Vec<[Pinned<Buf>, Pinned<Buf> | null]>());
    restrictedMethods.reserve(all.length);
    for (const item of all) {
      const str = jsonAsStr(item[1]);
      restrictedMethods.push([item[0].clone(), str !== null ? Buf.of(str) : null]);
    }
    return new NoRestrictedTestMethodsConfig(restrictedMethods);
  }

  isEmpty(): boolean {
    return this.restrictedMethods.length === 0;
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
    const kinds: JestFnKind = { kind: JestFnKindTag.General, value: JestGeneralFnKind.Jest };
    const kinds2: JestFnKind = { kind: JestFnKindTag.General, value: JestGeneralFnKind.Vitest };
    const callee = possibleJestNode.node.callee();
    const memExpr = callee !== null ? asMemberExpression(callee) : null;
    if (memExpr !== null) {
      const propertyInfo = staticPropertyInfo(memExpr);
      if (propertyInfo !== null) {
        const [span, propertyName] = propertyInfo;
        const all = this.restrictedMethods.all();
        let found: [Pinned<Buf>, Pinned<Buf> | null] | null = null;
        for (const item of all) {
          const bytes = propertyName.bytes();
          if (isSame(item[0].bytes(), bytes)) {
            found = item;
            break;
          }
        }
        if (found !== null) {
          const message = found[1];
          if (isTypeOfJestFnCall(ctx.file, possibleJestNode, [kinds, kinds2])) {
            if (message !== null) {
              ctx.withReport(span, RESTRICTED_JEST_METHOD_WITH_MESSAGE).data<Pinned<Buf>>("message", message.clone()).drop();
            } else {
              ctx.withReport(span, RESTRICTED_JEST_METHOD).data("method_name", propertyName).drop();
            }
          }
        }
      }
    }
  }
}

const USE_MOCK_SHORTHAND: Message = Message.new("", "Prefer mock resolved/rejected shorthands for promises.");

export function preferMockPromiseShorthandShouldRun(file: File): boolean {
  return mentionsBit(file, PROMISE_BIT) && mentionsAny(file, SHOULD_RUN_TABLE);
}

export function preferMockPromiseShorthandRunOnce(ctx: Ctx): void {
  const methods = pinned(findNames(ctx.file, RUN_ONCE_TABLE_2));
  for (const item of ctx.file.exprsOf(ExprTag.Call)) {
    const node = groupedExpr(ctx.file, item);
    if (methods.length === 0) break;
    const methodCall = methodCallWithArgument(node, methods.all());
    if (methodCall === null) continue;
    const [propertySpan, propertyName, expr] = methodCall;
    const bytes = propertyName.bytes();
    let isOnce: boolean;
    let isImplementation: boolean;
    if (isText(bytes, "mockReturnValue")) {
      isOnce = false;
      isImplementation = false;
    } else if (isText(bytes, "mockReturnValueOnce")) {
      isOnce = true;
      isImplementation = false;
    } else if (isText(bytes, "mockImplementation")) {
      isOnce = false;
      isImplementation = true;
    } else if (isText(bytes, "mockImplementationOnce")) {
      isOnce = true;
      isImplementation = true;
    } else {
      continue;
    }
    // The value returned by a function with no parameters. A rest parameter doesn't count.
    const func = expr.asFn();
    let argExpr: Expr | null;
    if (!isImplementation) {
      argExpr = expr;
    } else {
      if (func !== null && isImplementation && !expr.isParenthesized() && func.params().every(Param, param => !!param.isRest())) {
        const body = func.body();
        if (body.kind === FnBodyKind.Expr) {
          argExpr = body.value;
        } else {
          const it = func.bodyStatements();
          let stmts: Lasting<Stmt[]> | null;
          if (it !== null) {
            const vec = pinned(new Vec<Stmt>());
            for (const stmt of it.each(Stmt)) {
              if (stmt.directive() !== null) continue;
              vec.push(stmt);
            }
            stmts = vec.all();
          } else {
            stmts = null;
          }
          let stmt: Stmt | null;
          if (stmts !== null) {
            let it = stmts;
            const left = it;
            if (left.length > 0) it = subarray(left, 1);
            stmt = left.length > 0 ? left[0] : null;
          } else {
            stmt = null;
          }
          const stmtKind = stmt !== null ? stmt.kind() : null;
          if (stmtKind !== null && stmtKind.kind === StmtKindTag.Return) {
            const argument = stmtKind.value;
            argExpr = argument;
          } else {
            argExpr = null;
          }
        }
      } else {
        argExpr = null;
      }
    }
    if (argExpr !== null) preferMockPromiseShorthandReport(isOnce, propertySpan, isImplementation ? expr.span() : null, argExpr, ctx);
  }
}

function preferMockPromiseShorthandReport(isOnce: boolean, propertySpan: Span, argSpan: Span | null, argExpr: Expr, ctx: Ctx): void {
  const callExpr = argExpr.asCall();
  if (!(callExpr !== null && isPlain(argExpr))) return;
  const buffer = pinned(getNodeName(argExpr));
  let preferName: string;
  if (isText(buffer.bytes(), "Promise.resolve") && !isOnce) preferName = "mockResolvedValue";
  else if (isText(buffer.bytes(), "Promise.resolve") && isOnce) preferName = "mockResolvedValueOnce";
  else if (isText(buffer.bytes(), "Promise.reject") && !isOnce) preferName = "mockRejectedValue";
  else if (isText(buffer.bytes(), "Promise.reject") && isOnce) preferName = "mockRejectedValueOnce";
  else return;
  const preferName2 = preferName;
  const report = pinned(ctx.withReport(propertySpan, USE_MOCK_SHORTHAND).data("preferred_name", preferName2));
  let reportLives = true;
  try {
    if (callExpr.args().getLen(Expr) <= 1) {
      reportLives = false;
      const gone = pinned(
        report.fix((fixer: File): Pinned<Fix> => {
          const content = pinned(concat(bytesNear(preferName2), letters("(")));
          const argument = callExpr.args().first(Expr);
          if (argument === null) {
            content.addText("undefined");
          } else if (!(argument !== null && argument.tag() === ExprTag.Spread)) {
            if (argument === null) unreachable();
            printExpression(content, argument);
          }
          return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(propertySpan.start, (argSpan ?? argExpr.span()).end), content);
        }),
      );
      gone.drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

const PREFER_MOCK_RETURN_SHORTHAND: Message = Message.new(
  "",
  "Mock functions that return simple values should use `mockReturnValue/mockReturnValueOnce`.",
);

export function preferMockReturnShorthandShouldRun(file: File): boolean {
  return mentionsAny(file, SHOULD_RUN_TABLE_2);
}

/** `a.mockImplementation(() => 1)` */
class Mock implements Value {
  constructor(
    readonly propertySpan: Span,
    readonly newPropertyName: string,
    /** The function, as the argument expression. */
    readonly expr: Expr,
    readonly func: Func,
    readonly returnExpression: Expr,
  ) {}
}

function asMock(node: Expr, methods: Lasting<Name[]>, runner: Runner): Mock | null {
  const methodCall = methodCallWithArgument(node, methods);
  if (methodCall === null) return null;
  const [propertySpan, propertyName, expr] = methodCall;
  const bytes = propertyName.bytes();
  let newPropertyName: string;
  if (isText(bytes, "mockImplementation")) newPropertyName = "mockReturnValue";
  else if (isText(bytes, "mockImplementationOnce")) newPropertyName = "mockReturnValueOnce";
  else return null;
  const mockReturn = getMockReturn(expr, runner);
  if (mockReturn === null) return null;
  const [func, returnExpression] = mockReturn;
  const unaryOp = returnExpression.unaryOp();
  const isUpdate =
    unaryOp !== null && (unaryOp === UnOp.PreInc || unaryOp === UnOp.PreDec || unaryOp === UnOp.PostInc || unaryOp === UnOp.PostDec);
  return !isUpdate || returnExpression.isParenthesized() ? new Mock(propertySpan, newPropertyName, expr, func, returnExpression) : null;
}

export function preferMockReturnShorthandRunOnce(ctx: Ctx): void {
  const methods = pinned(findNames(ctx.file, RUN_ONCE_TABLE_3));
  const all = ctx.file.exprsOf(ExprTag.Call);
  const mocks = pinned(new Vec<Mock>());
  for (const item of all) {
    const node = groupedExpr(ctx.file, item);
    if (methods.length === 0) break;
    const mock = asMock(node, methods.all(), ctx.runner);
    if (mock === null) continue;
    mocks.push(mock);
  }
  // One mock's returned expression can contain other mocks. The inner ones go first, so their cached results are
  // reused.
  sortSliceUnstableByKey(mocks.all(), it => it.returnExpression.span().start, reverseU32Cmp);
  const visitor = pinned(ReturnedExpressionVisitor.default());
  for (const mock of mocks.all()) {
    const { propertySpan, newPropertyName, expr, func, returnExpression } = mock;
    const found = visitor.visit(returnExpression);
    if ((!func.isArrow() && found.hasThisExpression) || found.hasMutableReference) continue;
    // `mockReturnValue(create())` would call `create` once instead of on every call.
    if (ctx.runner === Runner.Bun && found.containsCallLikeExpression) continue;
    const report = pinned(
      ctx
        .withReport(propertySpan, PREFER_MOCK_RETURN_SHORTHAND)
        .data("current_property", slice(ctx.file, propertySpan))
        .data("replacement", newPropertyName),
    );
    let reportLives = true;
    try {
      if (!found.containsCallLikeExpression) {
        reportLives = false;
        const gone = pinned(
          report.fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
            pinned(fixerReplace(fixer, propertySpan, newPropertyName)),
            fixerReplace(fixer, expr, returnExpression.text()),
          ]),
        );
        gone.drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }
}

function isMutable(symbol: SemanticSymbol): boolean {
  if (symbol.hasModifyingReferences()) return true;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  const result = found;
  if (result !== null && result.kind === DeclarationTag.Var) {
    const pat = result.value;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
    let found: boolean | null = null;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      let x: boolean | null;
      if (it.kind === NodeKind.VarDecl) {
        const declarator = it.value;
        // Excludes a `catch` parameter.
        x = declarator.varKind() !== VarKind.Const && isSomeAnd(nodeAsStmt(nodeParent(it)), stmt => stmt.tag() === StmtTag.Var);
      } else if (it.kind === NodeKind.Pat || it.kind === NodeKind.PatProp || it.kind === NodeKind.PatElem) {
        x = null;
      } else {
        x = false;
      }
      if (x !== null) {
        found = x;
        break;
      }
    }
    if (found === true) return true;
  }
  return false;
}

/**
 * Returns the function `argumentExpression` and what it returns, if the function isn't `async`, has no parameters
 * and only returns.
 */
function getMockReturn(argumentExpression: Expr, runner: Runner): [Func, Expr] | null {
  const func = argumentExpression.asFn();
  if (!(func !== null && !argumentExpression.isParenthesized() && !func.isAsync())) return null;
  if (!func.params().isEmpty(Param)) return null;
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) {
    const expression = body.value;
    // oxlint treats `function () { a; }` as if it returned `a`.
    return [func, expression];
  }
  const it = func.bodyStatements();
  if (it === null) return null;
  const all = pinned(new Vec<Stmt>());
  for (const stmt of it.each(Stmt)) {
    if (stmt.directive() !== null) continue;
    all.push(stmt);
  }
  const stmts: Lasting<Stmt[]> | null = all.all();
  if (stmts === null) return null;
  let statements: Lasting<Stmt[]> = stmts;
  const left = statements;
  if (left.length > 0) statements = subarray(left, 1);
  if (left.length === 0) return null;
  const kind = left[0].kind();
  const left2 = statements;
  if (left2.length > 0) statements = subarray(left2, 1);
  if (kind.kind === StmtKindTag.Return && kind.value !== null && left2.length === 0) {
    const argExpr = kind.value;
    return [func, argExpr];
  }
  if (kind.kind === StmtKindTag.Expr && left2.length === 0) {
    const expression = kind.value;
    if (!func.isArrow() && runner !== Runner.Bun) return [func, expression];
  }
  return null;
}

/** A summary of a returned expression's contents. */
export class Returned implements Value {
  constructor(
    /** A call, a `new`, a tagged template or an `import()`. */
    readonly containsCallLikeExpression: boolean,
    readonly hasMutableReference: boolean,
    /** A `this` that belongs to the function itself. */
    readonly hasThisExpression: boolean,
  ) {}

  withContainsCallLikeExpression(value: boolean): Returned {
    "use inline";
    return new Returned(value, this.hasMutableReference, this.hasThisExpression);
  }

  withHasMutableReference(value: boolean): Returned {
    "use inline";
    return new Returned(this.containsCallLikeExpression, value, this.hasThisExpression);
  }

  withHasThisExpression(value: boolean): Returned {
    "use inline";
    return new Returned(this.containsCallLikeExpression, this.hasMutableReference, value);
  }

  static default(): Returned {
    return new Returned(false, false, false);
  }
}

class ReturnedExpressionVisitor implements Value {
  constructor(
    /** Results for the expressions already visited. */
    readonly known: Inline<Pinned<IdMap<Expr, Returned>>>,
    /** Caches `isMutable`. */
    readonly mutable: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
    /**
     * Each node with its `thisBindingDepth`: how many functions, class property values and static blocks it's
     * nested in.
     */
    readonly pending: Inline<Pinned<Vec<[Node, i32]>>>,
  ) {}

  static default(): ReturnedExpressionVisitor {
    "use inline";
    return new ReturnedExpressionVisitor(
      IdMap.default(() => HashMap.default2<u32, Returned, typeof ManualsOfU32>(ManualsOfU32)),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      new Vec<[Node, i32]>(),
    );
  }

  visit(this: Pinned<ReturnedExpressionVisitor>, returnExpression: Expr): Returned {
    let found = Returned.default();
    this.pending.push([{ kind: NodeKind.Expr, value: returnExpression }, thisBinding({ kind: NodeKind.Expr, value: returnExpression })]);
    while (this.pending.length > 0) {
      const [node, thisBindingDepth] = this.pending.pop();
      if (node.kind === NodeKind.Expr) {
        const e = node.value;
        const known = this.known.get(e);
        if (known !== null) {
          found = found.withContainsCallLikeExpression(either(found.containsCallLikeExpression, known.containsCallLikeExpression));
          found = found.withHasMutableReference(either(found.hasMutableReference, known.hasMutableReference));
          found = found.withHasThisExpression(either(found.hasThisExpression, known.hasThisExpression && thisBindingDepth === 0));
          continue;
        }
        switch (e.tag()) {
          case ExprTag.Call:
          case ExprTag.New:
          case ExprTag.TaggedTemplate:
          case ExprTag.ImportCall:
            found = found.withContainsCallLikeExpression(true);
            break;
          case ExprTag.This:
            found = found.withHasThisExpression(either(found.hasThisExpression, thisBindingDepth === 0));
            break;
          case ExprTag.Ident: {
            const symbol = e.symbol();
            if (symbol !== null) {
              const to = this.mutable.ids.getOrInsertWithVec(symbol.index, () => isMutable(symbol));
              found = found.withHasMutableReference(either(found.hasMutableReference, aimed(to)));
            }
            break;
          }
        }
      }
      nodeForEachChild(node, child => {
        this.pending.push([child, (thisBindingDepth + thisBinding(child)) | 0]);
      });
    }
    this.known.insert(returnExpression, found);
    return found;
  }
}

/** Returns what `node` adds to `thisBindingDepth`. */
function thisBinding(node: Node): i32 {
  if (node.kind === NodeKind.Expr) {
    const e = node.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      return bitOf(member.init()?.eq2(e) === true);
    }
    if (parent.kind === NodeKind.Param) {
      const param = parent.value;
      // A parameter's decorator isn't inside the function.
      const node = nodeParent(parent);
      let holds: boolean = node.kind === NodeKind.Func && !node.value.isArrow();
      if (holds) {
        const found = param.modifiers().some(Modifier, modifier => {
          const decorator = modifier.decorator();
          if (decorator === null) return false;
          return decorator.eq2(e);
        });
        holds = found;
      }
      return 0 - bitOf(holds);
    }
    return 0;
  }
  return bitOf(node.kind === NodeKind.Func && !node.value.isArrow());
}

const USE_JEST_SPY_ON: Message = Message.new("", "Suggest using `jest.spyOn()` or `vi.spyOn()`.");

const USE_SPY_ON: Message = Message.new("", "Suggest using `spyOn()`.");

export function preferSpyOnShouldRun(file: File, runner: Runner): boolean {
  return (mentionsBit(file, FN_BIT) || (runner === Runner.Bun && mentionsBit(file, MOCK_BIT))) && file.hasExprs([ExprTag.Assign]);
}

/** Returns the callee of `mock(..)` if it's the `mock` imported from `bun:test`. */
function bunMockCallee(value: Expr): Expr | null {
  const call = value.asCall();
  if (!(call !== null && isPlain(value))) return null;
  const callee = call.callee();
  const local = callee.asIdent();
  if (local === null) return null;
  const file = value.file;
  let found: boolean = false;
  outer: for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    const declaration = kind.kind === StmtKindTag.Import ? kind.value : null;
    if (declaration === null) continue;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
    const vec = pinned(new Vec<ImportImportName>());
    vec.add(all);
    vec.add(importImportNames);
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      vec.push({ kind: ImportImportNameKind.Name, value: next });
    }
    for (const item of vec.all()) {
      const it = new ImportEntry(declaration, item);
      if (isText(it.declaration.spec().bytes(), "bun:test")) {
        const importName = it.importName;
        if (
          importName.kind === ImportImportNameKind.Name &&
          isText(importName.value.imported().bytes(), "mock") &&
          importName.value.local().name.eq2(local)
        ) {
          found = true;
          break outer;
        }
      }
    }
  }
  let holds = found;
  if (holds) {
    const calleeSymbol = callee.symbol();
    const name = topLevelScope(file).getName(local);
    holds = calleeSymbol === null || name === null ? calleeSymbol === null && name === null : calleeSymbol.eq(name);
  }
  return holds ? callee : null;
}

/** Prints `a.b` as `a, 'b'`. */
function printObjectAndProperty(content: Pinned<Buf>, leftAssign: Expr): void {
  const kind = leftAssign.kind();
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    printExpression(content, obj);
    content.addShort(0x202cn, 2);
    printExpression(content, index);
    return;
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (!leftAssign.isPrivateMember()) {
      printExpression(content, obj);
      content.addShort(0x27202cn, 3);
      content.add(name.bytes());
      content.push(ch("'"));
    }
  }
}

/** Reports `a.b = mock(c)`. */
function checkBunMock(assignExpr: Expr, given: [Expr, Expr], leftAssign: Expr, ctx: Ctx): void {
  const [callee, callExpr] = given;
  const report = pinned(ctx.withReport(callee, USE_SPY_ON));
  let reportLives = true;
  try {
    if (!ctx.canWrite(letters("spyOn"), assignExpr) || leftAssign.isPrivateMember()) return;
    reportLives = false;
    const gone = pinned(
      report.suggest(USE_SPY_ON, (fixer: File): Pinned<Fix> => {
        const content = pinned(Buf.ofText("spyOn("));
        printObjectAndProperty(content, leftAssign);
        content.addText(").mockImplementation(");
        const call = callExpr.asCall();
        const arguments_ = call !== null ? call.args() : null;
        const argument = arguments_ !== null ? arguments_.first(Expr) : null;
        if (argument !== null) content.add(slice(ctx.file, argument.outerSpan()));
        content.push(ch(")"));
        return fixerReplace<Expr, Pinned<Buf>>(fixer, assignExpr, content);
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

export function preferSpyOnRunOnce(ctx: Ctx): void {
  for (const item of ctx.file.exprsOf(ExprTag.Assign)) {
    const node = groupedExpr(ctx.file, item);
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Assign) continue;
    const { target, value } = kind;
    // Skips the default in `[a.b = jest.fn()] = c`.
    const tag = target.tag();
    if (!(tag === ExprTag.Dot || tag === ExprTag.Index) || node.isAssignmentTarget()) continue;
    if (ctx.runner === Runner.Bun) {
      const callee = bunMockCallee(value);
      if (callee !== null) {
        checkBunMock(node, [callee, value], target, ctx);
        continue;
      }
    }
    // `jest.fn()`, or a member of a call's result: `jest.fn().a`
    const memExpr = asMemberExpression(value);
    const callExpr = memExpr !== null ? memExpr.object() : value;
    if (callExpr !== null && callExpr.tag() === ExprTag.Call && isPlain(callExpr)) checkAndFix(node, callExpr, target, ctx);
  }
}

function checkAndFix(assignExpr: Expr, callExpr: Expr, leftAssign: Expr, ctx: Ctx): void {
  const jestFnCallIn = parseJestFnCallIn(ctx.file, callExpr, PossibleJestNode.new(assignExpr, ctx.runner));
  if (!(jestFnCallIn !== null && jestFnCallIn.kind === ParsedJestFnCallKind.GeneralJest)) return;
  const jestFnCall = jestFnCallIn.value;
  if (!(jestFnCall.members.length > 0 && jestFnCall.members.room[0].isNameEqual("fn"))) return;
  const firstFnMember = jestFnCall.members.room[0];
  const span = Span.new(callExpr.span().start, firstFnMember.span.end);
  const gone = pinned(
    ctx.withReport(span, USE_JEST_SPY_ON).suggest(USE_JEST_SPY_ON, (fixer: File): Pinned<Fix> => {
      let end: u32;
      let hasMockImplementation: boolean;
      if (1 < jestFnCall.members.length) {
        const second = jestFnCall.members.room[1];
        const x = Math.max(second.span.start - 1, 0);
        const all = jestFnCall.members.all();
        end = x;
        hasMockImplementation = all.some(x => x.isNameEqual("mockImplementation"));
      } else {
        end = callExpr.span().end;
        hasMockImplementation = false;
      }
      const [frameworkSpy, argument] = getTestFnCall(callExpr);
      const content = pinned(Buf.ofText(frameworkSpy));
      printObjectAndProperty(content, leftAssign);
      content.push(ch(")"));
      if (!hasMockImplementation) {
        content.addText(".mockImplementation(");
        if (argument !== null) printExpression(content, argument);
        content.push(ch(")"));
      }
      return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(assignExpr.span().start, end), content);
    }),
  );
  gone.drop();
}

/** Finds the `jest.fn(a)` at the start of the chain `callExpr`. Returns how the replacement starts, and `a`. */
function getTestFnCall(callExpr: Expr): [string, Expr | null] {
  let at = callExpr;
  for (;;) {
    if (at.isParenthesized()) return ["", null];
    const kind = at.kind();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const buffer = pinned(getNodeName(call.callee()));
      const frameworkSpy = isText(buffer.bytes(), "vi.fn") ? "vi.spyOn(" : isText(buffer.bytes(), "jest.fn") ? "jest.spyOn(" : "";
      if (frameworkSpy !== "") {
        const args = call.args().first(Expr);
        return [frameworkSpy, args !== null && args.tag() !== ExprTag.Spread ? args : null];
      }
      at = call.callee();
    } else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      at = kind.obj;
    } else {
      return ["", null];
    }
  }
}
