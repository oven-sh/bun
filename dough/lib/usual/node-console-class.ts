import { $isListGiven } from "./asked.ts";
import { $mustBe } from "./coded.ts";
import { $$widthOf } from "./for-widths.ts";
import { formatWithOptions, inspect } from "./node-util.ts";
import { $streamIn, Stream } from "./streams.ts";
import { $warn } from "./warnings.ts";

type Settings = $Shared<$Record<unknown>>;
type Tell = (...args: unknown[]) => void;
type Label = (label?: unknown) => void;

function lasted(ms: number): string {
  if (ms < 1000) return Number(ms.toFixed(3)) + "ms";
  if (ms < 60000) return (ms / 1000).toFixed(3) + "s";
  const minutes = Math.floor(ms / 60000), rest = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return minutes < 60 ? minutes + ":" + rest + " (m:ss.mmm)" : Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0") + ":" + rest + " (h:mm:ss.mmm)";
}

function option(options, name) {
  return !$fits<Stream>(options) && name in options ? options[name] : undefined;
}

function isTerminal(to): boolean {
  return $hasMember(to, "isTTY") && to.isTTY === true;
}

function settingsFor(to, options): Settings {
  const all: Settings = new $Record<unknown>(), mode = option(options, "colorMode") ?? "auto", more = option(options, "inspectOptions");
  all.$set("colors", mode === "auto" ? isTerminal(to) && (!$hasMember(to, "getColorDepth") || (to.getColorDepth?.() ?? 4) > 2) : mode);
  if (more != null) $eachProperty(more, (name, value) => all.$set(name, value));
  return all;
}

function over(how, more): Settings {
  const all: Settings = new $Record<unknown>();
  $eachProperty(how, (name, value) => all.$set(name, value));
  if (more != null) $eachProperty(more, (name, value) => all.$set(name, value));
  return all;
}

function isPlain(x: unknown): boolean {
  return x === null || ($typeof(x) !== "object" && $typeof(x) !== "function");
}

function cell(x: unknown, how: Settings): string {
  let count = 0;
  if (!isPlain(x) && !$isListGiven(x)) $eachProperty(x, (name: string, value: unknown) => void count++);
  return inspect(x, over({ depth: count > 2 ? -1 : 0, maxArrayLength: 3, breakLength: Infinity }, how));
}

function drawn(head: string[], columns: string[][]): string {
  const widths = head.map((name, i) => Math.max($$widthOf(name), ...columns[i].map(it => $$widthOf(it))) + 2);
  const line = (left: string, middle: string, right: string): string => left + widths.map(it => "\u2500".repeat(it)).join(middle) + right;
  const row = (cells: string[]): string => "\u2502" + cells.map((it, i) => " ".repeat((widths[i] - $$widthOf(it)) >> 1) + it + " ".repeat((widths[i] - $$widthOf(it) + 1) >> 1)).join("\u2502") + "\u2502\n";
  let all = line("\u250c", "\u252c", "\u2510\n") + row(head) + line("\u251c", "\u253c", "\u2524\n");
  for (let i = 0; i < columns[0].length; i++) all += row(columns.map(it => it[i]));
  return all + line("\u2514", "\u2534", "\u2518");
}

function tableOf(data: unknown, names: string[] | undefined, how: Settings): string {
  return $asMade(data, (it): string => {
    if ($kindOf(it) === $Kind.Map) return drawn(["(iteration index)", "Key", "Values"], [[...it.keys()].map((_, i) => "" + i), [...it.keys()].map(x => cell(x, how)), [...it.values()].map(x => cell(x, how))]);
    if ($kindOf(it) === $Kind.Set) return drawn(["(iteration index)", "Values"], [[...it].map((_, i) => "" + i), [...it].map(x => cell(x, how))]);
    const keys: string[] = [], values: string[] = [], rows: Map<string, string>[] = [], found = new $Record<boolean>();
    let hasValues = false;
    $eachProperty(it, (key: string, item: unknown) => {
      const own = new Map<string, string>(), isValue = isPlain(item);
      if (!isValue) $eachProperty(item, (name: string, x: unknown) => void own.set(name, cell(x, how)));
      if (!isValue) for (const name of names ?? [...own.keys()]) found.$set(name, true);
      hasValues ||= isValue;
      keys.push(key);
      values.push(isValue ? cell(item, how) : "");
      rows.push(own);
    });
    const head = found.$keys(), columns = [keys.slice()];
    for (const name of head) columns.push(rows.map(own => own.get(name) ?? ""));
    if (hasValues) head.push("Values"), columns.push(values.slice());
    return drawn(["(index)", ...head], columns);
  });
}

