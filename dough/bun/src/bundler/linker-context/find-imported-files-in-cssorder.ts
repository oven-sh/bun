"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameSlice, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { type Index, indexIsValid } from "../../ast/base.ts";
import { FLAGS_IS_INTERNAL, type ImportRecord } from "../../ast/import-record.ts";
import { ImportKind, type Log, type Range, type Source } from "../../ast/index.ts";
import { handleOom } from "../../bun-core/global.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { multiArrayListItemsImportRecords } from "../bundled-ast.ts";
import {
  CssImportOrder,
  type CssImportOrderKind,
  CssImportOrderKindTag,
  ImportConditionsRef,
  LayersKind,
  copyCssImportOrderKind,
  layersNames,
} from "../chunk.ts";
import type { Graph } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import { ArrayHashMap, AutoContext, type GetOrPutResult, StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { vecAt, vecInitCapacity, vecSlice, vecSliceConst, vecSliceMut } from "../../collections/vec-ext.ts";
import { vecImportConditionsRefsDefault } from "../../common/answers.ts";
import type { StyleSheet } from "../../css/css-parser.ts";
import { ImportConditions } from "../../css/rules/import.ts";
import { CssRuleKind } from "../../css/rules/index.ts";
import type { LayerName } from "../../css/rules/layer.ts";
import { allocSliceFillWith } from "../../model/alloc/mimalloc-arena.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { BackRef } from "../../ptr/index.ts";

/**
 * CSS files are traversed in depth-first postorder just like JavaScript. But
 * unlike JavaScript import statements, CSS "@import" rules are evaluated every
 * time instead of just the first time.
 *
 * ```text
 *   A
 *  / \
 * B   C
 *  \ /
 *   D
 * ```
 *
 * If A imports B and then C, B imports D, and C imports D, then the CSS
 * traversal order is D B D C A.
 *
 * However, evaluating a CSS file multiple times is sort of equivalent to
 * evaluating it once at the last location. So we basically drop all but the
 * last evaluation in the order.
 *
 * The only exception to this is "@layer". Evaluating a CSS file multiple
 * times is sort of equivalent to evaluating it once at the first location
 * as far as "@layer" is concerned. So we may in some cases keep both the
 * first and last locations and only write out the "@layer" information
 * for the first location.
 *
 * The traversal recurses once per `@import`. Returns `Err` if the import chain
 * is too deep for the thread's stack, and the caller reports it.
 */
export function findImportedFilesInCssOrder(this_: LinkerContext, entryPoints: Lasting<Index[]>): Vec<Pinned<CssImportOrder>> {
  const cssAsts = this_.bundle.graph.cssAsts;
  const allImportRecordsSlice = multiArrayListItemsImportRecords(this_.graph.ast);
  const visitor = pinned(
    new Visitor(
      allImportRecordsSlice,
      this_.bundle.graph,
      /* hasExternalImport */ false,
      /* visited */ vecInitCapacity<Index>(16),
      new Vec<Pinned<CssImportOrder>>(),
      /* anonymousLayers */ 0,
      init(),
      /* tooDeep */ null,
    ),
  );
  // Include all files reachable from any entry point
  for (const entryPoint of entryPoints) {
    visitor.visit(entryPoint, []);
    if (visitor.tooDeep !== null) break;
  }
  const tooDeep = visitor.tooDeep;
  if (tooDeep !== null) throw new ThrownCssImportChainTooDeep(tooDeep);
  const hasExternalImport = visitor.hasExternalImport;
  let order = visitor.order;
  let wipOrder: Pinned<Vec<Pinned<CssImportOrder>>> = vecInitCapacity<Pinned<CssImportOrder>>(order.length);
  // CSS syntax unfortunately only allows "@import" rules at the top of the
  // file. This means we must hoist all external "@import" rules to the top of
  // the file when bundling, even though doing so will change the order of CSS
  // evaluation.
  if (hasExternalImport) {
    // An entry that declares only the layers of an import that was not loaded must
    // not keep a later statement behind the hoisted imports.
    let isAtLayerPrefix: boolean = true;
    for (const entry of vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)) {
      const kind = entry.kind;
      const x =
        kind.kind === CssImportOrderKindTag.Layers && printsAsLayerStatement(layersNames(kind.value).length === 0, entry.conditions);
      if ((x && isAtLayerPrefix) || entry.kind.kind === CssImportOrderKindTag.ExternalPath) wipOrder.push(entry.copy());
      const entryKind = entry.kind;
      let holds: boolean;
      if (entryKind.kind === CssImportOrderKindTag.Layers) {
        const layers = entryKind.value;
        // Pass 1: Pull out leading "@layer" and external "@import" rules
        holds = printsAsLayerStatement(layersNames(layers).length === 0, entry.conditions);
      } else {
        holds = false;
      }
      const holds2 =
        holds || holdsFor(entry.kind, kind => kind.kind === CssImportOrderKindTag.Layers && layersNames(kind.value).length === 0);
      isAtLayerPrefix &&= holds2;
    }
    // Pass 2: Append everything that we didn't pull out in pass 1
    isAtLayerPrefix = true;
    for (const entry of vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)) {
      const kind = entry.kind;
      const x =
        kind.kind === CssImportOrderKindTag.Layers && printsAsLayerStatement(layersNames(kind.value).length === 0, entry.conditions);
      if ((!x || !isAtLayerPrefix) && entry.kind.kind !== CssImportOrderKindTag.ExternalPath) wipOrder.push(entry.copy());
      const entryKind = entry.kind;
      const entryKindX =
        entryKind.kind === CssImportOrderKindTag.Layers &&
        printsAsLayerStatement(layersNames(entryKind.value).length === 0, entry.conditions);
      const holds =
        entryKindX || holdsFor(entry.kind, kind => kind.kind === CssImportOrderKindTag.Layers && layersNames(kind.value).length === 0);
      isAtLayerPrefix &&= holds;
    }
    const old = order;
    order = wipOrder;
    wipOrder = old;
    wipOrder.length = 0;
  }
  // Next, optimize import order. If there are duplicate copies of an imported
  // file, replace all but the last copy with just the layers that are in that
  // file. This works because in CSS, the last instance of a declaration
  // overrides all previous instances of that declaration.
  const sourceIndexDuplicates = pinned(
    ArrayHashMap.new<u32, Pinned<Vec<Lasting<ImportConditionsRef[]>>>, AutoContext, typeof AutoContext>(AutoContext),
  );
  const externalPathDuplicates = pinned(StringArrayHashMap.default2<Pinned<Vec<Lasting<ImportConditionsRef[]>>>>());
  let earlier = order.all();
  outer: while (earlier.length >= 1) {
    const entry = earlier[earlier.length - 1];
    const rest = subarray(earlier, 0, earlier.length - 1);
    earlier = rest;
    const kind = entry.kind;
    switch (kind.kind) {
      case CssImportOrderKindTag.SourceIndex: {
        const idx = kind.value;
        const gop = handleOom<
          Pinned<GetOrPutResult<u32, Pinned<Vec<Lasting<ImportConditionsRef[]>>>, Aim<u32>, Pinned<Vec<Lasting<ImportConditionsRef[]>>>>>
        >(sourceIndexDuplicates.getOrPut_4(idx, vecImportConditionsRefsDefault));
        if (!gop.foundExisting) gop.valuePtr.become(new Vec<Lasting<ImportConditionsRef[]>>());
        for (const later of vecSlice<Vec<Lasting<ImportConditionsRef[]>>, Lasting<ImportConditionsRef[]>>(gop.valuePtr)) {
          if (isConditionalImportRedundant(entry.conditions, later)) {
            // This import is redundant, but it might have @layer rules.
            // So we should keep the @layer rules so that the cascade ordering of layers
            // is preserved
            const sheet = idx < cssAsts.length ? cssAsts.room[idx] : null;
            const sheet2 = BackRef.new(sheet!);
            entry.kind = {
              kind: CssImportOrderKindTag.Layers,
              value: { kind: LayersKind.PostImport, value: sheet2 },
            } as CssImportOrderKind;
            continue outer;
          }
        }
        gop.valuePtr.push(entry.conditions);
        break;
      }
      case CssImportOrderKindTag.ExternalPath: {
        const p = kind.value;
        const gop = handleOom<
          Pinned<
            GetOrPutResult<Bytes, Pinned<Vec<Lasting<ImportConditionsRef[]>>>, Aim<Bytes>, Pinned<Vec<Lasting<ImportConditionsRef[]>>>>
          >
        >(externalPathDuplicates.getOrPut(p.text, vecImportConditionsRefsDefault));
        if (!gop.foundExisting) gop.valuePtr.become(new Vec<Lasting<ImportConditionsRef[]>>());
        for (const later of vecSlice<Vec<Lasting<ImportConditionsRef[]>>, Lasting<ImportConditionsRef[]>>(gop.valuePtr)) {
          if (isConditionalImportRedundant(entry.conditions, later)) {
            // Don't remove duplicates entirely. The import conditions may
            // still introduce layers to the layer order. Represent this as a
            // file with an empty layer list, or keep the "@import" where
            // nothing else can do that among the hoisted imports.
            const earlierCopy = hasEarlierCopy(earlier, entry);
            if (!earlierCopy && !canMaskExternalImport(earlier, entry)) break;
            entry.kind = { kind: CssImportOrderKindTag.Layers, value: { kind: LayersKind.None } } as CssImportOrderKind;
            // The earlier copy declares the layers. Declaring them here
            // too could print a block ahead of a hoisted "@import".
            if (earlierCopy) entry.conditions = [];
            continue outer;
          }
        }
        gop.valuePtr.push(entry.conditions);
        break;
      }
      case CssImportOrderKindTag.Layers:
        break;
    }
  }
  // Then optimize "@layer" rules by removing redundant ones. This loop goes
  // forward instead of backward because "@layer" takes effect at the first
  // copy instead of the last copy like other things in CSS.
  const layerDuplicates = pinned(new Vec<DuplicateEntry>());
  outer: for (const entry of vecSliceMut(order)) {
    // An external import prints an anonymous layer of its own, apart
    // from the one that its neighbours share.
    const inAnonymousLayer = entry.conditions.some(x => x.anonymousLayerId !== null);
    const kind = entry.kind;
    if (kind.kind === CssImportOrderKindTag.Layers) {
      const layers = kind.value;
      // Simplify the conditions since we know they only wrap "@layer"
      // An external import with these exact conditions already
      // declares what this entry would.
      let holds: boolean = layersNames(layers).length === 0 && !inAnonymousLayer;
      if (holds) {
        holds = vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(wipOrder).some(x => {
          return x.kind.kind === CssImportOrderKindTag.ExternalPath && importConditionsAreEqual(x.conditions, entry.conditions);
        });
      }
      if (holds) continue;
      // If there are no layer names for this file, trim all conditions
      // after the last named layer because we know they have no effect.
      // An anonymous layer ahead of a named one stays, as it holds the
      // place of that name among the sublayers of the anonymous layer.
      //
      // (They have no effect because this is a `.layer` import with no rules
      //  and only layer declarations.)
      //
      //   /* entry.css */
      //   @import "foo.css" layer(foo) supports(display: flex);
      //
      //   /* foo.css */
      //   @import "empty.css" supports(display: grid);
      //
      // That would result in this:
      //
      //   @supports (display: flex) {
      //     @layer foo {
      //       @supports (display: grid) {}
      //     }
      //   }
      //
      // Here we can trim "supports(display: grid)" to generate this:
      //
      //   @supports (display: flex) {
      //     @layer foo;
      //   }
      //
      if (layersNames(layers).length === 0) {
        while (entry.conditions.length >= 1) {
          const last = entry.conditions[entry.conditions.length - 1];
          const rest = subarray(entry.conditions, 0, entry.conditions.length - 1);
          if (last.deref().layer !== null) break;
          entry.conditions = rest;
        }
      }
      // Remove unnecessary entries entirely
      if (entry.conditions.length === 0 && layersNames(layers).length === 0) continue;
    }
    // Omit redundant "@layer" rules with the same set of layer names. Note
    // that this tests all import order entries (not just layer ones) because
    // sometimes non-layer ones can make following layer ones redundant.
    // layers_post_import
    const entryKind = entry.kind;
    let layerNames: Lasting<LayerName[]>;
    switch (entryKind.kind) {
      case CssImportOrderKindTag.SourceIndex: {
        const idx = entryKind.value;
        layerNames = vecSliceConst<Records<LayerName>, LayerName>((idx < cssAsts.length ? cssAsts.room[idx] : null)!.layerNames);
        break;
      }
      case CssImportOrderKindTag.Layers: {
        const layers = entryKind.value;
        layerNames = layersNames(layers);
        break;
      }
      case CssImportOrderKindTag.ExternalPath:
        layerNames = [];
        break;
    }
    let index: usize = 0;
    while (index < layerDuplicates.length) {
      const dupLayers = vecAt(layerDuplicates, index).layers;
      if (layerListsAreEqual(layerNames, dupLayers)) break;
      index++;
    }
    // This is the first time we've seen this combination of layer names.
    // Allocate a new set of duplicate indices to track this combination.
    if (index === layerDuplicates.length) layerDuplicates.push(new DuplicateEntry(layerNames, new Vec<u32>()));
    const duplicates = vecSlice<Vec<u32>, u32>(vecAt(layerDuplicates, index).indices);
    let j: usize = duplicates.length;
    while (j !== 0) {
      j--;
      const duplicateIndex = duplicates[j];
      // A file may have these names under "@media", which is no proof
      // that it declares them for this list.
      if (entry.kind.kind === CssImportOrderKindTag.Layers) {
        const kind = vecAt(wipOrder, duplicateIndex).kind;
        let holds: boolean;
        switch (kind.kind) {
          case CssImportOrderKindTag.Layers:
            holds = false;
            break;
          case CssImportOrderKindTag.SourceIndex:
            holds = layerNames.length !== 0;
            break;
          case CssImportOrderKindTag.ExternalPath:
            holds = inAnonymousLayer;
            break;
        }
        if (holds) continue;
      }
      if (isConditionalImportRedundant(entry.conditions, vecAt(wipOrder, duplicateIndex).conditions)) {
        if (entry.kind.kind !== CssImportOrderKindTag.Layers) {
          // If an empty layer is followed immediately by a full layer and
          // everything else is identical, then we don't need to emit the
          // empty layer. For example:
          //
          //   @media screen {
          //     @supports (display: grid) {
          //       @layer foo;
          //     }
          //   }
          //   @media screen {
          //     @supports (display: grid) {
          //       @layer foo {
          //         div {
          //           color: red;
          //         }
          //       }
          //     }
          //   }
          //
          // This can be improved by dropping the empty layer. But we can
          // only do this if there's nothing in between these two rules.
          if (j === duplicates.length - 1 && duplicateIndex === wipOrder.length - 1) {
            const other = vecAt(wipOrder, duplicateIndex);
            const kind = other.kind;
            if (kind.kind === CssImportOrderKindTag.Layers) {
              const layers = kind.value;
              if (
                (layerNames.length === 0 || isSameSlice(layerNames, layersNames(layers))) &&
                importConditionsAreEqual(entry.conditions, other.conditions)
              ) {
                // Remove the previous entry and then overwrite it below
                if (wipOrder.length > 0) wipOrder.pop();
                break;
              }
            }
          }
          // Non-layer entries still need to be present because they have
          // other side effects beside inserting things in the layer order
          // Don't add this to the duplicate list below because it's redundant
          wipOrder.push(entry.copy());
        }
        continue outer;
      }
    }
    layerDuplicates.room[index].indices.push(wipOrder.length);
    wipOrder.push(entry.copy());
  }
  return wipOrder.moved();
}

