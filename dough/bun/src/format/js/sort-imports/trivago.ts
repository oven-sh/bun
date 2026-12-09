"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiBlank, isSame, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { bitOf, int, subarray } from "dough";
import { localeCompare } from "../../../bun-core/string/immutable/icu-collation.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp, usizeCmp } from "../../../common/answers.ts";
import { Attached, type Comment, List, type Model, type Node, NodeKind, SpecifierKind } from "./babel.ts";
import { naturalSort } from "./compare.ts";
import { Piece, PieceKindTag, Printer, Prologue } from "./generator.ts";
import { stableSortBy } from "./index.ts";
import { isUnchanged } from "./layout.ts";
import { slice } from "../../../lint/ast/index.ts";
import type { Minimatch } from "../../../lint/glob.ts";
import { fileName } from "../../../lint/paths.ts";
import type { Regex } from "../../../lint/regex/index.ts";
import type { Span } from "../../../lint/span.ts";
import { isBuiltinModule } from "../../../lint/utils/node.ts";
import { ChunkByMut } from "../../../model/core/slice/iter.ts";

export const THIRD_PARTY_MODULES: Bytes = bytesOf("<THIRD_PARTY_MODULES>");

const BUILTIN_MODULES: Bytes = bytesOf("<BUILTIN_MODULES>");

const THIRD_PARTY_TYPES: Bytes = bytesOf("<THIRD_PARTY_TS_TYPES>");

export const TYPES: Bytes = bytesOf("<TS_TYPES>");

const SEPARATOR: Bytes = bytesOf("<SEPARATOR>");

/** An element of `importOrder`. */
export class Group implements Value {
  constructor(
    readonly text: Bytes,
    readonly regex: Pinned<Regex>,
    /** The first element with the same text. They form one group. */
    readonly sameAs: usize,
  ) {}

  isForTypes(): boolean {
    return startsWith(this.text, TYPES);
  }
}

export const enum ByLength {
  Ascending,
  Descending,
}

export class Exclude implements Value {
  constructor(
    readonly glob: Minimatch,
    readonly hasSlash: boolean,
  ) {}
}

export class Options implements Value {
  constructor(
    /** `importOrder`, with `<THIRD_PARTY_MODULES>` prepended if it's missing. */
    readonly order: Inline<Pinned<Vec<Group>>>,
    readonly isCaseInsensitive: boolean,
    readonly separation: boolean,
    readonly groupNamespaceSpecifiers: boolean,
    readonly sortSpecifiers: boolean,
    readonly sortByLength: ByLength | null,
    readonly sideEffects: boolean,
    readonly attributesKeyword: Bytes,
    readonly exclude: Inline<Pinned<Vec<Exclude>>>,
  ) {}

  indexOf(this: Pinned<Options>, text: Bytes): usize | null {
    "use inline";
    const all = this.order.all();
    return positionFrom(0, all.length, i => isSame(all[i].text, text));
  }

  /** `shouldSkipFile` */
  skips(this: Pinned<Options>, path: Bytes): boolean {
    "use inline";
    const name = fileName(path);
    return this.exclude.all().some(x => x.glob.matches(x.hasSlash ? path : name));
  }

  /** `getImportNodesMatchedGroup` */
  groupOf(this: Pinned<Options>, source: Bytes, isType: boolean): usize {
    const builtin = this.indexOf(BUILTIN_MODULES);
    if (builtin !== null && isBuiltinModule(source)) return builtin;
    let left = this.order.all();
    let found: [usize, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const group = left2[0];
      if (!((isType || !group.isForTypes()) && group.regex.test(source))) continue;
      found = [group.sameAs, group.isForTypes()];
      break;
    }
    const first = found;
    if (first === null) {
      const forTypes = isType ? this.indexOf(THIRD_PARTY_TYPES) : null;
      return forTypes ?? this.indexOf(THIRD_PARTY_MODULES) ?? 0;
    }
    if (isType && !first[1]) {
      let found: [usize, boolean] | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const group = left2[0];
        if (!((isType || !group.isForTypes()) && group.regex.test(source))) continue;
        const sameAs = group.sameAs;
        const isForTypes = group.isForTypes();
        if (isForTypes) {
          found = [sameAs, isForTypes];
          break;
        }
      }
      return (found ?? first)[0];
    }
    return first[0];
  }
}

/** `isSortImportsIgnored` */
function isIgnored(model: Pinned<Model>, comments: List): boolean {
  const all = model.list(comments);
  let found: boolean = false;
  for (const item of all) {
    const value = model.commentValue(item);
    let count = 0;
    for (const item of value) {
      if (!(isAsciiBlank(item) || item === 11)) break;
      count++;
    }
    if (startsWithText(cut(value, count), "sort-imports-ignore")) {
      found = true;
      break;
    }
  }
  return found;
}

