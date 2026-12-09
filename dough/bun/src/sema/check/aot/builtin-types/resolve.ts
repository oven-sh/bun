"use on demand";
"use among threads";
import { bytesNear } from "../../../../../rust/bytes.ts";
import { Vec, pinned, reversePart } from "../../../../../rust/vec.ts";
import { subarray, swap } from "dough";
import { u32Cmp } from "../../../../common/answers.ts";
import "../../../../model/rustc-hash.ts";
import { EntryKind, HashMap, Values, ValuesMut } from "../../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../../../atom.ts";
import {
  type Decl,
  DeclKind,
  PatParentKind,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_TYPE,
  type ScopeId,
  type SymFlags,
  scopeIdSome,
  symbolIdSome,
} from "../../../bind/index.ts";
import { BuiltinTypeClass, type BuiltinTypePath, Denotation } from "../builtin-types.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_STATIC,
  FileKind,
  FnBodyKind,
  type FnId,
  MemberKind,
  PropKeyKind,
  type TypeNodeId,
  TypeNodeKindTag,
  arenaFewMapGet,
  exprIdSome,
  isEntityNameExpression,
  memberIdFrom,
  typeNodeIdFrom,
  typeNodeIdSome,
} from "../../../hir.ts";
import type { FileInInArena } from "../../../node.ts";
import { type FileId, type Files, OfSym, type Sym } from "../../../program.ts";
import { listDeref } from "../../../util.ts";

export function resolveTypeClasses(files: Files, types: Lasting<BuiltinTypePath[]>): HashMap<Sym, BuiltinTypeClass, typeof OfSym> {
  const classes = pinned(HashMap.default2<Sym, BuiltinTypeClass, typeof OfSym>(OfSym));
  for (const path of types) {
    const symbol = findSymbol(files, path.module, path.names, SYM_FLAGS_TYPE);
    if (symbol === null) continue;
    if (hasRuntimeDeclaration(files, symbol)) continue;
    const entry = classes.entry(symbol);
    if (entry.kind !== EntryKind.Occupied) {
      const vacant = entry.value;
      vacant.rows.add(vacant.hash, vacant.key, new BuiltinTypeClass(path.class_, path.typeName, path.denotation));
    }
  }
  degradeTypesWithUnknownSubtypes(files, classes);
  return classes.moved();
}

function findSymbol(files: Files, module: string | null, names: Lasting<string[]>, meaning: SymFlags): Sym | null {
  if (names.length === 0) return null;
  const to = names.length - 1;
  const last = names[names.length - 1];
  const holders = subarray(names, 0, to);
  let sym: Sym | null;
  if (module !== null) {
    const specifier = files.atoms.lookup(bytesNear(module));
    if (specifier === null) return null;
    const findAmbientModule = files.tryFindAmbientModule(specifier);
    if (findAmbientModule === null) return null;
    sym = findAmbientModule;
  } else {
    sym = null;
  }
  let holder = sym;
  for (const name of holders) {
    const member = findMember(files, holder, name, (meaning | SYM_FLAGS_NAMESPACE) >>> 0);
    if (member === null) return null;
    holder = member;
  }
  return findMember(files, holder, last, meaning);
}

function findMember(files: Files, holder: Sym | null, name: string, meaning: SymFlags): Sym | null {
  const filesName = files.atoms.lookup(bytesNear(name));
  if (filesName === null) return null;
  let member: Sym;
  if (holder === null) {
    const global = files.global(filesName, meaning);
    if (global === null) return null;
    member = global;
  } else {
    const namespaceMember = files.namespaceMember(holder, filesName);
    let sym: Sym | null;
    if (namespaceMember !== null) {
      sym = namespaceMember;
    } else {
      const f = (): Sym | null => {
        const annotatedTypeSymbol = findAnnotatedTypeSymbol(files, holder);
        if (annotatedTypeSymbol === null) return null;
        return files.member(annotatedTypeSymbol, filesName);
      };
      sym = f();
    }
    if (sym === null) return null;
    member = sym;
  }
  const aliasAs = files.resolveAliasAs(member, meaning);
  if (aliasAs === null) return null;
  const filesMember = files.canonical(aliasAs);
  return (files.flags(filesMember) & meaning) !== 0 ? filesMember : null;
}

function hasRuntimeDeclaration(files: Files, symbol: Sym): boolean {
  const declarations = files.declsOf(symbol);
  return listDeref<[FileId, Decl]>(declarations).some(x => isRuntimeDeclaration(files, x[0], x[1]));
}

