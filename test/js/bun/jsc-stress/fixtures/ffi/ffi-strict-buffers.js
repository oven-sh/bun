//@ requireOptions("--useDollarVM=1", "--useExecutableAllocationFuzz=false")
// Buffers that are detached, resized or moved after the call was compiled.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`got ${String(actual)} instead of ${String(expected)}`);
}

function message(call) {
    try {
        call();
    } catch (error) {
        return error.message;
    }
}

const read = $vm.ffiStrictFunction({ args: ["ptr"], returns: "u32" }, $vm.ffiFixture("ffi_ptr_read_u32"));
const write = $vm.ffiStrictFunction({ args: ["ptr", "u32"], returns: "void" }, $vm.ffiFixture("ffi_ptr_write_u32"));
const addressOf = $vm.ffiStrictFunction({ args: ["ptr"], returns: "u64" }, $vm.ffiFixture("ffi_ptr_identity"));

const makers = [
    () => new Uint32Array(2),
    () => new Uint32Array(4096),
    () => new Uint32Array(new ArrayBuffer(16), 4, 2),
    () => new Uint32Array(new ArrayBuffer(16, { maxByteLength: 65536 }), 4),
    () => new Uint32Array(new ArrayBuffer(16, { maxByteLength: 65536 }), 4, 2),
    () => new DataView(new ArrayBuffer(16), 4),
    () => new DataView(new ArrayBuffer(16, { maxByteLength: 65536 }), 4),
    () => new ArrayBuffer(16),
    () => new ArrayBuffer(16, { maxByteLength: 65536 }),
];

for (const make of makers) {
    const roundTrip = new Function("read", "write", "return (target, value) => { write(target, value); return read(target); }")(read, write);
    const address = new Function("addressOf", "return target => addressOf(target)")(addressOf);
    noInline(roundTrip);
    noInline(address);

    // The address that the first call sees stays.
    const target = make();
    const first = address(target);
    for (let i = 0; i < testLoopCount; ++i) {
        shouldBe(roundTrip(target, i), i);
        shouldBe(address(target), first);
        if (!(i & 15))
            shouldBe(roundTrip(make(), i), i);
    }
    const fresh = make();
    const addressBeforeMaterialization = address(fresh);
    fresh.buffer;
    gc();
    shouldBe(address(fresh), addressBeforeMaterialization);

    const buffer = target.buffer ?? target;
    if (buffer.resizable) {
        for (const byteLength of [65536, 12, 0, 16]) {
            buffer.resize(byteLength);
            if (byteLength || target === buffer)
                shouldBe(address(target), first);
            else
                shouldBe(message(() => address(target)), "DetachedView:0");
        }
        shouldBe(roundTrip(target, 7), 7);
    }

    buffer.transfer();
    const expected = target === buffer ? "DetachedBuffer:0" : "DetachedView:0";
    for (let i = 0; i < 200; ++i) {
        shouldBe(message(() => roundTrip(target, 1)), expected);
        shouldBe(message(() => address(target)), expected);
    }
}

for (const shared of [new SharedArrayBuffer(16), new SharedArrayBuffer(16, { maxByteLength: 64 })]) {
    const view = new Uint32Array(shared, 4);
    for (let i = 0; i < testLoopCount; ++i) {
        write(view, i);
        shouldBe(view[0], i);
    }
}

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(addressOf(new Uint8Array(0)), 0n);
    shouldBe(addressOf(new ArrayBuffer(0)), 0n);
}

// Detached by the evaluation of a later argument.
{
    const hot = (target, holder) => write(target, holder.value);
    noInline(hot);
    const target = new Uint32Array(new ArrayBuffer(8));
    const plain = { get value() { return 1; } };
    for (let i = 0; i < testLoopCount; ++i)
        hot(target, plain);
    shouldBe(message(() => hot(target, { get value() { target.buffer.transfer(); return 1; } })), "DetachedView:0");
}

// Only the call refers to the buffer while a callback collects.
if ($vm.useJIT()) {
    const callThenRead = $vm.ffiStrictFunction({ args: ["ptr", "ptr"], returns: "u32" }, $vm.ffiFixture("ffi_call_cb_then_read_u32"));
    let collects = false;
    const pointer = $vm.ffiPermanentCallback({ args: [], returns: "u32" }, () => {
        if (collects) {
            gc();
            for (let i = 0; i < 64; ++i)
                new Uint32Array(new ArrayBuffer(4))[0] = 0xdead;
        }
        return 0;
    });
    const hot = value => callThenRead(pointer, Uint32Array.of(value));
    noInline(hot);
    for (let i = 0; i < testLoopCount; ++i) {
        collects = !(i % (testLoopCount >> 4));
        shouldBe(hot(i), i);
    }
}
