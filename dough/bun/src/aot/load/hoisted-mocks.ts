"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { isTestModule } from "../../ast/import-record.ts";
import { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { moduleBySpecifier } from "../../codegen/aot-builtin-table.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { PathName } from "../../paths/index.ts";
import {
  ATOM_NONE,
  type Interner,
  KNOWN_default,
  KNOWN_type,
  KNOWN_undefined,
  type SemaAtom,
  atomIsNone,
  doMock,
  doUnmock,
  embed,
  hoisted,
  jest,
  mock,
  unmock,
  vi,
  vitest,
} from "../../sema/atom.ts";
import { type Decl, DeclKind, OfSymbolId, type SymbolId } from "../../sema/bind/index.ts";
import { type Binding, BindingTag, equalsBinding } from "../../sema/bind/runtime.ts";
import {
  BinOp,
  type Call,
  Chain,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExportSpecId,
  type Expr,
  type ExprId,
  ExprKindTag,
  FAR_IN_BRACKETS,
  Import,
  type ImportId,
  type ImportSpecId,
  type Jsx,
  PatKindTag,
  PropKind,
  ResolutionMode,
  STMT_ID_NONE,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TOP_LEVEL_AWAIT,
  TYPE_NODE_ID_NONE,
  UnOp,
  VarDecl,
  type VarDeclId,
  VarKind,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdSome,
  fileInAddImport,
  fileInAddVarDecls,
  fileInDot,
  fileInExpr,
  fileInImportAttribute,
  fileInIsTypeOnlyImport,
  fileInList,
  fileInNumber,
  fileInPat,
  fileInStmt,
  importIdCmp,
  importSpecIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { EXPR_FLAGS_PARENTHESIZED, fileInAddFlags, fileInExprFlags_Growable, fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { ModuleFormat } from "../../sema/module-format.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";
import type { TransformRequest } from "../../sema/resolve/code-host.ts";

const NAMESPACE_PREFIX: string = "%import:";

const enum MockApi {
  Vi,
  Jest,
}

function mockApiFromExportName(name: SemaAtom): MockApi | null {
  "use inline";
  if (name === vi || name === vitest) return MockApi.Vi;
  if (name === jest) return MockApi.Jest;
  return null;
}

const enum Place {
  BeforeHoisted,
  Hoisted,
  LoweredImport,
  InPlace,
}

class Use implements Value {
  constructor(
    readonly expression: ExprId,
    readonly import_: ImportId,
    readonly member: SemaAtom,
  ) {}
}

export class Plan implements Value {
  constructor(
    readonly places: Pinned<Vec<[StmtId, Place]>>,
    readonly uses: Pinned<Vec<Use>>,
    readonly namedImplicitly: Pinned<Vec<ImportId>>,
    readonly exportedNamespaces: Pinned<Vec<[ExportSpecId, ImportId]>>,
    readonly pathsWrittenAsImports: Pinned<Vec<[ExprId, ExprId]>>,
  ) {}

  withApply(file: FileInGrowable, atoms: Pinned<Interner>): void {
    const all = this.pathsWrittenAsImports.all();
    for (const [written, path] of all) {
      const filePath = file.exprs.room[path];
      file.exprs.room[written] = filePath;
    }
    const places = this.places.all();
    const lowered = pinned(new Vec<[u32, u32]>());
    for (const place of places) {
      if (place[1] !== Place.LoweredImport) continue;
      const kind = file.stmts.room[place[0]].kind;
      const stmtId: [StmtId, ImportId] | null = kind.kind === StmtKindTag.Import ? [place[0], kind.value] : null;
      if (stmtId === null) continue;
      lowered.push(stmtId);
    }
    const loweredAll = lowered.all();
    const locals = pinned(new Vec<[u32, u32]>());
    locals.reserve(loweredAll.length);
    for (let i = 0; i < loweredAll.length; i++) {
      const it = loweredAll[i];
      const local = pinned(Buf.ofText(NAMESPACE_PREFIX));
      const written = atoms.bytes(file.imports.room[it[1]].namespace);
      if (written.length === 0) {
        const path = PathName.init(atoms.bytes(file.imports.room[it[1]].spec)).fmtIdentifier();
        const buffer = pinned(Buf.ofText(`import_${displayed(path)}$${i + 1}`));
        local.add(buffer.bytes());
      } else {
        local.add(written);
      }
      locals.push([it[1], atoms.intern(local.bytes())]);
    }
    sortPart(locals.room, 0, locals.length, (x, y) => importIdCmp(x[0], y[0]));
    const localOf = (import_: ImportId): SemaAtom => {
      const position = searchBy(locals.all(), x => importIdCmp(x[0], import_));
      if (position instanceof ThrownUsize) unreachable();
      return locals.room[position][1];
    };
    const callees = pinned(findCallees(file));
    for (const it of this.uses.all()) {
      const isCallee = !(searchBy(callees.all(), x => exprIdCmp(x, it.expression)) instanceof ThrownUsize);
      writeUse(file, it.expression, localOf(it.import_), it.member, isCallee);
    }
    sortPart(file.parens.room, 0, file.parens.length, (x, y) => exprIdCmp(x[0], y[0]));
    const findUse = (expression: ExprId): Use | null => {
      const position = searchBy(this.uses.all(), x => exprIdCmp(x.expression, expression));
      const result = position instanceof ThrownUsize ? null : position;
      return result !== null ? this.uses.room[result] : null;
    };
    const props = file.props.all();
    for (let i = 0; i < props.length; i++) {
      if (props[i].kind === PropKind.Shorthand && findUse(props[i].value) !== null) props[i] = props[i].withKind(PropKind.Init);
    }
    const jsxs = file.jsx.all();
    const closingTags = pinned(new Vec<[u32, u32, u32]>());
    for (const jsx of jsxs) {
      const f = (it: Jsx): [ExprId, ImportId, SemaAtom] | null => {
        const isWritten = it.closeTag === EXPR_ID_NONE || findUse(it.closeTag) !== null;
        const opening = findUse(it.tag);
        if (!(opening !== null && !isWritten)) return null;
        return [it.closeTag, opening.import_, opening.member];
      };
      const exprId = f(jsx);
      if (exprId === null) continue;
      closingTags.push(exprId);
    }
    for (const [tag, import_, member] of closingTags.all()) {
      if (file.exprs.room[tag].kind.kind === ExprKindTag.Ident) writeUse(file, tag, localOf(import_), member, false);
    }
    if (this.places.length === 0) return;
    for (const [item, import_] of this.exportedNamespaces.all()) {
      const next = localOf(import_);
      file.exportSpecs.room[item] = file.exportSpecs.room[item].withLocal(next);
    }
    const loads = pinned(new Vec<u32>());
    for (const [statement, import_] of lowered.all()) {
      const isNamedImplicitly = this.namedImplicitly.all().includes(import_);
      const isUsed =
        isNamedImplicitly || this.exportedNamespaces.all().some(x => x[1] === import_) || this.uses.all().some(x => x.import_ === import_);
      const local = isUsed ? localOf(import_) : ATOM_NONE;
      loads.push(writeLoad(file, statement, import_, local));
      if (isNamedImplicitly) file.imports.room[import_] = file.imports.room[import_].withLoadedAs(local);
      loads.add(keepForTypesAlone(file, statement, import_).all());
    }
    const at = (place: Place): Pinned<Vec<StmtId>> => {
      const places = this.places.all();
      const vec = pinned(new Vec<u32>());
      for (const place2 of places) {
        if (place2[1] !== place) continue;
        vec.push(place2[0]);
      }
      return vec;
    };
    const statements = pinned(new Vec<u32>());
    statements.add(at(Place.BeforeHoisted).all());
    statements.add(at(Place.Hoisted).all());
    statements.add(loads.all());
    statements.add(at(Place.InPlace).all());
    file.body = fileInList(file, statements.all());
    if (lowered.length !== 0) {
      file.rareSyntax = (file.rareSyntax | TOP_LEVEL_AWAIT) >>> 0;
      file.hasModuleSyntax = true;
    }
  }
}

class Planner implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly request: Pinned<TransformRequest>,
    readonly atoms: Pinned<Interner>,
    readonly hasGlobalsOfVitest: boolean,
    readonly importedApis: Pinned<Vec<[SymbolId, MockApi]>>,
  ) {}

  static new(request: Pinned<TransformRequest>, atoms: Pinned<Interner>, hasGlobalsOfVitest: boolean): Planner {
    const hir = request.hir;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    const importedApis = pinned(new Vec<[u32, MockApi]>());
    for (let i = from; i < to; i++) {
      const it = stmtIdFrom(all[i]);
      const kind = hir.stmts[it].kind;
      const importId = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (importId === null) continue;
      if (!(!hir.imports[importId].typeOnly && isTestModule(atoms.bytes(hir.imports[importId].spec)))) continue;
      const self = hir.imports[importId].named;
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const f = (it: ImportSpecId): [SymbolId, MockApi] | null => {
          const api = mockApiFromExportName(hir.importSpecs[it].imported);
          if (api === null) return null;
          const symbol = request.bound.declaredSymbol({ kind: DeclKind.ImportSpec, value: it });
          return [symbol, api];
        };
        const symbolId = f(importSpecIdFrom(i2));
        if (symbolId === null) continue;
        importedApis.push(symbolId);
      }
    }
    return new Planner(hir, request, atoms, hasGlobalsOfVitest, importedApis);
  }

  findApi(object: ExprId): MockApi | null {
    const kind = this.hir.exprs[object].kind;
    if (kind.kind !== ExprKindTag.Ident) return null;
    const name = kind.value;
    const binding = this.request.bound.binding(object);
    switch (binding.kind) {
      case BindingTag.Free: {
        const api = mockApiFromExportName(name);
        if (api === null) return null;
        if (api === MockApi.Jest && this.hasGlobalsOfVitest) return null;
        return api;
      }
      case BindingTag.Symbol: {
        const symbol = binding.value;
        const result = this.importedApis.all().find(item => item[0] === symbol) ?? null;
        return result !== null ? result[1] : null;
      }
      case BindingTag.Arguments:
      case BindingTag.CommonJs:
        return null;
    }
  }

  withoutTypeSyntax(expression: ExprId): ExprId {
    "use inline";
    return fileInSkipTypeAssertions(this.hir, expression);
  }

  findMockCall(expression: ExprId): [MockApi, SemaAtom] | null {
    const expression2 = this.withoutTypeSyntax(expression);
    const kind = this.hir.exprs[expression2].kind;
    const exprId = kind.kind === ExprKindTag.Await ? this.withoutTypeSyntax(kind.value) : expression2;
    let callee: ExprId = exprId;
    let lastName: SemaAtom | null = null;
    for (;;) {
      const kind = this.hir.exprs[callee].kind;
      if (kind.kind !== ExprKindTag.Call) return null;
      const call = kind.value;
      const call2 = this.hir.calls[call];
      const kind2 = this.hir.exprs[this.withoutTypeSyntax(call2.callee)].kind;
      if (kind2.kind !== ExprKindTag.Dot) return null;
      const { obj, name, chain, nameBeforeEnd } = kind2;
      if (call2.chain !== Chain.No || chain !== Chain.No || nameBeforeEnd === FAR_IN_BRACKETS) return null;
      const isChain = lastName !== null;
      if (isChain && !(name === mock || name === unmock)) return null;
      if (lastName === null) lastName = name as u32 | null;
      const lastName2 = lastName!;
      const obj2 = this.withoutTypeSyntax(obj);
      const kind3 = this.hir.exprs[obj2].kind;
      if (kind3.kind === ExprKindTag.Ident) {
        const api = this.findApi(obj2);
        if (api === null) return null;
        return !isChain || api === MockApi.Jest ? [api, lastName2] : null;
      }
      if (kind3.kind === ExprKindTag.Call) callee = obj2;
      else return null;
    }
  }

  isHoisted(statement: StmtId): boolean {
    const kind = this.hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.Expr) {
      const mockCall = this.findMockCall(kind.value);
      if (mockCall !== null && (mockCall[1] === mock || mockCall[1] === unmock || (mockCall[0] === MockApi.Vi && mockCall[1] === hoisted)))
        return true;
      return false;
    }
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      const all: Pinned<Vec<VarDeclId>> = new Vec<u32>();
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(varDeclIdFrom(i));
      let left = all.all();
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        const it = this.hir.varDecls[item];
        const kind = it.kind;
        if (!(kind === VarKind.Using || kind === VarKind.AwaitUsing) && it.init !== EXPR_ID_NONE) {
          const mockCall = this.findMockCall(it.init);
          if (mockCall !== null && mockCall[0] === MockApi.Vi && mockCall[1] === hoisted) {
            found = true;
            break;
          }
        }
      }
      return found;
    }
    return false;
  }

  isPrimitiveLiteral(expression: ExprId): boolean {
    const expression2 = this.withoutTypeSyntax(expression);
    const kind = this.hir.exprs[expression2].kind;
    switch (kind.kind) {
      case ExprKindTag.String:
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
        return true;
      case ExprKindTag.Template: {
        const [from2, to]: [usize, usize] = kind.exprs.range();
        return from2 >= to;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Minus) {
          const operand = kind.operand;
          const kind2 = this.hir.exprs[this.withoutTypeSyntax(operand)].kind;
          if (kind2.kind === ExprKindTag.Number || kind2.kind === ExprKindTag.BigInt) return true;
          return false;
        }
        break;
      case ExprKindTag.Ident: {
        const name = kind.value;
        return name === KNOWN_undefined && this.request.bound.binding(expression2).kind === BindingTag.Free;
      }
    }
    return false;
  }

  declaresPrimitiveLiteralsAlone(statement: StmtId): boolean {
    const kind = this.hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Var) return false;
    const declarations = kind.value;
    const from = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    const all: Pinned<Vec<VarDeclId>> = new Vec<u32>();
    all.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) all.push(varDeclIdFrom(i));
    let left = all.all();
    let found: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const it = this.hir.varDecls[item];
      const kind = it.kind;
      if (!(
        (kind === VarKind.Const || kind === VarKind.Let) &&
        this.hir.pats[it.pat].kind.kind === PatKindTag.Ident &&
        it.init !== EXPR_ID_NONE &&
        this.isPrimitiveLiteral(it.init)
      )) {
        found = false;
        break;
      }
    }
    return found;
  }

  runsImportsInTurn(body: Lasting<StmtId[]>): boolean {
    if (!this.hasGlobalsOfVitest) return false;
    let count = 0;
    for (const item of body) {
      const kind = this.hir.stmts[item].kind;
      if (!(
        kind.kind === StmtKindTag.Import &&
        !fileInIsTypeOnlyImport(this.hir, kind.value) &&
        !isTestModule(this.atoms.bytes(this.hir.imports[kind.value].spec))
      ))
        continue;
      count++;
    }
    return count >= 2;
  }

  findNamesInExportClauses(body: Lasting<StmtId[]>): Vec<SemaAtom> {
    const all = pinned(new Vec<u32>());
    for (const part of body) {
      const kind = this.hir.stmts[part].kind;
      const export2 = kind.kind === StmtKindTag.ExportNamed ? this.hir.exports[kind.value] : null;
      if (export2 === null) continue;
      if (!(!export2.hasModuleSpecifier && !export2.typeOnly)) continue;
      const self = export2.items;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = from; i < end; i++) {
        const exportSpec = this.hir.exportSpecs[exportSpecIdFrom(i)];
        if (exportSpec.typeOnly) continue;
        all.push(exportSpec.local);
      }
    }
    return all.moved();
  }

  findExportedNamespaces(body: Lasting<StmtId[]>, lowered: Lasting<ImportId[]>): Vec<[ExportSpecId, ImportId]> {
    const all = pinned(new Vec<[u32, u32]>());
    for (const part of body) {
      const kind = this.hir.stmts[part].kind;
      const export2 = kind.kind === StmtKindTag.ExportNamed ? this.hir.exports[kind.value] : null;
      if (export2 === null) continue;
      if (!(!export2.hasModuleSpecifier && !export2.typeOnly)) continue;
      const self2 = export2.items;
      const from = self2.start;
      const end = (self2.start + self2.len) >>> 0;
      for (let i = from; i < end; i++) {
        const item = exportSpecIdFrom(i);
        if (!!this.hir.exportSpecs[item].typeOnly) continue;
        const f = (exportSpecId: ExportSpecId): [ExportSpecId, ImportId] | null => {
          const import_ = lowered.find(item => this.hir.imports[item].namespace === this.hir.exportSpecs[exportSpecId].local) ?? null;
          if (import_ === null) return null;
          return [exportSpecId, import_];
        };
        const exportSpecId = f(item);
        if (exportSpecId === null) continue;
        all.push(exportSpecId);
      }
    }
    return all.moved();
  }

  namesOf(import_: ImportId): Vec<[Decl, SemaAtom, SemaAtom]> {
    const node = this.hir.imports[import_];
    const names = pinned(new Vec<[Decl, u32, u32]>());
    if (node.default_ !== ATOM_NONE) names.push([{ kind: DeclKind.ImportDefault, value: import_ }, node.default_, KNOWN_default]);
    if (node.namespace !== ATOM_NONE) names.push([{ kind: DeclKind.ImportNamespace, value: import_ }, node.namespace, ATOM_NONE]);
    const from = node.named.start;
    const end = (node.named.start + node.named.len) >>> 0;
    for (let i = from; i < end; i++) {
      const it = importSpecIdFrom(i);
      const importSpec = this.hir.importSpecs[it];
      if (importSpec.typeOnly) continue;
      names.push([{ kind: DeclKind.ImportSpec, value: it }, importSpec.local, importSpec.imported]);
    }
    return names.moved();
  }

  placeImport(import_: ImportId, exported: Lasting<SemaAtom[]>): Place {
    const node = this.hir.imports[import_];
    if (node.typeOnly || atomIsNone(node.spec)) return Place.InPlace;
    const path = this.atoms.bytes(node.spec);
    if (isTestModule(path) || moduleBySpecifier(path) === RuntimeModule.Bun) return Place.BeforeHoisted;
    const choosesLoader = (attributes: ExprId): boolean => {
      const keys = KNOWN_type;
      const keys2 = embed;
      const all: Lasting<u32[]> = [keys, keys2];
      return all.some(x => fileInImportAttribute(this.hir, attributes, x) !== null);
    };
    if (node.isDeferred) return Place.InPlace;
    const exprId = exprIdSome(node.attributes);
    if (exprId !== null && choosesLoader(exprId)) return Place.InPlace;
    const names = pinned(this.namesOf(import_));
    let left = names.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (item[2] === ATOM_NONE) continue;
      if (exported.includes(item[1])) {
        found = true;
        break;
      }
    }
    if (found) return Place.InPlace;
    return Place.LoweredImport;
  }

  isNamedImplicitly(import_: ImportId): boolean {
    const bound = this.request.bound;
    const names = pinned(this.namesOf(import_));
    let left = names.all();
    const list = this.hir.importEquals;
    const end = (list !== null ? list.all() : []).length;
    const roots = pinned(new Vec<Binding>());
    roots.reserve(end);
    for (let i = 0; i < end; i++) roots.push(bound.entityRootBinding(i));
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const symbol = bound.declaredSymbol(left2[0][0]);
      let boundIsNamedImplicitly = bound.runtime.isNamedImplicitly(symbol);
      if (!boundIsNamedImplicitly) {
        const binding: Binding = { kind: BindingTag.Symbol, value: symbol };
        boundIsNamedImplicitly = roots.all().some(other => equalsBinding(other, binding));
      }
      if (boundIsNamedImplicitly) {
        found = true;
        break;
      }
    }
    return found;
  }

  findUses(lowered: Lasting<ImportId[]>): Vec<Use> {
    const members = pinned(HashMap.default2<SymbolId, [ImportId, SemaAtom], typeof OfSymbolId>(OfSymbolId));
    for (const import_ of lowered) {
      const all = this.namesOf(import_).all();
      for (const [declaration, , member] of all) {
        const symbol = this.request.bound.declaredSymbol(declaration);
        members.insert(symbol, [import_, member]);
      }
    }
    const bound = this.request.bound;
    const all = this.hir.exprs;
    const count = all.length;
    const vec = pinned(new Vec<Use>());
    for (let item = 0; item < count; item++) {
      const f = ([expression, node]: [ExprId, Expr]): Use | null => {
        if (node.kind.kind !== ExprKindTag.Ident) return null;
        if (!bound.isEvaluatedIdent(expression)) return null;
        const binding = bound.binding(expression);
        if (binding.kind !== BindingTag.Symbol) return null;
        const symbol = binding.value;
        const finish = members.lookUp(symbol);
        if (finish === undefined) return null;
        const [import_, member] = finish;
        return new Use(expression, import_, member);
      };
      const use = f([item, all[item]]);
      if (use === null) continue;
      vec.push(use);
    }
    return vec.moved();
  }

  findPathsWrittenAsImports(): Vec<[ExprId, ExprId]> {
    const all = this.hir.exprs;
    const vec = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      const kind = item.kind;
      const call = kind.kind === ExprKindTag.Call ? this.hir.calls[kind.value] : null;
      if (call === null) continue;
      const f = (call: Call): [ExprId, ExprId] | null => {
        const kind = this.hir.exprs[this.withoutTypeSyntax(call.callee)].kind;
        if (kind.kind !== ExprKindTag.Dot) return null;
        const { obj, name } = kind;
        if (kind.nameBeforeEnd === FAR_IN_BRACKETS) return null;
        const [from, to]: [usize, usize] = call.args.range();
        const range = call.args.range();
        const ids = this.hir.ids;
        const [rangeFrom, rangeTo] = range;
        if (rangeFrom >= rangeTo) return null;
        const first = this.withoutTypeSyntax(exprIdFrom(ids[rangeFrom]));
        const kind2 = this.hir.exprs[first].kind;
        const written = kind2.kind === ExprKindTag.Await ? this.withoutTypeSyntax(kind2.value) : first;
        const kind3 = this.hir.exprs[written].kind;
        if (kind3.kind !== ExprKindTag.ImportCall) return null;
        const args = kind3.args;
        const [from2, to2]: [usize, usize] = args.range();
        const argsRange = args.range();
        const ids2 = this.hir.ids;
        const [argsRangeFrom, argsRangeTo] = argsRange;
        if (argsRangeFrom >= argsRangeTo) return null;
        const path = exprIdFrom(ids2[argsRangeFrom]);
        const takesPath = name === mock || name === unmock || name === doMock || name === doUnmock;
        const obj2 = this.withoutTypeSyntax(obj);
        return takesPath && this.findApi(obj2) !== null ? [written, path] : null;
      };
      const exprId = f(call);
      if (exprId === null) continue;
      vec.push(exprId);
    }
    return vec.moved();
  }
}

