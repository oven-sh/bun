// This function stands for native code of the engine. A stack trace does not name it.
declare var $visibility: "Public" | "Private" | "PrivateRecursive";
declare function $call<R>(f: unknown, thisArg: unknown, ...args: unknown[]): R;
declare function $isCallable(value: unknown): boolean;
declare function $beginHold(): void;
declare function $acquireLock(lock: unknown, isCallable: boolean): void;
declare function $endHold(): void;

$visibility = "Private";
export function hold(this: unknown, callback: unknown): unknown {
  $beginHold();
  try {
    // Inside the block, because the poll behind it can throw when the lock has been taken.
    $acquireLock(this, $isCallable(callback));
    return $call(callback, undefined);
  } finally {
    $endHold();
  }
}
