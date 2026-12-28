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
const loosen = (path, key, d) =>
  path.endsWith(".prototype") && key !== "blockList" && d?.writable === false && (d.writable = true);
function tell(it, key, d) {
  loosen(it.path, key, d);
  const fields = d ? [...Object.entries(d).flat(), "isOriginal", isOriginal(it, key, d)] : [];
  $prelude.engine("mirror", it.path, key, ...fields);
}

/** A replacement of the engine's gives static code such objects. */
function acceptInstances({ path, o, first }) {
  const C = path === "http" ? first.ClientRequest : (path === "https" || path === "_http_agent") && o.Agent;
  if (typeof C === "function" && Object.isExtensible(C) && !Object.hasOwn(C, Symbol.hasInstance))
    $standsFor(C, `node:${path === "https" ? path : "http"}.${path === "http" ? "ClientRequest" : "Agent"}`);
}
function follow(it, isNew) {
  if (followed[it.path]) return;
  const { path, o, keys, first } = (followed[it.path] = it);
  acceptInstances(it);
  if (path.endsWith("globalAgent")) $prelude.engine("shareProxy", path, isNew, !!o.options?.proxyEnv, () => o);
  $prelude.mirror(o, path);
  for (const key of keys ? keys.split(",") : new Set([...Object.keys(first), ...Object.getOwnPropertyNames(o)])) {
    const d = Reflect.getOwnPropertyDescriptor(o, key);
    const had = Object.hasOwn(first, key);
    const isSame = d ? had && d.writable && Object.is(d.value, first[key]) : !had || o[key] === first[key];
    if (!isSame) tell(it, key, ownMember(o, key));
  }
  forgetHooks(true);
  const hasHooks = (isOfClients(path) || path.startsWith("net") || path === "tls") && hooksOf(o).length;
  if (hasHooks || (isOfClients(path) && $optional("./identity"))) expectRefusals();
}
const isShared = ({ keys }, key) => !keys || `,${keys},`.includes(`,${key},`);
/** It is about to be made, and may leave out fields. */
$prelude.hooks.changeMirrored = (path, key, d) => {
  const it = followed[path];
  it.copy = undefined;
  if (it === following || typeof key !== "string") return;
  if (!isShared(it, key)) return void (isOfClients(path) && changeUnshared(it, key, d?.value));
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
  loosen(path, key, d);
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

// The hooks that are not kept the same. See unsharedHooks in engine.js.

/** Those of Bun. Any other key replaces nothing. */
const METHODS = $data.methodsOfNetwork;
const WRAPS_FUNCTION = /^(bound|deprecated|timerified|runBound|runIntercepted)\b|Callbackified$/;
const isHook = (field, f) =>
  typeof f === "function" &&
  (!$prelude.isOfLibrary(f) || (field === "value" && WRAPS_FUNCTION.test(ownMember(f, "name")?.value)));
/** Those that an object has or inherits, as in ownHooks of engine.js. Each also tells whether it is an own method with a name. */
function hooksOf(start) {
  const hooks = [];
  for (let o = start; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    if (!$prelude.watchForHooks(o)) return [...hooks, ["[[Prototype]]", "", o]];
    const [it, parent] = [Object.values(followed).find(it => it.o === o), Object.getPrototypeOf(o)];
    for (const key of Reflect.ownKeys(o)) {
      const isName = typeof key === "string";
      // Some members of a module are made when they are first looked at.
      if (it && !it.path.includes(".") && !(isName && METHODS.includes(` ${key} `))) continue;
      if (it && isName && isShared(it, key)) continue;
      const d = ownMember(o, key);
      for (const field in d)
        for (const f of !parent && Array.isArray(d[field]) ? d[field] : [d[field]])
          if (isHook(field, f))
            hooks.push([key, field, f, !isName && !!parent && key in parent, o === start && isName && field !== "set"]);
    }
  }
  return hooks;
}
const hookedAt = path => followed[path]?.o ?? $hooked?.[path] ?? followed[path.replace("._events", "")]?.o._events;
function hooksAt(path) {
  // See firstListeners in engine.js.
  const first = path.endsWith("._events") && followed[path.replace("._events", "")]?.first;
  return hookedAt(path) && hooksOf(hookedAt(path)).filter(([key, , f]) => !first || f !== first[key]);
}
function forgetHooks(hasLoaded) {
  if (hasLoaded ? $areHooksCompared === undefined : !$areHooksCompared) return;
  ($prelude.engine("forgetHooks", hasLoaded), ($areHooksCompared = false));
}
const holdsFunction = d => typeof (d?.value ?? d?.get ?? d?.set) === "function";
/** It is about to be made. Without a key, it is a change of the prototype. */
$prelude.hooks.changeHooks = (o, key, d, old) => {
  if (key === undefined || key === "_events" || holdsFunction(d) || holdsFunction(old))
    (forgetHooks(false), expectRefusals());
};
const isOwnOrInherits = (path, o) => o === followed[path]?.o || isOwn(path, o);
/** The engine only gets an object to check if that may miss a hook. */
const hasUnsharedHooks = ofEitherTier =>
  !$prelude.hasAllHooks(ofEitherTier) && $prelude.engine("hasUnsharedHooks", ofEitherTier);
function checkSocket(socket) {
  if (hasUnsharedHooks(false)) $prelude.engine("checkSocket", socket);
}
function checkAgent(agent, request) {
  if (hasUnsharedHooks($prelude.isHost(request))) $prelude.engine("checkAgent", agent, request);
}
function checkRequest(request, socket) {
  if (hasUnsharedHooks(!isOwn("net.Socket.prototype", socket))) $prelude.engine("checkRequest", request, socket);
}
function checkServer(server) {
  const isInstance = name => [hookedAt(name + ".prototype")].some(o => o && isPrototypeOf.call(o, server));
  $prelude.engine(
    "checkServer",
    true,
    ...["net.Server", "tls.Server", "http.Server", "https.Server"].filter(isInstance),
  );
}
const isOfClients = path => path.endsWith("Socket.prototype") || path.endsWith("Request.prototype");
function changeUnshared({ path, o }, key, value) {
  const old = ownMember(o, key)?.value;
  const isOfProgram = typeof old === "function" && !$prelude.isOfLibrary(old) && !$prelude.isHost(old);
  // The engine's code has not seen that one, and so will not call it.
  if (isOfProgram && $prelude.isHost(value) && METHODS.includes(` ${key} `) && key in Object.getPrototypeOf(o))
    $prelude.engine("warnOfLostHook", path, key);
}
let expectsRefusals = false;
const expectRefusals = () => expectsRefusals || ((expectsRefusals = true), $prelude.engine("expectRefusals"));
/** See refusalOfClient in engine.js. */
function checkClient() {
  const refusal = $prelude.engineRunsScripts() && $prelude.engine("refusalOfClient", true);
  if (refusal) throw new Error(refusal);
}

module.exports = {
  follow,
  take,
  toSpread,
  ownMethodFor,
  otherMethodFor,
  isHook,
  hooksAt,
  forgetHooks,
  isOwnOrInherits,
  checkSocket,
  checkAgent,
  checkRequest,
  checkServer,
  checkClient,
  METHODS,
};
