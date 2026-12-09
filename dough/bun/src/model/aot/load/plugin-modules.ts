"use on demand";
import { orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../../../rust/vec.ts";
import { LoadedKind } from "../../../aot/load/source-provider.ts";
import { type DeferredModule, DeferredReads, ModuleLoadKind, type PluginModules, StoredModule } from "../../../aot/load/plugin-modules.ts";
import "../../../common/answers.ts";
import { ThrownFailed } from "../../../common/records.ts";
import "../../../sema/util.ts";

/** A cell in a variant has no address, so the variant is replaced. */
function answer(it: Pinned<PluginModules>, path: Bytes, with_: StoredModule | null): void {
  const moduleLoads = it.modules.get(path);
  const cell = moduleLoads!;
  cell[0] = with_ !== null ? { kind: ModuleLoadKind.Loaded, value: with_ } : { kind: ModuleLoadKind.Failed };
}

export function finishDeferredReads(it: Pinned<PluginModules>): DeferredReads {
  const made = it.deferred.lock();
  let deferredModules: [Pinned<Vec<Pinned<DeferredModule>>>, DeferredReads];
  try {
    deferredModules = [pinned(made.unsynchronizedValue.taken()), DeferredReads.default()];
  } finally {
    made.drop();
  }
  const [pending, reads] = deferredModules;
  if (pending.length === 0) return reads;
  sortPart(pending.room, 0, pending.length, (x, y) => x.compareName(y.namespace.bytes(), y.path.bytes()));
  for (const load of it.messages.withLogVec(log => it.provider.finishDeferredLoads(log)).all()) {
    const index = searchBy(pending.all(), entry => entry.compareName(load.namespace.bytes(), load.path.bytes()));
    if (!!(index instanceof ThrownUsize)) continue;
    const path = pinned(pending.room[index].hostPath.clone());
    const loadAnswer = load.answer;
    if (it.unansweredRead(path.bytes()) !== null) {
      if (!(loadAnswer instanceof ThrownFailed) && loadAnswer.kind === LoadedKind.Source) {
        const contents = loadAnswer.contents;
        const { loader, isFromPlugin } = loadAnswer;
        answer(it, path.bytes(), StoredModule.new(contents, loader, isFromPlugin));
        reads.texts.push([path, contents]);
      } else if (!(loadAnswer instanceof ThrownFailed) && loadAnswer.kind === LoadedKind.NotFound) {
        answer(it, path.bytes(), null);
        reads.missing.push(path);
      } else if (!(loadAnswer instanceof ThrownFailed) && loadAnswer.kind === LoadedKind.Deferred) {
        reads.stillDeferred.push(path);
      } else {
        answer(it, path.bytes(), null);
      }
    }
  }
  sortPart(reads.texts.room, 0, reads.texts.length, (x, y) => orderOfBytes(x[0].bytes(), y[0].bytes()));
  sortPart(reads.missing.room, 0, reads.missing.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  sortPart(reads.stillDeferred.room, 0, reads.stillDeferred.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  return reads;
}
