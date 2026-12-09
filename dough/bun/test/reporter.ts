"use dough";
import { excused, whenResumed } from "dough";
import { BOLD, bold, DIM, dim, GREEN, green, hasColors, isAgent, MAGENTA, RED, red, RESET, say, YELLOW } from "./output.ts";
import { Result, Sequence } from "./order.ts";
import { Entry, MODES, settings } from "./tree.ts";

export class Summary {
  pass = 0;
  skip = 0;
  todo = 0;
  fail = 0;
  filteredOut = 0;
  errors = 0;
  assertions = 0;
  files = 0;
  snapshots = 0;
  snapshotsPassed = 0;
  snapshotsFailed = 0;
  snapshotsAdded = 0;
  skipped = "";
  left = "";
  failed = "";

  get wasAllFilteredOut(): boolean {
    return this.filteredOut > 0 && this.pass + this.skip + this.todo + this.fail + this.assertions === 0;
  }
}
export const summary = new Summary();

let unprintedHeader = "";
let hasPrintedDot = false;

export function beginFile(title: string, run: int): void {
  unprintedHeader = RESET + "\n" + title + ":" + (settings.repeat > 1 ? " " + dim("(run #" + (run + 1) + ")") : "") + "\n";
  if (!settings.printsDots && !settings.onlyFailures) beforePrinting();
}

export function beforePrinting(): void {
  say((hasPrintedDot ? RESET + "\n" : "") + unprintedHeader);
  hasPrintedDot = false;
  unprintedHeader = "";
}

function plural(count: number, noun: string): string {
  return count + " " + noun + (count === 1 ? "" : "s");
}

export function markOf(result: Result): string {
  if (result >= Result.Fail) return RESET + red(hasColors ? "✗" : "(fail)");
  if (result === Result.Pass) return RESET + green(hasColors ? "✓" : "(pass)");
  if (result === Result.Todo) return RESET + MAGENTA + (hasColors ? "✎" : "(todo)") + RESET;
  return RESET + YELLOW + (hasColors ? "»" : "(skip)") + DIM;
}

function noteOn(s: Sequence, test: Entry): string {
  const hint = (kind: string): string => dim(" If a done callback was not intended, remove the last parameter from the " + kind + " callback function");
  const remove = (mode: string): string => dim(" Remove `." + mode + "` if tested behavior now works");
  const after = "this test timed out after " + test.timeout + "ms";
  switch (s.result) {
    case Result.FailingPassed:
      return red("this test is marked as failing but it passed.") + remove(MODES[test.mode]);
    case Result.TodoPassed:
      return red("this test is marked as todo but passes.") + remove("todo");
    case Result.Timeout:
      return s.missesDone ? red(after + ", before its done callback was called.") + hint("test") : red(after + ".");
    case Result.HookTimeout:
      if (!s.missesDone) return red("a beforeEach/afterEach hook timed out for this test.");
      return red("a beforeEach/afterEach hook timed out before its done callback was called.") + hint("hook");
    default:
      return "";
  }
}

function lineFor(s: Sequence, test: Entry): string {
  const complain = (text: string): void => say(red("AssertionError") + dim(":") + " " + text + "\n\n");
  if (s.result === Result.NoAssertions) complain("received " + red("0 assertions") + ", but expected " + green("at least one assertion") + " to be called");
  if (s.result === Result.WrongCountOfAssertions) {
    complain("expected " + green(plural(s.expected, "assertion")) + ", but test ended with " + red(plural(s.assertions, "assertion")));
  }
  const isDim = s.result === Result.Skip || (s.result === Result.Todo && !settings.runsTodo);
  const names = test.names();
  const own = names.pop()!;
  let line = markOf(s.result);
  for (const name of names) line += " " + RESET + (isDim ? DIM : "") + name + DIM + " >";
  line += RESET + (isDim ? DIM : BOLD) + " " + own + RESET;
  if (s.retriesLeft < test.retries) line += " " + dim("(attempt " + (test.retries - s.retriesLeft + 1) + ")");
  if (s.repeatsLeft < test.repeats) line += " " + dim("(run " + (test.repeats - s.repeatsLeft + 1) + ")");
  const elapsed = s.startedAt < 0 ? 0 : performance.now() - s.startedAt;
  if (elapsed > 0.01) line += " " + RESET + dim("[" + elapsed.toFixed(2) + "ms" + RESET + DIM + "]");
  const note = noteOn(s, test);
  return line + "\n" + (note === "" ? "" : "  " + dim("^") + " " + note + "\n");
}