function isRuntimeDeclaration(files: Files, file: FileId, declaration: Decl): boolean {
  const hir = files.hir(file);
  if (hir.kind === FileKind.Declaration) return false;
  if (declaration.kind === DeclKind.Class || declaration.kind === DeclKind.Var) {
    const flags = files.bound(file).modifierFlags(hir, declaration);
    return (flags & FLAGS_AMBIENT) === 0;
  }
  if (declaration.kind === DeclKind.Fn) {
    const function_ = declaration.value;
    const body = hir.fns[function_].body;
    if (body.kind === FnBodyKind.Block || body.kind === FnBodyKind.Expr) return true;
    return false;
  }
  return false;
}

class HeritageEdges implements Value {
  constructor(
    readonly unknownSubtypeBases: Inline<Pinned<Vec<Sym>>>,
    readonly builtinSubtypeBases: Inline<Pinned<HashMap<Sym, Pinned<Vec<Sym>>, typeof OfSym>>>,
  ) {}

  static default(): HeritageEdges {
    "use inline";
    return new HeritageEdges(new Vec<Sym>(), HashMap.default2(OfSym));
  }

  add(this: Pinned<HeritageEdges>, classes: Pinned<HashMap<Sym, BuiltinTypeClass, typeof OfSym>>, subtype: Sym, base: Sym): void {
    if (!classes.has(base)) return;
    if (classes.has(subtype)) {
      const bases = this.builtinSubtypeBases.getOrInsertWith(subtype, () => new Vec<Sym>(64));
      bases.push(base);
      return;
    }
    this.unknownSubtypeBases.push(base);
  }
}

function describesValuesOutsideTable(files: Files, file: FileId): boolean {
  return files.hir(file).kind === FileKind.Declaration && !files.module(file).isLib;
}

function degradeTypesWithUnknownSubtypes(files: Files, classes: Pinned<HashMap<Sym, BuiltinTypeClass, typeof OfSym>>): void {
  const left = pinned(new Values<Sym, BuiltinTypeClass, BuiltinTypeClass>(classes.iter<BuiltinTypeClass, BuiltinTypeClass>()));
  let found: boolean = false;
  for (;;) {
    const next = left.next<BuiltinTypeClass, BuiltinTypeClass>();
    if (next === null) break;
    if (next.denotation === Denotation.Exact) {
      found = true;
      break;
    }
  }
  if (!found) return;
  const edges = pinned(HeritageEdges.default());
  for (const file of files.order) if (describesValuesOutsideTable(files, file)) collectHeritageEdges(files, file, classes, edges);
  const pending = edges.unknownSubtypeBases;
  const visited = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
  while (pending.length > 0) {
    const symbol = pending.pop();
    if (!visited.insert(symbol)) continue;
    const i = classes.find(symbol);
    if (i !== null) classes.rows.values.room[i] = classes.rows.values.room[i].withDenotation(Denotation.View);
    const bases = edges.builtinSubtypeBases.lookUp(symbol);
    if (bases !== undefined) {
      pending.add(bases.all());
    }
  }
}

function collectHeritageEdges(
  files: Files,
  file: FileId,
  classes: Pinned<HashMap<Sym, BuiltinTypeClass, typeof OfSym>>,
  edges: Pinned<HeritageEdges>,
): void {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const all = hir.interfaces;
  const interfaceSymbol = bound.interfaceSymbol;
  const count = Math.min(all.length, interfaceSymbol.length);
  for (let i = 0; i < count; i++) {
    const interface_ = all[i];
    const symbol = interfaceSymbol[i];
    const symbol2 = symbolIdSome(symbol);
    if (symbol2 === null) continue;
    const range = interface_.extends_.range();
    const ids = hir.ids;
    const [from, to] = range;
    for (let i2 = from; i2 < to; i2++) {
      const node = typeNodeIdFrom(ids[i2]);
      const base = findReferencedTypeSymbol(files, file, node);
      if (base !== null) edges.add(classes, files.sym(file, symbol2), base);
    }
  }
  const classSymbol = bound.classSymbol;
  const count2 = Math.min(hir.classes.length, classSymbol.length);
  for (let i = 0; i < count2; i++) {
    const class_ = hir.classes[i];
    const symbol = classSymbol[i];
    const symbol2 = symbolIdSome(symbol);
    if (symbol2 === null) continue;
    const extended = findExtendedTypeSymbol(files, file, class_.extends_);
    const range = class_.implements_.range();
    const ids = hir.ids;
    const [from, to] = range;
    const syms: Lasting<Sym[]> = extended !== null ? [extended] : [];
    for (const base of syms) edges.add(classes, files.sym(file, symbol2), base);
    for (let i2 = from; i2 < to; i2++) {
      const base = findReferencedTypeSymbol(files, file, typeNodeIdFrom(ids[i2]));
      if (base === null) continue;
      edges.add(classes, files.sym(file, symbol2), base);
    }
  }
}

