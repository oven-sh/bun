"use dough";
"use on demand";
// What a file declares.
import type { JS } from "../../engine/index.ts";
import { RegExpObject } from "../../engine/index.ts";

export class Settings {
  only = false;
  runsTodo = false;
  isConcurrent = false;
  bail = 0;
  mostAtOnce = 20;
  retry = 0;
  repeat = 1;
  timeout = 5000;
  /** What the file has asked for, or -1. */
  timeoutOfFile = -1;
  filter: RegExpObject | null = null;
  updatesSnapshots = false;
  printsDots = false;
  onlyFailures = false;
  isOn = false;
}
export const settings = new Settings();

export const enum Mode {
  Normal,
  Failing,
  Fails,
  Todo,
  Skip,
  FilteredOut,
}
export const MODES = ["normal", "failing", "fails", "todo", "skip", "filtered_out"];

export const enum Concurrency {
  Inherited,
  No,
  Yes,
}

export const enum Only {
  No,
  Contains,
  Yes,
}

/** What `.skip`, `.only` and the like have said. */
export class Modifiers implements Value {
  constructor(
    readonly mode: Mode,
    readonly concurrency: Concurrency,
    readonly isOnly: boolean,
  ) {}
}
export const PLAIN = new Modifiers(Mode.Normal, Concurrency.Inherited, false);

export abstract class Declared {
  readonly isConcurrent: boolean;
  readonly mode: Mode;
  only: Only;
  hasCallback = false;

  constructor(
    readonly name: string | null,
    readonly parent: Scope | null,
    modifiers: Modifiers,
  ) {
    this.isConcurrent = modifiers.concurrency === Concurrency.Inherited ? parent?.isConcurrent === true : modifiers.concurrency === Concurrency.Yes;
    this.mode = parent !== null && parent.mode !== Mode.Normal ? parent.mode : modifiers.mode;
    this.only = modifiers.isOnly ? Only.Yes : Only.No;
  }

  /** From the outermost. */
  names(): string[] {
    const names = [this.name ?? "(unnamed)"];
    for (let s = this.parent; s !== null; s = s.parent) if ((s.name ?? "") !== "") names.push(s.name!);
    return names.toReversed();
  }
}

export const enum Hook {
  BeforeAll,
  BeforeEach,
  AfterEach,
  AfterAll,
  OnTestFinished,
}

/** A test or a hook. */
export class Entry extends Declared {
  /** Undefined if it does not run. */
  readonly callback: JS;
  retries = 0;
  repeats = 0;
  wasAddedByTest = false;

  constructor(
    name: string | null,
    parent: Scope | null,
    modifiers: Modifiers,
    callback: JS,
    /** 0 for none. */
    readonly timeout: number,
    readonly takesDone: boolean,
  ) {
    super(name, parent, modifiers);
    this.callback = this.mode === Mode.Skip || (this.mode === Mode.Todo && !settings.runsTodo) ? undefined : callback;
    this.hasCallback = this.callback !== undefined;
  }
}

export class Scope extends Declared {
  readonly children: Declared[] = [];
  readonly hooks: Entry[][] = [[], [], [], []];
  hasFailed = false;

  add(child: Declared): void {
    this.children.push(child);
    for (let s: Scope | null = this; s !== null && s.parent !== null; s = s.parent) {
      if (child.only !== Only.No) s.only = Only.Contains;
      if (child.hasCallback) s.hasCallback = true;
    }
  }
}

/** It has the hooks of the preloaded files. */
export const outermost = new Scope(null, null, PLAIN);
