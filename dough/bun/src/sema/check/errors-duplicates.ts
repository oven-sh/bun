"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../rust/bytes.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { AliasTargetKind, getSymbolFlags, resolveAlias } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { OfU32, type SemaAtom, assignment_declaration, atomIsNone, empty, export_equals, prototype } from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  ParentKind,
  type Redeclaration,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_VALUE,
  type SymFlags,
  type SymbolId,
  assignmentDeclarationKind,
  flagsOfMember,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { DiagnosticClass, diagnosticClassEarlyErrorIf } from "./aot/diagnostic-class.ts";
import { isRuntimeExportDeclaration } from "./aot/early-errors/error-classes.ts";
import { earlyErrorAt } from "./aot/early-errors/sink.ts";
import { isNeverChecked } from "./check-source-file.ts";
import { uncheckedJsdocTypes } from "./decl.ts";
import { errorRangeOfDeclaration, filesStatementOfDeclaration } from "./errors.ts";
import { isPlainJs, reportsSemanticErrors } from "./errors-js.ts";
import { checkTargetOfAliasSymbol } from "./errors-modules.ts";
import { exportAssignmentNameStart } from "./errors-names-and-exports.ts";
import { NO_LENGTH } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir } from "./index.ts";
import { LateBoundConflictKind, declarationsOfMember, declarationsOfSymbolOfDeclaration, lateBoundMembers } from "./late-bound.ts";
import { nameOfTypeLiteral, spanOfAssignmentDeclarationName, symbolToString } from "./print.ts";
import { spanOfDeclaration, spanOfToken } from "./related.ts";
import { declaredMemberName, memberName } from "./shape.ts";
import { type Arg, ArgKind, Reported, addDiagnostic, errorAt, newDiagnostic } from "./sink.ts";
import { endOfMemberName, endOfNameAt, endOfStmt, endOfTokenAt, errorRangeOfClass, skipTriviaFrom, startOfErrorRange } from "./spans.ts";
import {
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REPARSED,
  FLAGS_STATIC,
  FileKind,
  FnBodyKind,
  FnKind,
  type MemberId,
  MemberKind,
  type Module,
  type ModuleId,
  ModuleNameKind,
  type PatId,
  PatKindTag,
  PropKeyKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type TextRange,
  TypeNodeKindTag,
  equalsPropKey,
  memberIdFrom,
  paramIdFrom,
  stmtIdFrom,
  stmtIdIsSome,
} from "../hir.ts";
import { type Node, memberIdToNode, rangeSetContain_BoxHirTextRanges, stmtIdToNode } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { listDeref } from "../util.ts";
import { OfAtomAtomAndBoolean } from "../../common/manuals.ts";

/** `message` of `reportMergeSymbolError`. `either` is the union of both symbols' flags. */
function codeOfMergeSymbolError(either: SymFlags): u32 {
  "use inline";
  if ((either & SYM_FLAGS_ENUM) !== 0) return 2567;
  if ((either & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) !== 0) return 2451;
  return 2300;
}

export function checkDuplicates(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const end = bound.symbols.len();
  for (let i = 0; i < end; i++) {
    const symbol = bound.symbol(i >>> 0);
    const isMerged = (symbol.flags & SYM_FLAGS_MERGED) !== 0;
    if (!isMerged && (symbol.decls.length < 2 || !symbol.decls.some(x => x.kind === DeclKind.Class || x.kind === DeclKind.Fn))) continue;
    const sym = self.files.sym(file, i >>> 0);
    // Once per symbol, whichever of its parts reaches this point.
    if (sym.file === file && sym.id !== i) continue;
    checkNamespaceMergeOrder(self, file, sym);
  }
  checkRejectedMerges(self, file);
  checkDuplicateUmdGlobals(self, file);
  checkDuplicateMembers(self, file);
  checkStaticPropertyNameConflicts(self, file);
  checkExternalModuleExports(self, file);
  reportRedeclarations(self, file);
}

/** `getAdjustedNodeForError`: the start of the name of `decl`, or of `decl` itself if it has no name. */
export function declarationNameStart(self: Checker, file: FileId, decl: Decl): u32 | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  switch (decl.kind) {
    case DeclKind.Var: {
      const pat = decl.value;
      return hir.pats[pat].pos;
    }
    case DeclKind.Param: {
      const pat = decl.value;
      return hir.pats[pat].pos;
    }
    case DeclKind.Require: {
      const pat = decl.value;
      return hir.pats[pat].pos;
    }
    case DeclKind.Fn: {
      const f = decl.value;
      if (hir.fns[f].kind === FnKind.Decl) return hir.fns[f].namePos;
      break;
    }
    case DeclKind.Class: {
      const c = decl.value;
      if (bound.classOwner[c].kind === ClassOwnerKind.Stmt) return errorRangeOfClass(self, file, c)[0];
      break;
    }
    case DeclKind.Interface: {
      const i = decl.value;
      return hir.interfaces[i].namePos;
    }
    case DeclKind.Alias: {
      const a = decl.value;
      return hir.aliases[a].namePos;
    }
    case DeclKind.Enum: {
      const e = decl.value;
      const list = hir.enums;
      return (list !== null ? list.all() : [])[e].namePos;
    }
    case DeclKind.EnumMember: {
      const m = decl.value;
      const list = hir.enumMembers;
      return (list !== null ? list.all() : [])[m].pos;
    }
    case DeclKind.Module: {
      const m = decl.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      if (moduleName.kind === ModuleNameKind.Ident) {
        const list = hir.modules;
        return (list !== null ? list.all() : [])[m].namePos;
      }
      break;
    }
    case DeclKind.TypeParam: {
      const p = decl.value;
      return hir.typeParams[p].pos;
    }
    case DeclKind.ImportDefault: {
      const i = decl.value;
      return hir.imports[i].defaultPos;
    }
    case DeclKind.ImportNamespace: {
      const i = decl.value;
      return hir.imports[i].namespacePos;
    }
    case DeclKind.ImportSpec: {
      const s = decl.value;
      return hir.importSpecs[s].pos;
    }
    case DeclKind.ImportEquals: {
      const i = decl.value;
      const list = hir.importEquals;
      return (list !== null ? list.all() : [])[i].namePos;
    }
    case DeclKind.UmdGlobal: {
      const stmt = decl.value;
      return hir.start(hir.withName(hir.node<StmtId>(stmt, stmtIdToNode)));
    }
    case DeclKind.ExportSpec: {
      const spec = decl.value;
      // The name of `export { a as b }` is `b`.
      return hir.exportSpecs[spec].pos;
    }
    case DeclKind.ExportStarAs: {
      const stmt = decl.value;
      const kind = hir.stmts[stmt].kind;
      if (kind.kind === StmtKindTag.ExportStar) return kind.aliasPos;
      return null;
    }
    case DeclKind.ExportExpr: {
      const stmt = decl.value;
      // `GetNonAssignedNameOfDeclaration`: the name of `export default a` and `export = a` is `a`.
      const kind = hir.stmts[stmt].kind;
      if (kind.kind === StmtKindTag.ExportDefault && hir.exprs[kind.value].kind.kind === ExprKindTag.Ident) {
        const e = kind.value;
        return hir.exprs[e].pos;
      }
      if (kind.kind === StmtKindTag.ExportAssign && hir.exprs[kind.value].kind.kind === ExprKindTag.Ident) {
        const e = kind.value;
        return hir.exprs[e].pos;
      }
      return hir.stmts[stmt].start;
    }
    case DeclKind.Member: {
      const m = decl.value;
      return hir.members[m].namePos;
    }
    case DeclKind.ParameterProperty: {
      const p = decl.value;
      return hir.pats[hir.params[p].pat].pos;
    }
    case DeclKind.Property: {
      const p = decl.value;
      return hir.props[p].pos;
    }
  }
  return null;
}