export function plan(
  request: Pinned<TransformRequest>,
  atoms: Pinned<Interner>,
  hasGlobalsOfVitest: boolean,
  isEntryPoint: boolean,
): Plan | null {
  const planner = Planner.new(request, atoms, hasGlobalsOfVitest);
  const hir = planner.hir;
  const pathsWrittenAsImports = pinned(planner.findPathsWrittenAsImports());
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const body = pinned(new Vec<u32>());
  body.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) body.push(stmtIdFrom(all[i]));
  const moves = body.all().some(x => planner.isHoisted(x)) || (isEntryPoint && planner.runsImportsInTurn(body.all()));
  if (!moves)
    return pathsWrittenAsImports.length !== 0
      ? new Plan(
          /* places */ new Vec<[u32, Place]>(),
          /* uses */ new Vec<Use>(),
          /* namedImplicitly */ new Vec<u32>(),
          /* exportedNamespaces */ new Vec<[u32, u32]>(),
          pathsWrittenAsImports,
        )
      : null;
  const exported = pinned(planner.findNamesInExportClauses(body.all()));
  const lowersImports = request.analysis.moduleFormat === ModuleFormat.Esm;
  const bodyAll = body.all();
  const places = pinned(new Vec<[u32, Place]>());
  places.reserve(bodyAll.length);
  for (const item of bodyAll) {
    const kind = hir.stmts[item].kind;
    let place: Place;
    matched: {
      switch (kind.kind) {
        case StmtKindTag.Directive:
          place = Place.BeforeHoisted;
          break matched;
        case StmtKindTag.Import: {
          if (!lowersImports) {
            place = Place.InPlace;
            break matched;
          }
          const import_ = kind.value;
          place = planner.placeImport(import_, exported.all());
          break matched;
        }
      }
      if (planner.isHoisted(item) || planner.declaresPrimitiveLiteralsAlone(item)) {
        place = Place.Hoisted;
        break matched;
      }
      place = Place.InPlace;
    }
    places.push([item, place]);
  }
  const importOf2 = (statement: StmtId): ImportId | null => {
    const kind = hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.Import) return kind.value;
    return null;
  };
  const places2 = places.all();
  const lowered = pinned(new Vec<u32>());
  for (const item of places2) {
    if (item[1] !== Place.LoweredImport) continue;
    const importId = importOf2(item[0]);
    if (importId === null) continue;
    lowered.push(importId);
  }
  const uses = pinned(planner.findUses(lowered.all()));
  const loweredAll = lowered.all();
  const namedImplicitly = pinned(new Vec<u32>());
  for (const item of loweredAll) {
    if (!planner.isNamedImplicitly(item)) continue;
    namedImplicitly.push(item);
  }
  const exportedNamespaces = pinned(planner.findExportedNamespaces(body.all(), lowered.all()));
  if (!hir.isJs) {
    const isRemoved = (import_: ImportId): boolean => {
      const node = hir.imports[import_];
      const hasNames = node.default_ !== ATOM_NONE || node.namespace !== ATOM_NONE || !node.named.isEmpty();
      return (
        hasNames &&
        !uses.all().some(x => x.import_ === import_) &&
        !namedImplicitly.all().includes(import_) &&
        !exportedNamespaces.all().some(x => x[1] === import_)
      );
    };
    const places2 = places.all();
    for (let i = 0; i < places2.length; i++) {
      const place = places2[i];
      if (places2[i][1] === Place.LoweredImport) {
        const importId = importOf2(places2[i][0]);
        if (importId !== null && isRemoved(importId)) places2[i] = [places2[i][0], Place.InPlace];
      }
    }
  }
  const isLowered = (import_: ImportId): boolean => {
    let left = places.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (item[1] !== Place.LoweredImport) continue;
      if (importOf2(item[0]) === import_) {
        found = true;
        break;
      }
    }
    return found;
  };
  uses.retain(it => isLowered(it.import_));
  return new Plan(places, uses, namedImplicitly, exportedNamespaces, pathsWrittenAsImports);
}

