"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, filled, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, int, letters, subarray } from "dough";
import { localeCompareNumericBase } from "../../../bun-core/string/immutable/icu-collation.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp, usizeCmp } from "../../../common/answers.ts";
import {
  Attached,
  type Comment,
  Declaration,
  Lines,
  type List,
  type Model,
  type Node,
  NodeKind,
  SpecifierKind,
  Which,
  equalsNode,
} from "./babel.ts";
import { naturalSortCaseSensitive } from "./compare.ts";
import { Piece, PieceKindTag, Printer, Prologue } from "./generator.ts";
import { stableSortBy } from "./index.ts";
import { isUnchanged } from "./layout.ts";
import type { Regex } from "../../../lint/regex/index.ts";
import type { Span } from "../../../lint/span.ts";
import { isBuiltinModule } from "../../../lint/utils/node.ts";
import { ChunkByMut } from "../../../model/core/slice/iter.ts";

const COMMENT_REGISTRY_TABLE: Lasting<Which[]> = [Which.Inner, Which.Trailing, Which.Leading];

const PREPROCESS_TABLE: Lasting<Which[]> = [Which.Leading, Which.Inner, Which.Trailing];

function equalsOwner(owner: Owner, owner2: Owner): boolean {
  switch (owner.kind) {
    case OwnerKind.Declaration:
      return owner2.kind === OwnerKind.Declaration && owner.value === owner2.value;
    case OwnerKind.Specifier:
      return owner2.kind === OwnerKind.Specifier && owner.value === owner2.value;
  }
}

export const THIRD_PARTY_MODULES: Bytes = bytesOf("<THIRD_PARTY_MODULES>");

export const BUILTIN_MODULES: Bytes = bytesOf("<BUILTIN_MODULES>");

export const TYPES: Bytes = bytesOf("<TYPES>");

export const enum MatcherKind {
  /** `""`: an empty line. */
  Separator,
  ThirdParty,
  Builtin,
  /** Exactly `<TYPES>`. */
  Types,
  /** `isForTypes` means it contains `<TYPES>`. */
  Regex,
}
export type Matcher =
  | { readonly kind: MatcherKind.Separator }
  | { readonly kind: MatcherKind.ThirdParty }
  | { readonly kind: MatcherKind.Builtin }
  | { readonly kind: MatcherKind.Types }
  | { readonly kind: MatcherKind.Regex; readonly regex: Pinned<Regex>; readonly isForTypes: boolean };

/** An element of `importOrder`. */
export class Group implements Value {
  constructor(
    readonly matcher: Matcher,
    /** The first element with the same text. They form one group. */
    readonly sameAs: usize,
  ) {}
}

export class Options implements Value {
  constructor(
    /** `importOrder`, normalized. */
    readonly order: Pinned<Vec<Group>>,
    readonly combineTypeAndValueImports: boolean,
    readonly isCaseSensitive: boolean,
    readonly safeSideEffects: Pinned<Vec<Pinned<Regex>>>,
  ) {}

  hasSeparators(): boolean {
    "use inline";
    return this.order.all().some(x => {
      return x.matcher.kind === MatcherKind.Separator;
    });
  }

  hasTypes(): boolean {
    "use inline";
    return this.order.all().some(x => {
      const matcher = x.matcher;
      return matcher.kind === MatcherKind.Types || (matcher.kind === MatcherKind.Regex && matcher.isForTypes);
    });
  }

  compare(a: Bytes, b: Bytes): int {
    if (this.isCaseSensitive) return naturalSortCaseSensitive(a, b);
    return localeCompareNumericBase(a, b);
  }

