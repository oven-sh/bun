// @bun
// Ported from WebKit JSTests/wasm/stress/prologue-stack-overflow-realm.js (WebKit/WebKit@d588287881).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and so is what it imports from
// JSTests/wasm/stress/resources/prologue-stack-overflow.js: that module reads the shell's jscOptions() and $vm when
// it is loaded.

const assert = {
    truthy(v, msg) {
        if (!v)
            throw new Error("Expected truthy" + (msg ? ": " + msg : ""));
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

const NARGS = 1000; // Wasm::maxFunctionParams.

function uleb(n) {
    const out = [];
    do {
        const b = n & 0x7f;
        n >>>= 7;
        out.push(n ? (b | 0x80) : b);
    } while (n);
    return out;
}

function vecSection(id, items) {
    const body = [...uleb(items.length), ...items.flat()];
    return [id, ...uleb(body.length), ...body];
}

function str(s) {
    return [...uleb(s.length), ...[...s].map(c => c.charCodeAt(0))];
}

// (func $sink (param i64 x NARGS)) (func (export "big") (call $sink (i64.const 0) x NARGS)) (func (export "wide") (param i32 x NARGS))
function bigModuleBytes() {
    const I32 = 0x7f;
    const I64 = 0x7e;
    const sinkType = [0x60, ...uleb(NARGS), ...new Array(NARGS).fill(I64), 0x00];
    const bigType = [0x60, 0x00, 0x00];
    const wideType = [0x60, ...uleb(NARGS), ...new Array(NARGS).fill(I32), 0x00];
    const sinkBody = [0x00, 0x0b];
    const bigBody = [0x00, ...new Array(NARGS).fill([0x42, 0x00]).flat(), 0x10, 0x00, 0x0b];
    const wideBody = [0x00, 0x0b];
    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...vecSection(1, [sinkType, bigType, wideType]),
        ...vecSection(3, [[0x00], [0x01], [0x02]]),
        ...vecSection(7, [
            [0x03, 0x62, 0x69, 0x67, 0x00, 0x01], // "big", func 1
            [0x04, 0x77, 0x69, 0x64, 0x65, 0x00, 0x02], // "wide", func 2
        ]),
        ...vecSection(10, [
            [...uleb(sinkBody.length), ...sinkBody],
            [...uleb(bigBody.length), ...bigBody],
            [...uleb(wideBody.length), ...wideBody],
        ]),
    ]);
}

function callNearStackLimit(f, framesAboveDeepest) {
    let height = -1;
    let result = null;
    function recurse(a, b, c, d) {
        try {
            recurse(a + 1, b + 2, c + 3, d + 4);
        } catch (e) {
            if (!(e instanceof RangeError))
                throw e;
        }
        if (++height !== framesAboveDeepest)
            return;
        const x = a * 7, y = b * 11, z = c * 13, w = d * 17;
        let error = null;
        try {
            f();
        } catch (e) {
            error = e;
        }
        const intact = x === a * 7 && y === b * 11 && z === c * 13 && w === d * 17 && b === 2 * a && c === 3 * a && d === 4 * a;
        result = { error, intact };
    }
    recurse(0, 0, 0, 0);
    return result;
}

const MAX_FRAMES_ABOVE_DEEPEST = 64;

// (import "m" "f" (func (result i32))) (func (export "callF") (result i32) (call 0))
function callerModuleBytes() {
    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...vecSection(1, [[0x60, 0x00, 0x01, 0x7f]]),
        ...vecSection(2, [[...str("m"), ...str("f"), 0x00, 0x00]]),
        ...vecSection(3, [[0x00]]),
        ...vecSection(7, [[...str("callF"), 0x00, 0x01]]),
        ...vecSection(10, [[0x04, 0x00, 0x10, 0x00, 0x0b]]),
    ]);
}

const other = createGlobalObject();
const { wide } = new other.WebAssembly.Instance(new other.WebAssembly.Module(bigModuleBytes())).exports;
// Compile wide while there is stack left to compile it with.
wide();

let k = 0;
let overflows = 0;
const { callF } = new WebAssembly.Instance(new WebAssembly.Module(callerModuleBytes()), {
    m: {
        f() {
            const { error, intact } = callNearStackLimit(wide, k);
            assert.truthy(intact, `k=${k}: values live across the call were clobbered`);
            if (error) {
                assert.truthy(error instanceof other.RangeError, `k=${k}: ${error}`);
                ++overflows;
            }
            return Symbol();
        },
    },
}).exports;

for (k = 0; k <= MAX_FRAMES_ABOVE_DEEPEST; ++k) {
    // After wide's overflow is caught in JS, the wasm caller's instance is back, so converting f's result throws in the caller's realm.
    assert.throws(() => callF(), TypeError, "Cannot convert a symbol to a number");
}
assert.truthy(overflows, "wide never overflowed");
