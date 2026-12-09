"use on demand";
"use among threads";
import { USIZE_MAX, orderOf, unreachable } from "../../rust/core.ts";
import { lastPositionFrom } from "../../rust/lists.ts";
import { recordsMade, recordsOver } from "../../rust/records.ts";
import { Vec, filled, madeTimes, mappedList, pinned, sortPart, vecOf } from "../../rust/vec.ts";
import { u64 } from "dough";
import { allocSliceFillIter } from "../model/alloc/mimalloc-arena.ts";
import { sortByU64 } from "../model/sort-by-number.ts";
import type { FileId } from "./program.ts";

export class ComponentsComponent implements Value {
  constructor(
    /** In program order. */
    readonly files: Lasting<FileId[]>,
    /** 0 if it imports nothing outside itself. Otherwise one more than the highest level of a component it imports. */
    readonly level: u32,
    /** Indices in `Components.all` of the other components that its files import, without duplicates. */
    readonly imports: Lasting<u32[]>,
    /**
     * The first file in program order that leads here. An importer can come before this component if it's in an import cycle:
     * what the last file of a cycle imports can come after the first one.
     */
    readonly firstImporter: FileId,
  ) {}
}

export class Components implements Value {
  constructor(
    /** In program order of their first files. */
    readonly all: Lasting<ComponentsComponent[]>,
    /** For each `FileId`, the index of its component in `all`, or `u32::MAX` if the file isn't in the program. */
    readonly ofFile: Lasting<u32[]>,
  ) {}

  /**
   * True if `file` imports a file that comes after it in program order, directly or through other files. Only files that
   * import each other do.
   */
  importsLaterFile(file: FileId): boolean {
    const component = file < this.ofFile.length ? this.ofFile[file] : null;
    const component2: ComponentsComponent | null = component !== null ? (component < this.all.length ? this.all[component] : null) : null;
    return component2 !== null && !(component2.files.length > 0 && component2.files[component2.files.length - 1] === file);
  }

  /**
   * `order`: the program's files in program order. `imports(file)`: the files that `file` refers to, in any order,
   * possibly with duplicates.
   */
  static new(order: Lasting<FileId[]>, imports: (a: FileId) => Pinned<Vec<FileId>>): Components {
    // A node is a position in `order`.
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of order) {
      const item2 = item + 1;
      if (top === null || orderOf(item2, top) >= 0) {
        best = item2;
        top = item2;
      }
    }
    const files = best ?? 0;
    const nodeOf = pinned(vecOf<u32>(filled<u32>(files, 0xffffffff)));
    for (let node = 0; node < order.length; node++) {
      const file = order[node];
      nodeOf.room[file] = node >>> 0;
    }
    const edges = pinned(new Vec<Pinned<Vec<u32>>>());
    edges.reserve(order.length);
    for (const item of order) {
      const imports2 = imports(item).all();
      const edges2 = pinned(new Vec<u32>());
      for (const item of imports2) {
        if (item >= nodeOf.length) continue;
        const nodeOfItem = nodeOf.room[item];
        if (nodeOfItem === 0xffffffff) continue;
        edges2.push(nodeOfItem);
      }
      sortPart(edges2.room, 0, edges2.length, (x, y) => orderOf(x, y));
      edges2.dedup((x, y) => x === y);
      edges.push(edges2);
    }
    // Numbered by the traversal, so a component has a higher number than every component it imports.
    const [numberOf2, numbered]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
    const levels = pinned(vecOf<u32>(filled<u32>(numbered.length, 0)));
    const each = pinned(new Vec<usize>());
    const imports2 = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(numbered.length, () => each.clone())));
    const lastImporter = pinned(vecOf<usize>(filled<usize>(numbered.length, USIZE_MAX)));
    // For each component, the last component found to import it. Used to skip duplicates in `imports`.
    const all = numbered.all();
    for (let number = 0; number < all.length; number++) {
      const nodes = all[number];
      for (const part of nodes.all()) {
        for (const imported of edges.room[part].all()) {
          const imported2 = numberOf2.room[imported];
          if (imported2 !== number) {
            levels.room[number] = Math.max(levels.room[number], (levels.room[imported2] + 1) >>> 0);
            const old = lastImporter.room[imported2];
            lastImporter.room[imported2] = number;
            if (old !== number) imports2.room[number].push(imported2);
          }
        }
      }
    }
    const numberedAll = numbered.all();
    const firstImporters = pinned(new Vec<usize>());
    firstImporters.reserve(numberedAll.length);
    for (const item of numberedAll) {
      firstImporters.push(item.room[0]);
    }
    const end = numbered.length;
    for (let number = end - 1; number >= 0; number--) {
      for (const imported of imports2.room[number].all()) {
        firstImporters.room[imported] = Math.min(firstImporters.room[imported], firstImporters.room[number]);
      }
    }
    const numberedEnd = numbered.length;
    const inProgramOrder = pinned(new Vec<usize>());
    inProgramOrder.reserve(numberedEnd);
    for (let item = 0; item < numberedEnd; item++) inProgramOrder.push(item);
    sortByU64<usize>(inProgramOrder.all(), given => u64(numbered.room[given].room[0]));
    const indexOf2 = pinned(vecOf<u32>(filled<u32>(numbered.length, 0)));
    const inProgramOrderAll = inProgramOrder.all();
    for (let index = 0; index < inProgramOrderAll.length; index++) {
      const number = inProgramOrderAll[index];
      indexOf2.room[number] = index >>> 0;
    }
    const all2 = inProgramOrder.all();
    const vec = pinned(new Vec<ComponentsComponent>());
    vec.reserve(all2.length);
    for (const item of all2) {
      const files = allocSliceFillIter<u32>(mappedList<usize, u32>(numbered.room[item].all(), item => order[item]).all());
      const level = levels.room[item];
      const all: Lasting<usize[]> = imports2.room[item].all();
      vec.push(
        new ComponentsComponent(
          files,
          level,
          /* imports */ allocSliceFillIter<u32>(mappedList<usize, u32>(all, item => indexOf2.room[item]).all()),
          order[firstImporters.room[item]],
        ),
      );
    }
    const nodeOfAll = nodeOf.all();
    const vec2 = pinned(new Vec<u32>());
    vec2.reserve(nodeOfAll.length);
    for (const item of nodeOfAll) {
      let x: u32;
      if (item < numberOf2.length) {
        const number = numberOf2.room[item];
        x = indexOf2.room[number];
      } else {
        x = 0xffffffff;
      }
      vec2.push(x);
    }
    return new Components(vec.all(), vec2.all());
  }
}

