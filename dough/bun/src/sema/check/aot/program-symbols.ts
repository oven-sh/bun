"use on demand";
"use among threads";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray, swap } from "dough";
import { type Decl, DeclKind, SYM_FLAGS_TYPE_ALIAS } from "../../bind/index.ts";
import type { Checker } from "../flow.ts";
import { checkerTypes } from "../index.ts";
import { type AliasId, type TypeNodeId, TypeNodeKindTag } from "../../hir.ts";
import { type FileId, type Files, Sym } from "../../program.ts";
import { SigDataKind, type SigId } from "../../types.ts";
import { listDeref } from "../../util.ts";

export const COMPILER_DECLARATIONS_PATH: Bytes = bytesOf("/$bun/types/compiler.d.ts");

export class ProgramSymbols implements Value {
  constructor(
    public compilerDeclarations: FileId | null,
    public bunModuleWithoutValues: Sym | null,
    public int32: Sym | null,
    public int32Tag: [FileId, TypeNodeId] | null,
  ) {}

  copy(): ProgramSymbols {
    return new ProgramSymbols(this.compilerDeclarations, this.bunModuleWithoutValues, this.int32, this.int32Tag);
  }

  moved(): ProgramSymbols {
    return new ProgramSymbols(this.compilerDeclarations, this.bunModuleWithoutValues, this.int32, this.int32Tag);
  }

  become(this: Pinned<ProgramSymbols>, other: ProgramSymbols): void {
    this.compilerDeclarations = other.compilerDeclarations;
    this.bunModuleWithoutValues = other.bunModuleWithoutValues;
    this.int32 = other.int32;
    this.int32Tag = other.int32Tag;
  }

  /** Call before the first task: it reads the trees of every file. */
  static resolve(files: Files): ProgramSymbols {
    const declaredIn = files.byPath.get(COMPILER_DECLARATIONS_PATH);
    const symbols = pinned(
      new ProgramSymbols(/* compilerDeclarations */ declaredIn, /* bunModuleWithoutValues */ null, /* int32 */ null, /* int32Tag */ null),
    );
    const lookup = files.atoms.lookup(letters("bun"));
    const bunModule = lookup !== null ? files.tryFindAmbientModule(lookup) : null;
    if (bunModule === null) return symbols.copy();
    const parts = files.parts(bunModule);
    if (listDeref<Sym>(parts).every(x => declaredIn === x.file)) symbols.bunModuleWithoutValues = bunModule as Sym | null;
    symbols.int32 = findTypeAlias(files, bunModule, letters("int32"), declaredIn);
    const holds = files.codeGraph.isCompileBuild && symbols.int32 !== null && isSpelledBySomeFile(files, symbols.int32);
    const int32 = symbols.int32;
    symbols.int32Tag = int32 !== null ? findTagLiteral(files, int32) : null;
    return symbols.copy();
  }

  isBunModuleWithoutValues(this: Pinned<ProgramSymbols>, module: Sym): boolean {
    return this.bunModuleWithoutValues !== null && this.bunModuleWithoutValues.equals(module);
  }

  isInt32Tag(this: Pinned<ProgramSymbols>, file: FileId, literal: TypeNodeId): boolean {
    "use inline";
    return this.int32Tag !== null && this.int32Tag[0] === file && this.int32Tag[1] === literal;
  }
}

function findExport(files: Files, container: Sym, name: Bytes, declaredIn: FileId | null): Sym | null {
  const filesName = files.atoms.lookup(name);
  if (filesName === null) return null;
  if (declaredIn === null) return files.export(container, filesName);
  const parts = files.parts(container);
  const part = listDeref<Sym>(parts).find(item => item.file === declaredIn) ?? null;
  if (part === null) return null;
  const bound = files.bound(declaredIn);
  const id = bound.lookup(bound.symbol(part.id).exports, filesName);
  if (id === null) return null;
  return new Sym(declaredIn, id);
}

function findTypeAlias(files: Files, container: Sym, name: Bytes, declaredIn: FileId | null): Sym | null {
  const alias = findExport(files, container, name, declaredIn);
  if (alias === null) return null;
  return (files.flags(alias) & SYM_FLAGS_TYPE_ALIAS) !== 0 ? files.canonical(alias) : null;
}

function isSpelledBySomeFile(files: Files, alias: Sym): boolean {
  const name = files.symbol(alias).name;
  const all = files.modules.all();
  let found: boolean = false;
  for (const item of all) {
    const hir = item.trees().hir;
    if (
      hir.names.some(x => x.text === name) ||
      hir.importSpecs.some(x => x.imported === name) ||
      hir.exportSpecs.some(x => x.local === name || x.exported === name)
    ) {
      found = true;
      break;
    }
  }
  return found;
}

function findTagLiteral(files: Files, int32: Sym): [FileId, TypeNodeId] | null {
  const declarations = files.declsOf(int32);
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: [u32, u32] | null = null;
  for (const [file, decl] of all) {
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  if (found === null) return null;
  const [file, alias] = found;
  const hir = files.hir(file);
  const kind = hir.types[hir.aliases[alias].ty].kind;
  if (kind.kind !== TypeNodeKindTag.Intersection) return null;
  const parts = kind.value;
  const range = parts.range();
  const ids = hir.ids;
  const [from, to] = range;
  let left = subarray(ids, from, to);
  let literal: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const part = left2[0];
    if (hir.types[part].kind.kind !== TypeNodeKindTag.Object) continue;
    literal = part;
    break;
  }
  if (literal === null) return null;
  let found3: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const part = left2[0];
    if (hir.types[part].kind.kind !== TypeNodeKindTag.Object) continue;
    found3 = part;
    break;
  }
  return found3 === null ? [file, literal] : null;
}

export function removeCompilerSignatures(self: Checker, signatures: Pinned<Vec<SigId>>): void {
  const compilerDeclarations = self.p.aotSymbols.compilerDeclarations;
  if (compilerDeclarations === null) return;
  const found = signatures.all().some(item => {
    const declaration = checkerTypes(self).sig(item);
    return !(declaration.kind === SigDataKind.Decl && declaration.file === compilerDeclarations);
  });
  if (found) {
    let kept = 0;
    for (let i = 0; i < signatures.length; i++) {
      const signature = signatures.room[i];
      const declaration = checkerTypes(self).sig(signature);
      if (!(declaration.kind === SigDataKind.Decl && declaration.file === compilerDeclarations)) swap(signatures.room, kept++, i);
    }
    signatures.length = kept;
  }
}
