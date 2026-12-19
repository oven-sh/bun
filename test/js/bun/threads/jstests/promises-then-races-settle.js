//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");
load("./resources/promises.js", "caller relative");

const count = 1000;

// Every reaction runs exactly once, with the value.
for (const how of ["resolve", "reject"]) {
    const items = times(count, () => ({ ...Promise.withResolvers(), token: { }, calls: 0 }));
    inLockstep(4, items, (item, thread, index) => {
        const react = value => Atomics.add(item, "calls", value === item.token ? 1 : 100);
        switch ((thread + index) % 4) {
        case 0:
            return item[how](item.token);
        case 1:
            return how === "resolve" ? item.promise.then(react) : item.promise.catch(react);
        case 2:
            return item.promise.then(react, react);
        case 3:
            return (async () => { try { react(await item.promise); } catch (error) { react(error); } })();
        }
    });
    for (const item of items)
        shouldBe(item.calls, 3);
}

// Of the calls to a pair of resolving functions, one counts. Each kind of pair keeps track of that differently.
class Derived extends Promise { }
const thenableFor = item => ({ then(resolve, reject) { Object.assign(item, { resolve, reject }); } });
for (const make of [
    item => Object.assign(item, Promise.withResolvers()).promise,
    item => Object.assign(item, Derived.withResolvers()).promise,
    item => Promise.resolve(thenableFor(item)),
    async item => await thenableFor(item),
]) {
    const items = times(count, () => {
        const item = { adoptions: 0, rejections: 0, fulfillments: 0 };
        make(item).then(() => Atomics.add(item, "fulfillments", 1), () => Atomics.add(item, "rejections", 1));
        item.resolution = { then(resolve) { Atomics.add(item, "adoptions", 1); resolve(); } };
        return item;
    });
    drainMicrotasks();
    inLockstep(4, items, (item, thread) => thread ? item.resolve(item.resolution) : item.reject());
    drainMicrotasks();
    for (const item of items) {
        shouldBe(item.adoptions + item.rejections, 1);
        shouldBe(item.fulfillments, item.adoptions);
    }
}

// An async stack trace follows reactions that other threads are adding to or running.
{
    const items = new Thread(times, count / 2, () => {
        const item = { trace: Promise.withResolvers(), other: Promise.withResolvers(), stack: null, calls: 0 };
        item.inner = (async function inner() { await item.trace.promise; item.stack = new Error().stack; })();
        item.race = Promise.race([item.inner, item.other.promise]);
        (async function outer() { await item.race; Atomics.add(item, "calls", 1); })();
        return item;
    }).join();
    inLockstep(3, items, (item, thread) => {
        if (thread === 2)
            item.race.then(() => Atomics.add(item, "calls", 1));
        else
            (thread ? item.trace : item.other).resolve();
        drainMicrotasks();
    });
    for (const item of items) {
        assert(item.stack.includes("inner"));
        shouldBe(item.calls, 2);
    }
}