  /** `getImportNodesMatchedGroup`. Returns `null` if no group matches, which is an error. */
  groupOf(source: Bytes, isType: boolean): usize | null {
    const hasTypes = this.hasTypes();
    for (const group of this.order.all()) {
      const matcher = group.matcher;
      let isMatched: boolean;
      switch (matcher.kind) {
        case MatcherKind.Separator:
        case MatcherKind.ThirdParty:
        case MatcherKind.Types:
          isMatched = false;
          break;
        case MatcherKind.Builtin:
          isMatched = !(hasTypes && isType) && isBuiltinModule(source);
          break;
        case MatcherKind.Regex:
          if (matcher.isForTypes) {
            const regex = matcher.regex;
            isMatched = isType && regex.test(source);
            break;
          }
          if (!(matcher.isForTypes as boolean)) {
            const regex = matcher.regex;
            isMatched = !(hasTypes && isType) && regex.test(source);
            break;
          }
          unreachable();
      }
      if (isMatched) return group.sameAs;
    }
    const groups = this.order.all();
    let found: usize | null = null;
    let count = 0;
    for (const group of groups) {
      const x = hasTypes && isType;
      let holds: boolean;
      if (x) {
        if (group.matcher.kind === MatcherKind.Types) holds = true;
        else holds = false;
      } else {
        if (group.matcher.kind === MatcherKind.ThirdParty) holds = true;
        else holds = false;
      }
      if (holds) {
        found = count;
        break;
      }
      count++;
    }
    return found;
  }
}

/** `hasIgnoreNextNode` */
function hasIgnoreNextNode(model: Pinned<Model>, comments: Lasting<u32[]>): boolean {
  "use inline";
  return comments.some(x => isText(trimJsWhitespace(model.commentValue(x)), "prettier-ignore"));
}

function hasKind(model: Pinned<Model>, declaration: Pinned<Declaration>, kind: SpecifierKind): boolean {
  return model.specifiersOf(declaration).some(x => model.specifiers.room[x].kind === kind);
}

/** `mergeNodes`. Returns true if `forget` was merged into `keep`. */
function mergeNodes(model: Pinned<Model>, keep: u32, forget: u32): boolean {
  const kept = pinned(model.declarations.room[keep].copy());
  const forgotten = pinned(model.declarations.room[forget].copy());
  // `mergeIsSafe`
  const all: Lasting<Pinned<Declaration>[]> = [kept, forgotten];
  if (all.some(x => hasKind(model, x, SpecifierKind.Namespace))) return false;
  const declarations: Lasting<Pinned<Declaration>[]> = [kept, forgotten];
  if (declarations.every(x => hasKind(model, x, SpecifierKind.Default))) return false;
  const declarations2: Lasting<Pinned<Declaration>[]> = [kept, forgotten];
  if (declarations2.some(x => x.isType && hasKind(model, x, SpecifierKind.Default))) return false;
  // `convertTypeImportToValueImport`
  if (kept.isType !== forgotten.isType) {
    const converted = kept.isType ? keep : forget;
    model.declarations.room[converted].isType = false;
    const [start, len] = model.declarations.room[converted].specifiers;
    const end = (start + len) >>> 0;
    for (let at = start; at < end; at++) {
      const modelAt = model.orders.room[at];
      const specifier = model.specifiers.room[modelAt];
      specifier.isType ||= specifier.kind === SpecifierKind.Named;
    }
  }
  const vec = pinned(new Vec<u32>());
  for (const part of [kept, forgotten] as const) {
    for (const item of model.specifiersOf(part)) vec.push(item);
  }
  const specifiers = model.newSpecifiers(vec);
  const comments = new Attached(
    model.concat(kept.comments.leading, forgotten.comments.leading),
    model.concat(kept.comments.inner, forgotten.comments.inner),
    model.concat(kept.comments.trailing, forgotten.comments.trailing),
  );
  const modelKept = model.declarations.room[keep];
  modelKept.specifiers = specifiers;
  modelKept.comments = comments;
  return true;
}

