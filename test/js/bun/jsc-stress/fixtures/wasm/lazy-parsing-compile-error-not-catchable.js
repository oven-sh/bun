// @bun
//@ requireOptions("--useWasmIPIntLazyParsing=true")
// Ported from WebKit JSTests/wasm/stress/lazy-parsing-compile-error-not-catchable.js (WebKit/WebKit@e780e1d628).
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
};

const Section = { Type: 1, Import: 2, Function: 3, Export: 7, Code: 10 };
const Type = { Void: 0x40, Func: 0x60, I32: 0x7f };
const Op = {
    Block: 0x02,
    Try: 0x06,
    End: 0x0b,
    Return: 0x0f,
    Call: 0x10,
    CatchAll: 0x19,
    TryTable: 0x1f,
    I32Const: 0x41,
};
const CatchKind = { CatchAll: 0x02 };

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

function moduleCallingInvalidCallee(handlerBody) {
    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [1, Type.Func, 0, 1, Type.I32]),
        ...section(Section.Function, [2, 0, 0]),
        ...section(Section.Export, [1, 1, 0x66, 0x00, 1]),
        ...section(Section.Code, [2, ...body([Op.End]), ...body(handlerBody)]),
    ]);
}

function moduleCallingJSImport(handlerBody) {
    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [1, Type.Func, 0, 1, Type.I32]),
        ...section(Section.Import, [1, 3, 0x65, 0x6e, 0x76, 1, 0x66, 0x00, 0]),
        ...section(Section.Function, [1, 0]),
        ...section(Section.Export, [1, 1, 0x67, 0x00, 1]),
        ...section(Section.Code, [1, ...body(handlerBody)]),
    ]);
}

const legacyCatchAll = [
    Op.Try, Type.I32,
        Op.Call, 0,
    Op.CatchAll,
        Op.I32Const, 42,
    Op.End,
    Op.End,
];

const tryTableCatchAll = [
    Op.Block, Type.Void,
        Op.TryTable, Type.I32, 1, CatchKind.CatchAll, 0,
            Op.Call, 0,
        Op.End,
        Op.Return,
    Op.End,
    Op.I32Const, 42,
    Op.End,
];

function testLazyCompileErrorUncatchableByWasm(handlerBody) {
    const bytes = moduleCallingInvalidCallee(handlerBody);
    assert.falsy(WebAssembly.validate(bytes));

    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    for (let i = 0; i < 2; ++i)
        assert.throws(() => instance.exports.f(), WebAssembly.CompileError, "");
}

function testJSThrownCompileErrorCatchableByWasm(handlerBody) {
    const bytes = moduleCallingJSImport(handlerBody);
    assert.truthy(WebAssembly.validate(bytes));

    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
        env: { f() { new WebAssembly.Module(new Uint8Array([0x00])); } }
    });
    assert.eq(instance.exports.g(), 42);
}

for (const handlerBody of [legacyCatchAll, tryTableCatchAll]) {
    testLazyCompileErrorUncatchableByWasm(handlerBody);
    testJSThrownCompileErrorCatchableByWasm(handlerBody);
}
