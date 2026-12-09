"use on demand";
"use among threads";
import { Vec, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { type Index, indexIsValid } from "../../ast/base.ts";
import { loaderIsCss } from "../../ast/loader.ts";
import { multiArrayListItemsImportRecords, multiArrayListItemsParts } from "../bundled-ast.ts";
import { multiArrayListItemsLoader } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { vecSlice } from "../../collections/vec-ext.ts";

/**
 * JavaScript modules are traversed in depth-first postorder. This is the
 * order that JavaScript modules were evaluated in before the top-level await
 * feature was introduced.
 *
 * ```text
 *   A
 *  / \
 * B   C
 *  \ /
 *   D
 * ```
 *
 * If A imports B and then C, B imports D, and C imports D, then the JavaScript
 * traversal order is D B C A.
 *
 * This function may deviate from ESM import order for dynamic imports (both
 * "require()" and "import()"). This is because the import order is impossible
 * to determine since the imports happen at run-time instead of compile-time.
 * In this case we just pick an arbitrary but consistent order.
 */
export function findImportedCssFilesInJsOrder(this_: LinkerContext, entryPoint: Index): Vec<Index> {
  if (!multiArrayListItemsLoader(this_.bundle.graph.inputFiles).some(x => loaderIsCss(x))) return new Vec<u32>();
  const visited = pinned(DynamicBitSet.initEmpty(this_.graph.files.len));
  const order = pinned(new Vec<u32>());
  const allImportRecords = multiArrayListItemsImportRecords(this_.graph.ast);
  const allLoaders = multiArrayListItemsLoader(this_.bundle.graph.inputFiles);
  const allParts = multiArrayListItemsParts(this_.graph.ast);
  const stack = pinned(vecOf<Frame>([{ kind: FrameKind.Enter, value: entryPoint }]));
  // Explicit-stack DFS (was per-edge recursive). `Enter` pushes
  // successors in discovery order then reverses the tail so `Leave`
  // fires in the same depth-first postorder the recursion produced.
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame.kind === FrameKind.Leave) {
      const sourceIndex = frame.value;
      order.push(sourceIndex);
      continue;
    }
    const sourceIndex = frame.value;
    if (visited.isSet(sourceIndex)) continue;
    visited.set(sourceIndex);
    const records = allImportRecords[sourceIndex].all();
    const p = allParts[sourceIndex];
    const mark = stack.length;
    // Iterate over each part in the file in order
    for (const part of p.all()) {
      // Traverse any files imported by this part. Note that CommonJS calls
      // to "require()" count as imports too, sort of as if the part has an
      // ESM "import" statement in it. This may seem weird because ESM imports
      // are a compile-time concept while CommonJS imports are a run-time
      // concept. But we don't want to manipulate <style> tags at run-time so
      // this is the only way to do it.
      for (const importRecordIndex of vecSlice<Vec<u32>, u32>(part.importRecordIndices)) {
        const record = records[importRecordIndex];
        if (indexIsValid(record.sourceIndex) && !visited.isSet(record.sourceIndex)) {
          stack.push({ kind: FrameKind.Enter, value: record.sourceIndex });
        }
      }
    }
    // Only CSS files contribute to `order`; skip the `Leave` for
    // everything else. The entry point was always visited with
    // `is_css = false` in the recursive form.
    if (sourceIndex !== entryPoint && loaderIsCss(allLoaders[sourceIndex])) stack.push({ kind: FrameKind.Leave, value: sourceIndex });
    reversePart(stack.room, mark, stack.length);
  }
  return order.moved();
}

const enum FrameKind {
  Enter,
  Leave,
}
type Frame = { readonly kind: FrameKind.Enter; readonly value: Index } | { readonly kind: FrameKind.Leave; readonly value: Index };
