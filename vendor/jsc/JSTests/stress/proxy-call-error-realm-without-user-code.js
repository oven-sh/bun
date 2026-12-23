// The TypeError is of the realm of the function or job that makes the call, whichever realm the Proxy is of.
const realms = [globalThis, createGlobalObject()];

for (const proxyRealm of realms) {
    const { proxy: revoked, revoke } = proxyRealm.Proxy.revocable(function () { }, {});
    revoke();

    for (const proxy of [revoked, new proxyRealm.Proxy(function () { }, { apply: 1 })]) {
        for (const realm of realms) {
            const calls = [
                () => realm.Promise.try(proxy),
                () => new realm.Promise(proxy),
                () => realm.JSON.parse("1", proxy),
                () => realm.eval("proxy => '' + { toString: proxy }")(proxy),
                () => realm.eval("proxy => new Proxy(proxy, {})()")(proxy),
                () => realm.Promise.resolve().then(proxy),
                () => realm.Promise.resolve({ then: proxy }),
                () => realm.Promise.resolve().then(() => Object.defineProperty({}, "then", { get: proxy })),
            ];
            for (const call of calls) {
                let error;
                try {
                    call().catch(reason => { error = reason; });
                } catch (thrown) {
                    error = thrown;
                }
                drainMicrotasks();
                if (!(error instanceof realm.TypeError))
                    throw new Error(`wrong realm: ${call}`);
            }
        }
    }
}
