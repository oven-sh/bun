"use on demand";
import { waitForEvents } from "../../../../rust/testing.ts";
import { exit } from "../../core.ts";
import { flush } from "../../core/output.ts";

export function exitOrWatch(code: u8, watch: boolean): never {
  "use inline";
  while (watch) {
    flush();
    waitForEvents();
  }
  exit(code);
}