function warn(message: string): void {
  if ($mentions("process.on")) process.emitWarning(message);
  else $warn("Warning", message);
}

function labelOf(given: unknown): string {
  return given === undefined ? "default" : $textOf(given);
}

class Outlet {
  constructor(
    readonly to: Stream,
    readonly how: Settings,
    readonly isTerminal: boolean,
  ) {}
}

abstract class Outlets {
  constructor(
    protected readonly $out: Outlet,
    protected readonly $errors: Outlet,
    protected readonly $step: number,
  ) {}

  $calledAs(): string {
    return "Object";
  }
}

export class Console extends Outlets {
  readonly #counts = new Map<string, number>();
  readonly #times = new Map<string, number>();
  #indent = "";
  log: Tell = (...args: unknown[]): void => this.#put(this.$out, formatWithOptions(this.$out.how, ...args));
  warn: Tell = (...args: unknown[]): void => this.#put(this.$errors, formatWithOptions(this.$errors.how, ...args));
  info: Tell = this.log;
  debug: Tell = this.log;
  dirxml: Tell = this.log;
  error: Tell = this.warn;
  group: Tell = (...args: unknown[]): void => void (args.length > 0 && this.log(...args), (this.#indent += " ".repeat(this.$step)));
  groupCollapsed: Tell = this.group;
  groupEnd: () => void = (): void => void (this.#indent = this.#indent.slice(0, Math.max(this.#indent.length - this.$step, 0)));
  time: Label = (label?: unknown): void => this.#start(labelOf(label));
  timeEnd: Label = (label?: unknown): void => void (this.#tell("timeEnd", labelOf(label), []), this.#times.delete(labelOf(label)));
  timeLog: Tell = (...args: unknown[]): void => this.#tell("timeLog", labelOf(args.at(0)), args.slice(1));
  trace: Tell = (...args: unknown[]): void => this.warn("Trace" + (args.length > 0 ? ": " + formatWithOptions(this.$errors.how, ...args) : ""));
  assert: Tell = (...args: unknown[]): void => void (args.at(0) || this.warn("Assertion failed" + (args.at(1) === undefined ? "" : ": " + $textOf(args[1])), ...args.slice(2)));
  count: Label = (label?: unknown): void => this.#count(labelOf(label));
  countReset: Label = (label?: unknown): void => void (this.#counts.delete(labelOf(label)) || warn("Count for '" + labelOf(label) + "' does not exist"));

  constructor(options, errors?) {
    if ($isDynamic(options)) $leaveClosed("This is there for programs without types");
    const stdout = option(options, "stdout") ?? options, stderr = option(options, "stderr") ?? errors ?? stdout;
    super(new Outlet($streamIn(stdout), settingsFor(stdout, options), isTerminal(stdout)), new Outlet($streamIn(stderr), settingsFor(stderr, options), isTerminal(stderr)), option(options, "groupIndentation") ?? 2);
  }

  private $hasMore(): void {}

  table(data: unknown, names?): void {
    if (names !== undefined && !$isListGiven(names)) $mustBe("properties", "an instance of Array", names);
    this.log(data === null || $typeof(data) !== "object" ? data : tableOf(data, names === undefined ? undefined : [...names].map((it): string => $textOf(it)), this.$out.how));
  }

  dir<T>(value: T, options?): void {
    this.#put(this.$out, inspect(value, over(over({ customInspect: false }, this.$out.how), options)));
  }

  clear(): void {
    if (this.$out.isTerminal && process.env.TERM !== "dumb") this.$out.to.$put("\x1b[1;1H"), this.$out.to.$put("\x1b[0J");
  }

  #put({ to }: Outlet, text: string): void {
    to.$put(this.#indent + text.$$replaceAll("\n", "\n" + this.#indent) + "\n");
  }

  #start(label: string): void {
    if (this.#times.has(label)) warn("Label '" + label + "' already exists for console.time()");
    else this.#times.set(label, performance.now());
  }

  #tell(name: string, label: string, more: unknown[]): void {
    const since = this.#times.get(label);
    if (since === undefined) warn("No such label '" + label + "' for console." + name + "()");
    else this.log("%s: %s", label, lasted(performance.now() - since), ...more);
  }

  #count(label: string): void {
    const count = (this.#counts.get(label) ?? 0) + 1;
    this.#counts.set(label, count);
    this.log(label + ": " + count);
  }
}
