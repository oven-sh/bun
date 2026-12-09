"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { subarray, u64, wrapU64 } from "dough";
import { parsedSource } from "../../load/sources.ts";
import { ExportBindingKind, type ImportBinding, ImportBindingKind } from "../bindings.ts";
import { type FileRow, StoredSiteAnswerKind, moduleGraphMemberBinding } from "../graph.ts";
import { KnownMemberValues, KnownObjects, findParent, isEnum, isRead, linksNamesAlone } from "../known-members.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind } from "../plan.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { OfSymAndSym } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type SemaAtom, atomIsSome } from "../../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  OfSymbolId,
  ParentKind,
  PatParentKind,
  type SymbolId,
  getValueOfParent,
} from "../../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag } from "../../../sema/bind/runtime.ts";
import { functionOfThis } from "../../../sema/check/aot/super-calls.ts";
import {
  BinOp,
  type Enum,
  type EnumMember,
  type ExprId,
  ExprKindTag,
  type FnId,
  FnKind,
  type PatId,
  PatKindTag,
  enumMemberIdFrom,
  exprIdFrom,
  paramIdFrom,
} from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import { type FileId, type Files, OfFileId, OfSym, Sym } from "../../../sema/program.ts";

class Search implements Value {
  constructor(
    readonly members: KnownObjects,
    readonly storedInto: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly handedOn: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly listed: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly held: Inline<Pinned<HashSet<[Sym, Sym], typeof OfSymAndSym>>>,
    readonly pending: Inline<Pinned<Vec<[Sym, Sym]>>>,
  ) {}

  isEnumVariable(this: Pinned<Search>, variable: Sym): boolean {
    const found = this.members.followImports(variable);
    return found !== null && isEnum(this.members.files.bound(found[0].file), found[0].id);
  }

  bindsEnum(this: Pinned<Search>, binding: ImportBinding): boolean {
    "use inline";
    if (binding.kind === ImportBindingKind.Variable) {
      const variable = binding.value;
      return this.isEnumVariable(variable);
    }
    return false;
  }

  listNamesOfEnums(this: Pinned<Search>, row: Pinned<FileRow>): Pinned<HashSet<SymbolId, typeof OfSymbolId>> {
    const files = this.members.files;
    const hir = files.hir(row.file);
    const bound = files.bound(row.file);
    const list = hir.enums;
    const end = (list !== null ? list.all() : []).length;
    const all = row.imports.all();
    const set = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    for (let i = 0; i < end; i++) {
      const value = bound.declaredSymbol({ kind: DeclKind.Enum, value: i });
      set.insert(value);
    }
    for (const value of all) {
      if (!this.bindsEnum(value[1])) continue;
      set.insert(value[0]);
    }
    return set;
  }

  exportsEnum(this: Pinned<Search>, module: ModuleRef): boolean {
    const row = module.kind === ModuleRefKind.File ? this.members.findRow(module.value) : null;
    if (row === null) return false;
    const found = row.exports.all().some(item => {
      const binding = item.binding;
      return binding.kind === ExportBindingKind.Variable && this.isEnumVariable(binding.value);
    });
    return found;
  }

  handOnExports(this: Pinned<Search>, module: ModuleRef, seen: Pinned<HashSet<FileId, typeof OfFileId>>): void {
    if (!(module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade)) return;
    const file = module.value;
    if (!seen.insert(file)) return;
    const row = this.members.findRow(file);
    if (row === null) return;
    for (const export_ of row.exports.all()) {
      const binding = export_.binding;
      let module: ModuleRef;
      switch (binding.kind) {
        case ExportBindingKind.Variable: {
          const variable = binding.value;
          const followImports = this.members.followImports(variable);
          if (followImports !== null) {
            const defined = followImports[0];
            this.handedOn.insert(defined);
          }
          continue;
        }
        case ExportBindingKind.Namespace:
          module = binding.module;
          break;
        case ExportBindingKind.Indirect:
          module = binding.module;
          break;
        case ExportBindingKind.Synthetic:
          continue;
      }
      this.handOnExports(module, seen);
    }
  }

  handOnNamespaces(this: Pinned<Search>, row: Pinned<FileRow>, seen: Pinned<HashSet<FileId, typeof OfFileId>>): void {
    for (const module of row.namespaceValues.all()) this.handOnExports(module, seen);
    const importSiteKinds = row.sites.all();
    for (const [site, answer] of importSiteKinds) {
      if (linksNamesAlone(site)) continue;
      switch (answer.kind) {
        case StoredSiteAnswerKind.Module: {
          const module = answer.value;
          this.handOnExports(module, seen);
          break;
        }
        case StoredSiteAnswerKind.Candidates: {
          const [from, to] = answer.value;
          for (let i = from; i < to; i++) {
            const spelled = row.spellings.room[i];
            this.handOnExports(spelled.module, seen);
          }
          break;
        }
        case StoredSiteAnswerKind.AllModules:
        case StoredSiteAnswerKind.Failed:
        case StoredSiteAnswerKind.Erased:
          break;
      }
    }
  }