function findCallees(file: FileInGrowable): Vec<ExprId> {
  const all = file.exprs.all();
  const callees = pinned(new Vec<u32>());
  for (const item of all) {
    const kind = item.kind;
    const exprId = kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate ? file.calls.room[kind.value].callee : null;
    if (exprId === null) continue;
    let callee: ExprId = exprId;
    for (;;) {
      const kind = file.exprs.room[callee].kind;
      if (!(
        kind.kind === ExprKindTag.As ||
        kind.kind === ExprKindTag.Satisfies ||
        kind.kind === ExprKindTag.Instantiation ||
        kind.kind === ExprKindTag.AsConst ||
        kind.kind === ExprKindTag.NonNull
      ))
        break;
      const expr =
        kind.kind === ExprKindTag.As
          ? kind.expr
          : kind.kind === ExprKindTag.Satisfies
            ? kind.expr
            : kind.kind === ExprKindTag.Instantiation
              ? kind.expr
              : kind.kind === ExprKindTag.AsConst
                ? kind.value
                : kind.kind === ExprKindTag.NonNull
                  ? kind.value
                  : unreachable();
      callee = expr;
    }
    callees.push(callee);
  }
  sortPart(callees.room, 0, callees.length, (x, y) => exprIdCmp(x, y));
  return callees.moved();
}