/**
 * The reporting half of `declareSymbolEx`: one diagnostic for the rejected declaration and one for each earlier
 * declaration of the symbol. Equal diagnostics are merged later by `sortAndDeduplicateDiagnostics`.
 */
function reportRedeclarations(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const list = bound.redeclarations;
  const all: Lasting<Redeclaration[]> = list !== null ? list.all() : [];
  for (let position = 0; position < all.length; position++) {
    const redeclaration = all[position];
    const message = redeclaration.code;
    const diag = newDiagnosticForDeclarationName(self, file, redeclaration.decl, message);
    if (diag === null) continue;
    diag.class_ = diagnosticClassEarlyErrorIf(bound.isEarlyErrorRedeclaration(position), diag.class_);
    const didYouMean = didYouMeanExportTypeWithBraces(self, file, redeclaration.decl);
    if (didYouMean !== null) diag.relatedInformation.push(didYouMean);
    const multipleDefaultExports = message === 2528;
    const declarations = subarray(bound.symbol(redeclaration.symbol).decls, 0, redeclaration.count);
    for (let index = 0; index < declarations.length; index++) {
      const declaration = declarations[index];
      const d = newDiagnosticForDeclarationName(self, file, declaration, message);
      if (d === null) continue;
      d.class_ = diag.class_;
      if (multipleDefaultExports) {
        const here = index === 0 ? 2753 : 6204;
        d.addRelatedInfo(Reported.bare([file, diag.start, diag.end === NO_LENGTH ? diag.start : diag.end], here));
        diag.addRelatedInfo(Reported.bare([file, d.start, d.end === NO_LENGTH ? d.start : d.end], 2752));
      }
      addDiagnostic(self, d);
    }
    addDiagnostic(self, diag);
  }
}

/**
 * `createDiagnosticForNode(GetNameOfDeclaration(node) ?? node, message, getDisplayName(node))`. The name argument
 * is omitted for messages without a placeholder (`messageNeedsName`). Returns `null` if the declaration has no
 * range to report on.
 */
export function newDiagnosticForDeclarationName(self: Checker, file: FileId, node: Decl, message: u32): Pinned<Reported> | null {
  const range = rangeOfDeclarationName(self, file, node);
  if (range === null) return null;
  const start = range[0];
  let end: u32 = range[1];
  const hir = checkerHir(self, file);
  // `getDisplayName`: the source text of the name node. `export = e` and `export default e` have no name node and
  // use `getDeclarationName`.
  let displayName: Bytes;
  if (node.kind === DeclKind.ExportExpr && hir.stmts[node.value].kind.kind === StmtKindTag.ExportAssign) {
    displayName = letters("export=");
  } else if (node.kind === DeclKind.ExportExpr) {
    displayName = letters("default");
  } else {
    if (!(node.kind === DeclKind.Member || node.kind === DeclKind.Property) && isDeclarationNameMissing(self, file, node)) {
      end = NO_LENGTH;
      displayName = letters("(Missing)");
    } else {
      const all = cowDeref_U8s(hir.text);
      displayName = start <= end && end <= all.length ? cut(all, start, end) : NOTHING;
    }
  }
  const messageNeedsName = !(message === 2528 || message === 2567);
  const args: Arg = { kind: ArgKind.Bytes, value: displayName };
  return newDiagnostic(self, [file, start, end], message, subarray([args], 0, bitOf(messageNeedsName)));
}

export function reportOnDeclarationName(self: Checker, file: FileId, node: Decl, message: u32): void {
  "use inline";
  const diagnostic = newDiagnosticForDeclarationName(self, file, node, message);
  if (diagnostic !== null) addDiagnostic(self, diagnostic);
}

/**
 * `GetErrorRangeForNode(GetNameOfDeclaration(decl) ?? decl)`. An unnamed function or class uses its first token.
 * `export default e` uses the whole statement unless `e` is an identifier.
 */
function rangeOfDeclarationName(self: Checker, file: FileId, decl: Decl): [u32, u32] | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let start: u32;
  matched: {
    switch (decl.kind) {
      case DeclKind.Fn: {
        const it = decl.value;
        if (atomIsNone(hir.fns[it].name)) {
          const owner = bound.fns[it].owner;
          if (owner.kind === FnOwnerKind.Stmt) {
            const statement = owner.value;
            start = hir.stmts[statement].start;
          } else {
            return null;
          }
          break matched;
        }
        break;
      }
      case DeclKind.Class: {
        const it = decl.value;
        if (atomIsNone(hir.classes[it].name)) {
          const item = bound.classOwner[it];
          if (item.kind === ClassOwnerKind.Stmt && stmtIdIsSome(item.value)) {
            const statement = item.value;
            start = hir.stmts[statement].start;
          } else {
            return null;
          }
          break matched;
        }
        break;
      }
      case DeclKind.ExportExpr: {
        const statement = decl.value;
        const fileStart = exportAssignmentNameStart(self, file, statement);
        if (fileStart === hir.stmts[statement].start) return [fileStart, endOfStmt(self, file, statement)];
        // A missing identifier has an empty range.
        const kind = hir.stmts[statement].kind;
        if (!(kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign)) return null;
        const e = kind.value;
        if (hir.exprs[e].kind.kind === ExprKindTag.Missing) return [fileStart, NO_LENGTH];
        start = fileStart;
        break matched;
      }
      case DeclKind.Member:
      case DeclKind.Property:
      case DeclKind.EnumMember: {
        // A member name can be a string literal or a computed name, so the range covers the whole name node.
        const start = declarationNameStart(self, file, decl);
        if (start === null) return null;
        const end = endOfNameAt(self, file, start);
        return [startOfErrorRange(hir, start, end), end];
      }
    }
    const fileStart = declarationNameStart(self, file, decl);
    if (fileStart === null) return null;
    start = fileStart;
  }
  return [start, endOfTokenAt(self, file, start)];
}