  loadsEnums(this: Pinned<Search>, row: Pinned<FileRow>): boolean {
    let left = row.sites.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (linksNamesAlone(item[0])) continue;
      const answer = item[1];
      if (answer.kind === StoredSiteAnswerKind.Module && this.exportsEnum(answer.value)) {
        found = true;
        break;
      }
    }
    return found;
  }

  lookAtFile(this: Pinned<Search>, row: Pinned<FileRow>): void {
    const all = row.members.all();
    for (const [access, binding] of all) if (this.bindsEnum(binding)) this.lookAtName(row.file, access);
    const names = this.listNamesOfEnums(row);
    const loadsEnums = this.loadsEnums(row);
    if (names.all.length === 0 && !loadsEnums) return;
    const files = this.members.files;
    const hir = files.hir(row.file);
    const bound = files.bound(row.file);
    const end = hir.exprs.length;
    for (let name = 0; name < end; name++) {
      const kind = hir.exprs[name].kind;
      let mayNameEnum: boolean;
      if (kind.kind === ExprKindTag.Ident) {
        const binding = bound.binding(name);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          mayNameEnum = names.has(symbol);
        } else {
          mayNameEnum = false;
        }
      } else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
        mayNameEnum = loadsEnums;
      } else {
        mayNameEnum = false;
      }
      if (mayNameEnum) this.lookAtName(row.file, name);
    }
  }

  lookAtName(this: Pinned<Search>, file: FileId, name: ExprId): void {
    "use inline";
    if (!this.isObjectOfRead(file, name)) {
      const enumeration = this.members.findEnum(file, name);
      if (enumeration !== null) {
        this.handedOn.insert(enumeration);
        this.noteUse(file, name, enumeration);
      }
    }
  }

  isObjectOfRead(this: Pinned<Search>, file: FileId, object: ExprId): boolean {
    const files = this.members.files;
    const hir = files.hir(file);
    const bound = files.bound(file);
    const [outermost, parent] = findParent(hir, bound, object);
    if (parent.kind === ParentKind.Expr) {
      const access = parent.value;
      const key = fileInMemberKey(hir, access);
      return key !== null && key[0] === outermost && isRead(hir, bound, access);
    }
    return false;
  }

  hold(this: Pinned<Search>, holder: Sym, enumeration: Sym): void {
    "use inline";
    if (this.held.insert([holder, enumeration])) this.pending.push([holder, enumeration]);
  }

  holdInPattern(this: Pinned<Search>, file: FileId, pattern: PatId, enumeration: Sym): void {
    const files = this.members.files;
    const name = files.hir(file).pats[pattern].kind;
    const initializedBinding = files.bound(file).initializedBinding(pattern);
    if (name.kind === PatKindTag.Ident && initializedBinding.kind === BindingTag.Symbol) {
      this.hold(new Sym(file, initializedBinding.value), enumeration);
    }
  }

  findFunction(this: Pinned<Search>, file: FileId, callee: ExprId): [FileId, FnId] | null {
    const files = this.members.files;
    const hir = files.hir(file);
    const bound = files.bound(file);
    const kind = hir.exprs[callee].kind;
    const binding = bound.binding(callee);
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      return [file, function_];
    }
    let named: Sym;
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      named = new Sym(file, binding.value);
    } else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const binding = moduleGraphMemberBinding(this.members.graph, file, callee);
      if (binding !== null && binding.kind === ImportBindingKind.Variable) named = binding.value;
      else return null;
    } else {
      return null;
    }
    const followImports = this.members.followImports(named);
    if (followImports === null) return null;
    const followImportsFile = followImports[0].file;
    const id = followImports[0].id;
    const filesHir = files.hir(followImportsFile);
    const bindingInitializer = files.bound(followImportsFile).bindingInitializer(filesHir, id);
    if (bindingInitializer.kind === BindingInitializerKind.Function) {
      const function_ = bindingInitializer.value;
      return [followImportsFile, function_];
    }
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const value = bindingInitializer.value;
      const kind = filesHir.exprs[fileInSkipTypeAssertions(filesHir, value)].kind;
      if (kind.kind === ExprKindTag.Fn) {
        const function_ = kind.value;
        return [followImportsFile, function_];
      }
      return null;
    }
    return null;
  }

  noteArgument(this: Pinned<Search>, file: FileId, call: ExprId, argument: ExprId, enumeration: Sym): void {
    const files = this.members.files;
    const hir = files.hir(file);
    const kind = hir.exprs[call].kind;
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
    const site = kind.value;
    const range = hir.calls[site].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const index = positionFrom(from, to, i => exprIdFrom(all[i]) === argument);
    if (index === null) return;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    const source = parsedSource(files, file);
    const builtin = source !== null ? source.builtins.builtinOfExpression(callee) : null;
    if (
      builtin !== null &&
      (builtin === BuiltinId.ObjectAssign ||
        builtin === BuiltinId.ObjectDefineProperties ||
        builtin === BuiltinId.ObjectDefineProperty ||
        builtin === BuiltinId.Proxy ||
        builtin === BuiltinId.ProxyRevocable ||
        builtin === BuiltinId.ReflectDefineProperty ||
        builtin === BuiltinId.ReflectDeleteProperty ||
        builtin === BuiltinId.ReflectSet) &&
      index === 0
    ) {
      this.storedInto.insert(enumeration);
      return;
    }
    if (builtin !== null) return;
    const function2 = this.findFunction(file, callee);
    if (function2 === null) return;
    const [file2, function_] = function2;
    const filesHir = files.hir(file2);
    const self2 = filesHir.fns[function_].params;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    const from2 = fromStart + index;
    if (from2 < end) {
      const parameter = paramIdFrom(from2);
      this.holdInPattern(file2, filesHir.params[parameter].pat, enumeration);
    }
  }

  noteElement(this: Pinned<Search>, file: FileId, list: ExprId, enumeration: Sym): void {
    const files = this.members.files;
    const hir = files.hir(file);
    const bound = files.bound(file);
    const parent = findParent(hir, bound, list);
    if (parent[1].kind !== ParentKind.Expr) return;
    const call = getValueOfParent(parent[1]);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return;
    const site = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    const source = parsedSource(files, file);
    const builtin = source !== null ? source.builtins.builtinOfExpression(callee) : null;
    if (builtin === BuiltinId.ReflectConstruct) this.storedInto.insert(enumeration);
  }

  noteUse(this: Pinned<Search>, file: FileId, named: ExprId, enumeration: Sym): void {
    const files = this.members.files;
    const hir = files.hir(file);
    const bound = files.bound(file);
    let object: ExprId = named;
    for (;;) {
      const [outermost, parent] = findParent(hir, bound, object);
      let parent2: ExprId;
      switch (parent.kind) {
        case ParentKind.Expr:
          parent2 = parent.value;
          break;
        case ParentKind.VarInit: {
          const declaration = parent.value;
          this.holdInPattern(file, hir.varDecls[declaration].pat, enumeration);
          return;
        }
        case ParentKind.ParamDefault: {
          const parameter = parent.value;
          this.holdInPattern(file, hir.params[parameter].pat, enumeration);
          return;
        }
        default:
          return;
      }
      const parent22 = parent2;
      const kind = hir.exprs[parent22].kind;
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (kind.obj === outermost) {
            const mayBeMember = (): boolean => {
              const key = fileInMemberKey(hir, parent22);
              if (key !== null && key[1].kind === MemberKeyKind.Name) {
                const name = getValueOfMemberKey(key[1]);
                return this.members.findMember(enumeration, name) !== null;
              }
              return true;
            };
            if (!this.isObjectOfRead(file, object) && mayBeMember()) this.storedInto.insert(enumeration);
            return;
          }
          break;
        case ExprKindTag.Index:
          if (kind.obj === outermost) {
            const mayBeMember = (): boolean => {
              const key = fileInMemberKey(hir, parent22);
              if (key !== null && key[1].kind === MemberKeyKind.Name) {
                const name = getValueOfMemberKey(key[1]);
                return this.members.findMember(enumeration, name) !== null;
              }
              return true;
            };
            if (!this.isObjectOfRead(file, object) && mayBeMember()) this.storedInto.insert(enumeration);
            return;
          }
          break;
        case ExprKindTag.Call:
        case ExprKindTag.New:
          this.noteArgument(file, parent22, outermost, enumeration);
          return;
        case ExprKindTag.Array:
          this.listed.insert(enumeration);
          this.noteElement(file, parent22, enumeration);
          return;
        case ExprKindTag.Assign: {
          const target = kind.target;
          if (kind.value === outermost) {
            const target2 = fileInSkipTypeAssertions(hir, target);
            const kind2 = hir.exprs[target2].kind;
            const binding = bound.binding(target2);
            if (kind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
              this.hold(new Sym(file, binding.value), enumeration);
            }
            object = parent22;
            continue;
          }
          break;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.Comma) {
            object = parent22;
            continue;
          }
          break;
        case ExprKindTag.Cond:
        case ExprKindTag.Await:
          object = parent22;
          continue;
      }
      return;
    }
  }
}

