"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { failureOf } from "../../rust/core.ts";
import type { BundleV2 } from "./bundle-v2.ts";
import type { Chunk } from "./chunk.ts";
import { ThrownBundlerErrorError } from "./error.ts";
import { writeEscapedJson as bundlerWriteEscapedJson, writeEscapedJson_VecU8 } from "./index.ts";
import type { LinkerGraph } from "./linker-graph.ts";
import { DiscardingWriter } from "../io/write.ts";

export function countEscapedJson(index: u32, bundle: BundleV2, linkerGraph: Pinned<LinkerGraph>, chunks: Lasting<Pinned<Chunk>[]>): usize {
  const counter = DiscardingWriter.new();
  failureOf(() => bundlerWriteEscapedJson(index, bundle, linkerGraph, chunks, counter), ThrownBundlerErrorError);
  return counter.count;
}

export function writeEscapedJson(
  index: u32,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  chunks: Lasting<Pinned<Chunk>[]>,
  out: Pinned<Buf>,
): void {
  writeEscapedJson_VecU8(index, bundle, linkerGraph, chunks, out);
}
