"use on demand";
"use among threads";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec } from "../../../rust/vec.ts";
import { type Index, indexInit, indexIsValid } from "../../ast/base.ts";
import type { ImportRecord } from "../../ast/import-record.ts";
import { multiArrayListItemsReferenceSourceIndex, multiArrayListItemsUseDirective } from "../../ast/server-component-boundary.ts";
import { UseDirective } from "../../ast/use-directive.ts";
import { multiArrayListItemsImportRecords } from "../bundled-ast.ts";
import type { Graph } from "../graph.ts";
import { type ArrayHashMap, autoContextEql_U32, autoContextHash_U32 } from "../../collections/array-hash-map.ts";
import { type AutoBitSet, autoBitSetIsSet, autoBitSetSet } from "../../collections/bit-set.ts";

export class StaticRouteVisitor implements Value {
  constructor(
    readonly parseGraph: Pinned<Graph>,
    readonly cache: Inline<Pinned<ArrayHashMap<u32, boolean>>>,
    public visited: AutoBitSet,
    readonly stack: Inline<Pinned<Vec<Pinned<Frame>>>>,
  ) {}

  /**
   * This the quickest, simplest, dumbest way I can think of doing this.
   * Investigate performance. It can have false negatives (it doesn't properly
   * handle cycles), but that's okay as it's just used an optimization
   */
  hasTransitiveUseClient(this: Pinned<StaticRouteVisitor>, entryPointSourceIndex: u32): boolean {
    const parseGraph = this.parseGraph;
    const allImportRecords = multiArrayListItemsImportRecords(parseGraph.ast);
    const referencedSourceIndices = multiArrayListItemsReferenceSourceIndex(parseGraph.serverComponentBoundaries.list);
    const useDirectives = multiArrayListItemsUseDirective(parseGraph.serverComponentBoundaries.list);
    return this.hasTransitiveUseClientImpl(allImportRecords, referencedSourceIndices, useDirectives, indexInit<u32>(entryPointSourceIndex));
  }

  /**
   * 1. Get AST for `sourceIndex`
   * 2. Traverse its imports in import records, depth-first
   * 3. If any of the imports match any item in
   *    `referencedSourceIndices` which has `use_directive ==
   *    .client`, then we know `source_index` is NOT fully
   *    static.
   *
   * The traversal uses an explicit stack. Once a file reaches a client
   * boundary, so does every file on the stack.
   */
  hasTransitiveUseClientImpl(
    this: Pinned<StaticRouteVisitor>,
    allImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    referencedSourceIndices: Lasting<u32[]>,
    useDirectives: Lasting<UseDirective[]>,
    sourceIndex: Index,
  ): boolean {
    const known = this.enter(sourceIndex);
    if (known !== null) return known;
    let result: boolean = false;
    for (;;) {
      const last = this.stack.length - 1;
      if (this.stack.length === 0) break;
      const frame = this.stack.room[last];
      if (result) {
        const finished = (this.stack.length > 0 ? this.stack.pop() : null)!;
        this.cache.insertU32(finished.sourceIndex, true, autoContextHash_U32, autoContextEql_U32);
        continue;
      }
      const importRecords = allImportRecords[frame.sourceIndex];
      const at = frame.nextRecord;
      if (at >= importRecords.length) {
        const finished = (this.stack.length > 0 ? this.stack.pop() : null)!;
        this.cache.insertU32(finished.sourceIndex, false, autoContextHash_U32, autoContextEql_U32);
        continue;
      }
      const importRecord = importRecords.room[at];
      frame.nextRecord++;
      if (!indexIsValid(importRecord.sourceIndex)) continue;
      // check if this import is a client boundary
      const count = Math.min(referencedSourceIndices.length, useDirectives.length);
      if (anyFrom(0, count, i => useDirectives[i] === UseDirective.Client && referencedSourceIndices[i] === importRecord.sourceIndex)) {
        result = true;
        continue;
      }
      // otherwise check its children
      const known = this.enter(importRecord.sourceIndex);
      if (known !== null) result = known;
    }
    return result;
  }

  /**
   * Pushes `sourceIndex` onto the stack. Returns the result instead if it's
   * cached or the file was already visited.
   */
  enter(this: Pinned<StaticRouteVisitor>, sourceIndex: Index): boolean | null {
    const result = this.cache.getU32(sourceIndex);
    if (result !== null) return result;
    if (autoBitSetIsSet(this.visited, sourceIndex)) return false;
    this.visited = autoBitSetSet(this.visited, sourceIndex);
    this.stack.push(new Frame(sourceIndex, 0));
    return null;
  }
}

/** A file being traversed and the index of its next import record to check. */
export class Frame implements Value {
  constructor(
    public sourceIndex: Index,
    public nextRecord: usize,
  ) {}
}
