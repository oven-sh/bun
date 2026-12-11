// The stub for a spread gives up at a value that the slot of the copy cannot take as it is, and lets go of the source.
// That takes the layouts of this very program: little may escape, and the sibling gives the copy its slots.
// Prints the name of the case if it has passed. Argument: the case.
const state = { isDone: false };
// With fewer layouts in it, the copies do not take that way.
const kept: any[] = [];
kept.push({ a: 1 }, { b: 1 }, { c: 1 }, { d: 1 }, { e: 1 }, { f: 1 }, { g: 1 }, { h: 1 }, { i: 1 }, { j: 1 });
type Step = (i: number) => void;

function repeat(step: Step) {
  try {
    for (let i = 0, end = performance.now() + 700; !state.isDone && (i & 63 || performance.now() < end); i++) step(i);
  } finally {
    state.isDone = true;
  }
}
function race(change: Step, copy: Step) {
  const changer = new Thread(() => repeat(change));
  repeat(copy);
  changer.join();
}

const name = process.argv[2];
if (name === "unfinishedCopyLeavesNoField") {
  const sibling: { own: number; moved: string; refused: string } = { own: 1, moved: "set", refused: "text" };
  kept.push(sibling);
  const make = () => ({ moved: "set", refused: "text" });
  let source = make();
  race(
    i => {
      source = make();
      source.refused = i & 3 ? "text" : (undefined as any);
      for (let k = i & 511; k && !state.isDone; k--);
      delete (source as any).moved;
    },
    i => {
      const copy = { own: i, ...source };
      if (copy.moved === "set" && Object.keys(copy).length < 3)
        throw new Error("the copy has a field that it does not list");
      if (copy.refused === "") throw new Error("wrong value");
      kept[i & 1] = copy;
    },
  );
} else if (name === "unfinishedCopyKeepsDefault") {
  const sibling: { own: number; option: string; declined: string } = { own: 1, option: "set", declined: "text" };
  kept.push(sibling);
  const make = () => ({ option: "set", declined: "text" });
  let source = make();
  race(
    i => {
      source = make();
      source.declined = i & 3 ? "text" : (undefined as any);
      for (let k = i & 511; k && !state.isDone; k--);
      delete (source as any).option;
    },
    i => {
      // @ts-expect-error The source may not have it.
      const copy = { option: "default", own: i, ...source };
      if (copy.option !== "set" && copy.option !== "default") throw new Error("the default is lost");
      if (copy.declined === "") throw new Error("wrong value");
      kept[i & 1] = copy;
    },
  );
} else if (name === "unfinishedCopyPutsBackDefault") {
  const sibling: { own: number; choice: string; denied: string } = { own: 1, choice: "set", denied: "text" };
  kept.push(sibling);
  const make = () => ({ choice: "set", denied: "text" });
  let source = make();
  race(
    i => {
      source = make();
      source.denied = i & 3 ? "text" : (undefined as any);
      for (let k = i & 511; k && !state.isDone; k--);
      delete (source as any).choice;
      (source as any)[name] = 1;
    },
    i => {
      // @ts-expect-error The source may not have it.
      const copy = { choice: "default", own: i, ...source };
      if (copy.choice === "set" && Object.keys(copy).length > 3) throw new Error("the copy has the keys of two moments");
      if (copy.denied === "") throw new Error("wrong value");
      kept[i & 1] = copy;
    },
  );
} else {
  throw new Error("no such case");
}
console.log(name);
