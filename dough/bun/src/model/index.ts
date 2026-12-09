"use on demand";
import { Pooled, shareOut } from "../../rust/threads.ts";

export function threadPoolEachWhile(
  ctx: true,
  runFn: (a: true, b: true, c: usize) => void,
  values: Lasting<true[]>,
  meanwhile: () => void,
): void {
  "use inline";
  const each = (i: usize, given: Pooled): void => {
    runFn(true, true, i);
  };
  const meanwhile2 = (given: Pooled): void => {
    meanwhile();
  };
  shareOut(values.length, each, meanwhile2, given => true);
}

export function threadPoolEachWhile_UnitUsizeFnMutFn(
  ctx: true,
  runFn: (a: true, b: usize, c: usize) => void,
  values: Lasting<usize[]>,
  meanwhile: () => void,
): void {
  "use inline";
  const each = (i: usize, given: Pooled): void => {
    runFn(true, values[i], i);
  };
  const meanwhile2 = (given: Pooled): void => {
    meanwhile();
  };
  shareOut(values.length, each, meanwhile2, given => true);
}
