"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, kept } from "../../../../rust/bytes.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { itoa } from "../../../bun-core/fmt.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type ObservedSymbol, type SymbolOrigin, SymbolOriginKind } from "../../../react-compiler/observer.ts";
import { JsxImportKind } from "../../../react-compiler/program.ts";
import { ATOM_NONE, type Interner, type SemaAtom, require as atomRequire } from "../../../sema/atom.ts";
import {
  Call,
  Chain,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  Import,
  ImportSpec,
  Keyword,
  type PatId,
  PatKindTag,
  ResolutionMode,
  STMT_ID_NONE,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  TypeNodeKindTag,
  VarDecl,
  VarKind,
  fileInAddCall,
  fileInAddImport,
  fileInAddImportSpecs,
  fileInAddVarDecls,
  fileInDot,
  fileInExpr,
  fileInIntoArena,
  fileInList,
  fileInPat,
  fileInStmt,
  fileInTy,
  stmtIdFrom,
} from "../../../sema/hir.ts";
import { JsxImport, jsxImportExportName } from "../../../sema/import-sites/jsx.ts";
import { ModuleFormat } from "../../../sema/module-format.ts";
import type { FileInGrowable, FileInInArena } from "../../../sema/node.ts";
import type { JsxSettings } from "../../../sema/resolve/code/config.ts";

export const POSITION: u32 = 0;
const NAME_PREFIX: Bytes = bytesOf("%react:");
const OUTLINED: Bytes = bytesOf("outlined:");
const SYMBOL_KEY_PREFIX: Bytes = bytesOf("react.");
const MEMO_CACHE_SENTINEL: Bytes = bytesOf("memo_cache_sentinel");
const EARLY_RETURN_SENTINEL: Bytes = bytesOf("early_return_sentinel");

export class ModuleItems implements Value {
  constructor(
    readonly imports: Inline<Pinned<Vec<ModuleImport>>>,
    public needsMemoCacheSentinel: boolean,
    public needsEarlyReturnSentinel: boolean,
    readonly outlined: Inline<Pinned<Vec<StmtId>>>,
    public outlinedCount: u32,
  ) {}

  moved(): ModuleItems {
    return new ModuleItems(
      this.imports.moved(),
      this.needsMemoCacheSentinel,
      this.needsEarlyReturnSentinel,
      this.outlined.moved(),
      this.outlinedCount,
    );
  }

  static default(): Pinned<ModuleItems> {
    "use inline";
    return new ModuleItems(
      /* imports */ new Vec<ModuleImport>(),
      /* needsMemoCacheSentinel */ false,
      /* needsEarlyReturnSentinel */ false,
      /* outlined */ new Vec<u32>(),
      /* outlinedCount */ 0,
    );
  }

  nameOf(this: Pinned<ModuleItems>, atoms: Pinned<Interner>, jsx: JsxSettings, symbol: ObservedSymbol): SemaAtom {
    const origin = symbol.origin;
    switch (origin.kind) {
      case SymbolOriginKind.Source:
      case SymbolOriginKind.Local:
      case SymbolOriginKind.NamespaceMember:
        return atoms.intern(symbol.name);
      case SymbolOriginKind.ImportItem:
        return internItemName(atoms, letters("import:"), symbol.name);
      case SymbolOriginKind.JsxImport: {
        const kind = origin.value;
        const import_ = jsxImportOf(kind);
        const local = internItemName(atoms, jsxImportExportName(import_), NOTHING);
        const path: Cow<Bytes, Pinned<Buf>> = import_ === JsxImport.Jsx ||
        import_ === JsxImport.Jsxs ||
        import_ === JsxImport.JsxDev ||
        import_ === JsxImport.Fragment
          ? { kind: CowKind.Owned, value: jsx.runtimeSpecifier() }
          : { kind: CowKind.Borrowed, value: jsx.importSource.bytes() };
        this.addImport(cowDeref_U8s(path), jsxImportExportName(import_), local);
        return local;
      }
      case SymbolOriginKind.MemoCacheSentinel:
        this.needsMemoCacheSentinel = true;
        return internItemName(atoms, MEMO_CACHE_SENTINEL, NOTHING);
      case SymbolOriginKind.EarlyReturnSentinel:
        this.needsEarlyReturnSentinel = true;
        return internItemName(atoms, EARLY_RETURN_SENTINEL, NOTHING);
      case SymbolOriginKind.Outlined: {
        const number = itoa<u32>(this.outlinedCount);
        this.outlinedCount = (this.outlinedCount + 1) >>> 0;
        return internItemName(atoms, OUTLINED, concat(number, letters(":"), symbol.name).bytes());
      }
      case SymbolOriginKind.ImportNamespace:
        return internItemName(atoms, letters("namespace:"), symbol.name);
      case SymbolOriginKind.RawTemplate:
        return ATOM_NONE;
    }
  }