/** The components of an empty program. */
export const COMPONENTS_EMPTY: Components = new Components([], []);

/**
 * Tarjan's algorithm, without recursion. Returns each node's component number, and each component's nodes in ascending
 * order. A component has a higher number than every component it has an edge to.
 */
export function stronglyConnectedComponents(edges: Lasting<Pinned<Vec<u32>>[]>): [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] {
  "use inline";
  return stronglyConnectedComponentsOf(edges.length, node => edges[node].all(), null);
}

/** `stronglyConnectedComponents` of `count` nodes whose edges lie where `edgesOf` finds them. `noEdge`: an entry that stands for no edge. */
function stronglyConnectedComponentsOf(
  count: usize,
  edgesOf2: (a: usize) => Lasting<u32[]>,
  noEdge: u32 | null,
): [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] {
  const notVisited = pinned(new Node(NOT_VISITED, 0, false));
  const nodes = pinned(recordsOver(recordsMade(count, (): Pinned<Node> => notVisited.clone())));
  const componentOf = pinned(vecOf(filled<u32>(count, 0)));
  const components = pinned(new Vec<Pinned<Vec<usize>>>());
  const stack = pinned(new Vec<usize>());
  let visited: u32 = 0;
  // A node in progress, and how many of its edges have been followed.
  const inProgress = pinned(new Vec<[usize, usize]>());
  for (let root = 0; root < count; root++) {
    if (nodes.room[root].index !== NOT_VISITED) continue;
    inProgress.push([root, 0]);
    while (inProgress.length > 0) {
      const node = inProgress.room[inProgress.length - 1][0];
      const followed = inProgress.room[inProgress.length - 1][1];
      if (followed === 0) {
        nodes.room[node].index = visited;
        nodes.room[node].lowlink = visited;
        nodes.room[node].isOnStack = true;
        visited = (visited + 1) >>> 0;
        stack.push(node);
      }
      const all = edgesOf2(node);
      if (followed < all.length) {
        const next = all[followed];
        const last = inProgress.length - 1;
        if (inProgress.length === 0) unreachable();
        inProgress.room[last] = [inProgress.room[last][0], inProgress.room[last][1] + 1];
        if (noEdge === next) continue;
        if (nodes.room[next].index === NOT_VISITED) inProgress.push([next, 0]);
        else if (nodes.room[next].isOnStack) nodes.room[node].lowlink = Math.min(nodes.room[node].lowlink, nodes.room[next].index);
        continue;
      }
      if (inProgress.length > 0) inProgress.pop();
      if (inProgress.length > 0) {
        const parent = inProgress.room[inProgress.length - 1][0];
        nodes.room[parent].lowlink = Math.min(nodes.room[parent].lowlink, nodes.room[node].lowlink);
      }
      if (nodes.room[node].lowlink === nodes.room[node].index) {
        const all = stack.all();
        const from = lastPositionFrom(0, all.length, i => all[i] === node)!;
        const component = pinned(stack.splitOff(from));
        for (const member of component.all()) {
          nodes.room[member].isOnStack = false;
          componentOf.room[member] = components.length;
        }
        sortPart(component.room, 0, component.length, (x, y) => orderOf(x, y));
        components.push(component);
      }
    }
  }
  return [componentOf, components];
}

const NOT_VISITED: u32 = 0xffffffff;

class Node implements Value {
  constructor(
    public index: u32,
    public lowlink: u32,
    public isOnStack: boolean,
  ) {}

  moved(): Node {
    return new Node(this.index, this.lowlink, this.isOnStack);
  }

  become(this: Pinned<Node>, other: Node): void {
    this.index = other.index;
    this.lowlink = other.lowlink;
    this.isOnStack = other.isOnStack;
  }

  clone(this: Pinned<Node>): Node {
    return new Node(this.index, this.lowlink, this.isOnStack);
  }
}
