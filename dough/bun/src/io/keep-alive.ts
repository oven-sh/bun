"use on demand";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { eventLoopCtxLoopRef, eventLoopCtxLoopUnref } from "./index.ts";

export const enum Status {
  Active,
  Inactive,
  Done,
}

/** Prevent a poll from keeping the process alive. */
export function keepAliveUnref(self: Aim<Status>): void {
  if (aimed<Status>(self) !== Status.Active) return;
  aim<Status>(self, Status.Inactive);
  eventLoopCtxLoopUnref();
}

/** Allow a poll to keep the process alive. */
export function keepAliveRef(self: Aim<Status>): void {
  if (aimed<Status>(self) !== Status.Inactive) return;
  aim<Status>(self, Status.Active);
  eventLoopCtxLoopRef();
}
