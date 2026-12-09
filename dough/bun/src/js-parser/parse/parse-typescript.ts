"use on demand";
import { type Bytes, NOTHING, isText } from "../../../rust/bytes.ts";
import { Ref, unfailing } from "../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Identifier as AstBIdentifier } from "../../ast/b.ts";
import { Call, CallUnwrap, Dot, type EString, Index, callKindOf } from "../../ast/e.ts";
import { EFlags, EXPR_EMPTY, type Expr, identifierIntoDataStore, privateIdentifierIntoDataStore } from "../../ast/expr.ts";
import { Decl } from "../../ast/g.ts";
import { type AstRef, FlagsFunction, LOC_EMPTY, type Loc, REF_NONE, refInnerIndex } from "../../ast/index.ts";
import { T } from "../../ast/lexer-tables.ts";
import { EnumValue, LocRef, storeRefAsPtr } from "../../ast/nodes.ts";
import { Level } from "../../ast/op.ts";
import {
  type Class,
  Enum,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  Namespace,
  type SFunction,
  TypeScript,
  localOriginIsTsImportEquals,
} from "../../ast/s.ts";
import { Kind as AstScopeKind, membersContainsKey } from "../../ast/scope.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { type Data as AstTsData, DataKind as AstTsDataKind, TSNamespaceMember, type TSNamespaceScope } from "../../ast/ts.ts";
import { babyVecIntoBumpSlice, babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import { cat } from "../../bun-core/string/immutable.ts";
import type { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { vecAppend, vecInitOne, vecInitOne2, vecSlice } from "../../collections/vec-ext.ts";
import { autoHashContextCtxEql_AstRef, autoHashContextCtxHash_AstRef } from "../../collections/zig-hash-map.ts";
import type { OfBytes3 } from "../../common/manuals.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ErrorKind, ThrownJsParserErrorError, viaJsParserLexerError } from "../error.ts";
import {
  b,
  currentScope,
  currentScopeMut,
  declareSymbol,
  defineExportedNamespaceBinding,
  getOrCreateExportedNamespaceMembers,
  newExpr,
  newSymbol,
  pLog,
  pS,
  popAndDiscardScope,
  popScope,
  pushScopeForParsePass,
  storeNameInRef,
} from "../p.ts";
import type { P } from "./index.ts";
import {
  AwaitOrYield,
  DeferredArrowArgErrors,
  FnOrArrowDataParse,
  LexicalDecl,
  ParseStatementOptions,
  type ScopeOrder,
  StatementScope,
  statementScopeIsModule,
  statementScopeIsNamespace,
} from "../parser.ts";
import { allocSliceCopy2, allocSliceFillCopy_U8 } from "../../model/alloc/mimalloc-arena.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { toEString } from "../../model/js-parser/lexer.ts";

const A_DECORATOR_CALL: Bytes = letters(
  "A decorator call expression cannot be followed by a property access; wrap the expression in parentheses to use it as a decorator",
);

const OPTIONAL_CHAINING_IS: Bytes = letters(
  "Optional chaining is not allowed in decorator expressions; wrap the expression in parentheses to use it as a decorator",
);

function cloneTsMemberData(d: AstTsData): AstTsData {
  "use inline";
  switch (d.kind) {
    case AstTsDataKind.Property:
      return { kind: AstTsDataKind.Property };
    case AstTsDataKind.Namespace:
      return { kind: AstTsDataKind.Namespace, value: d.value };
    case AstTsDataKind.EnumNumber:
      return { kind: AstTsDataKind.EnumNumber, value: d.value };
    case AstTsDataKind.EnumString:
      return { kind: AstTsDataKind.EnumString, value: d.value };
    case AstTsDataKind.EnumProperty:
      return { kind: AstTsDataKind.EnumProperty };
  }
}

export function parseTypeScriptDecorators<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
): Lasting<Expr[]> {
  if (!self.typescript && !self.options.features.standardDecorators) return [];
  const decorators = pinned(new Vec<Expr>());
  while (self.lexer.token === T.TAt) {
    viaJsParserLexerError(() => self.lexer.next());
    if (self.options.features.standardDecorators) {
      // TC39 standard decorator grammar:
      //   @Identifier
      //   @Identifier.member
      //   @Identifier.member(args)
      //   @(Expression)
      decorators.push(parseStandardDecorator(self));
    } else {
      // Parse a new/call expression with "exprFlagTSDecorator" so we ignore
      // EIndex expressions, since they may be part of a computed property:
      //
      //   class Foo {
      //     @foo ['computed']() {}
      //   }
      //
      // This matches the behavior of the TypeScript compiler.
      let expr = EXPR_EMPTY;
      const ref = new Ref<Expr>(expr);
      try {
        self.parseExprWithFlags(Level.New, EFlags.TsDecorator, ref);
      } finally {
        expr = ref.value;
      }
      decorators.push(expr);
    }
  }
  return babyVecIntoBumpSliceMut(decorators);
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
function parseStandardDecorator<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): Expr {
  // @(Expression) — parenthesized, any expression allowed
  if (self.lexer.token === T.TOpenParen) {
    viaJsParserLexerError(() => self.lexer.next());
    const expr = self.parseExpr(Level.Lowest);
    viaJsParserLexerError(() => self.lexer.expect(T.TCloseParen));
    return expr;
  }
  // Must start with an identifier
  if ((self.lexer.token as T) !== T.TIdentifier) {
    viaJsParserLexerError(() => self.lexer.expect(T.TIdentifier));
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  const loc = self.lexer.loc();
  const ident = self.lexer.identifier;
  const ref_ = storeNameInRef(self, ident);
  let expr = newExpr(self, ref_, loc, identifierIntoDataStore);
  viaJsParserLexerError(() => self.lexer.next());
  outer: for (;;) {
    switch (self.lexer.token as T) {
      case T.TExclamation:
        // Skip over TypeScript non-null assertions
        if (self.lexer.hasNewlineBefore) break outer;
        if (!self.typescript) {
          viaJsParserLexerError(() => self.lexer.unexpected());
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        viaJsParserLexerError(() => self.lexer.next());
        break;
      case T.TDot:
      case T.TQuestionDot:
        // The grammar for "DecoratorMemberExpression" currently forbids "?."
        if ((self.lexer.token as T) === T.TQuestionDot) pLog(self).addRangeError(self.source, self.lexer.range(), OPTIONAL_CHAINING_IS);
        viaJsParserLexerError(() => self.lexer.next());
        if ((self.lexer.token as T) === T.TPrivateIdentifier && self.allowPrivateIdentifiers) {
          const name = self.lexer.identifier;
          const nameLoc = self.lexer.loc();
          viaJsParserLexerError(() => self.lexer.next());
          const ref2 = storeNameInRef(self, name);
          const index = newExpr(self, ref2, nameLoc, privateIdentifierIntoDataStore);
          expr = newExpr(
            self,
            pinned(new Index(index, /* target */ expr, /* optionalChain */ null, /* isImportPropertyUse */ false)),
            loc,
            ownIntoDataStore,
          );
        } else {
          if (!self.lexer.isIdentifierOrKeyword()) {
            viaJsParserLexerError(() => self.lexer.expect(T.TIdentifier));
            throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
          }
          const name = self.lexer.identifier;
          const nameLoc = self.lexer.loc();
          viaJsParserLexerError(() => self.lexer.next());
          expr = newExpr(
            self,
            pinned(
              new Dot(
                /* target */ expr,
                name,
                nameLoc,
                /* optionalChain */ null,
                /* canBeRemovedIfUnused */ false,
                /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* isImportPropertyUse */ false,
              ),
            ),
            loc,
            ownIntoDataStore,
          );
        }
        break;
      case T.TOpenParen: {
        const args = self.parseCallArgs();
        expr = newExpr(
          self,
          pinned(
            new Call(
              /* target */ expr,
              args.list.moved(),
              /* optionalChain */ null,
              callKindOf(expr),
              args.loc,
              /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* wasJsxElement */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        // The grammar for "DecoratorCallExpression" is terminal
        if ((self.lexer.token as T) === T.TDot) {
          pLog(self).addRangeError(self.source, self.lexer.range(), A_DECORATOR_CALL);
          continue;
        }
        break outer;
      }
      default:
        // "@x<y>" / "@x.y<z>"
        if (self.typescript && self.skipTypeScriptTypeArguments(false, false)) continue;
        break outer;
    }
  }
  return expr;
}

export function parseTypeScriptNamespaceStmt<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  loc: Loc,
  opts: Pinned<ParseStatementOptions>,
): Stmt {
  // "namespace foo {}";
  const nameLoc = self.lexer.loc();
  const nameText = self.lexer.identifier;
  viaJsParserLexerError(() => self.lexer.next());
  // Generate the namespace object
  // Arena-owned `StoreRef<TSNamespaceScope>`.
  const tsNamespace = getOrCreateExportedNamespaceMembers(self, nameText, opts.isExport, false);
  const exportedMembers = storeRefAsPtr<Pinned<TSNamespaceScope>>(tsNamespace)!.exportedMembers;
  const nsMemberData: AstTsData = { kind: AstTsDataKind.Namespace, value: exportedMembers };
  // Declare the namespace and create the scope
  let name: LocRef = new LocRef(nameLoc, REF_NONE);
  const scopeIndex = pushScopeForParsePass(self, AstScopeKind.Entry, loc);
  currentScopeMut(self).tsNamespace = tsNamespace;
  const oldHasNonLocalExportDeclareInsideNamespace = self.hasNonLocalExportDeclareInsideNamespace;
  const oldFnOrArrowData = pinned(self.fnOrArrowDataParse.clone());
  self.hasNonLocalExportDeclareInsideNamespace = false;
  // parse_fn.rs reads is_top_level to consume a react-hooks
  // suppression after a namespace member function; every other
  // consumer is gated on allow_await == AllowExpr (AllowIdent here).
  self.fnOrArrowDataParse.become(
    new FnOrArrowDataParse(
      /* needsAsyncLoc */ LOC_EMPTY,
      /* allowAwait */ AwaitOrYield.AllowIdent,
      /* allowYield */ AwaitOrYield.AllowIdent,
      /* allowSuperCall */ false,
      /* allowSuperProperty */ false,
      oldFnOrArrowData.isTopLevel,
      /* isConstructor */ false,
      /* isTypescriptDeclare */ false,
      /* hasArgumentDecorators */ false,
      /* hasDecorators */ false,
      /* isReturnDisallowed */ true,
      /* isThisDisallowed */ true,
      DeferredArrowArgErrors.default(),
      /* trackArrowArgErrors */ false,
      /* allowMissingBodyForTypeScript */ false,
      /* allowTsDecorators */ false,
    ),
  );
  // Parse the statements inside the namespace
  let stmts: Pinned<Vec<Stmt>> = new Vec<Stmt>();
  if (self.lexer.token === T.TDot) {
    const dotLoc = self.lexer.loc();
    viaJsParserLexerError(() => self.lexer.next());
    const opts2 = pinned(
      new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.Forbid,
        StatementScope.Namespace,
        /* isExport */ true,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        opts.isTypescriptDeclare,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ false,
      ),
    );
    if (!isSafeToRecurse(self.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    stmts.push(parseTypeScriptNamespaceStmt(self, dotLoc, opts2));
  } else if (opts.isTypescriptDeclare && (self.lexer.token as T) !== T.TOpenBrace) {
    viaJsParserLexerError(() => self.lexer.expectOrInsertSemicolon());
  } else {
    viaJsParserLexerError(() => self.lexer.expect(T.TOpenBrace));
    // The body becomes a function body when the namespace is lowered, and tsc keeps its prologue.
    const opts2 = pinned(
      new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.Forbid,
        StatementScope.Namespace,
        /* isExport */ false,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        opts.isTypescriptDeclare,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ true,
      ),
    );
    stmts = self.parseStmtsUpTo(T.TCloseBrace, opts2);
    viaJsParserLexerError(() => self.lexer.next());
  }
  const hasNonLocalExportDeclareInsideNamespace = self.hasNonLocalExportDeclareInsideNamespace;
  self.hasNonLocalExportDeclareInsideNamespace = oldHasNonLocalExportDeclareInsideNamespace;
  self.fnOrArrowDataParse.become(oldFnOrArrowData);
  // Add any exported members from this namespace's body as members of the
  // associated namespace object.
  for (const stmt of stmts.all()) {
    const data = stmt.data;
    switch (data.kind) {
      case AstStmtDataKind.SFunction: {
        const func = data.value;
        const function_ = storeRefAsPtr<Pinned<SFunction>>(func)!;
        if ((function_.func.flags & (1 << FlagsFunction.IsExport)) !== 0) {
          const locref = storeRefAsPtr<Pinned<SFunction>>(func)!.func.name!;
          const ref_ = locref.ref_;
          const fnName = self.symbols.room[refInnerIndex(ref_)].originalName;
          storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!.put(
            fnName,
            new TSNamespaceMember(locref.loc, { kind: AstTsDataKind.Property }),
          );
          self.refToTsNamespaceMember.insert(ref_, { kind: AstTsDataKind.Property });
        }
        break;
      }
      case AstStmtDataKind.SClass: {
        const class_ = data.value;
        if (storeRefAsPtr<Pinned<Class>>(class_)!.isExport) {
          const locref = storeRefAsPtr<Pinned<Class>>(class_)!.class_.className!;
          const ref_ = locref.ref_;
          const className = self.symbols.room[refInnerIndex(ref_)].originalName;
          storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!.put(
            className,
            new TSNamespaceMember(locref.loc, { kind: AstTsDataKind.Property }),
          );
          self.refToTsNamespaceMember.insert(ref_, { kind: AstTsDataKind.Property });
        }
        break;
      }
      case AstStmtDataKind.SNamespace: {
        const ns = data.value;
        if (storeRefAsPtr<Pinned<Namespace>>(ns)!.isExport) {
          const ref_ = storeRefAsPtr<Pinned<Namespace>>(ns)!.name.ref_;
          const memberData = self.refToTsNamespaceMember.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          if (memberData !== null) {
            const memberData2 = cloneTsMemberData(memberData);
            const nsName = self.symbols.room[refInnerIndex(ref_)].originalName;
            const ptr = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!;
            const data = cloneTsMemberData(memberData2);
            const loc = storeRefAsPtr<Pinned<Namespace>>(ns)!.name.loc;
            ptr.put(nsName, new TSNamespaceMember(loc, data));
            self.refToTsNamespaceMember.insert(ref_, memberData2);
          }
        }
        break;
      }
      case AstStmtDataKind.SEnum: {
        const ns = data.value;
        if (storeRefAsPtr<Pinned<Enum>>(ns)!.isExport) {
          const ref_ = storeRefAsPtr<Pinned<Enum>>(ns)!.name.ref_;
          const memberData = self.refToTsNamespaceMember.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          if (memberData !== null) {
            const memberData2 = cloneTsMemberData(memberData);
            const enumName = self.symbols.room[refInnerIndex(ref_)].originalName;
            const ptr = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!;
            const data = cloneTsMemberData(memberData2);
            const loc = storeRefAsPtr<Pinned<Enum>>(ns)!.name.loc;
            ptr.put(enumName, new TSNamespaceMember(loc, data));
            self.refToTsNamespaceMember.insert(ref_, memberData2);
          }
        }
        break;
      }
      case AstStmtDataKind.SLocal: {
        const local = data.value;
        if (storeRefAsPtr<Pinned<Local>>(local)!.isExport) {
          for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
            defineExportedNamespaceBinding(
              self,
              storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!,
              decl.binding,
            );
          }
        }
        break;
      }
    }
  }
  // Import assignments may be only used in type expressions, not value
  // expressions. If this is the case, the TypeScript compiler removes
  // them entirely from the output. That can cause the namespace itself
  // to be considered empty and thus be removed.
  let importEqualCount: usize = 0;
  for (const stmt of stmts.all()) {
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SLocal) {
      const local = data.value;
      if (localOriginIsTsImportEquals(storeRefAsPtr<Pinned<Local>>(local)!.origin) && !storeRefAsPtr<Pinned<Local>>(local)!.isExport)
        importEqualCount++;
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
    popAndDiscardScope(self, scopeIndex);
    if (statementScopeIsModule(opts.scope)) self.localTypeNames.put<typeof OfBytes3>(nameText, true);
    return pS(self, new TypeScript(), loc);
  }
  let argRef = REF_NONE;
  if (!opts.isTypescriptDeclare) {
    // Avoid a collision with the namespace closure argument variable if the
    // namespace exports a symbol with the same name as the namespace itself:
    //
    //   namespace foo {
    //     export let foo = 123
    //     console.log(foo)
    //   }
    //
    // TypeScript generates the following code in this case:
    //
    //   var foo;
    //   (function (foo_1) {
    //     foo_1.foo = 123;
    //     console.log(foo_1.foo);
    //   })(foo || (foo = {}));
    //
    if (membersContainsKey(currentScope(self).members, nameText)) {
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
        const candidate = allocSliceFillCopy_U8(underscores + nameText.length, ch("_"));
        candidate.set(nameText, underscores);
        if (!membersContainsKey(currentScope(self).members, candidate)) {
          prefixed = candidate;
          break;
        }
        underscores++;
      }
      // Not a member: a reference to the name inside the namespace
      // resolves to a merged sibling's export of that name first.
      argRef = newSymbol(self, AstSymbolKind.Hoisted, prefixed);
    } else {
      argRef = newSymbol(self, AstSymbolKind.Hoisted, nameText);
    }
    // Named in this scope so that no binding inside shadows it.
    vecAppend<AstRef>(currentScopeMut(self).generated, argRef);
    storeRefAsPtr<Pinned<TSNamespaceScope>>(tsNamespace)!.argRef = argRef;
  }
  popScope(self);
  if (!opts.isTypescriptDeclare) {
    const next = declareSymbol(self, AstSymbolKind.TsNamespace, nameLoc, nameText);
    name = name.withRef(next);
    self.refToTsNamespaceMember.insert(name.ref_, nsMemberData);
  }
  // S::Namespace.stmts is `StoreSlice<Stmt>` (arena slice). BumpVec → bump slice.
  const stmtsSlice = babyVecIntoBumpSliceMut(stmts);
  return pS(self, pinned(new Namespace(name, argRef, stmtsSlice, opts.isExport)), loc);
}

export function parseTypeScriptImportEqualsStmt<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  loc: Loc,
  opts: Pinned<ParseStatementOptions>,
  defaultNameLoc: Loc,
  defaultName: Bytes,
): Stmt {
  viaJsParserLexerError(() => self.lexer.expect(T.TEquals));
  const name = self.lexer.identifier;
  const targetRef = storeNameInRef(self, name);
  const targetLoc = self.lexer.loc();
  const target = newExpr(self, targetRef, targetLoc, identifierIntoDataStore);
  let value = target;
  viaJsParserLexerError(() => self.lexer.expect(T.TIdentifier));
  if (isText(name, "require") && self.lexer.token === T.TOpenParen) {
    // "import ns = require('x')"
    viaJsParserLexerError(() => self.lexer.next());
    const pathEstr: Pinned<EString> = viaJsParserLexerError(() => toEString(self.lexer));
    const pathLoc = self.lexer.loc();
    const path = newExpr(self, pathEstr, pathLoc, ownIntoDataStore);
    viaJsParserLexerError(() => self.lexer.expect(T.TStringLiteral));
    viaJsParserLexerError(() => self.lexer.expect(T.TCloseParen));
    if (!opts.isTypescriptDeclare) {
      const args = pinned(vecInitOne2(path));
      const closeParenLoc = self.lexer.loc();
      value = newExpr(
        self,
        pinned(
          new Call(
            target,
            args.moved(),
            /* optionalChain */ null,
            callKindOf(target),
            closeParenLoc,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
  } else {
    // "import Foo = Bar"
    // "import Foo = Bar.Baz"
    let prevValue = value;
    while (self.lexer.token === T.TDot) {
      viaJsParserLexerError(() => self.lexer.next());
      const dotName = self.lexer.identifier;
      const dotNameLoc = self.lexer.loc();
      value = newExpr(
        self,
        pinned(
          new Dot(
            /* target */ prevValue,
            dotName,
            dotNameLoc,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      viaJsParserLexerError(() => self.lexer.expect(T.TIdentifier));
      prevValue = value;
    }
  }
  viaJsParserLexerError(() => self.lexer.expectOrInsertSemicolon());
  // "import type foo = require('bar');"
  // "import type foo = bar.baz;"
  if (opts.isTypescriptDeclare) return pS(self, new TypeScript(), loc);
  const ref_ = unfailing(() => declareSymbol(self, AstSymbolKind.Constant, defaultNameLoc, defaultName), ThrownJsParserErrorError);
  const binding = b(self, pinned(new AstBIdentifier(ref_)), defaultNameLoc);
  const decls = pinned(vecInitOne(pinned(new Decl(binding, value))));
  return pS(self, pinned(new Local(AstSKind.KConst, decls.moved(), opts.isExport, LocalOrigin.TsImportEquals)), loc);
}

export function parseTypescriptEnumStmt<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  loc: Loc,
  opts: Pinned<ParseStatementOptions>,
): Stmt {
  viaJsParserLexerError(() => self.lexer.expect(T.TEnum));
  const nameLoc = self.lexer.loc();
  const nameText = self.lexer.identifier;
  viaJsParserLexerError(() => self.lexer.expect(T.TIdentifier));
  let name: LocRef = new LocRef(nameLoc, REF_NONE);
  // Generate the namespace object
  let argRef = REF_NONE;
  const tsNamespace = getOrCreateExportedNamespaceMembers(self, nameText, opts.isExport, true);
  const exportedMembers = storeRefAsPtr<Pinned<TSNamespaceScope>>(tsNamespace)!.exportedMembers;
  // Declare the enum and create the scope
  const scopeIndex = self.scopesInOrder.length;
  if (!opts.isTypescriptDeclare) {
    const next = declareSymbol(self, AstSymbolKind.TsEnum, nameLoc, nameText);
    name = name.withRef(next);
    pushScopeForParsePass(self, AstScopeKind.Entry, loc);
    currentScopeMut(self).tsNamespace = tsNamespace;
    // Overwrite allowed: on a forbidden redeclaration `declareSymbol` returns
    // the existing ref for every colliding enum, so the key repeats; the value
    // is the same map `getOrCreateExportedNamespaceMembers` already reused.
    self.refToTsNamespaceMember.insert(name.ref_, { kind: AstTsDataKind.Namespace, value: exportedMembers });
  }
  viaJsParserLexerError(() => self.lexer.expect(T.TOpenBrace));
  const oldFnOrArrowData = pinned(self.fnOrArrowDataParse.clone());
  // See the namespace body: preserve is_top_level for parse_fn.rs's
  // react-hooks suppression consume.
  self.fnOrArrowDataParse.become(
    new FnOrArrowDataParse(
      /* needsAsyncLoc */ LOC_EMPTY,
      /* allowAwait */ AwaitOrYield.AllowIdent,
      /* allowYield */ AwaitOrYield.AllowIdent,
      /* allowSuperCall */ false,
      /* allowSuperProperty */ false,
      oldFnOrArrowData.isTopLevel,
      /* isConstructor */ false,
      /* isTypescriptDeclare */ false,
      /* hasArgumentDecorators */ false,
      /* hasDecorators */ false,
      /* isReturnDisallowed */ false,
      /* isThisDisallowed */ true,
      DeferredArrowArgErrors.default(),
      /* trackArrowArgErrors */ false,
      /* allowMissingBodyForTypeScript */ false,
      /* allowTsDecorators */ false,
    ),
  );
  // Parse the body
  const values = pinned(new Vec<Pinned<EnumValue>>());
  while (self.lexer.token !== T.TCloseBrace) {
    const value = pinned(new EnumValue(self.lexer.loc(), REF_NONE, /* name */ NOTHING, /* value */ null));
    // Parse the name
    let needsSymbol: boolean;
    if ((self.lexer.token as T) === T.TStringLiteral) {
      // `slice8()` is currently duplicated in E.rs (two impl blocks);
      // read `.data` directly — `toUtf8EString` guarantees `is_utf16 == false`.
      const estr: Pinned<EString> = viaJsParserLexerError(() => self.lexer.toUtf8EString());
      value.name = estr.data;
      needsSymbol = isIdentifier(value.name);
    } else if (self.lexer.isIdentifierOrKeyword()) {
      value.name = self.lexer.identifier;
      needsSymbol = true;
    } else {
      viaJsParserLexerError(() => self.lexer.expect(T.TIdentifier));
      // error early, name is still `undefined`
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    viaJsParserLexerError(() => self.lexer.next());
    // Identifiers can be referenced by other values
    if (!opts.isTypescriptDeclare && needsSymbol) value.ref_ = declareSymbol(self, AstSymbolKind.Other, value.loc, value.name);
    // Parse the initializer
    if ((self.lexer.token as T) === T.TEquals) {
      viaJsParserLexerError(() => self.lexer.next());
      value.value = self.parseExpr(Level.Comma);
    }
    const { name: valueName, loc: valueLoc } = value;
    values.push(value);
    storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!.put(
      valueName,
      new TSNamespaceMember(valueLoc, { kind: AstTsDataKind.EnumProperty }),
    );
    if ((self.lexer.token as T) !== T.TComma && (self.lexer.token as T) !== T.TSemicolon) break;
    viaJsParserLexerError(() => self.lexer.next());
  }
  self.fnOrArrowDataParse.become(oldFnOrArrowData);
  if (!opts.isTypescriptDeclare) {
    // Avoid a collision with the enum closure argument variable if the
    // enum exports a symbol with the same name as the enum itself:
    //
    //   enum foo {
    //     foo = 123,
    //     bar = foo,
    //   }
    //
    // TypeScript generates the following code in this case:
    //
    //   var foo;
    //   (function (foo) {
    //     foo[foo["foo"] = 123] = "foo";
    //     foo[foo["bar"] = 123] = "bar";
    //   })(foo || (foo = {}));
    //
    // Whereas in this case:
    //
    //   enum foo {
    //     bar = foo as any,
    //   }
    //
    // TypeScript generates the following code:
    //
    //   var foo;
    //   (function (foo) {
    //     foo[foo["bar"] = foo] = "bar";
    //   })(foo || (foo = {}));
    if (membersContainsKey(currentScope(self).members, nameText)) {
      // Add a "_" to make tests easier to read, since non-bundler tests don't
      // run the renamer. For external-facing things the renamer will avoid
      // collisions automatically so this isn't important for correctness.
      // PERF: strings::cat heap-allocates — could allocate into p.arena.
      const prefixed = cat(letters("_"), nameText);
      const prefixed2 = allocSliceCopy2(prefixed);
      argRef = newSymbol(self, AstSymbolKind.Hoisted, prefixed2);
      vecAppend<AstRef>(currentScopeMut(self).generated, argRef);
    } else {
      argRef = unfailing(() => declareSymbol(self, AstSymbolKind.Hoisted, nameLoc, nameText), ThrownJsParserErrorError);
    }
    self.refToTsNamespaceMember.insert(argRef, { kind: AstTsDataKind.Namespace, value: exportedMembers });
    storeRefAsPtr<Pinned<TSNamespaceScope>>(tsNamespace)!.argRef = argRef;
    popScope(self);
  }
  viaJsParserLexerError(() => self.lexer.expect(T.TCloseBrace));
  if (opts.isTypescriptDeclare) {
    if (statementScopeIsNamespace(opts.scope) && opts.isExport) self.hasNonLocalExportDeclareInsideNamespace = true;
    return pS(self, new TypeScript(), loc);
  }
  // Save these for when we do out-of-order enum visiting
  //
  // Make a copy of "scopesInOrder" instead of a slice or index since
  // the original array may be flattened in the future by
  // "popAndFlattenScope"
  let scopeOrderClone: Lasting<ScopeOrder[]>;
  let count: usize = 0;
  for (let i = scopeIndex; i < self.scopesInOrder.length; i++) {
    const i2 = self.scopesInOrder.room[i];
    if (i2 !== null) count++;
  }
  const babyVec = pinned(roomy<ScopeOrder>(count));
  for (let i = scopeIndex; i < self.scopesInOrder.length; i++) {
    const item = self.scopesInOrder.room[i];
    if (item === null) continue;
    babyVec.push(item);
  }
  scopeOrderClone = babyVecIntoBumpSlice(babyVec);
  // debug-assert no prior entry.
  // Stored as `&'a [ScopeOrder]`; the visit pass only reads these, so
  // `scopeOrderToVisit` may alias the same arena slice freely.
  self.scopesInOrderForEnum.insertLoc(loc, scopeOrderClone);
  return pS(self, pinned(new Enum(name, argRef, babyVecIntoBumpSliceMut(values), opts.isExport)), loc);
}