function writeUse(file: FileInGrowable, expression: ExprId, namespace: SemaAtom, member: SemaAtom, isCallee: boolean): void {
  const pos = file.exprs.room[expression].pos;
  const end = file.exprs.room[expression].end;
  if (member === ATOM_NONE) {
    file.exprs.room[expression] = file.exprs.room[expression].withKind({ kind: ExprKindTag.Ident, value: namespace });
    return;
  }
  const object = fileInExpr(file, { kind: ExprKindTag.Ident, value: namespace }, pos, end);
  const read = fileInDot(file, [object, Chain.No], [member, pos], end);
  if (!isCallee) {
    file.exprs.room[expression] = file.exprs.room[expression].withKind(read);
    return;
  }
  const read2 = fileInExpr(file, read, pos, end);
  const zero = fileInNumber(file, 0);
  const zero2 = fileInExpr(file, { kind: ExprKindTag.Number, value: zero }, pos, pos);
  file.exprs.room[expression] = file.exprs.room[expression].withKind({
    kind: ExprKindTag.Binary,
    op: BinOp.Comma,
    left: zero2,
    right: read2,
  });
  if ((fileInExprFlags_Growable(file, expression) & EXPR_FLAGS_PARENTHESIZED) !== EXPR_FLAGS_PARENTHESIZED) {
    file.parens.push([expression, pos, end]);
    fileInAddFlags(file, expression, EXPR_FLAGS_PARENTHESIZED);
  }
}

