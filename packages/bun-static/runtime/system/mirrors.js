// Keeps the members of MIRRORED in protocol.js the same as the engine's, once that has such objects.

const followed = { __proto__: null };
/** The object that is given a change which the engine's has had. */
let following;
function ownMember(o, key) {
  const d = Reflect.getOwnPropertyDescriptor(o, key);
  return d && { __proto__: null, ...d };
}
const isOriginal = ({ keys, first }, key, d) => !!keys && $isObject(d?.value) && d.value === first[key];
/** The other tier may have yet to load a subclass, which assigns its methods. */
const loosen = (path, d) => path.endsWith(".prototype") && d?.writable === false && (d.writable = true);
function tell(it, key, d) {
  loosen(it.path, d);
  const fields = d ? [...Object.entries(d).flat(), "isOriginal", isOriginal(it, key, d)] : [];
  $prelude.engine("mirror", it.path, key, ...fields);
}

/** A replacement of the engine's gives static code such objects. */
function acceptInstances({ path, o, first }) {
  const C = path === "http" ? first.ClientRequest : (path === "https" || path === "_http_agent") && o.Agent;
  if (typeof C === "function" && Object.isExtensible(C) && !Object.hasOwn(C, Symbol.hasInstance))
    $standsFor(C, `node:${path === "https" ? path : "http"}.${path === "http" ? "ClientRequest" : "Agent"}`);
}
function follow(it) {
  if (followed[it.path]) return;
  const { path, o, keys, first } = (followed[it.path] = it);
  acceptInstances(it);
  $prelude.mirror(o, path);
  for (const key of keys ? keys.split(",") : new Set([...Object.keys(first), ...Object.getOwnPropertyNames(o)])) {
    const d = Reflect.getOwnPropertyDescriptor(o, key);
    const had = Object.hasOwn(first, key);
    const isSame = d ? had && d.writable && Object.is(d.value, first[key]) : !had || o[key] === first[key];
    if (!isSame) tell(it, key, ownMember(o, key));
  }
}
/** It is about to be made, and may leave out fields. */
$prelude.hooks.changeMirrored = (path, key, d) => {
  const it = followed[path];
  it.copy = undefined;
  if (it === following || typeof key !== "string" || (it.keys && !`,${it.keys},`.includes(`,${key},`))) return;
  const sample = { __proto__: null };
  if (Object.hasOwn(it.o, key)) Reflect.defineProperty(sample, key, ownMember(it.o, key));
  d ? Reflect.defineProperty(sample, key, d) : Reflect.deleteProperty(sample, key);
  tell(it, key, ownMember(sample, key));
};
/** Returns whether the program has a version of that object. */
function take(path, key, d) {
  const it = followed[path];
  if (!it) return false;
  const { o, first } = it;
  if (d && "setting" in d) return key.startsWith("set") ? o[key](d.setting) : Reflect.set(o, key, d.setting);
  loosen(path, d);
  // The engine's own modules are better off with its own version.
  if (isOriginal(it, key, d)) tell(it, key, d);
  else if (d?.isOriginal && $isObject(d.value)) d.value = first[key];
  else if (
    path === "tls" &&
    key === "createSecureContext" &&
    typeof d?.value === "function" &&
    $prelude.isHost(d.value)
  )
    d.value = $optional("./tls").withOwnContexts(d.value, o.SecureContext);
  try {
    following = it;
    return (d ? Reflect.defineProperty(o, key, d) : Reflect.deleteProperty(o, key), true);
  } finally {
    following = undefined;
  }
}

/** An ordinary object with the same members is much faster to spread. */
function toSpread(o) {
  const plain = followed["_http_agent.globalAgent.options"];
  const it = plain?.o === o ? plain : followed["https.globalAgent.options"];
  if (!it || it.o !== o) return o;
  return (it.copy ??= Reflect.ownKeys(o).some(key => ownMember(o, key).get) ? o : { __proto__: null, ...o });
}

const { isPrototypeOf } = Object.prototype;
const isOwn = (path, self) => !!followed[path] && isPrototypeOf.call(followed[path].o, self);
const ownMethodFor = (path, key, self) => isOwn(path, self) && followed[path].first[key];
const otherMethodFor = (path, key, self) =>
  followed[path] && !isOwn(path, self) && $prelude.engine("methodFor", path, key, self);

module.exports = { follow, take, toSpread, ownMethodFor, otherMethodFor };
