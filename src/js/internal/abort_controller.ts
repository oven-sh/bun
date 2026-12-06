// The transferable signals of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/abort_controller.js
const { kDeserialize, kTransfer, kTransferList, markTransferMode } = require("internal/worker/js_transferable");
const { SafeWeakMap } = require("internal/primordials");

const deserializeInfo = "internal/abort_controller:ClonedAbortSignal";
const channels = new SafeWeakMap() as WeakMap<AbortSignal, MessageChannel>;
const controllersOfClones = new SafeWeakMap() as WeakMap<AbortSignal, AbortController>;

const methods = {
  [kTransfer](this: AbortSignal) {
    if (!(this instanceof AbortSignal)) throw $ERR_INVALID_THIS("AbortSignal");
    if (this.aborted) return { data: { aborted: true, reason: this.reason }, deserializeInfo };

    const { port1, port2 } = channels.get(this)!;
    channels.delete(this);
    this.addEventListener(
      "abort",
      () => {
        port1.postMessage(this.reason);
        port1.close();
      },
      { once: true },
    );
    return { data: { port: port2 }, deserializeInfo };
  },

  [kTransferList](this: AbortSignal) {
    if (this.aborted) return [];
    const channel = new MessageChannel();
    channel.port1.unref();
    channel.port2.unref();
    channels.set(this, channel);
    return [channel.port2];
  },

  [kDeserialize](this: AbortSignal, { aborted, reason, port }) {
    const controller = controllersOfClones.get(this)!;
    controllersOfClones.delete(this);
    if (aborted) {
      controller.abort(reason);
      return;
    }
    port.onmessage = ({ data }) => {
      controller.abort(data);
      port.close();
      port.onmessage = undefined;
    };
    port.unref();
  },
};
for (const key of [kTransfer, kTransferList, kDeserialize]) {
  Object.defineProperty(AbortSignal.prototype, key, {
    __proto__: null,
    value: methods[key],
    writable: true,
    configurable: true,
  });
}

function transferableAbortSignal(signal: AbortSignal) {
  if (!(signal instanceof AbortSignal)) throw $ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  markTransferMode(signal, false, true);
  return signal;
}

function transferableAbortController() {
  const controller = new AbortController();
  markTransferMode(controller.signal, false, true);
  return controller;
}

function ClonedAbortSignal() {
  const controller = transferableAbortController();
  controllersOfClones.set(controller.signal, controller);
  return controller.signal;
}
ClonedAbortSignal.prototype = AbortSignal.prototype;

export default { ClonedAbortSignal, transferableAbortSignal, transferableAbortController };
