import { checkpoint, log } from "../system/common.js";

function outcome(f) {
  try {
    return JSON.stringify(f());
  } catch (error) {
    return `${error} ${error.code}`;
  }
}
const described = bytes => [bytes.constructor.name, bytes.buffer.byteLength, bytes.join()];
const long = "0a".repeat(40);
const texts = [
  ..."|a|AQ|AQ=|AQ==|AR==|AQI|AQID|AQ ID|AQID |+/+/|-_-_|AQ==AQ==|AQID!|AQIDŁQID|MjYyZg===|cafeD00D|01zz".split("|"),
  ...[long, long + "!!" + long, undefined, 1, Object("00")],
];
const settings = [
  ...[undefined, null, 1, "base64", {}, () => {}, { omitPadding: 1 }, { alphabet: "base64url", omitPadding: true }],
  ...["base64url", "other", null, Object("base64")].map(alphabet => ({ alphabet })),
  ...["loose", "strict", "stop-before-partial", "toString", null].map(lastChunkHandling => ({ lastChunkHandling })),
];
const written = f =>
  [0, 1, 2, 3, 5, 100].map(length => {
    const bytes = new Uint8Array(length + 2).fill(9);
    return outcome(() => f(bytes.subarray(1, -1))) + bytes.toHex();
  });
for (const text of texts) {
  log(outcome(() => described(Uint8Array.fromHex(text))) + written(bytes => bytes.setFromHex(text)));
  for (const options of settings) {
    log(outcome(() => described(Uint8Array.fromBase64(text, options))));
    log(written(bytes => bytes.setFromBase64(text, options)).join());
  }
}
checkpoint();

const { setFromBase64, setFromHex, toBase64, toHex } = Uint8Array.prototype;
const uses = [
  (self, options) => setFromBase64.call(self, "AQID", options),
  (self, options) => toBase64.call(self, options),
  (self, options) => Uint8Array.fromBase64.call(self, "AQ ID", options),
  self => setFromHex.call(self, "1"),
  self => toHex.call(self),
];
const detached = new Uint8Array(3);
detached.buffer.transfer();
const others = [undefined, {}, [], new Uint8ClampedArray(3), Uint8Array.prototype, new Proxy(new Uint8Array(3), {})];
for (const self of [new Uint8Array(0), Uint8Array.of(251, 255), Buffer.alloc(4, 255), detached, ...others])
  for (const options of settings) log(uses.map(use => outcome(() => use(self, options))).join());

// The options are read once, in order, and before the bytes.
for (const use of uses)
  for (const detaches of [false, true]) {
    const [self, keys] = [new Uint8Array(3), []];
    const get = (_, key) => void (keys.push(key) === 2 && detaches && self.buffer.transfer());
    log(outcome(() => use(self, new Proxy({}, { get }))) + keys);
  }

// What core-js tries out.
function decodeIntoResizable() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    return new Uint8Array(buffer).setFromHex("cafed00d");
  } catch (error) {
    return error.name;
  }
}
log(decodeIntoResizable());
for (const key of ["allKeyed", "allSettledKeyed"]) log(Promise[key].name, Promise[key].length, `${Promise[key]}`);
log([() => URL.canParse(), () => URL.parse()].map(outcome));

const bytes = new Uint8Array(6).fill(9);
for (const text of ["AQ==", "AgM=", "BAUG", "BwgJCg=="]) log(bytes.subarray(1, 5).setFromBase64(text), [...bytes]);
for (const text of ["01", "0a0b0c0d"]) log(bytes.subarray(1, 5).setFromHex(text), [...bytes]);
Object.getPrototypeOf(Uint8Array.prototype).set = Buffer.from = () => log("replaced");
log(Object.defineProperty(bytes, "length", { value: 1 }).setFromBase64("AQID"), bytes[2]);
