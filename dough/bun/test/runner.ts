"use dough";
"use on demand";
// What mocks have to know from who runs the tests
import * as E from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";

export class Runner {
  /** This is `bun test`. */
  isOn = false;
  /** Also in the hooks that a preload has registered */
  isInPreload: () => boolean = () => false;
  isLoadingPreload = false;
  /** It has a transpiler of its own. */
  transpiles = false;
  /** Of the translated one */
  find: (name: Atom) => JS = () => undefined;
  /** For the fake timers */
  timeWasSet: (ms: number) => void = () => {};

  ask(name: Atom, values: JS[] = []): JS {
    return E.callWith(this.find(name), undefined, values);
  }
}
export const runner = new Runner();
