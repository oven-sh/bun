/** Makes members of a module that get their values when they are first read. */
function $lazyMembers(exports, keys, valueOf) {
  for (const key of keys) {
    function set(value) {
      Reflect.defineProperty(this, key, {
        __proto__: null,
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      return value;
    }
    Object.defineProperty(exports, key, { __proto__: null, get: () => set.call(exports, valueOf(key)), set });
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
/** By its path, each object that the engine has too, and its original members. See MIRRORED in engine.js. */
var $mirrored;
function $mirror(o, path, keys) {
  ($mirrored ??= { __proto__: null })[path] = [o, $prelude.mirror(o, path, keys)];
}
/** What the engine's code has put in the place of the global function, if compiled code takes that for a constant. */
var $otherFetch;
function $takeMirrored(path, key, value) {
  if (path === "globalThis") return void ($otherFetch = value);
  if (path === "defaults") {
    const contexts = $optional("./contexts");
    return void (contexts && (contexts.defaults[key] = key === "ca" ? [...value] : value));
  }
  const [id] = path.split(".");
  // Its named imports keep what it has now.
  $prelude.knownModule(id);
  if (id === "net") $optional("node:net");
  if (id === "tls") $optional("node:tls");
  if (id === "dns") $optional("node:dns");
  if (id === "http") $optional("node:http");
  if (id === "https") $optional("node:https");
  if (id === "_http_agent") $optional("node/_http_agent");
  if (!$mirrored?.[path]) return;
  const [o, first] = $mirrored[path];
  if (key === "createSecureContext" && typeof value === "function" && $prelude.isHost(value)) {
    Reflect.set(o, key, $optional("./tls").withOwnContexts(value, o.SecureContext));
    $prelude.setLater(path, key, value);
  } else if (value !== undefined) Reflect.set(o, key, value);
  else first ? Reflect.set(o, key, first[key]) : Reflect.deleteProperty(o, key);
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
function $isInModuleGraph() {
  return !!$optional("./module-graphs")?.isInside();
}
/** Frameworks put the prototypes of a module under each request, so they have to see the classes that their servers use. */
function $classOfServers(key, Ours) {
  if (!(key.startsWith("node:http.") ? $leavesHttpClasses() : $leavesTlsServers())) return $standsFor(Ours, key);
  const [Real, test] = [$inEngine(key), Function.prototype[Symbol.hasInstance]];
  function value(o) {
    return test.call(this, o) || (this === Real && o instanceof Ours);
  }
  return Object.defineProperty(Real, Symbol.hasInstance, { __proto__: null, value, configurable: true });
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
