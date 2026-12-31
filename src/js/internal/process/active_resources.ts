// process.getActiveResourcesInfo(), process._getActiveHandles() and process._getActiveRequests().
const countActiveResources = $bindgen("node_process.bind.ts", "activeResourceCount");
const getWeakMapEntries = $newCppFunction("BunProcess.cpp", "jsFunctionGetWeakMapEntries", 1);

const enum CountedResource {
  FSReqCallback,
  FSReqPromise,
  Timeout,
  Immediate,
}

interface Handle {
  name: string;
  isOpen(owner: any): boolean;
  hasRef: boolean;
  order: number;
}

// Weak, so that no path that closes a handle has to say so.
let handles: WeakMap<object, Handle> | undefined;
let nextHandleOrder = 0;

// `isOpen` must not be a closure over the owner: a heap snapshot lists the values of a WeakMap as roots.
function track(owner: object, name: string, isOpen: Handle["isOpen"] = hasHandle) {
  (handles ??= new WeakMap()).set(owner, { name, isOpen, hasRef: true, order: nextHandleOrder++ });
}

function setHasRef(owner: object, hasRef: boolean) {
  const handle = handles?.get(owner);
  if (handle !== undefined) handle.hasRef = hasRef;
}

function getHandleName(owner: object) {
  return handles?.get(owner)?.name;
}

function hasHandle(owner: { _handle?: unknown }) {
  return owner._handle != null;
}

function activeHandles() {
  const entries: any[] = getWeakMapEntries(handles);
  const active: [object, Handle][] = [];
  for (let i = 0; i < entries.length; i += 2) {
    const handle: Handle = entries[i + 1];
    if (handle.hasRef && handle.isOpen(entries[i])) $arrayPush(active, [entries[i], handle]);
  }
  return active.sort((a, b) => a[1].order - b[1].order);
}

function repeat<T>(list: T[], counted: CountedResource, make: () => T) {
  for (let i = countActiveResources(counted); i > 0; i--) $arrayPush(list, make());
}

class FSReqCallback {}
class FSReqPromise {}

function getActiveRequests() {
  const requests: object[] = [];
  repeat(requests, CountedResource.FSReqCallback, () => new FSReqCallback());
  repeat(requests, CountedResource.FSReqPromise, () => new FSReqPromise());
  return requests;
}

function getActiveHandles() {
  return activeHandles().map(entry => entry[0]);
}

function getActiveResourcesInfo() {
  const names: string[] = [];
  repeat(names, CountedResource.FSReqCallback, () => "FSReqCallback");
  repeat(names, CountedResource.FSReqPromise, () => "FSReqPromise");
  for (const entry of activeHandles()) $arrayPush(names, entry[1].name);
  repeat(names, CountedResource.Timeout, () => "Timeout");
  const immediates =
    countActiveResources(CountedResource.Immediate) - require("internal/handle_wrap").countPendingCloses();
  for (let i = 0; i < immediates; i++) $arrayPush(names, "Immediate");
  return names;
}

export default { track, setHasRef, getHandleName, getActiveRequests, getActiveHandles, getActiveResourcesInfo };