/** `mergeNodesWithMatchingImportFlavors` */
function mergeNodesWithMatchingImportFlavors(model: Pinned<Model>, nodes: Pinned<Vec<u32>>, options: Options): void {
  const textStart = model.textStart();
  const deleted = pinned(new Vec<u32>());
  // For each source, the node that others are merged into.
  const context = pinned(new Vec<u32>());
  const all: Lasting<boolean[]> = [false, true];
  for (const isType of all) {
    if (!options.combineTypeAndValueImports) context.length = 0;
    for (const node of nodes.all()) {
      const declaration = pinned(model.declarations.room[node].copy());
      // `getImportFlavorOfNode`
      if (
        hasIgnoreNextNode(model, model.list(declaration.comments.leading)) ||
        declaration.specifiers[1] === 0 ||
        declaration.isType !== isType ||
        deleted.all().includes(node)
      )
        continue;
      const source = model.sourceOf(declaration);
      const all = context.all();
      const at = positionFrom(0, all.length, i => {
        return isSame(model.sourceOf(model.declarations.room[all[i]]), source);
      });
      if (at === null) {
        context.push(node);
        continue;
      }
      const existing = context.room[at];
      const span = model.declarations.room[existing].span;
      let holds: boolean = (span !== null ? (span.start - textStart) >>> 0 : 0) !== 0;
      if (holds) {
        const span = model.declarations.room[node].span;
        holds = (span !== null ? (span.start - textStart) >>> 0 : 0) !== 0;
      }
      let holds2 = holds;
      if (holds2) {
        const span = model.declarations.room[existing].span;
        const modelSpan = model.declarations.room[node].span;
        holds2 = (span !== null ? (span.start - textStart) >>> 0 : 0) > (modelSpan !== null ? (modelSpan.start - textStart) >>> 0 : 0);
      }
      if (holds2) {
        if (mergeNodes(model, node, existing)) {
          deleted.push(existing);
          context.room[at] = node;
        }
      } else if (mergeNodes(model, existing, node)) {
        deleted.push(node);
      }
    }
  }
  nodes.retain(node => !deleted.all().includes(node));
}

/** `explodeTypeAndValueSpecifiers` */
function explodeTypeAndValueSpecifiers(model: Pinned<Model>, nodes: Pinned<Vec<u32>>): void {
  const exploded = pinned(roomy<u32>(nodes.length));
  for (const node of nodes.all()) {
    const declaration = pinned(model.declarations.room[node].copy());
    const specifiers = model.specifiersOf(declaration);
    const types = pinned(new Vec<u32>());
    for (const specifier of specifiers) {
      if (!(model.specifiers.room[specifier].kind === SpecifierKind.Named && model.specifiers.room[specifier].isType)) continue;
      types.push(specifier);
    }
    if (declaration.isType || specifiers.length <= 1 || types.length === 0 || types.length === specifiers.length) {
      exploded.push(node);
      continue;
    }
    const values = pinned(new Vec<u32>());
    for (const specifier of specifiers) {
      if (!!(model.specifiers.room[specifier].kind === SpecifierKind.Named && model.specifiers.room[specifier].isType)) continue;
      values.push(specifier);
    }
    const all: Lasting<[boolean, Pinned<Vec<u32>>][]> = [
      [false, values],
      [true, types],
    ];
    for (const [isType, specifiers] of all) {
      for (const specifier of specifiers.all()) model.specifiers.room[specifier].isType = false;
      exploded.push(model.declarations.length);
      const modelSpecifiers = model.newSpecifiers(specifiers);
      model.declarations.push(
        new Declaration(
          declaration.import_,
          /* span */ null,
          /* lines */ null,
          isType,
          modelSpecifiers,
          declaration.source,
          /* hasAttributes */ false,
          /* comments */ Attached.default(),
        ),
      );
    }
  }
  nodes.become(exploded);
}

