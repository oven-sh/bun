"use on demand";
import { letters } from "dough";
import type { HiveRefHandle } from "../../../collections/index.ts";
import type { Reply } from "../../uws-sys/response.ts";

export function anyRequestContextSetDeferredRequest(self: Pinned<Reply>, deferred: HiveRefHandle): void {
  "use inline";
  self.whenAborted(() => {
    deferred.slot().value.onAbort();
  });
}

export function anyRequestContextDetachResponse(self: Pinned<Reply>): void {
  self.clearAborted();
}

export function anyRequestContextEndWithInternalServerError(self: Pinned<Reply>): void {
  "use inline";
  self.writeStatus(letters("500"));
  self.endWithoutBody(true);
}
