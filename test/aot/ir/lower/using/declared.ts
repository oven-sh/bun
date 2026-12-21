// @ts-nocheck
// RUN: lower
// DIAGNOSTIC: TS100311 1

// `bun run` doesn't parse these declarations. TypeScript erases them, with an error that does not count in a file that is not checked.

declare function resource(): Disposable & AsyncDisposable;
declare function kept(): void;

declare using atTopLevel = resource();
{
  declare using inBlock = resource();
}

export async function inFunction() {
  declare using first = resource();
  declare await using second = resource();
  kept();
}
