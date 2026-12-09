"use on demand";
import { unreachable } from "../../../rust/core.ts";
import { countOfTurns } from "../../../rust/polling.ts";
import { tickLoop, turnLoop } from "../../../rust/testing.ts";
import { pinned } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { TicketAsPostToJs } from "../../ahead.ts";
import type { Load, LoadDeferred, Resolve } from "../../bundler/bundle-v2.ts";
import type { DeferredBatch } from "../../bundler/deferred-batch-task.ts";
import type { Result } from "../../bundler/parse-task.ts";
import type { PostToJs } from "../../event-loop/any-event-loop.ts";
import {
  MiniEventLoop,
  create,
  create_Load,
  create_LoadAnswered,
  create_LoadDeferred,
  create_ParseTaskResult,
  create_Resolve,
  create_ResolveAnswered,
} from "../event-loop.ts";
import { LocalKey } from "../std/thread/local.ts";
import { threadPoolFinishParsers } from "../threading/thread-pool.ts";

const AT_FIRST: boolean = false;

let IS_FOR_SCRIPTS_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function IS_FOR_SCRIPTS(): Pinned<LocalKey<boolean>> {
  return (IS_FOR_SCRIPTS_HERE ??= pinned(new LocalKey<boolean>(AT_FIRST)));
}

export function postTask(to: PostToJs, task: DeferredBatch): void {
  "use inline";
  to.post(create(task));
}

export function postTask_Load(to: PostToJs, task: Load): void {
  to.post(create_Load(task));
}

export function postTask_LoadAnswered(to: PostToJs, task: Load): void {
  to.post(create_LoadAnswered(task));
}

export function postTask_LoadDeferred(to: PostToJs, task: LoadDeferred): void {
  "use inline";
  to.post(create_LoadDeferred(task));
}

export function postTask_ParseTaskResult(to: PostToJs, task: Pinned<Result>): void {
  to.post(create_ParseTaskResult(task));
}

export function postTask_Resolve(to: PostToJs, task: Resolve): void {
  "use inline";
  to.post(create_Resolve(task));
}

export function postTask_ResolveAnswered(to: PostToJs, task: Resolve): void {
  "use inline";
  to.post(create_ResolveAnswered(task));
}

export const enum AnyEventLoopKind {
  Js,
  Mini,
}
export type AnyEventLoop =
  { readonly kind: AnyEventLoopKind.Js } | { readonly kind: AnyEventLoopKind.Mini; readonly value: Pinned<MiniEventLoop> };

export function anyEventLoopInit(): AnyEventLoop {
  return { kind: AnyEventLoopKind.Mini, value: pinned(MiniEventLoop.init()) };
}

export function anyEventLoopJs(given: unknown): AnyEventLoop {
  return { kind: AnyEventLoopKind.Js };
}

export function anyEventLoopJsPoster(self: AnyEventLoop): PostToJs | null {
  "use inline";
  return self.kind === AnyEventLoopKind.Js ? new TicketAsPostToJs() : null;
}

export function anyEventLoopTick(self: AnyEventLoop, context: unknown): void {
  if (self.kind === AnyEventLoopKind.Mini) {
    self.value.tickOnce(context);
    return;
  }
  if (!threadPoolFinishParsers()) turnLoop(false);
  tickLoop();
}

export const enum EventLoopHandleKind {
  Js,
  Mini,
}
export type EventLoopHandle =
  { readonly kind: EventLoopHandleKind.Js } | { readonly kind: EventLoopHandleKind.Mini; readonly value: Pinned<MiniEventLoop> };

function eventLoopHandleMini(self: EventLoopHandle): Pinned<MiniEventLoop> {
  "use inline";
  if (self.kind !== EventLoopHandleKind.Mini) unreachable();
  return self.value;
}

export function eventLoopHandleJsCurrent(): EventLoopHandle {
  const localkey = IS_FOR_SCRIPTS();
  localkey.value = true;
  return eventLoopHandleLeakMini();
}

export function eventLoopHandleLeakMini(): EventLoopHandle {
  return { kind: EventLoopHandleKind.Mini, value: pinned(MiniEventLoop.init()) };
}

export function eventLoopHandleInitMini(mini: Pinned<MiniEventLoop>): EventLoopHandle {
  return { kind: EventLoopHandleKind.Mini, value: mini };
}

export function eventLoopHandleIterationNumber(self: EventLoopHandle): u64 {
  "use inline";
  const localkey = IS_FOR_SCRIPTS();
  if (localkey.value) return countOfTurns();
  return eventLoopHandleMini(self).loop_.iterationNumber();
}

export function eventLoopHandleTick(self: EventLoopHandle, context: unknown): void {
  eventLoopHandleMini(self).tickOnce(context);
}

export function eventLoopHandleTickOnce(self: EventLoopHandle, context: unknown): void {
  "use inline";
  eventLoopHandleMini(self).tickWithoutIdle(context);
}
