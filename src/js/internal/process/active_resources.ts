// process.getActiveResourcesInfo(), process._getActiveHandles() and process._getActiveRequests().
const countOf = $bindgen("node_process.bind.ts", "activeResourceCount");
const entriesOf = $newCppFunction("BunProcess.cpp", "jsFunctionEntriesOfWeakMap", 1);

const enum Counted {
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
let opened = 0;

// `isOpen` must not be a closure over the owner: a heap snapshot lists the values of a WeakMap as roots.
function track(owner: object, name: string, isOpen: Handle["isOpen"] = hasHandle) {
  (handles ??= new WeakMap()).set(owner, { name, isOpen, hasRef: true, order: opened++ });
}

function setHasRef(owner: object, hasRef: boolean) {
  const handle = handles?.get(owner);
  if (handle !== undefined) handle.hasRef = hasRef;
}

function nameOf(owner: object) {
  return handles?.get(owner)?.name;
}

function hasHandle(owner: { _handle?: unknown }) {
  return owner._handle != null;
}

function activeHandles() {
  const entries: any[] = entriesOf(handles);
  const active: [object, Handle][] = [];
  for (let i = 0; i < entries.length; i += 2) {
    const handle: Handle = entries[i + 1];
    if (handle.hasRef && handle.isOpen(entries[i])) $arrayPush(active, [entries[i], handle]);
  }
  return active.sort((a, b) => a[1].order - b[1].order);
}

function repeat<T>(list: T[], counted: Counted, make: () => T) {
  for (let i = countOf(counted); i > 0; i--) $arrayPush(list, make());
}

class FSReqCallback {}
class FSReqPromise {}

function getActiveRequests() {
  const requests: object[] = [];
  repeat(requests, Counted.FSReqCallback, () => new FSReqCallback());
  repeat(requests, Counted.FSReqPromise, () => new FSReqPromise());
  return requests;
}

function getActiveHandles() {
  return activeHandles().map(entry => entry[0]);
}

function getActiveResourcesInfo() {
  const names: string[] = [];
  repeat(names, Counted.FSReqCallback, () => "FSReqCallback");
  repeat(names, Counted.FSReqPromise, () => "FSReqPromise");
  for (const entry of activeHandles()) $arrayPush(names, entry[1].name);
  repeat(names, Counted.Timeout, () => "Timeout");
  const immediates = countOf(Counted.Immediate) - require("internal/handle_wrap").countPendingCloses();
  for (let i = 0; i < immediates; i++) $arrayPush(names, "Immediate");
  return names;
}

export default { track, setHasRef, nameOf, getActiveRequests, getActiveHandles, getActiveResourcesInfo };
