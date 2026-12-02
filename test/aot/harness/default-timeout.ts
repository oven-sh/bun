import {
  afterAll as afterAllOfBun,
  afterEach as afterEachOfBun,
  beforeAll as beforeAllOfBun,
  beforeEach as beforeEachOfBun,
  setDefaultTimeout,
  test as testOfBun,
} from "bun:test";
import { isASAN, isDebug } from "harness";
import { basename } from "node:path";
import "./program-alone";

/**
 * The least that scripts/runner.node.ts gives a case of a Bun with assertions (--timeout): a file that runs beside two others gets three times that.
 * A test file cannot read the flag. So under the runner no number is handed on that the flag covers, and what the runner gave holds.
 */
export const givenToABunWithAssertions = 270_000;

/** The runner sets the variable for every process that it starts, and gives that much to an executable of such a name: to another Bun with assertions it gives less. */
export const isGivenThatMuchByTheRunner = (variable: string | undefined, executable: string) =>
  variable !== undefined && basename(executable).includes("asan");

const isStartedByTheRunner = isGivenThatMuchByTheRunner(process.env.TEST_TMPDIR, process.execPath);

/** The runner multiplies its limits by the number of files that share the machine, so a limit that is handed on is multiplied too. */
const filesOfTheRunnerAtATime = Number(process.env.TEST_FILES_AT_A_TIME) || 1;

/** Undefined: no limit is handed on, so that the flag of the runner holds. */
export const atLeastWhatTheRunnerGave = (
  milliseconds: number,
  hasAssertions: boolean,
  byRunner = isStartedByTheRunner,
  filesAtATime = filesOfTheRunnerAtATime,
) => {
  if (!hasAssertions || milliseconds > givenToABunWithAssertions) return milliseconds * filesAtATime;
  return byRunner ? undefined : givenToABunWithAssertions;
};

/**
 * What registers a case or a hook, and whatever is chained to it: a limit that is handed over as a number is raised as the default is, or left out.
 * The first operand is a title, a table, a condition or the hook itself, never a limit.
 */
export function raisingLimits<T extends object>(
  registers: T,
  hasAssertions: boolean,
  owner?: object,
  byRunner = isStartedByTheRunner,
  filesAtATime = filesOfTheRunnerAtATime,
): T {
  if (!hasAssertions && filesAtATime === 1) return registers;
  return new Proxy(registers, {
    apply(target, _, operands) {
      const limits = operands.flatMap((operand, index) =>
        index > 0 && typeof operand === "number"
          ? (atLeastWhatTheRunnerGave(operand, hasAssertions, byRunner, filesAtATime) ?? [])
          : [operand],
      );
      const result = Reflect.apply(target as Function, owner, limits);
      return typeof result === "function"
        ? raisingLimits(result, hasAssertions, undefined, byRunner, filesAtATime)
        : result;
    },
    get(target, name) {
      const value = Reflect.get(target, name, target);
      return typeof value === "function" ? raisingLimits(value, hasAssertions, target, byRunner, filesAtATime) : value;
    },
  });
}

export const test = raisingLimits(testOfBun, isASAN || isDebug);
export const it = test;
export const beforeAll = raisingLimits(beforeAllOfBun, isASAN || isDebug);
export const afterAll = raisingLimits(afterAllOfBun, isASAN || isDebug);
export const beforeEach = raisingLimits(beforeEachOfBun, isASAN || isDebug);
export const afterEach = raisingLimits(afterEachOfBun, isASAN || isDebug);
/** A second name for both. */
export const whereverTheFileRuns = { test, beforeAll };

/** A limit that is itself what the case tests: what it waits for must have ended by then, on every lane. */
export const noLongerThan = (milliseconds: number) => ({ timeout: milliseconds });

/** For files whose cases need more than the five seconds of bun:test. It never lowers what the runner gave. */
export const raiseDefaultTimeout = (
  milliseconds: number,
  hasAssertions = isASAN || isDebug,
  byRunner = isStartedByTheRunner,
) => {
  const limit = atLeastWhatTheRunnerGave(milliseconds, hasAssertions, byRunner);
  if (limit !== undefined) setDefaultTimeout(limit);
};
