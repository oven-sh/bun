"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec } from "../../rust/vec.ts";
import type { Ordinal } from "../bun-core/util.ts";
import { type Cow, cowDeref_U8s } from "../model/alloc/borrow.ts";
import type { Loaded, ParseUrl, ParseUrlResultHint, SourceMapLoadHint } from "./index.ts";
import { InternalSourceMap, type ObjectBrace } from "./internal-source-map.ts";
import { List, Mapping } from "./mapping.ts";

/**
 * ParsedSourceMap can be acquired by different threads via the thread-safe
 * source map store (SavedSourceMap), so the reference count must be thread-safe.
 */
export class ParsedSourceMap implements Value {
  constructor(
    readonly mappings: Inline<Pinned<List>>,
    /**
     * Set when this map's mappings are backed by an InternalSourceMap blob
     * instead of a materialized `Mapping.List`.
     */
    readonly internal: Cow<Bytes, Pinned<Buf>> | null,
    /**
     * If this is empty, this implies that the source code is a single file
     * transpiled on-demand. If there are items, then it means this is a file
     * loaded without transpilation but with external sources. This array
     * maps `sourceIndex` to the correct filename.
     */
    readonly externalSourceNames: Inline<Pinned<Vec<Bytes>>>,
    /** Set for a map of the standalone module graph: what its source code is read from. */
    public standaloneModuleGraph: Loaded | null,
  ) {}

  moved(): ParsedSourceMap {
    return new ParsedSourceMap(this.mappings.moved(), this.internal, this.externalSourceNames.moved(), this.standaloneModuleGraph);
  }

  static default(): ParsedSourceMap {
    "use inline";
    return new ParsedSourceMap(
      /* mappings */ List.default(),
      /* internal */ null,
      /* externalSourceNames */ new Vec<Bytes>(),
      /* standaloneModuleGraph */ null,
    );
  }

  /**
   * Construct a `ParsedSourceMap` whose mappings are backed by an
   * `InternalSourceMap` blob (e.g. one embedded in a `bun build --compile`
   * executable's standalone module graph) instead of a materialized
   * `mapping::List`.
   */
  static fromInternal(blob: Cow<Bytes, Pinned<Buf>>): ParsedSourceMap {
    "use inline";
    return new ParsedSourceMap(
      /* mappings */ List.default(),
      /* internal */ blob,
      /* externalSourceNames */ new Vec<Bytes>(),
      /* standaloneModuleGraph */ null,
    );
  }

  getInternal(this: Pinned<ParsedSourceMap>): InternalSourceMap | null {
    const cow = this.internal;
    if (cow === null) return null;
    return InternalSourceMap.new(cowDeref_U8s(cow));
  }

  findMapping(this: Pinned<ParsedSourceMap>, line: Ordinal, column: Ordinal): Mapping | null {
    "use inline";
    const ism = this.getInternal();
    if (ism !== null) return ism.find(line, column);
    return this.mappings.find(line, column);
  }

  /** Every mapping, in generated order. */
  forEachMapping(this: Pinned<ParsedSourceMap>, each: (a: Mapping) => void): void {
    const ism = this.getInternal();
    if (ism !== null) {
      ism.forEach(each);
      return;
    }
    const generated = this.mappings.generated();
    const original = this.mappings.original();
    const sourceIndex = this.mappings.sourceIndex();
    const end = generated.length;
    for (let i = 0; i < end; i++) each(new Mapping(generated[i], original[i], sourceIndex[i], /* nameIndex */ -1));
  }

  /** The mappings of the braces of object literals, if the printer marked them. */
  forEachObjectBrace(this: Pinned<ParsedSourceMap>, each: (a: ObjectBrace) => void): void {
    "use inline";
    const ism = this.getInternal();
    if (ism !== null) ism.forEachObjectBrace(each);
  }
}

/**
 * An erased source provider: the raw FFI handle plus the `getSourceMap`
 * dispatch monomorphized for its concrete type. Recovered from a
 * `SourceContentPtr`, or stored whole where the pair must travel
 * together (`SavedSourceMap`'s provider entries).
 */
export class AnySourceProvider implements Value {
  constructor(
    readonly ptr: unknown,
    readonly getSourceMap: (a: unknown, b: Bytes, c: SourceMapLoadHint, d: ParseUrlResultHint) => ParseUrl | null,
  ) {}

  withGetSourceMap(sourceFilename: Bytes, loadHint: SourceMapLoadHint, result: ParseUrlResultHint): ParseUrl | null {
    return this.getSourceMap(this.ptr, sourceFilename, loadHint, result);
  }
}
