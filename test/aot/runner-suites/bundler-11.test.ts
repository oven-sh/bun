import "../harness/real-executables";
import { holdProgramsOfSuites } from "../harness/runner-suites";

holdProgramsOfSuites(
  // It makes its executables setgid. A program alone is started by a shell script, and Linux ignores that bit on a script.
  "test/bundler/bundler_compile_autoload.test.ts",
  "test/bundler/compile-corrupted-embed.test.ts",
);