class Visitor implements Value {
  constructor(
    readonly allImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly parseGraph: Pinned<Graph>,
    public hasExternalImport: boolean,
    readonly visited: Inline<Pinned<Vec<Index>>>,
    readonly order: Inline<Pinned<Vec<Pinned<CssImportOrder>>>>,
    public anonymousLayers: u32,
    readonly stackCheck: StackCheck,
    /**
     * Set when the stack is nearly exhausted. The traversal then unwinds
     * without visiting anything else.
     */
    public tooDeep: CssImportChainTooDeep | null,
  ) {}

  pushEntry(this: Pinned<Visitor>, kind: CssImportOrderKind, wrappingConditions: Lasting<ImportConditionsRef[]>): void {
    "use inline";
    this.order.push(new CssImportOrder(wrappingConditions, copyCssImportOrderKind(kind)));
  }

  /** An import that loads no style sheet still adds its layer to the layer order. */
  pushLayersOfUnloadedImport(this: Pinned<Visitor>, wrappingConditions: Lasting<ImportConditionsRef[]>): void {
    if (wrappingConditions.some(x => x.deref().layer !== null)) {
      this.pushEntry({ kind: CssImportOrderKindTag.Layers, value: { kind: LayersKind.None } }, wrappingConditions);
    }
  }

