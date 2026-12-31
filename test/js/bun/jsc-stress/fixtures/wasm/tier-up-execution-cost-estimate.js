// @bun
//@ requireOptions("--useWasmTailCalls=1")
// Ported from WebKit JSTests/wasm/stress/tier-up-execution-cost-estimate.js (WebKit/WebKit@b00084ed6b).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and the module is the binary that wabt
// (JSTests/wasm/libwabt.js, with { exceptions: true, tail_call: true }) gave for upstream's text, which stays
// here as a comment.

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

// The text, as upstream builds it:
//
// function dispatchArms(count) {
//     let wat = "";
//     for (let i = 0; i < count; ++i)
//         wat += `(block $case${i}\n`;
//     wat += `(br_table ${Array.from({ length: count }, (_, i) => `$case${i}`).join(" ")} $case0 (i32.and (local.get $i) (i32.const ${count - 1})))\n`;
//     for (let i = count - 1; i >= 0; --i) {
//         wat += `)\n(local.set $acc (i32.add (i32.mul (local.get $acc) (i32.const 3)) (i32.const ${i + 1})))\n(br $next)\n`;
//     }
//     return wat;
// }
//
// const instance = await instantiate(`
// (module
//     (tag $e (param i32))
//     (func $id (param i32) (result i32) (local.get 0))
//
//     (func (export "dispatch") (param $n i32) (result i32)
//         (local $i i32) (local $acc i32)
//         (loop $top
//             (block $next
//                 ${dispatchArms(32)}
//             )
//             (local.set $i (i32.add (local.get $i) (i32.const 1)))
//             (br_if $top (i32.lt_u (local.get $i) (local.get $n))))
//         (local.get $acc))
//
//     (func (export "nested") (param $n i32) (result i32)
//         (local $i i32) (local $j i32) (local $acc i32)
//         (loop $outer
//             (local.set $j (i32.const 0))
//             (loop $inner
//                 (if (i32.and (local.get $j) (i32.const 1))
//                     (then (local.set $acc (i32.add (local.get $acc) (call $id (local.get $j)))))
//                     (else (local.set $acc (i32.xor (local.get $acc) (local.get $i)))))
//                 (local.set $j (i32.add (local.get $j) (i32.const 1)))
//                 (br_if $inner (i32.lt_u (local.get $j) (i32.const 7))))
//             (local.set $i (i32.add (local.get $i) (i32.const 1)))
//             (br_if $outer (i32.lt_u (local.get $i) (local.get $n))))
//         (local.get $acc))
//
//     (func (export "earlyExit") (param $n i32) (result i32)
//         (local $i i32)
//         (block $exit
//             (loop $top
//                 (if (i32.eq (local.get $i) (local.get $n))
//                     (then (return (i32.mul (local.get $i) (i32.const 2)))))
//                 (br_if $exit (i32.gt_u (local.get $i) (i32.const 1000000)))
//                 (local.set $i (i32.add (local.get $i) (i32.const 1)))
//                 (br $top)))
//         (unreachable))
//
//     (func (export "exceptions") (param $n i32) (result i32)
//         (local $i i32) (local $acc i32)
//         (loop $top
//             (try
//                 (do
//                     (try
//                         (do
//                             (if (i32.eqz (i32.rem_u (local.get $i) (i32.const 5)))
//                                 (then (throw $e (local.get $i)))))
//                         (delegate 0)))
//                 (catch $e
//                     (local.set $acc (i32.add (local.get $acc)))))
//             (if (i32.eqz (i32.rem_u (local.get $i) (i32.const 7)))
//                 (then (local.set $acc (i32.add (local.get $acc) (i32.const 1)))))
//             (local.set $i (i32.add (local.get $i) (i32.const 1)))
//             (br_if $top (i32.lt_u (local.get $i) (local.get $n))))
//         (local.get $acc))
//
//     (func $countdown (export "countdown") (param $n i32) (param $acc i32) (result i32)
//         (if (result i32) (i32.eqz (local.get $n))
//             (then (local.get $acc))
//             (else (return_call $countdown (i32.sub (local.get $n) (i32.const 1)) (i32.add (local.get $acc) (local.get $n))))))
//
// )
// `, {}, { exceptions: true, tail_call: true });

