"use on demand";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned } from "../../../rust/vec.ts";
import { FileHelpers, findInFile, shapeHelper } from "../../ahead.ts";
import { forEachMut } from "../../aot/ir/parallel.ts";
import { KnownHelpers, readsPrivateState } from "../../aot/known-helpers.ts";
import { findFilesHeldEarly } from "../../aot/known-helpers/held-early.ts";
import type { FilePrivateStates } from "../../aot/known-helpers/private-state.ts";
import type { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import type { FileId, Files } from "../../sema/program.ts";

export function computeBelowAddedNames(
  files: Files,
  added: Lasting<[BuiltinId, SemaAtom][]>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): KnownHelpers {
  const all = files.codeGraph.compiledFiles;
  const found = mappedList<u32, [u32, Pinned<FileHelpers>]>(all, item => [item, FileHelpers.default()]);
  const heldEarly: Lasting<(Pinned<Vec<boolean>> | null)[]> = only(null);
  forEachMut<[FileId, Pinned<FileHelpers>]>(found.all(), inParallel, it => {
    const file = it.value[0];
    const next = findInFile(files, file, added, () => {
      makeOnce(heldEarly, 0, () => pinned(findFilesHeldEarly(files)));
      return heldEarly[0]!.room[file];
    });
    it.value = [it.value[0], next];
  });
  const known = KnownHelpers.default();
  const x = (): Pinned<FileHelpers> => {
    return FileHelpers.default();
  };
  known.files.resizeWith(files.modules.length, x);
  const fileHelperss = found.all();
  for (const [file, helpers] of fileHelperss) {
    for (const binding of helpers.bindings) {
      const value = files.bound(file).symbol(binding[0]).name;
      known.bindingNames.insert(value);
    }
    if (helpers.functions.some(x => readsPrivateState(shapeHelper(x[1].shape)))) {
      const x2 = (): FilePrivateStates | null => {
        return null;
      };
      known.privateStates.resizeWith(files.modules.length, x2);
    }
    known.files.room[file] = helpers;
  }
  return known.moved();
}