function extendsBuiltinType(
  files: Files,
  classes: Pinned<HashMap<Sym, BuiltinTypeClass, typeof OfSym>>,
  symbol: Sym,
  known: Pinned<HashMap<Sym, boolean, typeof OfSym>>,
): boolean {
  if (classes.has(symbol)) return true;
  const equals = known.lookUp(symbol);
  if (equals !== undefined) {
    const extends_ = equals;
    return extends_;
  }
  known.insert(symbol, false);
  let extends_: boolean = false;
  const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
  for (const [file, declaration] of all) {
    if (declaration.kind !== DeclKind.Interface) continue;
    const interface_ = declaration.value;
    const hir = files.hir(file);
    const range = hir.interfaces[interface_].extends_.range();
    const ids = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const node = typeNodeIdFrom(ids[i]);
      const base = findReferencedTypeSymbol(files, file, node);
      const more = base !== null && extendsBuiltinType(files, classes, base, known);
      extends_ ||= more;
    }
  }
  known.insert(symbol, extends_);
  return extends_;
}

export function collectProgramSubtypes(files: Files, classes: Pinned<HashMap<Sym, BuiltinTypeClass, typeof OfSym>>): Vec<Sym> {
  const known = pinned(HashMap.default2<Sym, boolean, typeof OfSym>(OfSym));
  const listed = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
  const subtypes = pinned(new Vec<Sym>());
  for (const file of files.order) {
    if (files.hir(file).kind === FileKind.Declaration) continue;
    for (const symbol of files.bound(file).interfaceSymbol) {
      const symbol2 = symbolIdSome(symbol);
      if (symbol2 === null) continue;
      const filesSymbol = files.canonical(files.sym(file, symbol2));
      if (!classes.has(filesSymbol) && extendsBuiltinType(files, classes, filesSymbol, known) && listed.insert(filesSymbol))
        subtypes.push(filesSymbol);
    }
  }
  return subtypes.moved();
}

export function collectStaticMembers(files: Files): HashMap<SemaAtom, Pinned<Vec<Sym>>, typeof OfU32> {
  const classes = pinned(HashMap.default2<SemaAtom, Pinned<Vec<Sym>>, typeof OfU32>(OfU32));
  for (const file of files.order) {
    const hir = files.hir(file);
    if (hir.kind === FileKind.Declaration) continue;
    const classSymbol = files.bound(file).classSymbol;
    const count = Math.min(hir.classes.length, classSymbol.length);
    for (let i = 0; i < count; i++) {
      const class_ = hir.classes[i];
      const symbol = classSymbol[i];
      const symbol2 = symbolIdSome(symbol);
      if (symbol2 === null) continue;
      const filesSymbol = files.canonical(files.sym(file, symbol2));
      const from = class_.members.start;
      const end = (class_.members.start + class_.members.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const member = memberIdFrom(i2);
        const key = hir.members[member].key;
        const atom = key.kind === PropKeyKind.Name && (hir.members[member].flags & FLAGS_STATIC) !== 0 ? key.value : null;
        if (atom === null) continue;
        const syms = classes.getOrInsertWith(atom, () => new Vec<Sym>(64));
        syms.push(filesSymbol);
      }
    }
  }
  const seen = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
  const syms = classes.rows.values.all();
  const iterator: Pinned<ValuesMut<SemaAtom, Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>> = new ValuesMut<
    SemaAtom,
    Pinned<Vec<Sym>>,
    Pinned<Vec<Sym>>
  >(syms);
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    const declaring = left[0];
    if (declaring.length > 1) {
      seen.places.clear();
      seen.all.length = 0;
      let kept = 0;
      for (let i = 0; i < declaring.length; i++) if (seen.insert(declaring.room[i])) swap(declaring.room, kept++, i);
      declaring.length = kept;
    }
  }
  return classes.moved();
}

export function canListDeclarationsOf(hir: Pinned<FileInInArena>): boolean {
  const all = hir.interfaces;
  if (hir.kind === FileKind.Declaration) return false;
  if (all.some(x => !x.extends_.isEmpty())) return true;
  let found: boolean = false;
  for (const classe of hir.classes) {
    const fromStart = classe.members.start;
    const end = (classe.members.start + classe.members.len) >>> 0;
    let found2: u32 | null = null;
    for (let i = fromStart; i < end; i++) {
      const member = memberIdFrom(i);
      const key = hir.members[member].key;
      const atom = key.kind === PropKeyKind.Name && (hir.members[member].flags & FLAGS_STATIC) !== 0 ? key.value : null;
      if (atom === null) continue;
      found2 = atom;
      break;
    }
    if (found2 !== null) {
      found = true;
      break;
    }
  }
  return found;
}

