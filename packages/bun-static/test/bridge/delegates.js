// The engine may construct any of these, each of which passes its new object to any other.
// A channel is the engine's once that leads.
new URLPattern();
const target = new BroadcastChannel("delegates");
function wrap(key) {
  const original = target[key];
  return function (...args) {
    return original.call(this, ...args);
  };
}
const { close, ref, unref } = target;
target.close = function () {
  return close.call(this);
};
target.ref = function () {
  return ref.call(this);
};
target.unref = function () {
  return unref.call(this);
};
target.postMessage = wrap("postMessage");
(target.ref(), target.unref(), target.postMessage(1), target.close());
console.log(target.name);
