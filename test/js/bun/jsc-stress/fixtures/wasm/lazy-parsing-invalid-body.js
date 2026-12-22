// @bun
//@ requireOptions("--useWasmIPIntLazyParsing=true", "--acceptEagerWasmValidationOption=true")
// Ported from WebKit JSTests/wasm/stress/lazy-parsing-invalid-body.js (WebKit/WebKit@e780e1d628).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and the modules that it made with
// JSTests/wasm/Builder.js are the bytes that the Builder gave: each chain stays above its bytes as a comment.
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
    truthy(v, msg) {
        if (!v)
            throw new Error("Expected truthy" + (msg ? ": " + msg : ""));
    },
    falsy(v, msg) {
        if (v)
            throw new Error("Expected falsy" + (msg ? ": " + msg : ""));
    },
    instanceof(obj, type, msg) {
        if (!(obj instanceof type))
            throw new Error(`Expected a ${type.name}, got ${obj}` + (msg ? ": " + msg : ""));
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

const Section = { Type: 1, Import: 2, Function: 3, Export: 7, Start: 8, Element: 9, Code: 10, Data: 11 };
const Type = { Void: 0x40, Func: 0x60, FuncRef: 0x70, F64: 0x7c, I64: 0x7e, I32: 0x7f };
const Op = { Block: 0x02, End: 0x0b, Return: 0x0f, Call: 0x10, Drop: 0x1a, TryTable: 0x1f, LocalGet: 0x20, I32Const: 0x41, I64Const: 0x42, F64Const: 0x44 };

function testLazyBodyFailureCachedAndSiblingUnaffected() {
    // const bytes = new Builder()
    //     .setChecked(false)
    //     .Type().End()
    //     .Function().End()
    //     .Export()
    //         .Function("bad")
    //         .Function("good")
    //     .End()
    //     .Code()
    //         .Function("bad", { params: [], ret: "i32" })
    //         .End()
    //         .Function("good", { params: [], ret: "i32" })
    //             .I32Const(42)
    //         .End()
    //     .End()
    //     .WebAssembly().get();
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f, 0x03,
        0x03, 0x02, 0x00, 0x00, 0x07, 0x0e, 0x02, 0x03, 0x62, 0x61, 0x64, 0x00, 0x00, 0x04, 0x67, 0x6f,
        0x6f, 0x64, 0x00, 0x01, 0x0a, 0x09, 0x02, 0x02, 0x00, 0x0b, 0x04, 0x00, 0x41, 0x2a, 0x0b,
    ]);

    assert.falsy(WebAssembly.validate(bytes));

    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    assert.eq(instance.exports.good(), 42);

    let firstMessage;
    for (let i = 0; i < 10; ++i) {
        const caught = assert.throws(() => instance.exports.bad(), WebAssembly.CompileError, "block with type");
        assert.truthy(caught.message.includes("in function at index 0"),
            `expected failing function index, got: ${caught.message}`);
        if (firstMessage === undefined)
            firstMessage = caught.message;
        else
            assert.eq(caught.message, firstMessage);
    }

    const eagerError = assert.compileError(bytes, "block with type");
    assert.truthy(eagerError.message.includes("in function at index 0"));
}

function testZeroLengthFunctionBody() {
    const emptyBody = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        Section.Type, 4, 1, Type.Func, 0, 0,
        Section.Function, 2, 1, 0,
        Section.Export, 9, 1, 5, 0x65, 0x6d, 0x70, 0x74, 0x79, 0x00, 0,
        Section.Code, 2, 1, 0,
    ]);
    assert.falsy(WebAssembly.validate(emptyBody));
    assert.compileError(emptyBody, "can't get local groups count");
    const instance = new WebAssembly.Instance(new WebAssembly.Module(emptyBody));
    assert.throws(() => instance.exports.empty(), WebAssembly.CompileError, "can't get local groups count");
}

function testInvalidHelperReportsHelperIndex() {
    // const bytes = new Builder()
    //     .setChecked(false)
    //     .Type().End()
    //     .Function().End()
    //     .Export().Function("caller").End()
    //     .Code()
    //         .Function("caller", { params: [], ret: "i32" })
    //             .Call(1)
    //         .End()
    //         .Function("helper", { params: [], ret: "i32" })
    //         .End()
    //     .End()
    //     .WebAssembly().get();
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f, 0x03,
        0x03, 0x02, 0x00, 0x00, 0x07, 0x0a, 0x01, 0x06, 0x63, 0x61, 0x6c, 0x6c, 0x65, 0x72, 0x00, 0x00,
        0x0a, 0x09, 0x02, 0x04, 0x00, 0x10, 0x01, 0x0b, 0x02, 0x00, 0x0b,
    ]);

    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    assert.throws(() => instance.exports.caller(), WebAssembly.CompileError, "in function at index 1");
}

