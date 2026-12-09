"use on demand";
"use among threads";
import { Buf, bytesOf32, concat } from "../../../rust/buf.ts";
import { NOTHING, bytesNear } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import type { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { sortSliceByCachedKey } from "../../collections/index-sort.ts";
import { u32AndU32AndVecU8CmpOrd2 } from "../../common/answers.ts";
import { type Tree, analyze } from "../code-path/estree.ts";
import { Dialect, dialectOf } from "../estree/index.ts";
import { NODE_TYPE_ALL, nodeTypeName } from "../estree/schema.ts";
import { type Numbered, type Writer, walk } from "./ast.ts";
import { alternates as jsPluginLayoutsAlternates } from "./layouts.ts";
import { LACKS_TREE, WANTS_ALL_EVENTS, WANTS_TREE, wireWords } from "./wire.ts";
import type { File } from "../runner.ts";
import type { Selector } from "../selector/index.ts";

function filled8U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room8U32(new Array<u32>(8).fill(x))).all;
}

const NONE: u32 = 0xffffffff;

/** Set in a call's first word if the rest of the word is an event's index. */
const EVENT: u32 = (1 << 31) >>> 0;

/** A group's key: the thing its listeners listen for. */
const enum KeyKind {
  Enter,
  Exit,
  /** With the nodes that match it, ordered by number. */
  Selector,
  /** The event's kind. See `code_path/estree.rs`. */
  Event,
}
type Key =
  | { readonly kind: KeyKind.Enter; readonly value: u8 }
  | { readonly kind: KeyKind.Exit; readonly value: u8 }
  | { readonly kind: KeyKind.Selector; readonly first: Pinned<Selector>; readonly second: Lasting<u32[]> }
  | { readonly kind: KeyKind.Event; readonly value: u8 };

/** The key ESLint uses to sort the keys that match a node. */
function keySpecificity(self: Key): [u32, u32, Pinned<Buf>] {
  switch (self.kind) {
    case KeyKind.Enter: {
      const nodeType = self.value;
      return [0, 1, Buf.of(nodeType < NODE_TYPE_ALL.length ? bytesNear(nodeTypeName(NODE_TYPE_ALL[nodeType])) : NOTHING)];
    }
    case KeyKind.Exit: {
      const nodeType = self.value;
      return [0, 1, concat(nodeType < NODE_TYPE_ALL.length ? bytesNear(nodeTypeName(NODE_TYPE_ALL[nodeType])) : NOTHING, letters(":exit"))];
    }
    case KeyKind.Selector: {
      const selector = self.first;
      return [selector.attributeCount, selector.identifierCount, Buf.of(selector.source)];
    }
    case KeyKind.Event:
      return [0, 0, new Buf()];
  }
}

/** The groups that match a node when it's entered, or when it's left. */
class Phase implements Value {
  constructor(
    /** Indexed by type number: the type's group, or `NONE`. */
    readonly byType: Inline<Lasting<u32[]>, 256>,
    /** `(node, rank, group)` for the selectors, sorted. */
    readonly matches: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    public isEmpty: boolean,
  ) {}

  static new(): Phase {
    "use inline";
    return new Phase(new Array<u32>(256).fill(NONE), new Vec<[u32, u32, u32]>(), true);
  }

  /** Appends the calls for the node `id`. */
  withCall(this: Pinned<Phase>, id: u32, nodeType: u8, ranks: Lasting<u32[]>, out: Pinned<Vec<u32>>): void {
    const forType = this.byType[nodeType];
    if (this.matches.length === 0) {
      if (forType !== NONE) out.pushAll(id, forType);
      return;
    }
    const start = partitionPoint(this.matches.room, 0, this.matches.length, it => it[0] < id);
    let forType2: u32 | null = forType !== NONE ? forType : null;
    for (let i = start; i < this.matches.length; i++) {
      const matche = this.matches.room[i];
      if (matche[0] !== id) break;
      const [, rank, group] = matche;
      const x = forType2;
      if (x !== null && ranks[x] < rank) {
        const old = forType2;
        forType2 = null;
        if (old !== null) out.pushAll(id, old);
      }
      out.pushAll(id, group);
    }
    if (forType2 !== null) out.pushAll(id, forType2);
  }

  has(this: Pinned<Phase>, id: u32, nodeType: u8): boolean {
    "use inline";
    return (
      this.byType[nodeType] !== NONE ||
      !(
        searchBy(this.matches.all(), x => {
          return orderOf(x[0], id);
        }) instanceof ThrownUsize
      )
    );
  }
}

/**
 * Appends the calls. `events` are the events from `code_path::estree::analyze`, four words each, if a group listens
 * for one. `wantsAllEvents` also includes the events that no group listens for, with `NONE` as the group.
 */
