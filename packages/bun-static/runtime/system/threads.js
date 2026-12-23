// What a program with static workers has in place of the usual globals and members: a key here replaces the one without "threads:".
// If its process cannot have such workers after all, it gets the engine's.
// Spelled: __system_runWorker\(

const Role = { NONE: 0, MAIN: 1, WORKER: 2 };
const role = $sys.threadRole();
const isWorker = role === Role.WORKER;

/** Bun only completes MessagePort when that module is loaded. */
function ports() {
  return (require("node/worker_threads"), require("./threadPorts"));
}

$provideLazily("threads:Worker", () => (role ? require("./workers").Worker : $inEngine("Worker")));
$provideLazily("threads:MessagePort", () => (role ? ports().MessagePort : $inEngine("MessagePort")));
$provideLazily("threads:MessageChannel", () => (role ? ports().MessageChannel : $inEngine("MessageChannel")));
$provideLazily("threads:BroadcastChannel", () =>
  role ? require("./threadPorts").BroadcastChannel : $inEngine("BroadcastChannel"),
);
$provideLazily("threads:node:worker_threads", () =>
  role ? require("node/worker_threads") : $prelude.engine("module", "node:worker_threads"),
);
$provide("threads:Bun.isMainThread", !isWorker);
$provideLazily("threads:Bun.main", () => (isWorker ? require("./inWorker").setup.script.path : import.meta.path));

// The global scope

function ofScope(name) {
  if (isWorker) return require("./inWorker").scope[name];
  return $optional("./listeners") ? $provided(name) : $inEngine(name);
}

const getHandler = name => () => (isWorker ? require("./inWorker").target[name] : $inEngine(name));
const setHandler = name => f =>
  isWorker ? (require("./inWorker").target[name] = f) : $prelude.engine("set", globalThis, name, f);

$provideLazily("threads:addEventListener", () => ofScope("addEventListener"));
$provideLazily("threads:removeEventListener", () => ofScope("removeEventListener"));
$provideLazily("threads:dispatchEvent", () => ofScope("dispatchEvent"));
$provideLazily("threads:postMessage", () => (isWorker ? ofScope("postMessage") : function postMessage(message) {}));
$provideAccessor("threads:onmessage", getHandler("onmessage"), setHandler("onmessage"));
$provideAccessor("threads:onerror", getHandler("onerror"), setHandler("onerror"));

// For src/js/node/worker_threads.ts

$provideLazily("Worker.bind.ts:postMessageToParent", () => ofScope("postMessage"));
$provideLazily("Worker.bind.ts:binding", () => {
  const { MessagePort, MessageChannel, BroadcastChannel, stateOf, receiveMessageOnPort } = require("./threadPorts");
  const { markAsUntransferable, isMarkedAsUntransferable } = require("./parcels");
  const { Worker, shared } = require("./workers");
  const thread = isWorker ? require("./inWorker") : undefined;
  const [data, environmentData = new Map()] = thread?.takeData() ?? [null];
  return [
    ...[data, thread?.setup.id ?? 0, receiveMessageOnPort, (shared.environmentData = environmentData)],
    ...[thread?.setup.name ?? "", port => !!stateOf(port)?.isActive],
    ...[markAsUntransferable, isMarkedAsUntransferable, require("./cloning").markAsUncloneable],
    ...[thread?.afterScript, !!thread?.setup.isOfNode, thread?.setParentPort, thread?.setStdioPorts],
    ...[MessagePort, MessageChannel, BroadcastChannel, Worker],
  ];
});

/** Before anything of the program's. */
function start() {
  if (isWorker) require("./inWorker").start();
}

/** By their names. Each has the number of its module, which is 0 for the entry, and its path. */
const scripts = new Map();

/** Comes before the program's first statement. It only returns if this thread is to run those. */
function runWorker(table, loader) {
  for (const [module, path, ...names] of table)
    for (const name of [path, ...names]) scripts.set(name, { module, path });
  if (isWorker) require("./inWorker").run(loader);
}

const parcels = () => require("./parcels");
const sharedBuffers = () => require("./sharedBuffers");

module.exports = { start, scripts, runWorker, parcels, sharedBuffers };
$hasThreads = role !== Role.NONE;