/** True if the name of `decl` is a missing identifier. */
export function isDeclarationNameMissing(self: Checker, file: FileId, decl: Decl): boolean {
  const hir = checkerHir(self, file);
  let name: SemaAtom;
  matched: {
    let pat: PatId;
    switch (decl.kind) {
      case DeclKind.Member: {
        const m = decl.value;
        // The source has nothing at the name's position, not even `""` or `[""]`.
        if (!equalsPropKey(hir.members[m].key, { kind: PropKeyKind.Name, value: empty })) return false;
        const all = cowDeref_U8s(hir.text);
        const at = hir.members[m].namePos;
        return !(at < all.length && (all[at] === 34 || all[at] === 39 || all[at] === 91));
      }
      case DeclKind.Var:
        pat = decl.value;
        break;
      case DeclKind.Param:
        pat = decl.value;
        break;
      case DeclKind.Require:
        pat = decl.value;
        break;
      case DeclKind.Fn: {
        const f = decl.value;
        name = hir.fns[f].name;
        break matched;
      }
      case DeclKind.Class: {
        const c = decl.value;
        name = hir.classes[c].name;
        break matched;
      }
      case DeclKind.Interface: {
        const i = decl.value;
        name = hir.interfaces[i].name;
        break matched;
      }
      case DeclKind.Alias: {
        const a = decl.value;
        name = hir.aliases[a].name;
        break matched;
      }
      case DeclKind.Enum: {
        const e = decl.value;
        const list = hir.enums;
        name = (list !== null ? list.all() : [])[e].name;
        break matched;
      }
      case DeclKind.TypeParam: {
        const p = decl.value;
        name = hir.typeParams[p].name;
        break matched;
      }
      case DeclKind.ImportDefault: {
        const i = decl.value;
        name = hir.imports[i].default_;
        break matched;
      }
      case DeclKind.ImportNamespace: {
        const i = decl.value;
        name = hir.imports[i].namespace;
        break matched;
      }
      case DeclKind.ImportSpec: {
        const s = decl.value;
        name = hir.importSpecs[s].local;
        break matched;
      }
      case DeclKind.ImportEquals: {
        const i = decl.value;
        const list = hir.importEquals;
        name = (list !== null ? list.all() : [])[i].name;
        break matched;
      }
      default:
        return false;
    }
    const kind = hir.pats[pat].kind;
    if (kind.kind === PatKindTag.Ident) name = kind.value;
    else return false;
  }
  return name === empty;
}

/**
 * `getAdjustedNodeForError` for a declaration of a symbol passed to `mergeSymbol`. A module augmentation's name is
 * a string literal.
 */
function spanOfMergedDeclaration(self: Checker, file: FileId, decl: Decl): [FileId, u32, u32] | null {
  if (decl.kind === DeclKind.Module) {
    const m = decl.value;
    const list = checkerHir(self, file).modules;
    return spanOfToken(self, file, (list !== null ? list.all() : [])[m].namePos);
  }
  if (decl.kind === DeclKind.ExportsProperty || decl.kind === DeclKind.Expando || decl.kind === DeclKind.ThisProperty) {
    return spanOfAssignmentDeclarationName(self, file, decl.value);
  }
  return spanOfDeclaration(self, file, decl);
}

/**
 * `reportMergeSymbolError`: reports `code` at every declaration of both symbols, with related information for the
 * other symbol's declarations. Skips a symbol whose first declaration is in a plain JavaScript file. `named` is
 * the symbol whose name is printed.
 */
function reportMergeSymbolError(
  self: Checker,
  file: FileId,
  target: Lasting<[FileId, Decl, boolean][]>,
  source: Lasting<[FileId, Decl, boolean][]>,
  named: Sym,
  code: u32,
): void {
  let found: boolean = false;
  outer: {
    for (const item of target) {
      if (item[0] === file) {
        found = true;
        break outer;
      }
    }
    for (const item of source) {
      if (item[0] === file) {
        found = true;
        break outer;
      }
    }
  }
  if (!found) return;
  // `symbolToString(source)`. For a member, the source text of the name in its first declaration.
  const name = pinned(new Buf());
  const fileId = source.length > 0 ? source[0] : null;
  if (fileId !== null && (fileId[1].kind === DeclKind.Member || fileId[1].kind === DeclKind.Property)) {
    const [of, decl] = fileId;
    const span = spanOfDeclaration(self, of, decl);
    if (span !== null) {
      const [of2, from, to] = span;
      const all = cowDeref_U8s(checkerHir(self, of2).text);
      const nameText = from <= to && to <= all.length ? cut(all, from, to) : null;
      name.add(nameText ?? NOTHING);
    }
  } else {
    const room = pinned(symbolToString(self, named));
    name.add(room.bytes());
    room.length = 0;
  }
  // A missing name has an empty range.
  const end = self.files.symbol(named).name === empty ? NO_LENGTH : 0;
  const all: Lasting<[Lasting<[u32, Decl, boolean][]>, Lasting<[u32, Decl, boolean][]>][]> = [
    [source, target],
    [target, source],
  ];
  for (const item of all) {
    const [symbol, other] = item;
    if (symbol.length === 0 || isPlainJs(self, symbol[0][0])) continue;
    for (const [of, decl] of symbol) {
      if (of === file) {
        const span = spanOfMergedDeclaration(self, of, decl);
        if (span !== null) {
          const start = span[1];
          const vec = pinned(new Vec<[u32, u32, u32]>());
          for (const item of other) {
            const span = spanOfMergedDeclaration(self, item[0], item[1]);
            if (span === null) continue;
            vec.push(span);
          }
          const all = vec.all();
          const end2 =
            decl.kind === DeclKind.Member || decl.kind === DeclKind.Property || decl.kind === DeclKind.EnumMember
              ? endOfNameAt(self, of, start)
              : end;
          const list = pinned(vecOf(all));
          addDuplicateDeclarationError(self, [file, start, end2], list.all(), name.bytes(), code);
        }
      }
    }
  }
}

/**
 * `addDuplicateDeclarationError`: reports `code` at `at` (`end == 0` means the token at `start`), with related
 * information for the name's other declarations. tsgo's `lookupOrIssueError` only finds an existing diagnostic
 * that has no related information yet, so each call adds a diagnostic, and `compactAndMergeRelatedInfos` merges
 * the equal ones.
 */
function addDuplicateDeclarationError(
  self: Checker,
  at: [FileId, u32, u32],
  others: Lasting<[FileId, u32, u32][]>,
  name: Bytes,
  code: u32,
): void {
  const err = pinned(newDiagnostic(self, at, code, [{ kind: ArgKind.Bytes, value: name }]));
  for (const other of others) {
    const related = err.relatedInformation;
    if (
      (other[0] === at[0] && other[1] === at[1]) ||
      related.length >= 5 ||
      related.all().some(x => x.file === other[0] && x.start === other[1] && x.end === other[2])
    )
      continue;
    const related2 =
      related.length === 0
        ? pinned(newDiagnostic(self, other, 6203, [{ kind: ArgKind.Bytes, value: name }]))
        : pinned(Reported.bare(other, 6204));
    err.addRelatedInfo(related2);
  }
  addDiagnostic(self, err);
}

