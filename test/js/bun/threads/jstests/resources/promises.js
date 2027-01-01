function times(count, func) {
    return Array.from({ length: count }, (_, index) => func(index));
}

// What Promise.allSettled would say once this thread's jobs have run, or { status: "pending" }.
function outcomeOf(promise) {
    let outcome = { status: "pending" };
    promise.then(value => { outcome = { status: "fulfilled", value }; }, reason => { outcome = { status: "rejected", reason }; });
    drainMicrotasks();
    return outcome;
}
