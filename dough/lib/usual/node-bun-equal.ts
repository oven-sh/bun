import { $isAlikeForBun } from "./sameness.ts";

export function deepEquals<A, B>(a: A, b: B, isStrict: boolean = false): boolean {
  return $isAlikeForBun(a, b, isStrict);
}
