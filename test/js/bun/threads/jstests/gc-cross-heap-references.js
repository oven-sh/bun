//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Each thread takes what another has allocated out of an old table, so that only its stack and its own new cells refer to it.
function make(depth, id) {
    return depth ? { id, left: make(depth - 1, id), right: [make(depth - 1, id)] } : { id, text: "leaf " + id };
}

function check(tree, depth, id) {
    shouldBe(tree.id, id);
    if (!depth)
        return shouldBe(tree.text, "leaf " + id);
    check(tree.left, depth - 1, id);
    check(tree.right[0], depth - 1, id);
}

const table = Array.from({ length: 64 }, (_, id) => ({ entry: { tree: make(3, id), large: null } }));
fullGC();

inParallel(4, index => {
    let held = [];
    for (let i = 0; i < 1500; ++i) {
        const id = index * 1e6 + i;
        const large = i % 50 ? null : new Array(3000).fill(id);
        held.push(Atomics.exchange(table[(i * 7 + index) % table.length], "entry", { tree: make(3, id), large }));
        if (i % 500 === 100 * index)
            (index % 2 ? fullGC : edenGC)();
        if (held.length < 32)
            continue;
        for (const { tree, large } of held) {
            check(tree, 3, tree.id);
            assert(!large || large[2999] === tree.id);
        }
        held = [];
    }
});
