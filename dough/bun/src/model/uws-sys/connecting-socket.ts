"use on demand";
import type { UsSocketT } from "./us-socket.ts";

export function connectingSocketClose(self: Pinned<UsSocketT>): void {
  self.closeNow();
}

export function connectingSocketExtPtr<T>(self: Pinned<UsSocketT>): T | null {
  return self.extPtr<T>();
}

export function connectingSocketGetDnsError(self: Pinned<UsSocketT>): i32 {
  return self.lookupError;
}

export function connectingSocketIsClosed(self: Pinned<UsSocketT>): boolean {
  return self.isClosed();
}

export function connectingSocketIsShutdown(self: Pinned<UsSocketT>): boolean {
  return self.isShutdown();
}

export function connectingSocketShutdown(self: Pinned<UsSocketT>): void {
  self.closeNow();
}
