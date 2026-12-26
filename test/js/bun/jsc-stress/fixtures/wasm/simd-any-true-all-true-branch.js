// @bun
//@ skip unless $isSIMDPlatform
//@ requireOptions("--useWasmSIMD=1")
// Ported from WebKit JSTests/wasm/stress/simd-any-true-all-true-branch.js (WebKit/WebKit@a93be685b5).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and the module is the binary that wabt
// (JSTests/wasm/libwabt.js, with { simd: true }) gave for upstream's text, which stays here as a comment.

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

const tests = ["v128.any_true", "i8x16.all_true", "i16x8.all_true", "i32x4.all_true", "i64x2.all_true"];

// The text, as upstream builds it:
//
// let wat = `
// (module
//   (memory (export "memory") 1)
//   ${tests.map((op, index) => `
//   (func (export "branch${index}") (param $address i32) (result i32)
//     (block $taken
//       (br_if $taken (${op} (v128.load (local.get $address))))
//       (return (i32.const 11)))
//     (i32.const 22))
//   (func (export "loop${index}") (param $count i32) (result i32)
//     (local $i i32) (local $matches i32)
//     (loop $loop
//       (if (${op} (v128.load (i32.shl (local.get $i) (i32.const 4))))
//         (then (local.set $matches (i32.add (local.get $matches) (i32.const 1)))))
//       (block $skip
//         (br_if $skip (i32.eqz (${op} (v128.load offset=16 (i32.shl (local.get $i) (i32.const 4))))))
//         (local.set $matches (i32.add (local.get $matches) (i32.const 0x10000))))
//       (br_if $loop (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 1))) (local.get $count))))
//     (local.get $matches))`).join("")}
// )
// `;
let wat = "AGFzbQEAAAABBgFgAX8BfwMLCgAAAAAAAAAAAAAFAwEAAQdkCwZtZW1vcnkCAAdicmFuY2gwAAAFbG9vcDAAAQdicmFuY2gxAAIFbG9vcDEAAwdicmFuY2gyAAQFbG9vcDIABQdicmFuY2gzAAYFbG9vcDMABwdicmFuY2g0AAgFbG9vcDQACQrMAwoUAAJAIAD9AAQA/VMNAEELDwtBFgtEAQJ/A0AgAUEEdP0ABAD9UwRAIAJBAWohAgsCQCABQQR0/QAEEP1TRQ0AIAJBgIAEaiECCyABQQFqIgEgAEkNAAsgAgsUAAJAIAD9AAQA/WMNAEELDwtBFgtEAQJ/A0AgAUEEdP0ABAD9YwRAIAJBAWohAgsCQCABQQR0/QAEEP1jRQ0AIAJBgIAEaiECCyABQQFqIgEgAEkNAAsgAgsVAAJAIAD9AAQA/YMBDQBBCw8LQRYLRgECfwNAIAFBBHT9AAQA/YMBBEAgAkEBaiECCwJAIAFBBHT9AAQQ/YMBRQ0AIAJBgIAEaiECCyABQQFqIgEgAEkNAAsgAgsVAAJAIAD9AAQA/aMBDQBBCw8LQRYLRgECfwNAIAFBBHT9AAQA/aMBBEAgAkEBaiECCwJAIAFBBHT9AAQQ/aMBRQ0AIAJBgIAEaiECCyABQQFqIgEgAEkNAAsgAgsVAAJAIAD9AAQA/cMBDQBBCw8LQRYLRgECfwNAIAFBBHT9AAQA/cMBBEAgAkEBaiECCwJAIAFBBHT9AAQQ/cMBRQ0AIAJBgIAEaiECCyABQQFqIgEgAEkNAAsgAgs=";

function laneTrue(bytes, offset, laneBytes) {
    for (let i = 0; i < laneBytes; ++i) {
        if (bytes[offset + i])
            return true;
    }
    return false;
}

function expected(index, bytes, offset) {
    if (!index) {
        for (let i = 0; i < 16; ++i) {
            if (bytes[offset + i])
                return true;
        }
        return false;
    }
    const laneBytes = 1 << (index - 1);
    for (let lane = 0; lane < 16; lane += laneBytes) {
        if (!laneTrue(bytes, offset + lane, laneBytes))
            return false;
    }
    return true;
}

async function test() {
    const instance = await instantiate(wat, {}, { simd: true });
    const { exports } = instance;
    const bytes = new Uint8Array(exports.memory.buffer);
    const patterns = [
        i => 0,
        i => 0xff,
        i => 1 << (i & 7),
        i => (i & 1) ? 0x80 : 0,
        i => (i & 1) ? 0 : 0x01,
        i => i === 15 ? 0 : 0x10,
        i => i >= 14 ? 0 : 0xff,
        i => (i & 3) === 3 ? 0x40 : 0,
        i => (i & 3) === 2 ? 0x02 : 0,
        i => i >= 12 ? 0 : 0xff,
        i => (i & 7) === 7 ? 0x20 : 0,
        i => (i & 7) === 4 ? 0x04 : 0,
        i => i >= 8 ? 0 : 0xff,
        i => i < 8 ? 0 : 0xff,
    ];
    const vectors = patterns.length + 64;
    for (let v = 0; v < patterns.length; ++v) {
        for (let i = 0; i < 16; ++i)
            bytes[v * 16 + i] = patterns[v](i);
    }
    let seed = 7;
    function random() {
        seed = (Math.imul(seed, 1103515245) + 12345) | 0;
        return seed >>> 16;
    }
    for (let i = patterns.length * 16; i < vectors * 16; ++i) {
        const r = random();
        bytes[i] = (r & 7) ? 0 : (r >> 3) & 0xff;
    }

    for (let iteration = 0; iteration < wasmTestLoopCount; ++iteration) {
        for (let index = 0; index < tests.length; ++index) {
            const v = iteration % vectors;
            assert.eq(exports[`branch${index}`](v * 16), expected(index, bytes, v * 16) ? 22 : 11);
        }
    }
    for (let index = 0; index < tests.length; ++index) {
        let matches = 0;
        for (let v = 0; v < vectors - 1; ++v) {
            if (expected(index, bytes, v * 16))
                matches += 1;
            if (expected(index, bytes, v * 16 + 16))
                matches += 0x10000;
        }
        for (let iteration = 0; iteration < wasmTestLoopCount / 10; ++iteration)
            assert.eq(exports[`loop${index}`](vectors - 1), matches);
    }
}

await test();
