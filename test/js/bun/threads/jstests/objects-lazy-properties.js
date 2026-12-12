//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

// Each new realm has static tables that are not reified and watchpoints that are not installed.
const makeRealms = () => Array.from({ length: 6 }, () => createGlobalObject());
const holders = [g => g.Reflect, g => g.Date.prototype, g => g.DataView.prototype, g => g.JSON, g => g.Intl, g => g.Number.prototype];
const properties = () => makeRealms().flatMap(realm => holders.flatMap(holderOf => {
    const holder = holderOf(realm);
    return Object.getOwnPropertyNames(holder).filter(name => !/^(buffer|byte)/.test(name)).map(name => ({ holder, name }));
}));

// All threads get the same function.
{
    const items = properties();
    for (const result of inLockstep(4, items, ({ holder, name }) => holder[name]))
        items.forEach(({ holder, name }, i) => shouldBe(result[i], holder[name]));
}

// A first read does not undo a change.
for (const [change, check] of [
    [(holder, name) => { holder[name] = 42; }, (holder, name) => holder[name] === 42],
    [(holder, name) => Object.defineProperty(holder, name, { get: () => 42 }), (holder, name) => holder[name] === 42],
    [(holder, name) => delete holder[name], (holder, name) => !Object.hasOwn(holder, name)],
]) {
    const items = properties();
    inLockstep(4, items, ({ holder, name }, thread) => {
        if (!thread)
            return change(holder, name);
        const value = holder[name];
        assert(value === 42 || value === undefined || typeof value === "function");
    });
    for (const { holder, name } of items)
        assert(check(holder, name));
}

inLockstep(4, makeRealms().flatMap(g => [
    ...["Int8Array", "Uint8Array", "Int16Array", "Int32Array", "Float32Array", "Float64Array", "ArrayBuffer"].map(name => {
        const object = new g[name](8);
        return () => assert(object.slice(1) instanceof g[name]);
    }),
    (descriptor => () => shouldBe(g.Object.defineProperty({ }, "x", descriptor).x, 1))(g.eval("({ value: 1 })")),
]), use => use());
