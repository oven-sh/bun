/** A module may first be used inside a Bun.ModuleGraph, which must not own what it makes for everyone. */
function $newForAll(C, options) {
  return $prelude.outsideContexts(() => new C(options));
}
/** Makes members of a module that get their values when they are first read. */
function $lazyMembers(exports, keys, valueOf) {
  for (const key of keys) {
    // It has the value if the module has been sealed, so that the accessor stays.
    let kept;
    function set(value) {
      if (this === exports && !Object.isFrozen(exports)) kept = { value };
      Reflect.defineProperty(this, key, {
        __proto__: null,
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      return value;
    }
    const get = $prelude.makerOfMember(() => set.call(exports, (kept ??= { value: valueOf(key) }).value));
    Object.defineProperty(exports, key, { __proto__: null, get, set });
  }
}
/** Its servers are the engine's, which has the channel to the primary. */
function $isClusterWorker() {
  return !!($sys.startupVariable("NODE_UNIQUE_ID") || process.env.NODE_UNIQUE_ID);
}
/** They take their proxies when their modules are imported, and the program may remove the variables before it uses those. */
function $makeGlobalAgents() {
  for (const id of "http https".split(" ")) {
    const proxy = $sys.startupVariable(id + "_proxy") || $sys.startupVariable(id.toUpperCase() + "_PROXY");
    if (proxy && $prelude.isImported(id)) $prelude.knownModule(id)?.globalAgent;
  }
}
/** Those of contexts.js, once that is loaded. */
var $tlsDefaults;
/** The last of the objects of MIRRORED in protocol.js that have been loaded. Each has the one before. */
var $mirrored;
/** Which of those the engine may have: "sockets" or "all". The others stay ordinary objects, which are faster. */
var $wantedMirrors;
/** The exports of mirrors.js. */
var $mirrors;
/** By path, the library's prototypes that may have hooks and are not in MIRRORED. Its modules may export the engine's classes instead. */
var $hooked;
function $noteHooked(name, C) {
  ($hooked ??= { __proto__: null })[name + ".prototype"] = C.prototype;
  $accept(name, C.prototype);
  $mirrors?.forgetHooks(true);
}
function $mirror(path, o, keys, first, load) {
  if (keys.includes(",emit")) first.emit = o.emit;
  $mirrored = { path, o, keys, first, load, copy: undefined, earlier: $mirrored };
  if ($wantedMirrors) $startMirrors($wantedMirrors, true);
}
/** The members that such an object began with. */
function $firstMembers(path) {
  for (let it = $mirrored; ; it = it.earlier) if (it.path === path) return it.first;
}
function $startMirrors(wanted, isNew) {
  $wantedMirrors = wanted;
  for (let it = $mirrored; it; it = it.earlier)
    if (wanted === "all" || it.path === "http2" || !it.path.includes("http"))
      ($mirrors ??= it.load()).follow(it, isNew);
}
/** The last of the prototypes that acceptInstances in engine.js asks about. Each has the one before. */
var $accepted;
function $accept(module, prototype) {
  $accepted = { module, prototype, earlier: $accepted };
  if (module.includes(".")) $prelude.awaitInstance(module, prototype);
}
function $isAccepted(module, prototype) {
  for (let it = $accepted; it; it = it.earlier) if (it.module === module) return it.prototype === prototype;
  return false;
}
/** Whether an object is of a subclass of the engine's version of a class, and need not be the engine's itself. */
function $extendsOtherVersion(o, key) {
  while ($isObject(o) && !$prelude.isHost(o)) o = Object.getPrototypeOf(o);
  return $isObject(o) && (o === $inEngine(key).prototype || $prelude.engine("instanceof", o, $inEngine(key)));
}
/** For each NodeEntryObserver of the engine that observes something, the one that passes on the library's entries. */
var $entryFollowers;
function $followObserver(listener, add) {
  const follower =
    ($entryFollowers ??= new Map()).get(listener) ?? new (require("internal/shared").NodeEntryObserver)();
  const types = [...listener.types];
  if (!types.length) return ($entryFollowers.delete(listener), follower.disconnect());
  follower.bufferEntry = ({ name, entryType, startTime, duration, detail }) =>
    void (types.includes(entryType) && add(name, entryType, startTime, duration, detail));
  ($entryFollowers.set(listener, follower), follower.observe(types));
}
/** Whether the engine goes by what it has last been told of the hooks here. Undefined until it has asked. */
var $areHooksCompared;
function $takeMirrored(path, key, d) {
  if (path === "start") return $startMirrors(key);
  if (path === "channels") return void $optional("./followers");
  if (path === "files") return void $optional("./served-files");
  if (path === "input")
    return !d.socket.connecting && !d.socket.destroyed && $sys.socketHasInput(d.socket._handle?.fd ?? -1);
  if (path === "observer") return $followObserver(d.value, d.add);
  if (path === "methods") return $mirrors.METHODS;
  if (path === "hook") return $mirrors.isHook(key, d.value);
  if (path === "hooks") return (($areHooksCompared = true), $mirrors?.hooksAt(key));
  if (path === "compares") return !!$optional("./identity") && !!$mirrors;
  if (d && "prototype" in d) return $isAccepted(path, d.prototype);
  if (d && "receiver" in d) return $mirrors?.ownMethodFor(path, key, d.receiver) ?? false;
  if (d && "instance" in d) return $mirrors.isOwnOrInherits(path, d.instance);
  // A program may only have "fetch".
  if (d && "setting" in d) {
    const defaults = () => $optional("./contexts")?.defaults ?? {};
    if (key === "setDefaultCACertificates") return void (defaults().ca = [...d.setting]);
    if (key === "DEFAULT_CIPHERS") return void (defaults().ciphers = d.setting);
    if (key === "maxHeaderSize") return void $optional("./http")?.takeHeaderSize();
    if (key === "setDefaultResultOrder") return void $optional("internal/dns")?.setDefaultResultOrder(d.setting);
  }
  const [id] = path.split(".");
  // Its named imports keep what it has now.
  $prelude.knownModule(id);
  if (id === "net") $optional("node:net");
  if (id === "tls") $optional("node:tls");
  if (id === "dns") $optional("node:dns");
  if (id === "dns/promises") $optional("node:dns/promises");
  if (id === "http") $optional("node:http");
  if (id === "https") $optional("node:https");
  if (id === "_http_agent") $optional("node/_http_agent");
  return $mirrors?.take(path, key, d);
}
/** Bun's modules listen through "Bun.listen" and "Bun.serve", and so call what has replaced those. The library's do not. */
function $checkListening(module, key) {
  const f = $prelude.hooks[key];
  if (typeof f !== "function" || $prelude.isOfLibrary(f)) return;
  $prelude.hooks[key] = undefined;
  const isHost = $prelude.isHost(f);
  if (isHost && !$prelude.engine("isHook", "value", f)) return;
  // Sentry puts a proxy there to wrap "fetch" and "routes", which node:http does not pass.
  const mayBeSentry = key === "Bun.serve" && "__SENTRY__" in globalThis;
  if (mayBeSentry && (isHost ? $prelude.engine("isProxy", f) : $prelude.partsOfProxy(f))) return;
  if (process.env.NODE_NO_WARNINGS === "1" || $prelude.hooks.isQuiet()) return;
  $prelude.printError(
    `warn: the statically compiled servers of ${module} do not call what has replaced ${key}. Build with "--without system" to make it apply\n`,
  );
}
/** See sharing.js. */
function $sharesObjects() {
  return !!$optional("./sharing");
}
function $leavesTlsServers() {
  return $isClusterWorker() || $sharesObjects();
}
/** The first call decides. */
function $leavesHttpClasses(makesPlainServer = false) {
  const sharing = $optional("./sharing");
  return $isClusterWorker() || (!!sharing && !(sharing.ownsHttpClasses ??= makesPlainServer));
}
/** Frameworks put the prototypes of a module under each request, so they have to see the classes that their servers use. */
function $classOfServers(key, Ours) {
  if (!(key.startsWith("node:http.") ? $leavesHttpClasses() : $leavesTlsServers())) return $standsFor(Ours, key);
  const Real = $inEngine(key);
  // Other code may have given it one.
  const test = (Object.hasOwn(Real, Symbol.hasInstance) ? Real : Function.prototype)[Symbol.hasInstance];
  function value(o) {
    return test.call(this, o) || (this === Real && o instanceof Ours);
  }
  // Other code may have frozen it.
  return (Reflect.defineProperty(Real, Symbol.hasInstance, { __proto__: null, value, configurable: true }), Real);
}
/** What a constructor returns for arguments that only the engine's takes. The members of subclasses are copied. */
function $madeByEngine(key, args, target, Ours) {
  const made = new ($inEngine(key))(...args);
  for (let o = target?.prototype; o && o !== Ours.prototype; o = Object.getPrototypeOf(o))
    for (const name of Reflect.ownKeys(o))
      if (!Object.hasOwn(made, name))
        Object.defineProperty(made, name, { __proto__: null, ...Object.getOwnPropertyDescriptor(o, name) });
  return made;
}
/** Gives a prototype the order and the attributes of those that Bun generates for a class without a constructor. */
function $likeNativeClass({ prototype, name }, ...hidden) {
  delete prototype.constructor;
  for (const key of Object.getOwnPropertyNames(prototype).sort((a, b) =>
    a.toLowerCase() < b.toLowerCase() ? -1 : 1,
  )) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    delete prototype[key];
    Object.defineProperty(prototype, key, { ...descriptor, enumerable: !hidden.includes(key), configurable: false });
  }
  Object.defineProperty(prototype, Symbol.toStringTag, { value: name, configurable: true });
}
/** An error that native code makes for a handler, with nothing of the program below it, has no stack. */
function $withoutStack(error) {
  return (error.line === undefined && delete error.stack, error);
}
/** Keeps the fields of a class that stands for a native one out of logs and JSON. They also have cycles. */
function $hidesFields({ prototype }, name) {
  const members = { toJSON: () => ({}), [Symbol.for("nodejs.util.inspect.custom")]: () => name + " {}" };
  for (const key of Reflect.ownKeys(members)) Object.defineProperty(prototype, key, { value: members[key] });
}
/** Once node:tls is loaded: whether it is a native SecureContext or the object around one. They print as any object does. */
var $isSecureContext;
/** Unlike a view, this needs no ArrayBuffer for the bytes. */
function $copyOfRange(bytes, from, to) {
  return $prelude.copyOfRange(bytes, from, to);
}
function $isPlainBytes(x) {
  return $prelude.isPlainBytes(x);
}
