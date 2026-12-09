"use on demand";
import { bunThreadingAfterTasks } from "../../threading.ts";
import { Loop } from "../loop-.ts";

export function usWakeupLoop(given: Pinned<Loop> | null): void {
  bunThreadingAfterTasks(() => {
    Loop.get().wakeup();
  });
}
