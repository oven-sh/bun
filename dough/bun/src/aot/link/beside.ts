"use on demand";
"use among threads";
import { caught } from "../../../rust/core.ts";
import { Formatter, shownFloat64 } from "../../../rust/formatting.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { ThrownInternalError } from "../diagnostics/shared.ts";
import type { FrozenSources } from "../load/sources/freeze.ts";
import type { ModuleGraph } from "../modules/plan.ts";
import type { StepClock } from "../statistics.ts";
import type { Duration } from "../../model/core/time.ts";
import { type LoadedProgram, ThrownLoadFailure } from "../../sema/driver/compile.ts";

export function runOneAfterTheOther(first: () => void, second: () => void): void {
  "use inline";
  first();
  second();
}

function runBeside<A, B>(beside: (a: () => void, b: () => void) => void, onAnotherThread: () => A, onThisThread: () => B): [A, B] {
  let first: (() => A) | null = onAnotherThread;
  let second: (() => B) | null = onThisThread;
  let firstResult: A | null = null as A | null;
  let secondResult: B | null = null as B | null;
  beside(
    (): void => {
      const old = first;
      first = null as (() => A) | null;
      firstResult = old !== null ? old() : null;
    },
    (): void => {
      const old = second;
      second = null as (() => B) | null;
      secondResult = old !== null ? old() : null;
    },
  );
  return [firstResult!, secondResult!];
}

export function runBeside_ResultFrozenSourcesInternalErrorResultLoadedkxk1v9(
  beside: (a: () => void, b: () => void) => void,
  onAnotherThread: () => FrozenSources,
  onThisThread: () => Pinned<LoadedProgram>,
): [FrozenSources | ThrownInternalError, Pinned<LoadedProgram> | ThrownLoadFailure] {
  let first: (() => FrozenSources) | null = onAnotherThread;
  let second: (() => Pinned<LoadedProgram>) | null = onThisThread;
  let firstResult: FrozenSources | ThrownInternalError | null = null as FrozenSources | ThrownInternalError | null;
  let secondResult: Pinned<LoadedProgram> | ThrownLoadFailure | null = null as Pinned<LoadedProgram> | ThrownLoadFailure | null;
  let secondResultLives = true;
  try {
    beside(
      () => {
        const old = first;
        first = null as (() => FrozenSources) | null;
        const frozenSources: FrozenSources | ThrownInternalError | null =
          old !== null ? caught((): FrozenSources => old(), ThrownInternalError) : null;
        firstResult = frozenSources;
      },
      () => {
        const old = second;
        second = null as (() => Pinned<LoadedProgram>) | null;
        const loadedProgram: Pinned<LoadedProgram> | ThrownLoadFailure | null =
          old !== null ? caught((): Pinned<LoadedProgram> => old(), ThrownLoadFailure) : null;
        const old2 = secondResult;
        if (secondResultLives && old2 !== null && !(old2 instanceof ThrownLoadFailure)) old2.drop();
        secondResult = loadedProgram;
        secondResultLives = true;
      },
    );
    const frozenSources = firstResult!;
    secondResultLives = false;
    return [frozenSources, secondResult!];
  } finally {
    if (secondResultLives && secondResult !== null && !(secondResult instanceof ThrownLoadFailure)) secondResult.drop();
  }
}

function runTimed<R>(run: () => R): [R, Duration] {
  "use inline";
  const began = nanoseconds(true);
  return [run(), saturatingSubU64(nanoseconds(true), began)];
}

function runTimed_UnitFn(run: () => void): [true, Duration] {
  "use inline";
  const began = nanoseconds(true);
  run();
  return [true, saturatingSubU64(nanoseconds(true), began)];
}

export function runStepsBeside<A, B>(
  beside: (a: () => void, b: () => void) => void,
  steps: Pinned<StepClock>,
  names: [string, string],
  onAnotherThread: () => A,
  onThisThread: () => B,
): [A, B] {
  const duration = runBeside(
    beside,
    () => runTimed(onAnotherThread),
    () => runTimed(onThisThread),
  );
  const first = duration[0][0];
  const firstTime = duration[0][1];
  const second = duration[1][0];
  const secondTime = duration[1][1];
  if (steps.logs()) {
    const firstTime2: number = (Number(firstTime) / 1000000000) * 1000;
    const secondTime2: number = (Number(secondTime) / 1000000000) * 1000;
    const how = Formatter.with(1879048224, null, 3);
    const how2 = Formatter.with(1879048224, null, 3);
    steps.end(
      `${names[0]} (${how.number(shownFloat64(firstTime2, how.precision))} ms) beside ${names[1]} (${how2.number(shownFloat64(secondTime2, how2.precision))} ms)`,
    );
  }
  return [first, second];
}

export function runStepsBeside_UnitModuleGraphFnFn(
  beside: (a: () => void, b: () => void) => void,
  steps: Pinned<StepClock>,
  names: [string, string],
  onAnotherThread: () => void,
  onThisThread: () => ModuleGraph,
): [true, ModuleGraph] {
  const duration = runBeside(
    beside,
    () => runTimed_UnitFn(onAnotherThread),
    () => runTimed(onThisThread),
  );
  const firstTime = duration[0][1];
  const second = duration[1][0];
  const secondTime = duration[1][1];
  if (steps.logs()) {
    const firstTime2: number = (Number(firstTime) / 1000000000) * 1000;
    const secondTime2: number = (Number(secondTime) / 1000000000) * 1000;
    const how = Formatter.with(1879048224, null, 3);
    const how2 = Formatter.with(1879048224, null, 3);
    steps.end(
      `${names[0]} (${how.number(shownFloat64(firstTime2, how.precision))} ms) beside ${names[1]} (${how2.number(shownFloat64(secondTime2, how2.precision))} ms)`,
    );
  }
  return [true, second];
}