  static keyOfSentinel(atoms: Pinned<Interner>, origin: SymbolOrigin): SemaAtom | null {
    "use inline";
    let sentinel: Bytes;
    if (origin.kind === SymbolOriginKind.MemoCacheSentinel) sentinel = MEMO_CACHE_SENTINEL;
    else if (origin.kind === SymbolOriginKind.EarlyReturnSentinel) sentinel = EARLY_RETURN_SENTINEL;
    else return null;
    return atoms.intern(concat(SYMBOL_KEY_PREFIX, sentinel).bytes());
  }

  static nameShadowingLocal(atoms: Pinned<Interner>, name: Bytes): SemaAtom {
    return internItemName(atoms, letters("local:"), name);
  }

  addImport(this: Pinned<ModuleItems>, path: Bytes, imported: Bytes, local: SemaAtom): void {
    const existing = this.imports.all().find(item => item.local === local) ?? null;
    if (existing !== null) return;
    this.imports.push(new ModuleImport(kept(path), kept(imported), local));
  }

  write(this: Pinned<ModuleItems>, file: FileInGrowable, atoms: Pinned<Interner>, format: ModuleFormat): void {
    this.imports.retain(import_ => isReferenced(file, import_.local));
    const before = pinned(new Vec<u32>());
    const all = this.imports.all();
    for (let index = 0; index < all.length; index++) {
      const first = all[index];
      const earlier = subarray(this.imports.room, 0, index);
      const rest = subarray(this.imports.room, index, this.imports.length);
      if (earlier.some(x => isSame(x.path, first.path))) continue;
      if (format === ModuleFormat.Esm) {
        const vec: Pinned<Vec<[SemaAtom, SemaAtom]>> = new Vec<[u32, u32]>();
        for (const item of rest) {
          if (!isSame(item.path, first.path)) continue;
          vec.push([atoms.intern(item.imported), item.local]);
        }
        before.push(writeImport(file, atoms, first.path, vec.all()));
      } else {
        const module = internItemName(atoms, letters("required:"), first.path);
        const pat = fileInPat(file, { kind: PatKindTag.Ident, value: module }, POSITION, POSITION);
        const require = fileInExpr(file, { kind: ExprKindTag.Ident, value: atomRequire }, POSITION, POSITION);
        before.push(writeConstant(file, pat, require, atoms.intern(first.path)));
        for (const item of rest) {
          if (!isSame(item.path, first.path)) continue;
          const imported = atoms.intern(item.imported);
          const local = item.local;
          const object = fileInExpr(file, { kind: ExprKindTag.Ident, value: module }, POSITION, POSITION);
          const init = addMember(file, object, imported);
          const pat2 = fileInPat(file, { kind: PatKindTag.Ident, value: local }, POSITION, POSITION);
          before.push(writeDeclaration(file, pat2, init));
        }
      }
    }
    if (this.needsMemoCacheSentinel) before.push(declareSentinel(file, atoms, MEMO_CACHE_SENTINEL));
    if (this.needsEarlyReturnSentinel) before.push(declareSentinel(file, atoms, EARLY_RETURN_SENTINEL));
    putAroundBody(file, before.all(), this.outlined.all());
  }
}

class ModuleImport implements Value {
  constructor(
    readonly path: Bytes,
    readonly imported: Bytes,
    readonly local: SemaAtom,
  ) {}
}

function jsxImportOf(kind: JsxImportKind): JsxImport {
  "use inline";
  switch (kind) {
    case JsxImportKind.Jsx:
      return JsxImport.Jsx;
    case JsxImportKind.Jsxs:
      return JsxImport.Jsxs;
    case JsxImportKind.JsxDEV:
      return JsxImport.JsxDev;
    case JsxImportKind.Fragment:
      return JsxImport.Fragment;
    default:
      return JsxImport.CreateElement;
  }
}

function internItemName(atoms: Pinned<Interner>, bytes: Bytes, detail: Bytes): SemaAtom {
  "use inline";
  return atoms.intern(concat(NAME_PREFIX, bytes, detail).bytes());
}

function isReferenced(file: FileInGrowable, name: SemaAtom): boolean {
  const found = file.exprs.all().some(item => {
    const kind = item.kind;
    return kind.kind === ExprKindTag.Ident && kind.value === name;
  });
  return found;
}

function addMember(file: FileInGrowable, object: ExprId, name: SemaAtom): ExprId {
  "use inline";
  const kind = fileInDot(file, [object, Chain.No], [name, POSITION], POSITION);
  return fileInExpr(file, kind, POSITION, POSITION);
}

