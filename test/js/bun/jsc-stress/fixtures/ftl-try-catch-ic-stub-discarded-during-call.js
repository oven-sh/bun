// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

let beforeThrow = null;
function callee() {
    if (beforeThrow) {
        beforeThrow();
        throw new Error("thrown from callee");
    }
    return true;
}
noInline(callee);

function get(object, value) {
    const live = value + 1;
    try {
        object.f;
    } catch {
        return live;
    }
    return 0;
}
noInline(get);

function put(object, value) {
    const live = value + 1;
    try {
        object.f = value;
    } catch {
        return live;
    }
    return 0;
}
noInline(put);

function has(object, value) {
    const live = value + 1;
    try {
        "f" in object;
    } catch {
        return live;
    }
    return 0;
}
noInline(has);

function createAccessorHolder() {
    return Object.create(Object.defineProperty({}, "f", { get: callee, set: callee, configurable: true }));
}

function reset(access, object) {
    delete Object.getPrototypeOf(object).f;
}

function regenerate(access) {
    for (let i = 0; i < 20; ++i)
        access({ ["p" + i]: 0, f: 0 }, 0);
}

function test(access, object, discardStub) {
    const objects = [object, { f: 0 }, { g: 0, f: 0 }];
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe(access(objects[i % objects.length], i), 0);

    beforeThrow = () => {
        discardStub(access, object);
        edenGC();
    };
    shouldBe(access(object, 41), 42);
    beforeThrow = null;
}
noDFG(test);

test(get, createAccessorHolder(), reset);
test(put, createAccessorHolder(), regenerate);
test(has, new Proxy({}, { has: callee }), regenerate);
