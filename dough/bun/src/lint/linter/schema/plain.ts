"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { Vec, isSameList, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { int, letters, subarray } from "dough";
import { editDistance_U8CopiedIterU8 } from "../../../bun-core/string/immutable.ts";
import { writeJson } from "../message.ts";
import { Of, type SchemaError, type Step, StepKind, type Why, WhyKind, cloneStep, equalsStep } from "./validate.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";

/** Returned by `mistakeInOptions`. */
export class OptionMistake implements Value {
  constructor(
    /** Path from the options array (without the severity) to the invalid value. The value may not exist. */
    readonly path: Pinned<Vec<Step>>,
    /** True if the last key in `path` is the problem, not its value. */
    readonly isAboutKey: boolean,
    /** The error, plus a second line with the expected values if they're known. */
    readonly message: Pinned<Buf>,
  ) {}
}

function printed(value: Json): Buf {
  "use inline";
  const out = pinned(new Buf());
  writeJson(out, value);
  return out.moved();
}

function plainString(text: Bytes): Buf {
  "use inline";
  return printed({ kind: JsonKind.String, value: pinned(Buf.of(text)) });
}

/** `a`, `a or b`, `a, b, or c` */
function plainOneOf(items: Lasting<Pinned<Buf>[]>): Buf {
  if (items.length === 0) return new Buf();
  if (items.length === 1) {
    const one = items[0];
    return one.clone();
  }
  if (items.length === 2) {
    const one = items[0];
    const other = items[1];
    return concat(one.bytes(), letters(" or "), other.bytes());
  }
  const last = items[items.length - 1];
  const first = subarray(items, 0, items.length - 1);
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of first) {
    if (!isFirst) all.addShort(0x202cn, 2);
    isFirst = false;
    all.add(item.bytes());
  }
  return concat(all.bytes(), letters(", or "), last.bytes());
}

function counted(count: number, noun: string): Buf {
  const plural = count === 1 ? "" : "s";
  const buffer = pinned(printed({ kind: JsonKind.Number, value: count }));
  return concat(buffer.bytes(), letters(" "), bytesNear(noun), bytesNear(plural));
}

/** Path to the value that caused `error`, and whether the problem is the key itself. */
function errorLocation(error: Pinned<SchemaError>): [Pinned<Vec<Step>>, boolean] {
  const path = pinned(vecOf(error.path.all().map(x => cloneStep(x))));
  const why = error.why;
  if (why.kind === WhyKind.Most && why.second === Of.Items) {
    const limit = why.first;
    // Point at the first extra item.
    path.push({ kind: StepKind.Index, value: usizeOfFloat(limit) });
  } else if (why.kind === WhyKind.Unknown) {
    const key = why.first;
    path.push({ kind: StepKind.Key, value: pinned(key.clone()) });
  } else {
    return [path, false];
  }
  return [path, error.why.kind === WhyKind.Unknown];
}

/** Orders error paths. A schema alternative that fails later or deeper matched more of the input, so its error is more useful. */
function compare(a: Lasting<Step[]>, b: Lasting<Step[]>): int {
  const count = Math.min(a.length, b.length);
  let differing: int | null = null;
  for (let i = 0; i < count; i++) {
    const steps = a[i];
    const steps2 = b[i];
    const x =
      steps.kind === StepKind.Index && steps2.kind === StepKind.Index && steps.value !== steps2.value
        ? orderOf(steps.value, steps2.value)
        : null;
    if (x !== null) {
      differing = x;
      break;
    }
  }
  return differing ?? orderOf(a.length, b.length);
}