const instance = await instantiate("AGFzbQEAAAABEANgAX8AYAF/AX9gAn9/AX8DBwYBAQEBAQINAwEAAAc6BQhkaXNwYXRjaAABBm5lc3RlZAACCWVhcmx5RXhpdAADCmV4Y2VwdGlvbnMABAljb3VudGRvd24ABQr3BQYEACAAC6IEAQJ/A0ACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkAgAUEfcQ4gHx4dHBsaGRgXFhUUExIREA8ODQwLCgkIBwYFBAMCAQAfCyACQQNsQSBqIQIMHwsgAkEDbEEfaiECDB4LIAJBA2xBHmohAgwdCyACQQNsQR1qIQIMHAsgAkEDbEEcaiECDBsLIAJBA2xBG2ohAgwaCyACQQNsQRpqIQIMGQsgAkEDbEEZaiECDBgLIAJBA2xBGGohAgwXCyACQQNsQRdqIQIMFgsgAkEDbEEWaiECDBULIAJBA2xBFWohAgwUCyACQQNsQRRqIQIMEwsgAkEDbEETaiECDBILIAJBA2xBEmohAgwRCyACQQNsQRFqIQIMEAsgAkEDbEEQaiECDA8LIAJBA2xBD2ohAgwOCyACQQNsQQ5qIQIMDQsgAkEDbEENaiECDAwLIAJBA2xBDGohAgwLCyACQQNsQQtqIQIMCgsgAkEDbEEKaiECDAkLIAJBA2xBCWohAgwICyACQQNsQQhqIQIMBwsgAkEDbEEHaiECDAYLIAJBA2xBBmohAgwFCyACQQNsQQVqIQIMBAsgAkEDbEEEaiECDAMLIAJBA2xBA2ohAgwCCyACQQNsQQJqIQIMAQsgAkEDbEEBaiECDAALIAFBAWohASABIABJDQALIAILRQEDfwNAQQAhAgNAIAJBAXEEQCADIAIQAGohAwUgAyABcyEDCyACQQFqIQIgAkEHSQ0ACyABQQFqIQEgASAASQ0ACyADCysBAX8CQANAIAEgAEYEQCABQQJsDwsgAUHAhD1LDQEgAUEBaiEBDAALCwALQgECfwNABkAGQCABQQVwRQRAIAEIAAsYAAcAIAJqIQILIAFBB3BFBEAgAkEBaiECCyABQQFqIQEgASAASQ0ACyACCxcAIABFBH8gAQUgAEEBayABIABqEgULCw==");

function expectedDispatch(n) {
    let acc = 0;
    for (let i = 0; i < n; ++i)
        acc = (Math.imul(acc, 3) + ((i & 31) + 1)) | 0;
    return acc;
}

function expectedNested(n) {
    let acc = 0;
    for (let i = 0; i < n; ++i) {
        for (let j = 0; j < 7; ++j) {
            if (j & 1)
                acc = (acc + j) | 0;
            else
                acc ^= i;
        }
    }
    return acc;
}

function expectedExceptions(n) {
    let acc = 0;
    for (let i = 0; i < n; ++i) {
        if (!(i % 5))
            acc = (acc + i) | 0;
        if (!(i % 7))
            acc = (acc + 1) | 0;
    }
    return acc;
}

const loopCount = Math.min(wasmTestLoopCount, 2000);
for (let iteration = 0; iteration < loopCount; ++iteration) {
    const n = 1 + (iteration % 97);
    assert.eq(instance.exports.dispatch(n), expectedDispatch(n));
    assert.eq(instance.exports.nested(n), expectedNested(n));
    assert.eq(instance.exports.earlyExit(n), n * 2);
    assert.eq(instance.exports.exceptions(n), expectedExceptions(n));
    assert.eq(instance.exports.countdown(n, 0), n * (n + 1) / 2);
}
