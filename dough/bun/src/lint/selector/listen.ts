"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf } from "dough";
import { mergeSortSliceBy, sortSliceByCachedKey, sortSliceByKey } from "../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import type { VNode } from "../estree/vnode.ts";
import type { EsNode } from "./index.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { ChunkByMut } from "../../model/core/slice/iter.ts";

/** Where `a` is in the tree relative to `b`. */
const enum Relation {
  Same,
  Above,
  Below,
  Before,
  After,
}

function relation(a: VNode, b: VNode): Relation {
  if (a.equals(b)) return Relation.Same;
  const iterator: Pinned<Successors<VNode>> = new Successors<VNode>(a, it => it.parent());
  const fromA = pinned(new Vec<VNode>(768));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) fromA.push(next);
  let below: VNode | null = null;
  const successors: Pinned<Successors<VNode>> = new Successors<VNode>(b, it => it.parent());
  for (;;) {
    const at = successors.iteratorNext();
    if (at === null) break;
    const all = fromA.all();
    const i = positionFrom(0, all.length, i => all[i].equals(at));
    if (i === null) {
      below = at as VNode | null;
      continue;
    }
    // `at` is the innermost node that contains both.
    let x: VNode | null;
    if (i >= 1) {
      const at = i - 1;
      x = at < fromA.length ? fromA.room[at] : null;
    } else {
      x = null;
    }
    const towardsB = below;
    if (!(x !== null && towardsB !== null)) {
      if (i === 0) return Relation.Above;
      return Relation.Below;
    }
    const towardsA = x;
    let first: VNode | null = null as VNode | null;
    at.forEachChild(it => {
      if (first === null && (it.equals(towardsA) || it.equals(towardsB))) {
        first = it;
        return;
      }
    });
    if (first !== null && first.equals(towardsB)) return Relation.After;
    return Relation.Before;
  }
  return Relation.Same;
}

/**
 * Sorts matches that listeners found in no particular order the way ESLint's reports would be
 * sorted if each listener reported the node it's called with.
 *
 * An element of `matches` is a node and the index of the selector it matches, in a list sorted by
 * `Selector.compare`. `isExit` returns `Selector.isExit` for the selector at an index.
 *
 * Reports are sorted by start position anyway. This adds the order of reports for the same range:
 * the source `a` is a `Program`, an `ExpressionStatement` and an `Identifier`.
 *
 * [`Selector.compare`]: super::Selector::compare
 * [`Selector.isExit`]: super::Selector::is_exit
 */
export function sortAsCalled(matches: Lasting<[EsNode, usize][]>, isExit: (a: usize) => boolean): void {
  sortSliceByCachedKey<[EsNode, usize], [u32, u32]>(
    matches,
    it => {
      const span = it[0].span();
      return [span.start, span.end];
    },
    u32AndReverseU32CmpOrd2,
  );
  const iterator: Pinned<ChunkByMut<[EsNode, usize]>> = new ChunkByMut<[EsNode, usize]>(matches, (a, b) => a[0].span().equals(b[0].span()));
  for (let same = iterator.next(); same !== null; same = iterator.next()) {
    if (same.length <= 1) continue;
    mergeSortSliceBy<[EsNode, usize]>(same, (a, b) => {
      const relation2 = relation(a[0].node, b[0].node);
      const aIsExit = isExit(a[1]);
      const bIsExit = isExit(b[1]);
      switch (relation2) {
        case Relation.Same: {
          const x = a[1];
          const x2 = b[1];
          const order = bitOf(aIsExit) - bitOf(bIsExit);
          return order !== 0 ? order : orderOf(x, x2);
        }
        case Relation.Above:
          if (!aIsExit) return -1;
          if (aIsExit) return 1;
          unreachable();
        case Relation.Below:
          if (bIsExit) return -1;
          if (!bIsExit) return 1;
          unreachable();
        case Relation.Before:
          return -1;
        default:
          return 1;
      }
      unreachable();
    });
    // For espree both names in `import { a }` are the same node, which is visited twice. All
    // listeners are called for the first visit, then all for the second.
    const chunkByMut: Pinned<ChunkByMut<[EsNode, usize]>> = new ChunkByMut<[EsNode, usize]>(same, (a, b) => a[0].eq(b[0]));
    for (;;) {
      const visits = chunkByMut.next();
      if (visits === null) break;
      let visit: u32 = 0;
      const end = visits.length;
      const numbered = pinned(new Vec<[u32, [EsNode, usize]]>(320));
      numbered.reserve(end);
      for (let i = 0; i < end; i++) {
        visit = i > 0 && visits[i][1] === visits[i - 1][1] ? (visit + 1) >>> 0 : 0;
        numbered.push([visit, visits[i]]);
      }
      if (numbered.all().some(x => x[0] > 0)) {
        sortSliceByKey(numbered.all(), it => it[0], u32Cmp);
        const esNodes = numbered.all();
        const count = Math.min(visits.length, esNodes.length);
        for (let i = 0; i < count; i++) {
          const from = esNodes[i];
          visits[i] = from[1];
        }
      }
    }
  }
}
