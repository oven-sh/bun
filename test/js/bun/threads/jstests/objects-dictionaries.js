//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

class Returner {
    constructor(object) { return object; }
}
class Stamp extends Returner {
    #stamp = 1;
    static isOn(object) { return #stamp in object; }
}

function makeDictionary() {
    const object = new Stamp({ });
    for (let i = 0; i < 200; ++i)
        object["p" + i] = i;
    return object;
}

// The collector drops the table of a dictionary that a deletion or a change of attributes has made.
for (const change of [o => delete o.p0, o => Object.defineProperty(o, "p0", { enumerable: false })]) {
    const object = makeDictionary();
    change(object);
    fullGC();
    assert(Stamp.isOn(object));
    assert(delete object.p1);
    shouldBe(Object.keys(object).length, 198);
}

// The next dictionary takes the table, and an addition rehashes it, while other threads look in it.
{
    const box = { object: makeDictionary(), done: false };
    inParallel(4, thread => {
        while (thread && !box.done) {
            const object = box.object;
            assert(Stamp.isOn(object));
            shouldBe(object["p" + (196 + thread)], 196 + thread);
            assert(!Object.isFrozen(object));
        }
        for (let round = 0; !thread && round < 60; ++round) {
            const object = box.object = makeDictionary();
            if (round & 1)
                Object.preventExtensions(object);
            for (let i = 0; i < 190; ++i) {
                assert(delete object["p" + i]);
                if (round & 2 && !(i % 8))
                    object["q" + i] = i;
            }
        }
        box.done = true;
    });
}

// All threads make the same new transitions at once, and look in the structures that the others are leaving.
inParallel(4, () => {
    for (let round = 0; round < 100; ++round) {
        const object = { };
        for (let i = 0; i < 40; ++i) {
            assert(!(`r${round}_${i}` in object));
            object[`r${round}_${i}`] = i;
            shouldBe(object[`r${round}_${i >> 1}`], i >> 1);
        }
    }
});
