//@ requireOptions("--useDollarVM=1", "--useExecutableAllocationFuzz=false")
// A strict function converts nothing: every tier accepts and refuses the same values.

function outcome(call, value) {
    try {
        return call(value);
    } catch (error) {
        return error.message;
    }
}

const invalid = "InvalidValue:0";
const notNumbers = [undefined, null, true, "1", {}, [], Symbol.iterator, { valueOf() { throw new Error("converted"); } }];
const notIntegers = [0.5, -0.5, NaN, Infinity, -Infinity, 1e300, 2 ** 53, -(2 ** 53)];
const refused = values => values.map(value => [value, invalid]);
const asDouble = value => new Float64Array([value])[0];

function smallInteger(min, max) {
    return [[min, min], [max, max], [asDouble(max), max], [0, 0], [-0, 0], ...refused([min - 1, max + 1, 1n, ...notIntegers, ...notNumbers])];
}

const cases = {
    i8: smallInteger(-128, 127),
    u8: smallInteger(0, 255),
    i16: smallInteger(-32768, 32767),
    u16: smallInteger(0, 65535),
    i32: smallInteger(-(2 ** 31), 2 ** 31 - 1),
    u32: smallInteger(0, 2 ** 32 - 1),
    i64: [
        [0n, 0n], [-1n, -1n], [-(2n ** 63n), -(2n ** 63n)], [2n ** 63n - 1n, 2n ** 63n - 1n], [-5, -5n], [-0, 0n], [2 ** 53 - 1, 2n ** 53n - 1n], [1 - 2 ** 53, 1n - 2n ** 53n],
        ...refused([2n ** 63n, -(2n ** 63n) - 1n, 2n ** 64n, -(2n ** 64n), ...notIntegers, ...notNumbers]),
    ],
    u64: [
        [0n, 0n], [2n ** 63n, 2n ** 63n], [2n ** 64n - 1n, 2n ** 64n - 1n], [5, 5n], [-0, 0n], [2 ** 53 - 1, 2n ** 53n - 1n],
        ...refused([-1n, -1, 2n ** 64n, ...notIntegers, ...notNumbers]),
    ],
    f32: [[1, 1], [0.1, Math.fround(0.1)], [-0, -0], [NaN, NaN], [1e300, Infinity], ...refused([1n, ...notNumbers])],
    f64: [[1, 1], [0.1, 0.1], [-0, -0], [NaN, NaN], [-Infinity, -Infinity], ...refused([1n, ...notNumbers])],
    ptr: [
        [null, 0n], [undefined, 0n], [0n, 0n], [2n ** 64n - 1n, 2n ** 64n - 1n], [-1n, "PointerOutOfRange:0"], [2n ** 64n, "PointerOutOfRange:0"], ["a\0b", "NullInString:0"], ["ሴ\0", "NullInString:0"],
        ...refused([0, 1.5, true, {}, { ptr: 8 }, [], () => { }, Symbol.iterator, new SharedArrayBuffer(8)]),
    ],
};

function check(type, call, [value, expected]) {
    const actual = outcome(call, value);
    if (!Object.is(actual, expected))
        throw new Error(`${type}: ${String(value)} gave ${String(actual)} instead of ${String(expected)}`);
}

for (const [type, list] of Object.entries(cases)) {
    const echo = $vm.ffiStrictFunction({ args: [type], returns: type === "ptr" ? "u64" : type }, $vm.ffiFixture("ffi_echo_" + type));
    const makeCaller = () => new Function("echo", "return value => echo(value)")(echo);

    // Compiled for each kind of valid value, then surprised.
    for (const warm of list.filter(([, expected]) => typeof expected !== "string")) {
        const call = makeCaller();
        noInline(call);
        for (let i = 0; i < testLoopCount; ++i)
            check(type, call, warm);
        for (const entry of list)
            check(type, call, entry);
    }

    // Compiled for everything.
    const call = makeCaller();
    noInline(call);
    for (let i = 0; i < testLoopCount; ++i)
        check(type, call, list[i % list.length]);
}

