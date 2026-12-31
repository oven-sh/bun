const { kPrivateConstructor } = require("internal/dtls/symbols");

const JSONStringify = JSON.stringify;
const toBigInt = BigInt;

type Handle = { readonly destroyed: boolean; stat(index: number): bigint };

function createStatsClass(className: string, names: string[]) {
  class Stats {
    #handle: Handle;

    constructor(privateSymbol: symbol, handle: Handle) {
      if (privateSymbol !== kPrivateConstructor) throw $ERR_ILLEGAL_CONSTRUCTOR();
      this.#handle = handle;
    }

    static {
      for (let index = 0; index < names.length; index++) {
        Object.defineProperty(this.prototype, names[index], {
          __proto__: null,
          configurable: true,
          get(this: Stats) {
            return this.#handle.stat(index);
          },
        });
      }
    }

    #snapshot(into: Record<string, unknown>, convert: (value: bigint) => unknown) {
      into.connected = !this.#handle.destroyed;
      for (let index = 0; index < names.length; index++) into[names[index]] = convert(this.#handle.stat(index));
      return into;
    }

    get isConnected() {
      return !this.#handle.destroyed;
    }

    toString() {
      return JSONStringify(this.toJSON());
    }

    toJSON() {
      return this.#snapshot({ __proto__: null }, String);
    }

    [Symbol.for("nodejs.util.inspect.custom")](depth: number, options: { depth?: number | null }) {
      if (depth < 0) return this;
      const nested = { __proto__: null, ...options, depth: options.depth == null ? null : options.depth - 1 };
      const { inspect } = require("internal/util/inspect");
      return `${className} ${inspect(this.#snapshot({}, toBigInt), nested)}`;
    }
  }
  return Object.defineProperty(Stats, "name", { __proto__: null, value: className });
}

const endpointStats = [
  "createdAt",
  "destroyedAt",
  "bytesReceived",
  "bytesSent",
  "packetsReceived",
  "packetsSent",
  "serverSessions",
  "clientSessions",
  "serverBusyCount",
  "serverRejectedCount",
  "serverRefusedCount",
];

const sessionStats = [
  "createdAt",
  "destroyedAt",
  "closingAt",
  "handshakeCompletedAt",
  "bytesReceived",
  "bytesSent",
  "messagesReceived",
  "messagesSent",
  "retransmitCount",
];

export default {
  DTLSEndpointStats: createStatsClass("DTLSEndpointStats", endpointStats),
  DTLSSessionStats: createStatsClass("DTLSSessionStats", sessionStats),
};
