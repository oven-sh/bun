// @bun
//@ requireOptions("--useWasmIPIntLazyParsing=true", "--acceptEagerWasmValidationOption=true")
// Ported from WebKit JSTests/wasm/stress/wasm-eager-validate-option.js (WebKit/WebKit@e780e1d628).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and the modules that it made with
// JSTests/wasm/Builder.js are the bytes that the Builder gave: each chain stays above its bytes as a comment.
// The jsc shell turns acceptEagerWasmValidationOption on for every script, and Bun does not: the directive names it,
// so that `eagerValidate: true` is read here as it is there.

const assert = {
    eq(lhs, rhs, msg) {
        const fail = () => {
            throw new Error(`Not the same: "${lhs}" and "${rhs}"` + (msg ? ": " + msg : ""));
        };
        if (typeof lhs !== typeof rhs)
            fail();
        if (Array.isArray(lhs) && Array.isArray(rhs) && lhs.length === rhs.length) {
            for (let i = 0; i !== lhs.length; ++i)
                assert.eq(lhs[i], rhs[i], msg);
        } else if (lhs !== rhs) {
            if (typeof lhs === "number" && isNaN(lhs) && isNaN(rhs))
                return;
            fail();
        } else if (typeof lhs === "number" && 1.0 / lhs !== 1.0 / rhs) // Distinguish -0.0 from 0.0.
            fail();
    },
    truthy(v, msg) {
        if (!v)
            throw new Error("Expected truthy" + (msg ? ": " + msg : ""));
    },
    falsy(v, msg) {
        if (v)
            throw new Error("Expected falsy" + (msg ? ": " + msg : ""));
    },
    instanceof(obj, type, msg) {
        if (!(obj instanceof type))
            throw new Error(`Expected a ${type.name}, got ${obj}` + (msg ? ": " + msg : ""));
    },
    throws(func, type, message, ...args) {
        try {
            func(...args);
        } catch (e) {
            if (e instanceof type && (typeof e.message == "undefined" || e.message.indexOf(message) >= 0))
                return e;
            throw new Error(`Expected to throw a ${type.name} with message "${message}", got ${e.name} with message "${e.message}"`);
        }
        throw new Error(`Expected to throw a ${type.name} with message "${message}"`);
    },
};

// const invalidBytes = new Builder()
//     .setChecked(false)
//     .Type().End()
//     .Function().End()
//     .Export().Function("f").End()
//     .Code()
//         .Function("f", { params: [], ret: "i32" })
//         .End()
//     .End()
//     .WebAssembly().get();
const invalidBytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f, 0x03,
    0x02, 0x01, 0x00, 0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x00, 0x0a, 0x04, 0x01, 0x02, 0x00, 0x0b,
]);

// const validBytes = new Builder()
//     .Type().End()
//     .Function().End()
//     .Export().Function("f").End()
//     .Code()
//         .Function("f", { params: [], ret: "i32" })
//             .I32Const(42)
//         .End()
//     .End()
//     .WebAssembly().get();
const validBytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f, 0x03,
    0x02, 0x01, 0x00, 0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x00, 0x0a, 0x06, 0x01, 0x04, 0x00, 0x41,
    0x2a, 0x0b,
]);

function testValidateChecksOptionsBeforeBytes() {
    assert.truthy(WebAssembly.validate(validBytes));
    assert.falsy(WebAssembly.validate(invalidBytes));
    assert.throws(() => WebAssembly.validate(invalidBytes, { importedStringConstants: 123 }), TypeError, "importedStringConstants");
}

function testValidateEagerVsModuleLazy() {
    assert.falsy(WebAssembly.validate(invalidBytes));
    const module = new WebAssembly.Module(invalidBytes);
    const instance = new WebAssembly.Instance(module);
    assert.throws(() => instance.exports.f(), WebAssembly.CompileError, "");
}

async function testCompileLazyAndAsyncSettlement() {
    let settledSynchronously = false;
    const validPromise = WebAssembly.compile(validBytes).then(module => {
        settledSynchronously = true;
        return module;
    });
    assert.falsy(settledSynchronously);
    const validModule = await validPromise;
    assert.truthy(settledSynchronously);
    assert.eq(new WebAssembly.Instance(validModule).exports.f(), 42);

    const invalidModule = await WebAssembly.compile(invalidBytes);
    const instance = new WebAssembly.Instance(invalidModule);
    assert.throws(() => instance.exports.f(), WebAssembly.CompileError, "");
}

async function testInstantiateLazy() {
    const { instance } = await WebAssembly.instantiate(invalidBytes, {});
    assert.throws(() => instance.exports.f(), WebAssembly.CompileError, "");
}

async function testEagerValidateOption() {
    assert.throws(() => new WebAssembly.Module(invalidBytes, { eagerValidate: true }), WebAssembly.CompileError, "");
    assert.throws(() => new WebAssembly.Module(invalidBytes, { eagerValidate: "yes" }), TypeError, "eagerValidate");

    const lazyModule = new WebAssembly.Module(invalidBytes, { eagerValidate: false });
    assert.throws(() => new WebAssembly.Instance(lazyModule).exports.f(), WebAssembly.CompileError, "");

    let compileCaught = null;
    try {
        await WebAssembly.compile(invalidBytes, { eagerValidate: true });
    } catch (e) {
        compileCaught = e;
    }
    assert.instanceof(compileCaught, WebAssembly.CompileError);

    let instantiateCaught = null;
    try {
        await WebAssembly.instantiate(invalidBytes, {}, { eagerValidate: true });
    } catch (e) {
        instantiateCaught = e;
    }
    assert.instanceof(instantiateCaught, WebAssembly.CompileError);

    const validCompiled = await WebAssembly.compile(validBytes, { eagerValidate: true });
    assert.eq(new WebAssembly.Instance(validCompiled).exports.f(), 42);

    const { instance: validInstantiated } = await WebAssembly.instantiate(validBytes, {}, { eagerValidate: true });
    assert.eq(validInstantiated.exports.f(), 42);
}

testValidateChecksOptionsBeforeBytes();
testValidateEagerVsModuleLazy();
await testCompileLazyAndAsyncSettlement();
await testInstantiateLazy();
await testEagerValidateOption();
