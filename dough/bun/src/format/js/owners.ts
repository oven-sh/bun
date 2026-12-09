"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, either } from "../../../rust/lists.ts";
import { Vec, filled, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { int, subarray, u64, wrapU64 } from "dough";
import { OwnerKind, astNodesKind, astNodesRaw } from "../../ahead.ts";
import { sortSlice_U64AndU32 } from "../../collections/index-sort.ts";
import type { AstNodes } from "./ast-nodes.ts";
import type { Attached, Owner } from "./attach/index.ts";
import { nodeCount, nodeIndex } from "../../lint/ast/node.ts";
import type { Node } from "../../lint/ast/walk.ts";
import type { File } from "../../lint/runner.ts";
import type { Span } from "../../lint/span.ts";

const LEADING: u8 = 0;
const TRAILING: u8 = 1;

/**
 * Used instead of a `Placement` for a group that has no comments and only marks the node as ignored (Prettier's
 * `node.prettierIgnore`).
 */
const IGNORED: u8 = 3;

/** The comments of one node with one placement. */
class CommentGroup implements Value {
  constructor(
    /**
     * The `AstKind` of the node. Several `AstNodes` can share one node of
     * `ast`.
     */
    readonly kind: u8,
    readonly placement: u8,
    /** One of the comments is a `prettier-ignore` comment that applies to the node. */
    readonly ignoresOwner: boolean,
    /** A range of `Owners.commentIds`. */
    readonly first: u32,
    readonly len: u32,
  ) {}

  withLen(value: u32): CommentGroup {
    "use inline";
    return new CommentGroup(this.kind, this.placement, this.ignoresOwner, this.first, /* len */ value);
  }

  withIgnoresOwner(value: boolean): CommentGroup {
    "use inline";
    return new CommentGroup(this.kind, this.placement, /* ignoresOwner */ value, this.first, this.len);
  }
}

class OwnerEntry implements Value {
  constructor(
    /** [`Node.index`](bun_lint::ast::Node::index), or the start offset of a name or a `(`. */
    readonly id: u32,
    readonly firstGroup: u32,
    readonly groups: u32,
  ) {}

  withGroups(value: u32): OwnerEntry {
    "use inline";
    return new OwnerEntry(this.id, this.firstGroup, value);
  }
}

export class Owners implements Value {
  constructor(
    /** Grouped by owner and placement, and in source order within a group. */
    readonly commentIds: Pinned<Vec<u32>>,
    readonly groups: Pinned<Vec<CommentGroup>>,
    /** Each is sorted by `id`. */
    readonly nodes: Pinned<Vec<OwnerEntry>>,
    readonly names: Pinned<Vec<OwnerEntry>>,
    readonly castParens: Pinned<Vec<OwnerEntry>>,
    /** One bit per node, indexed by `Node.index`. Set if the node is in `nodes`. */
    readonly ownerBitset: Pinned<Vec<u64>>,
    /** Sorted start offsets of the owners that aren't next to their comment. */
    readonly relocatedOwnerStarts: Pinned<Vec<u32>>,
  ) {}

  static EMPTY(): Owners {
    return new Owners(
      /* commentIds */ new Vec<u32>(),
      /* groups */ new Vec<CommentGroup>(),
      /* nodes */ new Vec<OwnerEntry>(),
      /* names */ new Vec<OwnerEntry>(),
      /* castParens */ new Vec<OwnerEntry>(),
      /* ownerBitset */ new Vec<u64>(),
      /* relocatedOwnerStarts */ new Vec<u32>(),
    );
  }

  static new(file: File, attached: Pinned<Attached>): Owners {
    const sortKeys = pinned(roomy<[u64, u32]>(attached.attachments.length + attached.ignoredNodes.length));
    const all = attached.attachments.all();
    for (let index = 0; index < all.length; index++) {
      const attachment = all[index];
      sortKeys.push([sortKey(attachment.owner, attachment.placement), index >>> 0]);
    }
    for (const owner of attached.ignoredNodes.all()) sortKeys.push([sortKey(owner, IGNORED), 0xffffffff]);
    if (
      !allFrom(1, sortKeys.length, i => {
        const sortKeysSortKey = sortKeys.room[i - 1];
        const sortKey2 = sortKeys.room[i];
        const x = sortKeysSortKey[0];
        const x2 = sortKey2[0];
        const sortKeysSortKeyX = sortKeysSortKey[1];
        const x3 = sortKey2[1];
        return (orderOf(x, x2) || orderOf(sortKeysSortKeyX, x3)) <= 0;
      })
    ) {
      sortSlice_U64AndU32(sortKeys.all());
    }
    const commentIds = pinned(roomy<u32>(attached.attachments.length));
    const ownerBitset = pinned(vecOf(filled(Math.trunc(nodeCount(file) / 64) + 1, 0n)));
    const relocatedOwnerStarts = attached.relocatedOwnerStarts;
    const owners = new Owners(
      commentIds,
      /* groups */ new Vec<CommentGroup>(),
      /* nodes */ new Vec<OwnerEntry>(),
      /* names */ new Vec<OwnerEntry>(),
      /* castParens */ new Vec<OwnerEntry>(),
      ownerBitset,
      relocatedOwnerStarts,
    );
    let previousKey: u64 = 0xffffffffffffffffn;
    const sortKeysAll = sortKeys.all();
    for (const [sortKey2, index] of sortKeysAll) {
      const ownerClass: u64 = sortKey2 >> 48n;
      const id = int((sortKey2 >> 16n) & 0xffffffffn);
      if (sortKey2 >> 16n !== previousKey >> 16n || previousKey === 0xffffffffffffffffn) {
        const entry: OwnerEntry = new OwnerEntry(id, owners.groups.length, 0);
        if (ownerClass === 0n) {
          owners.nodes.push(entry);
          const at = Math.trunc(id / 64);
          if (at < owners.ownerBitset.length) owners.ownerBitset.room[at] |= wrapU64(1n << u64(id % 64));
        } else if (ownerClass === 1n) {
          owners.names.push(entry);
        } else {
          owners.castParens.push(entry);
        }
      }
      const entries = ownerClass === 0n ? owners.nodes : ownerClass === 1n ? owners.names : owners.castParens;
      if (sortKey2 !== previousKey) {
        const last = entries.length - 1;
        if (entries.length > 0) {
          entries.room[last] = entries.room[last].withGroups((entries.room[last].groups + 1) >>> 0);
          owners.groups.push(
            new CommentGroup(
              /* kind */ int((sortKey2 >> 8n) & 255n),
              /* placement */ int(sortKey2 & 255n),
              /* ignoresOwner */ false,
              owners.commentIds.length,
              /* len */ 0,
            ),
          );
        }
      }
      previousKey = sortKey2;
      const last = owners.groups.length - 1;
      if (index < attached.attachments.length && owners.groups.length > 0) {
        const attachment = attached.attachments.room[index];
        owners.commentIds.push(index);
        owners.groups.room[last] = owners.groups.room[last].withLen((owners.groups.room[last].len + 1) >>> 0);
        owners.groups.room[last] = owners.groups.room[last].withIgnoresOwner(
          either(owners.groups.room[last].ignoresOwner, attachment.ignoresOwner),
        );
      }
    }
    return owners;
  }

  lookup(entries: Lasting<OwnerEntry[]>, id: u32, kind: u8): OwnedIds {
    let owned = OwnedIds.default();
    const at = searchBy(entries, x => orderOf(x.id, id));
    if (!!(at instanceof ThrownUsize)) return owned;
    if (at >= entries.length) return owned;
    const entry = entries[at];
    const all: Lasting<CommentGroup[]> =
      entry.firstGroup <= this.groups.length ? subarray(this.groups.room, entry.firstGroup, this.groups.length) : [];
    const count = Math.min(all.length, entry.groups);
    for (let i = 0; i < count; i++) {
      const group = all[i];
      if (group.kind !== kind) continue;
      const to = (group.first + group.len) >>> 0;
      const ids: Lasting<u32[]> = group.first <= to && to <= this.commentIds.length ? subarray(this.commentIds.room, group.first, to) : [];
      switch (group.placement) {
        case IGNORED:
          owned = owned.withIsIgnored(true);
          break;
        case LEADING:
          owned = owned.withLeading(ids);
          break;
        case TRAILING:
          owned = owned.withTrailing(ids);
          break;
        default:
          owned = owned.withDangling(ids);
      }
      owned = owned.withIsIgnored(either(owned.isIgnored, group.ignoresOwner));
    }
    return owned;
  }

  ofNode(node: AstNodes): OwnedIds {
    "use inline";
    const raw = astNodesRaw(node);
    if (this.isOwner(raw)) return this.lookup(this.nodes.all(), nodeIndex(raw), astNodesKind(node));
    return OwnedIds.default();
  }

  /** True if one of the `AstNodes` backed by `raw` owns a comment or is ignored. */
  isOwner(raw: Node): boolean {
    "use inline";
    const index = nodeIndex(raw);
    const at = Math.trunc(index / 64);
    return at < this.ownerBitset.length && (this.ownerBitset.room[at] & wrapU64(1n << u64(index % 64))) !== 0n;
  }

  ofName(start: u32): OwnedIds {
    "use inline";
    if (this.names.length === 0) return OwnedIds.default();
    return this.lookup(this.names.all(), start, 0);
  }

  ofCastParens(open: u32): OwnedIds {
    "use inline";
    if (this.castParens.length === 0) return OwnedIds.default();
    return this.lookup(this.castParens.all(), open, 0);
  }

  /** True if a node that starts inside `span` owns a comment that isn't next to it. */
  hasRelocatedOwnerIn(span: Span): boolean {
    "use inline";
    if (this.relocatedOwnerStarts.length === 0) return false;
    const at = partitionPoint(this.relocatedOwnerStarts.room, 0, this.relocatedOwnerStarts.length, start => start < span.start);
    return at < this.relocatedOwnerStarts.length && this.relocatedOwnerStarts.room[at] < span.end;
  }
}

/** The ids of the comments attached to one node. */
export class OwnedIds implements Value {
  constructor(
    readonly leading: Lasting<u32[]>,
    readonly trailing: Lasting<u32[]>,
    readonly dangling: Lasting<u32[]>,
    readonly isIgnored: boolean,
  ) {}

  withIsIgnored(value: boolean): OwnedIds {
    "use inline";
    return new OwnedIds(this.leading, this.trailing, this.dangling, /* isIgnored */ value);
  }

  withLeading(value: Lasting<u32[]>): OwnedIds {
    "use inline";
    return new OwnedIds(/* leading */ value, this.trailing, this.dangling, this.isIgnored);
  }

  withTrailing(value: Lasting<u32[]>): OwnedIds {
    "use inline";
    return new OwnedIds(this.leading, /* trailing */ value, this.dangling, this.isIgnored);
  }

  withDangling(value: Lasting<u32[]>): OwnedIds {
    "use inline";
    return new OwnedIds(this.leading, this.trailing, /* dangling */ value, this.isIgnored);
  }

  static default(): OwnedIds {
    return new OwnedIds(/* leading */ [], /* trailing */ [], /* dangling */ [], /* isIgnored */ false);
  }
}

function sortKey(owner: Owner, placement: u8): u64 {
  let ownerClass: u64;
  let id: u32;
  let kind: u8;
  switch (owner.kind) {
    case OwnerKind.Node: {
      const node = owner.value;
      ownerClass = 0n;
      id = nodeIndex(astNodesRaw(node));
      kind = astNodesKind(node);
      break;
    }
    case OwnerKind.Name: {
      const start = owner.value;
      ownerClass = 1n;
      id = start;
      kind = 0;
      break;
    }
    case OwnerKind.CastParens: {
      const open = owner.second;
      ownerClass = 2n;
      id = open;
      kind = 0;
      break;
    }
  }
  return wrapU64(ownerClass << 48n) | wrapU64(u64(id) << 16n) | wrapU64(u64(kind) << 8n) | u64(placement);
}