function writeLoad(file: FileInGrowable, statement: StmtId, import_: ImportId, local: SemaAtom): StmtId {
  const start = file.stmts.room[statement].start;
  const loc = file.stmts.room[statement].loc;
  const path = file.imports.room[import_].spec;
  file.specifierUses.push(new SpecifierUse(/* spec */ path, /* pos */ start, SpecifierKind.ImportCall, ResolutionMode.None));
  const path2 = fileInExpr(file, { kind: ExprKindTag.String, value: path }, start, loc.end);
  const args = fileInList<ExprId>(file, [path2]);
  const load = fileInExpr(file, { kind: ExprKindTag.ImportCall, args }, start, loc.end);
  const loaded = fileInExpr(file, { kind: ExprKindTag.Await, value: load }, start, loc.end);
  let kind: StmtKind;
  if (local === ATOM_NONE) {
    kind = { kind: StmtKindTag.Expr, value: loaded };
  } else {
    const pat = fileInPat(file, { kind: PatKindTag.Ident, value: local }, start, start);
    kind = {
      kind: StmtKindTag.Var,
      value: fileInAddVarDecls(file, [new VarDecl(pat, TYPE_NODE_ID_NONE, /* init */ loaded, VarKind.Const, /* flags */ 0, loc)]),
    };
  }
  const written = fileInStmt(file, kind, start);
  file.stmts.room[written] = file.stmts.room[written].withLoc(loc);
  return written;
}

