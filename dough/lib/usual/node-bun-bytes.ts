import { $bytesFrom, $withBytes } from "./digests.ts";
import { $Uint8Array } from "./typed.ts";

export function allocUnsafe(size: int): $Uint8Array {
  return $Uint8Array.$of(new Uint8Array(size));
}

export function indexOfLine<T>(data: T, offset: number = 0): number {
  return $withBytes(data, "", (bytes): number => bytes.indexOf(10, Math.max(Math.trunc(offset) || 0, 0)));
}

export function concatArrayBuffers<L>(list: L, most: number = Infinity, isView?) {
  const parts: Uint8Array[] = [];
  let size: int = 0, at: int = 0;
  for (const it of list) parts.push($bytesFrom(it)), (size += parts[parts.length - 1].length);
  const made = $Uint8Array.$of(new Uint8Array(most < size ? Math.trunc(most) : size));
  for (const part of parts) made.$all().set(part.subarray(0, made.length - at), at), (at = Math.min(at + part.length, made.length));
  return isView === undefined || isView === false ? made.buffer : made;
}
