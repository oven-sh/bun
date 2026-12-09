"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecCopied } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import {
  AliasTargetKind,
  CheckerAsEntityNameLookup,
  GET_INDEX_TYPE_EX_TABLE,
  checkerUnion,
  flagsOfAliasTarget,
  getSymbol,
  getSymbolFlags,
  symbolFromVariable,
  typeOfExpr,
  typeOfSymbol,
} from "../../ahead.ts";
import { ownToNode } from "../../common/traits.ts";
import { type SemaAtom, atomIsSome, empty, export_equals } from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  ParentKind,
  type PatParent,
  PatParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_MODULE_MEMBER,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_VALUE,
  type ScopeId,
  type SymFlags,
  type SymbolId,
  symbolIdIsNone,
} from "../bind/index.ts";
import { memberContainer } from "./aot/diagnostic-subject.ts";
import { isComputedNameNeverChecked, isNeverChecked } from "./check-source-file.ts";
import { uncheckedJsdocTypes } from "./decl.ts";
import type { Enclosing } from "./enclosing-declaration.ts";
import { isClose } from "./errors.ts";
import { aliasesErrorAboutTypeOnly, aliasesTypeOnlyRelated } from "./errors-aliases.ts";
import { sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, exprsByKind, isAny } from "./index.ts";
import { nameOfObjectLiteral, propToString, symbolToString, symbolToStringAt } from "./print.ts";
import { distanceOfCandidate, runesOf } from "./regexp-scanner.ts";
import { isAssignable } from "./relate.ts";
import { spanOfToken } from "./related.ts";
import { getPropertyOfType, typeOfProp } from "./shape.ts";
import { type Arg, ArgKind, type Reported, error, errorAt } from "./sink.ts";
import { endOfExpr, endOfNameAt, endOfNode, startOfErrorRange } from "./spans.ts";
import type { AliasTarget } from "./symbols.ts";
import {
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FileKind,
  type NameId,
  type PatId,
  PropKeyKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type TextRange,
  fileInIsInJsdoc,
  isParenthesized,
  nameIdFrom,
} from "../hir.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  Part,
  declToNode,
  exprIdToNode,
  nameIdToNode,
  nodeIsNone,
  nodePart_205,
  rangeSetContain_BoxHirTextRanges,
} from "../node.ts";
import { type FileId, type Sym, symCmp, typeOnlyDeclarationIsExport } from "../program.ts";
import { PropSourceKind, type TypeId, typeIdIsNull, typeIdIsUndefined } from "../types.ts";
import { listDeref } from "../util.ts";

export function checkNamesAndExports(self: Checker, file: FileId): void {
  "use inline";
  checkComputedNames(self, file);
  checkTypeOnlyNamesUsedAsValues(self, file);
}

/** `checkComputedPropertyName` */
function checkComputedNames(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, file);
  const keys = pinned(new Vec<[u32, u32]>());
  for (const prop of hir.props) {
    const key = prop.key;
    const exprId: [ExprId, u32] | null = key.kind === PropKeyKind.Computed ? [key.value, prop.pos] : null;
    if (exprId === null) continue;
    keys.push(exprId);
  }
  for (const member of hir.members) {
    const key = member.key;
    const exprId: [ExprId, u32] | null = key.kind === PropKeyKind.Computed ? [key.value, member.namePos] : null;
    if (exprId === null) continue;
    keys.push(exprId);
  }
  for (const patProp of hir.patProps) {
    const key = patProp.key;
    const exprId: [ExprId, u32] | null = key.kind === PropKeyKind.Computed ? [key.value, patProp.keyPos] : null;
    if (exprId === null) continue;
    keys.push(exprId);
  }
  const all = keys.all();
  for (const [e, start] of all) {
    if (
      bound.isUnchecked(e) ||
      rangeSetContain_BoxHirTextRanges(unchecked, start) ||
      self.cachedByEmit.all().includes(e) ||
      isNeverChecked(self, start) ||
      isComputedNameNeverChecked(self, file, e)
    )
      continue;
    const ty = typeOfExpr(self, file, e);
    if (isAny(self, ty)) continue;
    // `TypeFlagsNullable`: every kind of `undefined` and `null`, widening or declared.
    const isNullable = typeIdIsNull(ty) || typeIdIsUndefined(ty);
    const expected = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
    if (isNullable || !isAssignable(self, ty, expected)) errorAt(self, [file, start, endOfNameAt(self, file, start)], 2464, []);
  }
}

