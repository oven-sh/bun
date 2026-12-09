import { $enqueue } from "../async.ts";

/** What `AsyncLocalStorage` holds where the program is */
export class $Context {
  /** Those that have been disabled here */
  readonly masked: int[] = [];

  constructor(
    readonly owner: int,
    readonly value: unknown,
    readonly outer: $Context | null,
  ) {}
}

let current: $Context | null = null;

export function $context(): $Context | null {
  return current;
}

export function $enterContext(context: $Context | null): void {
  current = context;
}

export function $within<R>(context: $Context | null, run: () => R): R {
  const before = current;
  current = context;
  try {
    return run();
  } finally {
    current = before;
  }
}

export function $inContext(step: Own<$Step>): $Step {
  const context = current;
  return () => $within(context, step);
}

export function $later(step: Own<$Step>): void {
  $enqueue($inContext(step));
}

export function queueMicrotask(job: Own<$Step>): void {
  $later(job);
}