function findReferencedTypeSymbol(files: Files, file: FileId, node: TypeNodeId): Sym | null {
  const hir = files.hir(file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Ref) return null;
  const range = kind.name.range();
  const all = hir.names;
  const [from, to] = range;
  const name = pinned(new Vec<u32>(64));
  name.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) name.push(all[i].text);
  return resolveTypeName(files, file, files.bound(file).typeScope[node], name.all());
}

function findExtendedTypeSymbol(files: Files, file: FileId, extends_: ExprId): Sym | null {
  const expression = exprIdSome(extends_);
  if (expression === null) return null;
  const name = collectEntityName(files.hir(file), expression);
  if (name === null) return null;
  const scope = arenaFewMapGet(files.bound(file).exprScope, expression, u32Cmp);
  if (scope === null) return null;
  return resolveTypeName(files, file, scope, name.all());
}

function collectEntityName(hir: Pinned<FileInInArena>, expression: ExprId): Pinned<Vec<SemaAtom>> | null {
  if (!isEntityNameExpression(hir, expression)) return null;
  const names = pinned(new Vec<u32>(64));
  let object: ExprId = expression;
  for (;;) {
    const kind = hir.exprs[object].kind;
    if (kind.kind !== ExprKindTag.Dot) break;
    const obj = kind.obj;
    names.push(kind.name);
    object = obj;
  }
  const kind = hir.exprs[object].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const root = kind.value;
  names.push(root);
  reversePart(names.room, 0, names.length);
  return names;
}

function resolveTypeName(files: Files, file: FileId, scope: ScopeId, name: Lasting<SemaAtom[]>): Sym | null {
  const scopeId = scopeIdSome(scope);
  if (scopeId === null) return null;
  const named = files.resolveEntity(file, scopeId, name, SYM_FLAGS_TYPE);
  if (named === null) return null;
  const aliasAs = files.resolveAliasAs(named, SYM_FLAGS_TYPE);
  if (aliasAs === null) return null;
  return files.canonical(aliasAs);
}

const enum DeclaredSignatureKind {
  Function,
  Annotation,
  Unknown,
}
type DeclaredSignature =
  | { readonly kind: DeclaredSignatureKind.Function; readonly value: FnId }
  | { readonly kind: DeclaredSignatureKind.Annotation; readonly value: TypeNodeId }
  | { readonly kind: DeclaredSignatureKind.Unknown };

function findDeclaredSignature(files: Files, file: FileId, declaration: Decl): DeclaredSignature {
  const hir = files.hir(file);
  let annotation: TypeNodeId;
  switch (declaration.kind) {
    case DeclKind.Fn: {
      const function_ = declaration.value;
      return { kind: DeclaredSignatureKind.Function, value: function_ };
    }
    case DeclKind.Var: {
      const pattern = declaration.value;
      const x = files.bound(file).patParent[pattern];
      if (x.kind === PatParentKind.Var) {
        const declarator = x.value;
        annotation = hir.varDecls[declarator].ty;
      } else {
        return { kind: DeclaredSignatureKind.Unknown };
      }
      break;
    }
    case DeclKind.Member: {
      const member = declaration.value;
      const kind = hir.members[member].kind;
      if (kind === MemberKind.Method) return { kind: DeclaredSignatureKind.Function, value: hir.members[member].func };
      if (kind === MemberKind.Property) annotation = hir.members[member].ty;
      else return { kind: DeclaredSignatureKind.Unknown };
      break;
    }
    default:
      return { kind: DeclaredSignatureKind.Unknown };
  }
  const annotation2 = typeNodeIdSome(annotation);
  if (annotation2 !== null) return { kind: DeclaredSignatureKind.Annotation, value: annotation2 };
  return { kind: DeclaredSignatureKind.Unknown };
}

function findAnnotatedTypeSymbol(files: Files, value: Sym): Sym | null {
  const valueDeclaration = files.valueDeclaration(value);
  if (valueDeclaration === null) return null;
  const [file, declaration] = valueDeclaration;
  const declaredSignature = findDeclaredSignature(files, file, declaration);
  if (declaredSignature.kind === DeclaredSignatureKind.Annotation) {
    const node = declaredSignature.value;
    return findReferencedTypeSymbol(files, file, node);
  }
  return null;
}
