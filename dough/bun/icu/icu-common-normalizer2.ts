// Made by tools/from-rust/bun.sh.
import { Normalizer2 } from "./records-7.ts";
import { UNormalization2Mode } from "./records-10.ts";
import { normalizer2ImplSpanDecomposed } from "./icu-common-normalizer2impl-2.ts";
import { normalizer2ImplIsComposed } from "./icu-common-normalizer2impl-3.ts";

export function normalizer2IsNormalized(normalizer2: Normalizer2, s: Lasting<u16[]>): boolean {
  "use inline";
  const x = normalizer2.mode;
  if (x === UNormalization2Mode.Compose) return normalizer2ImplIsComposed(normalizer2.impl_, s);
  return normalizer2ImplSpanDecomposed(normalizer2.impl_, s, 0) === s.length;
}
