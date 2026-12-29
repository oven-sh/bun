// @bun
//@ requireOptions("--useWasmIPIntLazyParsing=true")
// Ported from WebKit JSTests/wasm/stress/lazy-parsing-stack-overflow.js (WebKit/WebKit@e780e1d628).
// The functions of JSTests/wasm/assert.js that it uses are inlined.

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
    instanceof(obj, type, msg) {
        if (!(obj instanceof type))
            throw new Error(`Expected a ${type.name}, got ${obj}` + (msg ? ": " + msg : ""));
    },
};

const Section = { Type: 1, Function: 3, Table: 4, Export: 7, Element: 9, Code: 10 };
const Type = { Func: 0x60, FuncRef: 0x70, I32: 0x7f };
const Op = {
    Try: 0x06,
    End: 0x0b,
    CallIndirect: 0x11,
    CatchAll: 0x19,
    LocalGet: 0x20,
    I32Const: 0x41,
};

function leb(value) {
    const bytes = [];
    do {
        let byte = value & 0x7f;
        value >>>= 7;
        if (value)
            byte |= 0x80;
        bytes.push(byte);
    } while (value);
    return bytes;
}

function section(id, payload) {
    return [id, ...leb(payload.length), ...payload];
}

function body(code) {
    const withLocals = [0x00, ...code];
    return [...leb(withLocals.length), ...withLocals];
}

function exportEntry(name, index) {
    const utf8 = [...name].map(c => c.charCodeAt(0));
    return [...leb(utf8.length), ...utf8, 0x00, ...leb(index)];
}

const leafCount = 64;
const leafBody = [Op.I32Const, 42, Op.End];
const callCatchAllBody = [
    Op.Try, Type.I32,
        Op.LocalGet, 0,
        Op.CallIndirect, 0, 0,
    Op.CatchAll,
        Op.I32Const, 0x7f,
    Op.End,
    Op.End,
];

const funcTypes = [1, ...Array(leafCount).fill(0)];
const elemIndices = Array.from({ length: leafCount }, (_, i) => i + 1);
const codeBodies = [body(callCatchAllBody), ...Array.from({ length: leafCount }, () => body(leafBody))];

const bytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(Section.Type, [
        2,
        Type.Func, 0, 1, Type.I32,
        Type.Func, 1, Type.I32, 1, Type.I32,
    ]),
    ...section(Section.Function, [...leb(funcTypes.length), ...funcTypes]),
    ...section(Section.Table, [1, Type.FuncRef, 0x00, ...leb(leafCount)]),
    ...section(Section.Export, [1, ...exportEntry("callCatchAll", 0)]),
    ...section(Section.Element, [1, 0, Op.I32Const, 0, Op.End, ...leb(leafCount), ...elemIndices.flatMap(leb)]),
    ...section(Section.Code, [...leb(codeBodies.length), ...codeBodies.flat()]),
]);

const { callCatchAll } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;

function deepCall(depth, leafIndex) {
    if (depth > 0)
        return deepCall(depth - 1, leafIndex) | 0;
    return callCatchAll(leafIndex);
}

for (let i = 0; i < 100; ++i)
    assert.eq(deepCall(10, 0), 42);

let low = 0;
let high = 16;
while (true) {
    try {
        assert.eq(deepCall(high, 0), 42);
        low = high;
        high *= 2;
    } catch (e) {
        assert.instanceof(e, RangeError);
        break;
    }
}

while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    try {
        assert.eq(deepCall(mid, 0), 42);
        low = mid;
    } catch (e) {
        assert.instanceof(e, RangeError);
        high = mid;
    }
}

let sawOverflow = false;
let leafIndex = 1;
for (let depth = Math.max(0, low - 8); leafIndex < leafCount; ++leafIndex) {
    try {
        assert.eq(deepCall(depth, leafIndex), 42);
        depth = depth <= high ? depth + 1 : depth * 2;
    } catch (e) {
        assert.instanceof(e, RangeError);
        sawOverflow = true;
        assert.eq(callCatchAll(leafIndex), 42);
        if (depth >= high)
            break;
        ++depth;
    }
}
assert.truthy(sawOverflow);