/**
 * `resolveQualifiedName`: each name after the first must be an export of the symbol the preceding names resolve
 * to.
 */
export function checkQualifiedName(self: Checker, file: FileId, scope: ScopeId, names: Span<NameId>, meaning: SymFlags): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const first = hir.names[names.at(0)].text;
  const namespace = files.resolveName(file, scope, first, SYM_FLAGS_NAMESPACE);
  if (namespace === null) return;
  let namespace2 = namespace;
  const from = names.start;
  const end = (names.start + names.len) >>> 0;
  const count = end - from;
  for (let i = 1; i < count; i++) {
    const right = nameIdFrom(from + i);
    const name = hir.names[right].text;
    // `NodeIsMissing(right)`: the parser has reported the missing name.
    if (name === empty) return;
    // The loop at the end of `resolveEntityName`: an alias that's merged with a namespace isn't resolved
    // further.
    const resolved = files.resolveAliasAsWith(namespace2, SYM_FLAGS_NAMESPACE, new CheckerAsEntityNameLookup(self));
    if (resolved === null) return;
    // A local symbol has none of the exports of its `exportSymbol`, whose meanings count where it is found.
    if ((files.flags(resolved) & (SYM_FLAGS_NAMESPACE | SYM_FLAGS_EXPORT_VALUE)) === 0) return;
    const isLast = i + 1 === names.len;
    const expected = isLast ? meaning : SYM_FLAGS_NAMESPACE;
    const text = atoms(self).bytes(name);
    const exported = files.namespaceMember(resolved, name);
    // `getSymbol`: an alias is matched by its target's meaning.
    const sym = getSymbol(self, exported, expected);
    let member: Sym | null;
    if (sym !== null) {
      member = sym;
    } else {
      const f = (): Sym | null => {
        // The alias target's exports come second. `resolveAlias` stops at the first symbol that has its own
        // meaning.
        if ((files.flags(resolved) & SYM_FLAGS_ALIAS) === 0) return null;
        // The target of a circular alias is `unknownSymbol`, which has no exports.
        const links = files.aliasLinks(resolved);
        const target = links.immediateTarget;
        if (!(target !== null && !links.isCircular)) return null;
        const filesTarget = files.resolveAliasAs(files.canonical(target), SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE);
        if (filesTarget === null) return null;
        const namespaceMember = files.namespaceMember(filesTarget, name);
        return namespaceMember !== null && files.means(namespaceMember, expected) ? namespaceMember : null;
      };
      member = f();
    }
    if (member !== null) {
      namespace2 = member;
      continue;
    }
    // `getSuggestedSymbolForNonexistentModule`: an enum member, `export default 1` and `export =` are never
    // suggested.
    const exports =
      (files.flags(resolved) & SYM_FLAGS_MODULE) !== 0
        ? pinned(vecCopied(files.exportsOfModule(resolved)))
        : pinned(files.exports(resolved));
    const isMisspelt = exports.all().some(x => {
      const other = x[0];
      return other !== export_equals && (files.flags(x[1]) & SYM_FLAGS_MODULE_MEMBER) !== 0 && isClose(text, atoms(self).bytes(other));
    });
    if (isMisspelt) {
      const syms = exports.all();
      const getName = (candidate: [SemaAtom, Sym]): Bytes => atoms(self).bytes(candidate[0]);
      const nameRunes = pinned(runesOf(text));
      let bestDistance: number = Math.floor(+((nameRunes.length as number) * 0.4)) + 0.9;
      let best: [SemaAtom, Sym] | null = null;
      for (const candidate of syms) {
        const other = candidate[0];
        if (!(
          other !== export_equals &&
          (files.flags(candidate[1]) & SYM_FLAGS_MODULE_MEMBER) !== 0 &&
          isClose(text, atoms(self).bytes(other))
        ))
          continue;
        const distance = distanceOfCandidate([text, nameRunes.all()], getName(candidate), bestDistance);
        if (distance === null) continue;
        if (distance < bestDistance) {
          bestDistance = distance as number;
          best = candidate as [u32, Sym] | null;
        } else {
          if (best === null || symCmp(candidate[1], best[1]) < 0) best = candidate as [u32, Sym] | null;
        }
      }
      const arg = pinned(fullyQualifiedName(self, resolved, null));
      const declarationName = pinned(declarationNameToString(self, file, hir.node<NameId>(right, nameIdToNode)));
      const arg2: Arg = best !== null ? { kind: ArgKind.Sym, value: best[1] } : { kind: ArgKind.Bytes, value: NOTHING };
      const args: Arg = { kind: ArgKind.Bytes, value: arg.bytes() };
      const args2: Arg = { kind: ArgKind.Bytes, value: declarationName.bytes() };
      const container = memberContainer(self, resolved);
      error<NameId>(self, file, right, 2724, [args, args2, arg2], nameIdToNode).subject = container;
      return;
    }
    // After `implements`, and after an interface's `extends`, the names form a property access, not a
    // `QualifiedName`.
    if (hir.withKind(hir.node(names, ownToNode)) === Kind.QualifiedName) {
      if ((expected & SYM_FLAGS_TYPE) !== 0) {
        const range = names.range();
        const names2 = hir.names;
        const [rangeFrom, to] = range;
        const texts = pinned(new Vec<u32>(64));
        texts.reserve(Math.max(to - rangeFrom, 0));
        for (let i2 = rangeFrom; i2 < to; i2++) texts.push(names2[i2].text);
        const qualifiedNameAValue = isQualifiedNameAValue(self, file, scope, texts.all());
        if (qualifiedNameAValue !== null && qualifiedNameAValue) {
          // `getContainingQualifiedNameNode`: all of the names. `entityNameToString`
          const fromStart = names.start;
          const end = (names.start + names.len) >>> 0;
          const nameTexts = pinned(new Vec<Pinned<Buf>>());
          nameTexts.reserve(Math.max(end - fromStart, 0));
          for (let i2 = fromStart; i2 < end; i2++) {
            nameTexts.push(declarationNameToString(self, file, hir.node<NameId>(nameIdFrom(i2), nameIdToNode)));
          }
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const nameText of nameTexts.all()) {
            if (!isFirst) buf.push(ch("."));
            isFirst = false;
            buf.add(nameText.bytes());
          }
          error(self, file, names, 2749, [{ kind: ArgKind.Bytes, value: buf.bytes() }], ownToNode);
          return;
        }
        if (!(qualifiedNameAValue !== null && !qualifiedNameAValue)) return;
      }
      // A type where a namespace is expected: the name after it is the one that can't be accessed.
      if (!isLast && exported !== null && files.means(exported, SYM_FLAGS_TYPE)) {
        const after = names.at(i + 1);
        const args: Arg = { kind: ArgKind.Sym, value: exported };
        const args2: Arg = { kind: ArgKind.Atom, value: hir.names[after].text };
        error<NameId>(self, file, after, 2713, [args, args2], nameIdToNode);
        return;
      }
    }
    const arg = pinned(fullyQualifiedName(self, resolved, null));
    const declarationName = pinned(declarationNameToString(self, file, hir.node<NameId>(right, nameIdToNode)));
    const args: Arg = { kind: ArgKind.Bytes, value: arg.bytes() };
    const args2: Arg = { kind: ArgKind.Bytes, value: declarationName.bytes() };
    const container = memberContainer(self, resolved);
    error<NameId>(self, file, right, 2694, [args, args2], nameIdToNode).subject = container;
    return;
  }
}

