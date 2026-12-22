// @bun
//@ requireOptions("--useAwaitDictionary=1")

// Indexed accessors on prototypes must observe neither the internal storage nor the result.
let resolvePending;
let pending = new Promise(resolve => { resolvePending = resolve; });
let before = Promise.allSettledKeyed({ a: pending, 0: "zero" });

for (let prototype of [Array.prototype, Object.prototype]) {
    for (let i = 0; i < 8; ++i) {
        Object.defineProperty(prototype, i, {
            get() { throw new Error("should not be called"); },
            set() { throw new Error("should not be called"); },
            configurable: true,
        });
    }
}

let after = Promise.allSettledKeyed({ a: pending, 0: "zero" });
resolvePending(1);

let count = 0;
let error = null;
const expected = `{"0":{"status":"fulfilled","value":"zero"},"a":{"status":"fulfilled","value":1}}`;
function check(promise, expected) {
    promise.then(result => {
        let actual = JSON.stringify(result);
        if (actual !== expected)
            throw new Error(actual);
        ++count;
    }).catch(e => { error = e; });
}
check(before, expected);
check(after, expected);
drainMicrotasks();
if (error)
    throw error;
if (count !== 2)
    throw new Error("not settled");
