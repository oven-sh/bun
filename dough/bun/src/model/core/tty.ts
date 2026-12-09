"use on demand";
import { Ref } from "../../../rust/core.ts";
import { setRawMode } from "../../../rust/testing.ts";
import { Mode, type SetAttrWhen, type State } from "../../bun-core/tty.ts";

export function setMode(given: Ref<State>, fd: i32, mode: Mode, given2: SetAttrWhen): i32 {
  return setRawMode(fd, mode !== Mode.Normal);
}