// The upper bits of a small integer.
for (const [type, value] of [["i8", -1], ["u8", 255], ["i16", -1], ["u16", 65535]]) {
    const widen = $vm.ffiStrictFunction({ args: [type], returns: "i64" }, $vm.ffiFixture("ffi_widen_" + type));
    for (let i = 0; i < testLoopCount; ++i)
        check(type, widen, [value, BigInt(value)]);
}
for (const [type, name, expected] of [["f32", "ffi_ret_nan_f32", NaN], ["f64", "ffi_ret_impure_nan_f64", NaN], ["i8", "ffi_ret_neg_one_i8", -1], ["u16", "ffi_ret_neg_one_u16", 65535],
    ["u32", "ffi_ret_neg_one_u32", 2 ** 32 - 1], ["i64", "ffi_ret_neg_one_i64", -1n], ["u64", "ffi_ret_neg_one_u64", 2n ** 64n - 1n], ["u64", "ffi_ret_null_ptr", 0n], ["void", "ffi_bench_noop", undefined]]) {
    const get = $vm.ffiStrictFunction({ args: [], returns: type }, $vm.ffiFixture(name));
    const call = () => get();
    for (let i = 0; i < testLoopCount; ++i)
        check(type, call, [undefined, expected]);
}

// The number of arguments, and the first invalid argument.
const add = $vm.ffiStrictFunction({ args: ["i32", "i32"], returns: "i32" }, $vm.ffiFixture("ffi_add_i32"));
const none = () => add(), few = () => add(1), many = () => add(1, 2, 3), spread = list => add(...list), both = ([a, b]) => add(a, b);
for (let i = 0; i < testLoopCount; ++i) {
    check("none", none, [undefined, "ArgumentCount:0"]);
    check("few", few, [undefined, "ArgumentCount:1"]);
    check("many", many, [undefined, "ArgumentCount:3"]);
    check("spread", spread, i % 7 ? [[1, 2], 3] : [[1], "ArgumentCount:1"]);
    check("both", both, i % 7 ? [[1, 2], 3] : i % 2 ? [[1, "2"], "InvalidValue:1"] : [[0.5, "2"], "InvalidValue:0"]);
}

// Registers and the stack.
const manyArgumentCases = [
    ["ffi_sum_i32_16", Array(16).fill("i32"), "i64", i => i - 8],
    ["ffi_sum_u8_12", Array(12).fill("u8"), "i64", i => 255 - i],
    ["ffi_sum_i16_12", Array(12).fill("i16"), "i64", i => -32768 + i],
    ["ffi_sum_f64_12", Array(12).fill("f64"), "f64", i => i + 0.5],
    ["ffi_mix_1", ["i32", "f64", "i64", "f32", "ptr", "u8", "f64", "i16", "f64", "i32"], "f64", i => i === 4 ? 64n : i === 2 ? -9n : i],
    ["ffi_mix_5", ["u8", "i8", "u16", "i16", "u32", "i32", "u64", "i64"], "f64", i => i & 1 ? -i : i],
    ["ffi_mix_8", Array(6).fill(["f32", "f64"]).flat(), "f64", i => i + 0.25],
];
for (const [name, args, returns, valueAt] of manyArgumentCases) {
    const values = args.map((_, i) => valueAt(i));
    const strict = $vm.ffiStrictFunction({ args, returns }, $vm.ffiFixture(name));
    const call = new Function("strict", `return values => strict(${args.map((_, i) => `values[${i}]`)})`)(strict);
    const weighted = values.reduce((sum, value, i) => sum + (name.includes("mix") ? i + 1 : 1) * Number(value), 0);
    for (let i = 0; i < testLoopCount; ++i)
        check(name, call, [values, returns === "i64" ? BigInt(weighted) : weighted]);
}

if ($vm.ffiStrictFunction({ args: [], returns: "i32" }, $vm.ffiFixture("ffi_passes_variadic_arguments_like_fixed_ones"))()) {
    const variadic = $vm.ffiStrictFunction({ args: ["i32", "f64", "f64"], returns: "f64" }, $vm.ffiFixture("ffi_sum_variadic_f64"));
    const call = x => variadic(2, x, 0.25);
    for (let i = 0; i < testLoopCount; ++i)
        check("variadic", call, [256 * i + 0.5, 256 * i + 1]);
}
