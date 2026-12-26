// The contexts of TLS, and the defaults that node:tls can change.

/** In the order of tlsContext. */
const LISTS = ["ca", "key", "cert", "crl"];
const FILES = ["keyFile", "certFile", "caFile", "dhParamsFile"];
const TEXTS = ["passphrase", "ciphers", "sigalgs", "ecdhCurve", ...FILES];
// prettier-ignore
const NUMBERS = ["secureOptions", "minVersion", "maxVersion", "sessionTimeout", "clientRenegotiationLimit", "clientRenegotiationWindow"];
const FLAGS = ["allowPartialTrustChain", "lowMemoryMode"];
/** With their defaults. */
const DEMANDS = Object.entries({ requestCert: false, rejectUnauthorized: true });
const VERSIONS = { __proto__: null, "TLSv1": 0x301, "TLSv1.1": 0x302, "TLSv1.2": 0x303, "TLSv1.3": 0x304 };
const MAX_RECENT = 8;

const defaults = ($tlsDefaults = { __proto__: null, ca: undefined, ciphers: undefined });
function withDefaults(earlier, f) {
  const present = { ...defaults };
  try {
    return (Object.assign(defaults, earlier), f());
  } finally {
    Object.assign(defaults, present);
  }
}
/** Native code cannot see the bytes of a DataView, or of an object of the engine. */
function ownBytes(x) {
  if ($prelude.isPlainBytes(x)) return x;
  if (x instanceof Uint8Array) {
    if ($prelude.isHost(x)) return Buffer.concat([x]);
    // Framing goes by the real length.
    return !$prelude.tellsItsLength(x) ? new Uint8Array(x) : ($mayShare() && $steadyBytes(x)) || x;
  }
  return ownBytes(ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x));
}
function textOfItem(x) {
  if (typeof x === "string") return x;
  if (ArrayBuffer.isView(x) || x instanceof ArrayBuffer) return Buffer.concat([ownBytes(x)]).toString("latin1");
  if (!$inheritsBlob(x)) return;
  const part = $hasBlobBrand?.(x) ? require("./blobs").storedPartOf(x) : require("./enginebodies").partOfBlob(x);
  // As in Bun, all of the file counts, even for a slice.
  const file = part?.range?.store.target;
  if (file !== undefined) return require("node:fs").readFileSync(file, "latin1") || undefined;
}
function settingsOf(options, mayServe) {
  const out = [];
  const hasDefaultCA = options.ca == null && options.caFile == null;
  for (const name of LISTS) {
    const given = options[name];
    const list = given == null ? undefined : (Array.isArray(given) ? [...given] : [given]).map(textOfItem);
    if (list?.includes(undefined)) return;
    out.push(name === "ca" ? (hasDefaultCA ? defaults.ca : list) : list?.length ? list : undefined);
  }
  for (const name of TEXTS) {
    let text = options[name] ?? defaults[name];
    if (name === "passphrase" && typeof text === "string") [text] = text.split("\0", 1);
    if (text !== undefined && (typeof text !== "string" || text.includes("\0"))) return;
    out.push(name === "ecdhCurve" && text === "auto" ? undefined : text);
  }
  for (const name of NUMBERS) {
    const [given, isVersion] = [options[name], name.endsWith("Version")];
    if (given === null && name === "secureOptions") return;
    const isName = typeof given === "string" && isVersion;
    const number = isName ? VERSIONS[given] : typeof given === "bigint" ? Number(given) : (given ?? 0);
    if (typeof number !== "number" || number >>> 0 !== number || (isVersion && number >= 2 ** 31)) return;
    // An empty list of ciphers for TLS 1.2 would leave the built-in one in effect.
    const hasNoCiphers = name === "minVersion" && options.ciphers == null && defaults.ciphers === "";
    out.push(hasNoCiphers ? Math.max(number, VERSIONS["TLSv1.3"]) : number);
  }
  for (const name of FLAGS) {
    const { [name]: flag = false } = options;
    if (typeof flag !== "boolean") return;
    out.push(flag);
  }
  for (const [name, usual] of DEMANDS)
    if (typeof out[out.push(mayServe ? (options[name] ?? usual) : usual) - 1] !== "boolean") return;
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
/** It changes with the files that they name. Empty without any, and undefined if one is missing. */
function stampOf(settings) {
  let stamp = "";
  for (const name of FILES) {
    const path = settings[NAMES.indexOf(name)];
    if (!path) continue;
    const reply = $sys.fileCall("stat", path, "", true);
    if (reply.pop()) return;
    // The device, the inode, the size and the time of the last change.
    stamp += `${[0, 1, 7, 14, 15].map(n => reply[n])};`;
  }
  return stamp;
}
const releaser = id => () => $sys.tlsFreeContext(id);

/** Most are made once for each connection. */
const recent = [];
/**
 * For Bun's "tls" options. The same ones give the same object. Undefined if the engine has to say what is wrong with them.
 * Only with "mayServe" does it heed what they demand of a client. "inUse" lists more that will do. A private one is otherwise new.
 */
function contextFor(options, isPrivate, mayServe, inUse) {
  const settings = settingsOf($optionsIn(options), mayServe);
  if (!settings) return;
  const count = LISTS.length + TEXTS.length;
  const stamp = stampOf(settings);
  // A file may change faster than its time does, but the connections of fetch are only reused with their context.
  const isReusable = stamp === "" || (!!stamp && !mayServe);
  const fits = other => other?.stamp === stamp && isSame(other.settings, settings);
  const known = isReusable && ((!isPrivate && recent.find(fits)) || inUse?.()?.find(fits));
  if (known) return known;
  // A list of authorities takes most of the time.
  const model =
    !isPrivate &&
    onlyTrusts(settings) &&
    recent.find(other => onlyTrusts(other.settings) && isSame(other.settings[0], settings[0]));
  const texts = settings.slice(0, count).map((x, n) => joined(model && !n ? [] : x));
  const id = $sys.tlsContext(...texts, new Int32Array(settings.slice(count)));
  if (!id) return;
  if (model) $sys.tlsShareAuthorities(model.id, id);
  const context = {
    id,
    settings,
    stamp,
    interned: undefined,
    sessions: undefined,
    token: $prelude.whenUnused(releaser(id)),
  };
  if (!isPrivate && isReusable && recent.unshift(context) > MAX_RECENT) recent.pop();
  return context;
}

/** The options of a context as they were, without what it has taken from the defaults. */
function snapshotOf({ settings }, { ciphers, minVersion }) {
  const options = { __proto__: null };
  NAMES.forEach((name, n) => (options[name] = settings[n]));
  for (const name of FILES)
    if (options[name] && options[name][0] !== "/") options[name] = `${process.cwd()}/${options[name]}`;
  return { __proto__: null, ...options, ca: settings.at(-1) ? undefined : options.ca, ciphers, minVersion };
}
/** Whether the defaults that it has taken still hold. */
const isCurrent = ({ settings }, snapshot) => isSame(settings, settingsOf(snapshot));

module.exports = {
  VERSIONS,
  NAMES,
  FILES,
  contextFor,
  defaults,
  withDefaults,
  isCurrent,
  snapshotOf,
  ownBytes,
  settingsOf,
  stampOf,
  textOfItem,
};