/** Adds what `why` expects to `into`. The items are printed after "Expected ". */
function expectedBy(why: Why, into: Pinned<Vec<Pinned<Buf>>>): void {
  let all: Pinned<Vec<Pinned<Buf>>>;
  switch (why.kind) {
    case WhyKind.Allowed: {
      const values = why.value;
      all = mappedList<Json, Pinned<Buf>>(values.all(), item => printed(item));
      break;
    }
    case WhyKind.Type: {
      const names = why.value;
      const bufs = names.all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(bufs.length);
      for (const buf of bufs) {
        let buf2: Pinned<Buf>;
        if (isText(buf.bytes(), "string")) {
          buf2 = Buf.ofText("a string");
        } else if (isText(buf.bytes(), "number")) {
          buf2 = Buf.ofText("a number");
        } else if (isText(buf.bytes(), "integer")) {
          buf2 = Buf.ofText("a whole number");
        } else if (isText(buf.bytes(), "boolean")) {
          buf2 = Buf.ofText("true or false");
        } else if (isText(buf.bytes(), "array")) {
          buf2 = Buf.ofText("an array");
        } else if (isText(buf.bytes(), "object")) {
          buf2 = Buf.ofText("an object");
        } else {
          const name = buf.bytes();
          buf2 = Buf.of(name);
        }
        vec.push(buf2);
      }
      all = vec;
      break;
    }
    case WhyKind.Most: {
      const { first: most, second: of } = why;
      const bound = "at most";
      let buf: Pinned<Buf>;
      switch (of) {
        case Of.Value:
          buf = concat(
            letters("a number that is "),
            bytesNear(bound),
            letters(" "),
            printed({ kind: JsonKind.Number, value: most }).bytes(),
          );
          break;
        case Of.Characters:
          buf = concat(bytesNear(bound), letters(" "), counted(most, "character").bytes());
          break;
        case Of.Items:
          buf = concat(bytesNear(bound), letters(" "), counted(most, "item").bytes());
          break;
        default:
          buf = concat(bytesNear(bound), letters(" "), counted(most, "key").bytes());
          break;
      }
      all = vecOf([buf]);
      break;
    }
    case WhyKind.Least: {
      const { first: least, second: of } = why;
      const bound = "at least";
      let buf: Pinned<Buf>;
      switch (of) {
        case Of.Value:
          buf = concat(
            letters("a number that is "),
            bytesNear(bound),
            letters(" "),
            printed({ kind: JsonKind.Number, value: least }).bytes(),
          );
          break;
        case Of.Characters:
          buf = concat(bytesNear(bound), letters(" "), counted(least, "character").bytes());
          break;
        case Of.Items:
          buf = concat(bytesNear(bound), letters(" "), counted(least, "item").bytes());
          break;
        default:
          buf = concat(bytesNear(bound), letters(" "), counted(least, "key").bytes());
          break;
      }
      all = vecOf([buf]);
      break;
    }
    case WhyKind.Pattern: {
      const pattern = why.value;
      all = vecOf([concat(letters("a string that matches /"), pattern.bytes(), letters("/"))]);
      break;
    }
    case WhyKind.Duplicates:
      all = vecOf([Buf.ofText("no item twice")]);
      break;
    case WhyKind.Missing:
    case WhyKind.Unknown:
    case WhyKind.Composite:
      all = new Vec<Pinned<Buf>>();
      break;
  }
  for (const it of all.all()) if (!into.all().some(other => isSame(other.bytes(), it.bytes()))) into.push(it);
}

