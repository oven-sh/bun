"use on demand";
import { Join, afterTasks, isInTask } from "../../rust/threads.ts";

export function bunThreadingAfterTasks(it: () => void): void {
  "use inline";
  if (!isInTask()) {
    it();
    return;
  }
  byFirstThread(it);
}

export function byFirstThread(it: () => void): void {
  "use inline";
  const it2 = (given: Join): void => {
    it();
  };
  afterTasks(it2);
}
