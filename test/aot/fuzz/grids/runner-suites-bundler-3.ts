import { holdProgramsOfSuites } from "../../harness/runner-suites";

holdProgramsOfSuites(
  "test/bundler/bun-build-compile-bytecode-order.test.ts 2/3",
  "test/bundler/bun-build-compile-bytecode-order.test.ts 3/3",
);
