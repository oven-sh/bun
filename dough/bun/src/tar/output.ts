"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { ThrownTarErrorError } from "./error.ts";

export function outputWrite<T extends Output>(self: T, bytes: Bytes): true | ThrownTarErrorError {
  "use inline";
  if (self instanceof Buf) return vecWrite(self, bytes);
  return self.write(bytes);
}

export type Output = Buf | { write(bytes: Bytes): true | ThrownTarErrorError };

export function vecWrite(self: Pinned<Buf>, bytes: Bytes): true | ThrownTarErrorError {
  "use inline";
  self.reserve(bytes.length);
  self.add(bytes);
  return true;
}

export function write(self: (a: Bytes) => void, bytes: Bytes): true | ThrownTarErrorError {
  "use inline";
  self(bytes);
  return true;
}
