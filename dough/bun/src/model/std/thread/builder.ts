"use on demand";
import { Pooled, giveToScope } from "../../../../rust/threads.ts";
import { Vec } from "../../../../rust/vec.ts";

/** Nobody asks for the result. */
export function builderSpawnScopedApart(scope: Pinned<Vec<(a: Pooled) => void>> | null, run: () => void): true | null {
  "use inline";
  const task = (given: Pooled): void => {
    run();
  };
  if (scope !== null) scope.push(task);
  else giveToScope(task);
  return true;
}
