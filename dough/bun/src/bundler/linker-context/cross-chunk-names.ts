"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { isAsciiLower } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { Vec, pinned, roomy, sortPart } from "../../../rust/vec.ts";
import { int, u64 } from "dough";
import { charFreqCompile, charFreqInclude } from "../../ast/char-freq.ts";
import { type AstRef, refEql } from "../../ast/index.ts";
import { type ClauseItem, storeRefAsPtr } from "../../ast/nodes.ts";
import type { ExportClause, Import } from "../../ast/s.ts";
import { DataKind, getValueOfData, getValueOfData_2 } from "../../ast/stmt.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { multiArrayListItemsCharFreq, multiArrayListItemsModuleScope } from "../bundled-ast.ts";
import { type Chunk, ChunkRenamerKind, ContentKind, type CrossChunkImportItem, entryPointIsEntryPoint } from "../chunk.ts";
import type { LinkerContext } from "../linker-context.ts";
import { multiArrayListItemsSortedAndFilteredExportAliases } from "../linker-graph.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext3,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxHash_AstRef,
} from "../../collections/zig-hash-map.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { filled64I32 } from "../../common/members.ts";
import { computeInitialReservedNames, computeReservedNamesForScope } from "../../js-printer/renamer.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";

/**
 * The bindings in a deterministic order: chunk by chunk, each chunk's
 * cross-chunk exports in their (stable-ref sorted) clause order.
 */
function crossChunkRefs(chunks: Lasting<Pinned<Chunk>[]>): Vec<AstRef> {
  const refs = pinned(new Vec<u64>());
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind === ContentKind.Javascript) refs.add(content.value.exportsToOtherChunks.getKeys());
  }
  return refs.moved();
}

/**
 * Names no chunk may use for a cross-chunk binding: keywords and the like,
 * every unbound or must-not-be-renamed name in any module scope of the
 * bundle, and the entry points' own export names. A per-chunk renamer only
 * avoids its own chunk's; a bundle-wide name has to avoid all of them.
 */
function reservedNames(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): StringHashMap<u32, Vec<u32>, typeof OfBytes3> {
  const reserved = pinned(computeInitialReservedNames(c.options.outputFormat));
  const scopes = multiArrayListItemsModuleScope(c.graph.ast);
  const exportAliases = multiArrayListItemsSortedAndFilteredExportAliases(c.graph.meta);
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind === ContentKind.Javascript) {
      for (const sourceIndex of content.value.filesInChunkOrder) {
        computeReservedNamesForScope(scopes[sourceIndex], c.graph.symbols, reserved);
      }
    }
    // An entry point's own `export {}` names share its export namespace
    // with the cross-chunk exports it may carry.
    if (entryPointIsEntryPoint(chunk.entryPoint)) {
      for (const alias of exportAliases[int(chunk.entryPoint & 0xffffffffn)].all()) reserved.put<typeof OfBytes3>(alias, 1);
    }
  }
  return reserved.moved();
}

/**
 * Without `--minify-identifiers`: each binding keeps its own name, numbered
 * only against reserved names and the other cross-chunk bindings. Runs
 * before the chunk renamers, which pin these and number the rest around them.
 */
export function assignUnminified(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): void {
  const refs = pinned(crossChunkRefs(chunks));
  if (refs.length === 0) return;
  const used = pinned(reservedNames(c, chunks));
  const buf = pinned(new Buf());
  c.crossChunkNames.reserve(refs.length);
  for (const ref_ of refs.all()) {
    const original = c.graph.symbols.getConst(ref_)!.originalName;
    const base = MutableString.ensureValidIdentifier(original);
    let name = base;
    // `used[base]` remembers the last suffix handed out for `base`, so a
    // run of bindings sharing one name does not re-probe 2, 3, ... each time.
    const last = used.inner.get(base);
    if (last !== null) {
      let tries: u32 = Math.max(last, 1);
      for (;;) {
        tries = (tries + 1) >>> 0;
        buf.length = 0;
        buf.add(base);
        buf.addDigits(tries);
        if (!used.inner.containsKeyBytes(buf.bytes())) break;
      }
      used.put<typeof OfBytes3>(base, tries);
      name = buf.bytes();
    }
    used.put<typeof OfBytes3>(name, 1);
    const name2 = allocSliceCopy2(name);
    c.crossChunkNames.insert(ref_, name2);
    // An importing chunk's renamer looks the binding up by the symbol its links lead to.
    const followed = c.graph.symbols.follow(ref_);
    if (!refEql(followed, ref_)) c.crossChunkNames.insert(followed, name2);
  }
}

/**
 * With `--minify-identifiers`: runs between the chunk renamers' accumulate
 * and finish steps. Sums each binding's use count over every chunk that sees
 * it, hands out the shortest names in that order, and pins them in every
 * chunk's renamer so `finish` names the rest around them.
 */
