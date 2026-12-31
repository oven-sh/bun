// `test` and `describe` of bun:test for a file that asks the front end of the compiler in this process.
import { raiseDefaultTimeout } from "./harness/default-timeout";

export { describe } from "bun:test";
export { test } from "./harness/default-timeout";

// A debug build with a sanitizer takes twenty times as long as a release build.
raiseDefaultTimeout(120_000);
