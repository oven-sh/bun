//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

class Identity {
    constructor(object) { return object; }
}

const makeStamp = () => class extends Identity {
    #field = 0;
    #method() { return this.#field; }
    static has(object) { return #field in object && #method in object; }
    static increment(object) { object.#field++; }
    static read(object) { return object.#method(); }
};

function makeObject(_, i)
{
    const object = { };
    for (let j = i % 20 ? 0 : 150; j--;)
        object["p" + j] = j;
    return object;
}

// One of the threads that add the same private elements succeeds.
{
    const Stamp = makeStamp();
    const objects = Array.from({ length: 500 }, makeObject);
    const results = inLockstep(4, objects, object => {
        try {
            new Stamp(object);
            return true;
        } catch (error) {
            assert(error instanceof TypeError);
            return false;
        }
    });
    objects.forEach((_, i) => shouldBe(results.filter(result => result[i]).length, 1));
}

// Those of different classes all arrive.
{
    const stamps = Array.from({ length: 4 }, makeStamp);
    const objects = Array.from({ length: 1000 }, makeObject);
    inLockstep(4, objects, (object, thread) => {
        new stamps[thread](object);
        for (let i = 0; i < thread; ++i)
            stamps[thread].increment(object);
        object["public" + thread] = stamps[3 - thread].has(object);
    });
    for (const object of objects) {
        stamps.forEach((Stamp, thread) => {
            assert(Stamp.has(object));
            shouldBe(Stamp.read(object), thread);
        });
    }
}
