"use on demand";

export function removableBodyEntryPoint<R>(body: () => R): R {
  return body();
}

export function removableBodyEntryPoint_UnitFn(body: () => void): void {
  body();
}