function atomSetInsert(self: Pinned<Vec<u64>>, name: SemaAtom): void {
  "use inline";
  const word = Math.trunc(name / 64);
  if (self.length <= word) self.resize(word + 1, 0n);
  self.room[word] |= wrapU64(1n << u64(name % 64));
}

function atomSetContains(self: Pinned<Vec<u64>>, name: SemaAtom): boolean {
  "use inline";
  const at = Math.trunc(name / 64);
  const word = at < self.length ? self.room[at] : null;
  return word !== null && ((word >> u64(name % 64)) & 1n) !== 0n;
}

function mayVariableHoldEnum(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, variable: SymbolId): boolean {
  const all = bound.symbol(variable).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (
    decl !== null &&
    (decl.kind === DeclKind.Fn || decl.kind === DeclKind.Class || decl.kind === DeclKind.Enum || decl.kind === DeclKind.Module)
  )
    return false;
  if (decl !== null && decl.kind === DeclKind.Param) {
    const pattern = decl.value;
    const item = bound.patParent[pattern];
    if (item.kind === PatParentKind.Param) {
      const parameter = item.value;
      return !bound.isCalledOnlyWhereWritten(hir, bound.paramFn[parameter]);
    }
    return true;
  }
  if (decl !== null && decl.kind === DeclKind.Var) {
    const bindingInitializer = bound.bindingInitializer(hir, variable);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const value = bindingInitializer.value;
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
      let holds: boolean;
      switch (kind.kind) {
        case ExprKindTag.Object:
        case ExprKindTag.Array:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.New:
          holds = true;
          break;
        default:
          holds = false;
      }
      return !holds;
    }
    return true;
  }
  return true;
}

