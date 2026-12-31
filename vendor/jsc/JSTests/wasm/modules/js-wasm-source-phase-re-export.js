//@ requireOptions("--useSourcePhaseImports=1", "--useImportDefer=1")
import source sum from "./sum.wasm";
import def, { sum as sum1, renamed } from "./source-phase/re-export-1.js";
import { sum as sum2 } from "./source-phase/star-same.js";
import { indirect } from "./source-phase/indirect.js";
import * as ns from "./source-phase/star-same.js";
import * as different from "./source-phase/star-different.js";
import * as differentPhase from "./source-phase/star-different-phase.js";
import * as cycleA from "./source-phase/cycle-a.js";
import * as cycleB from "./source-phase/cycle-b.js";
import defer * as deferred from "./source-phase/deferred.js";
import { source as fromWasm } from "./source-phase/import-re-export.wasm";
import * as assert from '../assert.js';

assert.truthy(sum instanceof WebAssembly.Module);
for (let value of [sum1, renamed, def, sum2, indirect, ns.sum, cycleA.source, cycleA.result, cycleB.early, fromWasm, eval("sum1"), eval("indirect")])
    assert.eq(value, sum);

// Re-exports of one module source object are not ambiguous. Anything else is.
assert.eq(Object.keys(ns).join(), "renamed,sum");
assert.eq(Object.keys(different).join(), "renamed");
assert.eq(Object.keys(differentPhase).join(), "renamed");

assert.eq(globalThis.deferredEvaluated, undefined);
assert.truthy(deferred.source instanceof WebAssembly.Module);
assert.eq(globalThis.deferredEvaluated, true);

assert.throws(() => { sum1 = 42; }, TypeError, `Attempted to assign to readonly property.`);
assert.eq(Object.getOwnPropertyDescriptor(ns, "sum").value, sum);

for (let i = 0; i < wasmTestLoopCount; ++i) {
    if (ns.sum !== sum2)
        throw new Error("bad source");
}

for (let file of ["import-ambiguous", "import-ambiguous-phase"]) {
    import(`./source-phase/${file}.js`).then($vm.abort, error => {
        assert.truthy(error instanceof SyntaxError);
        assert.truthy(error.message.includes("ambiguous"));
    }).catch($vm.abort);
}