function write(tree: Tree, keys: Lasting<Key[]>, events: Lasting<u32[]>, wantsAllEvents: boolean, out: Pinned<Vec<u32>>): void {
  // Each group's rank among the groups that match the same node.
  const end = keys.length;
  const sorted = pinned(new Vec<u32>());
  sorted.reserve(end);
  for (let item = 0; item < end; item++) sorted.push(item);
  sortSliceByCachedKey<u32, [u32, u32, Pinned<Buf>]>(sorted.all(), given => keySpecificity(keys[given]), u32AndU32AndVecU8CmpOrd2);
  const ranks = pinned(vecOf<u32>(filled<u32>(keys.length, 0)));
  const all = sorted.all();
  const count = all.length;
  for (let i = 0; i < count; i++) {
    const group = all[i];
    ranks.room[group] = i;
  }
  const enter = pinned(Phase.new());
  const exit = pinned(Phase.new());
  const byEvent = filled8U32(NONE);
  const keysCount = keys.length;
  for (let i = 0; i < keysCount; i++) {
    const key = keys[i];
    switch (key.kind) {
      case KeyKind.Enter: {
        const nodeType = key.value;
        enter.byType[nodeType] = i;
        break;
      }
      case KeyKind.Exit: {
        const nodeType = key.value;
        exit.byType[nodeType] = i;
        break;
      }
      case KeyKind.Selector: {
        const selector = key.first;
        const matches = key.second;
        const phase = selector.isExit ? exit : enter;
        const rank = ranks.room[i];
        for (const matche of matches) phase.matches.push([matche, rank, i]);
        break;
      }
      case KeyKind.Event: {
        const kind = key.value;
        byEvent[kind & 7] = i;
        break;
      }
    }
    switch (key.kind) {
      case KeyKind.Enter:
        enter.isEmpty = false;
        break;
      case KeyKind.Exit:
        exit.isEmpty = false;
        break;
      case KeyKind.Selector: {
        const selector = key.first;
        if (selector.isExit) {
          exit.isEmpty = false;
          break;
        }
        enter.isEmpty = false;
        break;
      }
      case KeyKind.Event:
        break;
    }
  }
  sortPart(enter.matches.room, 0, enter.matches.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    const x6 = x[2];
    const x7 = y[2];
    return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
  });
  sortPart(exit.matches.room, 0, exit.matches.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    const x6 = x[2];
    const x7 = y[2];
    return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
  });
  const types = tree.types;
  const typesCount = types.length >>> 0;
  if (exit.isEmpty && events.length === 0 && tree.twice.length === 0) {
    const count = types.length;
    for (let i = 0; i < count; i++) {
      const nodeType = types[i];
      enter.withCall(i, nodeType, ranks.all(), out);
    }
    return;
  }
  // Indexed by node number: the node's last descendant, or the node itself.
  const last = pinned(new Vec<u32>());
  last.reserve(typesCount);
  for (let item = 0; item < typesCount; item++) last.push(item);
  for (let id = typesCount - 1; id >= 1; id--) {
    const parent = tree.parents[id];
    last.room[parent] = Math.max(last.room[parent], last.room[id]);
  }
  const count2 = Math.trunc(events.length / 4);
  const vec = pinned(new Vec<[[u32, u32, u32, u32], u32]>());
  vec.reserve(count2);
  for (let i = 0; i < count2; i++) vec.push([[events[i * 4], events[i * 4 + 1], events[i * 4 + 2], events[i * 4 + 3]], i]);
  let vecEvents = vec.all();
  const hasEvents = vecEvents.length > 0;
  let step: u32 = 0;
  // The events that come before the next step.
  const emit = (out: Pinned<Vec<u32>>): void => {
    for (;;) {
      const left = vecEvents;
      let x: [[u32, u32, u32, u32], u32] | null;
      if (left.length > 0 && left[0][0][0] === step) {
        vecEvents = subarray(left, 1);
        x = left[0];
      } else {
        x = null;
      }
      if (x === null) break;
      const nodeAndKind = x[0][1];
      const index = x[1];
      const group = byEvent[nodeAndKind & 7];
      if (group !== NONE || wantsAllEvents) out.pushAll((EVENT | index) >>> 0, group);
    }
    step = (step + 1) >>> 0;
  };
  let twice = tree.twice;
  // The nodes that have been entered but not left yet.
  const open = pinned(new Vec<u32>());
  const count3 = types.length;
  for (let i = 0; i < count3; i++) {
    const nodeType = types[i];
    for (;;) {
      const it = open.length > 0 && last.room[open.room[open.length - 1]] < i ? (() => open.pop())() : null;
      if (it === null) break;
      emit(out);
      exit.withCall(it, types[it], ranks.all(), out);
    }
    emit(out);
    enter.withCall(i, nodeType, ranks.all(), out);
    // espree has one node in two places, and ESLint visits it in both.
    const left = twice;
    if (left.length > 0 && left[0] === i) {
      twice = subarray(left, 1);
      if (left[0] !== null) {
        emit(out);
        exit.withCall(i, types[i], ranks.all(), out);
        emit(out);
        enter.withCall(i, nodeType, ranks.all(), out);
      }
    }
    if (hasEvents || exit.has(i, nodeType)) open.push(i);
  }
  while (open.length > 0) {
    const it = open.pop();
    emit(out);
    exit.withCall(it, types[it], ranks.all(), out);
  }
  emit(out);
}

