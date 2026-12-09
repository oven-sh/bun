"use on demand";
import { forgetSignal, handleSignal } from "../../../../rust/calls.ts";
import { Ordered } from "dough";
import { FILTER_RUN_SHOULD_ABORT as SHOULD_ABORT } from "../../../ahead.ts";
import { Loop } from "../../uws-sys/loop-.ts";

export function install(): void {
  handleSignal(2, given => {
    forgetSignal(2);
    Ordered.store(SHOULD_ABORT, 0, true);
    Loop.get().wakeup();
  });
}
