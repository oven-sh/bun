"use on demand";
"use among threads";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import type { ModuleSet } from "./module-set.ts";
import { type ModuleRef, ModuleRefKind, equalsModuleRef } from "./plan.ts";
import { type FileScan, ScannedSiteKind } from "./requests.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom, __proto__ } from "../../sema/atom.ts";
import { type BoundInInArena, DeclKind, PatParentKind } from "../../sema/bind/index.ts";
import { BindingTag } from "../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  VarKind,
  exprIdIsNone,
  exprIdIsSome,
  fileInIdAt,
  propIdFrom,
  stmtIdFrom,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { isModuleCallOfPlugin } from "../../sema/import-sites/call-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type FileId, type Files, OfFileId, fileIdCmp } from "../../sema/program.ts";

export class NamesInMock implements Value {
  constructor(
    readonly written: Inline<Pinned<Vec<SemaAtom>>>,
    public spreadsOriginal: boolean,
  ) {}

  static default(): Pinned<NamesInMock> {
    return new NamesInMock(new Vec<u32>(), false);
  }
}

export class NamesOfMocks implements Value {
  constructor(readonly files: Inline<Pinned<HashMap<FileId, Pinned<Vec<SemaAtom>> | null, typeof OfFileId>>>) {}

  static default(): Pinned<NamesOfMocks> {
    return new NamesOfMocks(HashMap.default2(OfFileId));
  }

  add(this: Pinned<NamesOfMocks>, files: Files, modules: Pinned<ModuleSet>, module: ModuleRef, inMock: Pinned<NamesInMock> | null): void {
    let forms: Lasting<[FileId, FileId][]>;
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      const start = partitionPoint(modules.forms.room, 0, modules.forms.length, entry => fileIdCmp(entry[0], file) < 0);
      const count = partitionPoint(modules.forms.room, start, modules.forms.length, entry => entry[0] === file);
      forms = subarray(modules.forms.room, start, start + count);
    } else {
      forms = [];
    }
    for (const form of forms) {
      const form2: ModuleRef = { kind: ModuleRefKind.File, value: form[1] };
      if (form2.kind === ModuleRefKind.File) {
        const mocked = form2.value;
        this.addToFile(files, mocked, inMock);
      }
    }
    for (const form of [module] as const) {
      if (form.kind === ModuleRefKind.File) {
        const mocked = form.value;
        this.addToFile(files, mocked, inMock);
      }
    }
  }

  addToFile(this: Pinned<NamesOfMocks>, files: Files, mocked: FileId, inMock: Pinned<NamesInMock> | null): void {
    const atoms = this.files.findOrInsertWith(mocked, () => new Vec<u32>());
    const names = this.files.rows.values.room[atoms];
    if (inMock !== null && names !== null) {
      names.add(inMock.written.all());
      if (inMock.spreadsOriginal) {
        for (const item of files.exportsOfModule(files.fileSymbol(mocked))) names.push(item[0]);
        return;
      }
      return;
    }
    this.files.rows.values.room[atoms] = null;
  }

  finish(this: Pinned<NamesOfMocks>): Pinned<HashMap<FileId, Pinned<Vec<SemaAtom>>, typeof OfFileId>> {
    const known = pinned(this.files.intoIter());
    const map = pinned(HashMap.default2<FileId, Pinned<Vec<SemaAtom>>, typeof OfFileId>(OfFileId));
    for (let next = known.next_2(); next !== null; next = known.next_2()) {
      const f = ([file, names]: [FileId, Pinned<Vec<SemaAtom>> | null]): [FileId, Pinned<Vec<SemaAtom>>] | null => {
        if (names === null) return null;
        return [file, names];
      };
      const fileIds = f(next);
      if (fileIds === null) continue;
      const [file, names] = fileIds;
      const listed = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
      const all = names.all();
      const vec = pinned(new Vec<u32>());
      for (const item of all) {
        if (!listed.insert(item)) continue;
        vec.push(item);
      }
      map.insert_4<Pinned<Vec<SemaAtom>>>(file, vec);
    }
    return map;
  }
}

