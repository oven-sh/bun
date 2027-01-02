// The shapes that a read or a store is likely to meet, by where its objects are predicted to come from.

import { functionOf, type IrFunction } from "../ir";
import { originOf, type Prediction } from "../predict";
import { emptyStruct, Instance, isName, Stage, type Odds } from "./instances";

/** The objects of one origin. */
interface Family {
  /** The name that those of its shapes are made from, or 0 if that is not known. */
  root: number;
  /** So many slots are inside. */
  room: number;
  /** The keys that an object is made with. */
  finished: Odds;
  instance?: Instance;
  /** Its shapes are likely to tell its prototype for good. */
  keepsStruct?: boolean;
}
/** A shape, and how likely an instruction is to find it. Unless it is early, more keys may follow those of the stage. */
export interface Layout {
  stage: Stage;
  family: Family;
  /** The object is still being constructed. */
  isEarly: boolean;
  share: number;
}

const codes = new Map<number, IrFunction | undefined>();
const instances = new Map<number, Instance>();
const families = new Map<number, Family | undefined>();
/** The steps of those instances, which their memory goes by. Each subclass has all those of its base. */
let steps = 0;
const MAX_KEPT_STEPS = 60_000;
export function forgetLayouts() {
  for (const map of [codes, instances, families]) map.clear();
  steps = 0;
}

const codeOf = (id: number) => codes.getOrInsertComputed(id, functionOf);
export function instanceOf(id: number) {
  return instances.getOrInsertComputed(id, () => {
    const instance = new Instance(id, codeOf);
    steps += instance.steps;
    return instance;
  });
}
/** What a constructor declares, or 0 to leave that to "structOf" of shapes.ts. */
export function structOf(id: number) {
  if (steps > MAX_KEPT_STEPS) forgetLayouts();
  return emptyStruct(codeOf(id)!) ?? instanceOf(id).struct;
}

/** The first shape of an instance of that class, and how many of these keys it is expected to get inside, in this order. */
export function startOf(id: number, keys: string[]) {
  if (steps > MAX_KEPT_STEPS) forgetLayouts();
  if (!codeOf(id)) return;
  const { struct, room, finished } = instanceOf(id);
  const common = (stage: Stage) => keys.findIndex((key, n) => stage.keys[n] !== key) >>> 0;
  const count = Math.min(keys.length, room, Math.max(...finished.keys().map(common)));
  if (struct && count > 0) return { shape: struct >>> 0, count };
}

function familyOf(n: number): Family | undefined {
  const origin = originOf(n);
  if (origin.kind === "instance") {
    const instance = instanceOf(origin.fn);
    if (!instance.struct && !instance.isProfiled) return;
    const { struct: root, room, finished, isReshaped } = instance;
    return { root, room, finished, instance, keepsStruct: !isReshaped && !origin.hasComputedKeys };
  }
  if (origin.kind === "literal") {
    const { instrs } = codeOf(origin.fn)!.blocks.find(b => b.instrs.at(-1)!.index >= origin.index)!;
    const { op, x } = instrs[origin.index - instrs[0].index];
    if (op !== "object" || !x.keys.length || !x.keys.every(isName)) return;
    return { root: 1 + x.keys.length, room: x.keys.length, finished: new Map([[new Stage(x.keys), 1]]) };
  }
}

/** The likeliest comes first. */
export function layoutsAt(id: number, index: number, { receivers }: Prediction) {
  if (steps > MAX_KEPT_STEPS) forgetLayouts();
  const found = new Map<number | Stage, Layout>();
  const total = receivers.reduce((sum, [, share]) => sum + share, 0);
  for (const [origin, share] of receivers) {
    const family = families.getOrInsertComputed(origin, familyOf);
    if (!family) continue;
    const early = family.instance?.early.get(id)?.get(index);
    for (const [stage, chance] of early ?? family.finished) {
      const layout = found.getOrInsert(stage.nameFrom(family.root) || stage, {
        stage,
        family,
        isEarly: !!early,
        share: 0,
      });
      layout.share += (share / total) * chance;
    }
  }
  return [...found.values()].sort((a, b) => b.share - a.share);
}
