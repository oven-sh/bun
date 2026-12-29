// @bun
function assertThrowsTypeError(fn) {
    try {
        fn();
    } catch (e) {
        if (e instanceof TypeError)
            return;
        throw e;
    }
    throw new Error("expected TypeError");
}

function outOfBounds() {
    let buffer = new ArrayBuffer(16, { maxByteLength: 16 });
    let view = new Uint8Array(buffer, 0, 16);
    buffer.resize(0);
    return view;
}

function inBoundsResizable() {
    let buffer = new ArrayBuffer(16, { maxByteLength: 32 });
    let view = new Uint8Array(buffer);
    buffer.resize(0);
    return view;
}

let methods = ["values", "keys", "entries"];

for (let method of methods) {
    let check = new Function("view", `return Uint8Array.prototype.${method}.call(view)`);
    noInline(check);
    for (let i = 0; i < 10000; ++i)
        check(new Uint8Array(16));

    assertThrowsTypeError(() => check(outOfBounds()));
    let iterator = check(new Uint8Array(4));
    if (typeof iterator.next !== "function")
        throw new Error(method + " did not return an iterator");
    iterator = check(inBoundsResizable());
    if (typeof iterator.next !== "function")
        throw new Error(method + " rejected an in-bounds resizable view");
}

class SubUint8Array extends Uint8Array { }
function subOutOfBounds() {
    let buffer = new ArrayBuffer(16, { maxByteLength: 16 });
    let view = new SubUint8Array(buffer, 0, 16);
    buffer.resize(0);
    return view;
}
function subValues(view) {
    return SubUint8Array.prototype.values.call(view);
}
noInline(subValues);
for (let i = 0; i < 10000; ++i)
    subValues(new SubUint8Array(16));
assertThrowsTypeError(() => subValues(subOutOfBounds()));

let seen = 0;
let passed = 0;
function mixed(view) {
    return Uint8Array.prototype.values.call(view);
}
noInline(mixed);
for (let i = 0; i < 10000; ++i) {
    if (i % 64 === 63) {
        ++seen;
        try {
            mixed(outOfBounds());
            ++passed;
        } catch (e) {
            if (!(e instanceof TypeError))
                throw e;
        }
    } else
        mixed(new Uint8Array(16));
}
if (passed)
    throw new Error("out-of-bounds values() returned an iterator " + passed + " of " + seen + " times");

function provenType(view, getIterator) {
    let length = view.length;
    return getIterator ? Uint8Array.prototype.values.call(view) : length;
}
noInline(provenType);
let resizable = new Uint8Array(new ArrayBuffer(16, { maxByteLength: 16 }));
for (let i = 0; i < 10000; ++i) {
    provenType(new Uint8Array(16), true);
    provenType(resizable, false);
}
assertThrowsTypeError(() => provenType(outOfBounds(), true));
