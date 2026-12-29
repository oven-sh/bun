//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

const makers = [
    function direct(a, b) { return arguments; },
    function scoped(a, b) { (() => a + b); return arguments; },
    function cloned(a, b) { "use strict"; return arguments; },
];
const collect = (...values) => values;

function check(values) {
    for (let i = 0; i < values.length; ++i) {
        const value = values[i];
        assert(value === undefined || value === i || value === "stored", `${value} at ${i}`);
    }
}

for (const make of makers) {
    const changes = [
        args => { delete args[0]; delete args[4]; args.length = 6; },
        args => { Object.defineProperty(args, 1, { value: "stored", writable: false }); args[Symbol.iterator] = Array.prototype.values; },
        args => { Reflect.ownKeys(args); args[2] = "stored"; Object.defineProperty(args, 3, { get: () => 3 }); args[40] = 40; },
        args => { check(collect.apply(null, args)); check(Array.prototype.slice.call(args)); check([...args]); check(collect(...args)); check(args); },
    ];
    for (const [args] of raceOnEach(400, () => make(0, 1, 2, 3, 4, 5), (args, thread) => changes[thread](args))) {
        shouldBe(Object.entries(args).sort(([a], [b]) => a - b).join(" "), "1,stored 2,stored 3,3 5,5 40,40");
    }
}

// The mapping to the parameters holds across threads.
(function (a, b) {
    const args = arguments;
    new Thread(() => { args[0] = "through arguments"; b = "through the name"; }).join();
    shouldBe(a, "through arguments");
    shouldBe(args[1], "through the name");
})(1, 2);

// A copy has room for whatever is assigned to a parameter while it is made.
(function (a, b) {
    const control = { done: false };
    const values = [1, 0.5, {}];
    const writer = new Thread(() => {
        for (let i = 0; !control.done; ++i)
            a = values[i % 3];
    });
    try {
        for (let i = 0; i < 5000; ++i) {
            for (const copy of [Array.prototype.slice.call(arguments), Array.from(arguments)]) {
                assert(values.includes(copy[0]));
                assert(copy.includes(copy[0]));
            }
        }
    } finally {
        control.done = true;
    }
    writer.join();
})(1, 2);

// These describe the calling thread's stack.
function inspected(x) { return [inspected.caller, inspected.arguments[0]]; }
inParallel(4, function caller(thread) {
    for (let i = 0; i < 200; ++i) {
        const [actualCaller, x] = inspected(thread);
        shouldBe(actualCaller, caller);
        shouldBe(x, thread);
    }
});

// Another thread replaces the iterator's next() while Array.from() copies the arguments. A realm notices that only once.
for (let round = 0; round < 40; ++round) {
    const realm = createGlobalObject();
    const values = realm.Function("'use strict'; return arguments")(round);
    const prototype = Object.getPrototypeOf(realm.Array().values());
    const { Array: List } = realm;
    const { next } = prototype;
    const isCopying = new Latch;
    inParallel(4, t => {
        if (!t) {
            isCopying.wait();
            prototype.next = function () { return next.call(this); };
            return;
        }
        for (let i = 0; i < 300; ++i) {
            if (i === 50)
                isCopying.open();
            shouldBe(List.from(values)[0], round);
        }
    });
}

// While one thread stores the length that is already there, the others see no other.
for (const make of makers) {
    raceOnEach(1000, () => make(0, 1, 2, 3, 4, 5), (args, thread) => {
        if (!thread)
            args.length = 6;
        for (let i = 0; i < 10; ++i)
            shouldBe(args.length, 6);
    });
}
