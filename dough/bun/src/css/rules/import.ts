"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { MediaList } from "../media-query.ts";
import type { Printer } from "../printer.ts";
import { blockToCss as rulesBlockToCss } from "./index.ts";
import { type LayerName, blockToCss as layerBlockToCss } from "./layer.ts";
import {
  type SupportsCondition,
  SupportsConditionKind,
  blockToCss as supportsBlockToCss,
  supportsConditionDeepClone,
  supportsConditionEql,
  supportsConditionToCss,
} from "./supports.ts";

/** Layer slot of `ImportConditions.layer`. */
export class Layer implements Value {
  constructor(
    /** PERF: null pointer optimizaiton, nullable */
    readonly v: Pinned<LayerName> | null,
  ) {}

  deepClone(): Layer {
    "use inline";
    const v = this.v;
    return new Layer(v !== null ? v.deepClone() : null);
  }

  eql(other: Layer): boolean {
    const a = this.v;
    const b = other.v;
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    if (!(a !== null && b !== null)) unreachable();
    return a.eql(b);
  }
}

/** The conditions of an `ImportRule`. */
export class ImportConditions implements Value {
  constructor(
    /** An optional cascade layer name, or `null` for an anonymous layer. */
    readonly layer: Layer | null,
    /** An optional `supports()` condition. */
    readonly supports: SupportsCondition | null,
    /** A media query. */
    readonly media: Inline<Pinned<MediaList>>,
  ) {}

  hasAnonymousLayer(this: Pinned<ImportConditions>): boolean {
    "use inline";
    const l = this.layer;
    if (l !== null && l.v === null) return true;
    return false;
  }

  deepClone(this: Pinned<ImportConditions>): ImportConditions {
    const layer = this.layer;
    const layer2 = layer !== null ? layer.deepClone() : null;
    const supportsCondition = this.supports;
    return new ImportConditions(
      layer2,
      supportsCondition !== null ? supportsConditionDeepClone(supportsCondition) : null,
      this.media.deepClone(),
    );
  }

  toCss(this: Pinned<ImportConditions>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const lyr = this.layer;
    if (lyr !== null) {
      const result = dest.writeStrString(" layer");
      if (result instanceof ThrownPrintErr) return result;
      const l = lyr.v;
      if (l !== null) {
        const writeChar = dest.writeChar(ch("("));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = l.toCss(dest);
        if (css instanceof ThrownPrintErr) return css;
        const destWriteChar = dest.writeChar(ch(")"));
        if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      }
    }
    const sup = this.supports;
    if (sup !== null) {
      const result = dest.writeStrString(" supports");
      if (result instanceof ThrownPrintErr) return result;
      if (sup.kind === SupportsConditionKind.Declaration) {
        const css = supportsConditionToCss(sup, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const writeChar = dest.writeChar(ch("("));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = supportsConditionToCss(sup, dest);
        if (css instanceof ThrownPrintErr) return css;
        const destWriteChar = dest.writeChar(ch(")"));
        if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      }
    }
    if (this.media.mediaQueries.length !== 0) {
      const result = dest.writeChar(ch(" "));
      if (result instanceof ThrownPrintErr) return result;
      const css = this.media.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  /** Prints `body` in the `@media` and `@supports` blocks that stand for these conditions. */
  conditionalBlocksToCss(
    this: Pinned<ImportConditions>,
    dest: Pinned<Printer>,
    body: (a: Pinned<Printer>) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    const supports = (d: Pinned<Printer>): true | ThrownPrintErr => {
      const condition = this.supports;
      if (condition !== null) return supportsBlockToCss(condition, d, body);
      return body(d);
    };
    if (this.media.mediaQueries.length === 0) return supports(dest);
    return rulesBlockToCss(this.media, dest, supports);
  }

  /** Prints `body` in the `@media`, `@supports` and `@layer` blocks that stand for these conditions. */
  blocksToCss(
    this: Pinned<ImportConditions>,
    dest: Pinned<Printer>,
    body: (a: Pinned<Printer>) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    return this.conditionalBlocksToCss(dest, (d: Pinned<Printer>): true | ThrownPrintErr => {
      const layer = this.layer;
      if (layer !== null) {
        const result = layerBlockToCss(layer.v, d, body);
        if (result instanceof ThrownPrintErr) return result;
        return true;
      }
      const result2 = body(d);
      if (result2 instanceof ThrownPrintErr) return result2;
      return true;
    });
  }

  layerName(this: Pinned<ImportConditions>): Pinned<LayerName> | null {
    "use inline";
    const layer = this.layer;
    if (layer === null) return null;
    return layer.v;
  }

  static layersEql(lhs: Pinned<ImportConditions>, rhs: Pinned<ImportConditions>): boolean {
    const a = lhs.layer;
    const b = rhs.layer;
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    if (!(a !== null && b !== null)) unreachable();
    return a.eql(b);
  }

  static supportsEql(lhs: Pinned<ImportConditions>, rhs: Pinned<ImportConditions>): boolean {
    const a = lhs.supports;
    const b = rhs.supports;
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    if (!(a !== null && b !== null)) unreachable();
    return supportsConditionEql(a, b);
  }
}

/** A [@import](https://drafts.csswg.org/css-cascade/#at-import) rule. */
export class ImportRule implements Value {
  constructor(
    /** The url to import. */
    readonly url: Bytes,
    /** The layer, `supports()` condition and media query. */
    readonly conditions: Inline<Pinned<ImportConditions>>,
    /**
     * This is default initialized to 2^32 - 1 when parsing.
     * If we are bundling, this will be set to the index of the corresponding ImportRecord
     * created for this import rule.
     */
    public importRecordIdx: u32,
  ) {}

  hasConditions(this: Pinned<ImportRule>): boolean {
    "use inline";
    return this.conditions.layer !== null || this.conditions.supports !== null || this.conditions.media.mediaQueries.length !== 0;
  }

  deepClone(this: Pinned<ImportRule>): ImportRule {
    "use inline";
    return new ImportRule(this.url, this.conditions.deepClone(), this.importRecordIdx);
  }

  toCss(this: Pinned<ImportRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    return ruleToCss(this.url, this.conditions, dest);
  }
}

export function ruleToCss(url: Bytes, conditions: Pinned<ImportConditions> | null, dest: Pinned<Printer>): true | ThrownPrintErr {
  const result = dest.writeStrString("@import ");
  if (result instanceof ThrownPrintErr) return result;
  const serializeString = dest.serializeString(url);
  if (serializeString instanceof ThrownPrintErr) return serializeString;
  if (conditions !== null) {
    const css = conditions.toCss(dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  return dest.writeStrString(";");
}
