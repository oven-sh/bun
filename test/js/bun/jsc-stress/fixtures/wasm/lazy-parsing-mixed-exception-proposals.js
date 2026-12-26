// @bun
//@ requireOptions("--useWasmIPIntLazyParsing=true", "--thresholdForBBQOptimizeAfterWarmUp=10", "--thresholdForBBQOptimizeSoon=10", "--thresholdForOMGOptimizeAfterWarmUp=50", "--thresholdForOMGOptimizeSoon=50", "--acceptEagerWasmValidationOption=true")
// Ported from WebKit JSTests/wasm/stress/lazy-parsing-mixed-exception-proposals.js (WebKit/WebKit@e780e1d628).
// The functions of JSTests/wasm/assert.js that it uses are inlined.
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
    falsy(v, msg) {
        if (v)
            throw new Error("Expected falsy" + (msg ? ": " + msg : ""));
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
    compileError(bytes, message, options = {}) {
        try {
            new WebAssembly.Module(bytes, Object.assign({ eagerValidate: true }, options));
        } catch (e) {
            if (!(e instanceof WebAssembly.CompileError) || (typeof e.message != "undefined" && e.message.indexOf(message) < 0))
                throw new Error(`Expected to throw a WebAssembly.CompileError with message "${message}", got ${e.name} with message "${e.message}"`);
            return e;
        }
        throw new Error(`Expected to throw a WebAssembly.CompileError with message "${message}"`);
    },
};

const Section = { Type: 1, Import: 2, Function: 3, Export: 7, Code: 10 };
const Type = { Void: 0x40, Func: 0x60, ExnRef: 0x69, I32: 0x7f };
const Op = {
    Nop: 0x01,
    Block: 0x02,
    Loop: 0x03,
    If: 0x04,
    Try: 0x06,
    Rethrow: 0x09,
    ThrowRef: 0x0a,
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
const CatchKind = { CatchAll: 0x02, CatchAllRef: 0x03 };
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

const legacyBody = [Op.Try, Type.Void, Op.CatchAll, Op.End, Op.End];
const modernBody = [Op.Block, Type.Void, Op.TryTable, Type.Void, 1, CatchKind.CatchAll, 0, Op.End, Op.End, Op.End];
const plainBody = [Op.I32Const, 7, Op.End];

function testRethrowAndTryTableMixedModule() {
    const callRethrow = [Op.Try, Type.Void, Op.Call, 0, Op.CatchAll, Op.Rethrow, 0, Op.End, Op.End];
    const throwRef = [Op.LocalGet, 0, Op.ThrowRef, Op.End];
    const trigger = [
        Op.Block, Type.ExnRef,
            Op.TryTable, Type.Void, 1, CatchKind.CatchAllRef, 0,
                Op.Call, 1,
                Op.Return,
            Op.End,
            0x00,
        Op.End,
        Op.Call, 2,
        Op.End,
    ];
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [2, Type.Func, 0, 0, Type.Func, 1, Type.ExnRef, 0]),
        ...section(Section.Import, [1, 3, 0x65, 0x6e, 0x76, 5, 0x74, 0x68, 0x72, 0x6f, 0x77, 0x00, 0]),
        ...section(Section.Function, [3, 0, 1, 0]),
        ...section(Section.Export, [1, ...exportEntry("trigger", 3)]),
        ...section(Section.Code, [3, ...functionBody(callRethrow), ...functionBody(throwRef), ...functionBody(trigger)]),
    ]);

    assert.falsy(WebAssembly.validate(bytes));

    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
        env: { throw() { } }
    });
    for (let i = 0; i < 2; ++i)
        assert.throws(() => instance.exports.trigger(), WebAssembly.CompileError, mixedProposalMessage);

    assert.compileError(bytes, mixedProposalMessage);
}

function testFirstCalledProposalWinsAndPlainRemainsCallable() {
    const mixedBytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [2, Type.Func, 0, 0, Type.Func, 0, 1, Type.I32]),
        ...section(Section.Function, [3, 0, 0, 1]),
        ...section(Section.Export, [3, ...exportEntry("legacy", 0), ...exportEntry("modern", 1), ...exportEntry("plain", 2)]),
        ...section(Section.Code, [3, ...functionBody(legacyBody), ...functionBody(modernBody), ...functionBody(plainBody)]),
    ]);

    assert.falsy(WebAssembly.validate(mixedBytes));

    for (const [first, second] of [["legacy", "modern"], ["modern", "legacy"]]) {
        const exports = new WebAssembly.Instance(new WebAssembly.Module(mixedBytes)).exports;
        exports[first]();
        assert.eq(exports.plain(), 7);
        assert.throws(() => exports[second](), WebAssembly.CompileError, mixedProposalMessage);
        assert.eq(exports.plain(), 7);

        const freshExports = new WebAssembly.Instance(new WebAssembly.Module(mixedBytes)).exports;
        freshExports[first]();
        assert.throws(() => freshExports[second](), WebAssembly.CompileError, mixedProposalMessage);
        assert.eq(freshExports.plain(), 7);
    }
}

