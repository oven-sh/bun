// @bun
// Function bodies that sit on the boundaries between the fast and slow opcode decoders, and between
// reachable and unreachable code: non-defaultable locals, truncated immediates, memory immediates
// with a memory index, prefixed opcodes with padded or unassigned sub-opcodes, dead code that reaches
// a block end, and bodies without their final end.

const iterations = wasmTestLoopCount;

const I32 = 0x7f;
const F32 = 0x7d;
const REF_FUNC = [0x64, 0x70];
const VOID = 0x40;

const Op = {
    unreachable: 0x00,
    block: 0x02,
    loop: 0x03,
    if: 0x04,
    else: 0x05,
    try: 0x06,
    catch: 0x07,
    throw: 0x08,
    end: 0x0b,
    br: 0x0c,
    brIf: 0x0d,
    brTable: 0x0e,
    return: 0x0f,
    returnCall: 0x12,
    delegate: 0x18,
    catchAll: 0x19,
    drop: 0x1a,
    localGet: 0x20,
    localSet: 0x21,
    localTee: 0x22,
    i32Load: 0x28,
    i32Store: 0x36,
    i32Const: 0x41,
    f32Const: 0x43,
    f64Const: 0x44,
    i32LtS: 0x48,
    i32Add: 0x6a,
    refIsNull: 0xd1,
    prefixGC: 0xfb,
};

function uleb(value) {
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

function vec(items) {
    return [...uleb(items.length), ...items.flat()];
}

function name(string) {
    return vec([...string].map(c => [c.charCodeAt(0)]));
}

function section(id, contents) {
    return [id, ...uleb(contents.length), ...contents];
}

function valueType(type) {
    return Array.isArray(type) ? type : [type];
}

// Each function is { params, results, locals: [[count, type], ...], body, noEnd } where body excludes the
// final `end` unless noEnd is set. Function i is exported as "f" + i.
function buildModule({ funcs, memories = [], tags = 0 }) {
    const types = funcs.map(f => [0x60, ...vec(f.params.map(valueType)), ...vec(f.results.map(valueType))]);
    const tagTypeIndex = types.length;
    if (tags)
        types.push([0x60, 0x00, 0x00]);
    const sections = [];
    sections.push(section(1, vec(types)));
    sections.push(section(3, vec(funcs.map((f, i) => uleb(i)))));
    if (memories.length)
        sections.push(section(5, vec(memories.map(pages => [0x00, ...uleb(pages)]))));
    if (tags)
        sections.push(section(13, vec(new Array(tags).fill([0x00, ...uleb(tagTypeIndex)]))));
    sections.push(section(7, vec(funcs.map((f, i) => [...name("f" + i), 0x00, ...uleb(i)]))));
    sections.push(section(10, vec(funcs.map(f => {
        const body = [...vec((f.locals ?? []).map(([count, type]) => [...uleb(count), ...valueType(type)])), ...f.body];
        if (!f.noEnd)
            body.push(Op.end);
        return [...uleb(body.length), ...body];
    }))));
    return new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...sections.flat()]);
}

function check(label, run, expected) {
    for (let i = 0; i < iterations; ++i) {
        const actual = run(i);
        const want = expected(i);
        if (actual !== want)
            throw new Error(`${label}: iteration ${i}: expected ${want} but got ${actual}`);
    }
}

function checkTraps(label, run) {
    for (let i = 0; i < iterations; ++i) {
        let trapped = false;
        try {
            run(i);
        } catch (e) {
            if (!(e instanceof WebAssembly.RuntimeError))
                throw new Error(`${label}: iteration ${i}: expected a RuntimeError but got ${e}`);
            trapped = true;
        }
        if (!trapped)
            throw new Error(`${label}: iteration ${i}: expected a trap`);
    }
}

function valid(label, module, test) {
    const bytes = buildModule(module);
    if (!WebAssembly.validate(bytes))
        throw new Error(`${label}: expected the module to validate`);
    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    test(instance.exports, label);
}

function invalid(label, module) {
    const bytes = buildModule(module);
    if (WebAssembly.validate(bytes))
        throw new Error(`${label}: expected the module to fail validation`);
    let threw = false;
    try {
        new WebAssembly.Module(bytes, { eagerValidate: true });
    } catch (e) {
        if (!(e instanceof WebAssembly.CompileError))
            throw new Error(`${label}: expected a CompileError but got ${e}`);
        threw = true;
    }
    if (!threw)
        throw new Error(`${label}: expected compilation to fail`);
}

const i32ToI32 = { params: [I32], results: [I32] };
const toI32 = { params: [], results: [I32] };
const toVoid = { params: [], results: [] };

