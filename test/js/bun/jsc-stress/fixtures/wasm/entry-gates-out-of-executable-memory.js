// @bun
//@ runDefaultWasm("-m", "--useWasmIPInt=1", "--useExecutableAllocationFuzz=true", "--fireExecutableAllocationFuzzRandomly=true", "--fireExecutableAllocationFuzzRandomlyProbability=1")
// Ported from WebKit JSTests/wasm/stress/entry-gates-out-of-executable-memory.js (WebKit/WebKit@124742fbb9).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and the module is the binary that wabt
// (JSTests/wasm/libwabt.js) gave for upstream's text, which stays here as a comment.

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
};

async function instantiate(moduleBase64, imports = {}) {
    return new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.fromBase64(moduleBase64)), imports);
}

// Every executable allocation that may fail does, so the module gets no entry gates and has to run in the interpreter.
// (module
//   (type $binary (func (param i32 i32) (result i32)))
//   (table 2 funcref)
//   (elem (i32.const 0) $add $sub)
//   (func $add (type $binary) (i32.add (local.get 0) (local.get 1)))
//   (func $sub (type $binary) (i32.sub (local.get 0) (local.get 1)))
//   (func (export "run") (param $n i32) (result i32)
//     (local $i i32)
//     (local $acc i32)
//     (block $done
//       (loop $loop
//         (br_if $done (i32.ge_u (local.get $i) (local.get $n)))
//         (local.set $acc (call $add (local.get $acc) (local.get $i)))
//         (local.set $acc (call_indirect (type $binary) (local.get $acc) (i32.const 1) (i32.and (local.get $i) (i32.const 1))))
//         (local.set $i (i32.add (local.get $i) (i32.const 1)))
//         (br $loop)))
//     (local.get $acc))
// )
const wat = "AGFzbQEAAAABDAJgAn9/AX9gAX8BfwMEAwAAAQQEAXAAAgcHAQNydW4AAgkIAQBBAAsCAAEKRAMHACAAIAFqCwcAIAAgAWsLMgECfwJAA0AgASAATw0BIAIgARAAIQIgAkEBIAFBAXERAAAhAiABQQFqIQEMAAsLIAIL";

function expected(n) {
    let acc = 0;
    for (let i = 0; i < n; ++i) {
        acc = (acc + i) | 0;
        acc = (i & 1) ? (acc - 1) | 0 : (acc + 1) | 0;
    }
    return acc;
}

async function test() {
    const instance = await instantiate(wat);
    const { run } = instance.exports;
    for (let i = 0; i < wasmTestLoopCount; ++i)
        assert.eq(run(i % 64), expected(i % 64));
}

await test();