/** `getSortedImportSpecifiers` */
function sortSpecifiers(model: Pinned<Model>, index: u32, options: Options): void {
  const [start, len] = model.declarations.room[index].specifiers;
  const orders = pinned(model.orders.taken());
  const to = (start + len) >>> 0;
  if (start <= to && to <= orders.length) {
    const specifiers = subarray(orders.room, start, to);
    stableSortBy(specifiers, (a, b) => {
      const modelA = model.specifiers.room[a];
      const modelB = model.specifiers.room[b];
      if (modelA.kind !== modelB.kind) {
        if (modelA.kind === SpecifierKind.Default) return -1;
        return 1;
      }
      const x = modelA.isType === modelB.isType;
      if (x) return options.compare(modelA.local.bytes(), modelB.local.bytes());
      if (!x && modelA.isType) return 1;
      return -1;
    });
  }
  model.orders.become(orders);
}

/** `getSortedNodesByImportOrder`. Returns `null` if an import doesn't belong to any group. */
function sortedByImportOrder(model: Pinned<Model>, nodes: Lasting<u32[]>, options: Options, out: Pinned<Vec<Node>>): true | null {
  const grouped = pinned(roomy<[usize, u32]>(nodes.length));
  for (const index of nodes) {
    const declaration = model.declarations.room[index];
    const groupOf = options.groupOf(model.sourceOf(declaration), declaration.isType);
    if (groupOf === null) return null;
    grouped.push([groupOf, index]);
  }
  sortSliceByKey<[usize, u32], usize>(grouped.all(), it => it[0], usizeCmp);
  const iterator: Pinned<ChunkByMut<[usize, u32]>> = new ChunkByMut<[usize, u32]>(grouped.all(), (a, b) => a[0] === b[0]);
  for (let group = iterator.next(); group !== null; group = iterator.next()) {
    stableSortBy(group, (a, b) =>
      options.compare(model.sourceOf(model.declarations.room[a[1]]), model.sourceOf(model.declarations.room[b[1]])),
    );
  }
  const all = grouped.all();
  for (const [, index] of all) sortSpecifiers(model, index, options);
  const start = out.length;
  for (const group of options.order.all()) {
    const matcher = group.matcher;
    if (!(
      matcher.kind === MatcherKind.Separator &&
      (out.length === start || (out.length > 0 && out.room[out.length - 1].kind === NodeKind.NewLine))
    )) {
      if (matcher.kind === MatcherKind.Separator) {
        out.push({ kind: NodeKind.NewLine });
      } else {
        for (const item of grouped.all()) {
          if (item[0] !== group.sameAs) continue;
          out.push({ kind: NodeKind.Import, value: item[1] });
        }
      }
    }
  }
  return true;
}

const enum OwnerKind {
  Declaration,
  Specifier,
}
type Owner = { readonly kind: OwnerKind.Declaration; readonly value: u32 } | { readonly kind: OwnerKind.Specifier; readonly value: u32 };

/** `CommentEntry` */
class Entry implements Value {
  constructor(
    readonly owner: Owner,
    readonly comment: u32,
    readonly association: Which,
    readonly needsTopOfFileOwner: boolean,
    readonly needsLastSpecifierOwner: boolean,
    readonly processingPriority: u32,
  ) {}
}

