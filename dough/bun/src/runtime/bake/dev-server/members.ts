"use on demand";
import type { CurrentBundle } from "./index.ts";

export function dropCurrentBundle(currentBundle: Pinned<CurrentBundle>): void {
  const pendingRequest = currentBundle.pendingRequest;
  if (pendingRequest !== null) pendingRequest.drop();
}
