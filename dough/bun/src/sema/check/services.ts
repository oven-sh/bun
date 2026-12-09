"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { addressOfElement, ch, letters, subarray } from "dough";
import {
  Child,
  CompilerOptions,
  FileInfo,
  NODE_FLAGS_AMBIENT,
  NODE_FLAGS_AWAIT_USING,
  NODE_FLAGS_CONST,
  NODE_FLAGS_GLOBAL_AUGMENTATION,
  NODE_FLAGS_IN_WITH_STATEMENT,
  NODE_FLAGS_LET,
  NODE_FLAGS_NAMESPACE,
  NODE_FLAGS_OPTIONAL_CHAIN,
  NODE_FLAGS_USING,
  NodeRef,
  OfNodeRef,
  RowKind,
  TypeTest,
  modifierFlagsFrom,
  servicesTypeTest,
} from "../../ahead.ts";
import { indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { OfFileIdAndExprId, OfTypeOpAndU32, OfU32AndVocabularySignatureKind } from "../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { type SemaAtom, atomIsNone, writtenName } from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  FnOwnerKind,
  ParentKind,
  SYMBOL_ID_NONE,
  type ScopeId,
  type SymbolId,
  scopeIdIsSome,
  scopeIdSome,
  symbolIdSome,
} from "../bind/index.ts";
import { contextualTypeForArgument, resolvedSignature } from "./call.ts";
import { checkSourceFileSilently } from "./check-source-file.ts";
import { apparentTypeOfContextualType, contextualType, popContextualType, pushContextualType } from "./context.ts";
import { sigOfFn, typeFromNode } from "./decl.ts";
import { enclosingScopeOfExpr, enclosingScopeOfMember, enclosingScopeOfPat, enclosingScopeOfProperty } from "./enclosing-declaration.ts";
import { reportsSemanticErrors } from "./errors-js.ts";
import { contextualJsxElementAttributesType } from "./errors-jsx.ts";
import type { Checker } from "./flow.ts";
import { atoms, beginRecheck, checkerBound, checkerHir, endRecheck } from "./index.ts";
import { type Entry as ServicesSymbolsEntry, OfSymbolsKey, Services } from "./services/symbols.ts";
import { servicesTypeOfPartOfTypeNode } from "./services/type-at-location.ts";
import { type VisitedKind, symbolsOfDeclarations, visitedKind } from "./services/visited.ts";
import type { Location, ModifierFlags, NodeFlags, SymbolRef } from "./services/vocabulary.ts";
import { endOfNode } from "./spans.ts";
import type { ModuleTypes } from "../driver/typed-files.ts";
import {
  BinOp,
  type CaseId,
  Chain,
  type ClassId,
  type EnumMemberId,
  type ExportSpecId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_TYPE_ONLY,
  FileKind,
  type Flags,
  type FnId,
  type ImportSpecId,
  type MemberId,
  ModuleNameKind,
  type NameId,
  type ParamId,
  type PatElemId,
  type PatId,
  type PatPropId,
  type PropId,
  PropKind,
  ResolutionMode,
  type StmtId,
  StmtKindTag,
  type TupleElemId,
  type TypeNodeId,
  type TypeParamId,
  type VarDeclId,
  VarKind,
  exprIdFrom,
  exprIdIsSome,
  fileInIsInWith,
  fnIdSome,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_FILE,
  NODE_NONE,
  type Node,
  type NodeData,
  NodeDataKind,
  OfSemaNodeNode,
  Part,
  caseIdToNode,
  classIdToNode,
  enumMemberIdToNode,
  exportSpecIdToNode,
  exprIdToNode,
  fnIdToNode,
  importSpecIdToNode,
  kindIsFunctionLike,
  memberIdToNode,
  nameIdToNode,
  nodeIsSome,
  nodePart_205,
  nodeRow,
  nodeWith,
  paramIdToNode,
  patElemIdToNode,
  patIdToNode,
  patPropIdToNode,
  propIdToNode,
  stmtIdToNode,
  tupleElemIdToNode,
  typeNodeIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import { type FileId, OfFileId } from "../program.ts";
import { OfSigId, OfTypesTypeId, type SigId, TYPE_ID_ERROR, type TypeId } from "../types.ts";

/** Above this many constituents, signatures or elements, a result that takes a pass over all of them is cached. */
export const MANY: usize = 16;

/** A child node in the current file that is a HIR node or wraps one. */
class ChildSpan implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** Its index among the children. */
    readonly position: u32,
    readonly node: Node,
  ) {}
}

/** The children of a node with many children, indexed for `Services.nameAt`. */
export class ManyChildren implements Value {
  constructor(
    /** The children that are HIR nodes or wrap one. Both their starts and their ends are non-decreasing. */
    readonly spans: Lasting<ChildSpan[]>,
    /** The other children, each with its index among the children. */
    readonly parts: Lasting<[u32, Node][]>,
  ) {}

  /** Pushes the parts and the children that contain `offset`, in child order. Finds the children by binary search. */
  pushContaining(offset: u32, work: Pinned<Vec<Node>>): void {
    const from = partitionPoint(this.spans, 0, this.spans.length, it => it.end <= offset);
    const to = partitionPoint(this.spans, 0, this.spans.length, it => it.start <= offset);
    const all: Lasting<ChildSpan[]> = from <= to && to <= this.spans.length ? subarray(this.spans, from, to) : [];
    let containing: Lasting<ChildSpan[]> = all;
    const parts = this.parts;
    for (const [position, part] of parts) {
      for (;;) {
        const left = containing;
        if (!(left.length > 0 && left[0].position < position)) break;
        containing = subarray(left, 1);
        const childSpan: ChildSpan | null = left[0];
        if (childSpan === null) break;
        work.push(childSpan.node);
      }
      work.push(part);
    }
    for (const item of containing) work.push(item.node);
  }
}

/**
 * Calls `then` with the services for `file`, which has just been checked.
 *
 * Without `readLibrary`, nothing in the default library counts as deprecated.
 */