  /**
   * The external import is hoisted out of the anonymous layer that its
   * neighbours share, so something else must hold the place of its sublayer.
   */
  pushSublayerOfExternalImport(this: Pinned<Visitor>, conditions: Lasting<ImportConditionsRef[]>): void {
    let found: boolean = false;
    let skips = true;
    for (const condition of conditions) {
      if (skips && condition.anonymousLayerId === null) continue;
      skips = false;
      if (condition.deref().layerName() !== null) {
        found = true;
        break;
      }
    }
    if (found) this.pushEntry({ kind: CssImportOrderKindTag.Layers, value: { kind: LayersKind.None } }, conditions);
  }

  /**
   * Every visit of a bare "layer" makes a new anonymous layer, also when it
   * is the same rule or its conditions look the same.
   */
  forkConditions(
    this: Pinned<Visitor>,
    conditions: Lasting<ImportConditionsRef[]>,
    sheet: BackRef<Pinned<StyleSheet>, Pinned<StyleSheet>>,
    ruleIndex: usize,
    hasAnonymousLayer: boolean,
  ): Lasting<ImportConditionsRef[]> {
    let appended: ImportConditionsRef = new ImportConditionsRef(sheet, ruleIndex >>> 0, null);
    if (hasAnonymousLayer) {
      this.anonymousLayers = (this.anonymousLayers + 1) >>> 0;
      appended = appended.withAnonymousLayerId(this.anonymousLayers !== 0 ? this.anonymousLayers : null);
    }
    return allocSliceFillWith(conditions.length + 1, i => (i < conditions.length ? conditions[i] : appended));
  }

