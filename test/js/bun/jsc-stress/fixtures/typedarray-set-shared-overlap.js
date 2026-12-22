// @bun
function check(name, view, expected) {
    let actual = Array.from(view).join(",");
    if (actual !== expected)
        throw new Error(name + ": " + actual + ", expected " + expected);
}

const memory = new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true });
const before = memory.buffer;
memory.grow(1);
const after = memory.buffer;
if (before === after)
    throw new Error("grow should produce a distinct buffer object");

{
    const source = new Uint8Array(after, 0, 4);
    source.set([1, 2, 3, 4]);
    new Uint16Array(before, 0, 5).set(source, 1);
    check("target after source", new Uint16Array(before, 2, 4), "1,2,3,4");
}

{
    const source = new Uint8Array(after, 16, 4);
    source.set([1, 2, 3, 4]);
    new Uint16Array(before, 16, 4).set(source);
    check("same start", new Uint16Array(before, 16, 4), "1,2,3,4");
}

{
    const source = new Uint8Array(after, 1, 4);
    source.set([1, 2, 3, 4]);
    new Uint16Array(before, 0, 4).set(source);
    check("target before source", new Uint16Array(before, 0, 4), "1,2,3,4");
}

{
    const source = new Uint8Array(after, 32, 4);
    source.set([1, 2, 3, 4]);
    new Uint16Array(after, 32, 5).set(source, 1);
    check("one buffer", new Uint16Array(after, 34, 4), "1,2,3,4");
}

{
    const source = new Uint8Array(after, 48, 4);
    source.set([9, 8, 7, 6]);
    new Uint16Array(before, 64, 4).set(source);
    check("no overlap", new Uint16Array(before, 64, 4), "9,8,7,6");
    check("source intact", source, "9,8,7,6");
}

{
    const source = new Float32Array(after, 96, 4);
    source.set([1, 2, 3, 4]);
    new Float64Array(before, 96, 4).set(source);
    check("float same start", new Float64Array(before, 96, 4), "1,2,3,4");
}
