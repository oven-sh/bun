"use on demand";
import { pinned } from "../../rust/vec.ts";
import { PipeReadScratch } from "../io/pipe-read-scratch.ts";
import { LocalKey } from "./std/thread/local.ts";
import { Loop } from "./uws-sys/loop-.ts";

let SCRATCH_HERE: PerThread<Pinned<LocalKey<Pinned<PipeReadScratch>>> | null> = null;
function SCRATCH(): Pinned<LocalKey<Pinned<PipeReadScratch>>> {
  return (SCRATCH_HERE ??= pinned(new LocalKey<Pinned<PipeReadScratch>>(atFirst())));
}

function atFirst(): Pinned<PipeReadScratch> {
  return PipeReadScratch.new();
}

export function eventLoopCtxLoop(): Pinned<Loop> {
  return Loop.get();
}

export function eventLoopCtxPipeReadScratch(): Pinned<PipeReadScratch> {
  return SCRATCH().value;
}