export function withServices<R>(
  self: Checker,
  file: FileId,
  readLibrary: ((a: Bytes, b: (a: Bytes) => void) => void) | null,
  then: (a: Pinned<Services>) => R,
): R {
  // `checkFile` skips a file that reports no semantic errors, and rules don't query in source order.
  if (self.task.file === file && checkerBound(self, file).hasTypesThatDependOnOrder() && !reportsSemanticErrors(self, file))
    checkSourceFileSilently(self, file);
  // A reference whose control flow walk is too deep disables the analysis (2563). From then on every reference
  // has the error type until the enclosing function or module block ends, which at the top level of a file is
  // never. Rule queries aren't inside any block, so they start with the analysis enabled. Results the check
  // stored while it was disabled stay.
  const flowAnalysisWasDisabled = pinned(self.flowAnalysisDisabled.taken());
  const services = pinned(
    new Services(
      /* c */ self,
      file,
      new Records<ServicesSymbolsEntry>(),
      /* symbolIds */ HashMap.default2(OfSymbolsKey),
      /* properties */ HashMap.default2(OfTypesTypeId),
      /* signatures */ HashMap.default2(OfSigId),
      /* typesAt */ HashMap.default2(OfNodeRef),
      /* opsOnMany */ HashMap.default2(OfTypeOpAndU32),
      /* flagsOfMany */ HashMap.default2(OfTypesTypeId),
      /* manySignatures */ HashMap.default2(OfU32AndVocabularySignatureKind),
      /* expectedOfMany */ HashMap.default2(OfFileIdAndExprId),
      /* children */ HashMap.default2(OfNodeRef),
      /* superTypeNodes */ HashMap.default2(OfNodeRef),
      /* manyChildren */ HashMap.default2(OfSemaNodeNode),
      /* symbolsOfDeclarations */ null,
      readLibrary,
      flowAnalysisWasDisabled.moved(),
    ),
  );
  try {
    return then(services);
  } finally {
    servicesDrop(services);
  }
}

/**
 * Calls `then` with the services for `file`, which has just been checked.
 *
 * Without `readLibrary`, nothing in the default library counts as deprecated.
 */
export function withServices_ModuleTypesFn(
  self: Checker,
  file: FileId,
  readLibrary: ((a: Bytes, b: (a: Bytes) => void) => void) | null,
  then: (a: Pinned<Services>) => Pinned<ModuleTypes>,
): ModuleTypes {
  // `checkFile` skips a file that reports no semantic errors, and rules don't query in source order.
  if (self.task.file === file && checkerBound(self, file).hasTypesThatDependOnOrder() && !reportsSemanticErrors(self, file))
    checkSourceFileSilently(self, file);
  // A reference whose control flow walk is too deep disables the analysis (2563). From then on every reference
  // has the error type until the enclosing function or module block ends, which at the top level of a file is
  // never. Rule queries aren't inside any block, so they start with the analysis enabled. Results the check
  // stored while it was disabled stay.
  const flowAnalysisWasDisabled = pinned(self.flowAnalysisDisabled.taken());
  const services = pinned(
    new Services(
      /* c */ self,
      file,
      new Records<ServicesSymbolsEntry>(),
      /* symbolIds */ HashMap.default2(OfSymbolsKey),
      /* properties */ HashMap.default2(OfTypesTypeId),
      /* signatures */ HashMap.default2(OfSigId),
      /* typesAt */ HashMap.default2(OfNodeRef),
      /* opsOnMany */ HashMap.default2(OfTypeOpAndU32),
      /* flagsOfMany */ HashMap.default2(OfTypesTypeId),
      /* manySignatures */ HashMap.default2(OfU32AndVocabularySignatureKind),
      /* expectedOfMany */ HashMap.default2(OfFileIdAndExprId),
      /* children */ HashMap.default2(OfNodeRef),
      /* superTypeNodes */ HashMap.default2(OfNodeRef),
      /* manyChildren */ HashMap.default2(OfSemaNodeNode),
      /* symbolsOfDeclarations */ null,
      readLibrary,
      flowAnalysisWasDisabled.moved(),
    ),
  );
  try {
    return then(services).moved();
  } finally {
    servicesDrop(services);
  }
}

/**
 * Calls `then` with the services for `file`, which has just been checked.
 *
 * Without `readLibrary`, nothing in the default library counts as deprecated.
 */
export function withServices_UnitFn(
  self: Checker,
  file: FileId,
  readLibrary: ((a: Bytes, b: (a: Bytes) => void) => void) | null,
  then: (a: Pinned<Services>) => void,
): void {
  // `checkFile` skips a file that reports no semantic errors, and rules don't query in source order.
  if (self.task.file === file && checkerBound(self, file).hasTypesThatDependOnOrder() && !reportsSemanticErrors(self, file))
    checkSourceFileSilently(self, file);
  // A reference whose control flow walk is too deep disables the analysis (2563). From then on every reference
  // has the error type until the enclosing function or module block ends, which at the top level of a file is
  // never. Rule queries aren't inside any block, so they start with the analysis enabled. Results the check
  // stored while it was disabled stay.
  const flowAnalysisWasDisabled = pinned(self.flowAnalysisDisabled.taken());
  const services = pinned(
    new Services(
      /* c */ self,
      file,
      new Records<ServicesSymbolsEntry>(),
      /* symbolIds */ HashMap.default2(OfSymbolsKey),
      /* properties */ HashMap.default2(OfTypesTypeId),
      /* signatures */ HashMap.default2(OfSigId),
      /* typesAt */ HashMap.default2(OfNodeRef),
      /* opsOnMany */ HashMap.default2(OfTypeOpAndU32),
      /* flagsOfMany */ HashMap.default2(OfTypesTypeId),
      /* manySignatures */ HashMap.default2(OfU32AndVocabularySignatureKind),
      /* expectedOfMany */ HashMap.default2(OfFileIdAndExprId),
      /* children */ HashMap.default2(OfNodeRef),
      /* superTypeNodes */ HashMap.default2(OfNodeRef),
      /* manyChildren */ HashMap.default2(OfSemaNodeNode),
      /* symbolsOfDeclarations */ null,
      readLibrary,
      flowAnalysisWasDisabled.moved(),
    ),
  );
  try {
    then(services);
    return;
  } finally {
    servicesDrop(services);
  }
}

function servicesDrop(self: Pinned<Services>): void {
  const x = pinned(self.flowAnalysisWasDisabled.taken());
  self.c.flowAnalysisDisabled.become(x);
  self.c.recheckedExprs.clear();
  self.c.recheckedMembers.clear();
}

/**
 * True if control flow analysis was disabled when the check of the file finished, or a query
 * has disabled it since. Some references in the file then have the error type.
 */
