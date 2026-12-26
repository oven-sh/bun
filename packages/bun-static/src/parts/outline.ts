// What the parts of a large program have to know of each other: the top-level variables. scan.ts has looked at each part.

import { SYSTEM_PREFIX, type SystemLibrary } from "../system";
import { Purity, type Claim } from "./pure";
import type { Scanned } from "./scan";
import { isSealed, mayChange } from "./sealed";

/** What a direct call has to pass. */
export interface Callee {
  id: number;
  /** The number of parameters, or -1 if it asks for its arguments or its target. */
  params: number;
  usesThis: boolean;
}
/** The number of a module and of a step in it. That is 0 before it starts, 1 during its imports, and counts its other statements from 2. */
export type Progress = [number, number];
/** It has to survive JSON. "onlyIn" is the end of the one part that mentions it. */
export type TopLevel = { at: number; isConst: boolean; isLexical: boolean; onlyIn?: number } & (
  | { kind: "constant"; value: unknown }
  | { kind: "function"; callee: Callee; module?: number }
  /** The function sets it when it is first read. Several names may share one. */
  | { kind: "lazy"; id: number; after?: Progress; takes?: "exports" | "member" | "state" }
  /** The bundler's wrapper of one. Its number is 0 if running it does nothing. */
  | { kind: "module"; number: number; imports: number; hasCode: boolean }
  /** "isUnread" is for a `syncedImport` that waits for its first use. Those of one member all use the variable "storedAs". */
  | {
      kind: "variable";
      isChecked: boolean;
      isUndeclared?: boolean;
      initial?: number;
      isAssigned?: boolean;
      isUnread?: boolean;
      storedAs?: string;
    }
);
/** What becomes of a declarator or a statement that does not run when the program starts. */
export const TREATMENTS = ["dropped", "function", "module", "lazy"] as const;
export type Treatment = (typeof TREATMENTS)[number];
export interface Outline {
  variables: Map<string, TopLevel>;
  /** By position. */
  treatments: Map<number, Treatment>;
  /** The bundler's helpers that call their argument at most once. */
  wrappers: Set<string>;
  /** The globals and their members that something assigns, as "Date.now". */
  replaced: Set<string>;
  /** Where the system library ends and the program begins. */
  systemEnd: number;
  sloppyFrom?: number;
  /** Where each part ends. */
  ends: number[];
  /** By the number of a module, the id of its code or 0, then the numbers of those that it imports. */
  graph: number[][];
  modules: Set<string>;
  /** The module and the member of each named import that is lazy. */
  members: [string, string][];
}

/** The system library has this module's name only. The object is the prelude's, which hears of changes to it. */
export const isOfPrelude = (module: string) => module.endsWith("util/types");

/** What a part sees of it. */
export interface SharedOutline extends Omit<
  Outline,
  "variables" | "treatments" | "ends" | "graph" | "modules" | "members"
> {
  variables: Pick<Outline["variables"], "get" | "has">;
  treatments: Pick<Outline["treatments"], "get" | "has">;
}

export const hashOfName = (name: string) => Bun.hash.crc32(name) >>> 1;

/** As in prebuilt.h. */
export const NO_MODULE = 1 << 24;
/** The numbers below are those of the runtime's functions. A multiple of 8, and as in doubts.h. */
export const FIRST_FUNCTION = 2048;
export const [PLAIN, INITIALIZER, MAIN, RESUME] = [0, 1, 2, 4];
/** What the id of a plain function grows by for each `Depth` of owned.ts. */
export const FOR_CALLER = [0, 3, 7];
/** A function is known by where it starts. */
export const idAt = (position: number, role: number) => FIRST_FUNCTION + 8 * position + role;
export const positionOfId = (id: number) => (id - FIRST_FUNCTION) >>> 3;

/** What a statement of a module calls without arguments, or sets to something that may be pure. */
export type Step = { calls?: string; start?: number; sets?: string; unpacks?: string[]; claim?: Claim };
/** In place of the name of a member that an operation uses or may run. */
export const ANY_MEMBER = "*";
type Listeners = ReturnType<typeof outliner>["listeners"];
export type Event = { [Name in keyof Listeners]: [Name, ...Parameters<Listeners[Name]>] }[keyof Listeners];

