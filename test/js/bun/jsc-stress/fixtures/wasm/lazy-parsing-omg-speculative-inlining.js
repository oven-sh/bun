// @bun
//@ runDefaultWasm("-m", "--useWasmIPIntLazyParsing=true", "--useConcurrentJIT=false", "--thresholdForBBQOptimizeAfterWarmUp=10", "--thresholdForBBQOptimizeSoon=10", "--thresholdForOMGOptimizeAfterWarmUp=50", "--thresholdForOMGOptimizeSoon=50")
// Ported from WebKit JSTests/wasm/stress/lazy-parsing-omg-speculative-inlining.js (WebKit/WebKit@e780e1d628).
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

const Section = { Type: 1, Function: 3, Export: 7, Code: 10 };
const Type = { Void: 0x40, Func: 0x60, I32: 0x7f };
const Op = {
    Block: 0x02,
    Loop: 0x03,
    If: 0x04,
    Try: 0x06,
    End: 0x0b,
    BrIf: 0x0d,
    Return: 0x0f,
    Call: 0x10,
    CatchAll: 0x19,
    TryTable: 0x1f,
    LocalGet: 0x20,
    LocalTee: 0x22,
    I32Const: 0x41,
    I32LtU: 0x49,
    I32Add: 0x6a,
};
const CatchKind = { CatchAll: 0x02 };
const mixedProposalMessage = "Module uses both legacy exceptions and try_table";

function leb(value) {
    const result = [];
    do {
        let byte = value & 0x7f;
        value >>>= 7;
        if (value)
            byte |= 0x80;
        result.push(byte);
    } while (value);
    return result;
}

function section(id, payload) {
    return [id, ...leb(payload.length), ...payload];
}

function functionBody(code) {
    const withLocals = [0x00, ...code];
    return [...leb(withLocals.length), ...withLocals];
}

function exportEntry(name, index) {
    const utf8 = [...name].map(c => c.charCodeAt(0));
    return [...leb(utf8.length), ...utf8, 0x00, ...leb(index)];
}

// Each tiny callee below has body size < wasmInliningTinyFunctionThreshold (12 bytes),
// so OMG attempts to speculatively inline it even when its call count is zero.
const tinyPlainBody = [Op.I32Const, 42, Op.End];
const tinyLegacyBody = [Op.Try, Type.Void, Op.CatchAll, Op.End, Op.I32Const, 11, Op.End];
const tinyInvalidBody = [Op.End];
const modernBody = [Op.Block, Type.Void, Op.TryTable, Type.Void, 1, CatchKind.CatchAll, 0, Op.End, Op.End, Op.End];
const legacyVoidBody = [Op.Try, Type.Void, Op.CatchAll, Op.End, Op.End];

function makeHotCallerBody(calleeIndex) {
    const body = [
        1, 1, Type.I32,
        Op.LocalGet, 0,
        Op.If, Type.Void,
            Op.Call, ...leb(calleeIndex),
            Op.Return,
        Op.End,
        Op.Loop, Type.Void,
            Op.LocalGet, 1,
            Op.I32Const, 1,
            Op.I32Add,
            Op.LocalTee, 1,
            Op.I32Const, 32,
            Op.I32LtU,
            Op.BrIf, 0,
        Op.End,
        Op.LocalGet, 1,
        Op.End,
    ];
    return [...leb(body.length), ...body];
}

function testSpeculativeInliningOfUncalledPlainCallee() {
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [2, Type.Func, 0, 1, Type.I32, Type.Func, 1, Type.I32, 1, Type.I32]),
        ...section(Section.Function, [2, 0, 1]),
        ...section(Section.Export, [1, ...exportEntry("hot", 1)]),
        ...section(Section.Code, [2, ...functionBody(tinyPlainBody), ...makeHotCallerBody(0)]),
    ]);

    const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    const loopCount = Math.min(wasmTestLoopCount, 200);
    for (let i = 0; i < loopCount; ++i)
        assert.eq(exports.hot(0), 32);
    assert.eq(exports.hot(1), 42);
}

function testSpeculativeInliningProposalConflictDoesNotCacheError() {
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [2, Type.Func, 0, 1, Type.I32, Type.Func, 1, Type.I32, 1, Type.I32]),
        ...section(Section.Function, [2, 0, 1]),
        ...section(Section.Export, [1, ...exportEntry("hot", 1)]),
        ...section(Section.Code, [2, ...functionBody(tinyLegacyBody), ...makeHotCallerBody(0)]),
    ]);

    const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    const loopCount = Math.min(wasmTestLoopCount, 200);
    for (let i = 0; i < loopCount; ++i)
        assert.eq(exports.hot(0), 32);
    assert.eq(exports.hot(1), 11);
}

function testSpeculativeInliningDoesNotClaimProposalBeforeOppositeRuns() {
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [3, Type.Func, 0, 1, Type.I32, Type.Func, 1, Type.I32, 1, Type.I32, Type.Func, 0, 0]),
        ...section(Section.Function, [3, 0, 1, 2]),
        ...section(Section.Export, [2, ...exportEntry("hot", 1), ...exportEntry("modern", 2)]),
        ...section(Section.Code, [3, ...functionBody(tinyLegacyBody), ...makeHotCallerBody(0), ...functionBody(modernBody)]),
    ]);

    const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    const loopCount = Math.min(wasmTestLoopCount, 200);
    for (let i = 0; i < loopCount; ++i)
        assert.eq(exports.hot(0), 32);
    exports.modern();
    assert.throws(() => exports.hot(1), WebAssembly.CompileError, `${mixedProposalMessage}, in function at index 0`);
}

function testSpeculativeInliningAfterProposalAlreadyClaimed() {
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [3, Type.Func, 0, 1, Type.I32, Type.Func, 1, Type.I32, 1, Type.I32, Type.Func, 0, 0]),
        ...section(Section.Function, [3, 0, 1, 2]),
        ...section(Section.Export, [2, ...exportEntry("hot", 1), ...exportEntry("claimLegacy", 2)]),
        ...section(Section.Code, [3, ...functionBody(tinyLegacyBody), ...makeHotCallerBody(0), ...functionBody(legacyVoidBody)]),
    ]);

    const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    exports.claimLegacy();
    const loopCount = Math.min(wasmTestLoopCount, 200);
    for (let i = 0; i < loopCount; ++i)
        assert.eq(exports.hot(0), 32);
    assert.eq(exports.hot(1), 11);
}

function testSpeculativeInliningOfInvalidUncalledCallee() {
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [2, Type.Func, 0, 1, Type.I32, Type.Func, 1, Type.I32, 1, Type.I32]),
        ...section(Section.Function, [2, 0, 1]),
        ...section(Section.Export, [1, ...exportEntry("hot", 1)]),
        ...section(Section.Code, [2, ...functionBody(tinyInvalidBody), ...makeHotCallerBody(0)]),
    ]);

    const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
    const loopCount = Math.min(wasmTestLoopCount, 200);
    for (let i = 0; i < loopCount; ++i)
        assert.eq(exports.hot(0), 32);
    assert.throws(() => exports.hot(1), WebAssembly.CompileError, "in function at index 0");
}

testSpeculativeInliningOfUncalledPlainCallee();
testSpeculativeInliningProposalConflictDoesNotCacheError();
testSpeculativeInliningDoesNotClaimProposalBeforeOppositeRuns();
testSpeculativeInliningAfterProposalAlreadyClaimed();
testSpeculativeInliningOfInvalidUncalledCallee();