  /** Returns false if the traversal stopped because the chain is too deep. */
  visitImport(
    this: Pinned<Visitor>,
    importer: Index,
    record: Pinned<ImportRecord>,
    wrappingConditions: Lasting<ImportConditionsRef[]>,
  ): boolean {
    "use inline";
    if (!isSafeToRecurse(this.stackCheck)) {
      this.tooDeep = new CssImportChainTooDeep(importer, record.range, record.kind);
      return false;
    }
    this.visit(record.sourceIndex, wrappingConditions);
    return this.tooDeep === null;
  }

  visit(this: Pinned<Visitor>, sourceIndex: Index, wrappingConditions: Lasting<ImportConditionsRef[]>): void {
    // The CSS specification strangely does not describe what to do when there
    // is a cycle. So we are left with reverse-engineering the behavior from a
    // real browser. Here's what the WebKit code base has to say about this:
    //
    //   "Check for a cycle in our import chain. If we encounter a stylesheet
    //   in our parent chain with the same URL, then just bail."
    //
    // So that's what we do here. See "StyleRuleImport::requestStyleSheet()" in
    // WebKit for more information.
    for (const visitedSourceIndex of vecSlice<Vec<Index>, u32>(this.visited)) {
      if (visitedSourceIndex === sourceIndex) {
        this.pushLayersOfUnloadedImport(wrappingConditions);
        return;
      }
    }
    // An asset, such as "./icon.svg", is not a style sheet.
    const sheet = sourceIndex < this.parseGraph.cssAsts.length ? this.parseGraph.cssAsts.room[sourceIndex] : null;
    const repr = sheet !== null ? BackRef.new(sheet) : null;
    if (repr === null) {
      this.pushLayersOfUnloadedImport(wrappingConditions);
      return;
    }
    this.visited.push(sourceIndex);
    const topLevelRules = repr.get<Pinned<StyleSheet>>().rules;
    // Any pre-import layers come first.
    if (repr.get<Pinned<StyleSheet>>().layersPreImport.length !== 0) {
      // Accumulate imports in depth-first postorder
      // `Index` (= `Index`) and the
      // `Index` carried by `CssImportOrderKind.SourceIndex`
      // are the same underlying index type;
      // both are `#[repr(transparent)]` over `u32`.
      this.pushEntry({ kind: CssImportOrderKindTag.Layers, value: { kind: LayersKind.PreImport, value: repr } }, wrappingConditions);
    }
    // Iterate over the top-level "@import" rules
    const cssRules = topLevelRules.v.all();
    for (let ruleIndex = 0; ruleIndex < cssRules.length; ruleIndex++) {
      const rule = cssRules[ruleIndex];
      if (rule.kind === CssRuleKind.Import) {
        const importRule = rule.value;
        const record = this.allImportRecords[sourceIndex].room[importRule.importRecordIdx];
        const isFollowed = indexIsValid(record.sourceIndex);
        if (!isFollowed && (record.flags & FLAGS_IS_INTERNAL) !== 0) continue;
        // The conditions of this import add to those that wrap this file.
        let conditions: Lasting<ImportConditionsRef[]>;
        if (importRule.hasConditions()) {
          const isAnonymous = importRule.conditions.hasAnonymousLayer();
          conditions = this.forkConditions(wrappingConditions, repr, ruleIndex, isAnonymous);
        } else {
          conditions = wrappingConditions;
        }
        if (isFollowed) {
          if (!this.visitImport(sourceIndex, record, conditions)) return;
        } else {
          this.pushSublayerOfExternalImport(conditions);
          this.pushEntry({ kind: CssImportOrderKindTag.ExternalPath, value: record.path.copy() }, conditions);
          this.hasExternalImport = true;
        }
      }
    }
    // Iterate over the "composes" directives. Note that the order doesn't
    // matter for these because the output order is explicitly undfened
    // in the specification.
    for (const record of this.allImportRecords[sourceIndex].all()) {
      if (
        record.kind === ImportKind.Composes &&
        indexIsValid(record.sourceIndex) &&
        !this.visitImport(sourceIndex, record, wrappingConditions)
      )
        return;
    }
    this.pushEntry({ kind: CssImportOrderKindTag.SourceIndex, value: sourceIndex }, wrappingConditions);
    if (this.visited.length > 0) this.visited.pop();
  }
}

