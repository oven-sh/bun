"use on demand";
import { pinned } from "../../rust/vec.ts";
import type { Load, Resolve } from "../bundler/bundle-v2.ts";
import type { Result } from "../bundler/parse-task.ts";
import { MiniEventLoop } from "../model/event-loop.ts";
import {
  type AnyEventLoop,
  AnyEventLoopKind,
  type EventLoopHandle,
  EventLoopHandleKind,
  postTask_Load,
  postTask_LoadAnswered,
  postTask_ParseTaskResult,
  postTask_Resolve,
  postTask_ResolveAnswered,
} from "../model/event-loop/any-event-loop.ts";

export abstract class PostToJs {
  abstract post(a: () => void): Posted<() => void>;
}

export function anyEventLoopDefault(): AnyEventLoop {
  return { kind: AnyEventLoopKind.Mini, value: pinned(MiniEventLoop.init()) };
}

/**
 * Wrap an erased `*mut jsc::EventLoop`. (Sibling constructors:
 * `init_mini`, `js_current`; the `*VirtualMachine` form lives in
 * bun_runtime since it must call `vm.eventLoop()`.)
 *
 * `jsEventLoop` is a live erased `*mut jsc::EventLoop` whose owner
 * outlives every dispatch through the returned handle. The pointer is not
 * dereferenced here — it's stored opaquely in `JsEventLoop` and only
 * dereferenced at dispatch sites. A null pointer is a documented sentinel
 * for "never dispatched" placeholders (e.g. struct field initialisers
 * that are overwritten before use).
 */
export function eventLoopHandleInit(jsEventLoop: unknown): EventLoopHandle {
  return { kind: EventLoopHandleKind.Js };
}

/**
 * Result of a weak post to a JS loop from another thread: it was queued, or
 * the loop's VM is closed and the caller has the task back to release on this
 * thread.
 */
export const enum PostedKind {
  Queued,
  Refused,
}
export type Posted<T> = { readonly kind: PostedKind.Queued } | { readonly kind: PostedKind.Refused };

export function postToJsPostBoxed(self: PostToJs, task: Load): void {
  "use inline";
  postTask_Load(self, task);
}

export function postToJsPostBoxed_LoadAnswered(self: PostToJs, task: Load): void {
  "use inline";
  postTask_LoadAnswered(self, task);
}

export function postToJsPostBoxed_ParseTaskResult(self: PostToJs, task: Pinned<Result>): void {
  "use inline";
  postTask_ParseTaskResult(self, task);
}

export function postToJsPostBoxed_Resolve(self: PostToJs, task: Resolve): void {
  "use inline";
  postTask_Resolve(self, task);
}

export function postToJsPostBoxed_ResolveAnswered(self: PostToJs, task: Resolve): void {
  "use inline";
  postTask_ResolveAnswered(self, task);
}