function mayHoldEnum(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): boolean {
  const object2 = fileInSkipTypeAssertions(hir, object);
  switch (hir.exprs[object2].kind.kind) {
    case ExprKindTag.Ident: {
      const binding = bound.binding(object2);
      switch (binding.kind) {
        case BindingTag.Symbol: {
          const variable = binding.value;
          return mayVariableHoldEnum(hir, bound, variable);
        }
        case BindingTag.CommonJs:
          return false;
        case BindingTag.Arguments:
        case BindingTag.Free:
          return true;
      }
      unreachable();
    }
    case ExprKindTag.This: {
      const function_ = functionOfThis(hir, object2);
      if (function_ === null) return false;
      const kind = hir.fns[function_].kind;
      return kind === FnKind.Decl || kind === FnKind.Expr;
    }
    case ExprKindTag.Super:
    case ExprKindTag.Object:
    case ExprKindTag.Array:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.New:
      return false;
    default:
      return true;
  }
}

function addEnumsStoredByName(
  files: Files,
  graph: ModuleGraph,
  handedOn: Pinned<HashSet<Sym, typeof OfSym>>,
  listed: Pinned<HashSet<Sym, typeof OfSym>>,
  stored: Pinned<HashSet<Sym, typeof OfSym>>,
): void {
  const enums = pinned(new Vec<u64>());
  const members = pinned(new Vec<u64>());
  for (const row of graph.rows.all()) {
    const hir = files.hir(row.file);
    const list = hir.enums;
    const enums2: Lasting<Enum[]> = list !== null ? list.all() : [];
    for (const item of enums2) {
      if (!atomIsSome(item.name)) continue;
      atomSetInsert(enums, item.name);
    }
    const enumMembers = hir.enumMembers;
    const enumMembers2: Lasting<EnumMember[]> = enumMembers !== null ? enumMembers.all() : [];
    for (const item of enumMembers2) {
      if (!atomIsSome(item.name)) continue;
      atomSetInsert(members, item.name);
    }
  }
  const objectsStored = pinned(new Vec<u64>());
  const namesStored = pinned(new Vec<u64>());
  let storesIntoWhatACallReturns: boolean = false;
  for (const row of graph.rows.all()) {
    const hir = files.hir(row.file);
    const bound = files.bound(row.file);
    const exprs = hir.exprs;
    for (let index = 0; index < exprs.length; index++) {
      const expression = exprs[index];
      const access = index >>> 0;
      const kind = expression.kind;
      let object: u32;
      let key: u32 | null;
      if (kind.kind === ExprKindTag.Dot) {
        const { obj, name } = kind;
        object = obj;
        key = name;
      } else if (kind.kind === ExprKindTag.Index) {
        const obj = kind.obj;
        const exprId = fileInMemberKey(hir, access);
        if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
          const name = getValueOfMemberKey(exprId[1]);
          object = obj;
          key = name;
        } else {
          object = obj;
          key = null;
        }
      } else {
        continue;
      }
      let names: Pinned<Vec<u64>>;
      let set: Pinned<Vec<u64>>;
      let name: u32;
      if (key !== null) {
        names = members;
        set = namesStored;
        name = key;
      } else {
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
        if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot) {
          const name2 = kind.kind === ExprKindTag.Ident ? kind.value : kind.kind === ExprKindTag.Dot ? kind.name : unreachable();
          names = enums;
          set = objectsStored;
          name = name2;
        } else {
          if (kind.kind === ExprKindTag.Call) {
            const more = !isRead(hir, bound, access);
            storesIntoWhatACallReturns ||= more;
            continue;
          }
          continue;
        }
      }
      if (atomSetContains(names, name) && !isRead(hir, bound, access) && mayHoldEnum(hir, bound, object)) atomSetInsert(set, name);
    }
  }
  for (const row of graph.rows.all()) {
    const hir = files.hir(row.file);
    const bound = files.bound(row.file);
    const list = hir.enums;
    const end = (list !== null ? list.all() : []).length;
    for (let declaration = 0; declaration < end; declaration++) {
      const list = hir.enums;
      const self = (list !== null ? list.all() : [])[declaration].members;
      const from = self.start;
      const end2 = (self.start + self.len) >>> 0;
      const enums = hir.enums;
      if (
        atomSetContains(objectsStored, (enums !== null ? enums.all() : [])[declaration].name) ||
        anyFrom(from, end2, i => {
          const id = enumMemberIdFrom(i);
          const list = hir.enumMembers;
          return atomSetContains(namesStored, (list !== null ? list.all() : [])[id].name);
        })
      ) {
        const id = bound.declaredSymbol({ kind: DeclKind.Enum, value: declaration });
        const enumeration: Sym = new Sym(row.file, id);
        if (handedOn.has(enumeration)) stored.insert(enumeration);
      }
    }
  }
  if (storesIntoWhatACallReturns) stored.extend2HashSet(listed);
}

