"use on demand";
import { Ref } from "../../../rust/core.ts";
import { laterForAll } from "../../../rust/script.ts";
import { areParsersOut } from "../../../rust/threads.ts";
import { type Posted, PostedKind } from "../../event-loop/any-event-loop.ts";
import type { Invocation } from "../../js-parser-jsc/macro.ts";
import type { HotReloadTask } from "../../jsc/hot-reloader.ts";
import { newTask, newTask_HotReloadTask, newTask_PendingReloadEvent } from "../event-loop.ts";
import { byFirstThread } from "../threading.ts";
import { threadPoolAfterParsers } from "../threading/thread-pool.ts";
import type { PendingReloadEvent } from "../../runtime/bake/dev-server/hot-reload-event.ts";

export function vmHandlePost_HotReloadTask(task: Gc<Ref<HotReloadTask>>): Posted<Gc<Ref<HotReloadTask>>> {
  "use inline";
  laterForAll(newTask_HotReloadTask(task));
  return { kind: PostedKind.Queued };
}

export function vmHandlePost(task: Invocation): Posted<Invocation> {
  "use inline";
  laterForAll(newTask(task));
  return { kind: PostedKind.Queued };
}

export function vmHandlePost_PendingReloadEvent(task: Pinned<PendingReloadEvent>): Posted<Pinned<PendingReloadEvent>> {
  "use inline";
  laterForAll(newTask_PendingReloadEvent(task));
  return { kind: PostedKind.Queued };
}

export function ticketPost(task: () => void): void {
  "use inline";
  if (areParsersOut()) {
    threadPoolAfterParsers(() => {
      laterForAll(task);
    });
    return;
  }
  byFirstThread(() => {
    laterForAll(task);
  });
}

export function ticketPostToJsPost(task: () => void): Posted<() => void> {
  "use inline";
  ticketPost(task);
  return { kind: PostedKind.Queued };
}
