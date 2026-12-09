"use dough";
import { latin1, validUtf8 } from "dough";
import { percentDecoded } from "./url.ts";

const LITERALS = "-._~!$&'()*+,;=:@";

/** It needs no escape, so whoever escapes it wants to get past the router. */
function escapesLiteral(path: string): boolean {
  return path.split("%").slice(1).some(after => {
    const c = latin1(percentDecoded("%" + after.slice(0, 2), true) ?? new Uint8Array(0)) || "%";
    return (c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || LITERALS.includes(c);
  });
}

/** What `path` names in the directory that is served at `prefix`, which ends in a slash. Null if it could be anything outside. */
export function subpath(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return path + "/" === prefix ? "" : null;
  const rest = path.slice(prefix.length);
  const bytes = rest.length >= 4084 || escapesLiteral(rest) ? null : percentDecoded(rest, true);
  const decoded = bytes === null ? null : validUtf8(bytes);
  if (decoded === null || decoded === "") return decoded;
  const segments = decoded.split("/");
  if (segments.length !== rest.split("/").length || ["\0", "\\", ":"].some(c => decoded.includes(c))) return null;
  if (decoded.endsWith("/")) segments.pop();
  return segments.some(s => s === "" || s === "." || s === "..") ? null : decoded;
}