function listReferences(files: Files, file: FileId): Vec<[SymbolId, ExprId]> {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const end = hir.exprs.length;
  const references = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < end; item++) {
    if (!(hir.exprs[item].kind.kind === ExprKindTag.Ident && bound.isEvaluatedIdent(item))) continue;
    const binding = bound.binding(item);
    const symbolId: [SymbolId, ExprId] | null = binding.kind === BindingTag.Symbol ? [binding.value, item] : null;
    if (symbolId === null) continue;
    references.push(symbolId);
  }
  sortPart(references.room, 0, references.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  return references.moved();
}

export function findEnumsStoredInto(files: Files, graph: ModuleGraph): Pinned<HashSet<Sym, typeof OfSym>> {
  const known = KnownMemberValues.default();
  const search = pinned(
    new Search(
      /* members */ KnownObjects.new(files, graph, known),
      /* storedInto */ HashSet.default2(OfSym),
      /* handedOn */ HashSet.default2(OfSym),
      /* listed */ HashSet.default2(OfSym),
      /* held */ HashSet.default2(OfSymAndSym),
      /* pending */ new Vec<[Sym, Sym]>(),
    ),
  );
  const seen = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const row of graph.rows.all()) {
    search.lookAtFile(row);
    search.handOnNamespaces(row, seen);
  }
  const references = pinned(HashMap.default2<FileId, Pinned<Vec<[SymbolId, ExprId]>>, typeof OfFileId>(OfFileId));
  while (search.pending.length > 0) {
    const [holder, enumeration] = search.pending.pop();
    const list = (): Pinned<Vec<[SymbolId, ExprId]>> => listReferences(files, holder.file);
    const named = references.getOrInsertWith(holder.file, () => list());
    const first = partitionPoint(named.room, 0, named.length, it => it[0] < holder.id);
    for (let i = first; i < named.length; i++) {
      const item = named.room[i];
      if (item[0] !== holder.id) break;
      const name = item[1];
      search.noteUse(holder.file, name, enumeration);
    }
  }
  addEnumsStoredByName(files, graph, search.handedOn, search.listed, search.storedInto);
  return search.storedInto;
}