export function servicesWasFlowAnalysisEverDisabled(self: Pinned<Services>): boolean {
  "use inline";
  const file = self.file;
  if (self.flowAnalysisWasDisabled.all().includes(file)) return true;
  const file2 = self.file;
  return self.c.flowAnalysisDisabled.all().includes(file2);
}

export function servicesList<T>(self: Pinned<Services>, items: Lasting<T[]>): Lasting<T[]> {
  "use inline";
  if (items.length === 0) return [];
  return allocSliceCopy<T>(items);
}

export function servicesList2(self: Pinned<Services>, items: Bytes): Bytes {
  "use inline";
  if (items.length === 0) return OF_TEXT_TABLE;
  return allocSliceCopy2(items);
}

/** True if `file` is in the program, so its tree can be read. */
function servicesHasFile(self: Pinned<Services>, file: FileId): boolean {
  return file < self.c.files.modules.length;
}

/** Returns `node` with its file's HIR, if it's a node in a file of the program. */
export function servicesValid(self: Pinned<Services>, node: NodeRef): [Pinned<FileInInArena>, Node] | null {
  "use inline";
  return nodeIsSome(node.node) && servicesHasFile(self, node.file) ? [checkerHir(self.c, node.file), node.node] : null;
}

/** The expression that `node` is, or that `node` parenthesizes. */
export function servicesExprOf(self: Pinned<Services>, node: NodeRef): ExprId | null {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return null;
  const [hir, at] = fileIn;
  const data = hir.data(at);
  if (data.kind === NodeDataKind.Expr) return data.value;
  if (data.kind === NodeDataKind.Paren) {
    const p = data.value;
    return p < hir.parens.length ? hir.parens[p][0] : null;
  }
  // A function or class expression's node data is its function or class handle, not an
  // `ExprId`.
  const withKind = hir.withKind(at);
  if (withKind === Kind.FunctionExpression || withKind === Kind.ArrowFunction) {
    const all = checkerBound(self.c, node.file).fns;
    const at2 = hir.functionOf(at);
    if (at2 >= all.length) return null;
    const owner = all[at2].owner;
    if (owner.kind === FnOwnerKind.Expr) return owner.value;
    return null;
  }
  if (withKind === Kind.ClassExpression) {
    const all = checkerBound(self.c, node.file).classOwner;
    const at2 = hir.classOf(at);
    if (at2 >= all.length) return null;
    const item = all[at2];
    if (item.kind === ClassOwnerKind.Expr) return item.value;
    return null;
  }
  return null;
}

export function servicesCompilerOptions(self: Pinned<Services>): Pinned<CompilerOptions> {
  const options = self.c.files.options;
  // TypeScript 7 dropped both options. They're always on.
  return new CompilerOptions(
    options.strictNullChecks,
    options.strictFunctionTypes,
    options.strictBindCallApply,
    options.strictPropertyInitialization,
    options.noImplicitAny,
    options.noImplicitThis,
    options.noImplicitReturns,
    options.noImplicitOverride,
    options.useUnknownInCatchVariables,
    options.noUncheckedIndexedAccess,
    options.noPropertyAccessFromIndexSignature,
    options.noFallthroughCasesInSwitch,
    options.exactOptionalPropertyTypes,
    options.isolatedModules,
    options.isolatedDeclarations,
    options.verbatimModuleSyntax,
    options.experimentalDecorators,
    options.emitDecoratorMetadata,
    /* allowSyntheticDefaultImports */ true,
    /* esModuleInterop */ true,
    options.allowJs,
    options.checkJs === true,
    options.useCaseSensitiveFileNames,
  );
}

export function servicesCurrentDirectory(self: Pinned<Services>): Bytes {
  return self.c.files.options.currentDirectory.bytes();
}

export function servicesFileInfo(services: Pinned<Services>, file: FileId): Pinned<FileInfo> {
  if (!servicesHasFile(services, file))
    return new FileInfo(
      /* fileName */ NOTHING,
      /* isDefaultLibrary */ false,
      /* isFromExternalLibrary */ false,
      /* isDeclarationFile */ false,
      /* isJavascript */ false,
      /* packageName */ null,
    );
  const module = services.c.files.module(file);
  const { isLib: x, isFromExternalLibrary: x2 } = module;
  const isDeclarationFile = module.facts.kind === FileKind.Declaration;
  const isJavascript = module.facts.isJs;
  const path = pathInNodeModules(module.path.pretty);
  let packageName: Bytes | null;
  if (path !== null) {
    packageName = path;
  } else if (path === null && module.isFromExternalLibrary) {
    const self = servicesPackageNamesOfLinkedFiles(services);
    const finish = self.lookUp(file);
    packageName = finish !== undefined ? finish.bytes() : null;
  } else {
    packageName = null;
  }
  return new FileInfo(
    /* fileName */ module.path.pretty,
    /* isDefaultLibrary */ x,
    /* isFromExternalLibrary */ x2,
    isDeclarationFile,
    isJavascript,
    packageName,
  );
}

/**
 * `sourceFileToPackageName` for files reached through a symlink in `node_modules`, as in a
 * workspace. Their real paths don't contain `node_modules`, so the name comes from an import
 * that refers to them as a package.
 */
function servicesPackageNamesOfLinkedFiles(self: Pinned<Services>): Pinned<HashMap<FileId, Pinned<Buf>, typeof OfFileId>> {
  const program = self.c.p;
  if (program.packageNamesOfLinkedFilesAt[0] === null) {
    const turn = beginOnce(addressOfElement(program.packageNamesOfLinkedFilesAt, 0));
    try {
      if (program.packageNamesOfLinkedFilesAt[0] === null) {
        program.packageNamesOfLinkedFilesAt[0] = null;
        const files = program.files;
        const names = pinned(HashMap.default2<FileId, Pinned<Buf>, typeof OfFileId>(OfFileId));
        for (const module of files.modules.all()) {
          const iterator = pinned(module.module.module.imports.iter());
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            const specifier = next[0][0];
            const file = next[1];
            const module = files.module(file);
            if (!module.isFromExternalLibrary || atomIsNone(module.packageJsonDirectory)) continue;
            const directory = files.atoms.bytes(module.packageJsonDirectory);
            const rest = stripPrefixBytes(module.path.pretty, directory);
            const inPackage = rest !== null ? stripPrefix(rest, "/") : null;
            const package_ = packageOfSpecifier(files.atoms.bytes(specifier));
            if (!(package_ !== null && inPackage !== null)) continue;
            if (pathInNodeModules(module.path.pretty) !== null) continue;
            const name = pinned(concat(package_, letters("/"), inPackage));
            // Keep the smallest name, so the result doesn't depend on the order of the
            // imports.
            const entry = names.entry(file);
            switch (entry.kind) {
              case EntryKind.Occupied: {
                const known = entry.value;
                if (orderOfBytes(name.bytes(), known.rows.values.room[known.at].bytes()) < 0) {
                  known.rows.values.room[known.at].become(name);
                  break;
                }
                break;
              }
              case EntryKind.Vacant:
                entry.value.insert(name);
                break;
            }
          }
        }
        program.packageNamesOfLinkedFilesAt[0] = names as Pinned<HashMap<FileId, Pinned<Buf>, typeof OfFileId>> | null;
      }
    } finally {
      endOnce(turn);
    }
  }
  return program.packageNamesOfLinkedFilesAt[0]!;
}

