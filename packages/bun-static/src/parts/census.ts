// For BUN_STATIC_CENSUS=<directory>. The program counts the runs and the allocations of each site, and bench/census.ts reports on them.
//
// What a site has become is read from the calls that were emitted for it, and not from what an analysis says.

import { appendFileSync } from "node:fs";
import { FUNCTIONS } from "../runtime";
import type { Fn } from "../scope";
import type { RegInstr } from "../ssa";
import type { IrInstr } from "./ir";
import { idOf } from "./lower";

export const CENSUS = process.env.BUN_STATIC_CENSUS;
/** Loading that module changes MessagePort, whose members the compiler copies from its own. */
const threadId: number = CENSUS && require("node:worker_threads").threadId;
const STUBS = ["", ...FUNCTIONS.keys().map(name => name.replace(/^part_/, ""))];
const TRIVIAL =
  /^(const|word|mov|param|argument|count|jmp|br|ret|load|store|poke|not|is|seq|[lg][te]|advance|nonnull|reach(ed)?|unreachable|resume|suspend|forget|catch)$/;

/** Of one procedure. */
export class Census {
  static #next = 0;
  #rows: string[] = [];
  /** What the current site calls, without what is inlined there. */
  #callees = new Set<string>();

  /** "mark" emits a call of `part_census`. There is no room for one at each site of code that has never run. */
  constructor(
    private mark: (id: number) => void,
    private hasRun: boolean,
  ) {}
  calls(id: number) {
    if (STUBS[id] !== "census") this.#callees.add(STUBS[id] ?? "direct");
  }
  site<T>(i: RegInstr, fn: Fn, isFirst: boolean, emit: () => T): T {
    if (TRIVIAL.test(i.op) && (this.hasRun || !isFirst)) return emit();
    const id = this.hasRun || isFirst ? ((threadId % 128) << 24) + ++Census.#next : 0;
    const outer = this.#callees;
    if (id) this.mark(id);
    const own = (this.#callees = new Set());
    const result = emit();
    this.#callees = outer;
    const op = i.op === "runtime" ? i.x : i.op === "get" && !result ? "method" : i.op;
    const place = id
      ? [
          i.node.start,
          i.node.quote?.[1],
          `${fn.name.replace(/\s/g, "")}@${fn.node.start}`,
          idOf(fn),
          (i as Partial<IrInstr>).index,
        ]
      : [];
    this.#rows.push([id, id && !this.hasRun ? "cold" : op, [...own], ...place].join("\t") + "\n");
    return result;
  }
  write() {
    appendFileSync(`${CENSUS}/census${threadId}.tsv`, this.#rows.join(""));
  }
}
