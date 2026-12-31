const other = createGlobalObject();
other.noInline = noInline;
const callee = other.eval(`
    function read() { return callee.arguments; }
    noInline(read);
    function callee() { return read(); }
    callee;
`);

function test() { return callee(1); }
noInline(test);

for (let i = 0; i < testLoopCount; ++i) {
    if (Object.getPrototypeOf(test()) !== other.Object.prototype)
        throw new Error(`arguments is not of its function's realm in iteration ${i}`);
}
