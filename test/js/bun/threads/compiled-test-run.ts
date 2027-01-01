import { expect } from "bun:test";
import { isHardened } from "../../../aot/hardened";

const refusal =
  "error: can't run this executable's compiled code: this build of Bun only runs compiled code that is part of the executable itself\n";

/** How `bun test --aot` ends for that many passing tests. A hardened build compiles them and then refuses to run them. */
export function endOfCompiledTestRun(tests: number) {
  return isHardened
    ? { stderr: expect.stringContaining(refusal), exitCode: 1 }
    : { stderr: expect.stringContaining(` ${tests} pass\n 0 fail\n`), exitCode: 0 };
}
