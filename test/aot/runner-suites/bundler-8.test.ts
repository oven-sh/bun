import { isASAN } from "harness";
import { holdProgramsOfSuites } from "../harness/runner-suites";

// This file holds the third of four parts of the suite: in twentieths, the parts 3, 7, 11, 15 and 19. The tests of the suite run one after another, and one of them,
// edgecase/AwsCdkLib, starts a program of 37 MB and gives it a minute. A Bun with a sanitizer is still compiling it when the minute is over: that wait is a third of
// the part. There the cases of a file run beside one another, so the twentieth with that test is a case of its own, and the other four run beside its wait.
// Elsewhere the cases run one after another, and a second case would only start the suite once more.
const suite = "test/bundler/bundler_edgecase.test.ts";
holdProgramsOfSuites(...(isASAN ? [`${suite} 7/20`, `${suite} 3,11,15,19/20`] : [`${suite} 3/4`]));
