"use on demand";
import { zeros } from "../../../rust/buf.ts";
import { storedAll } from "../../../rust/pointers.ts";
import { pack8 } from "../../common/members.ts";
import type { ExternalSlice } from "../../install-types/resolver-hooks.ts";
import type { BinRealValue } from "../../install/bin.ts";
import { type ExternalString, STRING_EMPTY } from "../../semver/index.ts";

/** A string is not changed in its place. */
export function initMap(map: ExternalSlice<ExternalString>): BinRealValue {
  const bytes = zeros(8);
  bytes.set(
    storedAll([map], 8, (externalSlice, to, at) => {
      externalSlice.store(to, at);
    }),
  );
  return [pack8(bytes), STRING_EMPTY];
}
