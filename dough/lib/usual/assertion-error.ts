import { Colors, myersDiff, renderLines } from "../../bun/diff/myers.ts";
import { $Inspector } from "./inspecting.ts";

const HEADS =
  '|partialDeepStrictEqual Expected values to be partially and strictly deep-equal:' +
  '|deepStrictEqual Expected values to be strictly deep-equal:|strictEqual Expected values to be strictly equal:|strictEqualObject Expected "actual" to be reference-equal to "expected":' +
  '|deepEqual Expected values to be loosely deep-equal:|notDeepStrictEqual Expected "actual" not to be strictly deep-equal to:|notStrictEqual Expected "actual" to be strictly unequal to:' +
  '|notStrictEqualObject Expected "actual" not to be reference-equal to "expected":|notDeepEqual Expected "actual" not to be loosely deep-equal to:' +
  "|notIdentical Values have same structure but are not reference-equal:|notDeepEqualUnequal Expected values not to be loosely deep-equal:|";

function headFor(operator: string): string {
  const from = HEADS.indexOf("|" + operator + " ") + operator.length + 2;
  return HEADS.slice(from, HEADS.indexOf("|", from));
}

function shown(x: unknown, areErrors: boolean): string {
  const p = new $Inspector();
  p.compact = p.customInspect = false;
  p.depth = 1000;
  p.maxArrayLength = Infinity;
  p.sorted = true;
  p.isForDiff = areErrors;
  return p.value(x);
}

function isObject(x: unknown): boolean {
  return x !== null && $typeof(x) === "object";
}

function stacked(a: string, b: string): string {
  let at = 0;
  while (at < a.length && at < b.length && a[at] === b[at]) at++;
  return "\n+ " + a + "\n- " + b + (a.length + b.length <= 80 && at >= 3 && at < a.length ? "\n" + " ".repeat(at + 2) + "^" : "");
}

function shortened(lines: string[], most: int, kept: int): string {
  return lines.length > most ? lines.slice(0, kept).join("\n") + "\n..." : lines.join("\n");
}

function difference(actual: unknown, expected: unknown, operator: string, message: string | undefined, areErrors: boolean): string {
  const a = shown(actual, areErrors), b = shown(expected, areErrors), first = a.split("\n"), second = b.split("\n"), areObjects = isObject(actual) && isObject(expected);
  const isByReference = operator === "strictEqual" && (areObjects || ($typeof(actual) === "function" && $typeof(expected) === "function"));
  const head = message || headFor(isByReference ? "strictEqualObject" : operator), legend = "\n+ actual - expected";
  if (first.length === 1 && second.length === 1 && !areObjects) {
    const length = a.length + b.length - (typeof actual === "string" ? 2 : 0) - (typeof expected === "string" ? 2 : 0);
    return length <= 12 && !(actual === 0 && expected === 0) ? head + "\n\n" + a + " !== " + b + "\n" : head + legend + "\n" + stacked(a, b) + "\n";
  }
  if (a === b) return (message || headFor("notIdentical")) + "\n\n" + (first.length > 50 ? "... Skipped lines\n" + shortened(first, 50, 50) + "}" : a) + "\n";
  const all = renderLines(myersDiff(first, second, isObject(actual))!, new Colors("", "", "", ""));
  return head + legend + (all.skipped ? "\n... Skipped lines" : "") + "\n\n" + all.parts.join("").trimEnd() + "\n";
}

function cut(s: string, most: int): string {
  return s.length > most ? s.slice(0, most - 3) + "..." : s;
}

function messageFor(actual: unknown, expected: unknown, operator: string | undefined, message: string | undefined): string {
  const areErrors = message === undefined && actual instanceof Error && expected instanceof Error;
  if (operator === "strictEqual" || operator === "deepStrictEqual" || operator === "partialDeepStrictEqual") return difference(actual, expected, operator, message, areErrors);
  if (message !== undefined) return message;
  const a = shown(actual, areErrors);
  if (operator === "notStrictEqual" || operator === "notDeepStrictEqual") {
    const head = headFor(operator === "notStrictEqual" && (isObject(actual) || $typeof(actual) === "function") ? "notStrictEqualObject" : operator), lines = a.split("\n");
    return lines.length === 1 ? head + (a.length > 5 ? "\n\n" : " ") + a : head + "\n\n" + shortened(lines, 50, 46) + "\n";
  }
  const b = shown(expected, areErrors);
  if (operator === "notDeepEqual" && a === b) return cut(headFor(operator) + "\n\n" + a, 1024);
  if (operator === "deepEqual") return headFor(operator) + "\n\n" + cut(a, 512) + "\n\nshould loosely deep-equal\n\n" + cut(b, 512);
  if (operator === "notDeepEqual") return headFor("notDeepEqualUnequal") + "\n\n" + cut(a, 512) + "\n\nshould not loosely deep-equal\n\n" + cut(b, 512);
  return cut(a, 512) + " " + (operator ?? "undefined") + " " + cut(b, 512);
}

function abridged(x: unknown): unknown {
  if (typeof x !== "string") return x;
  const lines = x.split("\n");
  return lines.length > 10 ? shortened(lines, 10, 10) : x.length > 512 ? x.slice(512) + "..." : x;
}

function option(options, name): unknown {
  return name in options ? options[name] : undefined;
}

export class AssertionError extends Error {
  generatedMessage: boolean;
  actual: unknown;
  expected: unknown;
  operator: string | undefined;
  code = "ERR_ASSERTION";
  diff = "simple";

  constructor(options) {
    const message = option(options, "message"), operator = option(options, "operator") as string | undefined;
    super(messageFor(option(options, "actual"), option(options, "expected"), operator, message == null ? undefined : $textOf(message)));
    this.generatedMessage = !message;
    this.actual = option(options, "actual");
    this.expected = option(options, "expected");
    this.operator = operator;
    this.stack = this.stack;
  }

  $kind(): string {
    return "AssertionError";
  }

  $hasText(): void {}

  $head(): string {
    return this.name + " [" + this.code + "]: " + this.message;
  }

  $eachOwn(visit): void {
    visit("generatedMessage", this.generatedMessage);
    visit("actual", this.actual);
    visit("expected", this.expected);
    visit("operator", this.operator);
    visit("code", this.code);
    visit("diff", this.diff);
  }

  $inspected(p, level: int): string {
    const { actual, expected } = this, plain = p.anew();
    plain.depth = 0;
    plain.customInspect = false;
    this.actual = abridged(actual);
    this.expected = abridged(expected);
    const text = plain.value(this);
    this.actual = actual;
    this.expected = expected;
    return p.indented(text);
  }

  toString(): string {
    return this.$head();
  }
}
