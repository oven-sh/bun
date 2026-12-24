import { constants } from "node:sqlite";
import type { Area } from "../../src/system";

// Code from the disk may also trace its queries.
export const unshared = ["node:sqlite"];
export const data = { sqliteConstants: constants };

export const patches: Area["patches"] = {
  "bun:sqlite": [
    // A graph closes the databases that belong to it, and only knows those of the engine.
    [
      "constructor(filenameGiven, options) {",
      `$& if (new.target === Database && $isInModuleGraph()) return new ($inEngine("bun:sqlite.Database"))(filenameGiven, options);`,
    ],
    [/\$getInternalField\(internalFieldTuple, (\d)\)/g, "internalFieldTuple[$1]"],
    [
      "$peekPromiseStatus(result) === 2",
      `($$prelude.isHost(result) ? Bun.peek.status(result) === "rejected" : $$prelude.stateOfPromise(result)[0] === 2)`,
    ],
  ],
};