/** Picks the most useful of `errors` and describes it. `rule` is the rule name as the user wrote it. */
export function explain(rule: Bytes, errors: Lasting<SchemaError[]>): OptionMistake {
  let left = errors;
  let first: Pinned<SchemaError> | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = left2[0];
    if (it.why.kind === WhyKind.Composite) continue;
    first = it;
    break;
  }
  if (first === null) return new OptionMistake(new Vec<Step>(), false, concat(letters("Invalid options for "), rule));
  let error = first;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = left2[0];
    if (it.why.kind === WhyKind.Composite) continue;
    error = compare(errorLocation(it)[0].all(), errorLocation(error)[0].all()) > 0 ? it : error;
  }
  const [path, isAboutKey]: [Pinned<Vec<Step>>, boolean] = errorLocation(error);
  const all = path.all();
  let buf: Pinned<Buf> | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const it = all[i];
    const buf2: Pinned<Buf> | null = it.kind === StepKind.Key ? plainString(it.value.bytes()) : null;
    if (buf2 !== null) {
      buf = buf2;
      break;
    }
  }
  const key = buf;
  const expected = pinned(new Vec<Pinned<Buf>>());
  for (const error of errors) {
    if (!isSameList(errorLocation(error)[0].all(), path.all(), (x, y) => equalsStep(x, y))) continue;
    expectedBy(error.why, expected);
  }
  const x = expected.length === 0;
  let expected2: Pinned<Buf>;
  if (x) {
    expected2 = new Buf();
  } else {
    const buffer = pinned(plainOneOf(expected.all()));
    expected2 = concat(letters("\n  Expected "), buffer.bytes());
  }
  const why = error.why;
  let message: Pinned<Buf>;
  if (why.kind === WhyKind.Unknown) {
    const name = why.first;
    const known = why.second;
    const most = Math.trunc(Math.max(name.length, 3) / 3);
    const bufs = known.all();
    let best: Pinned<Buf> | null = null;
    let top: usize | null = null;
    for (const buf of bufs) {
      const distance = editDistance_U8CopiedIterU8(name.bytes(), buf.bytes());
      if (top === null || orderOf(distance, top) < 0) {
        best = buf;
        top = distance;
      }
    }
    const knownBufs = known.all();
    const names = pinned(new Vec<Pinned<Buf>>());
    names.reserve(knownBufs.length);
    for (const knownBuf of knownBufs) names.push(plainString(knownBuf.bytes()));
    const close2 = best !== null ? (editDistance_U8CopiedIterU8(name.bytes(), best.bytes()) <= most ? best : null) : null;
    let hint: Pinned<Buf>;
    if (close2 !== null) {
      const buffer = pinned(plainString(close2.bytes()));
      hint = concat(letters("\n  Did you mean "), buffer.bytes(), letters("?"));
    } else if (close2 === null && names.length === 0) {
      hint = new Buf();
    } else {
      const buffer = pinned(plainOneOf(names.all()));
      hint = concat(letters("\n  Expected "), buffer.bytes());
    }
    const buffer = pinned(plainString(name.bytes()));
    message = concat(letters("Unknown option "), buffer.bytes(), letters(" for "), rule, hint.bytes());
  } else if (why.kind === WhyKind.Missing) {
    const name = why.value;
    message = concat(rule, letters(" needs the option "), plainString(name.bytes()).bytes());
  } else if (why.kind === WhyKind.Most && why.second === Of.Items && key === null && why.first === 0) {
    message = concat(rule, letters(" takes no options"));
  } else if (why.kind === WhyKind.Most && why.second === Of.Items && key === null) {
    const most = why.first;
    message = concat(rule, letters(" takes at most "), counted(most, "option").bytes());
  } else if (why.kind === WhyKind.Least && why.second === Of.Items && key === null && path.length === 0) {
    const least = why.first;
    message = concat(rule, letters(" needs at least "), counted(least, "option").bytes());
  } else if (why.kind === WhyKind.Most && why.second === Of.Items && key !== null) {
    message = concat(letters("Too many items in "), key.bytes(), letters(" for "), rule, expected2.bytes());
  } else if (key === null) {
    message = concat(printed(error.data).bytes(), letters(" is not a valid option for "), rule, expected2.bytes());
  } else {
    if (key === null) unreachable();
    const value = pinned(printed(error.data));
    const buf = pinned(new Buf());
    const bytess: Lasting<Bytes[]> = [value.bytes(), letters(" is not valid for "), key.bytes(), letters(" of "), rule, expected2.bytes()];
    for (const item of bytess) buf.add(item);
    message = buf;
  }
  return new OptionMistake(path, isAboutKey, message);
}
