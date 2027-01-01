//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");
load("./resources/promises.js", "caller relative");

const count = 200;
class Derived extends Promise { }

// The reactions of a thread that has ended run on the settlers, so they race.
const makeOnEndedThread = make => new Thread(times, count, make).join();

const kinds = [
    { name: "all", settle: "resolve", read: outcome => outcome.value },
    { name: "allSettled", settle: "resolve", read: outcome => outcome.value.map(entry => entry.value) },
    { name: "allSettled", settle: "reject", read: outcome => outcome.value.map(entry => entry.reason) },
    { name: "any", settle: "reject", read: outcome => outcome.reason.errors },
];

for (const constructor of [Promise, Derived]) {
    for (const { name, settle, read } of kinds) {
        // Each element is settled by a different thread.
        let items = makeOnEndedThread(() => {
            const elements = times(4, () => constructor.withResolvers());
            return { elements, result: constructor[name](elements.map(element => element.promise)) };
        });
        inLockstep(4, items, (item, thread) => {
            item.elements[thread][settle](thread);
            drainMicrotasks();
        });
        for (const item of items)
            shouldBe(read(outcomeOf(item.result)).join(), "0,1,2,3");

        // Elements are settled while the combinator is still adding more and growing its array.
        const elements = times(count * 4, () => constructor.withResolvers());
        const progress = { added: 0 };
        const [result] = inParallel(3, thread => {
            if (!thread) {
                return constructor[name](function* () {
                    for (const element of elements) {
                        yield element.promise;
                        Atomics.add(progress, "added", 1);
                        Atomics.notify(progress, "added");
                    }
                }());
            }
            for (let i = thread - 1; i < elements.length; i += 2) {
                for (let added; (added = Atomics.load(progress, "added")) <= i;)
                    Atomics.wait(progress, "added", added);
                elements[i][settle](i);
                drainMicrotasks();
            }
        });
        shouldBe(read(outcomeOf(result)).join(), times(elements.length, i => i).join());

        // An element's function counts once, however many threads call it.
        items = times(count, () => {
            const item = { last: constructor.withResolvers() };
            const first = new constructor(() => { });
            first.then = (resolve, reject) => { item.settleFirst = { resolve, reject }[settle]; };
            item.result = constructor[name]([first, item.last.promise]);
            return item;
        });
        inLockstep(4, items, item => item.settleFirst("first"));
        for (const item of items) {
            shouldBe(outcomeOf(item.result).status, "pending");
            item.last[settle]("last");
            shouldBe(read(outcomeOf(item.result)).join(), "first,last");
        }
    }

    const items = makeOnEndedThread(() => {
        const item = { elements: times(4, () => constructor.withResolvers()), calls: 0 };
        const react = () => Atomics.add(item, "calls", 1);
        constructor.race(item.elements.map(element => element.promise)).then(react, react);
        return item;
    });
    inLockstep(4, items, (item, thread) => {
        item.elements[thread][thread % 2 ? "resolve" : "reject"]();
        drainMicrotasks();
    });
    for (const item of items)
        shouldBe(item.calls, 1);
}