/** `DeclarationNameToString` */
export function declarationNameToString(self: Checker, file: FileId, name: Node): Buf {
  const hir = checkerHir(self, file);
  // `name.Pos() == name.End()`
  if (nodeIsNone(name) || hir.isMissing(name)) return Buf.ofText("(Missing)");
  const start = hir.start(name);
  const end = endOfNode(self, file, name);
  const start2 = startOfErrorRange(hir, start, end);
  const rawText = pinned(sourceText(self, file, start2, end));
  // The default library's text isn't stored.
  const text = hir.withText(name);
  if (rawText.length === 0 && atomIsSome(text)) return Buf.of(atoms(self).bytes(text));
  return rawText.moved();
}

/** `tryGetQualifiedNameAsValue`: true if all of `a.b.c`, read as an expression, resolves. `null` if undetermined. */
function isQualifiedNameAValue(self: Checker, file: FileId, scope: ScopeId, names: Lasting<SemaAtom[]>): boolean | null {
  const first = self.files.resolveName(file, scope, names[0], SYM_FLAGS_VALUE);
  if (first === null) return false;
  let ty: TypeId = typeOfSymbol(self, first);
  for (let i = 1; i < names.length; i++) {
    const name = names[i];
    const propertyOfType = getPropertyOfType(self, ty, name);
    if (propertyOfType === null) return false;
    const [prop, mapper] = propertyOfType;
    ty = typeOfProp(self, prop, mapper);
  }
  return true;
}

