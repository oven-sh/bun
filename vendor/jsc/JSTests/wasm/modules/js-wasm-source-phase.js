//@ requireOptions("--useSourcePhaseImports=1")
import source start from "./start.wasm";
import source startAgain from "./start.wasm";
import source missingImport from "./source-phase/missing-import.wasm";
import source startTrap from "./source-phase/start-trap.wasm";
import source from from "./sum.wasm";
import source source from "./sum.wasm";
import { source as source1, addOne } from "./source-phase/source-then-evaluation.js";
import { source as source2, getMem } from "./source-phase/evaluation-then-source.js";
import * as assert from '../assert.js';

for (let module of [start, missingImport, startTrap, from, source, source1, source2]) {
    assert.truthy(module instanceof WebAssembly.Module);
    assert.eq(Object.getPrototypeOf(module), WebAssembly.Module.prototype);
}
assert.eq(start, startAgain);
assert.eq(from, source);
assert.truthy(start !== source);
assert.eq(new WebAssembly.Instance(source).exports.sum(32, 42), 74);

let instance = new WebAssembly.Instance(start);
assert.eq(instance.exports.get(), 1);
assert.throws(() => new WebAssembly.Instance(startTrap), WebAssembly.RuntimeError, `Unreachable code should not be executed`);

// Its dependencies are not loaded.
assert.eq(WebAssembly.Module.imports(missingImport)[0].module, "./does-not-exist.js");

assert.eq(addOne(32), 33);
assert.eq(getMem(0), 42);

assert.throws(() => { source = 42; }, TypeError, `Attempted to assign to readonly property.`);
assert.eq((0, eval)("typeof source"), "undefined");
assert.eq(eval("source"), from);
for (let i = 0; i < wasmTestLoopCount; ++i) {
    if (source !== from)
        throw new Error("bad source");
}
