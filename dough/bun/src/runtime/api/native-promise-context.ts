"use on demand";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { Bun__NativePromiseContext__create, Bun__NativePromiseContext__takeHeld } from "../../model/runtime/api/native-promise-context.ts";
import type { RefPtr } from "../../ptr/index.ts";
import { ParkedBuild } from "./jsbundler.ts";

/**
 * Must match Bun::NativePromiseContext::Tag in NativePromiseContext.h.
 * One entry per concrete native type — the tag is packed into the pointer's
 * upper bits via CompactPointerTuple so the cell stays at one pointer of
 * storage beyond the JSCell header.
 */
export const enum Tag {
  HTTPServerRequestContext,
  HTTPSServerRequestContext,
  DebugHTTPServerRequestContext,
  DebugHTTPSServerRequestContext,
  HTTPServerMuxRequestContext,
  HTTPSServerMuxRequestContext,
  DebugHTTPServerMuxRequestContext,
  DebugHTTPSServerMuxRequestContext,
  HTMLRewriterSuspension,
  /**
   * Task-only tag (never a context cell): drops the last ref of a
   * `RewriterPipe` on behalf of a `PipePin`.
   */
  HTMLRewriterPipeFree,
  /** The pump of an S3 stream upload (`NetworkSink`). */
  S3UploadStream,
  /** A `Bun.build()` call that waits for `setup()`. */
  ParkedBuild,
}

export const PARKED_BUILD_TAG: Tag = Tag.ParkedBuild;

/**
 * The cell owns `ctx` until `take()` transfers it back
 * or GC runs the destructor (which defers to `DeferredDerefTask`). `held`
 * is visited by the cell, so whatever GC object keeps `ctx` alive can ride
 * along for as long as the promise can settle; pass `JSValue.ZERO` when
 * nothing needs rooting.
 */
export function create(ctx: Pinned<RefPtr<ParkedBuild>>, held: JSValue): JSValue {
  return Bun__NativePromiseContext__create(ctx.intoRaw(ParkedBuild), ParkedBuild.TAG, held);
}

/** Clears the cell's `held` slot and returns its old value (`JSValue.ZERO` if it was empty). */
export function takeHeld(cell: JSValue): JSValue {
  "use inline";
  return Bun__NativePromiseContext__takeHeld(cell);
}
