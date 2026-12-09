"use on demand";
import type { Any } from "../../../../../../bun/rust/script.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { i32OfFloat } from "../../../../../rust/integers.ts";
import { callInternal, isTrue, listOf, numberOf } from "../../../../../rust/script.ts";
import { mappedList } from "../../../../../rust/vec.ts";
import { latin1, letters } from "dough";
import type { CoreString } from "../../../../bun-core/string/index.ts";
import { genericIndexGet } from "../../../../bun-core/util.ts";
import type { VirtualMachine } from "../../../../jsc/virtual-machine.ts";
import { string_TextOf } from "../../../core/string.ts";

function tell(event: Bytes, server: i32, more: Lasting<Any[]>): void {
  "use inline";
  callInternal("tellOfPages", [latin1(event), genericIndexGet<i32>(server), listOf(more)]);
}

export function bunFrontendDevServerAgentOf(vm: VirtualMachine): VirtualMachine | null {
  "use inline";
  return isTrue(callInternal("arePagesInspected", [])) ? vm : null;
}

export function bunFrontendDevServerAgentNextConnectionId(self: VirtualMachine): i32 {
  "use inline";
  return i32OfFloat(numberOf(callInternal("nextConnectionToPages", [])));
}

export function bunFrontendDevServerAgentNotifyClientConnected(self: VirtualMachine, server: i32, connection: i32): void {
  "use inline";
  tell(letters("clientConnected connectionId"), server, [connection]);
}

export function bunFrontendDevServerAgentNotifyClientDisconnected(self: VirtualMachine, server: i32, connection: i32): void {
  "use inline";
  tell(letters("clientDisconnected connectionId"), server, [connection]);
}

export function bunFrontendDevServerAgentNotifyBundleStart(self: VirtualMachine, server: i32, files: Lasting<CoreString[]>): void {
  const all = mappedList<CoreString, Any>(files, item => string_TextOf(item));
  tell(letters("bundleStart triggerFiles"), server, [listOf(all.all())]);
}

export function bunFrontendDevServerAgentNotifyBundleComplete(self: VirtualMachine, server: i32, milliseconds: number): void {
  "use inline";
  tell(letters("bundleComplete durationMs"), server, [milliseconds]);
}

export function bunFrontendDevServerAgentNotifyBundleFailed(self: VirtualMachine, server: i32, errors: CoreString): void {
  "use inline";
  tell(letters("bundleFailed buildErrorsPayloadBase64"), server, [string_TextOf(errors)]);
}

export function bunFrontendDevServerAgentNotifyClientNavigated(
  self: VirtualMachine,
  server: i32,
  connection: i32,
  url: CoreString,
  route: i32,
): void {
  const route2 = route > -1 ? (route as Any) : undefined;
  tell(letters("clientNavigated connectionId url routeBundleId"), server, [connection, string_TextOf(url), route2]);
}

export function bunFrontendDevServerAgentNotifyConsoleLog(self: VirtualMachine, server: i32, kind: u8, data: CoreString): void {
  "use inline";
  tell(letters("consoleLog kind message"), server, [kind, string_TextOf(data)]);
}
