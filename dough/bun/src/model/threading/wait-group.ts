"use on demand";
import { finishInstallers } from "../../../rust/threads.ts";
import { runScheduled } from "./thread-pool.ts";

export function waitGroupWait(): void {
  "use inline";
  finishInstallers();
  runScheduled();
}