/** `isGlobalSourceFile(GetDeclarationContainer(symbol.Declarations[0]))` */
export function isFirstDeclaredInGlobalSourceFile(self: Checker, sym: Sym): boolean {
  const files = self.files;
  const all = listDeref<[FileId, Decl]>(files.declsOf(sym));
  if (all.length === 0) return false;
  const x = all[0];
  const file = x[0];
  const hir = files.hir(file);
  return !files.module(file).isModule() && hir.withKind(hir.getDeclarationContainer(hir.node<Decl>(x[1], declToNode))) === Kind.SourceFile;
}

/**
 * The position where `declareSymbolEx` reports a conflict for the statement `s`, an `export default e` or `export
 * = e`: the start of `GetNameOfDeclaration(node)`, or of the node if it has no name.
 */
export function exportAssignmentNameStart(self: Checker, file: FileId, s: StmtId): u32 {
  const hir = checkerHir(self, file);
  // `GetNonAssignedNameOfDeclaration`: an Identifier is the declaration's name. Any other expression leaves it
  // without one.
  const kind = hir.stmts[s].kind;
  if (kind.kind === StmtKindTag.ExportDefault) {
    const e = kind.value;
    if (!isParenthesized(hir, e)) {
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident) return hir.exprs[e].pos;
      if (kind.kind === ExprKindTag.Missing) return endOfExpr(self, file, e);
      return hir.stmts[s].start;
    }
  }
  if (kind.kind === StmtKindTag.ExportAssign) {
    const e = kind.value;
    if (!isParenthesized(hir, e)) {
      // `createMissingIdentifier`. `GetErrorRangeForNode` doesn't skip trivia before a missing node.
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident) return hir.exprs[e].pos;
      if (kind.kind === ExprKindTag.Missing) return endOfExpr(self, file, e);
      return hir.stmts[s].start;
    }
  }
  return hir.stmts[s].start;
}

/**
 * `addTypeOnlyDeclarationRelatedInfo` for `getTypeOnlyAliasDeclarationEx(sym, SymbolFlagsValue)`. `name` is the
 * alias's name at the error location.
 */
export function typeOnlyDeclarationRelated(self: Checker, sym: Sym, name: Pinned<Buf>): Records<Reported> {
  const typeOnly = self.files.typeOnlyAliasDeclarationEx(sym);
  return typeOnly !== null ? aliasesTypeOnlyRelated(self, typeOnly, typeOnlyDeclarationIsExport(typeOnly), name) : new Records<Reported>();
}

/** `onSuccessfullyResolvedSymbol`: 1361, 1362. */
function checkTypeOnlyNamesUsedAsValues(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  if (hir.kind === FileKind.Declaration) return;
  // Indexed by symbol, allocated lazily when the first name is checked. Each symbol is examined once, however
  // often it's used. 0 means not computed yet, 1 means nothing is reported.
  const inspected = pinned(new Buf());
  // What an import shares with an exported value is a local symbol that names the value's own.
  const shared = SYM_FLAGS_ALIAS | SYM_FLAGS_EXPORT_VALUE;
  const locals: Lasting<[SemaAtom, SymbolId][]> = bound.scopes.length > 0 ? bound.table(bound.scopes[0].locals) : [];
  const sharedLocals = pinned(new Vec<[u32, u32]>(64));
  for (const local of locals) {
    if ((bound.symbolFlags(local[1]) & (shared | SYM_FLAGS_VALUE)) >>> 0 !== shared) continue;
    sharedLocals.push([bound.exportSymbolOfValueSymbolIfExported(local[1]), local[1]]);
  }
  const index = sharedLocals.length !== 0 ? exprsByKind(self, file) : null;
  const idents: Lasting<ExprId[]> = index !== null ? index.of(ExprTag.Ident) : [];
  const check = (e: ExprId, local: SymbolId): void => {
    if (symbolIdIsNone(local) || bound.isUnchecked(e)) return;
    const symbol = bound.symbol(local);
    if (inspected.length === 0) inspected.resize(bound.symbols.len(), 0);
    if (inspected.room[local] === 1) return;
    const sym = files.sym(file, local);
    // `getSymbol`: it's an exported value or resolves as a value. An unresolved alias matches the value meaning
    // like any other meaning.
    const typeOnlyAliasDeclarationEx = files.typeOnlyAliasDeclarationEx(sym);
    const typeOnly =
      typeOnlyAliasDeclarationEx !== null &&
      ((symbol.flags & SYM_FLAGS_EXPORT_VALUE) !== 0 || (getSymbolFlags(self, sym) & SYM_FLAGS_VALUE) !== 0)
        ? typeOnlyAliasDeclarationEx
        : null;
    inspected.room[local] = 1 + bitOf(typeOnly !== null);
    if (typeOnly === null) return;
    if (
      isValidTypeOnlyAliasUseSite(hir, hir.node<ExprId>(e, exprIdToNode)) ||
      isNeverChecked(self, hir.exprs[e].pos) ||
      isLeftOfMisplacedExport(self, file, e, sym)
    )
      return;
    const isExport = typeOnlyDeclarationIsExport(typeOnly);
    const at = spanOfToken(self, file, hir.exprs[e].pos);
    aliasesErrorAboutTypeOnly(
      self,
      at,
      isExport ? 1362 : 1361,
      [{ kind: ArgKind.Atom, value: symbol.name }],
      [typeOnly, isExport],
      symbol.name,
    );
  };
  for (const [e] of bound.aliasIdents) check(e, bound.symbolOfExpr(e));
  for (const e of idents) {
    const symbol = bound.symbolOfExpr(e);
    const found = sharedLocals.all().find(item => item[0] === symbol);
    if (found !== undefined) check(e, found[1]);
  }
}