let started = excused(() => performance.now());
whenResumed(() => void (started = performance.now()));

export function elapsedSinceStart(): string {
  const ms = Math.trunc(performance.now() - started);
  return dim("[" + (ms > 1500 ? (ms / 1000).toFixed(2) + "s" : ms.toFixed(2) + "ms") + "]");
}

function printTotal(): void {
  const s = summary;
  say("Ran " + plural(s.fail + s.pass + s.skip + s.todo, "test") + " across " + plural(s.files, "file") + ". " + elapsedSinceStart());
}

export function countFailure(line: string): void {
  summary.failed += line;
  if (++summary.fail !== settings.bail) return;
  printTotal();
  say("\nBailed out after " + plural(settings.bail, "failure") + RESET + "\n");
  process.exit(1);
}

export function reportCompleted(s: Sequence): void {
  let line = "";
  if (s.result === Result.FilteredOut) {
    summary.filteredOut++;
  } else if (settings.printsDots && !s.hasFailed) {
    say(RESET + (s.result === Result.Pass ? green(".") : s.result === Result.Skip ? YELLOW + "." + DIM : MAGENTA + "." + RESET));
    hasPrintedDot = true;
  } else if (s.hasFailed || !settings.onlyFailures) {
    beforePrinting();
    say((line = lineFor(s, (s.test ?? s.first).entry)));
  }
  if (s.result === Result.Pass) summary.pass++;
  if (s.result === Result.Skip) summary.skip++;
  if (s.result === Result.Skip) summary.skipped += line;
  if (s.result === Result.Todo) summary.todo++;
  if (s.result === Result.Todo) summary.left += line;
  if (s.hasFailed) countFailure(line);
  summary.assertions += s.assertions;
}

export function repeatWhatMatters(): void {
  const s = summary;
  if (s.pass <= 20 || isAgent || settings.printsDots || settings.onlyFailures) return;
  if (s.skip > 0) say("\n" + RESET + dim(s.skip + " tests skipped:") + "\n" + s.skipped);
  if (s.todo > 0) say((s.skip > 0 ? "\n\n" : "\n") + RESET + dim(s.todo + " tests todo:") + "\n" + s.left);
  if (s.fail > 0) say((s.skip + s.todo > 0 ? "\n\n" : "\n") + RESET + dim(s.fail + " tests failed:") + "\n" + s.failed);
}

function aboutSnapshots(): string {
  const s = summary;
  const parts = [dim(s.snapshotsPassed + " passed"), bold("+" + s.snapshotsAdded + " added"), red(s.snapshotsFailed + " failed")];
  if (s.snapshotsPassed > 0) parts[1] = bold(s.snapshotsAdded + " added");
  const counts = [s.snapshotsPassed, s.snapshotsAdded, s.snapshotsFailed];
  return dim("snapshots:") + " " + parts.filter((part, i) => counts[i] > 0).join(", ") + "\n";
}

export function printSummary(pattern: string): void {
  const s = summary;
  if (s.wasAllFilteredOut && s.errors === 0) {
    const searched = "Searched " + plural(s.files, "file") + " (skipping " + plural(s.filteredOut, "test") + ") ";
    return say("\n" + red("error") + dim(":") + " regex " + bold('"' + pattern + '"') + " matched 0 tests. " + searched + elapsedSinceStart());
  }
  const indent = settings.printsDots ? "" : " ";
  let text = (settings.printsDots ? "\n\n" : "\n") + (s.pass > 0 ? RESET + GREEN : "") + indent + s.pass + " pass" + RESET + "\n";
  if (s.skip > 0) text += indent + RESET + YELLOW + s.skip + " skip" + RESET + "\n";
  else if (s.filteredOut > 0) text += indent + RESET + dim(s.filteredOut + " filtered out") + "\n";
  if (s.todo > 0) text += indent + RESET + MAGENTA + s.todo + " todo" + RESET + "\n";
  text += RESET + (s.fail > 0 ? RED : DIM) + indent + s.fail + " fail" + RESET + "\n";
  if (s.errors > 0) text += indent + RESET + red(plural(s.errors, "error")) + "\n";
  const isBrief = s.snapshots > 0 && s.assertions > 0 && s.snapshotsAdded + s.snapshotsFailed === 0;
  if (s.snapshots > 0 && !isBrief) text += aboutSnapshots();
  if (s.assertions > 0) text += indent + (isBrief ? s.snapshots + " snapshots, " : "") + s.assertions + " expect() calls\n";
  say(text);
  printTotal();
}
