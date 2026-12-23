function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function shouldThrow(func, errorType) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`Expected ${errorType.name}, got ${String(error)}`);
}

function keys() {
    return [
        Object.keys({ set a(value) { }, b: 1, set a(value) { } }).join(),
        Object.keys({ get a() { }, b: 1, get a() { } }).join(),
        Object.keys({ get a() { }, b: 1, set a(value) { }, get a() { } }).join(),
        Object.keys({ get a() { }, get b() { }, set a(value) { } }).join(),
        Object.getOwnPropertyNames(class { static get a() { } static b() { } static get a() { } }).join(),
    ].join(" ");
}

function values() {
    const object = { get a() { return 1; }, b: 1, set a(value) { this.b = value; }, get a() { return 2; }, set a(value) { this.b = value * 2; } };
    object.a = 3;
    return [object.a, object.b].join();
}

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(keys(), "a,b a,b a,b a,b length,name,prototype,a,b");
    shouldBe(values(), "2,6");
}
