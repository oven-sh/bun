// util.aborted. The engine's would keep a signal with a timeout until that is due.
// Spelled: util\d*("\))?\.aborted\b|(?<!\.)\baborted\d*\((?!\))

const registry = new FinalizationRegistry(({ reference, listener }) =>
  reference.deref()?.removeEventListener("abort", listener),
);
/** Made here, so that it does not hold the resource. */
const listenerFor = resolve => () => (registry.unregister(resolve), resolve());
$provide("node:util.aborted", function aborted(signal, resource) {
  if (!(signal instanceof AbortSignal) || !$isObject(resource))
    return $leaveToEngine("node:util.aborted", signal, resource);
  if (signal.aborted) return Promise.resolve();
  const { promise, resolve } = Promise.withResolvers();
  const listener = listenerFor(resolve);
  signal.addEventListener("abort", listener, { __proto__: null, once: true, $kResistStopPropagation: true });
  registry.register(resource, { reference: new WeakRef(signal), listener }, resolve);
  return promise;
});