/** `IsValidTypeOnlyAliasUseSite` */
export function isValidTypeOnlyAliasUseSite(hir: Pinned<FileInInArena>, useSite: Node): boolean {
  return (
    hir.isAmbient(useSite) ||
    fileInIsInJsdoc(hir, hir.start(useSite)) ||
    hir.isInTypeQuery(useSite) ||
    isIdentifierInNonEmittingHeritageClause(hir, useSite) ||
    isPartOfPossiblyValidTypeOrAbstractComputedPropertyName(hir, useSite) ||
    !(hir.isExpressionNode(useSite) || isShorthandPropertyNameUseSite(hir, useSite))
  );
}

/**
 * True if `e` is `a` in `export = a.b` or `export default a.b` in a function or block, and the alias `a` is
 * `unknownSymbol`. `resolveEntityName` returns that for `a.b`, so `a.b` isn't checked.
 */
function isLeftOfMisplacedExport(self: Checker, file: FileId, e: ExprId, alias: Sym): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let whole: ExprId = e;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(whole);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    if (!(kind.kind === ExprKindTag.Dot && kind.obj === whole)) break;
    whole = parent;
  }
  const parentOfExpr = bound.parentOfExpr(whole);
  let isMisplaced: boolean;
  done: {
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const s = parentOfExpr.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
        const parentOfStmt = bound.parentOfStmt(s);
        if (!(parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module)) {
          isMisplaced = true;
          break done;
        }
      }
    }
    isMisplaced = false;
  }
  return whole !== e && isMisplaced && flagsOfAliasTarget(self, alias) === null;
}

/** `isIdentifierInNonEmittingHeritageClause` */
function isIdentifierInNonEmittingHeritageClause(hir: Pinned<FileInInArena>, node: Node): boolean {
  if (hir.withKind(node) !== Kind.Identifier) return false;
  let parent: Node = hir.parent(node);
  for (;;) {
    const withKind = hir.withKind(parent);
    if (!(withKind === Kind.PropertyAccessExpression || withKind === Kind.ExpressionWithTypeArguments)) break;
    parent = hir.parent(parent);
  }
  return (
    hir.withKind(parent) === Kind.HeritageClause &&
    (nodePart_205(parent) === Part.Implements || hir.withKind(hir.parent(parent)) === Kind.InterfaceDeclaration)
  );
}

/** `isPartOfPossiblyValidTypeOrAbstractComputedPropertyName` */
function isPartOfPossiblyValidTypeOrAbstractComputedPropertyName(hir: Pinned<FileInInArena>, node: Node): boolean {
  for (;;) {
    const withKind = hir.withKind(node);
    if (!(withKind === Kind.Identifier || withKind === Kind.PropertyAccessExpression)) break;
    node = hir.parent(node);
  }
  const named = hir.parent(node);
  const holds =
    hir.withKind(node) === Kind.ComputedPropertyName &&
    ((hir.flags(named) & FLAGS_ABSTRACT) !== 0 ||
      holdsFor(hir.withKind(hir.parent(named)), withKind => withKind === Kind.InterfaceDeclaration || withKind === Kind.TypeLiteral));
  return holds;
}