class Registry implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Entry>>>,
    readonly isRegistered: Inline<Pinned<Vec<boolean>>>,
    readonly deferred: Inline<Pinned<Vec<Entry>>>,
  ) {}

  set(this: Pinned<Registry>, entry: Entry): void {
    "use inline";
    this.isRegistered.room[entry.comment] = true;
    this.entries.push(entry);
  }

  /** `attachCommentsToRegistryMap` */
  attach(this: Pinned<Registry>, model: Pinned<Model>, which: Which, comments: List, owner: Owner): void {
    const ownerLines =
      owner.kind === OwnerKind.Declaration
        ? model.declarations.room[owner.value].lines
        : model.lines({ kind: NodeKind.Specifier, value: owner.value });
    const isSpecifier = owner.kind === OwnerKind.Specifier;
    let counter: u32 = 0;
    for (const id of model.list(comments)) {
      if (this.isRegistered.room[id]) continue;
      const comment = model.comments.room[id];
      const entry: Entry = new Entry(
        owner,
        /* comment */ id,
        /* association */ which,
        /* needsTopOfFileOwner */ false,
        /* needsLastSpecifierOwner */ false,
        /* processingPriority */ counter,
      );
      counter = (counter + 1) >>> 0;
      switch (which) {
        case Which.Inner:
          this.set(entry);
          break;
        case Which.Trailing:
          if (ownerLines !== null && ownerLines.start === comment.startLine) {
            this.set(entry);
            break;
          }
          if (isSpecifier) {
            this.deferred.push(
              new Entry(
                entry.owner,
                entry.comment,
                entry.association,
                entry.needsTopOfFileOwner,
                /* needsLastSpecifierOwner */ true,
                (entry.processingPriority + 30000) >>> 0,
              ),
            );
            break;
          }
          break;
        default:
          if (
            equalsOwner(owner, { kind: OwnerKind.Declaration, value: 0 }) &&
            comment.endLine < (ownerLines !== null ? ownerLines.start : 0)
          ) {
            this.deferred.push(
              new Entry(
                entry.owner,
                entry.comment,
                /* association */ Which.Trailing,
                /* needsTopOfFileOwner */ true,
                entry.needsLastSpecifierOwner,
                (entry.processingPriority + 20000) >>> 0,
              ),
            );
            break;
          }
          if (isSpecifier) {
            this.deferred.push(
              new Entry(
                entry.owner,
                entry.comment,
                entry.association,
                entry.needsTopOfFileOwner,
                entry.needsLastSpecifierOwner,
                (entry.processingPriority + 10000) >>> 0,
              ),
            );
            break;
          }
          this.set(entry);
          break;
      }
    }
  }
}

/** `getCommentRegistryFromImportDeclarations` */
function commentRegistry(model: Pinned<Model>, output: Lasting<u32[]>): Vec<Entry> {
  const registry = pinned(new Registry(new Vec<Entry>(), vecOf(filled(model.comments.length, false)), new Vec<Entry>()));
  for (const which of COMMENT_REGISTRY_TABLE) {
    for (const index of output) {
      const declaration = model.declarations.room[index];
      registry.attach(model, which, declaration.comments.get(which), { kind: OwnerKind.Declaration, value: index });
      for (const specifier of model.specifiersOf(declaration)) {
        registry.attach(model, which, model.specifiers.room[specifier].comments.get(which), {
          kind: OwnerKind.Specifier,
          value: specifier,
        });
      }
    }
  }
  const deferred = pinned(registry.deferred.taken());
  sortSliceByKey(deferred.all(), entry => entry.processingPriority, u32Cmp);
  // The first specifier on a line.
  for (const entry of deferred.all()) {
    if (registry.isRegistered.room[entry.comment]) continue;
    if (entry.owner.kind !== OwnerKind.Specifier) {
      registry.set(entry);
      continue;
    }
    const line = model.comments.room[entry.comment].startLine;
    let found: u32 | null = null;
    outer2: for (const part of output) {
      for (const item of model.specifiersOf(model.declarations.room[part])) {
        const lines = model.lines({ kind: NodeKind.Specifier, value: item });
        if (lines !== null && lines.start === line) {
          found = item;
          break outer2;
        }
      }
    }
    const owner: Owner = found !== null ? { kind: OwnerKind.Specifier, value: found } : entry.owner;
    registry.set(
      new Entry(
        owner,
        entry.comment,
        entry.association === Which.Leading && !equalsOwner(owner, entry.owner) ? Which.Trailing : entry.association,
        entry.needsTopOfFileOwner,
        entry.needsLastSpecifierOwner,
        entry.processingPriority,
      ),
    );
  }
  sortSliceByKey(registry.entries.all(), entry => entry.processingPriority, u32Cmp);
  return registry.entries.moved();
}

