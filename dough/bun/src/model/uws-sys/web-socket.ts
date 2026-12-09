"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { arrayOver, callInternal, isTrue } from "../../../rust/script.ts";
import { latin1, letters } from "dough";
import { SendStatus } from "../../uws-sys/index.ts";
import type { Opcode } from "../../websocket/frame.ts";

function anyWebSocketAsk(self: Any, what: Bytes, given: Any): boolean {
  "use inline";
  return isTrue(callInternal("askSocketOfPage", [self, latin1(what), given]));
}

export function anyWebSocketSend(self: Any, message: Bytes, given: Opcode, given2: boolean, given3: boolean): SendStatus {
  "use inline";
  if (anyWebSocketAsk(self, letters("send"), arrayOver(message))) return SendStatus.Success;
  return SendStatus.Dropped;
}

export function anyWebSocketSubscribe(self: Any, topic: Bytes): boolean {
  "use inline";
  return anyWebSocketAsk(self, letters("subscribe"), latin1(topic));
}

export function anyWebSocketUnsubscribe(self: Any, topic: Bytes): boolean {
  "use inline";
  return anyWebSocketAsk(self, letters("unsubscribe"), latin1(topic));
}

export function anyWebSocketClose(self: Any): void {
  anyWebSocketAsk(self, letters("terminate"), undefined);
}
