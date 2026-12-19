load("./harness.js", "caller relative");

// Every property of these objects has a value that is a function of its name, so a reader that mixes up two shapes is caught.
function valueOf(key) {
    return key[0] <= "9" ? +key : "value of " + key;
}

const reshapingKeys = [];
for (let i = 0; i < 24; ++i)
    reshapingKeys.push("k" + i);

function makeReshapable() {
    return { first: valueOf("first"), second: valueOf("second") };
}

function checkCopy(copy) {
    shouldBe(copy.first, valueOf("first"));
    shouldBe(copy.second, valueOf("second"));
    for (const key of Object.keys(copy))
        shouldBe(copy[key], valueOf(key));
}

function reshape(object, round) {
    const keys = reshapingKeys;
    for (let i = 0; i < keys.length; ++i) {
        const key = keys[(i + round % 3) % keys.length];
        object[key] = valueOf(key);
    }
    switch (round % 6) {
    case 1:
        for (let i = 0; i < 12; ++i) {
            delete object[keys[i]];
            object["n" + i] = valueOf("n" + i);
        }
        break;
    case 2:
        for (let i = 40; i--;)
            object[i] = i;
        break;
    case 3:
        for (const key of keys.slice(0, 8))
            Object.defineProperty(object, key, { get: () => valueOf(key), set() { } });
        break;
    case 4:
        for (let i = 0; i < 150; ++i)
            object["d" + i] = valueOf("d" + i);
        for (let i = 0; i < 140; ++i)
            delete object["d" + i];
        for (const key in Object.create(object)) { } // Flattens it.
        break;
    case 5:
        object[3] = 3;
        object[200000] = 200000;
        delete object[3];
        break;
    }
}

// Calls read() over and over on three threads while a fourth runs write() for each round.
function race(rounds, write, read) {
    const state = { done: 0, reads: 0 };
    inParallel(4, index => {
        try {
            if (index) {
                do {
                    read(index);
                    ++state.reads;
                } while (!Atomics.load(state, "done"));
                return;
            }
            for (let round = 0; round < rounds * (globalThis.scale ?? 1) && !state.done; ++round) {
                // On a busy machine the writer would be done before a reader has run.
                if (!(round % (rounds >> 3))) {
                    for (const reads = state.reads; reads === state.reads && !state.done;) { }
                }
                write(round);
            }
        } finally {
            Atomics.store(state, "done", 1);
        }
    });
}

function whileReshaping(read) {
    let object = makeReshapable();
    race(120, round => reshape(object = makeReshapable(), round), () => read(object));
}