/** Related information for a rejected `export type T;`: suggests `export type { T }` (`declareSymbolEx`). */
function didYouMeanExportTypeWithBraces(self: Checker, file: FileId, decl: Decl): Pinned<Reported> | null {
  if (decl.kind !== DeclKind.Alias) return null;
  const a = decl.value;
  const hir = checkerHir(self, file);
  const alias = hir.aliases[a];
  if ((alias.flags & FLAGS_EXPORT) === 0 || (alias.flags & FLAGS_REPARSED) !== 0) return null;
  // `NodeIsMissing(node.Type())`
  let next: u32 = skipTriviaFrom(self, file, endOfNameAt(self, file, alias.namePos));
  const all = cowDeref_U8s(hir.text);
  if (next < all.length && all[next] === ch("=")) next = skipTriviaFrom(self, file, (next + 1) >>> 0);
  const all2 = cowDeref_U8s(hir.text);
  if (!(next >= all2.length || (next < all2.length && (all2[next] === 59 || all2[next] === 125)))) return null;
  const suggestion = pinned(concat(letters("export type { "), atoms(self).bytes(alias.name), letters(" }")));
  return newDiagnostic(self, spanOfToken(self, file, alias.namePos), 1369, [{ kind: ArgKind.Bytes, value: suggestion.bytes() }]);
}

/** `mergeSymbol`: reports the pairs of symbols that `Files.merge` refused to merge. */
function checkRejectedMerges(self: Checker, file: FileId): void {
  const files = self.files;
  if (!files.hasRejectedMerges(file)) return;
  for (const rejectedMerge of files.rejectedMerges.all()) {
    const there = rejectedMerge.targetParts;
    const added = rejectedMerge.sourceParts;
    let found: boolean = false;
    outer2: {
      for (const item of there) {
        if (item.file === file) {
          found = true;
          break outer2;
        }
      }
      for (const item of added) {
        if (item.file === file) {
          found = true;
          break outer2;
        }
      }
    }
    if (!found) continue;
    const there2 = pinned(new Vec<[u32, Decl, boolean]>());
    for (const part of there) {
      for (const decl of files.symbol(part).decls) there2.push([part.file, decl, true]);
    }
    const added2 = pinned(new Vec<[u32, Decl, boolean]>());
    for (const part of added) {
      for (const decl of files.symbol(part).decls) added2.push([part.file, decl, true]);
    }
    const target = files.canonical(rejectedMerge.target);
    const source = files.canonical(rejectedMerge.source);
    if ((rejectedMerge.targetFlags & SYM_FLAGS_NAMESPACE_MODULE) !== 0) {
      // A value that merges with a non-instantiated namespace reports TS2649 once, on its first declaration.
      // "Do not report an error when merging `var globalThis` with the built-in `globalThis`"
      if (!rejectedMerge.target.equals(files.globalThisSymbol) && added2.length > 0) {
        const of = added2.room[0][0];
        const decl = added2.room[0][1];
        if (of === file) {
          const span = spanOfMergedDeclaration(self, of, decl);
          if (span !== null) {
            const start = span[1];
            errorAt(self, [file, start, 0], 2649, [{ kind: ArgKind.Sym, value: target }]);
          }
        }
      }
      continue;
    }
    const code = codeOfMergeSymbolError((rejectedMerge.targetFlags | rejectedMerge.sourceFlags) >>> 0);
    reportMergeSymbolError(self, file, there2.all(), added2.all(), source, code);
  }
}

/**
 * `bindNamespaceExportDeclaration`: the names of all `export as namespace N` in a file share one symbol table,
 * where an alias excludes an alias.
 */
function checkDuplicateUmdGlobals(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const list = bound.umdGlobals;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (let i = 0; i < all.length; i++) {
    const [name, symbol] = all[i];
    const list = bound.umdGlobals;
    const all2: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    if (anyFrom(0, all2.length, i2 => i2 !== i && all2[i2][0] === name))
      reportOnDeclarationName(self, file, bound.symbol(symbol).decls[0], 2300);
  }
}

/**
 * From `checkModuleDeclaration`: 2433 2434. A namespace must follow the class or function it merges with, in the
 * same file.
 */
function checkNamespaceMergeOrder(self: Checker, file: FileId, sym: Sym): void {
  const files = self.files;
  // This runs in every file that declares the symbol, which can be every file, so the answer is kept. The
  // symbol's flags can't give it: a declaration that conflicts with the others is listed, but its flags aren't
  // added.
  const known = self.hasClassOrFunctionDeclaration.lookUp(sym);
  if (known !== undefined) {
    if (!known) return;
  } else {
    let found: boolean = false;
    for (const it of listDeref<Sym>(files.parts(sym))) {
      if (files.symbol(it).decls.some(x => x.kind === DeclKind.Class || x.kind === DeclKind.Fn)) {
        found = true;
        break;
      }
    }
    self.hasClassOrFunctionDeclaration.insert(sym, found);
    if (!found) return;
  }
  const decls = pinned(new Vec<[u32, Decl, boolean]>());
  for (const part of listDeref<Sym>(files.parts(sym))) {
    for (const decl of files.symbol(part).decls) {
      const own = files.bound(part.file).symbolOfDeclaration(decl);
      decls.push([part.file, decl, symbolIdIsNone(own) || own === part.id]);
    }
  }
  const decls2 = decls.all();
  if (decls2.length < 2) return;
  // `getFirstNonAmbientClassOrFunctionDeclaration`
  let first: [u32, u32] | null = null;
  for (const [of, decl] of decls2) {
    let fileId: [FileId, u32] | null;
    done: {
      if (decl.kind === DeclKind.Class) {
        const c = decl.value;
        const flags = checkerHir(self, of).classes[c].flags;
        if (!((flags & FLAGS_AMBIENT) !== 0 || checkerHir(self, of).kind === FileKind.Declaration)) {
          fileId = [of, checkerHir(self, of).classes[c].namePos];
          break done;
        }
      }
      done2: {
        if (decl.kind === DeclKind.Fn) {
          const f = decl.value;
          if (checkerHir(self, of).fns[f].body.kind !== FnBodyKind.None) {
            const flags = checkerHir(self, of).fns[f].flags;
            if (!((flags & FLAGS_AMBIENT) !== 0 || checkerHir(self, of).kind === FileKind.Declaration)) {
              fileId = [of, checkerHir(self, of).fns[f].start];
              break done2;
            }
          }
        }
        fileId = null;
      }
    }
    if (fileId !== null) {
      first = fileId;
      break;
    }
  }
  if (first !== null) {
    const [home, start] = first;
    // `ShouldPreserveConstEnums`
    const options = moduleOptions(self, file);
    const preservesConstEnums = options.preserveConstEnums || options.isolatedModules;
    for (const [of, decl, isOwn] of decls2) {
      if (decl.kind !== DeclKind.Module) continue;
      const m = decl.value;
      const list = checkerHir(self, of).modules;
      const module = (list !== null ? list.all() : [])[m];
      if (
        !isOwn ||
        of !== file ||
        (module.flags & FLAGS_AMBIENT) !== 0 ||
        checkerHir(self, of).kind === FileKind.Declaration ||
        !checkerBound(self, of).isInstantiatedModule(m, preservesConstEnums)
      )
        continue;
      if (of !== home) errorAt(self, [file, module.namePos, 0], 2433, []);
      else if (module.namePos < start) errorAt(self, [file, module.namePos, 0], 2434, []);
    }
  }
}

