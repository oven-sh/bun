"use on demand";
import { callInternal, isTrue } from "../../../rust/script.ts";

export function isAllowedToUseInternalTestingApis(): boolean {
  return isTrue(callInternal("exposesInternals", []));
}