export function writeImport(file: FileInGrowable, atoms: Pinned<Interner>, path: Bytes, names: Lasting<[SemaAtom, SemaAtom][]>): StmtId {
  const import_ = file.imports.length;
  const specifiers = pinned(new Vec<ImportSpec>());
  specifiers.reserve(names.length);
  for (const name of names) {
    specifiers.push(
      new ImportSpec(
        /* start */ POSITION,
        /* imported */ name[0],
        /* local */ name[1],
        POSITION,
        /* typeOnly */ false,
        /* importedPos */ POSITION,
        /* end */ POSITION,
        import_,
      ),
    );
  }
  const named = fileInAddImportSpecs(file, specifiers.all());
  const added = fileInAddImport(
    file,
    new Import(
      /* spec */ atoms.intern(path),
      /* default_ */ ATOM_NONE,
      /* defaultPos */ POSITION,
      /* namespace */ ATOM_NONE,
      /* namespacePos */ POSITION,
      /* clauseStart */ POSITION,
      /* clauseEnd */ POSITION,
      /* namespaceStart */ POSITION,
      named,
      /* hasNamedImports */ true,
      /* typeOnly */ false,
      /* isDeferred */ false,
      ResolutionMode.None,
      STMT_ID_NONE,
      /* attributes */ EXPR_ID_NONE,
      /* loadedAs */ ATOM_NONE,
    ),
  );
  file.hasModuleSyntax = true;
  file.isForcedModule = false;
  return fileInStmt(file, { kind: StmtKindTag.Import, value: import_ }, POSITION);
}

export function writeConstant(file: FileInGrowable, pat: PatId, callee: ExprId, text: SemaAtom): StmtId {
  const text2 = fileInExpr(file, { kind: ExprKindTag.String, value: text }, POSITION, POSITION);
  const args = fileInList<ExprId>(file, [text2]);
  const call = fileInAddCall(
    file,
    new Call(callee, args, /* typeArgs */ 0xffffffff, /* closePos */ POSITION, Chain.No, /* isPure */ false),
  );
  const init = fileInExpr(file, { kind: ExprKindTag.Call, value: call }, POSITION, POSITION);
  return writeDeclaration(file, pat, init);
}

function writeDeclaration(file: FileInGrowable, pat: PatId, init: ExprId): StmtId {
  const declarations = fileInAddVarDecls(file, [
    new VarDecl(pat, TYPE_NODE_ID_NONE, init, VarKind.Const, /* flags */ 0, /* loc */ TextRange.default()),
  ]);
  return fileInStmt(file, { kind: StmtKindTag.Var, value: declarations }, POSITION);
}

function declareSentinel(file: FileInGrowable, atoms: Pinned<Interner>, sentinel: Bytes): StmtId {
  const name = internItemName(atoms, sentinel, NOTHING);
  const pat = fileInPat(file, { kind: PatKindTag.Ident, value: name }, POSITION, POSITION);
  const ty = file.isJs ? TYPE_NODE_ID_NONE : fileInTy(file, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, POSITION, POSITION);
  const declarations = fileInAddVarDecls(file, [
    new VarDecl(pat, ty, /* init */ EXPR_ID_NONE, VarKind.Var, /* flags */ 0, /* loc */ TextRange.default()),
  ]);
  return fileInStmt(file, { kind: StmtKindTag.Var, value: declarations }, POSITION);
}

export function putAroundBody(file: FileInGrowable, before: Lasting<StmtId[]>, after: Lasting<StmtId[]>): void {
  const [from, to]: [usize, usize] = file.body.range();
  const body = pinned(new Vec<u32>());
  body.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) body.push(stmtIdFrom(file.ids.room[i]));
  const isDirective = (given: StmtId): boolean => {
    if (file.stmts.room[given].kind.kind === StmtKindTag.Directive) return true;
    return false;
  };
  const all = body.all();
  const lastPosition = lastPositionFrom(0, all.length, i => isDirective(all[i]));
  const prologueLen = lastPosition !== null ? lastPosition + 1 : 0;
  const prologue = subarray(body.room, 0, prologueLen);
  const rest = subarray(body.room, prologueLen, body.length);
  const statements = pinned(new Vec<u32>());
  statements.add(prologue);
  statements.add(before);
  statements.add(rest);
  statements.add(after);
  file.body = fileInList(file, statements.all());
}

export function finishFile(file: FileInGrowable, atoms: Pinned<Interner>): Pinned<FileInInArena> {
  file.mentioned.length = 0;
  if (file.jsdocComments.length > 0 && file.jsdocComments.room[0][0] === POSITION)
    file.jsdocComments.room[0] = [POSITION + 1, file.jsdocComments.room[0][1]];
  const file2 = fileInIntoArena(file, atoms.session)[0];
  file2.finishNodes();
  return file2;
}
