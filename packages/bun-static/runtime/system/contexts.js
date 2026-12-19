// The contexts of TLS clients, and the defaults that node:tls can change.

/** In the order of tlsContext. */
const LISTS = ["ca", "key", "cert", "crl"];
const TEXTS = ["passphrase", "ciphers", "sigalgs", "ecdhCurve", "keyFile", "certFile", "caFile", "dhParamsFile"];
// prettier-ignore
const NUMBERS = ["secureOptions", "minVersion", "maxVersion", "sessionTimeout", "clientRenegotiationLimit", "clientRenegotiationWindow"];
const FLAGS = ["allowPartialTrustChain", "lowMemoryMode"];
const VERSIONS = { __proto__: null, "TLSv1": 0x301, "TLSv1.1": 0x302, "TLSv1.2": 0x303, "TLSv1.3": 0x304 };
const MAX_RECENT = 8;

const defaults = { __proto__: null, ca: undefined, ciphers: undefined };
/** Native code cannot see the bytes of a DataView, or of an object of the engine. */
function ownBytes(x) {
  if (x instanceof Uint8Array) return $prelude.isHost(x) ? Buffer.concat([x]) : x;
  return ownBytes(ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x));
}
function textOfItem(x) {
  if (typeof x === "string") return x;
  if (ArrayBuffer.isView(x) || x instanceof ArrayBuffer) return Buffer.concat([ownBytes(x)]).toString("latin1");
  if (x instanceof Blob && !(x instanceof File) && x.name) return require("node:fs").readFileSync(x.name, "latin1");
}
function settingsOf(options) {
  const out = [];
  const hasDefaultCA = options.ca == null && options.caFile == null;
  for (const name of LISTS) {
    const given = options[name];
    const list = given == null ? undefined : (Array.isArray(given) ? [...given] : [given]).map(textOfItem);
    if (list?.includes(undefined)) return;
    out.push(name === "ca" ? (hasDefaultCA ? defaults.ca : list) : list?.length ? list : undefined);
  }
  for (const name of TEXTS) {
    const text = options[name] ?? defaults[name];
    if (text !== undefined && (typeof text !== "string" || text.includes("\0"))) return;
    out.push(name === "ecdhCurve" && text === "auto" ? undefined : text);
  }
  for (const name of NUMBERS) {
    const given = options[name] ?? 0;
    const number = typeof given === "string" && name.endsWith("Version") ? VERSIONS[given] : given;
    if (typeof number !== "number" || number >>> 0 !== number) return;
    out.push(number);
  }
  for (const name of FLAGS) if (typeof out[out.push(options[name] ?? false) - 1] !== "boolean") return;
  return (out.push(hasDefaultCA && !!defaults.ca), out);
}
const isSame = (a, b) =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, n) => isSame(x, b[n])));
const joined = x => (Array.isArray(x) ? [...x.map(item => item.split("\0", 1)[0]), ""].join("\0") : x);
const NAMES = [...LISTS, ...TEXTS, ...NUMBERS, ...FLAGS];
/** These read or change the store of certificates while the context is made. */
const OF_STORE = ["key", "cert", "crl", "passphrase", "keyFile", "certFile", "caFile", "allowPartialTrustChain"];
const onlyTrusts = settings =>
  settings[0] && OF_STORE.every(name => (settings[NAMES.indexOf(name)] ?? false) === false);
const releaser = id => () => $sys.tlsFreeContext(id);

/** Most are made once for each connection. */
const recent = [];
/** For Bun's "tls" options. The same ones give the same object. Undefined if the engine has to say what is wrong with them. */
function contextFor(options, isPrivate) {
  const settings = settingsOf($optionsIn(options));
  if (!settings) return;
  const known = !isPrivate && recent.find(other => isSame(other.settings, settings));
  if (known) return known;
  const count = LISTS.length + TEXTS.length;
  // A list of authorities takes most of the time.
  const model =
    !isPrivate &&
    onlyTrusts(settings) &&
    recent.find(other => onlyTrusts(other.settings) && isSame(other.settings[0], settings[0]));
  const texts = settings.slice(0, count).map((x, n) => joined(model && !n ? [] : x));
  const id = $sys.tlsContext(...texts, new Int32Array(settings.slice(count)));
  if (!id) return;
  if (model) $sys.tlsShareAuthorities(model.id, id);
  const context = { id, settings, token: $prelude.whenUnused(releaser(id)) };
  // A file may change.
  const hasFiles = settings.slice(count - 4, count).some(Boolean);
  if (!isPrivate && !hasFiles && recent.unshift(context) > MAX_RECENT) recent.pop();
  return context;
}

module.exports = { VERSIONS, contextFor, defaults, ownBytes };
