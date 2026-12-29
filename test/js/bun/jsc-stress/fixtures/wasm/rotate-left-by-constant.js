// @bun
// Ported from WebKit JSTests/wasm/stress/rotate-left-by-constant.js (WebKit/WebKit@4b339d62b4).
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

// The third argument that a call below still passes was wabt's options.
async function instantiate(moduleBase64, imports = {}) {
    return new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.fromBase64(moduleBase64)), imports);
}

// (module
//     (func (export "rotl64") (param $x i64) (result i64)
//         (i64.xor
//             (i64.xor (i64.rotl (local.get $x) (i64.const 13)) (i64.rotl (local.get $x) (i64.const 0)))
//             (i64.xor (i64.rotl (local.get $x) (i64.const 64)) (i64.rotl (local.get $x) (i64.const -3)))))
//
//     (func (export "rotl32") (param $x i32) (result i32)
//         (i32.xor
//             (i32.xor (i32.rotl (local.get $x) (i32.const 30)) (i32.rotl (local.get $x) (i32.const 0)))
//             (i32.xor (i32.rotl (local.get $x) (i32.const 33)) (i32.rotl (local.get $x) (i32.const -1)))))
// )
let wat = "AGFzbQEAAAABCwJgAX4BfmABfwF/AwMCAAEHEwIGcm90bDY0AAAGcm90bDMyAAEKNgIaACAAQg2JIABCAImFIABCwACJIABCfYmFhQsZACAAQR53IABBAHdzIABBIXcgAEF/d3NzCw==";

function rotl64(x, n) {
    n = BigInt(n & 63);
    x = BigInt.asUintN(64, x);
    return BigInt.asIntN(64, (x << n) | (x >> ((64n - n) & 63n)));
}

function rotl32(x, n) {
    n &= 31;
    return ((x << n) | (x >>> ((32 - n) & 31))) | 0;
}

async function test() {
    const instance = await instantiate(wat, {}, {})
    const { rotl64: wasmRotl64, rotl32: wasmRotl32 } = instance.exports

    for (let i = 0; i < wasmTestLoopCount; ++i) {
        let x = 0x0123456789abcdefn ^ BigInt(i);
        assert.eq(wasmRotl64(x), rotl64(x, 13) ^ rotl64(x, 0) ^ rotl64(x, 64) ^ rotl64(x, -3));
        let y = 0x89abcdef ^ i;
        assert.eq(wasmRotl32(y), rotl32(y, 30) ^ rotl32(y, 0) ^ rotl32(y, 33) ^ rotl32(y, -1));
    }
}

await test();
