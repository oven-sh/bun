// An executable has room for some 60 cuts, and what they do not reach stays as filler. Clusters divide most groups into
// several pieces. To make up for that, groups that tend to leave together lie next to each other, where one cut takes them.

import { isOutsideCompiledPrograms } from "./features.ts";
import { featureIndexLimit, type Feature, type FeatureEdge, type Partition } from "./types.ts";

type Groups = Pick<Partition, "groups" | "groupOfSet" | "groupsOutsidePrograms" | "sets" | "edges">;
type FeatureKind = Pick<Feature, "index" | "name" | "enteredFrom">;

/** A rough guess at how likely a program is to do without it. */
function chanceOfNoUse(feature: FeatureKind): number {
  if (isOutsideCompiledPrograms(feature)) return 1;
  return feature.enteredFrom === "compiled-code" ? 0.6 : 0.9;
}

/** The features that keep one of `members` in a program that uses them. */
function findKeepers(members: number[], edges: FeatureEdge[]): Set<number> {
  const keepers = new Set(members);
  for (const feature of keepers) {
    for (const { from, to, isFollowed } of edges) if (isFollowed && to === feature) keepers.add(from);
  }
  return keepers;
}

/** Joins the two closest ends again and again, until one chain is left. Among equals, the given order counts. */
function chainOf<T>(items: T[], distanceOf: (a: T, b: T) => number): T[] {
  const pairs = items.flatMap((second, b) =>
    items.slice(0, b).map((first, a) => ({ a, b, distance: distanceOf(first, second) })),
  );
  const chains = items.map((_, index) => [index]);
  const isEnd = (index: number) => chains[index]![0] === index || chains[index]!.at(-1) === index;
  for (const { a, b } of pairs.sort((x, y) => x.distance - y.distance || x.b - x.a - (y.b - y.a))) {
    const [front, back] = [chains[a]!, chains[b]!];
    if (front === back || !isEnd(a) || !isEnd(b)) continue;
    if (front.at(-1) !== a) front.reverse();
    if (back[0] !== b) back.reverse();
    front.push(...back);
    for (const index of back) chains[index] = front;
  }
  return (chains[0] ?? []).map(index => items[index]!);
}

/** The groups that programs lack stay in front, and those of built-in functions at the end. */
export function withSimilarGroupsTogether<T extends Groups>(partition: T, features: readonly FeatureKind[]): T {
  const { sets, edges, groupsOutsidePrograms } = partition;
  const chances = new Map(features.map(feature => [feature.index, chanceOfNoUse(feature)]));
  const chanceOfNone = (keepers: Set<number>) => [...keepers].reduce((all, it) => all * chances.get(it)!, 1);
  const { ofFeatures = [], ofFunctions = [] } = Object.groupBy(
    partition.groups.slice(groupsOutsidePrograms),
    ({ set }) => (sets[set]!.at(-1)! < featureIndexLimit ? "ofFeatures" : "ofFunctions"),
  );
  const items = ofFeatures.map(group => {
    const keepers = findKeepers(sets[group.set]!, edges);
    return { group, keepers, leaves: chanceOfNone(keepers) };
  });
  // The chance that one leaves and the other stays. Rounded, so that the order of the factors decides no tie.
  const chain = chainOf(items, (a, b) =>
    Math.round(1e9 * (a.leaves + b.leaves - 2 * chanceOfNone(new Set([...a.keepers, ...b.keepers])))),
  );
  const groups = [...partition.groups.slice(0, groupsOutsidePrograms), ...chain.map(it => it.group), ...ofFunctions];
  return { ...partition, groups, groupOfSet: new Map(groups.map(({ set }, index) => [set, index])) };
}
