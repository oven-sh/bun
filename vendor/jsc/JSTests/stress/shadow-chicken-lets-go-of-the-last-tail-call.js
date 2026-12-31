//@ runDefault("--forceDebuggerBytecodeGeneration=1")

"use strict";

// Functions are compiled for a debugger and log their calls, but none is attached, as after a debugger has detached.
// A native function logs no prologue, so this leaves a tail packet at the end of the log.
function callNativeFunctionInTailPosition() {
    let captured = { };
    return (() => Array.isArray(captured))();
}

function countScopesInLog(json) {
    let { nodes, nodeClassNames, roots, labels } = JSON.parse(json);
    let classNames = new Map;
    for (let i = 0; i < nodes.length; i += 7)
        classNames.set(nodes[i], nodeClassNames[nodes[i + 2]]);
    let count = 0;
    for (let i = 0; i < roots.length; i += 3) {
        if (labels[roots[i + 1]] === "Debugger" && classNames.get(roots[i]) === "JSLexicalEnvironment")
            count++;
    }
    return count;
}

callNativeFunctionInTailPosition();
gc();
gc();
let snapshot = generateHeapSnapshotForGCDebugging();

let count = countScopesInLog(snapshot);
if (count)
    throw new Error("ShadowChicken still holds the scope of a function that has returned: " + count);