/** `getSortedNodesByImportOrder` */
function sortedByImportOrder(model: Pinned<Model>, nodes: Lasting<u32[]>, options: Pinned<Options>, out: Pinned<Vec<Node>>): void {
  const grouped = pinned(new Vec<[usize, u32]>());
  grouped.reserve(nodes.length);
  for (const node of nodes) {
    const declaration = model.declarations.room[node];
    grouped.push([options.groupOf(model.sourceOf(declaration), declaration.isType), node]);
  }
  // `getSortedNodesGroup`, for each group.
  sortSliceByKey<[usize, u32], usize>(grouped.all(), it => it[0], usizeCmp);
  const iterator: Pinned<ChunkByMut<[usize, u32]>> = new ChunkByMut<[usize, u32]>(grouped.all(), (a, b) => a[0] === b[0]);
  for (let group = iterator.next(); group !== null; group = iterator.next()) {
    stableSortBy(group, (a, b) => {
      const modelA = model.declarations.room[a[1]];
      const modelB = model.declarations.room[b[1]];
      let byNamespace: int;
      if (options.groupNamespaceSpecifiers) {
        const specifiersOf = model.specifiersOf(modelB);
        const modelSpecifiersOf = model.specifiersOf(modelA);
        const some = specifiersOf.some(x => model.specifiers.room[x].kind === SpecifierKind.Namespace);
        const modelSpecifiersOfSome = modelSpecifiersOf.some(x => model.specifiers.room[x].kind === SpecifierKind.Namespace);
        byNamespace = bitOf(some) - bitOf(modelSpecifiersOfSome);
      } else {
        byNamespace = 0;
      }
      const aSource = model.sourceOf(modelA);
      const bSource = model.sourceOf(modelB);
      if (byNamespace !== 0) return byNamespace;
      const sortByLength = options.sortByLength;
      if (sortByLength !== null && sortByLength === ByLength.Ascending) {
        const span = modelA.span;
        const x = span !== null ? wtf8LenUtf16(slice(model.file, span)) : 0;
        const modelBSpan = modelB.span;
        const order = orderOf(x, modelBSpan !== null ? wtf8LenUtf16(slice(model.file, modelBSpan)) : 0);
        return order !== 0 ? order : localeCompare(aSource, bSource);
      }
      if (sortByLength !== null && sortByLength === ByLength.Descending) {
        const span = modelB.span;
        const x = span !== null ? wtf8LenUtf16(slice(model.file, span)) : 0;
        const modelASpan = modelA.span;
        const order = orderOf(x, modelASpan !== null ? wtf8LenUtf16(slice(model.file, modelASpan)) : 0);
        return order !== 0 ? order : localeCompare(aSource, bSource);
      }
      return naturalSort(aSource, bSource, options.isCaseInsensitive);
    });
  }
  if (options.sortSpecifiers) {
    const all = grouped.all();
    for (const [, index] of all) sortSpecifiers(model, index, options);
  }
  const hasUserProvidedSeparators = options.indexOf(SEPARATOR) !== null;
  let isSafeToAddNewLine: boolean = false;
  for (const group of options.order.all()) {
    if (options.separation && isSame(group.text, SEPARATOR) && isSafeToAddNewLine) out.push({ kind: NodeKind.NewLine });
    const before = out.length;
    for (const item of grouped.all()) {
      if (item[0] !== group.sameAs) continue;
      out.push({ kind: NodeKind.Import, value: item[1] });
    }
    if (out.length === before) continue;
    isSafeToAddNewLine = true;
    if (options.separation && !hasUserProvidedSeparators) out.push({ kind: NodeKind.NewLine });
  }
}

/** `getSortedImportSpecifiers` */
function sortSpecifiers(model: Pinned<Model>, index: u32, options: Pinned<Options>): void {
  const [start, len] = model.declarations.room[index].specifiers;
  const order = pinned(model.orders.taken());
  const to = (start + len) >>> 0;
  if (start <= to && to <= order.length) {
    const specifiers = subarray(order.room, start, to);
    stableSortBy(specifiers, (a, b) => {
      const modelA = model.specifiers.room[a];
      const modelB = model.specifiers.room[b];
      const x = modelA.kind === modelB.kind;
      if (x) return naturalSort(modelA.local.bytes(), modelB.local.bytes(), options.isCaseInsensitive);
      if (!x && modelA.kind === SpecifierKind.Default) return -1;
      return 1;
    });
  }
  model.orders.become(order);
}