function testRejectedProposalDoesNotPoisonAcceptedProposal() {
    const twoOfEachBytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [1, Type.Func, 0, 0]),
        ...section(Section.Function, [4, 0, 0, 0, 0]),
        ...section(Section.Export, [4, ...exportEntry("legacy", 0), ...exportEntry("modern", 1), ...exportEntry("legacy2", 2), ...exportEntry("modern2", 3)]),
        ...section(Section.Code, [4, ...functionBody(legacyBody), ...functionBody(modernBody), ...functionBody(legacyBody), ...functionBody(modernBody)]),
    ]);

    for (const [first, second] of [["legacy", "modern"], ["modern", "legacy"]]) {
        const exports = new WebAssembly.Instance(new WebAssembly.Module(twoOfEachBytes)).exports;
        exports[first]();
        assert.throws(() => exports[second](), WebAssembly.CompileError, mixedProposalMessage);
        exports[first + "2"]();
        assert.throws(() => exports[second + "2"](), WebAssembly.CompileError, mixedProposalMessage);
    }
}

function testDeadDirectCallInliningDoesNotClaimExceptionProposal() {
    const hotBodyWithLocals = [
        1, 1, Type.I32,
        Op.LocalGet, 0,
        Op.If, Type.Void,
            Op.Call, 0,
        Op.End,
        Op.Loop, Type.Void,
            Op.LocalGet, 1,
            Op.I32Const, 1,
            Op.I32Add,
            Op.LocalTee, 1,
            Op.I32Const, 0xc0, 0x00,
            Op.I32LtU,
            Op.BrIf, 0,
        Op.End,
        Op.LocalGet, 1,
        Op.End,
    ];

    const deadInliningBytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [2, Type.Func, 0, 0, Type.Func, 1, Type.I32, 1, Type.I32]),
        ...section(Section.Function, [3, 0, 1, 0]),
        ...section(Section.Export, [2, ...exportEntry("hot", 1), ...exportEntry("modern", 2)]),
        ...section(Section.Code, [
            3,
            ...functionBody(legacyBody),
            ...leb(hotBodyWithLocals.length), ...hotBodyWithLocals,
            ...functionBody(modernBody),
        ]),
    ]);

    const exports = new WebAssembly.Instance(new WebAssembly.Module(deadInliningBytes)).exports;
    const loopCount = Math.min(wasmTestLoopCount, 600);
    for (let i = 0; i < loopCount; ++i)
        assert.eq(exports.hot(0), 64);
    exports.modern();

    assert.throws(() => exports.hot(1), WebAssembly.CompileError, `${mixedProposalMessage}, in function at index 0`);
}

function testConcurrentEagerValidationReportsDeterministicModuleError() {
    const slowLegacyCode = [...Array(6000).fill(Op.Nop), ...legacyBody];
    const concurrentMixedBytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [1, Type.Func, 0, 0]),
        ...section(Section.Function, [2, 0, 0]),
        ...section(Section.Code, [2, ...functionBody(slowLegacyCode), ...functionBody(modernBody)]),
    ]);

    let baselineMessage;
    for (let i = 0; i < 20; ++i) {
        const caught = assert.compileError(concurrentMixedBytes, mixedProposalMessage);
        assert.falsy(caught.message.includes("in function at index"),
            `mixed-proposal module error should not depend on worker scheduling: ${caught.message}`);
        if (baselineMessage === undefined)
            baselineMessage = caught.message;
        else
            assert.eq(caught.message, baselineMessage);
    }
}

testRethrowAndTryTableMixedModule();
testFirstCalledProposalWinsAndPlainRemainsCallable();
testRejectedProposalDoesNotPoisonAcceptedProposal();
testDeadDirectCallInliningDoesNotClaimExceptionProposal();
testConcurrentEagerValidationReportsDeterministicModuleError();
