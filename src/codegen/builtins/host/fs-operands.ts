import * as b from "../lib.ts";

/** Views passed as paths or data are pinned while they are read (`PinnedArrayBuffer`), which moves the bytes of small ones. `readSync` and `readvSync` fill views. */
export const heapsOfViews = ["TypedArrayStorage", "TypedArrayElements"] as const;

/** How `node:fs` operations use their arguments (`args::*::from_js` in node_fs.rs). All but `readFile` neither keep nor return any. */
export const fsOperandUses = [
  ...b.optionBag([
    "bigint",
    "encoding",
    "flag",
    "flush",
    "force",
    "maxRetries",
    "mode",
    "recursive",
    "retryDelay",
    "signal",
    "throwIfNoEntry",
    "withFileTypes",
  ]),
  b.readsContents(),
  b.writesContents(),
  b.printedByFormatter("constructor"),
];

/** `readFile` fills the view under `buffer` of its options (`ReadFileDestination` in node_fs.rs). The Buffer that it answers lies over the bytes of that view. */
const readFileOperandUses = [...fsOperandUses, b.memberStoredIn(["buffer"], b.nativeMemory)];
/** `readFileSync` calls a function under `buffer` before it returns. */
export const readFileSyncOperandUses = [...readFileOperandUses, b.runs(b.calls("buffer"))];
/** `readFile` and `readFileCb` call it once the file is open, from the task that settles: `this` is the options, and the argument the size of the file. */
export const readFileLaterOperandUses = (operand: b.OperandName) => [
  ...readFileOperandUses,
  b.memberCalled(["buffer"], { times: "Later", this: b.operand(operand), args: [b.f64], result: "Escapes" }),
];