/** `getSortedNodes` */
function sortedNodes(model: Pinned<Model>, options: Pinned<Options>): Vec<Node> {
  const count = model.declarations.length;
  const nodes = pinned(roomy<Node>(count + options.order.length + 1));
  let start: u32 = 0;
  while (start < count) {
    const kind = !options.sideEffects && model.declarations.room[start].specifiers[1] === 0;
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([start, count]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: u32 | null = null;
    for (let item = from; item < end; item++) {
      if ((!options.sideEffects && model.declarations.room[item].specifiers[1] === 0) !== kind) {
        found = item;
        break;
      }
    }
    const end2 = found ?? count;
    if (kind) {
      for (let i = start; i < end2; i++) nodes.push({ kind: NodeKind.Import, value: i });
    } else {
      const chunk = pinned(new Vec<u32>());
      chunk.reserve(Math.max(end2 - start, 0));
      for (let item = start; item < end2; item++) chunk.push(item);
      sortedByImportOrder(model, chunk.all(), options, nodes);
    }
    if (options.separation) nodes.push({ kind: NodeKind.NewLine });
    start = end2;
  }
  if (nodes.length !== 0 && !options.separation) nodes.push({ kind: NodeKind.NewLine });
  // `adjustCommentsOnSortedNodes`
  const firstComments = model.declarations.room[0].comments.leading;
  for (const declaration of model.declarations.all()) {
    declaration.comments = new Attached(declaration.comments.leading, List.default(), List.default());
  }
  model.declarations.room[0].comments = model.declarations.room[0].comments.withLeading(List.default());
  const end = model.list(firstComments).length;
  for (let at = 0; at < end; at++) {
    const comment = model.list(firstComments)[at];
    model.comments.room[comment] = model.comments.room[comment].withHasLoc(false);
  }
  const node = nodes.length > 0 ? nodes.room[0] : null;
  if (node !== null && node.kind === NodeKind.Import) {
    const first = node.value;
    const own = model.declarations.room[first].comments.leading;
    const next = model.concat(firstComments, own);
    model.declarations.room[first].comments = model.declarations.room[first].comments.withLeading(next);
  }
  return nodes.moved();
}

/**
 * The text that the plugin hands to Prettier in place of `model`'s file. Returns `null` if that wouldn't change the
 * formatted output.
 */
export function preprocess(model: Pinned<Model>, options: Pinned<Options>, endOfLine: Bytes): Pinned<Buf> | null {
  if (options.skips(model.file.path)) return null;
  const firstStatement = model.firstStatement;
  if (firstStatement === null) return null;
  const [firstStart, firstComments] = firstStatement;
  if (isIgnored(model, firstComments) || model.declarations.all().some(x => isIgnored(model, x.comments.leading))) return null;
  const all = model.list(firstComments);
  const injectAt = all.length > 0 ? model.comments.room[all[0]].span.start : firstStart;
  const nodes = pinned(sortedNodes(model, options));
  const printer = pinned(Printer.new(model, options.attributesKeyword, endOfLine).generate(Prologue.Omitted, nodes.all()));
  if (printer.hasFailed) return null;
  // `assembleUpdatedCode`
  const declarations = model.declarations.all();
  const removed = pinned(new Vec<Span>());
  for (const declaration of declarations) {
    const span = declaration.span;
    if (span === null) continue;
    removed.push(span);
  }
  for (const declaration of model.declarations.all()) {
    for (const item of model.list(declaration.comments.leading)) removed.push(model.comments.room[item].span);
  }
  sortSliceByKey(removed.all(), span => span.start, u32Cmp);
  const code = printer.code();
  const text = model.text;
  const out = pinned(new Buf(model.restStart + code.length + 64));
  const pieces = pinned(roomy<Piece>(printer.pieces.length));
  const modelComments = model.comments.all();
  const vec = pinned(new Vec<[usize, Comment]>());
  vec.reserve(modelComments.length);
  for (let item = 0; item < modelComments.length; item++) vec.push([item, modelComments[item]]);
  let comments = vec.all();
  let at: u32 = 0;
  let isInjected: boolean = false;
  const keep = (out: Pinned<Buf>, at: u32, to: u32): void => {
    // Appends the text from `at` to `to`, injecting the generated code where it belongs.
    let at2: u32 = at;
    if (!isInjected && injectAt <= to) {
      isInjected = true;
      out.add(cut(text, at2, Math.max(injectAt, at2)));
      at2 = Math.max(injectAt, at2);
      const moved = out.length >>> 0;
      for (const piece of printer.pieces.all()) pieces.push(new Piece(piece.kind, (piece.start + moved) >>> 0, (piece.end + moved) >>> 0));
      out.add(code);
    }
    // The comments that stay.
    for (;;) {
      const left = comments;
      let comment2: [usize, Comment] | null;
      if (left.length > 0 && left[0][1].span.start < to) {
        comments = subarray(left, 1);
        comment2 = left[0];
      } else {
        comment2 = null;
      }
      if (comment2 === null) break;
      const [id, comment] = comment2;
      if (comment.span.start >= Math.max(at2, injectAt)) {
        const start = ((((out.length >>> 0) + comment.span.start) >>> 0) - at2) >>> 0;
        pieces.push(new Piece({ kind: PieceKindTag.Comment, value: id >>> 0 }, start, (start + comment.span.len()) >>> 0));
      }
    }
    out.add(cut(text, at2, to));
  };
  for (const span of removed.all()) {
    if (span.start > at) keep(out, at, span.start);
    at = Math.max(at, span.end);
  }
  const restStart = Math.max(model.restStart, at);
  keep(out, at, restStart);
  const newRestStart = out.length >>> 0;
  if (!printer.hasChangedComment && isUnchanged(model, injectAt, out.bytes(), injectAt, pieces.all(), newRestStart)) return null;
  out.add(cut(text, restStart));
  return out;
}