export class MockReader implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly scan: Pinned<FileScan>,
  ) {}

  findNames(call: ExprId, mocked: ModuleRef | null): Pinned<NamesInMock> | null {
    const { hir, bound } = this;
    if (isModuleCallOfPlugin(hir, bound, call)) return null;
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call2 = kind.value;
    const arguments_ = hir.calls[call2].args;
    if (arguments_.len < 2) return null;
    const factory = fileInSkipTypeAssertions(hir, fileInIdAt(hir, arguments_, 1));
    const kind2 = hir.exprs[factory].kind;
    if (kind2.kind !== ExprKindTag.Fn) return null;
    const factory2 = kind2.value;
    if ((hir.fns[factory2].flags & FLAGS_GENERATOR) !== 0) return null;
    const names = NamesInMock.default();
    const body = hir.fns[factory2].body;
    switch (body.kind) {
      case FnBodyKind.None:
        return null;
      case FnBodyKind.Expr:
        if (this.addNamesOfLiteral(factory2, body.value, mocked, names) === null) return null;
        break;
      case FnBodyKind.Block: {
        const range = bound.fns[factory2].returns.range();
        const all = bound.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const statement = stmtIdFrom(all[i]);
          const kind = hir.stmts[statement].kind;
          if (kind.kind !== StmtKindTag.Return) return null;
          const exprId = kind.value;
          if (exprIdIsNone(exprId)) return null;
          if (this.addNamesOfLiteral(factory2, exprId, mocked, names) === null) return null;
        }
        break;
      }
    }
    return names;
  }

  addNamesOfLiteral(factory: FnId, value: ExprId, mocked: ModuleRef | null, names: Pinned<NamesInMock>): true | null {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const property2 = hir.props[property];
      const { kind: x, key: x2 } = property2;
      if (x === PropKind.Spread) {
        if (mocked === null) return null;
        if (this.isOriginal(factory, property2.value, mocked)) {
          names.spreadsOriginal = true;
          continue;
        }
      }
      if (x === PropKind.Spread) return null;
      if (x === PropKind.Init && x2.kind === PropKeyKind.Name && x2.value === __proto__) return null;
      if (x2.kind === PropKeyKind.Name) {
        const name = x2.value;
        names.written.push(name);
      } else {
        return null;
      }
    }
    return true;
  }

  isOriginal(factory: FnId, value: ExprId, mocked: ModuleRef): boolean {
    const { hir, bound } = this;
    let value2: ExprId = fileInSkipTypeAssertions(hir, value);
    if (hir.exprs[value2].kind.kind === ExprKindTag.Ident) {
      const binding = bound.binding(value2);
      if (binding.kind === BindingTag.Symbol) {
        const name = binding.value;
        const decls = bound.symbol(name).decls;
        const item = decls.length === 1 ? decls[0] : null;
        if (decls.length === 1 && item !== null && item.kind === DeclKind.Var) {
          const pattern = item.value;
          const boundItem = bound.patParent[pattern];
          if (boundItem.kind === PatParentKind.Var) {
            const declaration = boundItem.value;
            if (hir.varDecls[declaration].kind === VarKind.Const && exprIdIsSome(hir.varDecls[declaration].init))
              value2 = fileInSkipTypeAssertions(hir, hir.varDecls[declaration].init);
          }
        }
      }
    }
    const kind = hir.exprs[value2].kind;
    if (kind.kind === ExprKindTag.Await) {
      const promise = kind.value;
      value2 = fileInSkipTypeAssertions(hir, promise);
    }
    const kind2 = hir.exprs[value2].kind;
    if (kind2.kind !== ExprKindTag.Call) return false;
    const call = kind2.value;
    const site = this.analysis.importSiteOfCall(value2);
    if (site !== null) {
      const kind = this.analysis.importSites[site].kind;
      if (!(kind.kind === ImportSiteKindTag.ImportByTestRunner || kind.kind === ImportSiteKindTag.RequireByTestRunner)) return false;
      const site2 = this.scan.sites.room[site];
      return site2.kind === ScannedSiteKind.Module && equalsModuleRef(site2.value, mocked);
    }
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const binding = bound.binding(callee);
    if (binding.kind !== BindingTag.Symbol) return false;
    const name = binding.value;
    const decls = bound.symbol(name).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return false;
    const pattern = item.value;
    if (!(hir.exprs[callee].kind.kind === ExprKindTag.Ident && bound.isStableBinding(name))) return false;
    const x = bound.patParent[pattern];
    return x.kind === PatParentKind.Param && bound.paramFn[x.value] === factory;
  }
}