/** `attachCommentsToOutputNodes` */
function attachCommentsToOutputNodes(
  model: Pinned<Model>,
  entries: Lasting<Entry[]>,
  nodes: Pinned<Vec<Node>>,
  providesGap: boolean,
): void {
  if (nodes.length === 0) return;
  const newFirstImport = nodes.room[0];
  let hasPatched: boolean = false;
  const topOfFileComments = pinned(new Vec<u32>());
  for (const entry of entries) {
    if (entry.needsTopOfFileOwner) {
      // `ensureEmptyStatementAtFront`
      if (!(nodes.length > 0 && nodes.room[0].kind === NodeKind.Empty)) nodes.insert(0, { kind: NodeKind.Empty });
      if (!hasPatched) {
        patchNewFirstImportLocation(model, newFirstImport);
        hasPatched = true;
      }
      topOfFileComments.push(entry.comment);
    }
    const entryOwner = entry.owner;
    let node: Node;
    if (entry.needsTopOfFileOwner) {
      node = { kind: NodeKind.Empty };
    } else if (entryOwner.kind === OwnerKind.Declaration) {
      const index = entryOwner.value;
      node = { kind: NodeKind.Import, value: index };
    } else {
      if (entryOwner.kind !== OwnerKind.Specifier) unreachable();
      const index = entryOwner.value;
      node = { kind: NodeKind.Specifier, value: index };
    }
    let owner: Node = node;
    const owner2 = entry.owner;
    if (entry.needsLastSpecifierOwner && owner2.kind === OwnerKind.Specifier) {
      const specifier = owner2.value;
      const all = nodes.all();
      let parent: Pinned<Declaration> | null = null;
      for (const item of all) {
        const declaration =
          item.kind === NodeKind.Import
            ? model.specifiersOf(model.declarations.room[item.value]).includes(specifier)
              ? model.declarations.room[item.value]
              : null
            : null;
        if (declaration !== null) {
          parent = declaration;
          break;
        }
      }
      if (parent === null) continue;
      const specifiersOf = model.specifiersOf(parent);
      const last: u32 | null = specifiersOf.length > 0 ? specifiersOf[specifiersOf.length - 1] : null;
      if (last === null) continue;
      owner = { kind: NodeKind.Specifier, value: last } as Node;
      const lines = model.lines(owner);
      const at = entry.comment;
      model.comments.room[at] = model.comments.room[at].withStartLine(((lines !== null ? lines.end : 0) + 1) | 0);
    }
    if (equalsNode(owner, newFirstImport) && entry.association !== Which.Leading && !entry.needsLastSpecifierOwner) {
      const lines = model.lines(owner);
      if (lines !== null) {
        const at = entry.comment;
        model.comments.room[at] = model.comments.room[at].withStartLine(lines.start);
      }
    }
    const one = model.newListU32([entry.comment]);
    model.attach(owner, entry.association, one);
  }
  if (providesGap && hasPatched && !hasIgnoreNextNode(model, topOfFileComments.all()) && newFirstImport.kind === NodeKind.Import) {
    const index = newFirstImport.value;
    const lines = model.declarations.room[index].lines;
    if (lines !== null) {
      model.declarations.room[index].lines = model.declarations.room[index].lines!.withStart(
        (model.declarations.room[index].lines!.start + 1) | 0,
      );
    }
  }
}

/** `patchNewFirstImportLocationOnlyOnce` */
function patchNewFirstImportLocation(model: Pinned<Model>, newFirstImport: Node): void {
  if (newFirstImport.kind !== NodeKind.Import) return;
  const index = newFirstImport.value;
  const first = model.declarations.room[0].lines;
  const original = model.declarations.room[index].lines;
  if (!(first !== null && original !== null)) return;
  // `getHeightOfLeadingComments`
  const comments = model.declarations.room[index].comments;
  const all = model.list(comments.leading);
  const height = all.length > 0 ? Math.max((original.start - model.comments.room[all[0]].startLine) | 0, 0) : 0;
  const patched = new Lines((first.start + height) | 0, (first.end + height) | 0);
  model.declarations.room[index].lines = patched;
  const moved = (original.start - patched.start) | 0;
  for (const which of COMMENT_REGISTRY_TABLE) {
    const end = model.list(comments.get(which)).length;
    for (let at = 0; at < end; at++) {
      const comment = model.list(comments.get(which))[at];
      model.comments.room[comment] = model.comments.room[comment].withStartLine((model.comments.room[comment].startLine - moved) | 0);
      model.comments.room[comment] = model.comments.room[comment].withEndLine((model.comments.room[comment].endLine - moved) | 0);
    }
  }
}