/** Takes the parts in their order. */
export function outliner(system?: SystemLibrary) {
  const found: Outline = {
    variables: new Map(),
    treatments: new Map(),
    wrappers: new Set(),
    replaced: new Set(),
    systemEnd: system?.source.length ?? 0,
    ends: [],
    graph: [[0]],
    modules: new Set(),
    members: [],
  };
  const { variables, treatments } = found;
  const [assigned, assignedMembers] = [new Set<string>(), new Set<string>()];
  /** Those that have no initializer, and that no statement of a module has set yet. */
  const bare = new Set<string>();
  const wrapped = new Map<string, { start: number; id: number; steps: Step[]; hoisted: TopLevel[] }>();
  /** The bundler puts the variables of a module between the name of its file and its wrapper. */
  const ofFile: TopLevel[] = [];
  /** What the bundler writes in place of the wrapper of a module without statements. */
  const empty = new Set<string>();
  const purity = new Purity();
  /** What a variable becomes unless something assigns it. */
  const hopes = new Map<string, () => Partial<TopLevel> | undefined>();
  const imports = new Map<string, number>();
  /** These are constants, so an assignment is to a local of the same name, or throws. */
  const imported = new Set<string>();
  /** Until the program's own code has run, nothing has seen a variable before its declaration. */
  let hasRun = false;
  /** The names of the accessors, by which a mere operation can run such code. A conversion counts as ANY_MEMBER. */
  const hooks = new Set<string>();
  /** Whether a class has one for its instances. Until there is an instance, only its prototype leads to that. */
  let hasPrototypeHook = false;
  /** The names of the setters among those. */
  const setters = new Set<string>();
  let isWhole = false;
  /** By the hash of a name, the end of the part that mentions it, or 0 if several do. */
  const mentions = new Map<number, number>();

  function declare(name: string, kind: string, at: number) {
    if (variables.has(name)) return void assigned.add(name);
    const isLexical = kind !== "var";
    variables.set(name, {
      kind: "variable",
      at,
      isLexical,
      isConst: isLexical && kind !== "let",
      isChecked: isLexical && hasRun,
    });
    ofFile.push(variables.get(name)!);
  }
  const lazyAt = (start: number) => ({ kind: "lazy", id: idAt(start, INITIALIZER) }) as const;
  const keepsImports = (module: string) =>
    system?.modules.includes(module.replace(/^(node:)?/, "node:")) && !isOfPrelude(module);
  const synced: [name: string, module: string, member: string, start: number, declarator: number][] = [];
  const listeners = {
    declare,
    synced: (...what: (typeof synced)[0]) => void synced.push(what),
    run: () => void (hasRun = true),
    hook: (member: string) => void hooks.add(member),
    operation(member: string) {
      hasRun ||= member === ANY_MEMBER ? hooks.size > 0 : hooks.has(member) || hooks.has(ANY_MEMBER);
    },
    prototypeSetter: (member: string) => void setters.add(member),
    /** A store can only run a setter of its name. */
    prototypeStore: (member: string) => void (hasRun ||= setters.has(member) || setters.has(ANY_MEMBER)),
    prototypeHook: () => void (hasPrototypeHook = true),
    /** That of a built-in inherits from no class of the program. */
    prototype: (of: string) => void (hasRun ||= hasPrototypeHook && (variables.has(of) || !(of in globalThis))),
    file: () => void (ofFile.length = 0),
    /** Its resource is disposed of at the end of its part. */
    using: () => void (isWhole = true),
    sloppy: (start: number) => void (found.sloppyFrom = start),
    wrapper: (name: string) => void found.wrappers.add(name),
    empty: (name: string) => void (hasRun || empty.add(name)),
    bare: (name: string, isBare: boolean) => void (isBare ? bare.add(name) : bare.delete(name)),
    /** One that is set later may have had no value when a module looked at it. */
    define: (name: string, claim: Claim) => void (hasRun || purity.define(name, claim)),
    hope(name: string, start: number, treatment: Treatment, facts: Partial<TopLevel>) {
      if (!hasRun) hopes.set(name, () => (treatments.set(start, treatment), facts));
    },
    function(name: string, callee: Callee, claim: Claim) {
      purity.define(name, claim);
      declare(name, "var", -1);
      Object.assign(variables.get(name)!, { initial: callee.id, at: -1 });
      hopes.set(name, () => ({ kind: "function", callee }));
    },
    undeclared(name: string) {
      Object.assign(variables.get(name)!, { isChecked: true, isUndeclared: true });
      assigned.add(name);
    },
    hoisted(name: string, start: number) {
      hopes.set(name, () => (treatments.set(start, "lazy"), { ...lazyAt(start), at: -1 }));
    },
    exports(name: string, declarator: number, start: number) {
      // Only the namespace of a module is there from the start.
      if (hasRun && start >= found.sloppyFrom!) return;
      hopes.set(
        name,
        () => (treatments.set(declarator, "dropped").set(start, "lazy"), { ...lazyAt(start), takes: "exports" }),
      );
    },
    /** A member that the program may replace has to be read first. */
    import(name: string, start: number, spelling: string, module: string, member: string, declarator: number) {
      if (!declarator) imported.add(name);
      hopes.set(name, () => {
        if (member && assignedMembers.has(member) && !keepsImports(module)) return;
        if (declarator) treatments.set(declarator, "dropped");
        treatments.set(start, imports.has(spelling) ? "dropped" : "lazy");
        if (!imports.has(spelling) && member && !keepsImports(module)) found.members.push([module, member]);
        const takes = mayChange(module, member) ? "state" : "member";
        return { ...lazyAt(imports.getOrInsert(spelling, start)), takes };
      });
    },
    module(name: string, start: number, id: number, steps: Step[]) {
      for (const step of steps) {
        for (const name of step.unpacks ?? []) if (!bare.delete(name)) assigned.add(name);
        if (!step.sets) continue;
        if (!bare.delete(step.sets)) assigned.add(step.sets);
        else if (purity.define(step.sets, step.claim!, name)) continue;
        step.sets = undefined;
      }
      wrapped.set(name, { start, id, steps, hoisted: ofFile.splice(0) });
    },
  };

  /** Imports become a table, pure statements wait for their first use, and what is left is the code of a module. */
  function settleModules() {
    const isStable = (name: string) => !assigned.has(name);
    const isHoisted = (name: string) => isStable(name) && variables.get(name)?.at === -1;
    const pure = purity.settle(
      isStable,
      isHoisted,
      name => !variables.has(name) && isStable(name) && !assignedMembers.has(name),
    );
    for (const name of wrapped.keys()) if (!isStable(name)) wrapped.delete(name);
    const isImport = ({ calls }: Step) => wrapped.has(calls!) || (empty.has(calls!) && isStable(calls!));
    const importsOf = (steps: Step[]) => steps.slice(0, steps.findIndex(s => !isImport(s)) >>> 0).map(s => s.calls!);
    const [needed, importers] = [new Set<string>(), new Map([...wrapped.keys()].map(name => [name, [] as string[]]))];
    for (const [name, { steps }] of wrapped) {
      for (const other of importsOf(steps)) importers.get(other)?.push(name);
      if (importsOf(steps).length < steps.length) needed.add(name);
    }
    for (const name of needed) for (const other of importers.get(name)!) needed.add(other);
    const numbers = new Map([...wrapped.keys()].filter(name => needed.has(name)).map((name, n) => [name, n + 1]));
    for (const [name, { start, id, steps }] of wrapped) {
      const [number, imports] = [numbers.get(name) ?? 0, importsOf(steps)];
      let step = 2;
      for (const { start, sets } of steps.slice(imports.length)) {
        if (!pure.has(sets!) && step++) continue;
        treatments.set(start!, "lazy");
        Object.assign(variables.get(sets!)!, lazyAt(start!), { after: [number, step] });
      }
      treatments.set(start, "module");
      Object.assign(variables.get(name)!, {
        kind: "module",
        number,
        imports: imports.length,
        hasCode: step > 2,
        at: -1,
      });
      if (number)
        found.graph.push([
          step > 2 ? id : 0,
          ...new Set(imports.flatMap(other => (other !== name && numbers.get(other)) || [])),
        ]);
    }
  }
  function add(part: Scanned, end: number, isLast: boolean): void {
    for (const event of part.events) (listeners[event.shift() as Event[0]] as Function)(...event);
    for (const hash of part.mentioned) if (mentions.getOrInsert(hash, end) !== end) mentions.set(hash, 0);
    for (const name of part.assigned) assigned.add(name);
    for (const name of part.assignedMembers) assignedMembers.add(name);
    for (const name of part.modules) found.modules.add(name);
    if (!isWhole || isLast) found.ends.push(end);
    if (end !== found.systemEnd) return;
    // The program starts afresh.
    for (const [name, facts] of hopes) if (!assigned.has(name)) Object.assign(variables.get(name)!, facts());
    for (const known of [hopes, assigned, assignedMembers, mentions, hooks, setters]) known.clear();
    hasRun = hasPrototypeHook = false;
  }
  function finish() {
    settleModules();
    const firstNames = new Map<string, string>();
    for (const [name, module, member, start, declarator] of synced) {
      const first = firstNames.getOrInsert(`${module} ${member}`, name);
      if (first !== name) {
        variables.set(name, Object.assign(variables.get(first)!, { storedAs: first }));
        treatments.set(declarator, "dropped").set(start, "dropped");
        mentions.set(hashOfName(first), 0).set(hashOfName(name), 0);
        continue;
      }
      if (assignedMembers.has(member) && !keepsImports(module)) continue;
      if (!keepsImports(module)) found.members.push([module, member]);
      Object.assign(variables.get(name)!, { isUnread: true });
    }
    for (const name of assigned) {
      const top = variables.get(name);
      if (top?.kind === "variable" && !top.isConst) top.isAssigned = true;
    }
    for (const [name, facts] of hopes)
      if (!assigned.has(name) || imported.has(name)) Object.assign(variables.get(name)!, facts());
    for (const name of assigned) {
      const [global, key] = name.replace(/^(globalThis|global|self)\./, "").split(".");
      if (global in globalThis && key !== "prototype" && !variables.has(global) && !isSealed(global, key))
        found.replaced.add(key ? `${global}.${key}` : global);
    }
    for (const [name, { hoisted }] of wrapped) {
      const { number } = variables.get(name) as { number: number };
      for (const top of number ? hoisted : []) if (top.kind === "function") top.module = number;
    }
    variables.forEach((top, name) => {
      const isPlain =
        top.kind === "lazy"
          ? !top.takes
          : top.kind === "variable"
            ? !top.initial && !top.isUndeclared
            : top.kind === "function";
      const end = isPlain && !found.wrappers.has(name) ? mentions.get(hashOfName(name))! : 0;
      if (end && !name.startsWith(SYSTEM_PREFIX)) top.onlyIn = end;
    });
    return found;
  }
  return { listeners, add, finish };
}