/** State kept from earlier requests about the file. */
export class Known implements Value {
  constructor(
    readonly nodes: Gc<Ref<Pinned<Numbered> | null>>,
    /** The result of `estree::analyze`. */
    readonly codePaths: Aim<Pinned<Vec<u32>> | null>,
  ) {}
}

/** Answers `ask::LISTEN`. `selectors` are the selectors for `selectorNumbers`. */
export function listen(
  file: File,
  offsets: Utf16OffsetTable,
  words: Lasting<u32[]>,
  selectors: Lasting<(Pinned<Selector> | null)[]>,
  known: Known,
  out: Pinned<Buf>,
): void {
  if (words.length === 0) return;
  const flags = words[0];
  const groups = subarray(words, 1);
  const { nodes, codePaths } = known;
  // The nodes get the same numbers on every walk.
  const needsWalk = nodes.value === null || selectors.length !== 0 || (flags & (LACKS_TREE | WANTS_TREE)) !== 0;
  const writer: Pinned<Writer> | null = needsWalk ? walk(file, offsets, selectors) : null;
  const tree = writer !== null ? writer.view() : null;
  const tree2 = tree ?? (nodes.value !== null ? nodes.value.view() : null);
  if (tree2 === null) return;
  const all: Lasting<Pinned<Writer>[]> = writer !== null ? [writer] : [];
  const vec = pinned(new Vec<Pinned<Vec<u32>>>());
  for (const part of all) {
    for (const item of part.getMatches()) vec.push(item);
  }
  const vecAll = vec.all();
  const count = Math.min(selectors.length, vecAll.length);
  const vec2 = pinned(new Vec<[Pinned<Selector> | null, Pinned<Vec<u32>>]>());
  vec2.reserve(count);
  for (let i = 0; i < count; i++) vec2.push([selectors[i], vecAll[i]]);
  let matched = vec2.all();
  const keys = pinned(new Vec<Key>());
  const count2 = Math.trunc(groups.length / 2);
  for (let i = 0; i < count2; i++) {
    const [kind, number] = [groups[i * 2], groups[i * 2 + 1]];
    let key: Key;
    switch (kind) {
      case 0:
        key = { kind: KeyKind.Enter, value: number & 255 };
        break;
      case 1:
        key = { kind: KeyKind.Exit, value: number & 255 };
        break;
      case 2: {
        const left = matched;
        if (left.length > 0) matched = subarray(left, 1);
        const selectors = left.length > 0 ? left[0] : null;
        if (selectors !== null && selectors[0] !== null) {
          const selector = selectors[0];
          const matches = selectors[1];
          key = { kind: KeyKind.Selector, first: selector, second: matches.all() };
        } else {
          return;
        }
        break;
      }
      default:
        key = { kind: KeyKind.Event, value: number & 255 };
    }
    keys.push(key);
  }
  const hasEvents = keys.all().some(x => {
    return x.kind === KeyKind.Event;
  });
  let events: Lasting<u32[]>;
  if (hasEvents) {
    if (aimed<Pinned<Vec<u32>> | null>(codePaths) === null) aim<Pinned<Vec<u32>> | null>(codePaths, analyze(file, tree2));
    const codePathsAimed = aimed<Pinned<Vec<u32>> | null>(codePaths)!;
    const count = codePathsAimed.length > 0 ? codePathsAimed.room[0] : 0;
    const to = 4 + 4 * count;
    events = 4 <= to && to <= codePathsAimed.length ? subarray(codePathsAimed.room, 4, to) : [];
  } else {
    events = [];
  }
  const calls = pinned(new Vec<u32>());
  write(tree2, keys.all(), events, (flags & WANTS_ALL_EVENTS) !== 0, calls);
  const sendsTree = (flags & WANTS_TREE) !== 0 || ((flags & LACKS_TREE) !== 0 && calls.length !== 0);
  const start = out.length;
  wireWords(out, [calls.length, 0]);
  wireWords(out, calls.all());
  if (writer !== null && sendsTree) {
    const treeStart = out.length;
    const isTypescriptEstree = dialectOf(file) !== Dialect.Espree && !file.language.isOxlint;
    const alternates = isTypescriptEstree ? pinned(jsPluginLayoutsAlternates(writer.view())) : pinned(new Vec<u32>());
    writer.append(alternates.all(), out);
    const length = (out.length - treeStart) >>> 0;
    out.room.set(bytesOf32(length), start + 4);
  }
  if (writer !== null && nodes.value === null) nodes.value = writer.intoNumbered();
}

class Room8U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 8>) {}
}
