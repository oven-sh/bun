"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { usizeOf } from "../../rust/integers.ts";
import { type Aim, ToPlace, aim, aimed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import type { Source } from "../ast/index.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import type { Ordinal } from "../bun-core/util.ts";
import {
  type IdentityContext,
  type OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../collections/identity-context.ts";
import { type HashMap, zigHashMapHashMapU64SavedSourceMapValueIdentityContextU64Default_Default } from "../collections/zig-hash-map.ts";
import type { ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import { CowKind } from "../model/alloc/borrow.ts";
import {
  ParseUrl,
  type ParseUrlResultHint,
  ParseUrlResultHintKind,
  SourceContentHandling,
  SourceMapLoadHint,
  setPath,
} from "../sourcemap/index.ts";
import { InternalSourceMap } from "../sourcemap/internal-source-map.ts";
import { Lookup, type Mapping } from "../sourcemap/mapping.ts";
import { type AnySourceProvider, ParsedSourceMap } from "../sourcemap/parsed-source-map.ts";
import { GuardedBy } from "../threading/guarded.ts";
import { hash } from "../wyhash/index.ts";

function getValueOfValue(value: SavedSourceMapValue): Bytes {
  switch (value.kind) {
    case ValueKind.Internal:
      return value.value;
    default:
      unreachable();
  }
}

function getValueOfValue_2(value: SavedSourceMapValue): Pinned<ParsedSourceMap> {
  switch (value.kind) {
    case ValueKind.Parsed:
      return value.value;
    default:
      unreachable();
  }
}

function getValueOfValue_3(value: SavedSourceMapValue): AnySourceProvider {
  switch (value.kind) {
    case ValueKind.Provider:
      return value.value;
    default:
      unreachable();
  }
}

export class SavedSourceMap implements Value {
  constructor(
    readonly map: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>>,
          HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>
        >
      >
    >,
  ) {}

  moved(): SavedSourceMap {
    return new SavedSourceMap(this.map.moved());
  }

  become(this: Pinned<SavedSourceMap>, other: SavedSourceMap): void {
    this.map.become(other.map);
  }

  static default(): Pinned<SavedSourceMap> {
    "use inline";
    return new SavedSourceMap(
      GuardedBy.default<
        Pinned<HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>>,
        HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>
      >(zigHashMapHashMapU64SavedSourceMapValueIdentityContextU64Default_Default).moved(),
    );
  }

  putParsed(this: Pinned<SavedSourceMap>, path: Bytes, map: Pinned<ParsedSourceMap>): void {
    this.putValue(path, { kind: ValueKind.Parsed, value: map });
  }

  putMappings(this: Pinned<SavedSourceMap>, source: Pinned<Source>, mappings: Pinned<MutableString>): true | ThrownJsPrinterErrorError {
    const incoming = InternalSourceMap.new(mappings.list.bytes());
    if (incoming === null) return true;
    // --hot can re-read a file mid-rewrite (truncate + write) and transpile
    // a comment-only prefix into a 0-mapping map. Overwriting a real map
    // with that would make any still-unreported error from the previous
    // transpile remap against nothing and leak transpiled coords. A map
    // with no mappings can never answer a lookup, so dropping it is never
    // worse than installing it.
    let kept: Pinned<
      GuardedBy<
        Pinned<HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>>,
        HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>
      >
    > | null = null;
    let holds: boolean;
    try {
      let holds2 = usizeOf(incoming.mappingCount) === 0;
      if (holds2) {
        const made = this.map.lock();
        kept = made;
        holds2 = made.unsynchronizedValue.containsKey(hash(source.path.text), identityContextCtxHash_U64);
      }
      holds = holds2;
    } finally {
      if (kept !== null) kept.drop();
    }
    if (holds) return true;
    const blob = mappings.list.bytes();
    this.putValue(source.path.text, { kind: ValueKind.Internal, value: blob });
    return true;
  }

  putValue(this: Pinned<SavedSourceMap>, path: Bytes, value: SavedSourceMapValue): void {
    using made = this.map.lock();
    made.unsynchronizedValue.insert(hash(path), value);
  }

  getWithContent(this: Pinned<SavedSourceMap>, path: Bytes, hint: ParseUrlResultHint): ParseUrl {
    const h = hash(path);
    const map = this.map.lock();
    let mapLives = true;
    try {
      const i = map.unsynchronizedValue.getIndex(h, identityContextCtxHash_U64, identityContextCtxEql_U64);
      let mapping: Aim<SavedSourceMapValue> | null;
      if (i !== null) {
        mapping =
          map.unsynchronizedValue.slots.room[i] !== null
            ? new ToPlace<SavedSourceMapValue>(
                () => map.unsynchronizedValue.slots.room[i]![1],
                value2 => {
                  map.unsynchronizedValue.slots.room[i] = [map.unsynchronizedValue.slots.room[i]![0], value2];
                },
              )
            : null;
      } else {
        mapping = null;
      }
      if (mapping === null) return ParseUrl.default();
      const mappingAimed = aimed<SavedSourceMapValue>(mapping);
      let provider: AnySourceProvider;
      switch (mappingAimed.kind) {
        case ValueKind.Internal: {
          // Wraps the blob: no VLQ decode, no `Mapping.List`.
          const old = getValueOfValue(aimed(mapping));
          aim<SavedSourceMapValue>(mapping, { kind: ValueKind.Internal, value: NOTHING });
          const blob = pinned(Buf.of(old));
          const map = pinned(ParsedSourceMap.fromInternal({ kind: CowKind.Owned, value: blob }));
          aim<SavedSourceMapValue>(mapping, { kind: ValueKind.Parsed, value: map });
          return new ParseUrl(map, null, null);
        }
        case ValueKind.Parsed:
          return new ParseUrl(getValueOfValue_2(aimed(mapping)), null, null);
        case ValueKind.Provider:
          provider = getValueOfValue_3(aimed(mapping));
          break;
      }
      mapLives = false;
      map.drop();
      // Not under the lock: this parses JSON. The handle's owner unregisters it before freeing it.
      const parse = provider.withGetSourceMap(path, SourceMapLoadHint.None, hint);
      if (parse !== null) {
        const parsedMap = parse.map;
        if (parsedMap !== null) {
          this.putParsed(path, parsedMap);
          return parse;
        }
      }
      using map2 = this.map.lock();
      // does not have a valid source map. let's not try again
      map2.unsynchronizedValue.remove(h);
      // Store path for a user note.
      record(path);
      return ParseUrl.default();
    } finally {
      if (mapLives) map.drop();
    }
  }

  get(this: Pinned<SavedSourceMap>, path: Bytes): Pinned<ParsedSourceMap> | null {
    return this.getWithContent(path, { kind: ParseUrlResultHintKind.MappingsOnly }).map;
  }

  resolveMapping(
    this: Pinned<SavedSourceMap>,
    path: Bytes,
    line: Ordinal,
    column: Ordinal,
    sourceHandling: SourceContentHandling,
  ): Lookup | null {
    const parse = this.getWithContent(
      path,
      sourceHandling === SourceContentHandling.NoSourceContents
        ? { kind: ParseUrlResultHintKind.MappingsOnly }
        : { kind: ParseUrlResultHintKind.All, line: Math.max(line, 0), column: Math.max(column, 0), includeNames: false },
    );
    const map = parse.map;
    if (map === null) return null;
    const m = parse.mapping;
    let mapping: Mapping;
    if (m !== null) {
      mapping = m;
    } else {
      // Pass `line`/`column` straight
      // through. `SourceMap.Ordinal` is a re-export of `Ordinal`;
      // round-tripping via `from_zero_based(x.zero_based())` debug-asserts
      // on the legitimate INVALID (-1) sentinel.
      const mapping2 = map.findMapping(line, column);
      if (mapping2 === null) return null;
      mapping = mapping2;
    }
    return new Lookup(mapping, map, parse.sourceContents);
  }
}

export const enum ValueKind {
  /** The `InternalSourceMap` blob of a module that the runtime transpiled. */
  Internal,
  /** A lazy external source provider. The FFI handle in it is borrowed. */
  Provider,
  Parsed,
}
export type SavedSourceMapValue =
  | { readonly kind: ValueKind.Internal; readonly value: Bytes }
  | { readonly kind: ValueKind.Provider; readonly value: AnySourceProvider }
  | { readonly kind: ValueKind.Parsed; readonly value: Pinned<ParsedSourceMap> };

function record(path: Bytes): void {
  "use inline";
  setPath(path);
}