export function assignMinified(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): void {
  const refs = pinned(crossChunkRefs(chunks));
  if (refs.length === 0) return;
  // Every chunk's renamer already reserved the keywords plus its own module
  // scopes' unbound / pinned names; a bundle-wide name avoids all of them.
  const reserved = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  const exportAliases = multiArrayListItemsSortedAndFilteredExportAliases(c.graph.meta);
  for (const chunk of chunks) {
    const renamer = chunk.renamer;
    if (renamer.kind === ChunkRenamerKind.Minify) {
      const iterator = pinned(renamer.value.reservedNames.inner.iter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const name = next[0];
        reserved.put<typeof OfBytes3>(name, 1);
      }
    }
    if (entryPointIsEntryPoint(chunk.entryPoint)) {
      for (const alias of exportAliases[int(chunk.entryPoint & 0xffffffffn)].all()) reserved.put<typeof OfBytes3>(alias, 1);
    }
  }
  // (total count, first-seen order) per binding; most used first. Each
  // chunk contributes the count of the bindings it declares or imports.
  const indexOf2 = pinned(HashMap.default2<AstRef, u32, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3));
  const order = pinned(roomy<[u32, u32, u64, boolean]>(refs.length));
  const all = refs.all();
  for (let i = 0; i < all.length; i++) {
    const ref_ = all[i];
    const capital = c.graph.symbols.getConst(ref_)!.mustStartWithCapitalLetterForJsx();
    indexOf2.insert_2(ref_, i >>> 0, autoHashContextCtxEql_AstRef);
    order.push([0, i >>> 0, ref_, capital]);
  }
  for (const chunk of chunks) {
    const content = chunk.content;
    const renamer = chunk.renamer;
    if (!(content.kind === ContentKind.Javascript && renamer.kind === ChunkRenamerKind.Minify)) continue;
    const js = content.value;
    const r = renamer.value;
    const keys = js.exportsToOtherChunks.getKeys();
    const values = js.importsFromOtherChunks.getValues<
      Pinned<Vec<CrossChunkImportItem>>,
      Vec<Pinned<Vec<CrossChunkImportItem>>>,
      Pinned<Vec<CrossChunkImportItem>>
    >();
    for (const ref_ of keys) {
      const i = indexOf2.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
      const count = r.topLevelCount(c.graph.symbols, ref_);
      if (i !== null && count !== null)
        order.room[i] = [saturatingAddU32(order.room[i][0], count), order.room[i][1], order.room[i][2], order.room[i][3]];
    }
    for (const part of values) {
      for (const item of part.all()) {
        const ref_ = item.ref;
        const i = indexOf2.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
        const count = r.topLevelCount(c.graph.symbols, ref_);
        if (i !== null && count !== null)
          order.room[i] = [saturatingAddU32(order.room[i][0], count), order.room[i][1], order.room[i][2], order.room[i][3]];
      }
    }
  }
  sortPart(order.room, 0, order.length, (x, y) => {
    const x2 = y[0];
    const [x3, x4] = x;
    const x5 = y[1];
    const order2 = orderOf(x2, x3);
    return order2 !== 0 ? order2 : orderOf(x4, x5);
  });
  // One name sequence for the bundle, tuned to its overall character mix.
  const freq = filled64I32(0);
  const charFreqs = multiArrayListItemsCharFreq(c.graph.ast);
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind === ContentKind.Javascript) {
      for (const sourceIndex of content.value.filesInChunkOrder) {
        const charFreq = charFreqs[sourceIndex];
        if (charFreq !== null) charFreqInclude(freq, charFreq);
      }
    }
  }
  const minifier = charFreqCompile(freq);
  const name = pinned(new Buf(16));
  let next: int = 0;
  c.crossChunkNames.reserve(refs.length);
  const orderAll = order.all();
  for (const [, , ref_, capital] of orderAll) {
    for (;;) {
      minifier.numberToMinifiedName(name, next);
      next++;
      if (reserved.inner.containsKeyBytes(name.bytes()) || (capital && isAsciiLower(name.room[0]))) continue;
      break;
    }
    c.crossChunkNames.insert(ref_, allocSliceCopy2(name.bytes()));
  }
  // Pin in every chunk that declares or imports the binding.
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind !== ContentKind.Javascript) continue;
    const js = content.value;
    const renamer = chunk.renamer;
    if (renamer.kind !== ChunkRenamerKind.Minify) continue;
    const r = renamer.value;
    for (const ref_ of js.exportsToOtherChunks.getKeys()) {
      r.pin(c.graph.symbols, ref_, c.crossChunkNames.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef)!);
    }
    for (const items of js.importsFromOtherChunks.getValues<
      Pinned<Vec<CrossChunkImportItem>>,
      Vec<Pinned<Vec<CrossChunkImportItem>>>,
      Pinned<Vec<CrossChunkImportItem>>
    >()) {
      for (const item of items.all()) {
        r.pin(c.graph.symbols, item.ref, c.crossChunkNames.get(item.ref, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef)!);
      }
    }
  }
}

/** Writes the names into the cross-chunk `export {}` / `import {}` clause items. */
export function applyToClauses(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): void {
  if (c.crossChunkNames.isEmpty()) return;
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind !== ContentKind.Javascript) continue;
    const js = content.value;
    const all = js.crossChunkSuffixStmts.all();
    const stmts = js.crossChunkPrefixStmts.all();
    for (let i = 0; i < all.length; i++) {
      const data = all[i].data;
      let items: Lasting<Pinned<ClauseItem>[]>;
      if (data.kind === DataKind.SExportClause) items = storeRefAsPtr<Pinned<ExportClause>>(getValueOfData(all[i].data))!.items;
      else if (data.kind === DataKind.SImport) items = storeRefAsPtr<Pinned<Import>>(getValueOfData_2(all[i].data))!.items;
      else continue;
      for (const item of items) {
        item.alias = c.crossChunkNames.get(item.name.ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef)!;
      }
    }
    for (let i = 0; i < stmts.length; i++) {
      const data = stmts[i].data;
      let items: Lasting<Pinned<ClauseItem>[]>;
      if (data.kind === DataKind.SExportClause) items = storeRefAsPtr<Pinned<ExportClause>>(getValueOfData(stmts[i].data))!.items;
      else if (data.kind === DataKind.SImport) items = storeRefAsPtr<Pinned<Import>>(getValueOfData_2(stmts[i].data))!.items;
      else continue;
      for (const item of items) {
        item.alias = c.crossChunkNames.get(item.name.ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef)!;
      }
    }
  }
}
