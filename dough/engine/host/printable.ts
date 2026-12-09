"use dough";
import { endFlight, JSSymbol, Loose, nullProtoShape, Trace, traceOfThrow } from "../index.ts";
import type { JS } from "../index.ts";
import type { Printer } from "./inspect.ts";

/** How what `toJSON` gives is shown, with all keys in quotes */
export const enum Json {
  AsItIs,
  AsObject,
  AfterName,
}

/** A method that is told whether there are colors. It gives a text, a `Json`, or nothing if there is nothing special about the object. */
export const symPrintAs = new JSSymbol("printAs");
symPrintAs.isPrivate = true;

/** It has a format of its own. */
export abstract class Printable extends Loose {
  abstract print(to: Printer): void;
}

/** What has been thrown, with where that was. No script gets to see it. */
export class Thrown extends Loose {
  readonly trace: Trace | null;

  constructor(readonly value: JS) {
    super(nullProtoShape);
    this.trace = traceOfThrow(value);
    endFlight();
  }
}

/** It is shown by the name of its native class. */
export abstract class Named extends Loose {
  abstract nativeName(): string;
}