/** `isShorthandPropertyNameUseSite` */
function isShorthandPropertyNameUseSite(hir: Pinned<FileInInArena>, useSite: Node): boolean {
  const parent = hir.parent(useSite);
  return (
    hir.withKind(useSite) === Kind.Identifier &&
    hir.withKind(parent) === Kind.ShorthandPropertyAssignment &&
    hir.withName(parent) === useSite
  );
}

/** `getFullyQualifiedName` */
export function fullyQualifiedName(c: Checker, sym: Sym, containingLocation: Enclosing | null): Buf {
  // `combineValueAndTypeSymbols`: `result.Parent` is that of the value symbol, if it has one.
  const aliasOfTransientSymbol = c.files.aliasOfTransientSymbol(sym);
  if (aliasOfTransientSymbol !== null && aliasOfTransientSymbol[1]) {
    const alias = aliasOfTransientSymbol[0];
    const typeId = symbolFromVariable(c, alias);
    if (typeId !== null) {
      const [object, name] = typeId;
      const qualifiedNameOfProperty = fullyQualifiedNameOfProperty(c, object, name);
      if (qualifiedNameOfProperty[1]) {
        const qualified = qualifiedNameOfProperty[0];
        return qualified.moved();
      }
    }
  }
  const parent = c.files.symbolParent(sym);
  if (parent !== null) {
    const parent2 = pinned(fullyQualifiedName(c, parent, containingLocation));
    const buffer = pinned(symbolToString(c, sym));
    return concat(parent2.bytes(), letters("."), buffer.bytes());
  }
  return symbolToStringAt(c, sym, containingLocation);
}

/** `getFullyQualifiedName` for an `AliasTarget`. */
export function fullyQualifiedNameOf(c: Checker, symbol: AliasTarget): Buf {
  switch (symbol.kind) {
    case AliasTargetKind.Symbol: {
      const symbol2 = symbol.value;
      return fullyQualifiedName(c, symbol2, null);
    }
    case AliasTargetKind.Property: {
      const { first: object, second: name } = symbol;
      return fullyQualifiedNameOfProperty(c, object, name)[0].moved();
    }
    case AliasTargetKind.Unknown:
      return Buf.ofText("unknown");
  }
}

/**
 * `getFullyQualifiedName` of the property `name` of `object`, and whether it has a `Parent`. A synthesized property
 * (of a union, an intersection, a mapped type, a tuple) has none.
 */
function fullyQualifiedNameOfProperty(c: Checker, object: TypeId, name: SemaAtom): [Pinned<Buf>, boolean] {
  const propertyOfType = getPropertyOfType(c, object, name);
  if (propertyOfType === null) return [Buf.of(atoms(c).bytes(name)), false];
  let prop = propertyOfType[0];
  // `getSpreadSymbol` keeps the `Parent` of the original property.
  for (;;) {
    const source = prop.source;
    if (!(source.kind === PropSourceKind.Copy && source.third)) break;
    const of = source.second;
    prop = of[0];
  }
  const source = prop.source;
  if (source.kind === PropSourceKind.Symbol) {
    const symbol = source.value;
    const hasParent = c.files.symbolParent(symbol) !== null;
    return [fullyQualifiedName(c, symbol, null), hasParent];
  }
  let qualified: Pinned<Buf>;
  if (source.kind === PropSourceKind.Literal) {
    const { first: file, second: property } = source;
    const owner = checkerBound(c, file).propOwner[property];
    const parent = pinned(nameOfObjectLiteral(c, file, owner));
    parent.push(ch("."));
    qualified = parent;
  } else {
    qualified = new Buf();
  }
  const hasParent = qualified.length !== 0;
  const room = pinned(propToString(c, prop));
  qualified.add(room.bytes());
  room.length = 0;
  return [qualified, hasParent];
}

/** `GetRootDeclaration`: the variable or parameter whose binding pattern contains `pat`. */
export function rootDeclaration(bound: Pinned<BoundInInArena>, pat: PatId): PatParent {
  "use inline";
  return bound.patParent[rootPattern(bound, pat)];
}

/** The name of `rootDeclaration`: the outermost binding pattern that contains `pat`. */
export function rootPattern(bound: Pinned<BoundInInArena>, pat: PatId): PatId {
  "use inline";
  for (;;) {
    const item = bound.patParent[pat];
    if (!(item.kind === PatParentKind.Prop || item.kind === PatParentKind.Elem)) break;
    pat = item.first;
  }
  return pat;
}
