import { holdProgramsOfSuites } from "../../harness/runner-suites";

holdProgramsOfSuites(
  "test/bundler/bun-build-compile.test.ts 3/3",
  "test/bundler/bun-build-compile-bytecode-order.test.ts 1/3",
);
