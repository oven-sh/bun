"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { type Sources, parsedSource } from "../load/sources.ts";
import { BuiltinId, RuntimeModule, runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { KNOWN_get, type SemaAtom } from "../../sema/atom.ts";
import type { BoundInInArena, SymbolId } from "../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag } from "../../sema/bind/runtime.ts";
import {
  type ExprId,
  ExprKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  StmtKindTag,
  equalsPropKey,
  fileInIdAt,
  propIdFrom,
  stmtIdFrom,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../sema/node.ts";
import type { Files } from "../../sema/program.ts";
import { sharedSortUnstable7 } from "../../sema/util.ts";

export class DeferredExports implements Value {
  constructor(readonly names: Pinned<Vec<[u32, Bytes]>>) {}

  static collect(runtimeFiles: Files, runtimeSources: Pinned<Sources>): DeferredExports {
    const names = pinned(new Vec<[u32, Bytes]>());
    const all = runtimeSources.getRuntimeModuleFiles();
    for (const [module, file] of all) {
      const hir = runtimeFiles.hir(file);
      const bound = runtimeFiles.bound(file);
      const source = parsedSource(runtimeFiles, file);
      const libraryModule: LibraryModule = new LibraryModule(hir, bound, source !== null ? source.builtins : null);
      for (const name of libraryModule.findGetters().all()) {
        names.push([runtimeModuleRegistryId(module), kept(runtimeFiles.atoms.bytes(name))]);
      }
    }
    sharedSortUnstable7(names.all());
    names.dedup((x, y) => x[0] === y[0] && isSame(x[1], y[1]));
    return new DeferredExports(names);
  }

  contains(module: RuntimeModule, name: Bytes): boolean {
    if (mirrorsAnObject(module)) return true;
    const key = runtimeModuleRegistryId(module);
    return !(
      searchBy(this.names.all(), ([module, givenName]) => {
        return orderOf(module, key) || orderOfBytes(givenName, name);
      }) instanceof ThrownUsize
    );
  }
}

const MODULES_THAT_MIRROR_AN_OBJECT: [RuntimeModule, RuntimeModule, RuntimeModule] = [
  RuntimeModule.NodeModule,
  RuntimeModule.NodeProcess,
  RuntimeModule.Bun,
];

export function mirrorsAnObject(module: RuntimeModule): boolean {
  "use inline";
  return (
    module === MODULES_THAT_MIRROR_AN_OBJECT[0] ||
    module === MODULES_THAT_MIRROR_AN_OBJECT[1] ||
    module === MODULES_THAT_MIRROR_AN_OBJECT[2]
  );
}

class LibraryModule implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly builtins: Pinned<ResolvedBuiltins> | null,
  ) {}

  findGetters(): Vec<SemaAtom> {
    const hir = this.hir;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    let exported: u32 | null = null;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      const exprId = kind.kind === StmtKindTag.ExportDefault ? fileInSkipTypeAssertions(hir, kind.value) : null;
      if (exprId !== null) {
        exported = exprId;
        break;
      }
    }
    if (exported === null) return new Vec<u32>();
    if (hir.exprs[exported].kind.kind !== ExprKindTag.Ident) return this.findGettersOfLiteral(this.asLiteral(exported));
    const binding = this.bound.binding(exported);
    if (binding.kind !== BindingTag.Symbol) return new Vec<u32>();
    const symbol = binding.value;
    if (!this.bound.isStableBinding(symbol)) return new Vec<u32>();
    const bindingInitializer = this.bound.bindingInitializer(hir, symbol);
    const literal = bindingInitializer.kind === BindingInitializerKind.Expression ? this.asLiteral(bindingInitializer.value) : null;
    const getters = pinned(this.findGettersOfLiteral(literal));
    const range2 = hir.body.range();
    const ids = hir.ids;
    const [from2, to2] = range2;
    for (let i = from2; i < to2; i++) {
      const statement = stmtIdFrom(ids[i]);
      const kind = hir.stmts[statement].kind;
      const atom = kind.kind === StmtKindTag.Expr ? this.findDefinedGetter(symbol, kind.value) : null;
      if (atom === null) continue;
      getters.push(atom);
    }
    return getters.moved();
  }

  asLiteral(value: ExprId): Span<PropId> | null {
    const kind = this.hir.exprs[fileInSkipTypeAssertions(this.hir, value)].kind;
    if (kind.kind === ExprKindTag.Object) return kind.value;
    return null;
  }

  findGettersOfLiteral(literal: Span<PropId> | null): Vec<SemaAtom> {
    const all: Lasting<Span<PropId>[]> = literal !== null ? [literal] : [];
    const vec = pinned(new Vec<u32>());
    for (const part of all) {
      const from = part.start;
      const end = (part.start + part.len) >>> 0;
      for (let i = from; i < end; i++) {
        const id = propIdFrom(i);
        const kind = this.hir.props[id].kind;
        const key = this.hir.props[id].key;
        const atom = kind === PropKind.Getter && key.kind === PropKeyKind.Name ? key.value : null;
        if (atom === null) continue;
        vec.push(atom);
      }
    }
    return vec.moved();
  }

  findDefinedGetter(exported: SymbolId, statement: ExprId): SemaAtom | null {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, statement)].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    const callee = fileInSkipTypeAssertions(hir, call2.callee);
    const builtins = this.builtins;
    if (builtins === null) return null;
    const builtinsCallee = builtins.builtinOfExpression(callee);
    if (builtinsCallee !== BuiltinId.ObjectDefineProperty || call2.args.len !== 3) return null;
    const argument = (index: usize): ExprId => fileInSkipTypeAssertions(hir, fileInIdAt(hir, call2.args, index));
    const object = argument(0);
    let isExported = hir.exprs[object].kind.kind === ExprKindTag.Ident;
    if (isExported) {
      const binding = this.bound.binding(object);
      isExported = binding.kind === BindingTag.Symbol && binding.value === exported;
    }
    const id = argument(1);
    const kind2 = hir.exprs[id].kind;
    if (kind2.kind !== ExprKindTag.String) return null;
    const name = kind2.value;
    const literal = this.asLiteral(argument(2));
    if (literal === null) return null;
    const from = literal.start;
    const end = (literal.start + literal.len) >>> 0;
    const hasGetter = anyFrom(from, end, i => {
      const id = propIdFrom(i);
      const property = hir.props[id];
      const kind = property.kind;
      return (
        (kind === PropKind.Init || kind === PropKind.Method) && equalsPropKey(property.key, { kind: PropKeyKind.Name, value: KNOWN_get })
      );
    });
    return isExported && hasGetter ? name : null;
  }
}
