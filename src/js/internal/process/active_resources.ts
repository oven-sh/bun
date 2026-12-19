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

const minRadixSortLength = 48;

function insertionSortByOrder(indices: number[], entries: Handle[]) {
  for (let i = 1; i < indices.length; i++) {
    const index = indices[i];
    const order = entries[index].order;
    let to = i;
    for (; to > 0 && entries[indices[to - 1]].order > order; to--) indices[to] = indices[to - 1];
    indices[to] = index;
  }
  return indices;
}

// Metrics libraries list the handles of servers that have thousands.
function radixSortByOrder(indices: number[], entries: Handle[]) {
  const radix = 64;
  const length = indices.length;
  const ends = $newArrayWithSize<number>(radix);
  let sorted = $newArrayWithSize<number>(length);
  for (let scale = 1; nextHandleOrder * scale > 1; scale /= radix) {
    for (let digit = 0; digit < radix; digit++) $putByValDirect(ends, digit, 0);
    for (let i = 0; i < length; i++) ends[(entries[indices[i]].order * scale) & (radix - 1)]++;
    for (let digit = 1; digit < radix; digit++) ends[digit] += ends[digit - 1];
    for (let i = length - 1; i >= 0; i--) {
      $putByValDirect(sorted, --ends[(entries[indices[i]].order * scale) & (radix - 1)], indices[i]);
    }
    const spare = indices;
    indices = sorted;
    sorted = spare;
  }
  return indices;
}

function listActiveHandles<T>(list: T[], describe: (owner: object, handle: Handle) => T) {
  const entries: any[] = getWeakMapEntries(handles);
  const active: number[] = [];
  for (let i = 1; i < entries.length; i += 2) {
    const handle: Handle = entries[i];
    if (handle.hasRef && handle.isOpen(entries[i - 1])) $arrayPush(active, i);
  }
  const sorted =
    active.length < minRadixSortLength ? insertionSortByOrder(active, entries) : radixSortByOrder(active, entries);
  for (let i = 0; i < sorted.length; i++) $arrayPush(list, describe(entries[sorted[i] - 1], entries[sorted[i]]));
  return list;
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
  return listActiveHandles([], owner => owner);
}

function getActiveResourcesInfo() {
  const names: string[] = [];
  repeat(names, CountedResource.FSReqCallback, () => "FSReqCallback");
  repeat(names, CountedResource.FSReqPromise, () => "FSReqPromise");
  listActiveHandles(names, (_owner, handle) => handle.name);
  repeat(names, CountedResource.Timeout, () => "Timeout");
  const immediates =
    countActiveResources(CountedResource.Immediate) - require("internal/handle_wrap").countPendingCloses();
  for (let i = 0; i < immediates; i++) $arrayPush(names, "Immediate");
  return names;
}

export default { track, setHasRef, getHandleName, getActiveRequests, getActiveHandles, getActiveResourcesInfo };
