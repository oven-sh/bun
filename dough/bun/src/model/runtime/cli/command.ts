"use on demand";
import { type Bytes, NOTHING, startsWithText } from "../../../../rust/bytes.ts";
import { handOver, leaveToHost } from "../../../../rust/script.ts";
import { hasTranslatedTests, willPrompt, willStartWith, willTranspile } from "../../../../rust/testing.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { createContextData, directsTranspiler } from "../../../ahead.ts";
import type { Log } from "../../../ast/index.ts";
import { type ArgvIter, argv, argvIter } from "../../../bun-core/util.ts";
import { RunFlags, addUnseen, takesValue } from "./run-command.ts";
import { Tag } from "../../../options-types/command-tag.ts";
import { buildCommandExec } from "../../../runtime/cli/build-command.ts";

/** The host calls `entry::runTests` when it is ready. */
export function execTest(log: Log): void {
  "use tool";
  if (!hasTranslatedTests()) leaveToHost();
  const ctx = createContextData(Tag.TestCommand, log);
  let isValue: boolean = false;
  const isFlag = (it: Bytes): boolean => {
    const next = takesValue(it);
    const old = isValue;
    isValue = next;
    return old || startsWithText(it, "-");
  };
  const iterator: Pinned<ArgvIter> = argvIter(argv());
  const flags = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next: Bytes | null = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= 1)) continue;
    if (!isFlag(next)) continue;
    flags.push(next);
  }
  const list = mappedList<Bytes, Bytes>(ctx.passthrough.all(), item => item);
  const mappedList2 = mappedList<Bytes, Bytes>(ctx.args.conditions.all(), item => item);
  const shown = pinned(RunFlags());
  addUnseen(shown, ctx, flags.all().slice(shown.length));
  if (directsTranspiler(ctx.args)) willTranspile();
  handOver(NOTHING, NOTHING, false, true, shown.all(), list.all(), [], mappedList2.all(), [], []);
}

export function execBuild(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.BuildCommand, log);
  if (ctx.bundlerOptions.bake) {
    willStartWith("internal/app-build");
    handOver(letters("."), NOTHING, false, true, [], [], [], [], [], []);
  }
  buildCommandExec(ctx, null);
}

/** And `entry::runRepl`. */
export function execRepl(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.RunCommand, log);
  const list = mappedList<Bytes, Bytes>(ctx.passthrough.all(), item => item);
  const mappedList2 = mappedList<Bytes, Bytes>(ctx.args.conditions.all(), item => item);
  willPrompt();
  handOver(NOTHING, NOTHING, false, true, RunFlags().all(), list.all(), [], mappedList2.all(), [], []);
}
