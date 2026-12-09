import { $close, $open, $random, $read } from "./calls.ts";
import { Path } from "./descriptor.ts";
import { $hide, $mask, $opaque } from "./primitives.ts";

export declare function declassify<T>(x: T): T;

/** All ones if it holds. */
export function mask64(holds: boolean): u64 {
  "use inline";
  return $mask(holds);
}

export function mask32(holds: boolean): i32 {
  "use inline";
  return int($mask(holds) & 0xffffffffn) | 0;
}

export function opaque(x: u64): u64 {
  "use inline";
  return $opaque(x);
}

export function conceal(bytes: Uint8Array): Secret<Uint8Array> {
  const hidden: Secret<Uint8Array> = new Uint8Array(bytes.length);
  hidden.set(bytes);
  $hide(hidden);
  return hidden;
}

/** For Linux before 3.17 */
function readDevice(into: Uint8Array): int {
  "use cold";
  const fd = $open(-100, Path.of("/dev/urandom")!, 0, 0), n = $read(fd, into);
  $close(fd);
  return n;
}

export function fillRandomly(bytes: Uint8Array): void {
  for (let rest = bytes; rest.length > 0; ) {
    const asked = $random(rest), n = asked === -38 ? readDevice(rest) : asked;
    check(n > 0 || n === -4);
    rest = rest.subarray(Math.max(n, 0));
  }
  $hide(bytes);
}