async function testInvalidStartFunctionFailsOnInstantiation() {
    function makeStartModule(startBody) {
        return new Uint8Array([
            0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
            Section.Type, 4, 1, Type.Func, 0, 0,
            Section.Import, 24, 2,
                3, 0x65, 0x6e, 0x76, 3, 0x6d, 0x65, 0x6d, 0x02, 0x00, 1,
                3, 0x65, 0x6e, 0x76, 3, 0x74, 0x62, 0x6c, 0x01, Type.FuncRef, 0x00, 1,
            Section.Function, 3, 2, 0, 0,
            Section.Start, 1, 1,
            Section.Element, 7, 1, 0, Op.I32Const, 0, Op.End, 1, 0,
            Section.Code, 5 + startBody.length, 2,
                2, 0, Op.End,
                startBody.length, ...startBody,
            Section.Data, 7, 1, 0, Op.I32Const, 0, Op.End, 1, 0xbb,
        ]);
    }

    assert.truthy(WebAssembly.validate(makeStartModule([0, Op.End])));

    const invalidStartBytes = makeStartModule([0, Op.I32Const, 0, Op.End]);
    assert.falsy(WebAssembly.validate(invalidStartBytes));
    assert.compileError(invalidStartBytes, "in function at index 1");

    const module = new WebAssembly.Module(invalidStartBytes);
    const mem = new WebAssembly.Memory({ initial: 1 });
    const tbl = new WebAssembly.Table({ initial: 1, element: "anyfunc" });
    assert.throws(() => new WebAssembly.Instance(module, { env: { mem, tbl } }), WebAssembly.CompileError, "in function at index 1");

    let caught;
    try {
        await WebAssembly.instantiate(invalidStartBytes, { env: { mem, tbl } });
    } catch (e) {
        caught = e;
    }
    assert.instanceof(caught, WebAssembly.CompileError);
    assert.truthy(caught.message.includes("in function at index 1"),
        `expected failing start function index 1, got: ${caught.message}`);
}

function testWideArgumentsLazyInitFailure() {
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

    function body(code) {
        const withLocals = [0x00, ...code];
        return [...leb(withLocals.length), ...withLocals];
    }

    function exportEntry(name, index) {
        const utf8 = [...name].map(c => c.charCodeAt(0));
        return [...leb(utf8.length), ...utf8, 0x00, ...leb(index)];
    }

    // 12 i64 + 12 f64 parameters exhaust all GPR and FPR argument registers and spill to the stack.
    const intParamCount = 12;
    const floatParamCount = 12;
    const wideParams = [
        ...Array(intParamCount).fill(Type.I64),
        ...Array(floatParamCount).fill(Type.F64),
    ];

    const pushWideArgs = [];
    for (let i = 0; i < intParamCount; ++i)
        pushWideArgs.push(Op.I64Const, i + 1);
    for (let i = 0; i < floatParamCount; ++i)
        pushWideArgs.push(Op.F64Const, 0, 0, 0, 0, 0, 0, 0, 0);

    const invalidWideBody = [Op.End];
    const directCallerBody = [...pushWideArgs, Op.Call, 0, Op.End];
    const catchingCallerBody = [
        Op.Block, Type.Void,
            Op.TryTable, Type.Void, 1, 0x02, 0,
                ...pushWideArgs,
                Op.Call, 0,
                Op.Drop,
            Op.End,
            Op.I32Const, 1,
            Op.Return,
        Op.End,
        Op.I32Const, 2,
        Op.End,
    ];
    const healthySiblingBody = [Op.I32Const, 55, Op.End];

    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(Section.Type, [
            2,
            Type.Func, ...leb(wideParams.length), ...wideParams, 1, Type.I32,
            Type.Func, 0, 1, Type.I32,
        ]),
        ...section(Section.Function, [4, 0, 1, 1, 1]),
        ...section(Section.Export, [
            4,
            ...exportEntry("badWide", 0),
            ...exportEntry("callBadWide", 1),
            ...exportEntry("catchBadWide", 2),
            ...exportEntry("ok", 3),
        ]),
        ...section(Section.Code, [
            4,
            ...body(invalidWideBody),
            ...body(directCallerBody),
            ...body(catchingCallerBody),
            ...body(healthySiblingBody),
        ]),
    ]);

    assert.falsy(WebAssembly.validate(bytes));

    const jsArgs = [
        ...Array.from({ length: intParamCount }, (_, i) => BigInt(i + 1)),
        ...Array.from({ length: floatParamCount }, (_, i) => i + 0.5),
    ];

    for (let i = 0; i < 3; ++i) {
        const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
        if (i === 0)
            assert.throws(() => instance.exports.badWide(...jsArgs), WebAssembly.CompileError, "in function at index 0");
        else if (i === 1)
            assert.throws(() => instance.exports.callBadWide(), WebAssembly.CompileError, "in function at index 0");
        else
            assert.throws(() => instance.exports.catchBadWide(), WebAssembly.CompileError, "in function at index 0");
        assert.eq(instance.exports.ok(), 55);
    }
}

testLazyBodyFailureCachedAndSiblingUnaffected();
testZeroLengthFunctionBody();
testInvalidHelperReportsHelperIndex();
testWideArgumentsLazyInitFailure();
await testInvalidStartFunctionFailsOnInstantiation();
