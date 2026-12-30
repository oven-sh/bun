// @bun
//@ requireOptions("--useAwaitDictionary=1")

// Indexed accessors on prototypes must observe neither the internal storage nor the result.
let resolvePending;
let pending = new Promise(resolve => { resolvePending = resolve; });
let before = Promise.allKeyed({ a: pending, 0: "zero" });

for (let prototype of [Array.prototype, Object.prototype]) {
    for (let i = 0; i < 8; ++i) {
        Object.defineProperty(prototype, i, {
            get() { throw new Error("should not be called"); },
            set() { throw new Error("should not be called"); },
            configurable: true,
        });
    }
}

let after = Promise.allKeyed({ a: pending, 0: "zero" });
resolvePending(1);

let count = 0;
let error = null;
function check(promise, expected) {
    promise.then(result => {
        let actual = JSON.stringify(result);
        if (actual !== expected)
            throw new Error(actual);
        ++count;
    }).catch(e => { error = e; });
}
check(before, `{"0":"zero","a":1}`);
check(after, `{"0":"zero","a":1}`);
drainMicrotasks();
if (error)
    throw error;
if (count !== 2)
    throw new Error("not settled");
