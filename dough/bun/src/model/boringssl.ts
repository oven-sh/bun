"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { isPeerNamed } from "../../rust/sockets.ts";
import type { SSL } from "./boringssl-sys/boringssl.ts";

export function checkServerIdentity(ssl: SSL, host: Bytes): boolean {
  return isPeerNamed(ssl.value, host);
}