// Non-defaultable locals.
{
    const helper = { ...toI32, body: [Op.i32Const, 0] };
    valid("set then get a (ref func) local", {
        funcs: [{ params: [REF_FUNC], results: [I32], locals: [[1, REF_FUNC]], body: [
            Op.localGet, 0, Op.localSet, 1,
            Op.localGet, 1, Op.refIsNull,
        ] }, helper],
    }, (exports, label) => check(label, () => exports.f0(exports.f1), () => 0));
    valid("tee then get a (ref func) local past index 127", {
        funcs: [{ params: [REF_FUNC], results: [I32], locals: [[127, I32], [1, REF_FUNC]], body: [
            Op.localGet, 0, Op.localTee, ...uleb(128), Op.drop,
            Op.localGet, ...uleb(128), Op.refIsNull,
        ] }, helper],
    }, (exports, label) => check(label, () => exports.f0(exports.f1), () => 0));
    invalid("get a (ref func) local before it is set", {
        funcs: [{ params: [REF_FUNC], results: [I32], locals: [[1, REF_FUNC]], body: [Op.localGet, 1, Op.refIsNull] }],
    });
    invalid("get a (ref func) local past index 127 before it is set", {
        funcs: [{ params: [REF_FUNC], results: [I32], locals: [[127, I32], [1, REF_FUNC]], body: [Op.localGet, ...uleb(128), Op.refIsNull] }],
    });
    invalid("get a (ref func) local after the block that set it", {
        funcs: [{ params: [REF_FUNC], results: [I32], locals: [[1, REF_FUNC]], body: [
            Op.block, VOID, Op.localGet, 0, Op.localSet, 1, Op.end,
            Op.localGet, 1, Op.refIsNull,
        ] }],
    });
    invalid("local index past the last local", {
        funcs: [{ ...i32ToI32, locals: [[127, I32]], body: [Op.localGet, ...uleb(128)] }],
    });
}

// Immediates cut off by the end of the body.
{
    invalid("f32.const truncated by the end of the body", { funcs: [{ ...toVoid, body: [Op.f32Const, 0, 0], noEnd: true }] });
    invalid("f64.const truncated by the end of the body", { funcs: [{ ...toVoid, body: [Op.f64Const, 0, 0, 0, 0, 0, 0], noEnd: true }] });
    invalid("i32.const truncated by the end of the body", { funcs: [{ ...toVoid, body: [Op.i32Const, 0x80], noEnd: true }] });
    invalid("local.get truncated by the end of the body", { funcs: [{ ...toVoid, body: [Op.localGet, 0x80], noEnd: true }] });
    invalid("GC sub-opcode truncated by the end of the body", { funcs: [{ ...toVoid, body: [Op.i32Const, 0, Op.prefixGC, 0x9c], noEnd: true }] });
}

// Memory immediates.
{
    valid("load and store through memory index 1", {
        memories: [1, 1],
        funcs: [{ ...i32ToI32, body: [
            Op.i32Const, 16, Op.localGet, 0, Op.i32Store, 0x42, 1, 0,
            Op.i32Const, 16, Op.i32Load, 0x42, 1, 0,
            Op.i32Const, 16, Op.i32Load, 2, 0,
            Op.i32Add,
        ] }],
    }, (exports, label) => check(label, i => exports.f0(i * 3), i => i * 3));
    valid("load with memory index 0 spelled out", {
        memories: [1],
        funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.i32Load, 0x42, 0, ...uleb(200)] }],
    }, (exports, label) => check(label, i => exports.f0(i & 7), () => 0));
    invalid("load from memory index 1 with one memory", { memories: [1], funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.i32Load, 0x42, 1, 0] }] });
    invalid("store to memory index 1 with one memory", { memories: [1], funcs: [{ ...toVoid, body: [Op.i32Const, 0, Op.i32Const, 0, Op.i32Store, 0x42, 1, 0] }] });
    invalid("load alignment above natural", { memories: [1], funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.i32Load, 3, 0] }] });
    invalid("store alignment above natural", { memories: [1], funcs: [{ ...toVoid, body: [Op.i32Const, 0, Op.i32Const, 0, Op.i32Store, 3, 0] }] });
    invalid("load alignment immediate of 128", { memories: [1], funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.i32Load, ...uleb(128), 0] }] });
    invalid("load without a memory", { funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.i32Load, 2, 0] }] });
    invalid("store without a memory", { funcs: [{ ...toVoid, body: [Op.i32Const, 0, Op.i32Const, 0, Op.i32Store, 2, 0] }] });
    invalid("load offset truncated by the end of the body", { memories: [1], funcs: [{ ...toVoid, body: [Op.i32Const, 0, Op.i32Load, 2, 0x80], noEnd: true }] });
}

// GC prefix sub-opcodes.
{
    // ref.i31 is 0x1c and i31.get_s is 0x1d; both are given padded LEB encodings here.
    valid("ref.i31 and i31.get_s with padded sub-opcodes", {
        funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.prefixGC, 0x9c, 0x00, Op.prefixGC, 0x9d, 0x80, 0x00] }],
    }, (exports, label) => check(label, i => exports.f0(i - 500), i => i - 500));
    for (const subOpcode of [0x1f, 0x20, 0x7f, 0x80, 0x3fff, 0xffffffff])
        invalid(`GC sub-opcode ${subOpcode}`, { funcs: [{ ...i32ToI32, body: [Op.localGet, 0, Op.prefixGC, ...uleb(subOpcode)] }] });
}

