import * as P from "./primitives.ts";

let hasHappened: Cache<boolean> = false;

export function noteUnusual(): void {
  "use inline";
  if (P.$isSpecialized()) P.$unusual();
  else hasHappened = true;
}

export function takeUnusual(): boolean {
  const had = hasHappened;
  hasHappened = false;
  return had;
}
