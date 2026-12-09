"use on demand";
import { either } from "../../rust/lists.ts";
import { Vec, partitionPoint, sortPart } from "../../rust/vec.ts";
import { subarray } from "dough";
import { featureCmp } from "../ahead.ts";
import { EdgeStrength, edgeStrengthCmp } from "./model.ts";
import type { Feature } from "./removable-features/index.ts";
import type { FeatureEdge } from "./table.ts";

export class FeatureEdges implements Value {
  constructor(
    readonly edges: Pinned<Vec<FeatureEdge>>,
    /** A feature, and what one of its built-ins always needs. */
    readonly needsOfBuiltins: Pinned<Vec<[Feature, Feature]>>,
  ) {}

  clone(): FeatureEdges {
    return new FeatureEdges(this.edges.clone(), this.needsOfBuiltins.clone());
  }

  static new(edges: Pinned<Vec<FeatureEdge>>): FeatureEdges {
    edges.retain(edge => edge.from !== edge.to);
    sortPart(edges.room, 0, edges.length, (x, y) => featureCmp(x.from, y.from) || featureCmp(x.to, y.to));
    edges.dedupAt((i, k) => {
      const isSamePair = edges.room[i].from === edges.room[k].from && edges.room[i].to === edges.room[k].to;
      if (isSamePair) {
        const other = edges.room[k].strength;
        const edgeStrength = edges.room[i].strength;
        edges.room[k] = edges.room[k].withStrength(edgeStrengthCmp(edgeStrength, other) < 0 ? edgeStrength : other);
        edges.room[k] = edges.room[k].withIsFollowed(either(edges.room[k].isFollowed, edges.room[i].isFollowed));
      }
      return isSamePair;
    });
    const all = edges.all();
    for (let i = 0; i < all.length; i++) {
      all[i] = all[i].withIsFollowed(either(all[i].isFollowed, all[i].strength === EdgeStrength.Reference));
    }
    return new FeatureEdges(edges, new Vec<[Feature, Feature]>());
  }

  withNeedsOfBuiltins(needs: Pinned<Vec<[Feature, Feature]>>): FeatureEdges {
    return new FeatureEdges(this.edges, needs);
  }

  asSlice(): Lasting<FeatureEdge[]> {
    return this.edges.all();
  }

  leaving(feature: Feature): Lasting<FeatureEdge[]> {
    const start = partitionPoint(this.edges.room, 0, this.edges.length, edge => featureCmp(edge.from, feature) < 0);
    const end = partitionPoint(this.edges.room, 0, this.edges.length, edge => featureCmp(edge.from, feature) <= 0);
    return subarray(this.edges.room, start, end);
  }

  static default(): FeatureEdges {
    "use inline";
    return new FeatureEdges(new Vec<FeatureEdge>(), new Vec<[Feature, Feature]>());
  }
}