// Dead code that reaches a block end.
{
    valid("dead code after br reaches end", {
        funcs: [{ ...toI32, body: [Op.block, I32, Op.i32Const, 7, Op.br, 0, Op.i32Add, Op.drop, Op.i32Const, 1, Op.end] }],
    }, (exports, label) => check(label, () => exports.f0(), () => 7));
    valid("dead code after return reaches else", {
        funcs: [{ ...i32ToI32, body: [
            Op.localGet, 0, Op.if, I32, Op.i32Const, 1, Op.return, Op.drop, Op.i32Add, Op.else, Op.i32Const, 2, Op.end,
        ] }],
    }, (exports, label) => check(label, i => exports.f0(i & 1), i => (i & 1) ? 1 : 2));
    valid("dead code after unreachable reaches end", {
        funcs: [{ ...i32ToI32, body: [
            Op.localGet, 0, Op.if, VOID, Op.unreachable, Op.i32Add, Op.drop, Op.end, Op.i32Const, 3,
        ] }],
    }, (exports, label) => {
        check(label, () => exports.f0(0), () => 3);
        checkTraps(label, () => exports.f0(1));
    });
    valid("dead code after br_table reaches end", {
        funcs: [{ ...i32ToI32, body: [
            Op.block, VOID,
            Op.block, VOID, Op.localGet, 0, Op.brTable, 1, 0, 1, Op.i32Const, 5, Op.drop, Op.unreachable, Op.end,
            Op.i32Const, 10, Op.return,
            Op.end,
            Op.i32Const, 20,
        ] }],
    }, (exports, label) => check(label, i => exports.f0(i & 1), i => (i & 1) ? 20 : 10));
    valid("dead code after throw reaches end and catch", {
        tags: 1,
        funcs: [{ ...i32ToI32, body: [
            Op.try, I32,
            Op.localGet, 0, Op.if, VOID, Op.throw, 0, Op.i32Add, Op.end,
            Op.i32Const, 4,
            Op.catch, 0, Op.i32Const, 8,
            Op.end,
        ] }],
    }, (exports, label) => check(label, i => exports.f0(i & 1), i => (i & 1) ? 8 : 4));
    valid("dead code after throw reaches delegate", {
        tags: 1,
        funcs: [{ ...toI32, body: [
            Op.try, VOID,
            Op.try, VOID, Op.throw, 0, Op.i32Const, 1, Op.i32Add, Op.drop, Op.delegate, 0,
            Op.catchAll,
            Op.end,
            Op.i32Const, 6,
        ] }],
    }, (exports, label) => check(label, () => exports.f0(), () => 6));
    valid("dead code after return_call reaches the final end", {
        funcs: [
            { ...toI32, body: [Op.returnCall, 1, Op.i32Add, Op.f32Const, 0, 0, 0, 0, Op.drop] },
            { ...toI32, body: [Op.i32Const, 42] },
        ],
    }, (exports, label) => check(label, () => exports.f0(), () => 42));
    valid("dead code after unreachable reaches the final end", {
        funcs: [{ ...toI32, body: [Op.unreachable, Op.i32Const, 1, Op.drop] }],
    }, (exports, label) => checkTraps(label, () => exports.f0()));
}

// Bodies without their final end.
{
    invalid("reachable body without final end", { funcs: [{ ...toI32, body: [Op.i32Const, 1], noEnd: true }] });
    invalid("unreachable body without final end", { funcs: [{ ...toI32, body: [Op.unreachable], noEnd: true }] });
    invalid("body ending in an unreachable block without final end", { funcs: [{ ...toVoid, body: [Op.block, VOID, Op.unreachable, Op.end], noEnd: true }] });
    invalid("body ending after br without final end", { funcs: [{ ...toVoid, body: [Op.block, VOID, Op.br, 0], noEnd: true }] });
    invalid("empty body", { funcs: [{ ...toVoid, body: [], noEnd: true }] });
}

// A hot loop, so the batched execution cost drives tier-up while the result stays correct.
{
    valid("hot loop", {
        funcs: [{ ...i32ToI32, locals: [[2, I32]], body: [
            Op.loop, VOID,
            Op.localGet, 2, Op.localGet, 1, Op.i32Add, Op.localSet, 2,
            Op.localGet, 1, Op.i32Const, 1, Op.i32Add, Op.localTee, 1,
            Op.localGet, 0, Op.i32LtS, Op.brIf, 0,
            Op.end,
            Op.localGet, 2,
        ] }],
    }, (exports, label) => check(label, i => exports.f0(1000 + (i & 7)), i => {
        const n = 1000 + (i & 7);
        return n * (n - 1) / 2;
    }));
}