/** `checker.getAmbientModules().find(it => it.name === '"name"')` */
export function servicesAmbientModule(self: Pinned<Services>, name: Bytes): SymbolRef | null {
  const name2 = atoms(self.c).lookup(name);
  if (name2 === null) return null;
  const module = self.c.files.tryFindAmbientModule(name2);
  if (module === null) return null;
  return self.symbol(module);
}

export function servicesResolveModuleName(self: Pinned<Services>, specifier: Bytes): FileId | null {
  const specifier2 = atoms(self.c).lookup(specifier);
  if (specifier2 === null) return null;
  const module = self.c.files.module(self.file);
  const modes = module.defaultMode;
  let found: u32 | null = null;
  for (const item of [modes, ResolutionMode.Import, ResolutionMode.Require, ResolutionMode.None] as const) {
    const fileId = module.imports.get_2([specifier2, item]);
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  return found;
}

/** The node in the current file that `location` refers to, or `NONE`. */
export function servicesNode(self: Pinned<Services>, location: Location): Node {
  const hir = checkerHir(self.c, self.file);
  const locationRow = location.row;
  let row: Node;
  switch (locationRow.kind) {
    case RowKind.File:
      row = NODE_FILE;
      break;
    case RowKind.Expr: {
      const id = locationRow.value;
      row = hir.node<ExprId>(id, exprIdToNode);
      break;
    }
    case RowKind.Parenthesized:
      row = hir.child(locationRow.value);
      break;
    case RowKind.Stmt: {
      const id = locationRow.value;
      row = hir.node<StmtId>(id, stmtIdToNode);
      break;
    }
    case RowKind.Type: {
      const id = locationRow.value;
      row = hir.node<TypeNodeId>(id, typeNodeIdToNode);
      break;
    }
    case RowKind.Pat: {
      const id = locationRow.value;
      row = hir.node<PatId>(id, patIdToNode);
      break;
    }
    case RowKind.PatProp: {
      const id = locationRow.value;
      row = hir.node<PatPropId>(id, patPropIdToNode);
      break;
    }
    case RowKind.PatElem: {
      const id = locationRow.value;
      row = hir.node<PatElemId>(id, patElemIdToNode);
      break;
    }
    case RowKind.Fn: {
      const id = locationRow.value;
      row = hir.node<FnId>(id, fnIdToNode);
      break;
    }
    case RowKind.Class: {
      const id = locationRow.value;
      row = hir.node<ClassId>(id, classIdToNode);
      break;
    }
    case RowKind.Param: {
      const id = locationRow.value;
      row = hir.node<ParamId>(id, paramIdToNode);
      break;
    }
    case RowKind.TypeParam: {
      const id = locationRow.value;
      row = hir.node<TypeParamId>(id, typeParamIdToNode);
      break;
    }
    case RowKind.Member: {
      const id = locationRow.value;
      row = hir.node<MemberId>(id, memberIdToNode);
      break;
    }
    case RowKind.Prop: {
      const id = locationRow.value;
      row = hir.node<PropId>(id, propIdToNode);
      break;
    }
    case RowKind.VarDecl: {
      const id = locationRow.value;
      row = hir.node<VarDeclId>(id, varDeclIdToNode);
      break;
    }
    case RowKind.Case: {
      const id = locationRow.value;
      row = hir.node<CaseId>(id, caseIdToNode);
      break;
    }
    case RowKind.EnumMember: {
      const id = locationRow.value;
      row = hir.node<EnumMemberId>(id, enumMemberIdToNode);
      break;
    }
    case RowKind.ImportSpec: {
      const id = locationRow.value;
      row = hir.node<ImportSpecId>(id, importSpecIdToNode);
      break;
    }
    case RowKind.ExportSpec: {
      const id = locationRow.value;
      row = hir.node<ExportSpecId>(id, exportSpecIdToNode);
      break;
    }
    case RowKind.TupleElem: {
      const id = locationRow.value;
      row = hir.node<TupleElemId>(id, tupleElemIdToNode);
      break;
    }
    case RowKind.Name: {
      const id = locationRow.value;
      row = hir.node<NameId>(id, nameIdToNode);
      break;
    }
    case RowKind.NameAt: {
      const offset = locationRow.value;
      row = servicesNameAt(self, offset);
      break;
    }
  }
  // `node.name`, which is a pattern for a variable, parameter or binding element.
  const part = location.part;
  if (part !== null && part === Part.Name && nodeIsSome(row)) return hir.withName(row);
  if (part !== null) return nodeWith(row, part);
  return row;
}

/** The innermost node that starts at `offset` and has no children: a name or a literal. */
function servicesNameAt(self: Pinned<Services>, offset: u32): Node {
  const hir = checkerHir(self.c, self.file);
  const work = pinned(new Vec<u32>(64));
  work.push(NODE_FILE);
  while (work.length > 0) {
    const at = work.pop();
    const before = work.length;
    const known = self.manyChildren.lookUp(at);
    if (known !== undefined && known !== null) {
      known.pushContaining(offset, work);
    } else {
      let count: i32 = 0;
      hir.forEachChild(at, child => {
        count = (count + 1) | 0;
        // The span of a node derived from another node isn't always known.
        const containsOffset = nodePart_205(child) !== null || (hir.start(child) <= offset && offset < endOfNode(self.c, self.file, child));
        if (containsOffset) work.push(child);
        return false;
      });
      if (count > 16 && known === undefined) {
        const children = servicesManyChildrenOf(self, at);
        self.manyChildren.insert_2(at, children);
      }
    }
    if (work.length === before && at !== NODE_FILE && hir.start(at) === offset) return at;
  }
  return NODE_NONE;
}

/** `null` if a binary search wouldn't find the same children as a linear scan. */
function servicesManyChildrenOf(self: Pinned<Services>, at: Node): ManyChildren | null {
  const hir = checkerHir(self.c, self.file);
  const spans = pinned(new Vec<ChildSpan>());
  const parts = pinned(new Vec<[u32, u32]>(64));
  let position: u32 = 0;
  hir.forEachChild(at, child => {
    const childPart = nodePart_205(child);
    if (childPart !== null && (childPart === Part.Span || childPart === Part.JsxExpression)) {
      // It wraps its row's node, and the rest of it contains no name.
      spans.push(new ChildSpan(hir.start(nodeRow(child)), endOfNode(self.c, self.file, nodeRow(child)), position, /* node */ child));
    } else if (childPart !== null) {
      parts.push([position, child]);
    } else {
      spans.push(new ChildSpan(hir.start(child), endOfNode(self.c, self.file, child), position, /* node */ child));
    }
    position = (position + 1) >>> 0;
    return false;
  });
  const all = spans.all();
  const childSpans = spans.all();
  const count = Math.min(all.length, childSpans.length - 1);
  const isInOrder = allFrom(0, count, i => {
    const a = all[i];
    const b = childSpans[1 + i];
    return a.start <= b.start && a.end <= b.end;
  });
  return isInOrder && parts.length <= 8 ? new ManyChildren(servicesList(self, spans.all()), servicesList(self, parts.all())) : null;
}

export function servicesNodeKind(self: Pinned<Services>, node: NodeRef): Kind {
  const fileIn = servicesValid(self, node);
  return fileIn !== null ? fileIn[0].withKind(fileIn[1]) : Kind.Unknown;
}

export function servicesNodeData(self: Pinned<Services>, node: NodeRef): NodeData {
  const fileIn = servicesValid(self, node);
  return fileIn !== null ? fileIn[0].data(fileIn[1]) : { kind: NodeDataKind.None };
}

export function servicesNodeParent(self: Pinned<Services>, node: NodeRef): Node {
  const fileIn = servicesValid(self, node);
  if (fileIn !== null) {
    const [hir, node] = fileIn;
    if (node !== NODE_FILE) return hir.parent(node);
  }
  return NODE_NONE;
}

export function servicesNodeChild(self: Pinned<Services>, node: NodeRef, child: Child): Node {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return NODE_NONE;
  const [hir, fileInNode] = fileIn;
  switch (child) {
    case Child.Name:
      return hir.withName(fileInNode);
    case Child.PropertyName:
      return hir.propertyName(fileInNode);
    case Child.Expression:
      return hir.expression(fileInNode);
    case Child.Initializer:
      return hir.initializer(fileInNode);
    case Child.Type:
      return hir.typeNode(fileInNode);
    default: {
      const data = hir.data(fileInNode);
      if (data.kind === NodeDataKind.TypeParam) {
        const parameter = data.value;
        if ((child as Child) === Child.Constraint) return hir.node<TypeNodeId>(hir.typeParams[parameter].constraint, typeNodeIdToNode);
      }
      if (data.kind === NodeDataKind.TypeParam) {
        const parameter = data.value;
        return hir.node<TypeNodeId>(hir.typeParams[parameter].default_, typeNodeIdToNode);
      }
      return NODE_NONE;
    }
  }
}

export function servicesNodeChildren(self: Pinned<Services>, of: NodeRef): Lasting<Node[]> {
  const known = self.children.lookUp(of);
  if (known !== undefined) {
    return known;
  }
  const fileIn = servicesValid(self, of);
  if (fileIn === null) return [];
  const [hir, node] = fileIn;
  const children = pinned(new Vec<u32>(64));
  hir.forEachChild(node, child => {
    children.push(child);
    return false;
  });
  const list = servicesList(self, children.all());
  if (children.length > 8) self.children.insertLasting(of, list);
  return list;
}

export function servicesNodeSpan(self: Pinned<Services>, node: NodeRef): [u32, u32] {
  const fileIn = servicesValid(self, node);
  if (fileIn !== null) {
    const [hir, at] = fileIn;
    if (cowDeref_U8s(hir.text).length !== 0) {
      // Finding a node's end takes the file's text, and the default library's text isn't
      // kept.
      const start = hir.start(at);
      const end = endOfNode(self.c, node.file, at);
      // The HIR doesn't record a span for every derived node.
      if (nodePart_205(at) !== null && (end <= start || (start === 0 && hir.start(nodeRow(at)) !== 0))) return [0, 0];
      return [start, end];
    }
  }
  return [0, 0];
}

export function servicesNodeText(self: Pinned<Services>, node: NodeRef): Bytes {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return NOTHING;
  const [hir, fileInNode] = fileIn;
  return atoms(self.c).bytes(hir.withText(fileInNode));
}

/**
 * `checker.getAccessedPropertyName(node)`: the name as written for a property access, or what
 * `tryGetElementAccessExpressionName` finds for the key of an element access.
 */
export function servicesAccessedPropertyName(self: Pinned<Services>, node: NodeRef): Bytes | null {
  const expr = servicesExprOf(self, node);
  if (expr === null) return null;
  const kind = fileInCheckedKind(checkerHir(self.c, node.file), expr);
  let name: SemaAtom;
  if (kind.kind === ExprKindTag.Dot) {
    name = kind.name;
  } else if (kind.kind === ExprKindTag.Index) {
    const index = kind.index;
    const literalKey = self.c.literalKey(node.file, index);
    if (literalKey === null) return null;
    name = literalKey;
  } else {
    return null;
  }
  return writtenName(atoms(self.c).bytes(name));
}

/** The source text from `node`'s first token through its last. */
export function servicesNodeSourceText(self: Pinned<Services>, node: NodeRef): Bytes {
  const [start, end]: [u32, u32] = servicesNodeSpan(self, node);
  const fileIn = servicesValid(self, node);
  if (fileIn !== null) {
    const hir = fileIn[0];
    const all = cowDeref_U8s(hir.text);
    return start <= end && end <= all.length ? cut(all, start, end) : NOTHING;
  }
  return NOTHING;
}

/** `isTypeOnlyImportOrExportDeclaration` if `withParents`, else `node.isTypeOnly`. */
export function servicesIsTypeOnly(self: Pinned<Services>, node: NodeRef, withParents: boolean): boolean {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return false;
  const [hir, at] = fileIn;
  const data = hir.data(at);
  const data2 = hir.data(nodeRow(at));
  if (data.kind === NodeDataKind.ImportSpec) {
    const s = data.value;
    return hir.importSpecs[s].typeOnly || (withParents && hir.imports[hir.importSpecs[s].import_].typeOnly);
  }
  if (data.kind === NodeDataKind.ExportSpec) {
    const s = data.value;
    return hir.exportSpecs[s].typeOnly || (withParents && hir.exports[hir.exportSpecs[s].export_].typeOnly);
  }
  if (data2.kind === NodeDataKind.Stmt) {
    const s = data2.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Import && data.kind === NodeDataKind.Part && data.first === Part.ImportClause) {
      const i = kind.value;
      return hir.imports[i].typeOnly;
    }
    if (kind.kind === StmtKindTag.Import && data.kind === NodeDataKind.Part && data.first === Part.NamedBindings) {
      const i = kind.value;
      return withParents && hir.withKind(at) === Kind.NamespaceImport && hir.imports[i].typeOnly;
    }
    if (kind.kind === StmtKindTag.ImportEquals && data.kind === NodeDataKind.Stmt) {
      const i = kind.value;
      const list = hir.importEquals;
      return ((list !== null ? list.all() : [])[i].flags & FLAGS_TYPE_ONLY) >>> 0 === FLAGS_TYPE_ONLY;
    }
    if (kind.kind === StmtKindTag.ExportNamed && data.kind === NodeDataKind.Stmt) {
      const e = kind.value;
      return !withParents && hir.exports[e].typeOnly;
    }
    if (kind.kind === StmtKindTag.ExportStar && data.kind === NodeDataKind.Stmt) {
      // `export type * from "m"` is type-only itself. In `export type * as ns from "m"` the clause is.
      return kind.typeOnly && (!withParents || hir.withKind(nodeWith(at, Part.ExportClause)) !== Kind.NamespaceExport);
    }
    if (kind.kind === StmtKindTag.ExportStar && data.kind === NodeDataKind.Part && data.first === Part.ExportClause) {
      const typeOnly = kind.typeOnly;
      return withParents && typeOnly;
    }
    return false;
  }
  return false;
}

