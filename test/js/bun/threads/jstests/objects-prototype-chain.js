//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

// Each thread adds one link of a cycle. One of them fails.
for (const count of [2, 3]) {
    const rings = Array.from({ length: 1500 }, () => Array.from({ length: count }, () => ({ })));
    const results = inLockstep(count, rings, (ring, thread) => Reflect.setPrototypeOf(ring[thread], ring[(thread + 1) % count]));
    rings.forEach((_, i) => shouldBe(results.filter(result => result[i]).length, count - 1));
}

// The chain changes its length while other threads record it.
{
    const short = { inherited: 1 };
    let long = short;
    for (let i = 0; i < 40; ++i)
        long = Object.create(long);
    const middle = Object.create(short);
    inParallel(4, thread => {
        for (let i = 0; i < 2000; ++i) {
            if (thread < 2)
                Object.setPrototypeOf(middle, i & 1 ? short : long);
            const object = Object.create(middle);
            object.own = 1;
            shouldBe(object.inherited, 1);
        }
    });
}

// Only the object itself changes, and it has or inherits the property at every moment.
for (const read of [o => o.x, (o, key) => o[key], o => Reflect.get(o, "x"), o => +Reflect.has(o, "x")]) {
    const holder = { x: 1 };
    const shared = { object: { x: 1 }, readers: 2 };
    inParallel(3, thread => {
        if (thread) {
            try {
                for (let i = 0; i < testLoopCount * 50; ++i)
                    shouldBe(read(shared.object, "x"), 1);
            } finally {
                Atomics.sub(shared, "readers", 1);
            }
            return;
        }
        while (Atomics.load(shared, "readers")) {
            const object = shared.object = { x: 1 };
            Object.setPrototypeOf(object, holder);
            delete object.x;
            object.x = 1;
            Object.setPrototypeOf(object, null);
        }
    });
}

// A trap that changes the structure of its proxy is called once.
{
    class Stamp extends function (object) { return object; } { #field; }
    let calls = 0;
    const proxy = new Proxy({ }, { has() { return !calls++ && !new Stamp(proxy); } });
    shouldBe("x" in Object.create(proxy), false);
    shouldBe(calls, 1);
}

// A cache that is filled while another thread changes the prototype does not outlive the change.
function testCache(source, makePrototype, change, expected)
{
    const cases = Array.from({ length: 300 }, (_, i) => ({ prototype: makePrototype(), use: Function("o", `${source} // ${i}`), delay: i, changed: false }));
    inLockstep(3, cases, (item, thread) => {
        if (!thread) {
            for (let i = 0; i < item.delay * 20; ++i) { }
            change(item.prototype);
            Atomics.store(item, "changed", true);
        }
        while (!Atomics.load(item, "changed"))
            item.use(Object.create(item.prototype));
        shouldBe(item.use(Object.create(item.prototype)), expected);
    });
}
testCache("return o.x", () => ({ x: 1 }), p => { delete p.x; p.y = 2; }, undefined);
testCache("return o.x", () => ({ x: 1 }), p => Object.defineProperty(p, "x", { get: () => 2 }), 2);
testCache("return o.x", () => Object.create({ x: 1 }), p => { p.x = 2; }, 2);
testCache("o.x = 1; return o.x", () => ({ }), p => Object.defineProperty(p, "x", { value: 2 }), 2);
testCache("return `${o}`", () => ({ toString: () => "old" }), p => { p.toString = () => "new"; }, "new");
testCache("return o + ''", () => ({ }), p => { p[Symbol.toStringTag] = "New"; }, "[object New]");

// Prototypes that look alike are changed at once. Each thread sees its own change.
{
    const cases = Array.from({ length: 400 }, (_, i) => Array.from({ length: 3 }, () => {
        const prototype = { ["unique" + i]: 0, toString: () => "old" };
        const object = Object.create(prototype);
        shouldBe(`${object}`, "old");
        return { prototype, object };
    }));
    inLockstep(3, cases, (item, thread) => {
        const { prototype, object } = item[thread];
        delete prototype.toString;
        shouldBe(`${object}`, "[object Object]");
    });
}