/**
 * `checkExternalModuleExports`: 2309, 2323. tsgo reports at every declaration, in any file. Here a file checks
 * each module it has a declaration of, and keeps only the diagnostics located in itself. A file's diagnostics are
 * collected right after its `checkSourceFile`, so it only gets those caused by itself or an earlier file.
 */
function checkExternalModuleExports(self: Checker, file: FileId): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const own = files.module(file).isModule();
  const own2 = own ? files.fileSymbol(file) : null;
  // `IsAmbientModule`
  const list = hir.modules;
  const all: Lasting<Module[]> = list !== null ? list.all() : [];
  const moduleSymbol = bound.moduleSymbol;
  const all2: Lasting<u32[]> = moduleSymbol !== null ? moduleSymbol.all() : [];
  const count = Math.min(all.length, all2.length);
  const modules = pinned(new Vec<[Sym, boolean]>(64));
  const syms: Lasting<Sym[]> = own2 !== null ? [own2] : [];
  for (const module of syms) {
    if (!modules.all().some(x => x[0].equals(module))) modules.push([module, areModuleExportsChecked(self, module, file)]);
  }
  for (let i = 0; i < count; i++) {
    const allModule = all[i];
    const symbol2 = all2[i];
    if (!(allModule.name.kind !== ModuleNameKind.Ident && symbolIdIsSome(symbol2))) continue;
    const module = files.sym(file, symbol2);
    if (!modules.all().some(x => x[0].equals(module))) modules.push([module, areModuleExportsChecked(self, module, file)]);
  }
  const modulesSyms = modules.all();
  for (const [module, isChecked] of modulesSyms) {
    if (!isChecked) continue;
    const exportEqualsSymbol = files.export(module, export_equals);
    if (exportEqualsSymbol === null) continue;
    const valueDeclaration = files.declarationOfAliasSymbol(exportEqualsSymbol) ?? files.valueDeclaration(exportEqualsSymbol);
    if (valueDeclaration !== null) {
      const [of, declaration] = valueDeclaration;
      if (
        of === file &&
        (hasExportedMembersOfKind(self, module, SYM_FLAGS_VALUE) || hasShadowedNamespace(self, exportEqualsSymbol)) &&
        !isTopLevelInExternalModuleAugmentation(self, file, declaration)
      ) {
        const errorRange = errorRangeOfDeclaration(self, file, declaration);
        if (errorRange !== null) {
          const [start, end] = errorRange;
          errorAt(self, [file, start, end], 2309, []);
        }
      }
    }
    // `getExportsOfModuleWorker` calls `getSymbolFlags` on everything exported next to an `export =`. That
    // calls `resolveAlias`, which reports.
    const iterator = pinned(files.eachExport(module));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [name, symbol] = next;
      if (name !== export_equals && (files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0) {
        const declarationOfAliasSymbol = files.declarationOfAliasSymbol(symbol);
        if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[0] === file) checkTargetOfAliasSymbol(self, symbol);
      }
    }
  }
  // "It is a Syntax Error if the ExportedNames of ModuleItemList contains any duplicate entries. (TS Exceptions:
  // namespaces, function overloads, enums, and interfaces)". Uses the symbols as stored in the table, without
  // `getMergedSymbol`.
  for (const [module, isChecked] of modules.all()) {
    const unmerged = files.unmergedExportsOfModule(module);
    const exportsOfModule = files.exportsOfModule(module);
    for (const [id, merged] of exportsOfModule) {
      const entry = unmerged.find(item => item[0] === id) ?? null;
      const symbol = entry !== null ? entry[1] : merged;
      const flags = files.flags(symbol);
      const declarations = files.declsOf(symbol);
      if (listDeref<[FileId, Decl]>(declarations).length < 2 || (flags & (SYM_FLAGS_NAMESPACE | SYM_FLAGS_ENUM)) !== 0) continue;
      // This runs in every file that declares the module, and the symbol can have a declaration in each of them.
      const known = self.countedExportDeclarations.lookUp(symbol);
      let count: usize;
      if (known !== undefined) {
        count = known;
      } else {
        const decls = listDeref<[FileId, Decl]>(declarations);
        let count2 = 0;
        for (const decl of decls) {
          const [of, decl2] = decl;
          if (decl2.kind === DeclKind.Fn) {
            const f = decl2.value;
            if (checkerHir(self, of).fns[f].body.kind === FnBodyKind.None) continue;
          } else {
            if (decl2.kind === DeclKind.Member && checkerHir(self, of).members[decl2.value].kind === MemberKind.Method) {
              const m = decl2.value;
              const id = checkerHir(self, of).members[m].func;
              if (checkerHir(self, of).fns[id].body.kind === FnBodyKind.None) continue;
            }
          }
          const [of2, decl3] = decl;
          if (decl3.kind === DeclKind.Member) {
            const m = decl3.value;
            // `!ast.IsAccessor(d) && !ast.IsInterfaceDeclaration(d)`
            const kind = checkerHir(self, of2).members[m].kind;
            if (kind === MemberKind.Getter || kind === MemberKind.Setter) continue;
          } else {
            if ((decl3 as Decl).kind === DeclKind.Interface) continue;
          }
          count2++;
        }
        self.countedExportDeclarations.insert(symbol, count2);
        count = count2;
      }
      // "it is legal to merge type alias with other values"
      if (count < 2 || ((flags & SYM_FLAGS_TYPE_ALIAS) !== 0 && count === 2)) continue;
      // `exports.a = 1` may be repeated any number of times, but not combined with
      // `Object.defineProperty(exports, "a", ..)`.
      const found = listDeref<[FileId, Decl]>(declarations).every(([of, decl]) => {
        const decl2 = decl;
        return (
          decl2.kind === DeclKind.ExportsProperty &&
          assignmentDeclarationKind(checkerHir(self, of), decl2.value).kind === JsDeclarationKindTag.ExportsProperty
        );
      });
      if (found) continue;
      const filesMerged = files.canonical(symbol);
      if (!isChecked && !isExportOfFileCheckedBefore(self, id, filesMerged, file)) continue;
      const decls = listDeref<[FileId, Decl]>(declarations);
      let count2 = 0;
      for (const decl of decls) {
        if (!isRuntimeExportDeclaration(self, decl)) continue;
        count2++;
      }
      const isEarly = count2 >= 2;
      for (const it of listDeref<[FileId, Decl]>(declarations)) {
        const [of, decl] = it;
        let holds = of === file;
        if (holds) {
          const [of2, decl] = it;
          if (decl.kind === DeclKind.Fn) {
            const f = decl.value;
            // `isNotOverload`
            holds = checkerHir(self, of2).fns[f].body.kind !== FnBodyKind.None;
          } else {
            if (decl.kind === DeclKind.Member && checkerHir(self, of2).members[decl.value].kind === MemberKind.Method) {
              const m = decl.value;
              const id = checkerHir(self, of2).members[m].func;
              holds = checkerHir(self, of2).fns[id].body.kind !== FnBodyKind.None;
            } else {
              holds = true;
            }
          }
        }
        if (holds) {
          const errorRange = errorRangeOfDeclaration(self, file, decl);
          if (errorRange !== null) {
            const [start, end] = errorRange;
            // `InternalSymbolNamePrefix` (0xFE) isn't valid UTF-8, so it prints as U+FFFD.
            const name: Arg =
              id === assignment_declaration
                ? { kind: ArgKind.Bytes, value: letters("\xef\xbf\xbdassignment") }
                : { kind: ArgKind.Atom, value: id };
            if (isEarly) earlyErrorAt(self, [file, start, end], 2323, [name]);
            else errorAt(self, [file, start, end], 2323, [name]);
          }
        }
      }
    }
  }
}