/** The flags the HIR stores for `node`. Besides modifiers they include `?`, `...`, `!` and `*`. */
export function servicesNodeHirFlags(self: Pinned<Services>, node: NodeRef): Flags {
  const fileIn = servicesValid(self, node);
  return fileIn !== null ? fileIn[0].flags(fileIn[1]) : 0;
}

/** `getCombinedModifierFlags` */
export function servicesNodeModifierFlags(self: Pinned<Services>, node: NodeRef): ModifierFlags {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return 0;
  const hir = fileIn[0];
  let at: Node = fileIn[1];
  // `getCombinedFlags`: a binding element takes the flags of the declaration it's part of,
  // and a variable declaration also those of its list and statement.
  let depth: i32 = 0;
  while (hir.withKind(at) === Kind.BindingElement && depth < 0x1000) {
    at = hir.parent(hir.parent(at));
    depth = (depth + 1) | 0;
  }
  let flags: Flags = hir.flags(at);
  // Only a `declare` modifier counts as `ModifierFlags.Ambient`. A variable's is on its
  // statement.
  if ((flags & FLAGS_AMBIENT) !== 0) {
    const modified = hir.withKind(at) === Kind.VariableDeclaration ? hir.parent(hir.parent(at)) : at;
    let hasDeclareModifier: boolean = false;
    hir.forEachChild(modified, child => {
      hasDeclareModifier = hir.withKind(child) === Kind.DeclareKeyword;
      return hasDeclareModifier;
    });
    if (!hasDeclareModifier) flags = (flags & ~FLAGS_AMBIENT) >>> 0;
  }
  return modifierFlagsFrom(flags);
}

