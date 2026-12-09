"use dough";
import { Node } from "./ast.ts";
import { Plan } from "./files.ts";
import { Names } from "./names.ts";

export class Parsed {
  used: Gc<Set<string>> | null = null;

  constructor(
    readonly src: string,
    readonly ast: Node,
  ) {}
}

/** Of types beside open classes */
export class Mixing {
  /** What has no types is left out until all is known of what has. */
  leavesOut = true;
  opensAll = false;
  /** The first of each family */
  readonly opened = new Set<string>();
  /** Places that take anything, whatever they say */
  readonly doubted = new Set<string>();
  /** Files that files without types import */
  readonly loosened = new Set<string>();
  private known: int = 0;
  private times: int = 0;

  private found(): int {
    return (this.opensAll ? -1 : this.opened.size) + this.loosened.size * 1000000;
  }

  /** What has been found out about classes that are open by now is no use. */
  hasNews(): boolean {
    if (this.found() === this.known) return false;
    this.opensAll ||= ++this.times > 3;
    this.known = this.found();
    return (this.leavesOut = true);
  }
}

/** What outlasts the rounds, whatever the grade */
export class Shelf {
  readonly mixing = new Mixing();
  readonly changedGlobals: Gc<Set<string>> = new Set<string>();
  /** The modules of this project, which are the same in every round */
  readonly parsed = new Map<string, Parsed>();
  readonly names = new Names();
  /** Functions of the library that go through what there is, and are lowered again if more turns up */
  readonly early = new Set<string>();
  /** Those that need all that has been found out about their values */
  readonly optimists = new Set<string>();
  /** Words that have come too late for a module which goes by them */
  readonly heard = new Set<string>();
  plan: Plan | null = null;
  /** For a file of JavaScript: where, why, and how often */
  readonly givenUp = new Map<string, Gc<[i32, string, int][]>>();
  retreats: int = 0;
  runtime = "";
  pure: Gc<Set<string>> | null = null;

  clear(): void {
    this.parsed.clear();
    this.names.known.clear();
  }
}