/** `getSortedNodes`. Returns `null` if an import doesn't belong to any group. */
function sortedNodes(model: Pinned<Model>, options: Options): Pinned<Vec<Node>> | null {
  const count = model.declarations.length;
  const nodes = pinned(roomy<Node>(count + options.order.length + 2));
  let start: u32 = 0;
  while (start < count) {
    const declaration = model.declarations.room[start];
    const kind =
      hasIgnoreNextNode(model, model.list(declaration.comments.leading)) ||
      (declaration.specifiers[1] === 0 && !options.safeSideEffects.all().some(x => x.test(model.sourceOf(declaration))));
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([start, count]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: u32 | null = null;
    for (let item = from; item < end; item++) {
      // `getChunkTypeOfNode`
      const declaration = model.declarations.room[item];
      const holds =
        hasIgnoreNextNode(model, model.list(declaration.comments.leading)) ||
        (declaration.specifiers[1] === 0 && !options.safeSideEffects.all().some(x => x.test(model.sourceOf(declaration))));
      if (holds !== kind) {
        found = item;
        break;
      }
    }
    const end2 = found ?? count;
    if (kind) {
      const hasSeparators = options.hasSeparators();
      if (hasSeparators && model.declarations.room[start].comments.leading.isEmpty()) nodes.push({ kind: NodeKind.NewLine });
      for (let i = start; i < end2; i++) nodes.push({ kind: NodeKind.Import, value: i });
      if (hasSeparators) nodes.push({ kind: NodeKind.NewLine });
    } else {
      const chunk = pinned(new Vec<u32>());
      chunk.reserve(Math.max(end2 - start, 0));
      for (let item = start; item < end2; item++) chunk.push(item);
      mergeNodesWithMatchingImportFlavors(model, chunk, options);
      if (options.hasTypes()) explodeTypeAndValueSpecifiers(model, chunk);
      if (sortedByImportOrder(model, chunk.all(), options, nodes) === null) return null;
    }
    start = end2;
  }
  nodes.push({ kind: NodeKind.NewLine });
  // `adjustCommentsOnSortedNodes`
  const all = nodes.all();
  const output = pinned(new Vec<u32>());
  for (const item of all) {
    const x = item.kind === NodeKind.Import ? item.value : null;
    if (x === null) continue;
    output.push(x);
  }
  if (model.comments.length === 0 || output.length === 0) return nodes;
  const entries = pinned(commentRegistry(model, output.all()));
  for (const index of output.all()) {
    model.declarations.room[index].comments = Attached.default();
    const [start, len] = model.declarations.room[index].specifiers;
    const end = (start + len) >>> 0;
    for (let at = start; at < end; at++) model.specifiers.room[model.orders.room[at]].comments = Attached.default();
  }
  const group = options.order.length > 0 ? options.order.room[0] : null;
  const providesGap = group !== null && group.matcher.kind === MatcherKind.Separator;
  attachCommentsToOutputNodes(model, entries.all(), nodes, providesGap);
  return nodes;
}

/**
 * The text that the plugin hands to Prettier in place of `model`'s file. Returns `null` if that wouldn't change the
 * formatted output.
 */
export function preprocess(model: Pinned<Model>, options: Options, endOfLine: Bytes): Pinned<Buf> | null {
  const originalCount = model.declarations.length;
  const nodes = sortedNodes(model, options);
  if (nodes === null) return null;
  // `getCodeFromAst`
  const removed = pinned(new Vec<Span>());
  for (let i = 0; i < originalCount; i++) {
    const span = model.declarations.room[i].span;
    if (span === null) continue;
    removed.push(span);
  }
  const removeComments = (attached: Attached): void => {
    for (const which of PREPROCESS_TABLE) {
      for (const item of model.list(attached.get(which))) removed.push(model.comments.room[item].span);
    }
  };
  for (const node of nodes.all()) {
    if (node.kind === NodeKind.Import) {
      const index = node.value;
      const declaration = model.declarations.room[index];
      removeComments(declaration.comments);
      for (const item of model.specifiersOf(declaration)) removeComments(model.specifiers.room[item].comments);
    } else if (node.kind === NodeKind.Empty) {
      removeComments(model.empty);
    }
  }
  for (const directive of model.directives.all()) removeComments(directive.comments);
  const interpreter = model.interpreter;
  const spans: Lasting<[Span, Attached][]> = interpreter !== null ? [interpreter] : [];
  for (const span of spans) removeComments(span[1]);
  for (const directive of model.directives.all()) removed.push(directive.span);
  const modelInterpreter = model.interpreter;
  const spans2: Lasting<[Span, Attached][]> = modelInterpreter !== null ? [modelInterpreter] : [];
  for (const item of spans2) removed.push(item[0]);
  sortSliceByKey(removed.all(), span => span.start, u32Cmp);
  const printer = pinned(Printer.new(model, letters("with"), endOfLine).generate(Prologue.Included, nodes.all()));
  if (printer.hasFailed) return null;
  // `removeNodesFromOriginalCode`, and `trim`
  const from = model.textStart();
  const text = model.text;
  const out = pinned(new Buf(model.restStart + printer.code().length + 64));
  out.add(cut(text, 0, from));
  const moved = out.length >>> 0;
  const pieces = mappedList<Piece, Piece>(
    printer.pieces.all(),
    item => new Piece(item.kind, (item.start + moved) >>> 0, (item.end + moved) >>> 0),
  );
  out.add(printer.code());
  const headerEnd = out.length;
  const modelComments = model.comments.all();
  const vec = pinned(new Vec<[usize, Comment]>());
  vec.reserve(modelComments.length);
  for (let item = 0; item < modelComments.length; item++) vec.push([item, modelComments[item]]);
  let comments = vec.all();
  const keep = (out: Pinned<Buf>, at: u32, to: u32): void => {
    let retained = cut(text, at, to);
    let at2: u32 = at;
    if (out.length === headerEnd) {
      const trimmed = retained.length - trimJsWhitespaceStart(retained).length;
      retained = cut(retained, trimmed);
      at2 = (at2 + (trimmed >>> 0)) >>> 0;
    }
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
      if (comment.span.start >= at2) {
        const start = ((((out.length >>> 0) + comment.span.start) >>> 0) - at2) >>> 0;
        pieces.push(new Piece({ kind: PieceKindTag.Comment, value: id >>> 0 }, start, (start + comment.span.len()) >>> 0));
      }
    }
    out.add(retained);
  };
  let at: u32 = from;
  for (const span of removed.all()) {
    if (span.start > at) keep(out, at, span.start);
    at = Math.max(at, span.end);
  }
  const restStart = Math.max(model.restStart, at);
  keep(out, at, restStart);
  const newFrom =
    (from +
      bitOf(nodes.length > 0 && nodes.room[0].kind === NodeKind.Empty && model.interpreter === null && model.directives.length === 0)) >>>
    0;
  if (!printer.hasChangedComment && isUnchanged(model, from, out.bytes(), newFrom, pieces.all(), out.length >>> 0)) return null;
  out.add(cut(text, restStart));
  const trimmed = headerEnd + trimJsWhitespaceEnd(cut(out.room, headerEnd, out.length)).length;
  out.truncate(trimmed);
  return out;
}
