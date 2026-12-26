// @bun
//@ runDefault("--useConcurrentJIT=0", "--thresholdForBBQOptimizeAfterWarmUp=10", "--useOMGJIT=0")

// BBQ numbers its temp slots with one implicit slot per enclosing legacy catch block
// (BBQJITImpl::ControlData::implicitSlots), so its frame must reserve those slots on top of the
// operand stack height. Deeply nested try/catch_all blocks push temps far past the operand stack
// height alone. The deepest temp here is first given a slot while emitting the ref.func slow path,
// after the function body has been emitted, so the frame size check has to cover slow paths too.
//
// Here the spilled value is an i64 parameter that the slow path reloads after the call it guards,
// so an out-of-frame slot is observable: the call clobbers the memory below SP and the reloaded
// value no longer matches what was spilled.

// We build the module by hand rather than through wabt because wabt's recursive .wat parser
// cannot handle this much block nesting.
function leb128(value) {
    let bytes = [];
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
    return [id, ...leb128(payload.length), ...payload];
}

function vector(entries) {
    return [...leb128(entries.length), ...entries.flat()];
}

function makeModuleBytes(nestingDepth) {
    const voidToVoid = 0, i32i64ToI64 = 1;
    const types = vector([
        [0x60, ...vector([]), ...vector([])],
        [0x60, ...vector([[0x7f], [0x7e]]), ...vector([[0x7e]])],
    ]);
    const functions = vector([[voidToVoid], [i32i64ToI64]]);
    const tags = vector([[0x00, voidToVoid]]);
    const exports = vector([[...leb128(1), 0x66 /* "f" */, 0x00, 1]]);
    // A declarative element segment, so that ref.func is allowed.
    const elements = vector([[0x03, 0x00, ...vector([[0x00]])]]);

    let body = [0x00 /* no locals */];
    // The warm-up calls pass 0 and return early without reaching the catch chain.
    body.push(0x20, 0x00, 0x45, 0x04, 0x40, 0x20, 0x01, 0x0f, 0x0b);
    for (let i = 0; i < nestingDepth; ++i)
        body.push(0x06, 0x40, 0x08, 0x00, 0x19); // try (throw $t) catch_all
    // Inside the innermost catch_all: hold the i64 parameter in a register across ref.func. Its slow
    // path spills every live register binding and is taken while the function wrapper is still null,
    // which holds on the first call to reach it since the warm-up calls return before it.
    body.push(0x20, 0x01, 0xd2, 0x00, 0x1a, 0x21, 0x01); // local.get 1, ref.func $g, drop, local.set 1
    for (let i = 0; i < nestingDepth; ++i)
        body.push(0x0b); // end
    body.push(0x20, 0x01, 0x0b); // local.get 1, end

    const code = vector([
        [...leb128(2), 0x00, 0x0b],
        [...leb128(body.length), ...body],
    ]);

    return new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ...section(1, types),
        ...section(3, functions),
        ...section(13, tags),
        ...section(7, exports),
        ...section(9, elements),
        ...section(10, code),
    ]);
}

const value = 0x0123456789abcdefn;

// The slot the slow path spills to sits at a distance from the frame pointer that grows with the
// nesting depth. Sweep a range of depths so that, if the frame is too small, one of them lands the
// spill slot just below the stack pointer, where the call the slow path guards overwrites it.
for (let nestingDepth = 32; nestingDepth <= 96; ++nestingDepth) {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(makeModuleBytes(nestingDepth)));
    const f = instance.exports.f;
    for (let i = 0; i < wasmTestLoopCount; ++i) {
        if (f(0, value) !== value)
            throw new Error(`bad warm-up result at nesting depth ${nestingDepth}`);
    }
    const result = f(1, value);
    if (result !== value)
        throw new Error(`nesting depth ${nestingDepth}: expected 0x${value.toString(16)}, got 0x${result.toString(16)}`);
}
