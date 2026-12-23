// A cluster is a list of functions that some kind of program enters together. The kernel reads and maps the pages around
// each one that is used, and the layout by features would spread a few hundred kilobytes over many megabytes. So a cluster
// is laid out by itself, and so are the constants that it refers to, most of which have no name that an order file could list.

import type { SectionGraph } from "./graph.ts";
import type { OutputPolicy } from "./ranges.ts";

/** In an order file, this is followed by the number of a cluster and the name of a function. It is a comment to the linker. */
const linePrefix = "# cluster ";
// A larger table has pages of its own anyway.
export const maxConstantBytes = 16 * 1024;
// As from a function to a table of strings, and on to those. Further on are the descriptions of all classes.
const maxConstantDepth = 2;

export interface Place {
  cluster: number;
  // Ascending within a cluster.
  rank: number;
}

// An order file is from an earlier build, and this changes with anything in the function's module.
const withoutModuleHash = (name: string) => name.replace(/\.llvm\.\d+/, "");

/** The most common function of a cluster comes first. One that is in several clusters belongs to the first of them. */
export function linesOfClusters(clusters: string[][]): string[] {
  return clusters.flatMap((names, cluster) => names.map(name => `${linePrefix}${cluster} ${name}`));
}

function readClusters(orderFile: string): Map<string, Place> {
  const places = new Map<string, Place>();
  for (const line of orderFile.split("\n")) {
    if (!line.startsWith(linePrefix)) continue;
    const [cluster, name] = withoutModuleHash(line.slice(linePrefix.length)).split(" ");
    if (name !== undefined && !places.has(name)) places.set(name, { cluster: Number(cluster), rank: places.size });
  }
  return places;
}

/** By node. A constant goes with the first function that refers to it. */
export function placeInClusters(graph: SectionGraph, orderFile: string, isCode: OutputPolicy["isCode"]) {
  const placeOfName = readClusters(orderFile);
  const functions: [node: number, place: Place][] = [];
  for (let node = 0; node < graph.count && placeOfName.size > 0; node++) {
    if (!isCode(graph.output[node]!)) continue;
    for (const name of [...graph.names[node]!, ...(graph.aliases.get(node) ?? []).map(([, name]) => name)]) {
      const place = placeOfName.get(withoutModuleHash(name));
      if (place !== undefined) functions.push([node, place]);
    }
  }
  const places = new Map<number, Place>();
  function add(node: number, place: Place, depth: number) {
    if (places.has(node)) return;
    places.set(node, place);
    if (depth === maxConstantDepth) return;
    for (const next of graph.successors.subarray(graph.successorStart[node], graph.successorStart[node + 1])) {
      if (!isCode(graph.output[next]!) && graph.size[next]! <= maxConstantBytes) add(next, place, depth + 1);
    }
  }
  for (const [node, place] of functions.sort(([, a], [, b]) => a.rank - b.rank)) add(node, place, 0);
  return places;
}

// Larger ones would spread the others over more pages.
export const maxVariableBytes = 512;

/** Each page that is written to is the process's own, and the small variables of a cluster would be on many. */
export function variablesOfClusters(graph: SectionGraph, places: Map<number, Place>): string[] {
  return [...places]
    .filter(([node]) => /^\.(data|bss)$/.test(graph.output[node]!) && graph.size[node]! <= maxVariableBytes)
    .sort(([, a], [, b]) => a.rank - b.rank)
    .flatMap(([node]) => /^\.(?:data|bss)\.(.+)/.exec(graph.section[node]!)?.[1] ?? []);
}

/** Of a variable in static_tier/reads.h, which decides by it what to read from the disk. */
export const rangesSection = ".data.Bun__StaticTier__clusters";
// As clustersOf of scripts/orderfile/generate.ts numbers them: what most static programs enter, and what some do.
const [commonCluster, occasionalCluster] = [0, 2];
const rangesPerCluster = 2;
const maxGap = 4096;

/** Its value: the ranges of the common code and constants, then the two of the occasional code. See namesOfClusters. */
export function rangesOfClusters(
  graph: SectionGraph,
  orderFile: string,
  policy: Pick<OutputPolicy, "isCode" | "isMovable">,
) {
  const places = placeInClusters(graph, orderFile, policy.isCode);
  const nodes = [...places.keys()]
    .filter(node => policy.isMovable(graph.output[node]!))
    .sort((a, b) => graph.address[a]! - graph.address[b]!);
  function largest(isWanted: (node: number) => boolean) {
    const ranges: [from: number, to: number][] = [];
    for (const node of nodes.filter(isWanted)) {
      const from = graph.address[node]!;
      if (from > (ranges.at(-1)?.[1] ?? -Infinity) + maxGap) ranges.push([from, from]);
      ranges.at(-1)![1] = from + graph.size[node]!;
    }
    return ranges.sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, rangesPerCluster);
  }
  const common = largest(node => places.get(node)!.cluster === commonCluster);
  const occasional = largest(
    node => places.get(node)!.cluster === occasionalCluster && policy.isCode(graph.output[node]!),
  );
  const words = new Uint32Array(4 * rangesPerCluster);
  words.set(common.flat());
  words.set(occasional.flat(), 2 * rangesPerCluster);
  return words;
}
