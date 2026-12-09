"use on demand";
import { callInternal } from "../../../../rust/script.ts";

export function stopAllForReload(): void {
  callInternal("stopCronJobs", []);
}
