// What packages ask of the process and its standard streams while they initialize.
// Spelled, without the system library: \b(hasColors|getColorDepth|getWindowSize|stdin|createRequire|isMaster|isPrimary|isWorker)\b|process\.(send|channel)\b|cluster\d*\.worker\b

// Only a terminal has these.
for (const stream of [HOST.process.stdout, HOST.process.stderr])
  for (const key of ["hasColors", "getColorDepth", "getWindowSize"]) {
    const get = () => (stream.isTTY || engineLeads ? hostOnly(engine("get", stream, key)) : undefined);
    if (__mixed && !__spells(new RegExp(`${key}(?: = |")`)))
      Object.defineProperty(stream, key, { get, configurable: true });
  }
if (!__spells(/\bstdin\b(?!\??\.(isTTY|fd)\b(?! = )| &&)/))
  HOST.process.stdin = __host({
    get fd() {
      return (noteStream(), 0);
    },
    get isTTY() {
      return (noteStream(), $c_sys_is_terminal(0) || undefined);
    },
  });
for (const key of __spells(/process\.(send|channel) = /) || !__mixed ? [] : ["send", "channel"])
  addMembers("process", {
    get [key]() {
      const mayHaveParent = ($runtimeOnly(), engineLeads || process.env.NODE_CHANNEL_FD !== undefined);
      return mayHaveParent ? hostOnly(engine("get", process, key)) : undefined;
    },
  });

const mayBeWorker = () => ($runtimeOnly(), engineLeads || process.env.NODE_UNIQUE_ID !== undefined);
for (const key of ["isMaster", "isPrimary", "isWorker"])
  addMembers("node:cluster", {
    get [key]() {
      return mayBeWorker() ? !!engine("get", this, key) : key !== "isWorker";
    },
  });
let [hasGivenWorker, givenWorker] = [false];
Object.defineProperty((HOST["node:cluster"] ??= {}), "worker", {
  get() {
    if (hasGivenWorker || !mayBeWorker()) return givenWorker;
    return __mixed ? hostOnly(engine("get", this, "worker")) : $c_sys_trap("being a worker of node:cluster");
  },
  set(worker) {
    [hasGivenWorker, givenWorker] = [true, worker];
  },
  configurable: true,
});

// Bundles call it whether or not they use the result.
if (__mixed)
  HOST["node:module.createRequire"] = function createRequire(path) {
    if (typeof path !== "string" || !(path.startsWith("/") || path.startsWith("file:///")) || usesMoreOfRequire)
      return ($runtimeOnly(), hostOnly(forward(createRequire, undefined, path)));
    let made;
    const real = () => ($runtimeOnly(), (made ??= hostOnly(forward(createRequire, undefined, path))));
    const require = name => {
      "use generic";
      return knownBuiltin(name) ?? real()(name);
    };
    return Object.assign(require, { resolve: (...args) => real().resolve(...args) });
  };
const usesMoreOfRequire = __spells(/\.(cache|extensions|main|paths)\b(?<=([rR]eq|resolve|\)).{0,16})/);
const knownBuiltin = name => builtinModule(name);
__native(knownBuiltin, name => {
  "use generic";
  return $fold(builtinModule, name);
});