function keepForTypesAlone(file: FileInGrowable, statement: StmtId, import_: ImportId): Vec<StmtId> {
  file.imports.room[import_] = file.imports.room[import_].withTypeOnly(true);
  const node = file.imports.room[import_];
  const standsBesideOthers = node.hasNamedImports || node.namespace !== ATOM_NONE;
  if (file.isJs || (node.default_ === ATOM_NONE && !standsBesideOthers)) return new Vec<u32>();
  const from = node.named.start;
  const end = (node.named.start + node.named.len) >>> 0;
  for (let i = from; i < end; i++) {
    const name = importSpecIdFrom(i);
    file.importSpecs.room[name] = file.importSpecs.room[name].withTypeOnly(false);
  }
  if (node.default_ === ATOM_NONE || !standsBesideOthers) return vecOf<u32>([statement]);
  file.imports.room[import_] = file.imports.room[import_].withDefault(ATOM_NONE);
  const default_ = fileInAddImport(
    file,
    new Import(
      node.spec,
      node.default_,
      node.defaultPos,
      /* namespace */ ATOM_NONE,
      node.namespacePos,
      node.clauseStart,
      node.clauseEnd,
      node.namespaceStart,
      /* named */ EMPTY_SPAN,
      /* hasNamedImports */ false,
      node.typeOnly,
      node.isDeferred,
      node.mode,
      STMT_ID_NONE,
      node.attributes,
      node.loadedAs,
    ),
  );
  const start = file.stmts.room[statement].start;
  return vecOf<u32>([statement, fileInStmt(file, { kind: StmtKindTag.Import, value: default_ }, start)]);
}