class DuplicateEntry implements Value {
  constructor(
    readonly layers: Lasting<LayerName[]>,
    readonly indices: Pinned<Vec<u32>>,
  ) {}
}

/**
 * Error for an `@import` (or cross-file `composes`) chain that's too deep for
 * the thread's stack.
 */
export class CssImportChainTooDeep implements Value {
  constructor(
    readonly importer: Index,
    readonly range: Range,
    readonly kind: ImportKind,
  ) {}

  addToLog(sources: Lasting<Pinned<Source>[]>, log: Log): void {
    log.addRangeErrorFmt(
      sources[this.importer],
      this.range,
      `Maximum call stack size exceeded while following this "${this.kind === ImportKind.Composes ? "composes" : "@import"}" chain`,
    );
  }
}

function layerListsAreEqual(a: Lasting<LayerName[]>, b: Lasting<LayerName[]>): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  return allFrom(0, count, i => a[i].eql(b[i]));
}

/** Whether two import orders print the same CSS. `CssImportOrder.hash` is not enough to tell. */
export function cssImportOrdersAreEqual(a: Lasting<Pinned<CssImportOrder>[]>, b: Lasting<Pinned<CssImportOrder>[]>): boolean {
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  let found: boolean = true;
  for (let i = 0; i < count; i++) {
    const a2 = a[i];
    const b2 = b[i];
    let conditionsAreEqual = importConditionsAreEqual(a2.conditions, b2.conditions);
    if (conditionsAreEqual) {
      const kind = a2.kind;
      const kind2 = b2.kind;
      if (kind.kind === CssImportOrderKindTag.Layers && kind2.kind === CssImportOrderKindTag.Layers) {
        const a = kind.value;
        const b = kind2.value;
        conditionsAreEqual = layerListsAreEqual(layersNames(a), layersNames(b));
      } else if (kind.kind === CssImportOrderKindTag.ExternalPath && kind2.kind === CssImportOrderKindTag.ExternalPath) {
        const a = kind.value;
        const b = kind2.value;
        conditionsAreEqual = isSame(a.text, b.text);
      } else if (kind.kind === CssImportOrderKindTag.SourceIndex && kind2.kind === CssImportOrderKindTag.SourceIndex) {
        conditionsAreEqual = kind.value === kind2.value;
      } else {
        conditionsAreEqual = false;
      }
    }
    if (!conditionsAreEqual) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * Whether a list of layer names under these conditions prints only "@layer"
 * statements, which may precede an "@import".
 */
function printsAsLayerStatement(noNames: boolean, conditions: Lasting<ImportConditionsRef[]>): boolean {
  if (conditions.length === 0) return true;
  if (conditions.length === 1) {
    const only = conditions[0];
    return noNames && only.deref().layerName() !== null && only.deref().supports === null && only.deref().media.mediaQueries.length === 0;
  }
  return false;
}

/** Whether an earlier entry is the same import under the same conditions. */
function hasEarlierCopy(earlier: Lasting<Pinned<CssImportOrder>[]>, import_: Pinned<CssImportOrder>): boolean {
  return earlier.some(x => cssImportOrdersAreEqual([x], [import_]));
}

/**
 * Whether an external "@import" with no earlier copy can give way to a later one.
 * If its conditions have a layer, something at its place must still declare that
 * layer. A statement ahead of all the hoisted imports can.
 */
function canMaskExternalImport(earlier: Lasting<Pinned<CssImportOrder>[]>, import_: Pinned<CssImportOrder>): boolean {
  const conditions = import_.conditions;
  if (!conditions.some(x => x.deref().layer !== null)) return true;
  return (
    printsAsLayerStatement(true, conditions) &&
    !earlier.some(x => {
      return x.kind.kind === CssImportOrderKindTag.ExternalPath;
    })
  );
}

function importConditionsAreEqual(a: Lasting<ImportConditionsRef[]>, b: Lasting<ImportConditionsRef[]>): boolean {
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  for (let i = 0; i < count; i++) {
    const ai = a[i];
    const bi = b[i];
    if (!ai.isSameLayer(bi) || !ImportConditions.supportsEql(ai.deref(), bi.deref()) || !ai.deref().media.eql(bi.deref().media))
      return false;
  }
  return true;
}

/**
 * Given two "@import" rules for the same source index (an earlier one and a
 * later one), the earlier one is masked by the later one if the later one's
 * condition list is a prefix of the earlier one's condition list.
 *
 * For example:
 *
 *    // entry.css
 *    @import "foo.css" supports(display: flex);
 *    @import "bar.css" supports(display: flex);
 *
 *    // foo.css
 *    @import "lib.css" screen;
 *
 *    // bar.css
 *    @import "lib.css";
 *
 * When we bundle this code we'll get an import order as follows:
 *
 *  1. lib.css [supports(display: flex), screen]
 *  2. foo.css [supports(display: flex)]
 *  3. lib.css [supports(display: flex)]
 *  4. bar.css [supports(display: flex)]
 *  5. entry.css []
 *
 * For "lib.css", the entry with the conditions [supports(display: flex)] should
 * make the entry with the conditions [supports(display: flex), screen] redundant.
 *
 * A "@layer" condition that only the earlier one has means the two apply in
 * different layers, so neither can stand for the other.
 */
function isConditionalImportRedundant(earlier: Lasting<ImportConditionsRef[]>, later: Lasting<ImportConditionsRef[]>): boolean {
  if (later.length > earlier.length) return false;
  const count = Math.min(earlier.length, later.length);
  for (let i = 0; i < count; i++) {
    const a = earlier[i];
    const b = later[i];
    // Only compare "@supports" and "@media" if "@layers" is equal
    if (a.isSameLayer(b)) {
      const sameSupports = ImportConditions.supportsEql(a.deref(), b.deref());
      const sameMedia = a.deref().media.eql(b.deref().media);
      // If the import conditions are exactly equal, then only keep
      // the later one. The earlier one is redundant. Example:
      //
      //   @import "foo.css" layer(abc) supports(display: flex) screen;
      //   @import "foo.css" layer(abc) supports(display: flex) screen;
      //
      // The later one makes the earlier one redundant.
      if (sameSupports && sameMedia) continue;
      // If the media conditions are exactly equal and the later one
      // doesn't have any supports conditions, then the later one will
      // apply in all cases where the earlier one applies. Example:
      //
      //   @import "foo.css" layer(abc) supports(display: flex) screen;
      //   @import "foo.css" layer(abc) screen;
      //
      // The later one makes the earlier one redundant.
      if (sameMedia && b.deref().supports === null) continue;
      // If the supports conditions are exactly equal and the later one
      // doesn't have any media conditions, then the later one will
      // apply in all cases where the earlier one applies. Example:
      //
      //   @import "foo.css" layer(abc) supports(display: flex) screen;
      //   @import "foo.css" layer(abc) supports(display: flex);
      //
      // The later one makes the earlier one redundant.
      if (sameSupports && b.deref().media.mediaQueries.length === 0) continue;
    }
    return false;
  }
  const from = later.length;
  return allFrom(from, earlier.length, i => earlier[i].deref().layer === null);
}

export class ThrownCssImportChainTooDeep {
  constructor(readonly error: CssImportChainTooDeep) {}
}
