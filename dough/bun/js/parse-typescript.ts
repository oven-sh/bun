import { ch, fixedOf } from "dough";
import { NOTHING, bytesOf, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import { NO_REF, innerIndex, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { storeNameInRef } from "./by-hand.ts";
import { concatenated, filledBytes, isIdentifier } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level } from "./ast-op.ts";
import { LocalKind, LocalOrigin, SEnum, SLocal, SNamespace, localOriginIsTsImportEquals } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import { skipTypeScriptTypeArguments } from "./parse-skip-typescript-3.ts";
import { FnFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallUnwrap, ECall, EDot, EIndex, callKindOf } from "./ast-e.ts";
import { EFlags, EXPR_EMPTY, Expr } from "./ast-expr.ts";
import { BIdentifier } from "./ast-b.ts";
import { isIdentifierOrKeyword, loc } from "./parser-lexer.ts";
import { expect, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { next, unexpected } from "./parser-lexer-3.ts";
import { range, toEString, toUtf8EString } from "./parser-lexer-4.ts";
import {
  AwaitOrYield,
  FnOrArrowDataParse,
  ParseStatementOptions,
  ScopeOrder,
  StatementScope,
  lexicalDeclDefault,
  statementScopeIsModule,
  statementScopeIsNamespace,
} from "./parser-parser-2.ts";
import { DeferredArrowArgErrors } from "./parser-parser-3.ts";
import { parseCallArgs, parseExpr, parseExprWithFlags } from "./parser-parse.ts";
import { parseStmtsUpTo } from "./parser-parse-2.ts";
import { TSMemberDataKind, TSNamespaceMember, TSNamespaceScope } from "./ast-ts.ts";
import type { TSMemberData } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { newExprECall, newExprEDot, newExprEIdentifier, newExprEIndex, newExprEPrivateIdentifier, newExprEString } from "./parser-p-3.ts";
import { popAndDiscardScope, pushScopeForParsePass } from "./parser-p-6.ts";
import { defineExportedNamespaceBinding, getOrCreateExportedNamespaceMembers, newSymbol } from "./parser-p-7.ts";
import { declareSymbol, popScope } from "./parser-p-8.ts";
import { EnumValue, LocRef, NoOptionalChain } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { NO_EXPRS } from "./tables.ts";

const BYTES__ = bytesOf("_");

function cloneTsMemberData(d: TSMemberData): TSMemberData {
  switch (d.kind) {
    case TSMemberDataKind.Property:
      return { kind: TSMemberDataKind.Property };
    case TSMemberDataKind.Namespace: {
      const m = d.value;
      return { kind: TSMemberDataKind.Namespace, value: m };
    }
    case TSMemberDataKind.EnumNumber: {
      const n = d.value;
      return { kind: TSMemberDataKind.EnumNumber, value: n };
    }
    case TSMemberDataKind.EnumString: {
      const s = d.value;
      return { kind: TSMemberDataKind.EnumString, value: s };
    }
    case TSMemberDataKind.EnumProperty:
      return { kind: TSMemberDataKind.EnumProperty };
  }
}

export function parseTypeScriptDecorators(p: P): Fixed<Expr> {
  const p2 = p;
  if (!p.typescript && !p2.options.features.standardDecorators) return NO_EXPRS;
  const decorators: Expr[] = [];
  while (p2.lexer.is(T.TAt)) {
    next(p2.lexer);
    if (p2.options.features.standardDecorators) {
      // TC39 standard decorator grammar:
      //   @Identifier
      //   @Identifier.member
      //   @Identifier.member(args)
      //   @(Expression)
      decorators.push(parseStandardDecorator(p2));
    } else {
      // Parse a new/call expression with "exprFlagTSDecorator" so we ignore
      // EIndex expressions, since they may be part of a computed property:
      //
      //   class Foo {
      //     @foo ['computed']() {}
      //   }
      //
      // This matches the behavior of the TypeScript compiler.
      let expr: Expr = EXPR_EMPTY;
      expr = parseExprWithFlags(p2, Level.New, EFlags.TsDecorator, expr);
      decorators.push(expr);
    }
  }
  return fixedOf(decorators);
}

/**
 * Parse a standard (TC39) decorator expression following the `@` token.
 *
 * DecoratorExpression:
 *   @ IdentifierReference
 *   @ DecoratorMemberExpression
 *   @ DecoratorCallExpression
 *   @ DecoratorParenthesizedExpression
 */
function parseStandardDecorator(p: P): Expr {
  const p2 = p;
  // @(Expression) — parenthesized, any expression allowed
  if (p2.lexer.is(T.TOpenParen)) {
    next(p2.lexer);
    const expr = parseExpr(p2, Level.Lowest);
    expect(p2.lexer, T.TCloseParen);
    return expr;
  }
  // Must start with an identifier
  if (!p2.lexer.is(T.TIdentifier)) {
    expect(p2.lexer, T.TIdentifier);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  const loc2 = loc(p2.lexer);
  const ident = p2.lexer.identifier;
  const ref = storeNameInRef(p2, ident);
  let expr: Expr = newExprEIdentifier(p2, ref, loc2);
  next(p2.lexer);
  loop: for (;;) {
    switch (p2.lexer.token as T) {
      case T.TExclamation:
        // Skip over TypeScript non-null assertions
        if (p2.lexer.hasNewlineBefore) break loop;
        if (!p.typescript) {
          unexpected(p2.lexer);
          throw new ThrownFailure(Failure.SyntaxError);
        }
        next(p2.lexer);
        break;
      case T.TDot:
      case T.TQuestionDot:
        // The grammar for "DecoratorMemberExpression" currently forbids "?."
        if (p2.lexer.is(T.TQuestionDot))
          p2.log.error(
            p2.source,
            range(p2.lexer),
            "Optional chaining is not allowed in decorator expressions; wrap the expression in parentheses to use it as a decorator",
          );
        next(p2.lexer);
        if (p2.lexer.is(T.TPrivateIdentifier) && p2.allowPrivateIdentifiers) {
          const name = p2.lexer.identifier;
          const nameLoc = loc(p2.lexer);
          next(p2.lexer);
          const ref2 = storeNameInRef(p2, name);
          const index = newExprEPrivateIdentifier(p2, ref2, nameLoc);
          expr = newExprEIndex(p2, new EIndex(index, expr, NoOptionalChain.None, false), loc2);
        } else {
          if (!isIdentifierOrKeyword(p2.lexer)) {
            expect(p2.lexer, T.TIdentifier);
            throw new ThrownFailure(Failure.SyntaxError);
          }
          const name = p2.lexer.identifier;
          const nameLoc = loc(p2.lexer);
          next(p2.lexer);
          expr = newExprEDot(p2, new EDot(expr, name, nameLoc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc2);
        }
        break;
      case T.TOpenParen: {
        const args = parseCallArgs(p2);
        expr = newExprECall(
          p2,
          new ECall(expr, args.list, NoOptionalChain.None, callKindOf(expr), args.loc, CallUnwrap.Never, false),
          loc2,
        );
        // The grammar for "DecoratorCallExpression" is terminal
        if (p2.lexer.is(T.TDot)) {
          p2.log.error(
            p2.source,
            range(p2.lexer),
            "A decorator call expression cannot be followed by a property access; wrap the expression in parentheses to use it as a decorator",
          );
          continue;
        }
        break loop;
      }
      default:
        // "@x<y>" / "@x.y<z>"
        if (p.typescript && skipTypeScriptTypeArguments(false, false, p2)) continue;
        break loop;
    }
  }
  return expr;
}

export function parseTypeScriptNamespaceStmt(p: P, loc2: Loc, opts: ParseStatementOptions): Stmt {
  const p2 = p;
  // "namespace foo {}";
  const nameLoc = loc(p2.lexer);
  const nameText = p2.lexer.identifier;
  next(p2.lexer);
  // Generate the namespace object
  // Arena-owned `StoreRef<TSNamespaceScope>`.
  let tsNamespace: TSNamespaceScope = getOrCreateExportedNamespaceMembers(p2, nameText, opts.isExport, false);
  let exportedMembers: BytesMap<TSNamespaceMember> = tsNamespace.exportedMembers;
  const nsMemberData: TSMemberData = { kind: TSMemberDataKind.Namespace, value: exportedMembers };
  // Declare the namespace and create the scope
  let name: LocRef = new LocRef(nameLoc, NO_REF);
  const scopeIndex = pushScopeForParsePass(p2, ScopeKind.Entry, loc2);
  p2.currentScope.tsNamespace = tsNamespace;
  const oldHasNonLocalExportDeclareInsideNamespace = p2.hasNonLocalExportDeclareInsideNamespace;
  const oldFnOrArrowData = p2.fnOrArrowDataParse.copy();
  p2.hasNonLocalExportDeclareInsideNamespace = false;
  p2.fnOrArrowDataParse = new FnOrArrowDataParse(
    -1,
    AwaitOrYield.AllowIdent,
    AwaitOrYield.AllowIdent,
    false,
    false,
    oldFnOrArrowData.isTopLevel,
    false,
    false,
    false,
    false,
    true,
    true,
    DeferredArrowArgErrors.initial(),
    false,
    false,
    false,
  );
  // Parse the statements inside the namespace
  let stmts: Stmt[] = [];
  if (p2.lexer.is(T.TDot)) {
    const dotLoc = loc(p2.lexer);
    next(p2.lexer);
    const opts2 = new ParseStatementOptions(
      null,
      lexicalDeclDefault(),
      StatementScope.Namespace,
      true,
      false,
      false,
      opts.isTypescriptDeclare,
      false,
      false,
    );
    if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
    stmts.push(parseTypeScriptNamespaceStmt(p2, dotLoc, opts2));
  } else if (opts.isTypescriptDeclare && !p2.lexer.is(T.TOpenBrace)) {
    expectOrInsertSemicolon(p2.lexer);
  } else {
    expect(p2.lexer, T.TOpenBrace);
    const opts2 = new ParseStatementOptions(
      null,
      lexicalDeclDefault(),
      StatementScope.Namespace,
      false,
      false,
      false,
      opts.isTypescriptDeclare,
      false,
      true,
    );
    stmts = parseStmtsUpTo(p2, T.TCloseBrace, opts2);
    next(p2.lexer);
  }
  const hasNonLocalExportDeclareInsideNamespace = p2.hasNonLocalExportDeclareInsideNamespace;
  p2.hasNonLocalExportDeclareInsideNamespace = oldHasNonLocalExportDeclareInsideNamespace;
  p2.fnOrArrowDataParse = oldFnOrArrowData;
  // Add any exported members from this namespace's body as members of the
  // associated namespace object.
  for (const stmt of stmts) {
    const data = stmt.data;
    switch (data.kind) {
      case StmtTag.SFunction: {
        const func = data.value;
        if ((func.func.flags & (1 << FnFlag.IsExport)) !== 0) {
          const locref = func.func.name!;
          const ref = locref.ref;
          const fnName = p2.symbols[innerIndex(ref)].originalName;
          const result = exportedMembers.set(fnName, new TSNamespaceMember(locref.loc, { kind: TSMemberDataKind.Property }));
          p2.refToTsNamespaceMember.set(keyOfRef(ref), { kind: TSMemberDataKind.Property });
        }
        break;
      }
      case StmtTag.SClass: {
        const class_ = data.value;
        if (class_.isExport) {
          const locref = class_.class_.className!;
          const ref = locref.ref;
          const className = p2.symbols[innerIndex(ref)].originalName;
          const result = exportedMembers.set(className, new TSNamespaceMember(locref.loc, { kind: TSMemberDataKind.Property }));
          p2.refToTsNamespaceMember.set(keyOfRef(ref), { kind: TSMemberDataKind.Property });
        }
        break;
      }
      case StmtTag.SNamespace: {
        const ns = data.value;
        if (ns.isExport) {
          const ref = ns.name.ref;
          const memberData = p2.refToTsNamespaceMember.get(keyOfRef(ref));
          if (memberData !== null) {
            const memberData2: TSMemberData = cloneTsMemberData(memberData);
            const nsName = p2.symbols[innerIndex(ref)].originalName;
            const result = exportedMembers.set(nsName, new TSNamespaceMember(ns.name.loc, cloneTsMemberData(memberData2)));
            p2.refToTsNamespaceMember.set(keyOfRef(ref), memberData2);
          }
        }
        break;
      }
      case StmtTag.SEnum: {
        const ns = data.value;
        if (ns.isExport) {
          const ref = ns.name.ref;
          const memberData = p2.refToTsNamespaceMember.get(keyOfRef(ref));
          if (memberData !== null) {
            const memberData2: TSMemberData = cloneTsMemberData(memberData);
            const enumName = p2.symbols[innerIndex(ref)].originalName;
            const result = exportedMembers.set(enumName, new TSNamespaceMember(ns.name.loc, cloneTsMemberData(memberData2)));
            p2.refToTsNamespaceMember.set(keyOfRef(ref), memberData2);
          }
        }
        break;
      }
      case StmtTag.SLocal: {
        const local = data.value;
        if (local.isExport) for (const decl of local.decls) defineExportedNamespaceBinding(p2, exportedMembers, decl.binding);
        break;
      }
    }
  }
  // Import assignments may be only used in type expressions, not value
  // expressions. If this is the case, the TypeScript compiler removes
  // them entirely from the output. That can cause the namespace itself
  // to be considered empty and thus be removed.
  let importEqualCount: usize = 0;
  for (const stmt of stmts) {
    const data = stmt.data;
    if (data.kind === StmtTag.SLocal) {
      const local = data.value;
      if (localOriginIsTsImportEquals(local.origin) && !local.isExport) importEqualCount++;
    }
  }
  // TypeScript omits namespaces without values. These namespaces
  // are only allowed to be used in type expressions. They are
  // allowed to be exported, but can also only be used in type
  // expressions when imported. So we shouldn't count them as a
  // real export either.
  //
  // TypeScript also strangely counts namespaces containing only
  // "export declare" statements as non-empty even though "declare"
  // statements are only type annotations. We cannot omit the namespace
  // in that case. See https://github.com/evanw/esbuild/issues/1158.
  if ((stmts.length === importEqualCount && !hasNonLocalExportDeclareInsideNamespace) || opts.isTypescriptDeclare) {
    popAndDiscardScope(p2, scopeIndex);
    if (statementScopeIsModule(opts.scope)) {
      const result = p2.localTypeNames.set(nameText, true);
    }
    return new Stmt(loc2, { kind: StmtTag.STypeScript });
  }
  let argRef: SymbolRef = NO_REF;
  if (!opts.isTypescriptDeclare) {
    if (p2.currentScope.members.get(nameText) !== null) {
      // Add a "_" to make tests easier to read, since non-bundler tests don't
      // run the renamer. Keep adding "_" until the argument does not collide
      // with a symbol declared in the namespace body: paths that skip the
      // renamer (runtime transpiler, Bun.Transpiler, `bun build --no-bundle`)
      // print symbols by their original name, so a colliding argument would
      // re-declare a block-scoped member:
      //
      //   namespace m { class m {} class _m {} }
      //
      // Candidates are built in the parse arena; the
      // chosen one becomes the symbol's original name and is freed together
      // with the rest of the AST arena.
      let underscores: usize = 1;
      let prefixed: Bytes;
      for (;;) {
        const candidate = filledBytes(underscores + nameText.length, ch("_"));
        candidate.subarray(underscores).set(nameText);
        if (p2.currentScope.members.get(candidate) === null) {
          prefixed = candidate;
          break;
        }
        underscores++;
      }
      argRef = newSymbol(p2, SymbolKind.Hoisted, prefixed);
    } else {
      // Not a member: a reference to the name inside the namespace
      // resolves to a merged sibling's export of that name first.
      argRef = newSymbol(p2, SymbolKind.Hoisted, nameText);
    }
    // Named in this scope so that no binding inside shadows it.
    p2.currentScope.generated.push(argRef);
    tsNamespace.argRef = argRef;
  }
  popScope(p2);
  if (!opts.isTypescriptDeclare) {
    name = name.withRef(declareSymbol(p2, SymbolKind.TsNamespace, nameLoc, nameText));
    p2.refToTsNamespaceMember.set(keyOfRef(name.ref), nsMemberData);
  }
  // S::Namespace.stmts is `StoreSlice<Stmt>` (arena slice). BumpVec → bump slice.
  const stmtsSlice = fixedOf(stmts);
  return new Stmt(loc2, { kind: StmtTag.SNamespace, value: new SNamespace(name, argRef, stmtsSlice, opts.isExport) });
}

export function parseTypeScriptImportEqualsStmt(
  p: P,
  loc2: Loc,
  opts: ParseStatementOptions,
  defaultNameLoc: Loc,
  defaultName: Bytes,
): Stmt {
  const p2 = p;
  expect(p2.lexer, T.TEquals);
  const kind: LocalKind = LocalKind.KConst;
  const name = p2.lexer.identifier;
  const targetRef = storeNameInRef(p2, name);
  const targetLoc = loc(p2.lexer);
  const target = newExprEIdentifier(p2, targetRef, targetLoc);
  let value: Expr = target;
  expect(p2.lexer, T.TIdentifier);
  if (isText(name, "require") && p2.lexer.is(T.TOpenParen)) {
    // "import ns = require('x')"
    next(p2.lexer);
    const pathEstr = toEString(p2.lexer);
    const pathLoc = loc(p2.lexer);
    const path = newExprEString(p2, pathEstr, pathLoc);
    expect(p2.lexer, T.TStringLiteral);
    expect(p2.lexer, T.TCloseParen);
    if (!opts.isTypescriptDeclare) {
      const args = fixedOf([path]);
      const closeParenLoc = loc(p2.lexer);
      value = newExprECall(
        p2,
        new ECall(target, args, NoOptionalChain.None, callKindOf(target), closeParenLoc, CallUnwrap.Never, false),
        loc2,
      );
    }
  } else {
    // "import Foo = Bar"
    // "import Foo = Bar.Baz"
    let prevValue: Expr = value;
    while (p2.lexer.is(T.TDot)) {
      next(p2.lexer);
      const dotName = p2.lexer.identifier;
      const dotNameLoc = loc(p2.lexer);
      value = newExprEDot(p2, new EDot(prevValue, dotName, dotNameLoc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc2);
      expect(p2.lexer, T.TIdentifier);
      prevValue = value;
    }
  }
  expectOrInsertSemicolon(p2.lexer);
  if (opts.isTypescriptDeclare) {
    // "import type foo = require('bar');"
    // "import type foo = bar.baz;"
    return new Stmt(loc2, { kind: StmtTag.STypeScript });
  }
  const ref = declareSymbol(p2, SymbolKind.Constant, defaultNameLoc, defaultName);
  const binding = new Binding(defaultNameLoc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
  const decls = fixedOf([new Decl(binding, value)]);
  return new Stmt(loc2, { kind: StmtTag.SLocal, value: new SLocal(kind, decls, opts.isExport, LocalOrigin.TsImportEquals) });
}

export function parseTypescriptEnumStmt(p: P, loc2: Loc, opts: ParseStatementOptions): Stmt {
  const p2 = p;
  expect(p2.lexer, T.TEnum);
  const nameLoc = loc(p2.lexer);
  const nameText = p2.lexer.identifier;
  expect(p2.lexer, T.TIdentifier);
  let name: LocRef = new LocRef(nameLoc, NO_REF);
  // Generate the namespace object
  let argRef: SymbolRef = NO_REF;
  let tsNamespace: TSNamespaceScope = getOrCreateExportedNamespaceMembers(p2, nameText, opts.isExport, true);
  let exportedMembers: BytesMap<TSNamespaceMember> = tsNamespace.exportedMembers;
  // Declare the enum and create the scope
  const scopeIndex = p2.scopesInOrder.length;
  if (!opts.isTypescriptDeclare) {
    name = name.withRef(declareSymbol(p2, SymbolKind.TsEnum, nameLoc, nameText));
    pushScopeForParsePass(p2, ScopeKind.Entry, loc2);
    p2.currentScope.tsNamespace = tsNamespace;
    // Overwrite allowed: on a forbidden redeclaration `declare_symbol` returns
    // the existing ref for every colliding enum, so the key repeats; the value
    // is the same map `get_or_create_exported_namespace_members` already reused.
    p2.refToTsNamespaceMember.set(keyOfRef(name.ref), { kind: TSMemberDataKind.Namespace, value: exportedMembers });
  }
  expect(p2.lexer, T.TOpenBrace);
  const oldFnOrArrowData = p2.fnOrArrowDataParse.copy();
  p2.fnOrArrowDataParse = new FnOrArrowDataParse(
    -1,
    AwaitOrYield.AllowIdent,
    AwaitOrYield.AllowIdent,
    false,
    false,
    oldFnOrArrowData.isTopLevel,
    false,
    false,
    false,
    false,
    false,
    true,
    DeferredArrowArgErrors.initial(),
    false,
    false,
    false,
  );
  // Parse the body
  const values: EnumValue[] = [];
  while (!p2.lexer.is(T.TCloseBrace)) {
    const value = new EnumValue(loc(p2.lexer), NO_REF, NOTHING, null);
    // Parse the name
    let needsSymbol: boolean;
    if (p2.lexer.is(T.TStringLiteral)) {
      // `slice8()` is currently duplicated in E.rs (two impl blocks);
      // read `.data` directly — `to_utf8_e_string` guarantees `is_utf16 == false`.
      const estr = toUtf8EString(p2.lexer);
      value.name = estr.data;
      needsSymbol = isIdentifier(value.name);
    } else if (isIdentifierOrKeyword(p2.lexer)) {
      value.name = p2.lexer.identifier;
      needsSymbol = true;
    } else {
      expect(p2.lexer, T.TIdentifier);
      // error early, name is still `undefined`
      throw new ThrownFailure(Failure.SyntaxError);
    }
    next(p2.lexer);
    // Identifiers can be referenced by other values
    if (!opts.isTypescriptDeclare && needsSymbol) value.ref = declareSymbol(p2, SymbolKind.Other, value.loc, value.name);
    // Parse the initializer
    if (p2.lexer.is(T.TEquals)) {
      next(p2.lexer);
      value.value = parseExpr(p2, Level.Comma);
    }
    const { name: valueName, loc: valueLoc } = value;
    values.push(value);
    const result = exportedMembers.set(valueName, new TSNamespaceMember(valueLoc, { kind: TSMemberDataKind.EnumProperty }));
    if (!p2.lexer.is(T.TComma) && !p2.lexer.is(T.TSemicolon)) break;
    next(p2.lexer);
  }
  p2.fnOrArrowDataParse = oldFnOrArrowData;
  if (!opts.isTypescriptDeclare) {
    if (p2.currentScope.members.get(nameText) !== null) {
      const prefixed = concatenated([BYTES__, nameText]);
      const prefixed2 = prefixed;
      argRef = newSymbol(p2, SymbolKind.Hoisted, prefixed2);
      p2.currentScope.generated.push(argRef);
    } else {
      argRef = declareSymbol(p2, SymbolKind.Hoisted, nameLoc, nameText);
    }
    p2.refToTsNamespaceMember.set(keyOfRef(argRef), { kind: TSMemberDataKind.Namespace, value: exportedMembers });
    tsNamespace.argRef = argRef;
    popScope(p2);
  }
  expect(p2.lexer, T.TCloseBrace);
  if (opts.isTypescriptDeclare) {
    if (statementScopeIsNamespace(opts.scope) && opts.isExport) p2.hasNonLocalExportDeclareInsideNamespace = true;
    return new Stmt(loc2, { kind: StmtTag.STypeScript });
  }
  // Save these for when we do out-of-order enum visiting
  //
  // Make a copy of "scopesInOrder" instead of a slice or index since
  // the original array may be flattened in the future by
  // "popAndFlattenScope"
  let scopeOrderClone: Fixed<ScopeOrder>;
  scopeOrderClone2: {
    let count: usize = 0;
    for (let i = scopeIndex; i < p2.scopesInOrder.length; i++) {
      const i2 = p2.scopesInOrder[i];
      if (i2 !== null) count++;
    }
    const items: ScopeOrder[] = [];
    for (let i = scopeIndex; i < p2.scopesInOrder.length; i++) {
      const item = p2.scopesInOrder[i];
      if (item === null) continue;
      items.push(item);
    }
    scopeOrderClone = fixedOf(items);
    break scopeOrderClone2;
  }
  // debug-assert no prior entry.
  // Stored as `&'a [ScopeOrder]`; the visit pass only reads these, so
  // `scope_order_to_visit` may alias the same arena slice freely.
  const prev = p2.scopesInOrderForEnum.set(loc2, scopeOrderClone);
  return new Stmt(loc2, { kind: StmtTag.SEnum, value: new SEnum(name, argRef, fixedOf(values), opts.isExport) });
}
