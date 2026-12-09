import { ch } from "dough";
import { Vec8 } from "../rust/bytes.ts";
import { saturatedI32 } from "../rust/numbers.ts";
import { VLQ_MAX_IN_BYTES, storeVlq } from "./vlq.ts";
import { Error } from "./errors.ts";

/**
 * Coordinates in source maps are stored using relative offsets for size
 * reasons. When joining together chunks of a source map that were emitted
 * in parallel for different parts of a file, we need to fix up the first
 * segment of each chunk to be relative to the end of the previous chunk.
 */
export class SourceMapState implements Value {
  constructor(
    /**
     * This isn't stored in the source map. It's only used by the bundler to join
     * source map chunks together correctly.
     */
    public generatedLine: i32,
    /** These are stored in the source map in VLQ format. */
    public generatedColumn: i32,
    public sourceIndex: i32,
    public originalLine: i32,
    public originalColumn: i32,
  ) {}

  static initial(): SourceMapState {
    return new SourceMapState(0, 0, 0, 0, 0);
  }

  copy(): SourceMapState {
    return new SourceMapState(this.generatedLine, this.generatedColumn, this.sourceIndex, this.originalLine, this.originalColumn);
  }

  become(other: Own<SourceMapState>): void {
    this.generatedLine = other.generatedLine;
    this.generatedColumn = other.generatedColumn;
    this.sourceIndex = other.sourceIndex;
    this.originalLine = other.originalLine;
    this.originalColumn = other.originalColumn;
  }
}

export class ParseFail implements Value {
  constructor(
    readonly loc: i32,
    readonly err: Error,
  ) {}
}

/**
 * The sourcemap spec says line and column offsets are zero-based.
 *
 * `repr(C)` pins the field order to `[lines, columns]` so the SIMD mappings
 * decoder (highway_sourcemap.cpp) can write `[i32; 2]` pairs that are
 * byte-compatible with this struct and bulk-copy them into the
 * `MultiArrayList` column.
 */
export class LineColumnOffset implements Value {
  constructor(
    /** The zero-based line offset */
    readonly lines: i32,
    /** The zero-based column offset */
    readonly columns: i32,
  ) {}
}

/** This function is extremely hot. */
export function appendMappingToBuffer(buffer: Vec8, lastByte: u8, prevState: SourceMapState, currentState: SourceMapState): void {
  const needsComma = lastByte !== 0 && lastByte !== ch(";") && lastByte !== ch('"');
  const room = buffer.spare(1 + 4 * VLQ_MAX_IN_BYTES);
  room[0] = ch(",");
  let at = storeVlq(room, needsComma ? 1 : 0, saturatedI32(currentState.generatedColumn - prevState.generatedColumn));
  at = storeVlq(room, at, saturatedI32(currentState.sourceIndex - prevState.sourceIndex));
  at = storeVlq(room, at, saturatedI32(currentState.originalLine - prevState.originalLine));
  buffer.commit(storeVlq(room, at, saturatedI32(currentState.originalColumn - prevState.originalColumn)));
}
