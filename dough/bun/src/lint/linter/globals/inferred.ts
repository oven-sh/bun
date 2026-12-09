"use on demand";
"use among threads";
import { orderOfBytes } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { defined } from "../../../../rust/pointers.ts";
import { searchBy } from "../../../../rust/vec.ts";
import type { FileGlobals } from "../../driver/typed.ts";
import { Global, InferGlobals, inferGlobalsIsFor } from "../../language.ts";
import type { File } from "../../runner.ts";

export abstract class InferredGlobals {
  abstract of(a: Bytes): ProgramGlobals | null;
  abstract chosen(a: Bytes): ProgramGlobals | null;
}

/**
 * For [`InferGlobals.ByOptions`]: the contents of the tables that correspond to the libraries and type packages
 * in the project's options. Returns `null` in the same case as `InferredGlobals.of`.
 */
export function chosen(self: FileGlobals, path: Bytes): ProgramGlobals | null {
  return self.of(path);
}

export class ProgramGlobals implements Value {
  constructor(
    /** Sorted by name. */
    readonly names: Lasting<InferredGlobal[]>,
    /**
     * `checkJs`. Without it TypeScript reports nothing in JavaScript, so there's no guarantee that everything the
     * project's JavaScript uses is declared. The names are then added to the config's globals instead of replacing
     * them.
     */
    readonly checksJavascript: boolean,
  ) {}
}

export class InferredGlobal implements Value {
  constructor(
    readonly name: Bytes,
    readonly isValue: boolean,
    readonly isType: boolean,
    readonly isWritable: boolean,
  ) {}
}

export function setInferredGlobals(self: File, all: InferredGlobals): void {
  self.inferredFrom = all;
}

/**
 * The globals that the file's program declares. `null` if nothing is inferred for the file, or it isn't in a
 * program. Computed on the first call.
 */
export function inferredGlobals(self: File): ProgramGlobals | null {
  if (!inferGlobalsIsFor(self.language.infersGlobals, self.isJs)) return null;
  if (self.inferredGlobals === undefined) {
    const f = (): ProgramGlobals | null => {
      if (self.language.infersGlobals === InferGlobals.ByOptions) {
        const inferredFrom = self.inferredFrom;
        if (inferredFrom === null) return null;
        return inferredFrom.chosen(self.path);
      }
      const inferredFrom = self.inferredFrom;
      if (inferredFrom === null) return null;
      return inferredFrom.of(self.path);
    };
    self.inferredGlobals = f();
  }
  return defined(self.inferredGlobals);
}

/**
 * Under [`InferGlobals.ByOptions`]: true if the types of the file's program declare the value `name`, which
 * `File.global` doesn't know. This loads the program, once, so only call it when `name` is about to be
 * reported.
 */
export function isDeclaredByTypes(self: File, name: Bytes): boolean {
  if (self.language.infersGlobals !== InferGlobals.ByOptions || inferredGlobals(self) === null) return false;
  const inferredFrom = self.inferredFrom;
  const programGlobals = inferredFrom !== null ? inferredFrom.of(self.path) : null;
  if (programGlobals !== null) {
    const names = programGlobals.names;
    const result = searchBy(names, it => orderOfBytes(it.name, name));
    return !(result instanceof ThrownUsize) && names[result].isValue;
  }
  // The program couldn't be loaded after all. Then nothing is known, so fall back to the config.
  const setting = self.language.getConfigGlobals().setting(name);
  return setting !== null && setting !== Global.Off;
}
