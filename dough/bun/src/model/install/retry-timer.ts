"use on demand";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { after } from "../../../rust/script.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { INBOX } from "../../install/package-manager.ts";
import { wake } from "./package-manager-real.ts";
import type { Instant } from "../std/time.ts";

export function wakeAt(deadline: Instant): boolean {
  "use inline";
  after((Number(saturatingSubU64(deadline, nanoseconds(true))) / 1000000000) * 1000, () => {
    wake(INBOX);
  });
  return true;
}
