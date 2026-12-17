declare var $visibility: "Public" | "Private" | "PrivateRecursive";
declare function $newCppFunction(file: string, symbol: string, length: number): (...args: unknown[]) => any;

// src/aot/load/thread_copies/registry.js calls these.
$visibility = "Private";
export function isOnSpawnedThread(): boolean {
  return $newCppFunction("InternalThreads.cpp", "jsIsOnSpawnedThread", 0)();
}

$visibility = "Private";
export function withModuleClaim(step: unknown, module: unknown): void {
  $newCppFunction("InternalThreads.cpp", "jsWithModuleClaim", 2)(step, module);
}
