"use on demand";
import { offsetWithin, u64 } from "dough";
import { ExternalSlice, ExternalSliceU64 } from "../../install-types/resolver-hooks.ts";
import type { PackageVersion } from "../../install/npm.ts";

export function init<T>(buf: Lasting<T[]>, part: Lasting<T[]>): ExternalSlice<T> {
  "use inline";
  return ExternalSlice.new(Math.max(offsetWithin(buf, part), 0) >>> 0, part.length);
}

export function init_PackageVersion(
  buf: Lasting<PackageVersion[]>,
  part: Lasting<PackageVersion[]>,
): ExternalSlice<Pinned<PackageVersion>> {
  "use inline";
  return ExternalSlice.newPackageVersion(Math.max(offsetWithin(buf, part), 0) >>> 0, part.length);
}

export function init_U64(buf: Lasting<u64[]>, part: Lasting<u64[]>): ExternalSliceU64 {
  "use inline";
  return ExternalSliceU64.new(Math.max(offsetWithin(buf, part), 0) >>> 0, part.length);
}
