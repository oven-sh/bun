//@ requireOptions("--useSourcePhaseImports=1")
import * as assert from '../assert.js';

async function rejection(promise) {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    throw new Error("not rejected");
}

async function test() {
    let start = await import.source("./start.wasm");
    assert.truthy(start instanceof WebAssembly.Module);
    let startNS = await import("./start.wasm");
    assert.eq(startNS.get(), 1);
    assert.eq(await import.source("./start.wasm"), start);

    let { sum } = await import("./sum.wasm");
    assert.eq(sum(1, 2), 3);
    let sumSource = await import.source("./sum.wasm", {});
    assert.eq(new WebAssembly.Instance(sumSource).exports.sum(1, 2), 3);

    let [a, b, c] = await Promise.all([import.source("./constant.wasm"), import("./constant.wasm"), import.source("./constant.wasm")]);
    assert.truthy(a instanceof WebAssembly.Module);
    assert.eq(a, c);

    // Failures of later phases are not visible to the source phase.
    for (let file of ["missing-import", "start-trap"]) {
        let first = await import.source(`./source-phase/${file}.wasm`);
        await rejection(import(`./source-phase/${file}.wasm`));
        assert.eq(await import.source(`./source-phase/${file}.wasm`), first);
    }
    await rejection(import("./source-phase/retry.js"));
    await rejection(import("./source-phase/retry.js"));

    assert.truthy(await rejection(import.source("./source-phase/invalid.wasm")) instanceof WebAssembly.CompileError);
    assert.truthy(await rejection(import("./source-phase/invalid.wasm")) instanceof WebAssembly.CompileError);
    assert.truthy(await rejection(import.source("./source-phase/invalid.wasm")) instanceof WebAssembly.CompileError);
    await rejection(import.source("./source-phase/no-such-file.wasm"));
    await rejection(import.source("./source-phase/no-such-file.wasm"));
    assert.truthy(await rejection(import.source({ toString() { throw new RangeError; } })) instanceof RangeError);

    for (let i = 0; i < 2; ++i) {
        assert.truthy(await rejection(import.source("./source-phase/js.js")) instanceof SyntaxError);
        assert.truthy(await rejection(import("./source-phase/static-js.js")) instanceof SyntaxError);
        assert.truthy(await rejection(import.source("./source-phase/json.json", { with: { type: "json" } })) instanceof SyntaxError);
    }
    assert.eq(globalThis.jsEvaluated, undefined);
    assert.eq((await import("./source-phase/js.js")).value, 42);
    assert.eq(globalThis.jsEvaluated, 1);
    assert.truthy(await rejection(import.source("./source-phase/js.js")) instanceof SyntaxError);

    // The promise is resolved with the module source object, which may be a thenable.
    WebAssembly.Module.prototype.then = function (resolve) { resolve("then"); };
    assert.eq(await import.source("./sum.wasm"), "then");
    delete WebAssembly.Module.prototype.then;
    assert.eq(await import.source("./sum.wasm"), sumSource);
}

test().catch(error => {
    print(error, error.stack);
    $vm.abort();
});