/** `getCombinedNodeFlags` */
export function servicesNodeFlags(self: Pinned<Services>, node: NodeRef): NodeFlags {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return 0;
  const hir = fileIn[0];
  let at: Node = fileIn[1];
  let flags: NodeFlags = 0;
  if (hir.isAmbient(at)) flags = (flags | NODE_FLAGS_AMBIENT) >>> 0;
  if (fileInIsInWith(hir, hir.start(at))) flags = (flags | NODE_FLAGS_IN_WITH_STATEMENT) >>> 0;
  let depth: i32 = 0;
  while (hir.withKind(at) === Kind.BindingElement && depth < 0x1000) {
    at = hir.parent(hir.parent(at));
    depth = (depth + 1) | 0;
  }
  const data = hir.data(nodeRow(at));
  switch (data.kind) {
    case NodeDataKind.VarDecl: {
      const declaration = data.value;
      flags = (flags | flagsOfVarKind(hir.varDecls[declaration].kind)) >>> 0;
      break;
    }
    case NodeDataKind.Stmt: {
      const statement = data.value;
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        const fromStart = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        if (fromStart < end) {
          const first = varDeclIdFrom(fromStart);
          flags = (flags | flagsOfVarKind(hir.varDecls[first].kind)) >>> 0;
        }
      } else if (kind.kind === StmtKindTag.Module) {
        const module = kind.value;
        const list = hir.modules;
        const moduleName = (list !== null ? list.all() : [])[module].name;
        if (moduleName.kind === ModuleNameKind.Global) {
          flags = (flags | NODE_FLAGS_GLOBAL_AUGMENTATION) >>> 0;
        } else if (moduleName.kind === ModuleNameKind.Ident) {
          const list = hir.modules;
          if (!(list !== null ? list.all() : [])[module].specifiesModule) flags = (flags | NODE_FLAGS_NAMESPACE) >>> 0;
        }
      }
      break;
    }
    case NodeDataKind.Expr: {
      const kind = fileInCheckedKind(hir, data.value);
      const chain =
        kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index
          ? kind.chain
          : kind.kind === ExprKindTag.Call
            ? hir.calls[kind.value].chain
            : Chain.No;
      if (chain !== Chain.No) flags = (flags | NODE_FLAGS_OPTIONAL_CHAIN) >>> 0;
      break;
    }
  }
  return flags;
}

