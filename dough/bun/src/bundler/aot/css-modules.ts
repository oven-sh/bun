"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import type { SourceFile } from "../../aot/load/source-provider.ts";
import { LOC_EMPTY, type Log, Source } from "../../ast/index.ts";
import type { BuildContext } from "./services.ts";
import { FailureKind, ThrownCssModuleGraphFailure, TranspilerAsHost_2, loadExports, withoutBom } from "../css-module-graph.ts";
import type { Transpiler } from "../transpiler.ts";
import { ThrownFailed } from "../../common/records.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { type DataValue, DataValueKind } from "../../sema/hir-from-data.ts";

export function exportedNames(context: Pinned<BuildContext>, file: SourceFile, atoms: Pinned<Interner>, log: Log): DataValue {
  const contents = pinned(withoutBom(Buf.of(file.contents)));
  const exports = caught(
    (): Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> =>
      context.withWorker((transpiler: Transpiler): Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> =>
        loadExports(new TranspilerAsHost_2(transpiler), file.path, contents.bytes()),
      ),
    ThrownCssModuleGraphFailure,
  );
  if (!(exports instanceof ThrownCssModuleGraphFailure)) {
    const all = exports.all();
    const names = pinned(new Vec<[u32, DataValue]>());
    names.reserve(all.length);
    for (const [name, value] of all) {
      names.push([atoms.intern(name.bytes()), { kind: DataValueKind.String, value: atoms.intern(value.bytes()) }]);
    }
    const box = boxed<DataValue>({
      kind: DataValueKind.Object,
      value: allocSliceCopy<[SemaAtom, DataValue]>(names.all()),
    });
    return box.value;
  }
  if (exports instanceof ThrownCssModuleGraphFailure && exports.error.kind === FailureKind.Path) unreachable();
  const source = pinned(Source.initPathString(file.path, file.contents));
  log.addError(source, LOC_EMPTY, letters("The CSS module nests too deeply"));
  throw new ThrownFailed(true);
}