/** `hasExportedMembersOfKind` */
function hasExportedMembersOfKind(self: Checker, moduleSymbol: Sym, kind: SymFlags): boolean {
  const exports = pinned(self.files.eachExport(moduleSymbol));
  let found: boolean = false;
  for (let next = exports.next(); next !== null; next = exports.next()) {
    const [name, symbol] = next;
    if (name !== export_equals && (getSymbolFlags(self, symbol) & kind) !== 0) {
      found = true;
      break;
    }
  }
  return found;
}

/** `hasShadowedNamespace` */
function hasShadowedNamespace(self: Checker, symbol: Sym): boolean {
  const files = self.files;
  const flags = files.flags(symbol);
  const other = SYM_FLAGS_NAMESPACE_MODULE | SYM_FLAGS_ALIAS;
  if ((flags & other) >>> 0 !== other) return false;
  const types = SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  const alias = resolveAlias(self, symbol);
  if (alias.kind === AliasTargetKind.Symbol) {
    const target = alias.value;
    return (files.flags(target) & SYM_FLAGS_NAMESPACE) !== 0 && hasExportedMembersOfKind(self, target, types);
  }
  return false;
}

/** `isTopLevelInExternalModuleAugmentation` */
function isTopLevelInExternalModuleAugmentation(self: Checker, file: FileId, decl: Decl): boolean {
  const statement = filesStatementOfDeclaration(self.files, file, decl);
  if (statement === null) return false;
  const parentOfStmt = checkerBound(self, file).parentOfStmt(statement);
  return parentOfStmt.kind === ParentKind.Module && isExternalModuleAugmentation(self, file, parentOfStmt.value);
}

/** `IsExternalModuleAugmentation` */
export function isExternalModuleAugmentation(self: Checker, file: FileId, m: ModuleId): boolean {
  return self.files.isExternalModuleAugmentation(file, m);
}

/**
 * True if `checkExternalModuleExports` is called for `module` no later than `file` is checked: by
 * `checkSourceFile`, for a file that's a module, or by `checkExportAssignment`, for the ambient module whose body
 * has it as a statement.
 */