/**
 * `node.Symbol` of a declaration for which the binder has no table. `NONE` if it has no
 * symbol.
 */
export function servicesSymbolOfRejectedDeclaration(services: Pinned<Services>, file: FileId, decl: Decl): SymbolId {
  const x = file === services.file;
  let found: SymbolId | null;
  if (x) {
    services.symbolsOfDeclarations ??= symbolsOfDeclarations(services.c, file);
    const symbols = services.symbolsOfDeclarations;
    found = symbols.get(decl);
  } else {
    const self = pinned(symbolsOfDeclarations(services.c, file));
    found = self.get(decl);
  }
  return found ?? SYMBOL_ID_NONE;
}

/** Classifies `node` if it's an expression, an identifier or a declaration's name. */
export function servicesVisitedKind(self: Pinned<Services>, node: NodeRef): VisitedKind | null {
  "use inline";
  return visitedKind(self.c, node.file, node.node, decl => symbolIdSome(servicesSymbolOfRejectedDeclaration(self, node.file, decl)));
}

export function servicesTypeFromTypeNode(self: Pinned<Services>, node: NodeRef): TypeId {
  const fileIn = servicesValid(self, node);
  const nodeData = fileIn !== null ? fileIn[0].data(fileIn[1]) : null;
  if (nodeData !== null && nodeData.kind === NodeDataKind.Type) {
    const ty = nodeData.value;
    return typeFromNode(self.c, node.file, ty);
  }
  if (
    nodeData !== null &&
    (nodeData.kind === NodeDataKind.TupleElem || (nodeData.kind === NodeDataKind.Part && nodeData.first === Part.ConstType))
  )
    return servicesTypeOfPartOfTypeNode(self, node);
  return TYPE_ID_ERROR;
}

export function servicesContextualType(self: Pinned<Services>, node: NodeRef): TypeId | null {
  const fileIn = servicesValid(self, node);
  if (fileIn !== null) {
    const [hir, at] = fileIn;
    // A JSX element's tag name gets `getContextualJsxElementAttributesType`.
    const tag = hir.parent(at);
    const withKind = hir.withKind(tag);
    if ((withKind === Kind.JsxOpeningElement || withKind === Kind.JsxSelfClosingElement) && hir.isJsxTagName(at)) {
      const data = hir.data(nodeRow(tag));
      if (data.kind === NodeDataKind.Expr) {
        const element = data.value;
        const outer = beginRecheck(self.c);
        const ty = contextualJsxElementAttributesType(self.c, node.file, element);
        endRecheck(self.c, outer);
        return ty;
      }
    }
    // An object literal property's name gets `getContextualTypeForObjectLiteralElement`, the same as its value.
    if (nodePart_205(at) === Part.Name) {
      const data = hir.data(nodeRow(at));
      if (data.kind === NodeDataKind.Prop) {
        const p = data.value;
        const kind = hir.props[p].kind;
        if ((kind === PropKind.Init || kind === PropKind.Shorthand) && hir.withKind(nodeRow(at)) !== Kind.JsxAttribute)
          return servicesContextualType(self, new NodeRef(node.file, hir.node<ExprId>(hir.props[p].value, exprIdToNode)));
      }
    }
  }
  // A `JsxExpression` that's an attribute's value has the contextual type of the expression
  // inside it. One that's a child has none.
  const nodeValid = servicesValid(self, node);
  let node2: NodeRef;
  done: {
    if (nodeValid !== null) {
      const [hir, at] = nodeValid;
      if (nodePart_205(at) === Part.JsxExpression) {
        if (hir.withKind(hir.parent(at)) !== Kind.JsxAttribute) return null;
        node2 = new NodeRef(node.file, nodeRow(at));
        break done;
      }
    }
    node2 = node;
  }
  const expr = servicesExprOf(self, node2);
  if (expr === null) return null;
  const outer = beginRecheck(self.c);
  const isPushed = servicesPushContextualTypeOfEnclosingLiteral(self, node2.file, expr);
  const ty = contextualType(self.c, node2.file, expr, 0);
  if (isPushed) popContextualType(self.c);
  endRecheck(self.c, outer);
  return ty;
}

/**
 * `pushCachedContextualType` for the literal that contains `e`, if it has many properties or elements. As during
 * the check of the literal, its contextual type is then computed once for all of them. Computing it can take time
 * linear in their number, because the type a pattern implies is built from all its properties. Returns true if a
 * type was pushed.
 */
function servicesPushContextualTypeOfEnclosingLiteral(self: Pinned<Services>, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const parentOfExpr = bound.parentOfExpr(e);
  let literal: ExprId;
  if (parentOfExpr.kind === ParentKind.Prop) {
    const p = parentOfExpr.value;
    literal = bound.propOwner[p];
  } else if (parentOfExpr.kind === ParentKind.Expr) {
    literal = parentOfExpr.value;
  } else {
    return false;
  }
  const literal2 = literal;
  let hasMany = exprIdIsSome(literal2);
  if (hasMany) {
    const kind = hir.exprs[literal2].kind;
    const holds =
      kind.kind === ExprKindTag.Object ? kind.value.len > MANY : kind.kind === ExprKindTag.Array ? kind.value.len > MANY : false;
    hasMany = holds;
  }
  // While control flow analysis is disabled, a reference that had a real type before has the error type.
  if (!hasMany || self.c.flowAnalysisDisabled.length !== 0) return false;
  const known = self.expectedOfMany.get([file, literal2]);
  const expected = known ?? contextualType(self.c, file, literal2, 0);
  if (expected === null) return false;
  // Don't cache a type the checker gave up on. It may resolve later, when more is known.
  if (known === null) {
    if (self.c.flowAnalysisDisabled.length !== 0 || servicesTypeTest(self, TypeTest.Unresolved, expected)) return false;
    self.expectedOfMany.insert([file, literal2], expected);
  }
  pushContextualType(self.c, file, literal2, expected, true);
  return true;
}

export function servicesApparentTypeOfContextualType(self: Pinned<Services>, node: NodeRef): TypeId | null {
  const expr = servicesExprOf(self, node);
  if (expr === null) return null;
  const outer = beginRecheck(self.c);
  const ty = apparentTypeOfContextualType(self.c, node.file, expr, 0);
  endRecheck(self.c, outer);
  return ty;
}

