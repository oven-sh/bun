// A page of the image is the process's own as soon as one word of it changes. So what is likely to change is kept together,
// in an area for each kind, rather than where it happens to be needed first.

import type { Image } from "../image";
import type { Instance } from "../infer";
import type { Fn } from "../scope";

export type Area = "used sites" | "other sites" | "bodies" | "members";
/** An area takes so many bytes of the image at a time. Its ends share their pages with something else. */
const STRETCH = 16 << 10;
/** The most instructions of a function that is taken to be inlined everywhere. */
const MAX_SMALL = 30;

export class Areas {
  #free = new Map<Area, { at: number; end: number }>();
  constructor(
    private image: Image,
    private onReserved?: (at: number) => void,
  ) {}

  reserve(area: Area, bytes: number) {
    bytes = (bytes + 3) & -4;
    if (!bytes || bytes > STRETCH / 4) return this.image.reserve(bytes);
    const free = this.#free.getOrInsert(area, { at: 0, end: 0 });
    if (free.at + bytes > free.end) free.end = (free.at = this.image.reserve(STRETCH)) + STRETCH;
    this.onReserved?.(free.at);
    return (free.at += bytes) - bytes;
  }
}

/** Whether its part uses it as a constructor or for its members, which writes to its object. */
export function seemsChanged({ node }: Fn) {
  const id = node.type === "FunctionDeclaration" ? node.id : node.parent?.init === node && node.parent.id;
  return (
    node.generator ||
    id?.v?.refs.some(({ node: use, node: { parent: p } }: Pick<Fn, "node">) =>
      p?.object === use
        ? !/^(call|apply|bind)$/.test(p.property.name)
        : p?.type === "NewExpression"
          ? p.callee === use
          : p?.operator === "instanceof",
    )
  );
}

/** What is inlined gets no mark, so this adds the callees that are likely to be. */
export function withInlined(marked: Set<Instance>, all: Instance[]) {
  const calleesOf = (f: Instance) => f.instrs().flatMap(i => i.arms.flatMap(arm => arm.target ?? []));
  const calls = Map.groupBy(all.flatMap(calleesOf), f => f);
  for (const f of marked)
    for (const callee of calleesOf(f))
      if (calls.get(callee)!.length === 1 || callee.instrs().length <= MAX_SMALL) marked.add(callee);
  return marked;
}
