"use on demand";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, isAsciiUpper, isText } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { containsAny } from "../../bun-core/string/immutable.ts";
import { isTokenChar } from "../mime-type.ts";

/** Returns true unless `name` is lowercase token characters, after the ":" of a pseudo-header (§8.2.1). */
export function isMalformedName(name: Bytes): boolean {
  "use inline";
  const rest = stripPrefix(name, ":") ?? name;
  return rest.length === 0 || !rest.every(x => isTokenChar(x) && !isAsciiUpper(x));
}

/** Returns true if `value` has a NUL, CR or LF (§8.2.1). */
export function isMalformedValue(value: Bytes): boolean {
  return containsAny(value, letters("\u0000\r\n"));
}

/** Returns true for the connection-specific fields that make a block malformed (§8.2.2). `te` depends on its value. */
export function isConnectionSpecific(name: Bytes): boolean {
  "use inline";
  if (
    isText(name, "connection") ||
    isText(name, "keep-alive") ||
    isText(name, "proxy-connection") ||
    isText(name, "transfer-encoding") ||
    isText(name, "upgrade")
  )
    return true;
  return false;
}
