//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

// The closures of one constructor end up with a poly proto structure.
function makeConstructor() {
    return function (x) { this.x = x; };
}

raceOnEach(500, makeConstructor, (C, thread) => {
    const object = new C(thread);
    shouldBe(object.x, thread);
    shouldBe(Object.getPrototypeOf(object), C.prototype);
});

const bases = [Map, Array, Error, RegExp];
raceOnEach(400, round => class extends bases[round & 3] { field = round; }, (C, thread, round) => {
    const object = new C;
    shouldBe(object.field, round);
    shouldBe(Object.getPrototypeOf(object), C.prototype);
});

// No thread puts the previous prototype back into the allocation profile.
function replaceWhileConstructing(C, construct) {
    const control = { done: false };
    C.prototype = { version: -1 };
    inParallel(4, thread => {
        if (!thread) {
            try {
                for (let version = 0; version < 500; ++version) {
                    C.prototype = { version };
                    shouldBe(construct(C, thread).version, version);
                }
            } finally {
                Atomics.store(control, "done", true);
            }
            return;
        }
        for (let i = 0, last = -1; i < 5000 && !Atomics.load(control, "done"); ++i) {
            const { version } = construct(C, thread);
            assert(version >= last, `${version} after ${last}`);
            last = version;
        }
    });
}
replaceWhileConstructing(function () { }, C => new C);
replaceWhileConstructing(makeConstructor(), C => new C);
replaceWhileConstructing(function () { }, (C, thread) => Reflect.construct(bases[thread], [], C));
replaceWhileConstructing(function* () { }, G => G());
