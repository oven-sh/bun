function shouldThrowHere(callback) {
    let error;
    try {
        callback();
    } catch (caught) {
        error = caught;
    }
    if (!(error instanceof TypeError))
        throw new Error("not a TypeError of this realm");
}

const other = createGlobalObject();

const revocable = other.Proxy.revocable(function() { }, { });
revocable.revoke();
const withoutApply = new other.Proxy(function() { }, { apply: 1 });
const withoutConstruct = new other.Proxy(function() { }, { construct: 1 });
const plain = new other.Proxy(function() { return 1; }, { });
const inner = new Proxy(function() { }, other.Object());

for (let i = 0; i < testLoopCount; ++i) {
    shouldThrowHere(() => revocable.proxy());
    shouldThrowHere(() => new revocable.proxy);
    shouldThrowHere(() => withoutApply());
    shouldThrowHere(() => new withoutConstruct);
    shouldThrowHere(() => new other.parseInt(0));
    shouldThrowHere(() => [1].map(withoutApply));
    if (plain() !== 1 || inner() !== undefined)
        throw new Error("bad result");
}
