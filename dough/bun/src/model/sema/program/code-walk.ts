"use on demand";
import { vecOf } from "../../../../rust/vec.ts";
import type { CodeWalk } from "../../../sema/program/code-walk.ts";

/** See `spawn_scoped_aside`. */
export function readByPlugin(it: Pinned<CodeWalk>): void {
  const state = it.state.lock();
  let stateLives = true;
  try {
    const index = state.unsynchronizedValue.toReadByPlugin.popFront();
    if (index === null) return;
    state.unsynchronizedValue.inProgress++;
    stateLives = false;
    state.drop();
    it.read(vecOf([index]));
    return;
  } finally {
    if (stateLives) state.drop();
  }
}
