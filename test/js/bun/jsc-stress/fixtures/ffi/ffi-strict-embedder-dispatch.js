//@ requireOptions("--useDollarVM=1", "--useExecutableAllocationFuzz=false")
// The embedder gets the slots on the thread of the native caller.
if (!$vm.useJIT())
    quit();

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`got ${String(actual)} instead of ${String(expected)}`);
}

const strict = (name, args, returns) => $vm.ffiStrictFunction({ args, returns }, $vm.ffiFixture(name));
const makeCallback = (args, returns, f) => $vm.ffiPermanentCallback({ args, returns }, f);

const here = strict("ffi_call_cb_i32", ["ptr", "i32"], "i32");
const elsewhere = strict("ffi_call_cb_i32_from_thread", ["ptr", "i32"], "i32");
let calls = 0;
const double = makeCallback(["i32"], "i32", x => (++calls, x * 2));
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(here(double, -i), -2 * i);
for (let i = 0; i < 50; ++i)
    shouldBe(elsewhere(double, 21), 2);
shouldBe(calls, testLoopCount);

const mixTypes = ["i32", "f64", "i64", "f32", "u64"];
const mix = strict("ffi_call_cb_mix", ["ptr", ...mixTypes], "f64");
const sum = makeCallback(mixTypes, "f64", (a, b, c, d, e) => a + b + Number(c) + d + Number(e));
const bytes = strict("ffi_call_cb_u8_x10", ["ptr", ...Array(10).fill("u8")], "i64");
const last = makeCallback(Array(10).fill("u8"), "i64", (...values) => BigInt(-values[9] - values[8]));
const small = strict("ffi_call_cb_ret_i8", ["ptr"], "i64");
const negative = makeCallback([], "i8", () => -3);
const float = strict("ffi_call_cb_ret_f32", ["ptr"], "f32");
const quarter = makeCallback([], "f32", () => -1.25);
for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(mix(sum, -1, 0.5, -4n, 0.25, 16n), 11.75);
    shouldBe(bytes(last, 1, 2, 3, 4, 5, 6, 7, 8, 254, 255), -509n);
    shouldBe(small(negative), -3n);
    shouldBe(float(quarter), -1.25);
}

const repeat = strict("ffi_call_cb_reentrant", ["ptr", "i32"], "i32");
const collects = makeCallback(["i32"], "i32", x => {
    if (x === 2)
        gc();
    return 1;
});
for (let i = 0; i < 100; ++i)
    shouldBe(repeat(collects, 5), 5);
