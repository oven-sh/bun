//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// The arrays are in the heaps of a thread that has ended, of one that is blocked and of some that are running.
const withHole = () => [[0, , 2], [0.5, , 2], ["a", , 2], new Array(3), new Array(5000)];
const state = { ready: 0, defined: 0, stores: 0 };

function storeIntoHoles(arrays) {
    for (const array of arrays) {
        array[1] = 1;
        assert(!Object.hasOwn(array, 1), "the setter was not called");
        shouldBe(array[1], "inherited");
    }
}

function define(holder) {
    Object.defineProperty(holder, 1, { get: () => "inherited", set() { Atomics.add(state, "stores", 1); }, configurable: true });
}

const ofEndedThread = new Thread(withHole).join();

inParallel(5, id => {
    const before = withHole();
    Atomics.add(state, "ready", 1);
    let meanwhile = before;
    if (id < 2) {
        // Each sees its own accessor work, whichever of them converts the arrays.
        while (Atomics.load(state, "ready") < 5) { }
        define(Array.prototype);
        Atomics.store(state, "defined", 1);
        Atomics.notify(state, "defined");
    } else if (id === 2)
        Atomics.wait(state, "defined", 0);
    else {
        while (!Atomics.load(state, "defined"))
            meanwhile = withHole();
    }
    storeIntoHoles(before);
    storeIntoHoles(meanwhile);
    storeIntoHoles(withHole());
});
storeIntoHoles(ofEndedThread);
shouldBe(state.stores, (5 * 3 + 1) * 5);

// Another realm, by way of a Proxy in the prototype chain, while threads allocate its arrays.
for (let round = 0; round < 5; ++round) {
    const realm = createGlobalObject();
    const flag = { isSet: false, stores: 0 };
    inParallel(3, id => {
        let array = new realm.Array(4);
        if (!id) {
            Object.setPrototypeOf(realm.Array.prototype, new Proxy({ }, { set: () => Atomics.add(flag, "stores", 1) >= 0 }));
            Atomics.store(flag, "isSet", true);
        }
        while (!Atomics.load(flag, "isSet"))
            array = new realm.Array(4);
        array[2] = 1;
        assert(!Object.hasOwn(array, 2));
    });
    shouldBe(flag.stores, 3);
}

// A thread that sees the new chain finds its arrays converted.
for (let round = 0; round < 10; ++round) {
    const realm = createGlobalObject();
    const proxy = new Proxy({ }, { set: () => true });
    const state = { ready: 0 };
    inParallel(3, id => {
        const array = new realm.Array(4);
        Atomics.add(state, "ready", 1);
        if (!id) {
            while (Atomics.load(state, "ready") < 3) { }
            Object.setPrototypeOf(realm.Array.prototype, proxy);
        }
        while (Object.getPrototypeOf(realm.Array.prototype) !== proxy) { }
        array[2] = 1;
        assert(!Object.hasOwn(array, 2));
    });
}
