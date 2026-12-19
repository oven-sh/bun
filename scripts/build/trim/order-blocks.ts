import type { SectionGraph } from "./graph.ts";

export interface OrderedData {
  object: string;
  section: string;
  // A symbol that no other section has.
  name: string | undefined;
  // Index into Partition.groups, or -1.
  group: number;
}

// Functions that run together, and the read-only data that they are the first to refer to.
export interface OrderBlock {
  functions: string[];
  data: OrderedData[];
}

// Few of the large tables that a function can reach are read, and they would keep the rest apart.
export const maxOrderedDataBytes = 16 * 1024;

/** The names of an order file, split at its comments. */
export function splitOrderFile(text: string): string[][] {
  return text
    .split(/^#.*$/m)
    .map(block => block.split("\n").filter(name => name !== ""))
    .filter(names => names.length > 0);
}

export function findOrderBlocks(
  graph: SectionGraph,
  listed: string[][],
  namesOf: (node: number) => string[],
  groupOf: (node: number) => number,
): OrderBlock[] {
  const nodesOfName = new Map<string, number[]>();
  for (let node = 0; node < graph.count; node++) {
    for (const name of new Set(namesOf(node))) {
      const nodes = nodesOfName.get(name);
      if (nodes === undefined) nodesOfName.set(name, [node]);
      else nodes.push(node);
    }
  }
  const isVisited = new Uint8Array(graph.count);
  return listed.map(functions => {
    const data: OrderedData[] = [];
    for (const name of functions) {
      const reached = [...(nodesOfName.get(name) ?? [])];
      for (const from of reached) {
        for (const node of graph.successors.subarray(graph.successorStart[from], graph.successorStart[from + 1])) {
          const output = graph.output[node]!;
          if (isVisited[node] || !/^\.(ro)?data/.test(output) || graph.size[node]! > maxOrderedDataBytes) continue;
          isVisited[node] = 1;
          reached.push(node);
          if (output !== ".rodata" || graph.object[node] === "<internal>") continue;
          data.push({
            object: graph.object[node]!,
            section: graph.section[node]!,
            name: graph.names[node]!.find(name => nodesOfName.get(name)!.length === 1),
            group: groupOf(node),
          });
        }
      }
    }
    return { functions, data };
  });
}
