//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

function keysOf(object) {
    let keys = "";
    for (const key in object)
        keys += key;
    return keys;
}

// The first watchpoint on a prototype's structure races with the first transition from it, which takes no lock of the engine.
for (const [use, change, expected] of [
    [keysOf, prototype => { prototype.b = 1; }, "ab"],
    [keysOf, prototype => { delete prototype.a; }, ""],
    [object => +object, prototype => { prototype.valueOf = () => 42; }, 42],
    [object => `${object}`, prototype => Object.setPrototypeOf(prototype, { toString: () => "new" }), "new"],
    [JSON.stringify, prototype => { prototype.toJSON = () => 42; }, "42"],
]) {
    const cases = Array.from({ length: 1000 }, (_, i) => ({ object: Object.create({ a: 1 }), delay: i % 200 }));
    inLockstep(3, cases, ({ object, delay }, thread) => {
        if (thread)
            return use(object);
        for (let i = 0; i < delay; ++i) { }
        change(Object.getPrototypeOf(object));
        shouldBe(use(object), expected);
    });
    for (const { object } of cases)
        shouldBe(use(object), expected);
}

// An object gets a method of its own while the absence of one is being cached. Others of its new structure are not affected.
{
    const objects = Array.from({ length: 1000 }, (_, i) => ({ ["unique" + i]: 0 }));
    const toString = () => "own";
    inLockstep(3, objects, (object, thread) => thread ? `${object}` : object.toString = toString);
    objects.forEach((object, i) => {
        const twin = { ["unique" + i]: 0 };
        twin.toString = toString;
        shouldBe(`${object} ${twin}`, "own own");
    });
}