export function servicesContextualTypeForArgumentAtIndex(self: Pinned<Services>, call: NodeRef, index: u32): TypeId | null {
  const expr = servicesExprOf(self, call);
  if (expr === null) return null;
  const hir = checkerHir(self.c, call.file);
  const kind = hir.exprs[expr].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return null;
  const id = kind.value;
  const range = hir.calls[id].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + index;
  if (from2 >= to) return null;
  const argument = exprIdFrom(ids[from2]);
  const outer = beginRecheck(self.c);
  const ty = contextualTypeForArgument(self.c, call.file, expr, argument);
  endRecheck(self.c, outer);
  return ty;
}

export function servicesResolvedSignature(self: Pinned<Services>, call: NodeRef): SigId | null {
  const fileIn = servicesValid(self, call);
  if (fileIn === null) return null;
  const [hir, at] = fileIn;
  // A JSX opening element resolves as its element.
  const atPart = nodePart_205(at);
  const at2 = atPart !== null && atPart === Part.Opening ? nodeRow(at) : at;
  const expr = servicesExprOf(self, new NodeRef(call.file, at2));
  if (expr === null) return null;
  const kind = hir.exprs[expr].kind;
  const holds =
    kind.kind === ExprKindTag.Call ||
    kind.kind === ExprKindTag.New ||
    kind.kind === ExprKindTag.TaggedTemplate ||
    kind.kind === ExprKindTag.Jsx ||
    holdsFor(hir.exprs[expr].kind, kind => kind.kind === ExprKindTag.Binary && kind.op === BinOp.Instanceof);
  let isCallLike = holds;
  if (!isCallLike) {
    const parentOfExpr = checkerBound(self.c, call.file).parentOfExpr(expr);
    isCallLike =
      parentOfExpr.kind === ParentKind.ClassDecorator ||
      parentOfExpr.kind === ParentKind.MemberDecorator ||
      parentOfExpr.kind === ParentKind.ParamDecorator;
  }
  if (!isCallLike) return null;
  return resolvedSignature(self.c, call.file, expr).sig;
}

export function servicesSignatureFromDeclaration(self: Pinned<Services>, node: NodeRef): SigId | null {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return null;
  const [hir, at] = fileIn;
  if (!kindIsFunctionLike(hir.withKind(at))) return null;
  const function_ = fnIdSome(hir.functionOf(at));
  if (function_ === null) return null;
  return sigOfFn(self.c, node.file, function_);
}

/**
 * `contextFreeTypeOfExpression` as a tool sees it when it asks before anything has resolved the call `node`.
 * The call is resolved again, without a contextual type. Anything but a call gets plain
 * `contextFreeTypeOfExpression`.
 */
export function servicesContextFreeTypeOfFreshlyResolvedCall(self: Pinned<Services>, node: NodeRef): TypeId {
  const e = servicesExprOf(self, node);
  if (e === null) return TYPE_ID_ERROR;
  const kind = checkerHir(self.c, node.file).exprs[e].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)
    return self.c.contextFreeTypeOfFreshlyResolvedCall(node.file, e);
  return self.c.contextFreeTypeOfExpression(node.file, e);
}

/** The scope in which names at `node` are resolved. */
export function servicesScopeAt(self: Pinned<Services>, node: NodeRef): ScopeId | null {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return null;
  const hir = fileIn[0];
  let at: Node = fileIn[1];
  const bound = checkerBound(self.c, node.file);
  let depth: i32 = 0;
  while (nodeIsSome(at) && depth < 0x1000) {
    const data = hir.data(nodeRow(at));
    let scope: ScopeId | null;
    switch (data.kind) {
      case NodeDataKind.File:
        return 0;
      case NodeDataKind.Expr: {
        const e = data.value;
        scope = enclosingScopeOfExpr(self.c, node.file, e);
        break;
      }
      case NodeDataKind.Pat: {
        const pat = data.value;
        scope = enclosingScopeOfPat(self.c, node.file, pat);
        break;
      }
      case NodeDataKind.Member: {
        const m = data.value;
        scope = enclosingScopeOfMember(self.c, node.file, m);
        break;
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        scope = enclosingScopeOfProperty(self.c, node.file, p);
        break;
      }
      case NodeDataKind.Type: {
        const t = data.value;
        scope = t < bound.typeScope.length ? bound.typeScope[t] : null;
        break;
      }
      case NodeDataKind.Stmt:
        scope = scopeIdSome(bound.scopeOfStmt(data.value));
        break;
      default:
        scope = null;
    }
    if (scope !== null && scopeIdIsSome(scope)) return scope;
    at = hir.parent(at);
    depth = (depth + 1) | 0;
  }
  return 0;
}

function flagsOfVarKind(kind: VarKind): NodeFlags {
  "use inline";
  switch (kind) {
    case VarKind.Var:
      return 0;
    case VarKind.Let:
      return NODE_FLAGS_LET;
    case VarKind.Const:
      return NODE_FLAGS_CONST;
    case VarKind.Using:
      return NODE_FLAGS_USING;
    default:
      return NODE_FLAGS_AWAIT_USING;
  }
}

/**
 * `packageIdToPackageName`: the package name plus the path inside the package, which is everything
 * after the last `node_modules/`. `getPackageNameFromTypesPackageName` is not applied.
 */
function pathInNodeModules(path: Bytes): Bytes | null {
  "use inline";
  const at = lastIndexOf(path, NODE_MODULES);
  if (at === null) return null;
  return cut(path, at + NODE_MODULES.length);
}

const NODE_MODULES: Bytes = bytesOf("/node_modules/");

/** `a` for `a/b`, `@a/b` for `@a/b/c`. `null` for a path. */
function packageOfSpecifier(specifier: Bytes): Bytes | null {
  if (specifier.length === 0 || (specifier.length > 0 && (specifier[0] === 46 || specifier[0] === 47 || specifier[0] === 35))) return null;
  const first = indexOfCharUsize(specifier, ch("/"));
  if (first === null) return specifier;
  if (specifier[0] !== ch("@")) return cut(specifier, 0, first);
  const second = indexOfCharUsize(cut(specifier, first + 1), ch("/"));
  if (second !== null) return cut(specifier, 0, first + 1 + second);
  return specifier;
}