export function areModuleExportsChecked(self: Checker, module: Sym, file: FileId): boolean {
  const all = listDeref<[FileId, Decl]>(self.files.declsOf(module));
  let found: boolean = false;
  for (const [of, decl] of all) {
    let checkedNoLaterThan = isCheckedNoLaterThan(self, of, file);
    if (checkedNoLaterThan) {
      if (decl.kind === DeclKind.File) {
        checkedNoLaterThan = true;
      } else if (decl.kind === DeclKind.Module) {
        const m = decl.value;
        const hir = checkerHir(self, of);
        // `IsAmbientModule`
        const list = hir.modules;
        let holds: boolean = (list !== null ? list.all() : [])[m].name.kind !== ModuleNameKind.Ident;
        if (holds) {
          const list = hir.modules;
          const pair = (list !== null ? list.all() : [])[m].body.range();
          const ids = hir.ids;
          const [from, to] = pair;
          holds = anyFrom(from, to, i => {
            const s = stmtIdFrom(ids[i]);
            const kind = hir.stmts[s].kind;
            return kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign;
          });
        }
        checkedNoLaterThan = holds;
      } else {
        checkedNoLaterThan = false;
      }
    }
    if (checkedNoLaterThan) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if `symbol` is the export `id` of a file that's checked before `file`. `getExportsOfModule` includes what
 * `export *` adds, so `checkExternalModuleExports` for that file reports at the declarations in a module that it
 * re-exports.
 */
function isExportOfFileCheckedBefore(self: Checker, id: SemaAtom, symbol: Sym, file: FileId): boolean {
  const files = self.files;
  const before = files.rankOfFile(file);
  const all = files.order;
  const count = Math.min(all.length, before);
  return anyFrom(0, count, i => {
    const other = all[i];
    // The trees of an earlier file may be gone, but never those of a file with an `export *`. Such a file isn't a
    // leaf either, and a leaf's data is freed after its task.
    const module = files.module(other);
    return (
      !module.isLeaf &&
      module.facts.hasExportStars &&
      module.isModule() &&
      isCheckedNoLaterThan(self, other, file) &&
      files.exportsOfModule(files.fileSymbol(other)).some(other => other[0] === id && other[1].equals(symbol))
    );
  });
}

/**
 * `getBindAndCheckDiagnosticsWithChecker`: true if the checker of `collected` has visited `visited` by the time it
 * collects the diagnostics of `collected`, so that `collected` gets what checking `visited` reports in it.
 */
export function isCheckedNoLaterThan(self: Checker, visited: FileId, collected: FileId): boolean {
  "use inline";
  const files = self.files;
  const rank = files.rankOfFile(visited);
  const last = files.rankOfFile(collected);
  return rank <= last && reportsSemanticErrors(self, visited);
}

/**
 * Runs `reportConflictsOfLateBoundMembers` for each class, interface and type literal whose members have been
 * requested.
 */
function checkDuplicateMembers(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, file);
  const all = hir.interfaces;
  const types = hir.types;
  const vec = pinned(new Vec<Span<MemberId>>());
  for (const classe of hir.classes) vec.push(classe.members);
  for (const item of all) vec.push(item.members);
  for (const type2 of types) {
    const kind = type2.kind;
    const span = kind.kind === TypeNodeKindTag.Object && !rangeSetContain_BoxHirTextRanges(unchecked, type2.pos) ? kind.value : null;
    if (span === null) continue;
    vec.push(span);
  }
  for (const members of vec.all()) {
    if (members.isEmpty() || isNeverChecked(self, hir.members[members.at(0)].namePos)) continue;
    // Another declaration of the container may have the late-bound member.
    const all: Lasting<boolean[]> = [false, true];
    for (const isStatic of all) {
      const from = members.start;
      const end = (members.start + members.len) >>> 0;
      let parent: u32 | null = null;
      for (let i = from; i < end; i++) {
        const f = (m: MemberId): SymbolId | null => {
          const boundSymbol = bound.symbols.get(bound.memberSymbol[m]);
          if (boundSymbol === null) return null;
          return ((hir.members[m].flags & FLAGS_STATIC) !== 0) === isStatic ? boundSymbol.parent : null;
        };
        const symbolId = f(memberIdFrom(i));
        if (symbolId !== null) {
          parent = symbolId;
          break;
        }
      }
      if (parent !== null && symbolIdIsSome(parent)) {
        const container = self.files.sym(file, parent);
        reportConflictsOfLateBoundMembers(self, file, container, isStatic);
      }
    }
  }
}

/** The errors `lateBindMember` and `combineSymbolTables` report for one side of `container`, restricted to `file`. */
export function reportConflictsOfLateBoundMembers(self: Checker, file: FileId, container: Sym, isStatic: boolean): void {
  const late = lateBoundMembers(self, container, isStatic);
  if (late === null) return;
  for (const conflict of late.it.value.value.conflicts.all()) {
    switch (conflict.kind) {
      case LateBoundConflictKind.Duplicate: {
        const { first: name, second: earlier, third: rejected } = conflict;
        const span = spanOfDeclaration(self, rejected[0], rejected[1]);
        if (span === null) continue;
        const [of, from, to] = span;
        // `name := memberName`, `DeclarationNameToString(declName)` for a unique symbol. The default
        // library's text isn't stored.
        const all = cowDeref_U8s(checkerHir(self, of).text);
        let name2: Arg;
        done: {
          if (from <= to && to <= all.length) {
            const nameText = cut(all, from, to);
            if (atoms(self).isSymbolName(name)) {
              name2 = { kind: ArgKind.Bytes, value: nameText };
              break done;
            }
          }
          name2 = { kind: ArgKind.Atom, value: name };
        }
        const decls = earlier.all();
        for (const at of decls) {
          if (at[0] === file) {
            const declarationSpan = spanOfDeclaration(self, at[0], at[1]);
            if (declarationSpan !== null) errorAt(self, declarationSpan, 2300, [name2]);
          }
        }
        for (const at of [rejected] as const) {
          if (at[0] === file) {
            const declarationSpan = spanOfDeclaration(self, at[0], at[1]);
            if (declarationSpan !== null) errorAt(self, declarationSpan, 2300, [name2]);
          }
        }
        break;
      }
      case LateBoundConflictKind.NotMerged: {
        const { first: target, second: source, third: either } = conflict;
        const decls = target.all();
        const target2 = pinned(new Vec<[u32, Decl, boolean]>());
        target2.reserve(decls.length);
        for (const decl of decls) target2.push([decl[0], decl[1], true]);
        const sourceDecls = source.all();
        const source2 = pinned(new Vec<[u32, Decl, boolean]>());
        source2.reserve(sourceDecls.length);
        for (const sourceDecl of sourceDecls) source2.push([sourceDecl[0], sourceDecl[1], true]);
        const code = codeOfMergeSymbolError(either);
        reportMergeSymbolError(self, file, target2.all(), source2.all(), container, code);
        break;
      }
      case LateBoundConflictKind.NonModuleEntity: {
        const { first: source, second: target } = conflict;
        if (source[0] === file) {
          const declarationSpan = spanOfDeclaration(self, source[0], source[1]);
          if (declarationSpan !== null) errorAt(self, declarationSpan, 2649, [{ kind: ArgKind.Sym, value: target }]);
        }
        break;
      }
    }
  }
}

/** `checkObjectTypeForDuplicateDeclarations`. `node` is the class, interface or type literal that has `members`. */
export function checkObjectTypeForDuplicateDeclarations(
  checker: Checker,
  file: FileId,
  node: Node,
  members: Span<MemberId>,
  checkPrivateNames: boolean,
): void {
  const hir = checkerHir(checker, file);
  // FOR SPEED: a single member of an interface or a type literal has nothing to conflict with, unless it's static
  // like a class's `prototype`.
  if (!checkPrivateNames && members.len < 2) {
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    if (!anyFrom(from, end, i => (hir.members[memberIdFrom(i)].flags & FLAGS_STATIC) !== 0)) return;
  }
  // `instanceNames`, `staticNames`: 1 for a property, 2 for an accessor, 3 once errors have been reported.
  const names = pinned(HashMap.default2_3<[SemaAtom, boolean], typeof OfAtomAtomAndBoolean>(OfAtomAtomAndBoolean));
  // 1 for an instance member, 2 for a static member.
  const privateNames = pinned(HashMap.default2_3<SemaAtom, typeof OfU32>(OfU32));
  const from = members.start;
  const end = (members.start + members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    const isStatic = (member.flags & FLAGS_STATIC) !== 0;
    const name = member.kind === MemberKind.Constructor ? null : declaredMemberName(checker, file, member.key);
    // The arguments of `checkPropertyOrAccessor`. A kind of 0 means it isn't called.
    const declared = pinned(new Vec<[Decl, u32, u8, boolean]>(64));
    if (member.kind === MemberKind.Constructor) {
      const self = hir.fns[member.func].params;
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const p = paramIdFrom(i2);
        if ((hir.params[p].flags & FLAGS_PARAMETER_PROPERTY) !== 0) {
          const kind = hir.pats[hir.params[p].pat].kind;
          if (kind.kind === PatKindTag.Ident) {
            const name = kind.value;
            declared.push([{ kind: DeclKind.ParameterProperty, value: p }, name, 1, false]);
          }
        }
      }
    } else if (name !== null) {
      if (isStatic && name === prototype && !hir.isAmbient(node)) reportStaticPropertyNameConflict(checker, file, m, name);
      const memberKind = member.kind;
      const kind =
        memberKind === MemberKind.Property && (member.flags & FLAGS_ACCESSOR) === 0
          ? 1
          : memberKind === MemberKind.Property || memberKind === MemberKind.Getter || memberKind === MemberKind.Setter
            ? 2
            : 0;
      // `getSymbolOfDeclaration` binds the names of that side for a computed name.
      if (kind !== 0 || member.key.kind === PropKeyKind.Computed) {
        declared.push([{ kind: DeclKind.Member, value: m }, name, kind, isStatic]);
      }
    }
    const all = declared.all();
    for (const [declaration, name, kind, isStatic] of all) {
      const count = listDeref<[FileId, Decl]>(declarationsOfSymbolOfDeclaration(checker, file, declaration)).length;
      if (count < 2 || kind === 0) continue;
      const state = names.getOr([name, isStatic], 0);
      if (state === 0) {
        names.insert([name, isStatic], kind);
      } else if (state === 1 || (state === 2 && kind !== 2)) {
        names.insert([name, isStatic], 3);
        const class_ = member.key.kind === PropKeyKind.Private ? DiagnosticClass.EarlyError : DiagnosticClass.Semantic;
        reportDuplicateMemberErrors(checker, file, members, name, isStatic, 2300, class_);
      }
    }
    if (checkPrivateNames) {
      const key = member.key;
      if (name !== null && key.kind === PropKeyKind.Private) {
        const entry = privateNames.entry(name);
        let x: Aim<u8>;
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = new ToPlace<u8>(
            () => it.rows.values.room[at],
            x2 => {
              it.rows.values.room[at] = x2;
            },
          );
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, 0);
          x = new ToPlace<u8>(
            () => it.rows.values.room[at],
            x2 => {
              it.rows.values.room[at] = x2;
            },
          );
        }
        const before = aimed<u8>(x);
        aim<u8>(x, aimed<u8>(x) | (isStatic ? 2 : 1));
        if (before !== 3 && aimed<u8>(x) === 3)
          reportDuplicateMemberErrors(checker, file, members, name, null, 2804, DiagnosticClass.EarlyError);
      }
    }
  }
}

/** `reportDuplicateMemberErrors`. `isStatic` is `null` without `checkStatic`. */
function reportDuplicateMemberErrors(
  checker: Checker,
  file: FileId,
  members: Span<MemberId>,
  name: SemaAtom,
  isStatic: boolean | null,
  code: u32,
  class_: DiagnosticClass,
): void {
  const hir = checkerHir(checker, file);
  const from = members.start;
  const end = (members.start + members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    const named = pinned(new Vec<Decl>(64));
    if (member.kind === MemberKind.Constructor) {
      const self = hir.fns[member.func].params;
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const p = paramIdFrom(i2);
        if ((hir.params[p].flags & FLAGS_PARAMETER_PROPERTY) !== 0) {
          const kind = hir.pats[hir.params[p].pat].kind;
          if (kind.kind === PatKindTag.Ident && kind.value === name) named.push({ kind: DeclKind.ParameterProperty, value: p });
        }
      }
    } else {
      if (isStatic === null || isStatic === hir.isStatic(hir.node<MemberId>(m, memberIdToNode))) {
        const flags = flagsOfMember(member);
        if (flags !== null && (flags[0] & SYM_FLAGS_CLASS_MEMBER) !== 0 && declaredMemberName(checker, file, member.key) === name) {
          named.push({ kind: DeclKind.Member, value: m });
        }
      }
    }
    for (const declaration of named.all()) {
      const declarationSpan = spanOfDeclaration(checker, file, declaration);
      if (declarationSpan === null) continue;
      // `symbolToString(symbol)`: the source text of the name in its first declaration.
      const declarations = declarationsOfMember(checker, file, declaration);
      const decls = listDeref<[FileId, Decl]>(declarations);
      const first = decls.length > 0 ? decls[0] : null;
      // The default library's text isn't stored. It writes names without quotes, and `[Symbol.x]` the usual
      // way.
      const isStored = first === null || cowDeref_U8s(checkerHir(checker, first[0]).text).length !== 0;
      const first2 = first !== null && isStored ? first : null;
      const first3 = first2 !== null ? spanOfDeclaration(checker, first2[0], first2[1]) : null;
      const [of, from2, to]: [FileId, u32, u32] = first3 ?? declarationSpan;
      // `GetTextOfNode` doesn't skip the `*` before the name.
      const fromStartOfErrorRange = startOfErrorRange(checkerHir(checker, of), from2, to);
      const x = isStored || atoms(checker).isSymbolName(name);
      const text: Arg = x
        ? { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(checkerHir(checker, of).text), fromStartOfErrorRange, to) }
        : { kind: ArgKind.Atom, value: name };
      errorAt(checker, declarationSpan, code, [text]).class_ = class_;
    }
  }
}

/** `checkClassForStaticPropertyNameConflicts`: 2699 */
function checkStaticPropertyNameConflicts(checker: Checker, file: FileId): void {
  const hir = checkerHir(checker, file);
  if (moduleOptions(checker, file).useDefineForClassFields || hir.kind === FileKind.Declaration) return;
  const end = hir.classes.length;
  for (let c = 0; c < end; c++) {
    if ((hir.classes[c].flags & FLAGS_AMBIENT) !== 0) continue;
    const self = hir.classes[c].members;
    const from = self.start;
    const end2 = (self.start + self.len) >>> 0;
    for (let i = from; i < end2; i++) {
      const m = memberIdFrom(i);
      const member = hir.members[m];
      if ((member.flags & FLAGS_STATIC) === 0 || !(member.key.kind === PropKeyKind.Name || member.key.kind === PropKeyKind.Computed))
        continue;
      // `getEffectivePropertyNameForPropertyNameNode`
      const name = memberName(checker, file, member.key);
      if (name !== null) {
        const atoms2 = atoms(checker).bytes(name);
        if (isText(atoms2, "name") || isText(atoms2, "length") || isText(atoms2, "caller") || isText(atoms2, "arguments"))
          reportStaticPropertyNameConflict(checker, file, m, name);
      }
    }
  }
}

/**
 * Reports TS2699 on the name of static member `m`. The arguments are the property name and `symbolToString` of the
 * class, interface or type literal.
 */
export function reportStaticPropertyNameConflict(self: Checker, file: FileId, m: MemberId, name: SemaAtom): Pinned<Reported> {
  const at = checkerHir(self, file).members[m].namePos;
  const at2 = endOfMemberName(self, file, m);
  const bound = checkerBound(self, file);
  const item = bound.memberOwner[m];
  let literalName: Pinned<Buf>;
  let container: Arg;
  matched: {
    switch (item.kind) {
      case MemberOwnerKind.Class: {
        const class_ = item.value;
        const symbol = bound.classSymbol[class_];
        if (symbolIdIsSome(symbol)) container = { kind: ArgKind.Sym, value: self.files.sym(file, symbol) };
        else container = { kind: ArgKind.Atom, value: checkerHir(self, file).classes[class_].name };
        break matched;
      }
      case MemberOwnerKind.Interface: {
        const it = item.value;
        if (symbolIdIsSome(bound.interfaceSymbol[it])) {
          container = { kind: ArgKind.Sym, value: self.files.sym(file, bound.interfaceSymbol[it]) };
          break matched;
        }
        break;
      }
      case MemberOwnerKind.TypeLiteral: {
        const node = item.value;
        literalName = nameOfTypeLiteral(self, file, node);
        container = { kind: ArgKind.Bytes, value: literalName.bytes() };
        break matched;
      }
    }
    container = { kind: ArgKind.Bytes, value: NOTHING };
  }
  return errorAt(self, [file, at, at2], 2699, [{ kind: ArgKind.Atom, value: name }, container]);
}
