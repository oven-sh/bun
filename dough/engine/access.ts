"use dough";
import { otherBy } from "./index.ts";
import { imaging } from "./index.ts";
import { areKindred, letGoOfTheLonely, More, noteChanging } from "./index.ts";
import { atom, extend, heldAsInt32, isSameWord, farAside, rarely, stageOf } from "dough";
import { knownShapes, ProxyObject, proxyShape } from "./index.ts";
import { forgetSteady, noteReplaced, StringObject } from "./index.ts";
import { advancedTo, fieldMet, successorIn, Fitted, NO_COLUMN, shapeMet, shapeOfFitted, storedInField, Under, valueOfField, wroteField } from "./index.ts";
import { advance, canAdvance, fieldAt, fitsField, isAtStage, setField } from "dough";
import { knownCaches, knownClosures, knownNatives, knownValues, Nothing, noteDetour, observing, variableChanges } from "./index.ts";
import { astray, collectGarbage, atLeast, EMPTY, fixed, guessCode, hashIfKnown, isClear, isIndex, isInside, isInt32, isMarked, isMarkKnown, isCool, isGeneral, isNew, isProfiled, isSpecialized, isUsual } from "dough";
import { promiseCode, promiseMark, unexpected, weak } from "dough";
import { Args, Closure, DoubleArray, FUNCTIONS, Holds, isFrozenArray, isPacked, INDEXED_PROTOS, INSTANCES, instanceOf, FIRST_LOOK, LISTED, lookAtShape } from "./index.ts";
import { ArgumentsObject, MatchArray, MOST_ELEMENTS, named, Namespace } from "./index.ts";
import { ordinaryHasInstance, Other, Plan, promises, protosHaveElements, runningFunction, Shape, toObject, Look, Way } from "./index.ts";
import { isNativeArray, itemOfNative, readThrough, replacedInNative, storedInFacet, wroteThrough } from "./index.ts";
import { Accessor, BindingKind, Cache, call1, callGetter, callSetter, createIndex, dataDesc, Desc, describe, epochs } from "./index.ts";
import { familyOf, getV, Has, vm, Import, keyOfString, rightOfIn } from "./index.ts";
import { emptyCaches } from "./index.ts";
import { hasNoIndices, forgetRecent, getIndexed, getNamed, hasIndexed, hasNamed, initNamed, isOrdinary, placeOfText, setIndexed, setNamed } from "./index.ts";
import { arrayIndexOf, enumerated, forgetChains, forgetCrowd, forgetPaths, getMissed, host, isEnumerated, LegacyAccessor, NOWHERE, orUndefined, setMissed, STRANGER } from "./index.ts";
import { call0, Deferred, framePositions, IN_COPY, knownStages, ownAccessor } from "./index.ts";
import { NOTHING_ABOVE, PlainObject } from "./index.ts";
import { canAdd, consult, besideFields, forgetSpelled, noteLengths, isDueForALook, shapeOfValue, lineageOf, dependOnProtos, forgetAllKeys, forgetKey, getAmongMany, getInCrowd, hashOfName, NOBODY, setAmongMany, setInCrowd } from "./index.ts";
import { FAR, Fill, getElement, isCallable, isNumericKey, Knows, MoreLoads, MoreStores, MostLoads, setElement } from "./index.ts";
import { JSArray, JSObject, Loose, JSSymbol, keyInMessage, NO_SHAPE, O, P, protoOfPrimitive, realm, Scope, ScopeKind, setV } from "./index.ts";
import { NativeFunction, symHasInstance, symUnscopables, TDZ, throwReference, throwType, toBoolean, toKey, TypedArray } from "./index.ts";
import { isCode, isHiddenIn, isHostRunning, shieldOf, shielding, spell } from "./index.ts";
import { About, conventions, notAnObject, noteUnusual, READ_ONLY, tellsPlace, throwAbout } from "./index.ts";
import { addedIndexed, Roomy } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** To be filled in for `file` */
const draft = new Cache("");

/** Where to note that part: the cache itself if it has no use for it yet. */
function roomIn(first: Cache, own: boolean): Cache {
  return (own ? first.own === NO_SHAPE || first.own.isReplaced : first.other === NO_SHAPE && first.known === NO_SHAPE) ? first : draft;
}

/** Those that know shapes which lead to a prototype */
let listed = weak<Cache>(256);
let listedCount = 0;

export function noteKnowing(c: Cache): void {
  if (listedCount === listed.length) {
    const before = listed;
    let left = 0;
    for (let i = 0; i < listedCount; i++) if (before[i] !== null) left++;
    listed = weak<Cache>(2 * left + 256);
    listedCount = 0;
    for (let i = 0; i < before.length; i++) if (before[i] !== null) listed[listedCount++] = before[i];
  }
  c.isListed = true;
  listed[listedCount++] = c;
}

/** Six for each that is listed */
function protosKnown(): Weak<JSObject> {
  const protos = weak<JSObject>(6 * listedCount);
  for (let i = 0; i < listedCount; i++) {
    const c = listed[i], more = c?.more?.shapes;
    if (c == null) continue;
    [protos[6 * i], protos[6 * i + 1], protos[6 * i + 2]] = [c.own.proto ?? NOBODY, c.other.proto ?? NOBODY, c.known.proto ?? NOBODY];
    for (let k = 0; k < 3; k++) protos[6 * i + 3 + k] = more?.[k].proto ?? NOBODY;
  }
  return protos;
}

/** Where they pass away time and again, names are gone by. */
function learnFromTheGone(all: Weak<Cache>, protos: Weak<JSObject>): void {
  for (let i = 0; i < protos.length; i++) {
    const c = protos[i] === null ? all[Math.trunc(i / 6)] : null;
    if (c == null) continue;
    if (c.hasLetGo && c.isFiled) goByName(c);
    c.hasLetGo = true;
    i += 5 - (i % 6);
  }
}

function collectBesideShapes(givesAllBack: boolean): void {
  const count = listedCount, held = weak<Shape>(3 * count);
  for (let i = 0; i < count; i++) {
    const c = listed[i];
    if (c == null) continue;
    [held[3 * i], held[3 * i + 1], held[3 * i + 2]] = [c.own, c.other, c.known];
    c.own = c.other = c.known = NO_SHAPE;
    if (!c.isRelied) c.more?.forget(true);
    c.show();
  }
  collectGarbage(givesAllBack);
  for (let i = 0; i < count; i++) {
    const c = listed[i], other = held[3 * i + 1], known = held[3 * i + 2];
    if (c == null) continue;
    c.own = held[3 * i] ?? NO_SHAPE;
    if (other != null && known != null) [c.other, c.known] = [other, known];
    c.show();
  }
}

function file(first: Cache, c: Cache, own: boolean, reads: boolean): void {
  if (!own) dependOnProtos(first);
  if (!first.isListed && (!own || c.own.proto !== realm.objectProto)) noteKnowing(first);
  first.isFiled = true;
  if (c === first) return display(first, own);
  const more = (first.more ??= reads ? new MoreLoads() : new MoreStores()), i = more.room();
  if (isThirdOfItsKind(filedIn(c, own), filedIn(first, own), more)) goByName(first);
  else if (i < 0 || !more.take(i, c, own)) first.fill |= Fill.Full;
  else if (!own) fillCopy(first, c);
  draft.empty();
  draft.isAccessor = false;
}

const filedIn = (c: Cache, own: boolean): Shape => (own ? c.own : c.other !== NO_SHAPE ? c.other : c.known);

function isThirdOfItsKind(shape: Shape, first: Shape, more: More): boolean {
  if (!areKindred(shape, first)) return false;
  for (let i = 0; i < 3; i++) if (more.shapes[i].proto !== first.proto && areKindred(shape, more.shapes[i])) return true;
  return false;
}

/** Without keeping anything alive */
function goByName(first: Cache): void {
  startAgain(first);
  first.holder = NOBODY;
  first.value = undefined;
  first.fill = Fill.Full;
  judge(first);
}

function fillCopy(first: Cache, c: Cache): void {
  let copy = first.copies;
  while (copy !== null && (copy.known !== NO_SHAPE || copy.other !== NO_SHAPE)) copy = copy.copies;
  if (copy === null) return;
  copy.knowsLike(c);
  dependOnProtos(copy);
}

/** One of its `links`, as something that keeps up with it */
export function lasting(first: Cache, link: Cache): Cache {
  for (let copy = first.copies; copy !== null; copy = copy.copies) if (copy.known === link.known && copy.other === link.other) return copy;
  dependOnProtos(link);
  link.copies = first.copies;
  return (first.copies = link);
}

/** What is asked for most comes first most of the time. */
function wasOfUse(first: Cache, i: Int<-1, 2>, own: boolean): void {
  "use inline";
  if (((first.passed = (first.passed + 1) & 255) & 63) === 0) bringForward(first, i, own);
}

function bringForward(first: Cache, i: Int<-1, 2>, own: boolean): void {
  "use noinline";
  if (first.passed === 0) first.passed = 192;
  const more = first.more;
  if (i >= 0 && more !== null && (own || first.copies === null)) {
    more.tell(i, draft);
    const hasTaken = more.take(i, first, own);
    if (hasTaken && own) first.findsIn(draft.own, draft.slot);
    else if (hasTaken) first.knowsLike(draft);
    draft.empty();
    draft.isAccessor = false;
  }
  display(first, own);
}

export function display(c: Cache, own: boolean): void {
  c.showsOwn = own;
  c.show();
}

function judge(first: Cache): void {
  "use cold";
  if (typeof first.key === "number" || first.key === "length" || observing.countsDetours) return;
  first.hash = hashOfName(first.key) & 0xffff;
  if (first.passed >= 128) return;
  first.fill |= Fill.Crowded;
  if (first.more instanceof MostLoads && first.known !== NO_SHAPE) first.more.note(first.known);
  if (first.more instanceof MoreLoads) first.known = NO_SHAPE;
  first.value = first.key;
  first.show();
}

/** The shapes that it knows may be out of use. */
function isStillFull(first: Cache): boolean {
  "use inline";
  if (!first.isFull) return false;
  const fill = (first.fill = (first.fill + Fill.Miss) & 0xffff);
  if (fill >> 4 === 64) judge(first);
  if (fill >= Fill.Miss) return true;
  startAgain(first);
  return false;
}

function startAgain(first: Cache): void {
  "use cold";
  first.own = first.other = first.known = NO_SHAPE;
  first.more?.forget(true);
  first.show();
  first.passed = first.fill = 0;
}

function ownSlot(first: Cache): u16 {
  "use inline";
  wasOfUse(first, -1, true);
  return first.slot;
}

function knownValue(first: Cache): JS {
  "use inline";
  wasOfUse(first, -1, false);
  return first.value;
}

/** What `more` has for that shape, for the ways that are not the usual ones. `start`: `v`, or its prototype if it is primitive. */
function atSecondSight(first: Cache, shape: Shape, start: JSObject, v: JS, mayCall: boolean): JS | Empty {
  "use noinline";
  const more = first.more;
  if (!(more instanceof MoreLoads)) return EMPTY;
  const i = more.find(shape);
  if (i < 0) return EMPTY;
  const how = more.whats[i] & 7, slot = more.whats[i] >> 3, found = more.found[i];
  if ((how === Knows.Own || found === NOBODY) && start !== v) return EMPTY;
  if (how === Knows.Getter) return mayCall ? runGetter(first, found === NOBODY ? start.slot(slot) : (found as Loose).slots[slot], v) : EMPTY;
  if (mayCall && how !== Knows.Inherited) wasOfUse(first, i, how === Knows.Own);
  return how === Knows.Own ? start.slot(slot) : how === Knows.Value ? found : (found as Loose).slots[slot];
}

export function forgetWhatIsCached(): void {
  forgetRecent();
  forgetCrowd();
  forgetPaths();
  forgetSteady();
  forgetChains();
  forgetSpelled();
  noteLengths();
  epochs.protos = (epochs.protos + 1) >>> 0;
  forgetAllKeys(true);
  emptyCaches();
}

/** Without what only caches keep alive. */
export function collectAll(givesAllBack: boolean = false): void {
  const [all, protos] = [listed, protosKnown()];
  forgetWhatIsCached();
  collectBesideShapes(givesAllBack);
  if (letGoOfTheLonely()) collectBesideShapes(givesAllBack);
  learnFromTheGone(all, protos);
}

export function isVirtualKey(key: Key): boolean {
  return typeof key === "number" || key === "length" || key === "name" || key === "prototype" || key === "lastIndex" || tellsPlace(key);
}

function isVirtualIn(shape: Shape, key: Key): boolean {
  if (shape.isKin) return typeof key === "number" || key === "length";
  if (shape.hasSeries) return typeof key === "number";
  return shape.isOfErrors ? typeof key === "number" || tellsPlace(key) : isVirtualKey(key);
}

export function mayBeVirtual(o: JSObject, key: Key): boolean {
  if (!isVirtualKey(key)) return false;
  if ((o.shape.isSpecial && isVirtualIn(o.shape, key)) || typeof key === "number") return true;
  for (let at: JSObject | null = o; at !== null; at = at.shape.proto) if ((at.flags & (O.Virtual | O.Lazy)) !== 0 && isVirtualIn(at.shape, key)) return true;
  return false;
}

/** The object from `o` upwards that has `key` in its shape, if the shapes say all there is to say. */
export function holderOf(o: JSObject | null, key: Key): JSObject | null {
  for (let at = o; at !== null; at = at.shape.proto) {
    if ((at.flags & O.Exotic) !== 0 || ((at.flags & (O.Virtual | O.Lazy)) !== 0 && isVirtualIn(at.shape, key))) return null;
    if (at.shape.find(key) >= 0) return at;
  }
  return null;
}

/** For what is called from there and asks by whom */
export function stopAt(first: Cache): void {
  "use inline";
  const depth = vm.depth & 0xffff;
  if (first.usedAt !== 0 && framePositions[depth] < IN_COPY) framePositions[depth] = first.usedAt;
}

function inherited(c: Cache, receiver: JS): JS {
  const v = c.isOwnAccessor ? (receiver as JSObject).slot(c.otherSlot) : c.holder.slots[c.otherSlot];
  return c.isAccessor ? callGetter(v, receiver) : v;
}

function remember(first: Cache, start: JSObject, holder: JSObject, receiver: JS): void {
  const slot = holder.shape.find(first.key);
  const isAccessor = (holder.shape.flagsAt(slot) & P.Accessor) !== 0;
  const own = holder === receiver && !isAccessor;
  if ((!own && isNumericKey(first.key)) || slot >= FAR) return;
  if (holder !== start && start.shape.isSpecial && isVirtualIn(start.shape, first.key)) return;
  const c = roomIn(first, own);
  if (own) {
    c.findsIn(holder.shape, slot);
    return file(first, c, true, true);
  }
  consult(start, holder, first.key);
  if (isCallable(holder.slot(slot))) {
    holder.watch(slot);
    c.known = start.shape;
    c.value = holder.slot(slot);
  } else {
    c.holder = holder === receiver ? NOBODY : holder.storage();
    c.other = start.shape;
    c.otherSlot = slot & FAR;
    c.isAccessor = isAccessor;
  }
  file(first, c, false, true);
}

function rememberAbsence(first: Cache, start: JSObject): void {
  if ((start.flags & O.Exotic) !== 0 || mayBeVirtual(start, first.key) || isNumericKey(first.key) || !isPlainChain(start)) return;
  const c = roomIn(first, false);
  consult(start, null, first.key);
  c.known = start.shape;
  c.value = undefined;
  file(first, c, false, true);
}

function noteOverflow(first: Cache, shape: Shape): void {
  const more = first.more;
  if (more instanceof MostLoads) more.note(shape);
  else if (more instanceof MoreLoads) first.more = new MostLoads(more);
}

export function slowGetProp(v: JS, first: Cache): JS {
  "use noinline";
  first.isUsed = true;
  if (observing.countsDetours) noteDetour("get", v, first.key);
  stopAt(first);
  if (first.isFull && first.fill < 64 * Fill.Miss && v instanceof Loose) noteOverflow(first, v.ownShape);
  if (isStillFull(first)) return v instanceof JSObject && typeof first.key !== "number" ? getInCrowd(v, first.key) : getAsShown(v, first.key);
  const start = v instanceof JSObject ? v : protoOfPrimitive(v);
  if (start === null) return wayToCall(v, null, first.key) ?? getV(v, first.key);
  const shape = start.shape;
  if (first.own === shape && start === v) return start.slot(ownSlot(first));
  if (first.known === shape) return knownValue(first);
  if (first.other === shape && (start === v || !first.isOwnAccessor)) return inherited(first, v);
  const found = atSecondSight(first, shape, start, v, true);
  return found !== EMPTY ? found : getAndRemember(v, first, start);
}

function originalFor(v: JS, start: JSObject, key: Key): JS {
  "use cold";
  const source = runningFunction()?.code.source;
  if (source?.isInternal !== true) return undefined;
  for (let at: JSObject | null = start; at !== null && (at.flags & O.Exotic) === 0; at = at.shape.proto) {
    const shield = shieldOf(at);
    const slot = at.shape.find(key);
    const original = shield !== undefined && (source!.isNative || shielding.isTotal || key === "charCodeAt" || (shield.isForAll && at !== v && key !== "entries" && key !== "values")) ? shield.original(key) : undefined;
    if (original !== undefined) return slot >= 0 && at.slot(slot) === original ? undefined : original;
    if (slot >= 0) break;
  }
  return undefined;
}

/** From the code that is running */
export function isKeptBack(v: JS, key: Key): boolean {
  "use inline";
  return shielding.hides && leadsToHidden(v, key);
}

function leadsToHidden(v: JS, key: Key): boolean {
  "use cold";
  if (runningFunction()?.code.source.isNative !== true) return false;
  if (typeof key === "number" ? typeof v === "string" && key < v.length : !shielding.all.some(it => it.isHidden(key))) return false;
  let at = v instanceof JSObject ? v : protoOfPrimitive(v);
  while (at !== null && (at.flags & O.Exotic) === 0 && !at.hasOwn(key)) at = at.shape.proto;
  if (at === v) return false;
  const isElement = typeof key === "number" && at instanceof JSArray;
  return isElement ? shieldOf(at!) !== undefined && !isCode(at!.getOwn(key).value) : isHiddenIn(at, key);
}

function getAsShown(v: JS, key: Key): JS {
  return isKeptBack(v, key) ? undefined : getV(v, key);
}

/** In the code of the host, `f.call` and `f.apply` do not depend on `f`. */
function wayToCall(v: JS, start: JSObject | null, key: Key): NativeFunction | null {
  if (key !== "call" && key !== "apply") return null;
  const holder = holderOf(start, key);
  if ((isCallable(v) ? holder === realm.functionProto : holder !== null) || !isHostRunning()) return null;
  return key === "call" ? realm.call : realm.apply;
}

function getAndRemember(v: JS, first: Cache, start: JSObject): JS {
  "use noinline";
  if (v instanceof Namespace) return v.get(first.key, v);
  const way = wayToCall(v, start, first.key);
  if (way !== null) return way;
  if (start.shape === proxyShape) {
    first.fill |= Fill.Proxies;
    return start.get(first.key, v);
  }
  if ((start.flags & O.Lazy) !== 0 && isVirtualKey(first.key)) start.getOwn(first.key);
  if (isKeptBack(v, first.key)) return undefined;
  const original = shielding.isNeeded ? originalFor(v, start, first.key) : undefined;
  if (original !== undefined) return original instanceof Accessor ? callGetter(original, v) : original;
  const holder = holderOf(start, first.key);
  if (holder === null) rememberAbsence(first, start);
  else if (start === v || !isVirtualKey(first.key)) remember(first, start, holder, v);
  return getV(v, first.key);
}

export function slowGetLength(v: JS, c: Cache): JS {
  "use noinline";
  if (v instanceof TypedArray && v.isPlain()) return v.length;
  if (v instanceof ArgumentsObject && v.ownShape === v.asMade) return v.slots[0];
  noteUnusual();
  if (v instanceof StringObject) return v.value.length;
  return getCached(v, c);
}

/** Where it is likely to be a property like any other. */
export function getLengthOfThis(v: JS, c: Cache): JS {
  "use inline";
  if (v instanceof Loose && v.ownShape === c.gists[c.place].shape) {
    const slot = c.gists[c.place].slot;
    if (slot < v.slots.length) return v.slots[slot];
  }
  rarely();
  return getAnyLength(v, c);
}

export function getAnyLength(v: JS, c: Cache): JS {
  "use noinline";
  return v instanceof JSArray ? v.shownLength : typeof v === "string" ? v.length : slowGetLength(v, c);
}

function isCase(c: Cache, i: int, holder: Loose | Shape, shape: Shape): boolean {
  "use inline";
  return isMarked(holder, shape.layout, c.plan[i + Plan.Low], c.plan[i + Plan.High]);
}

function got(getter: NativeFunction, v: JS): JS {
  "use inline";
  return getter.realm === realm ? getter.body(v, new Args(vm.top, 0), undefined) : getter.call(v, new Args(vm.top, 0));
}

function unit(which: u32): JS {
  "use inline";
  return which === Nothing.Null ? null : undefined;
}

function inheritedAsPlanned(v: JS, shape: Shape, c: Cache, i: int): JS {
  "use inline";
  const way = c.plan[i + Plan.Way];
  if (way === Way.Absent) return undefined;
  if (way === Way.Value) return c.plan[i + Plan.What] !== Nothing.No ? unit(c.plan[i + Plan.What]) : familyOf(shape)!.values[c.plan[i + Plan.At]];
  if (way === Way.Native || way === Way.NativeGetter) {
    const native = familyOf(shape)!.natives[c.plan[i + Plan.At]];
    promiseCode(native, -c.plan[i + Plan.What]);
    return way === Way.Native ? native : got(native, v);
  }
  const f = familyOf(shape)!.closures[c.plan[i + Plan.At]];
  promiseCode(f, c.plan[i + Plan.What]);
  return way === Way.Method ? f : f.code.call(f, v, new Args(vm.top, 0), undefined, null);
}

/** For what is worth trying first, and need not hold. */
export function hasHints(): boolean {
  "use inline";
  return isProfiled() || isGeneral();
}

/** A general copy keeps what follows out of the way. */
export function seldom(): void {
  "use inline";
  if (isGeneral()) rarely();
}

function isPlanned(v: JS, c: Cache): boolean {
  "use inline";
  return hasHints() && c.cases > 0 && (c.cases <= 4 || isMarkKnown(v));
}

function isFittedCase(c: Cache, i: int, v: JS): boolean {
  "use inline";
  if (!isAtStage(v, c.fitted[i + Plan.Low], c.fitted[i + Plan.High])) return false;
  if (i !== 0 || c.among.length === 0) return true;
  const at = (stageOf(v as Fitted) - c.fitted[Plan.Low]) >>> 0;
  return at < c.among.length && c.among.charCodeAt(at) !== 0;
}

function claimsHold(c: Cache, i: int): boolean {
  "use inline";
  return c.fitted[i + Plan.Next] === 0 || isClear(promises.broken, c.fitted[i + Plan.Next]);
}

/** What is not a function is often looked for because some objects have it. */
function mayBeShadowed(c: Cache, i: int): boolean {
  "use inline";
  const way = c.fitted[i + Plan.Way];
  return c.mark === 0 && c.fitted[i + Plan.Next] !== 0 && (way === Way.Own || way === Way.Absent || way === Way.Value);
}

function fittedAsPlanned(v: JS, c: Cache, i: int): JS {
  "use inline";
  const way = c.fitted[i + Plan.Way];
  const at = c.fitted[i + Plan.At];
  if (way === Way.Own) return fieldAt(v, at);
  if (way === Way.Absent) return undefined;
  if (way === Way.Value) return c.fitted[i + Plan.What] !== Nothing.No ? unit(c.fitted[i + Plan.What]) : (knownValues[at] as JS);
  if (way === Way.Native || way === Way.NativeGetter) {
    const native = knownNatives[at]!;
    promiseCode(native, -c.fitted[i + Plan.What]);
    return way === Way.Native ? native : got(native, v);
  }
  const f = knownClosures[at]!;
  promiseCode(f, c.fitted[i + Plan.What]);
  return way === Way.Method ? f : f.code.call(f, v, new Args(vm.top, 0), undefined, null);
}

function inTable(c: Cache, shape: Shape): u16 {
  "use inline";
  const i = (shape.layout - c.first) >>> 0;
  return i < c.table.length ? c.table.charCodeAt(i) : 0;
}

function getUnlisted(v: JSObject, c: Cache): JS {
  "use noinline";
  const shape = v.shape;
  if (shape.layout !== 0 || shape === c.known) return getCached(v, c);
  lookAtShape(shape, v, null);
  return shape.rare.looks > FIRST_LOOK ? getCached(v, c) : getAsShown(v, c.key);
}

function slowGetSuperProp(fn: Closure, c: Cache, self: JS): JS {
  "use noinline";
  const start = toObject(fn.home!.getProto());
  const shape = fn.superShape();
  const holder = shape === NO_SHAPE || isNumericKey(c.key) ? null : holderOf(start, c.key);
  if (holder === null) return start.get(c.key, self);
  const slot = holder.shape.find(c.key);
  if (!isCallable(holder.slot(slot))) return start.get(c.key, self);
  holder.watch(slot);
  consult(start, holder, c.key);
  dependOnProtos(c);
  c.known = shape;
  c.value = holder.slot(slot);
  c.show();
  return c.value;
}

export function getSuperProp(fn: Closure, c: Cache, self: JS): JS {
  "use inline";
  const shape = fn.superShape();
  if (isPlanned(shape, c)) {
    for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) if (isCase(c, i, shape, shape)) return inheritedAsPlanned(self, shape, c, i);
    if (!c.isOpen) unexpected();
  }
  if (c.hasGist) {
    const value = c.gists[c.place].value;
    return shape === c.gists[c.place].shape && shape !== NO_SHAPE && value !== EMPTY ? value : slowGetSuperProp(fn, c, self);
  }
  return shape === c.known && shape !== NO_SHAPE ? c.value : slowGetSuperProp(fn, c, self);
}

export function partOfAccessor(accessor: JS, isSetter: boolean): JS {
  "use inline";
  if (!(accessor instanceof Accessor) || accessor instanceof LegacyAccessor || accessor instanceof Deferred) return undefined;
  return isSetter ? accessor.setter : accessor.getter;
}

/** What is in the place of the property, if that may be an accessor */
function accessorOf(v: JSObject, c: Cache): JS {
  "use inline";
  if (c.finder === 0) return ownAccessor(v, c.key);
  const by = knownCaches[c.finder];
  for (let i = 0; i < by.fits * Plan.Size; i += Plan.Size) if (isFittedCase(by, i, v)) return by.fitted[i + Plan.Way] === Way.Own ? fieldAt(v, by.fitted[i + Plan.At]) : undefined;
  if (by.ways > 0 && v instanceof Loose) for (let i = 0; i < by.ways * Plan.Size; i += Plan.Size) if (isCase(by, i, v, v.ownShape)) return atLeast(v.slots, by.plan[i + Plan.What])[by.plan[i + Plan.At]];
  return seekAccessor(v, c.key);
}

function seekAccessor(v: JSObject, key: Key): JS {
  "use noinline";
  "use repeatable";
  return ownAccessor(v, key);
}

export function getProp(v: JS, c: Cache): JS {
  "use inline";
  if (isProfiled() && c.calls !== 0 && v instanceof Closure) {
    if (!isClear(promises.broken, FUNCTIONS) || (v.shape.other & Other.Call) !== 0) unexpected();
    const f = c.calls === 1 ? realm.call! : realm.apply!;
    promiseCode(f, -c.serial);
    return f;
  }
  if (isProfiled() && c.meetsProxies && v instanceof ProxyObject) return v.getInPlace(c.key);
  if (isProfiled() && c.facet !== 0 && v instanceof Loose) {
    const found = readThrough(v, c.facet, c.key);
    if (found !== EMPTY) return found;
  }
  if (isProfiled() && c.meetsAccessors && v instanceof JSObject) {
    const getter = partOfAccessor(accessorOf(v, c), false);
    if (getter instanceof Closure) {
      guessCode(getter, getter.code);
      return call0(getter, v);
    }
  }
  if (isPlanned(v, c)) {
    const end = c.isGuessed ? guesses(v, c) : c.fits * Plan.Size;
    for (let i = 0; i < end; i += Plan.Size) {
      if (!isFittedCase(c, i, v)) continue;
      if (!claimsHold(c, i)) break;
      const own = mayBeShadowed(c, i) && (v as Fitted).spill !== null ? besideFields(v as Fitted, c.key) : EMPTY;
      if (own === EMPTY) return fittedAsPlanned(v, c, i);
      astray();
      return own;
    }
    if (c.ways === 0) {
    } else if (v instanceof Loose) {
      for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) {
        if (!isCase(c, i, v, v.ownShape)) continue;
        return c.plan[i + Plan.Way] === Way.Own ? atLeast(v.slots, c.plan[i + Plan.What])[c.plan[i + Plan.At]] : inheritedAsPlanned(v, v.ownShape, c, i);
      }
    } else if ((!isGeneral() || c.meetsTexts) && typeof v === "string") {
      const shape = realm.textShape;
      for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) if (isCase(c, i, shape, shape)) return inheritedAsPlanned(v, shape, c, i);
    } else if ((!isGeneral() || c.meetsNumbers) && typeof v === "number") {
      const shape = realm.numberShape;
      for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) if (isCase(c, i, shape, shape)) return inheritedAsPlanned(v, shape, c, i);
    }
    if (!c.isOpen && !isNew() && c.strays && !isWorthALook(v)) {
      astray();
      return getCached(v, c);
    }
    if (!c.isOpen && !isNew()) unexpected();
  }
  if (isNew()) {
    const found = peek(v, c);
    if (found !== EMPTY) return found;
    unexpected();
  }
  if (isCool()) return getCached(v, c);
  if (hasHints() && c.table.length > 0 && v instanceof JSObject) {
    if (!c.hasListed && v instanceof Fitted) return farAside(), getCached(v, c);
    const shape = v.shape;
    const what = inTable(c, shape);
    if (c.hasListed && what >= LISTED) {
      const f = familyOf(shape)!.closures[what - LISTED];
      if (!c.listsGetters) return f;
      spell(f.code);
      return f.code.call(f, v, new Args(vm.top, 0), undefined, null);
    }
    if (c.hasSlots && what > 0) return v.slot(what - 1);
    farAside();
    return v instanceof Loose && v.ownShape === c.own ? v.slots[c.slot] : getUnlisted(v, c);
  }
  if (hasHints() && c.table.length > 0) farAside();
  return isGeneral() && c.hasGist ? getBriskly(v, c) : getByCache(v, c);
}

export function looseOr(v: JS): Loose {
  "use inline";
  if (v instanceof Loose) return v;
  rarely();
  return STRANGER;
}

/** `o` is `v`, or the stranger. */
export function getByGist(o: Loose, v: JS, c: Cache): JS {
  "use inline";
  if (o.ownShape === c.gists[c.place].shape) {
    if (c.look !== Look.Own) {
      const value = c.gists[c.place].value;
      if (value !== EMPTY) return value;
    }
    if (c.look !== Look.Other) {
      const slot = c.gists[c.place].slot;
      if (slot < o.slots.length) return o.slots[slot];
    }
    if (c.look === Look.Own) {
      rarely();
      const value = c.gists[c.place].value;
      if (value !== EMPTY) return value;
    }
  }
  rarely();
  return getMissed(v, c.gists, c.place);
}

export function setByGist(o: Loose, v: JS, c: Cache, value: JS, strict: boolean): void {
  "use inline";
  if (c.look === Look.Own ? storedByGist(o, c, value) : addedByGist(o, c, value)) return;
  rarely();
  setMissed(v, c.gists, c.place, value, strict);
}

export function initByGist(o: Loose, v: JS, c: Cache, value: JS): void {
  "use inline";
  if (addedByGist(o, c, value)) return;
  rarely();
  slowInitProp(v as JSObject, c, value, PLAINLY);
}

function getBriskly(v: JS, c: Cache): JS {
  "use inline";
  if (v instanceof Loose) {
    if (v.ownShape === c.gists[c.place].shape) {
      if (c.look !== Look.Own) {
        const value = c.gists[c.place].value;
        if (value !== EMPTY) return value;
      }
      if (c.look !== Look.Other) {
        const slot = c.gists[c.place].slot;
        if (slot < v.slots.length) return v.slots[slot];
      }
      if (c.look === Look.Own) {
        rarely();
        const value = c.gists[c.place].value;
        if (value !== EMPTY) return value;
      }
    }
  } else if (c.isOfTexts && typeof v === "string" && realm.stringProto.shape === c.gists[c.place].shape) {
    const value = c.gists[c.place].value;
    if (value !== EMPTY) return value;
  }
  rarely();
  return getMissed(v, c.gists, c.place);
}

function isWorthALook(v: JS): boolean {
  "use noinline";
  "use repeatable";
  return shapeOfValue(v) !== NO_SHAPE && isDueForALook(shapeOfValue(v), v instanceof Loose);
}

/** What can be found without running or changing anything. */
function peek(v: JS, first: Cache): JS | Empty {
  "use noinline";
  "use repeatable";
  if (!(v instanceof JSObject)) return EMPTY;
  const shape = v.shape;
  if (isDueForALook(shape, v instanceof Loose)) return EMPTY;
  if (first.own === shape) return v.slot(first.slot);
  if (first.known === shape) return first.value;
  if (first.other === shape && !first.isAccessor) return first.holder.slots[first.otherSlot];
  return atSecondSight(first, shape, v, v, false);
}

export function byGetter(c: Cache, v: JSObject): JS {
  "use noinline";
  return runGetter(c, c.holder === NOBODY ? v.slot(c.otherSlot) : c.holder.slots[c.otherSlot], v);
}

function bySetter(first: Cache, accessor: JS, v: Loose, value: JS, strict: boolean): void {
  "use noinline";
  const setter = partOfAccessor(accessor, true);
  if (!(setter instanceof Closure)) return slowSetProp(v, first, value, strict);
  stopAt(first);
  call1(setter, v, value);
}

function byGetterIn(first: Cache, holder: JS, slot: u16, v: Loose): JS {
  "use noinline";
  return runGetter(first, (holder === NOBODY ? v : (holder as Loose)).slots[slot], v);
}

function runGetter(first: Cache, accessor: JS, v: JS): JS {
  "use inline";
  stopAt(first);
  const getter = accessor instanceof LegacyAccessor ? undefined : (accessor as Accessor).getter;
  return getter instanceof Closure ? getter.code.call(getter, v, new Args(vm.top, 0), undefined, null) : callGetter(accessor, v);
}

export function getCached(v: JS, first: Cache): JS {
  "use noinline";
  if (v instanceof Loose) {
    if (first.isCrowded && isStillFull(first)) return getAmongMany(v, first);
    const shape = v.ownShape;
    if (first.own === shape) return v.slots[ownSlot(first)];
    if (first.known === shape) return knownValue(first);
    if (first.other === shape) return first.isAccessor ? byGetter(first, v) : first.holder.slots[first.otherSlot];
    const more = first.more;
    if (!(more instanceof MoreLoads)) return slowGetProp(v, first);
    const i = more.find(shape);
    if (i >= 0) {
      const what = more.whats[i], found = more.found[i];
      if ((what & 7) === Knows.Getter) return byGetterIn(first, found, what >> 3, v);
      if ((what & 7) === Knows.Inherited) return (found as Loose).slots[what >> 3];
      wasOfUse(first, i, what !== Knows.Value);
      return what === Knows.Value ? found : v.slots[what >> 3];
    }
  } else if (v instanceof Fitted) {
    const what = fieldMet(v, first);
    if (what >= Under.Field) return valueOfField(v, what);
    if (what === Under.NoField) {
      const shape = shapeMet(v, first);
      if (first.own === shape) return v.spill!.slots[ownSlot(first)];
      if (first.known === shape) return knownValue(first);
      if (first.other === shape) return first.isAccessor ? byGetter(first, v) : first.holder.slots[first.otherSlot];
      const found = atSecondSight(first, shape, v, v, true);
      if (found !== EMPTY) return found;
    }
  } else if (typeof v === "string" && realm.stringProto.shape === first.known) {
    return first.value;
  }
  return slowGetProp(v, first);
}

function getByCache(v: JS, c: Cache): JS {
  "use inline";
  if (v instanceof Loose) {
    if (v.ownShape === c.own) return v.slots[c.slot];
    if (v.ownShape === c.known) return c.value;
  } else if (isProfiled() && v instanceof Fitted) {
    if (v.spill === null && knownStages[stageOf(v)] === c.known) return c.value;
  } else if (isSpecialized() && typeof v === "string" && realm.stringProto.shape === c.known) {
    return c.value;
  }
  return getCached(v, c);
}

function grown(o: Loose, after: Shape, slot: u16, value: JS): void {
  "use inline";
  if (slot >= o.slots.length) noteUnusual(), o.growInto(after);
  o.slots[slot] = value;
  o.ownShape = after;
}

function added(o: Loose, c: Cache, value: JS): void {
  grown(o, c.after, c.otherSlot, value);
}

export function isPlainChain(o: JSObject): boolean {
  for (let at = o.shape.proto; at !== null; at = at.shape.proto) if ((at.flags & O.Exotic) !== 0) return false;
  return true;
}

function rememberStore(first: Cache, o: JSObject, before: JSObject, shape: ShapeBefore): void {
  const slot = o.shape.find(first.key);
  if (slot < 0 || slot >= FAR || (o.shape.flagsAt(slot) & P.Writable) === 0) return;
  const adds = o.shape !== shape.shape;
  if (adds && (o.shape.above !== shape.shape || (o.flags & O.IsProto) !== 0 || !isPlainChain(before) || isNumericKey(first.key) || mayBeVirtual(before, first.key))) return;
  const c = roomIn(first, !adds);
  if (adds) {
    consult(o, null, first.key);
    c.addsTo(o.shape.above!, o.shape, slot);
  } else {
    o.shape.permit(slot);
    c.findsIn(o.shape, slot);
  }
  file(first, c, !adds, false);
}

class ShapeBefore implements Value {
  constructor(readonly shape: JS) {}
}

export function isCacheable(o: JSObject, key: Key): boolean {
  if ((o.flags & (O.Exotic | O.Lazy)) !== 0) return false;
  return !isVirtualIn(o.shape, key) || ((o.flags & O.Virtual) === 0 && (!o.shape.isSpecial || o.shape.find(key) >= 0));
}

/** False if it has done nothing. */
function poke(v: JS, c: Cache, value: JS): boolean {
  "use noinline";
  return v instanceof JSObject && storedBy(c, v, value);
}

function storedBy(first: Cache, o: JSObject, value: JS): boolean {
  const shape = o.shape;
  if (first.own === shape) return o.setSlot(ownSlot(first), value), true;
  if (first.other === shape) return addedTo(o, first.key, first.after, first.otherSlot, value);
  const more = first.more;
  if (!(more instanceof MoreStores)) return false;
  const i = more.find(shape);
  if (i < 0 || (more.whats[i] & 7) === Knows.Setter) return false;
  if (!more.hasOwn(i)) return addedTo(o, first.key, more.then[i], more.whats[i] >> 3, value);
  o.setSlot(more.whats[i] >> 3, value);
  wasOfUse(first, i, true);
  return true;
}

function addedTo(o: JSObject, key: Key, after: Shape, slot: u16, value: JS): true {
  if (o instanceof Loose) grown(o, after, slot, value);
  else if (!advancedTo(o, after, value)) o.append(key, value, after.flagsAt(slot));
  return true;
}

/** What adding the property leads to, if that is known */
export function shapeAfter(first: Cache, shape: Shape): Shape {
  "use noinline";
  if (first.other === shape) return first.after;
  const more = first.more;
  if (!(more instanceof MoreStores)) return NO_SHAPE;
  const i = more.find(shape);
  return i >= 0 && (more.whats[i] & 7) === Knows.Adding ? more.then[i] : NO_SHAPE;
}

/** The accessor that `o` inherits, if that can be remembered */
function setterFor(first: Cache, o: JSObject): JS {
  if (first.known === o.shape && first.other === NO_SHAPE) return first.holder.slots[first.otherSlot];
  const more = first.more;
  if (more instanceof MoreStores) {
    const i = more.find(o.shape);
    if (i >= 0 && (more.whats[i] & 7) === Knows.Setter) return more.then[i].proto!.slot(more.whats[i] >> 3);
  }
  const key = first.key;
  if (!isCacheable(o, key) || (o.flags & O.Guarded) !== 0 || isNumericKey(key)) return undefined;
  const holder = holderOf(o, key);
  const slot = holder === null || holder === o ? -1 : holder.shape.find(key);
  if (slot < 0 || slot >= FAR || (holder!.shape.flagsAt(slot) & P.Accessor) === 0) return undefined;
  const c = roomIn(first, false);
  consult(o, holder, key);
  c.holder = holder!.storage();
  c.known = o.shape;
  c.otherSlot = slot & FAR;
  file(first, c, false, false);
  return holder!.slot(slot);
}

/** From the second time on, a function does not make its usual properties for the sake of another one. */
function storedInLazy(first: Cache, f: JSObject, value: JS, strict: boolean): boolean {
  "use noinline";
  if (storedBy(first, f, value)) return true;
  const key = first.key, shape = f.shape, slot = shape.find(key), isFirst = (first.fill & Fill.Functions) === 0;
  first.fill |= Fill.Functions;
  if (!conventions.goesByBun || imaging.isOn || f instanceof NativeFunction) return false;
  if (!shape.isSpecial || shape.isDict || shape.count >= 8 || (f.flags & (O.Exotic | O.Virtual | O.Guarded | O.Asked)) !== 0) return false;
  if (isVirtualKey(key) || isNumericKey(key) || otherBy(key) !== 0 || !isPlainChain(f)) return false;
  if (slot < 0 ? !canAdd(shape, key) : shape.flagsAt(slot) !== P.All) return false;
  if (isFirst && shape.count === 0) return setV(f, key, value, strict), true;
  const before = new ShapeBefore(shape);
  noteReplaced(f, key);
  if (slot < 0) f.append(key, value, P.All);
  else f.overwrite(slot, value);
  rememberStore(first, f, f, before);
  return true;
}

export function slowSetProp(v: JS, first: Cache, value: JS, strict: boolean): void {
  "use noinline";
  first.isUsed = true;
  if (observing.countsDetours) noteDetour("set", v, first.key);
  if (!(v instanceof JSObject)) return setV(v, first.key, value, strict);
  if ((v.flags & O.Declared) !== 0 && v instanceof Fitted && storedInField(first, v, value)) return;
  if ((v.flags & O.Pinned) !== 0 && storedInFacet(v, first.key, value)) return;
  if (first.key === "length" && shortened(v, value)) return;
  if (isStillFull(first) && typeof first.key !== "number") return setInCrowd(v, (named.key = first.key), value, strict);
  if ((v.flags & O.Lazy) !== 0 && storedInLazy(first, v, value, strict)) return;
  if ((v.flags & O.Lazy) !== 0) v.getOwn("length");
  if (storedBy(first, v, value)) return;
  stopAt(first);
  if (v.shape === proxyShape) return setV(v, first.key, value, strict);
  if (v.storesByItself()) return noteReplaced(v, first.key), setV(v, first.key, value, strict);
  const own = partOfAccessor(ownAccessor(v, first.key), true);
  if (own instanceof Closure) return void call1(own, v, value);
  const inheritedSetter = setterFor(first, v);
  if (inheritedSetter !== undefined && callSetter(inheritedSetter, v, value)) return;
  const before = new ShapeBefore(v.shape);
  const plain = isCacheable(v, first.key) && (v.shape.find(first.key) >= 0 || canAdd(v.shape, first.key));
  const key = (named.key = first.key);
  noteReplaced(v, key);
  setV(v, key, value, strict);
  if (plain && first.key === key) rememberStore(first, v, v, before);
}

export const MOST_GUESSES = 3;
const COOL_GUESSES = 2;

/** How far to go in a plan for all that have the property. */
function guesses(v: JS, c: Cache): int {
  "use inline";
  const most = isCool() ? COOL_GUESSES : MOST_GUESSES;
  return (isMarkKnown(v) || c.fits < most ? c.fits : most) * Plan.Size;
}

/** The number of the field, or 0. */
export function fieldByPlan(v: JS, c: Cache): u32 {
  "use inline";
  const end = guesses(v, c);
  for (let i = 0; i < end; i += Plan.Size) if (isFittedCase(c, i, v)) return c.fitted[i + Plan.At];
  return 0;
}

export function storedByPlan(v: JS, c: Cache, value: JS): boolean {
  "use inline";
  return storedUpTo(v, c, value, guesses(v, c));
}

export function storedAsPlanned(v: JS, c: Cache, value: JS): boolean {
  "use inline";
  return storedUpTo(v, c, value, c.isGuessed ? guesses(v, c) : c.fits * Plan.Size);
}

function makeWay(v: Loose, next: Shape): void {
  "use noinline";
  v.growInto(next);
}

function storedUpTo(v: JS, c: Cache, value: JS, end: int): boolean {
  "use inline";
  for (let i = 0; i < end; i += Plan.Size) {
    if (!isFittedCase(c, i, v)) continue;
    if (!claimsHold(c, i)) return false;
    const at = c.fitted[i + Plan.At];
    if (c.fitted[i + Plan.Way] === Way.Setter) {
      const f = knownClosures[at]!;
      promiseCode(f, c.fitted[i + Plan.What]);
      call1(f, v, value);
      return true;
    }
    const steps = c.fitted[i + Plan.What];
    if ((c.fitted[i + Plan.Way] === Way.Add && !canAdvance(v, c.steps[steps + 1])) || !fitsField(at, value)) return false;
    for (let k = steps; c.steps[k] !== 0; k += 2) {
      if (!isAtStage(v, c.steps[k], c.steps[k])) continue;
      if ((v as Fitted).spill !== null) return false;
      setField(v, at, value);
      advance(v, c.steps[k + 1]);
      return true;
    }
    setField(v, at, value);
    return true;
  }
  if (c.ways === 0 || !(v instanceof Loose)) return false;
  for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) {
    if (!isCase(c, i, v, v.ownShape)) continue;
    const slot = c.plan[i + Plan.At];
    if (c.plan[i + Plan.Way] === Way.Own) {
      atLeast(v.slots, c.plan[i + Plan.What])[slot] = value;
      return true;
    }
    if (c.plan[i + Plan.Way] === Way.Setter) {
      const f = familyOf(v.ownShape)!.closures[slot];
      promiseCode(f, c.plan[i + Plan.What]);
      call1(f, v, value);
      return true;
    }
    if ((v.flags & O.Lazy) !== 0) return false;
    if (slot >= v.slots.length) noteUnusual(), makeWay(v, familyOf(v.ownShape)!.shapes[c.plan[i + Plan.Next]]);
    const next = familyOf(v.ownShape)!.shapes[c.plan[i + Plan.Next]];
    promiseMark(next, c.plan[i + Plan.What]);
    v.slots[slot] = value;
    v.ownShape = next;
    return true;
  }
  return false;
}

function shortened(v: JS, length: JS): boolean {
  "use inline";
  if (!(v instanceof JSArray) || !isInt32(length) || length < 0) return false;
  if (!v.sparse && length > v.elems.length) return length <= 1024 && v.resize(length);
  if (v.sparse) return isPacked(v) && length <= v.doubles.length && v.resize(length);
  v.elems.length = length;
  return true;
}

function storedByGist(o: Loose, c: Cache, value: JS): boolean {
  "use inline";
  if (o.ownShape !== c.gists[c.place].shape) return false;
  const slot = c.gists[c.place].slot;
  if (slot >= o.slots.length) return false;
  o.slots[slot] = value;
  return true;
}

function addedByGist(o: Loose, c: Cache, value: JS): boolean {
  "use inline";
  const after = c.gists[c.place].shape;
  if (after.above !== o.ownShape) return false;
  const slot = c.gists[c.place].added;
  if (slot >= o.slots.length) return false;
  o.slots[slot] = value;
  o.ownShape = after;
  return true;
}

export function setProp(v: JS, c: Cache, value: JS, strict: boolean): void {
  "use inline";
  if (hasHints() && c.isLength && shortened(v, value)) return;
  if (isProfiled() && c.meetsProxies && v instanceof ProxyObject) return v.setInPlace(c.key, value, strict);
  if (isProfiled() && c.facet !== 0 && v instanceof Loose && wroteThrough(v, c.facet, c.key, value)) return;
  if (isProfiled() && c.meetsAccessors && v instanceof JSObject) {
    const setter = partOfAccessor(accessorOf(v, c), true);
    if (setter instanceof Closure) {
      guessCode(setter, setter.code);
      return void call1(setter, v, value);
    }
  }
  if (isPlanned(v, c)) {
    if (storedAsPlanned(v, c, value)) return;
    if (!c.isOpen) unexpected();
  }
  if (isNew()) {
    if (poke(v, c, value)) return;
    unexpected();
  }
  if (hasHints() && !isCool() && c.table.length > 0 && v instanceof Loose) {
    const what = inTable(c, v.ownShape);
    if (what > 0) return void (v.slots[what - 1] = value);
  }
  if (isGeneral() && c.hasGist) {
    if (!isCool() && v instanceof Loose && (c.look === Look.Own ? storedByGist(v, c, value) : addedByGist(v, c, value))) return;
  } else if (!isCool() && v instanceof Loose) {
    if (v.ownShape === c.own) return void (v.slots[c.slot] = value);
    if (v.ownShape === c.other && c.otherSlot < v.slots.length) {
      v.slots[c.otherSlot] = value;
      v.ownShape = c.after;
      return;
    }
  }
  seldom();
  if (isGeneral() && c.hasGist && !isCool()) setMissed(v, c.gists, c.place, value, strict);
  else setCached(v, c, value, strict);
}

export function setCached(v: JS, first: Cache, value: JS, strict: boolean): void {
  "use noinline";
  if (v instanceof Loose) {
    if (first.isCrowded && isStillFull(first)) return setAmongMany(v, first, value, strict);
    const shape = v.ownShape;
    if (first.own === shape) return void (v.slots[ownSlot(first)] = value);
    if (first.other === shape) {
      added(v, first, value);
      return wasOfUse(first, -1, false);
    }
    if (first.known === shape && first.other === NO_SHAPE) return bySetter(first, first.holder.slots[first.otherSlot], v, value, strict);
    const more = first.more;
    if (!(more instanceof MoreStores)) return slowSetProp(v, first, value, strict);
    const i = more.find(shape);
    if (i >= 0) {
      const what = more.whats[i], isOwn = (what & 7) === Knows.Own;
      if ((what & 7) === Knows.Setter) return bySetter(first, more.then[i].proto!.slot(what >> 3), v, value, strict);
      if (isOwn) v.slots[what >> 3] = value;
      else grown(v, more.then[i], what >> 3, value);
      return wasOfUse(first, i, isOwn);
    }
  } else if (v instanceof Fitted) {
    const what = fieldMet(v, first);
    if (what >= 1024 && wroteField(v, what, value)) return;
    if (what === Under.NoField) {
      const shape = shapeMet(v, first);
      if (first.own === shape) return void (v.spill!.slots[ownSlot(first)] = value);
      const after = first.isCrowded ? successorIn(shape, first) : shapeAfter(first, shape);
      if (after !== NO_SHAPE && advancedTo(v, after, value)) return;
    }
  }
  slowSetProp(v, first, value, strict);
}

const PLAINLY = Has.Data * 256 + P.All;

/** As in `{ ...a, b }` */
function replacesPlainly(o: JSObject, c: Cache, value: JS): boolean {
  const slot = o.shape.isGrowing || o.shape.isDict ? -1 : o.shape.find(c.key);
  if (slot < 0 || o.shape.flagsAt(slot) !== P.All || !(o instanceof Loose) || o.storesByItself() || !isCacheable(o, c.key) || (o.flags & O.IsProto) !== 0) return false;
  o.overwrite(slot, value);
  o.shape.permit(slot);
  if (isTaken(c.own)) noteAnother(c, c.own, 0);
  c.findsIn(o.shape, slot);
  return true;
}

/** Others have got it before. */
function addsPlainly(o: Loose, c: Cache, value: JS): boolean {
  if (c.more!.find(o.ownShape) < 0 && !(c.isFull && isCacheable(o, c.key) && (o.flags & (O.Extensible | O.IsProto | O.Guarded)) === O.Extensible)) return false;
  const after = observing.isClose ? null : o.ownShape.followedBy(c.key, P.All);
  if (after !== null) grown(o, after, (after.count - 1) & 0xffff, value);
  return after !== null;
}

function slowInitProp(o: JSObject, c: Cache, value: JS, how: u16): void {
  "use noinline";
  if (o instanceof Loose && o.ownShape === c.other) return added(o, c, value);
  if (o instanceof Loose && o.ownShape === c.own) return void (o.slots[c.slot] = value);
  if (o.shape === c.other && advancedTo(o, c.after, value)) return;
  if (how === PLAINLY && ((c.more !== null && o instanceof Loose && addsPlainly(o, c, value)) || replacesPlainly(o, c, value))) return;
  const before = new ShapeBefore(o.shape);
  if ((o.shape.proto !== realm.objectProto || c.isUsed) && !isCallable(o)) named.key = c.key;
  c.isUsed ||= o.shape.count >= 128;
  const isUnseen = (c.isFollowed || o.shape.isGrowing) && o.shape.find(c.key) < 0 && (o.flags & O.Guarded) === 0;
  if (!isUnseen && o.shape.isGrowing) o.shape.isGrowing = false;
  if (isUnseen) o.appendUnseen(c.key, value, c.isFollowed);
  else stopAt(c), o.defineOrThrow(c.key, new Desc(how >> 8, how & 255, value, undefined, undefined));
  if (o.shape.isGrowing || o.shape === before.shape || o.shape.above !== before.shape || !isCacheable(o, c.key) || (o.flags & (O.IsProto | O.Guarded)) !== 0 || isNumericKey(c.key)) return;
  if (how === PLAINLY && isTaken(c.other)) noteAnother(c, c.other, 0);
  c.addsTo(o.shape.above!, o.shape, o.shape.count - 1);
  if (!c.isListed && o.shape.proto !== realm.objectProto) noteKnowing(c);
  c.show();
}

export function initProp(v: JS, c: Cache, value: JS, how: u16 = PLAINLY): void {
  "use inline";
  if (isPlanned(v, c)) {
    if (storedAsPlanned(v, c, value)) return;
    if (!c.isOpen) unexpected();
  }
  const o = v as JSObject;
  if (isGeneral() && c.hasGist) {
    if (!isCool() && o instanceof Loose && addedByGist(o, c, value)) return;
  } else if (!isCool() && o instanceof Loose && o.ownShape === c.other) {
    return added(o, c, value);
  }
  seldom();
  slowInitProp(o, c, value, how);
}

export const enum Below {
  No = 1,
  Ask = 2,
  Yes = 3,
}

export function findBelow(v: JSObject, root: Shape): Below {
  "use noinline";
  "use repeatable";
  const shape = v.shape;
  if (shape.proto !== null) shape.lineage = lineageOf(shape.proto);
  else if (v instanceof PlainObject && !shape.isSpecial) shape.lineage = NOTHING_ABOVE;
  for (let o = v; ; ) {
    const above = o.shape.proto;
    if (above === null) return o.hidesProto() ? Below.Ask : Below.No;
    if (above === root.proto) return Below.Yes;
    o = above;
  }
}

export function findsLineage(shape: Shape): boolean {
  "use noinline";
  return shape.proto !== null && (shape.lineage = lineageOf(shape.proto)).isValid;
}

export function isBelow(v: JSObject, root: Shape): Below {
  "use inline";
  const line = v.shape.lineage;
  if (!line.isValid) return findBelow(v, root);
  const its = root.lineage;
  return its.depth < line.line.length && line.line[its.depth] === its ? Below.Yes : Below.No;
}

function settle(answer: Below, v: JSObject, c: JSObject): boolean {
  "use inline";
  if (answer !== Below.Ask) return answer === Below.Yes;
  rarely();
  return ordinaryHasInstance(c, v);
}

const STAGES = 4096;
export const ASKED_PLACES = 256;
/** By 16 places in `knownShapes` and by stage: what `isBelow` has said of the prototype there, in two bits. The second half stays empty, for the classes of Dough modules. */
const answers = new Uint32Array(131072);
/** A bit for each row that has some, and the last stage that has */
let rowsAnswered = 0;
let lastAnswered = 0;
let keepsAnswers = true;

export function forgetAnswers(): void {
  for (let row = 0; rowsAnswered >> row !== 0; row++) if (((rowsAnswered >> row) & 1) !== 0) answers.fill(0, row * STAGES, row * STAGES + lastAnswered + 1);
  rowsAnswered = lastAnswered = 0;
}

export function stageBegins(stage: u16): void {
  if (stage < STAGES) return;
  keepsAnswers = false;
  forgetAnswers();
}

function isBelowKnown(v: JSObject, place: u32): Below {
  "use noinline";
  "use repeatable";
  const answer = isBelow(v, knownShapes[place]!);
  const stage = v instanceof Fitted ? stageOf(v) : 0;
  if (stage === 0 || stage >= STAGES || answer === Below.Ask || !keepsAnswers) return answer;
  rowsAnswered |= 1 << ((place >> 4) & 15);
  lastAnswered = Math.max(lastAnswered, stage);
  answers[((place >> 4) & 15) * STAGES + stage] |= answer << (2 * (place & 15));
  return answer;
}

/** `place` is less than `ASKED_PLACES`. */
export function inheritsFromKnown(v: JSObject, place: u32, c: Closure): boolean {
  "use inline";
  if (v instanceof Fitted) {
    const known = answers[((place >> 4) & 15) * STAGES + (stageOf(v) & (STAGES - 1)) + ((stageOf(v) & 8192) << 3)];
    if ((known & (1 << (2 * (place & 15)))) !== 0) return (known & (2 << (2 * (place & 15)))) !== 0;
  }
  return settle(v instanceof Loose ? isBelow(v, knownShapes[place]!) : isBelowKnown(v, place), v, c);
}

function slowInstanceOf(v: JS, c: JS): boolean {
  "use noinline";
  if (c instanceof NativeFunction && c.made !== NO_SHAPE && asksAsUsual(c)) return v instanceof JSObject && settle(isBelow(v, c.made), v, c);
  const result = instanceOf(v, c);
  if (c instanceof Closure && c.code.isConstructor && v instanceof JSObject) c.noteInstanceShape();
  else if (c instanceof NativeFunction) c.noteInstanceShape();
  return result;
}

/** `root` is what instances of `c` start with. */
export function inheritsFrom(v: JS, root: Shape, c: Closure): boolean {
  "use inline";
  return v instanceof JSObject && settle(isBelow(v, root), v, c);
}

export function isInstance(v: JS, c: JS): boolean {
  "use inline";
  return isCool() ? askIfInstance(v, c) : findIfInstance(v, c);
}

function askIfInstance(v: JS, c: JS): boolean {
  "use noinline";
  return findIfInstance(v, c);
}

export function asksAsUsual(c: JSObject): boolean {
  "use inline";
  return isClear(promises.broken, INSTANCES) && (c.shape.other & Other.HasInstance) === 0;
}

function findIfInstance(v: JS, c: JS): boolean {
  "use inline";
  if (c instanceof Closure && isClear(promises.broken, INSTANCES) && (c.shape.other & Other.HasInstance) === 0) {
    const shape = c.usualShape();
    if (shape !== NO_SHAPE) return inheritsFrom(v, shape, c);
  }
  if (isSpecialized() && c instanceof NativeFunction && c.made !== NO_SHAPE && asksAsUsual(c)) return v instanceof JSObject && settle(isBelow(v, c.made), v, c);
  return slowInstanceOf(v, c);
}

const negatives: (Atom | null)[] = [];

export function nameOfNegative(k: i32): Atom {
  if (k < -16384) return atom(String(k));
  extend(negatives, -k, null);
  return (negatives[-k - 1] ??= atom(String(k)));
}

export function slowGetElem(o: JS, k: JS): JS {
  "use noinline";
  if (o instanceof PlainObject && isInt32(k) && k >= 0) return getIndexed(o, k);
  if (o instanceof DoubleArray && isInt32(k) && isInside(k, o.doubles.length)) return o.doubles[k];
  if (o instanceof MatchArray && isInt32(k) && o.hasGroup(k)) return o.group(k);
  if ((typeof k === "string" || k instanceof JSSymbol) && o instanceof JSObject) return getNamed(o, k);
  if (typeof o === "string" && isInt32(k) && (isInside(k, o.length) || !epochs.indexedProtos)) return isInside(k, o.length) ? o[k] : undefined;
  if (o instanceof JSArray && isInt32(k) && (k >= 0 || o.ownShape === realm.arrayShape) && (!o.sparse || o.hasDoubles) && !epochs.indexedProtos) return undefined;
  if (isFrozenArray(o) && isInt32(k) && isInside(k, o.sparseLength)) return o.thawed().elems[k] as JS;
  const native = isNativeArray(o) && isInt32(k) && k >= 0 ? itemOfNative(o, k) : EMPTY;
  if (native !== EMPTY) return native;
  if (isInt32(k) && k < 0 && o instanceof JSObject) return o instanceof TypedArray ? undefined : getNamed(o, nameOfNegative(k));
  if (o instanceof StringObject && isInt32(k) && isInside(k, o.value.length)) return o.value[k];
  if (o instanceof Loose && isInt32(k) && k >= 0) return getIndexed(o, k);
  if (o instanceof Fitted && isInt32(k) && k >= 0 && hasNoIndices(o)) return undefined;
  if (o == null) notAnObject(o);
  return getAsShown(o, toKey(k));
}

/** What an access to an element of an array has met with. */
export const enum Met {
  Element = 1,
  Hole = 2,
  End = 4,
  Other = 8,
  /** An element of a typed array. */
  Quick = 16,
  Name = 32,
  /** Of one that shares its block with others. */
  Part = 64,
  /** An integer that is the key of an ordinary object. */
  Index = 128,
  /** A unit of a string. */
  Unit = 256,
  /** What a group has matched, which is yet to be made. */
  Group = 512,
  /** Only in a profile. */
  MayEnd = 1024,
  /** Only without a profile: the key comes from `for in`, or is some other text. */
  Enumerated = 2048,
  Text = 4096,
  Frozen = 8192,
  /** Only in a copy: an integer of 32 bits, or undefined. */
  Whole = 16384,
  /** Only in a profile: of a name */
  InMap = 32768,
}

const TYPED = Met.Quick | Met.Part;

/** These, or elements of typed arrays. */
export function metOnly(met: u16, these: u16): boolean {
  "use inline";
  return met !== 0 && (met & ~(these | TYPED)) === 0;
}

export function metBy(o: JS, k: JS): Met {
  if (o instanceof TypedArray && isInt32(k)) return o.whole === o.block ? Met.Quick : Met.Part;
  if ((typeof k === "string" || k instanceof JSSymbol) && o instanceof JSObject) return Met.Name;
  if (isOrdinary(o) && isInt32(k) && k >= 0) return Met.Index;
  if (typeof o === "string" && isInt32(k) && k >= 0 && k < o.length) return Met.Unit;
  if (isPacked(o) && isInt32(k) && k >= 0) return k < o.doubles.length ? Met.Element : k < o.length ? Met.Hole : k === o.length ? Met.End : Met.Other;
  if (o instanceof MatchArray && isInt32(k) && o.hasGroup(k)) return Met.Group;
  if (isFrozenArray(o) && isInt32(k) && isInside(k, o.sparseLength)) return Met.Frozen;
  if (!(o instanceof JSArray) || !isInt32(k) || k < 0 || (o.sparse && (o.literal() === null || !o.isSimple()))) return Met.Other;
  return k < o.elems.length ? (o.elems[k] === EMPTY ? Met.Hole : Met.Element) : k === o.elems.length ? Met.End : Met.Other;
}

export function getElem(o: JS, k: JS, met: u16, holds: u8): JS {
  "use inline";
  if (isProfiled() && (holds & Holds.Doubles) !== 0) {
    if (o instanceof DoubleArray && isIndex(k) && isInside(k, o.doubles.length)) return o.doubles[k];
    if (holds === Holds.Doubles && met === Met.Element) unexpected();
  }
  if (isProfiled() && (holds & Holds.Doubles) === 0 && (met & (Met.Hole | Met.End | Met.Whole)) !== 0 && metOnly(met, Met.Element | Met.Hole | Met.End | Met.Whole)) {
    if (o instanceof JSArray && isIndex(k) && k >= 0) {
      const v = k < o.elems.length ? o.elems[k] : EMPTY;
      if ((met & Met.Whole) !== 0 && heldAsInt32(v)) return v;
      if ((met & Met.Whole) === 0 && v !== EMPTY) return v as JS;
      if (v === EMPTY ? !o.sparse && isClear(promises.broken, INDEXED_PROTOS) : v === undefined) return undefined;
    }
    if ((met & TYPED) !== 0 && o instanceof TypedArray && isIndex(k)) return o.at(k);
    unexpected();
  }
  if (isProfiled() && metOnly(met, Met.Element | Met.Frozen)) {
    if ((met & Met.Element) !== 0 && o instanceof JSArray && isIndex(k) && isInside(k, o.elems.length)) {
      const v = o.elems[k];
      if (isUsual(v) || v !== EMPTY) return v as JS;
    }
    if ((met & Met.Frozen) !== 0 && isFrozenArray(o) && isIndex(k) && isInside(k, o.thawed().elems.length)) {
      const v = o.thawed().elems[k];
      if (isUsual(v) || v !== EMPTY) return v as JS;
    }
    if ((met & TYPED) !== 0 && o instanceof TypedArray && isIndex(k)) return o.at(k);
    unexpected();
  }
  if (isProfiled() && met === (Met.Name | Met.Enumerated) && typeof k === "string" && o instanceof JSObject) {
    return isSameWord(k, enumerated.name) && o.shape === enumerated.shape ? o.slot(enumerated.slot) : getNamed(o, k);
  }
  if (isProfiled() && met === (Met.Name | Met.InMap) && typeof k === "string" && o instanceof PlainObject) {
    const at = placeOfText(o, k) - 1;
    return isInside(at, o.slots.length) ? o.slots[at] : slowGetElem(o, k);
  }
  if (hasHints() && met === Met.Name && (typeof k === "string" || k instanceof JSSymbol) && o instanceof JSObject) return getNamed(o, k);
  if (hasHints() && met === Met.Index && o instanceof Loose && isInt32(k) && k >= 0) return getIndexed(o, k);
  if (isProfiled() && (met & Met.Group) !== 0) {
    if (o instanceof MatchArray && isIndex(k) && o.hasGroup(k)) return o.group(k);
    if (met === Met.Group) unexpected();
  }
  if (isProfiled() && met === Met.Unit) {
    if (typeof o === "string" && isInt32(k) && k >= 0 && k < o.length) return o[k];
    unexpected();
  }
  if (isGeneral()) {
    if (met === Met.Enumerated && isEnumerated(o, k)) return o.slots[enumerated.slot];
    if (met < Met.Enumerated && o instanceof JSArray && isInt32(k) && isInside(k, o.elems.length)) {
      const v = o.elems[k];
      if (v !== EMPTY) return v;
    }
    return getAnyElem(o, k);
  }
  if (isInt32(k) && k >= 0) {
    if (o instanceof JSArray) {
      const v = k < o.elems.length ? o.elems[k] : EMPTY;
      if (v !== EMPTY) return v;
      if (isProfiled() && (!o.sparse || ((holds & Holds.Doubles) !== 0 && o instanceof DoubleArray && o.hasDoubles && k >= o.doubles.length)) && isClear(promises.broken, INDEXED_PROTOS)) return undefined;
    } else if (isCool()) {
    } else if (o instanceof TypedArray) {
      return isSpecialized() ? o.at(k) : getElement(o, k);
    } else if (hasHints() && typeof o === "string" && k < o.length) {
      return o[k];
    }
  }
  return slowGetElem(o, k);
}

export function getFarElem(o: JS, k: JS): JS {
  "use noinline";
  return o instanceof JSArray ? getElem(o, k, 0, 0) : getAnyElem(o, k);
}

export function getAnyElem(o: JS, k: JS): JS {
  "use noinline";
  const i = typeof k === "string" && o instanceof JSArray ? arrayIndexOf(k) : -1;
  if (i >= 0 && isInside(i, (o as JSArray).elems.length) && (o as JSArray).elems[i] !== EMPTY) return (o as JSArray).elems[i] as JS;
  if (!heldAsInt32(k)) return (typeof k === "string" || k instanceof JSSymbol) && o instanceof Loose ? getNamed(o, k) : slowGetElem(o, k);
  if (o instanceof TypedArray && k >= 0) return getElement(o, k);
  if (o instanceof PlainObject && k >= 0) return getIndexed(o, k);
  if (typeof o === "string" && isInside(k, o.length)) return o[k];
  if (o instanceof ArgumentsObject && o.hasInPlace(k)) return o.inPlace(k);
  if (!(o instanceof JSArray) || o.sparse || epochs.indexedProtos) return slowGetElem(o, k);
  return isInside(k, o.elems.length) ? orUndefined(o.elems[k]) : k >= 0 || o.ownShape === realm.arrayShape ? undefined : getNamed(o, nameOfNegative(k));
}

export function isKeyIn(k: JS, o: JS, met: u16, holds: u8): boolean {
  "use inline";
  if (isProfiled() && (holds & Holds.Doubles) !== 0 && o instanceof DoubleArray && isInt32(k) && isInside(k, o.doubles.length)) return true;
  if (o instanceof JSArray && isInt32(k) && isInside(k, o.elems.length) && o.elems[k] !== EMPTY) return true;
  if (isProfiled() && (met & Met.Frozen) !== 0 && isFrozenArray(o) && isInt32(k) && isInside(k, o.thawed().elems.length)) return true;
  if (isProfiled() && met === Met.Element) unexpected();
  if (isProfiled() && met === (Met.Name | Met.InMap) && typeof k === "string" && o instanceof PlainObject && placeOfText(o, k) !== 0) return true;
  if (hasHints() && met === Met.Name && (typeof k === "string" || k instanceof JSSymbol) && o instanceof JSObject) return hasNamed(o, k);
  if (hasHints() && met === Met.Index && o instanceof Loose && isInt32(k) && k >= 0) return hasIndexed(o, k);
  return slowIsKeyIn(k, o);
}

function slowIsKeyIn(k: JS, o: JS): boolean {
  "use noinline";
  if (o instanceof DoubleArray && isInt32(k) && isInside(k, o.doubles.length)) return true;
  if (o instanceof JSArray && !o.sparse && isInt32(k) && k >= 0 && !epochs.indexedProtos) return k < o.elems.length && o.elems[k] !== EMPTY;
  if (o instanceof PlainObject && isInt32(k) && k >= 0) return hasIndexed(o, k);
  if (typeof k === "string" || k instanceof JSSymbol) return hasNamed(rightOfIn(o), k);
  const right = rightOfIn(o), key = toKey(k);
  return !isKeptBack(right, key) && right.has(key);
}

export function initElem(o: JSObject, k: JS, value: JS): void {
  "use inline";
  if (typeof k === "string" || k instanceof JSSymbol) initNamed(o, k, value);
  else initIndexed(o, k, value);
}

function initIndexed(o: JSObject, k: JS, value: JS): void {
  "use noinline";
  if (!(isInt32(k) && o instanceof Roomy && addedIndexed(o, k, value))) o.createOrThrow(toKey(k), value);
}

export function slowSetElem(o: JS, k: JS, value: JS, strict: boolean): void {
  "use noinline";
  if (isInt32(k) && k >= 0) {
    if (o instanceof PlainObject) return setIndexed(o, k, value, strict);
    if (o instanceof DoubleArray && !epochs.indexedProtos && o.put(k, value)) return;
    if (isNativeArray(o) && replacedInNative(o, k, value)) return;
    if (o instanceof ArgumentsObject && o.putInPlace(k, value)) return;
    if (o instanceof JSArray && o.isSimple() && k <= o.elems.length + 1024 && k < MOST_ELEMENTS) {
      if (k > o.elems.length) extend(o.elems, k, EMPTY);
      if (k < o.elems.length) o.elems[k] = value;
      else o.elems.push(value);
      if ((o.flags & O.AboveArrays) !== 0) protosHaveElements();
      return;
    }
  }
  if ((typeof k === "string" || k instanceof JSSymbol) && o instanceof JSObject) return setNamed(o, k, value, strict);
  if (o instanceof Loose && isInt32(k) && k >= 0) return setIndexed(o, k, value, strict);
  if (isInt32(k) && k < 0 && o instanceof JSObject) return o instanceof TypedArray ? o.slowPut(k, value, strict) : setNamed(o, nameOfNegative(k), value, strict);
  if (o == null) notAnObject(o);
  setV(o, toKey(k), value, strict);
}

export function setElem(o: JS, k: JS, value: JS, strict: boolean, met: u16, holds: u8): void {
  "use inline";
  if (isProfiled() && (holds & Holds.Doubles) !== 0) {
    if (o instanceof DoubleArray && isIndex(k) && typeof value === "number") {
      if ((met & Met.Element) !== 0 && isInside(k, o.doubles.length)) return void (o.doubles[k] = value);
      if ((met & (Met.Hole | Met.End)) !== 0 && k === o.doubles.length && isClear(promises.broken, INDEXED_PROTOS)) {
        if ((met & Met.Hole) !== 0 && k < o.planned) return void o.doubles.push(value);
        if ((met & Met.End) !== 0 && o.hasDoubles && k < MOST_ELEMENTS) {
          o.doubles.push(value);
          o.sparseLength = Math.max(o.sparseLength, k + 1);
          return;
        }
      }
    }
    if (holds === Holds.Doubles && met < Met.Other) unexpected();
  }
  if (isProfiled() && (met === 0 || metOnly(met, Met.Element | Met.Hole | Met.End))) {
    if ((met & ~TYPED) !== 0 && o instanceof JSArray && isIndex(k) && isClear(promises.broken, INDEXED_PROTOS)) {
      if ((met & ~TYPED) !== Met.End && isInside(k, o.elems.length)) return void (o.elems[k] = value);
      if ((met & Met.End) !== 0 && k === o.elems.length && !o.sparse && k < MOST_ELEMENTS) return void o.elems.push(value);
    }
    if ((met & TYPED) !== 0 && o instanceof TypedArray && isIndex(k)) return o.put(k, value, strict);
    unexpected();
  }
  if (isProfiled() && met === (Met.Name | Met.InMap) && typeof k === "string" && o instanceof PlainObject) {
    const at = placeOfText(o, k) - 1;
    return isInside(at, o.slots.length) ? void (o.slots[at] = value) : slowSetElem(o, k, value, strict);
  }
  if (hasHints() && met === Met.Name && (typeof k === "string" || k instanceof JSSymbol) && o instanceof JSObject) return setNamed(o, k, value, strict);
  if (hasHints() && met === Met.Index && o instanceof Loose && isInt32(k) && k >= 0) return setIndexed(o, k, value, strict);
  if (isGeneral()) {
    if (met < Met.Enumerated && o instanceof JSArray && isInt32(k) && isInside(k, o.elems.length) && o.elems[k] !== EMPTY) return void (o.elems[k] = value);
    return setAnyElem(o, k, value, strict);
  }
  if (isInt32(k) && k >= 0) {
    if (o instanceof JSArray) {
      if (k < o.elems.length && (o.elems[k] !== EMPTY || (rarely(), !o.sparse && !epochs.indexedProtos))) {
        o.elems[k] = value;
        return;
      }
    } else if (!isCool() && o instanceof TypedArray) {
      return isSpecialized() ? o.put(k, value, strict) : setElement(o, k, value, strict);
    }
  }
  slowSetElem(o, k, value, strict);
}

export function setAnyElem(o: JS, k: JS, value: JS, strict: boolean): void {
  "use noinline";
  if (heldAsInt32(k) && o instanceof TypedArray && k >= 0) setElement(o, k, value, strict);
  else if (heldAsInt32(k) && o instanceof PlainObject && k >= 0) setIndexed(o, k, value, strict);
  else if ((typeof k === "string" || k instanceof JSSymbol) && o instanceof Loose) setNamed(o, k, value, strict);
  else slowSetElem(o, k, value, strict);
}

// ── keys that are symbols ──

const MOST_CHANGES = 8;

export function keepKey(c: Cache): void {
  c.changes = MOST_CHANGES;
}

function goesBy(c: Cache, k: JSSymbol): boolean {
  "use noinline";
  if (c.changes === MOST_CHANGES || k === symHasInstance) return false;
  c.changes++;
  if (c.isDependent) forgetKey(c.key);
  c.key = k;
  c.column = NO_COLUMN;
  c.stage = c.otherStage = 0;
  c.own = c.other = c.known = NO_SHAPE;
  c.number = NOWHERE;
  c.show();
  c.more = c.copies = null;
  c.value = undefined;
  c.fill = 0;
  return true;
}

/** If the copy counts on one symbol, it is that one. */
function isKeyOf(c: Cache, k: JSSymbol): boolean {
  "use inline";
  if (isProfiled() && c.mark !== 0 && k.mark !== c.mark) unexpected();
  if (isProfiled() && c.cases > 0 && c.cases <= 4 && !c.isOpen && !c.strays) return true;
  if (isGeneral() && c.mark !== 0 && k.mark !== c.mark) return false;
  return k === c.key || goesBy(c, k);
}

function goesByGist(c: Cache): boolean {
  "use inline";
  return isGeneral() && c.hasGist && c.cases === 0;
}

function getBySymbol(o: JS, c: Cache, k: JSSymbol): JS {
  "use noinline";
  return isKeyOf(c, k) ? getProp(o, c) : slowGetElem(o, k);
}

function setBySymbol(o: JS, c: Cache, value: JS, k: JSSymbol, strict: boolean): void {
  "use noinline";
  if (isKeyOf(c, k)) setProp(o, c, value, strict);
  else slowSetElem(o, k, value, strict);
}

export function getKeyed(o: JS, c: Cache, k: JS, met: u16, holds: u8): JS {
  "use inline";
  if (isProfiled() && (met & Met.Other) === 0 && met !== 0) return getElem(o, k, met, holds);
  if (goesByGist(c)) {
    if (isSameWord(k, c.gists[c.place].value) && o instanceof Loose && o.ownShape === c.gists[c.place].shape) {
      const slot = c.gists[c.place].slot;
      if (slot < o.slots.length) return o.slots[slot];
    }
    return k instanceof JSSymbol ? getBySymbol(o, c, k) : getElem(o, k, met, holds);
  }
  if (k instanceof JSSymbol) return isKeyOf(c, k) ? getProp(o, c) : slowGetElem(o, k);
  if (isProfiled() && c.mark !== 0) unexpected();
  return getElem(o, k, met, holds);
}

export function setKeyed(o: JS, c: Cache, value: JS, k: JS, strict: boolean, met: u16, holds: u8): void {
  "use inline";
  if (isProfiled() && (met & Met.Other) === 0 && met !== 0) return setElem(o, k, value, strict, met, holds);
  if (goesByGist(c)) {
    if (isSameWord(k, c.gists[c.place].value) && o instanceof Loose && storedByGist(o, c, value)) return;
    return k instanceof JSSymbol ? setBySymbol(o, c, value, k, strict) : setElem(o, k, value, strict, met, holds);
  }
  if (k instanceof JSSymbol) return isKeyOf(c, k) ? setProp(o, c, value, strict) : slowSetElem(o, k, value, strict);
  if (isProfiled() && c.mark !== 0) unexpected();
  setElem(o, k, value, strict, met, holds);
}

export function initKeyed(o: JS, c: Cache, value: JS, k: JS): void {
  "use inline";
  if (k instanceof JSSymbol && isKeyOf(c, k)) return initProp(o, c, value);
  if (isProfiled() && c.mark !== 0) unexpected();
  (o as JSObject).createOrThrow(toKey(k), value);
}

// ── private names ──

function privateSlot(o: JS, name: JS): i32 {
  return o instanceof JSObject ? o.shape.find(name as JSSymbol) : -1;
}

function lacksPrivate(v: JS, name: JS): never {
  host.metStranger(v);
  if ((name as JSSymbol).isOfClass) throwType("Cannot access static private method or accessor");
  if (v == null) notAnObject(v);
  throwAbout(About.Evaluating, (name as JSSymbol).isPrivateMethod ? "Cannot access private method or acessor" : "Cannot access invalid private field");
}

function isPlannedFor(v: JS, c: Cache, name: JS): boolean {
  "use inline";
  return isPlanned(v, c) && (c.isSingle || (name as JSSymbol).tag !== "");
}

export function getPrivate(v: JS, c: Cache, name: JS): JS {
  "use inline";
  if (isPlannedFor(v, c, name)) {
    const end = c.isGuessed ? guesses(v, c) : c.fits * Plan.Size;
    for (let i = 0; i < end; i += Plan.Size) {
      if (!isFittedCase(c, i, v)) continue;
      if (claimsHold(c, i)) return fittedAsPlanned(v, c, i);
      break;
    }
    if (c.ways > 0 && v instanceof Loose) {
      for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) if (isCase(c, i, v, v.ownShape)) return atLeast(v.slots, c.plan[i + Plan.What])[c.plan[i + Plan.At]];
    }
    if (!c.isOpen) unexpected();
  }
  if (isGeneral() && c.hasGist) {
    if (v instanceof Loose && v.ownShape === c.gists[c.place].shape && isSameWord(name, c.gists[c.place].value)) {
      const slot = c.gists[c.place].slot;
      if (slot < v.slots.length) return v.slots[slot];
    }
    rarely();
    return slowGetPrivate(v, c, name);
  }
  return v instanceof Loose && v.ownShape === c.own && isSameWord(name, c.value) ? v.slots[c.slot] : slowGetPrivate(v, c, name);
}

export function setPrivate(v: JS, c: Cache, value: JS, name: JS): void {
  "use inline";
  if (isPlannedFor(v, c, name)) {
    if (storedAsPlanned(v, c, value)) return;
    if (!c.isOpen) unexpected();
  }
  if (isGeneral() && c.hasGist) {
    if (v instanceof Loose && isSameWord(name, c.gists[c.place].value) && storedByGist(v, c, value)) return;
    rarely();
  } else if (v instanceof Loose && v.ownShape === c.own && isSameWord(name, c.value)) {
    return void (v.slots[c.slot] = value);
  }
  slowSetPrivate(v, c, value, name);
}

export function hasPrivate(v: JS, c: Cache, name: JS): boolean {
  "use inline";
  if (isPlannedFor(v, c, name)) {
    for (let i = 0; i < c.fits * Plan.Size; i += Plan.Size) if (isFittedCase(c, i, v)) return c.fitted[i + Plan.Way] === Way.Own;
    if (c.ways > 0 && v instanceof Loose) for (let i = 0; i < c.ways * Plan.Size; i += Plan.Size) if (isCase(c, i, v, v.ownShape)) return c.plan[i + Plan.Way] === Way.Own;
    if (!c.isOpen) unexpected();
  }
  return (v instanceof Loose && v.ownShape === c.own && isSameWord(name, c.value)) || findPrivate(v, c, name);
}

function findPrivate(v: JS, c: Cache, name: JS): boolean {
  "use noinline";
  const has = slowHasPrivate(v, name);
  if (!(v instanceof Loose) || (v.ownShape.isDict && !has)) return has;
  turnToName(c, name);
  if (has && (c.isFull || !isTaken(c.own))) c.own = v.ownShape;
  else noteAnother(c, v.ownShape, 0);
  return has;
}

function turnToName(c: Cache, name: JS): void {
  if (isSameWord(name, c.value)) return;
  c.own = c.other = c.known = NO_SHAPE;
  c.more?.forget(true);
  c.fill = 0;
  c.isFor(name as JSSymbol);
}

function isTaken(place: Shape): boolean {
  return place !== NO_SHAPE && !place.isReplaced;
}

function noteAnother(c: Cache, shape: Shape, slot: int): void {
  if (c.isFull) return;
  if (!c.isListed) noteKnowing(c);
  const more = (c.more ??= new MoreLoads());
  if (more.find(shape) < 0 && !more.add(shape, slot)) c.fill |= Fill.Full;
}

export function addPrivate(v: JS, c: Cache, value: JS, name: JS, kind: u16): void {
  "use inline";
  if (isPlannedFor(v, c, name)) {
    if (storedAsPlanned(v, c, value)) return;
    if (!c.isOpen) unexpected();
  }
  const o = v as JSObject;
  if (isGeneral() && c.hasGist) {
    if (o instanceof Loose && isSameWord(name, c.gists[c.place].value) && addedByGist(o, c, value)) return;
    rarely();
  } else if (o instanceof Loose && o.ownShape === c.other && isSameWord(name, c.value)) {
    return added(o, c, value);
  }
  slowAddPrivate(o, c, value, name, kind);
}

function rememberPrivate(c: Cache, o: JSObject, name: JS, slot: i32): void {
  turnToName(c, name);
  if (o instanceof Fitted) c.stage = stageOf(o);
  o.shape.permit(slot);
  if (o instanceof Loose && isTaken(c.own) && !c.isFull) return noteAnother(c, o.ownShape, slot);
  c.findsIn(o.shape, slot);
  c.show();
}

/** No slot is read by that. */
function rememberAccessor(c: Cache, o: JSObject, name: JS): void {
  turnToName(c, name);
  if (!(o instanceof Loose) || o.ownShape === c.other) return;
  if (isTaken(c.other)) noteAnother(c, o.ownShape, 0);
  else c.other = o.ownShape;
}

/** Of a field or a method, or -1 */
function slotNoted(o: Loose, c: Cache, name: JS): int {
  "use inline";
  const more = c.more, i = more !== null && c.own !== NO_SHAPE && isSameWord(name, c.value) ? more.find(o.ownShape) : -1;
  return i < 0 ? -1 : more!.whats[i] >> 3;
}

export function slowGetPrivate(v: JS, c: Cache, name: JS): JS {
  "use noinline";
  const noted = v instanceof Loose ? slotNoted(v, c, name) : -1;
  if (noted >= 0) return (v as Loose).slots[noted];
  const slot = privateSlot(v, name);
  if (slot < 0) lacksPrivate(v, name);
  const found = (v as JSObject).slot(slot);
  if (!(found instanceof Accessor)) {
    rememberPrivate(c, v as JSObject, name, slot);
    return found;
  }
  rememberAccessor(c, v as JSObject, name);
  if (found.getter === undefined) throwType("Trying to access an undefined private getter");
  return callGetter(found, v);
}

export function slowSetPrivate(v: JS, c: Cache, value: JS, name: JS): void {
  "use noinline";
  const noted = v instanceof Loose ? slotNoted(v, c, name) : -1;
  if (noted >= 0) return void ((v as Loose).slots[noted] = value);
  const slot = privateSlot(v, name);
  if (slot < 0) lacksPrivate(v, name);
  const o = v as JSObject;
  const flags = o.shape.flagsAt(slot);
  if ((flags & P.Writable) !== 0) rememberPrivate(c, o, name, slot);
  else if ((flags & P.Accessor) !== 0) rememberAccessor(c, o, name);
  if ((flags & P.Writable) !== 0) o.setSlot(slot, value);
  else if ((flags & P.Accessor) === 0 || !callSetter(o.slot(slot), v, value)) throwType("Trying to access an undefined private setter");
}

export function slowHasPrivate(v: JS, name: JS): boolean {
  "use noinline";
  if (!(v instanceof JSObject)) throwType(describe(v) + " is not an Object.");
  return privateSlot(v, name) >= 0;
}

/** `kind`: 0 field, 1 getter, 2 setter, 3 method, and 4 more for the second half of a pair. */
function slowAddPrivate(o: JSObject, c: Cache, value: JS, name: JS, kind: u16): void {
  "use noinline";
  if (o instanceof Loose && o.ownShape === c.other && isSameWord(name, c.value)) return added(o, c, value);
  const it = name as JSSymbol, isHalf = kind === 1 || kind === 2, isNew = kind !== 0 && kind !== 3 && partOfAccessor(it.held, (kind & 3) === 2) !== value;
  if (isNew) it.held = (kind & 3) === 1 ? new Accessor(value, partOfAccessor(it.held, true)) : new Accessor(partOfAccessor(it.held, false), value);
  if (kind === 3) it.held = value;
  else if (kind !== 0) turnToName(c, name);
  if (kind >= 4) return isNew ? o.setSlot(privateSlot(o, name), it.held) : undefined;
  if (isHalf) noteAnother(c, o.shape, 0);
  const isMet = isHalf || (isSameWord(name, c.value) && (c.isFull || (c.more !== null && c.more.find(o.shape) >= 0)));
  const isPlain = o instanceof Loose && (o.flags & (O.Extensible | O.Lazy | O.IsProto)) === O.Extensible && !observing.isClose;
  const after = isPlain ? o.shape.followedBy(it, flagsOfPrivate(kind)) : null;
  if (after !== null) grown(o as Loose, after, (after.count - 1) & 0xffff, isHalf ? it.held : value);
  else appendPrivate(o, isHalf ? it.held : value, it, kind);
  const before = o.shape.above;
  if ((isMet && (isHalf || after !== null)) || before === null || (o.flags & O.IsProto) !== 0) return;
  turnToName(c, name);
  if (isTaken(c.other)) noteAnother(c, c.other, 0);
  c.addsTo(before, o.shape, o.shape.count - 1);
  c.show();
}

function appendPrivate(o: JSObject, value: JS, name: JSSymbol, kind: u16): void {
  if ((o.flags & O.Extensible) === 0) o.explainRefusal(kind === 0 ? "add private field to a" : "add private method to a");
  if (!conventions.addsPrivateToAll && !o.isExtensible()) {
    throwType("Attempting to define private " + (kind === 0 ? "field" : "method") + " on object that is not extensible.");
  }
  if (privateSlot(o, name) >= 0) throwAbout(About.Evaluating, kind === 0 ? "Cannot redefine existing private field" : "Cannot install same private methods on object more than once");
  if ((o.flags & O.Lazy) !== 0) o.getOwn("length");
  o.append(name, value, flagsOfPrivate(kind));
}

export function flagsOfPrivate(kind: int): u8 {
  return kind === 0 ? P.Writable : kind === 3 ? 0 : P.Accessor;
}

export function defineMethod(o: JS, key: JS, fn: JS, how: u16): void {
  if (how === 4) return initElem(o as JSObject, key, fn);
  const flags = P.Configurable | (how >= 4 ? P.Enumerable : 0);
  const both = Has.Configurable | Has.Enumerable;
  const kind = how & 3;
  const desc = kind === 0 ? dataDesc(fn, flags | P.Writable) : new Desc(both | (kind === 1 ? Has.Get : Has.Set), flags, undefined, kind === 1 ? fn : undefined, kind === 2 ? fn : undefined);
  (o as JSObject).defineOrThrow(toKey(key), desc);
}

// ── names ──

export function uninitialized(name: JS): never {
  "use cold";
  if (name === "this") throwReference("'super()' must be called in derived constructor before accessing |this| or returning non-object.");
  const e = realm.newError(realm.referenceErrorProto, "Cannot access '" + (name as string) + "' before initialization.");
  e.about = About.Unset;
  throw e;
}

function notDefined(key: Key): never {
  throwReference(keyInMessage(key) + " is not defined");
}

function valueOfUnset(i: Import): JS {
  "use cold";
  "use noinline";
  return i.whenUnset();
}

export function importedValue(i: Import): JS {
  const v = i.vars[i.index];
  return v === TDZ ? valueOfUnset(i) : v;
}

export function rememberGlobal(c: Cache, holder: Loose, slot: int): void {
  c.holder = holder;
  c.findsIn(holder.shape, slot);
}

/** Of one that is not expected to change. */
export function getSteadyGlobal(c: Cache, orUndefined: boolean): JS {
  "use inline";
  const value = c.gists[c.place].value;
  if (value !== EMPTY) return value;
  rarely();
  return watchGlobal(c, orUndefined);
}

function watchGlobal(c: Cache, orUndefined: boolean): JS {
  "use noinline";
  if (c.holder.ownShape !== c.own) {
    const found = slowGetGlobal(c, orUndefined);
    if (c.holder.ownShape !== c.own) return found;
  }
  const value = c.holder.slots[c.slot];
  if (c.changes === MOST_CHANGES) return value;
  if (!isSameWord(c.value, value)) c.changes++;
  c.holder.watch(c.slot);
  c.known = c.own = c.holder.ownShape;
  c.value = value;
  dependOnProtos(c);
  display(c, false);
  return value;
}

function isStillSo(c: Cache, sandbox: Loose): boolean {
  "use inline";
  return c.other === sandbox.ownShape && c.after === realm.global.ownShape;
}

function noteSandbox(c: Cache, sandbox: Loose, slot: u32, slotBehind: int): void {
  c.holder = NOBODY;
  c.known = realm.global.ownShape;
  c.other = slot < FAR || slot === NOWHERE ? sandbox.ownShape : NO_SHAPE;
  c.otherSlot = slot & FAR;
  c.findsIn(realm.behind.ownShape, slotBehind < 0 ? FAR : slotBehind);
}

function rememberInSandbox(c: Cache, sandbox: Loose): void {
  const slot = sandbox.ownShape.find(c.key), behind = realm.behind.ownShape.find(c.key);
  if (c.key === "NaN" || c.key === "Infinity") return;
  if (slot >= 0) return void ((sandbox.ownShape.flagsAt(slot) & P.Accessor) === 0 && noteSandbox(c, sandbox, slot, -1));
  if (behind < 0 || (realm.behind.ownShape.flagsAt(behind) & P.Accessor) !== 0 || !isPlainChain(sandbox) || sandbox.has(c.key)) return;
  consult(sandbox, null, c.key);
  dependOnProtos(c);
  noteSandbox(c, sandbox, NOWHERE, behind);
}

function rememberStoreInSandbox(c: Cache, sandbox: Loose): void {
  const first = sandbox.ownShape, second = realm.behind.ownShape, slot = first.find(c.key), behind = second.find(c.key);
  if (slot < 0 || behind < 0 || (first.flagsAt(slot) & second.flagsAt(behind) & P.Writable) === 0) return;
  if (((first.flagsAt(slot) | second.flagsAt(behind)) & (P.Watched | P.Accessor)) !== 0) return;
  first.permit(slot);
  second.permit(behind);
  noteSandbox(c, sandbox, slot, behind);
}

export function slowGetGlobal(c: Cache, orUndefined: boolean): JS {
  "use noinline";
  const sandbox = realm.sandbox;
  if (sandbox !== null && isStillSo(c, sandbox)) {
    if (c.otherSlot !== FAR) return sandbox.slots[c.otherSlot] === sandbox ? realm.global : sandbox.slots[c.otherSlot];
    if (c.own === realm.behind.ownShape) return realm.behind.slots[c.slot];
  }
  stopAt(c);
  const source = runningFunction()?.code.source;
  const original = source?.isInternal === true ? host.originalGlobal(c.key, source!.isNative || shielding.isTotal) : -1;
  if (original >= 0) {
    rememberGlobal(c, realm.originals, original);
    return realm.originals.slots[original];
  }
  const lexical = source?.isInternal === true ? -1 : realm.lexicals.shape.find(c.key);
  if (lexical >= 0) {
    const v = realm.lexicals.slots[lexical];
    if (v === TDZ) uninitialized(c.key);
    rememberGlobal(c, realm.lexicals, lexical);
    return v;
  }
  const find = realm.find;
  if (find !== null) {
    const v = find(c.key);
    if (sandbox !== null) rememberInSandbox(c, sandbox);
    return v !== EMPTY ? v : orUndefined ? undefined : notDefined(c.key);
  }
  const slot = realm.global.shape.find(c.key);
  if (slot >= 0 && (realm.global.shape.flagsAt(slot) & P.Accessor) === 0) rememberGlobal(c, realm.global, slot);
  if (!realm.global.has(c.key)) return orUndefined ? undefined : notDefined(c.key);
  return realm.global.getProp(c.key);
}

export function slowSetGlobal(c: Cache, value: JS, strict: boolean): void {
  "use noinline";
  const sandbox = realm.sandbox;
  if (sandbox !== null && isStillSo(c, sandbox) && c.own === realm.behind.ownShape) {
    return void (sandbox.slots[c.otherSlot] = realm.behind.slots[c.slot] = value);
  }
  stopAt(c);
  const holder = realm.lexicals.shape.find(c.key) >= 0 ? realm.lexicals : realm.global;
  const slot = holder.shape.find(c.key);
  if (holder === realm.lexicals) {
    if (holder.slot(slot) === TDZ) uninitialized(c.key);
    if ((holder.shape.flagsAt(slot) & P.Writable) === 0) throwType(READ_ONLY);
  }
  if (slot >= 0 && (holder.shape.flagsAt(slot) & P.Writable) !== 0) {
    rememberGlobal(c, holder, slot);
    holder.shape.permit(slot);
  }
  if (strict && !holder.has(c.key)) notDefined(c.key);
  setV(holder, c.key, value, strict);
  if (sandbox !== null && holder !== realm.lexicals) rememberStoreInSandbox(c, sandbox);
}

function isUnscopable(o: JSObject, name: Atom): boolean {
  const list = getNamed(o, symUnscopables);
  return list instanceof JSObject && toBoolean(list.getProp(name));
}

/** The `Scope` or the object that has `name`, or undefined. */
export function resolve(from: Scope, name: Atom): JS {
  for (let s: Scope | null = from; s !== null; s = s.parent) {
    const kind = s.info.kind;
    if (kind === ScopeKind.Global) break;
    const i = s.info.names.indexOf(name);
    if (i >= 0 && s.info.kinds[i] !== BindingKind.FunctionName) return s;
    const o = kind === ScopeKind.Block ? undefined : s.vars[0];
    if (o instanceof JSObject && hasNamed(o, name) && (kind !== ScopeKind.With || !isUnscopable(o, name))) return o;
    if (i >= 0) return s;
  }
  return realm.lexicals.hasOwn(name) ? realm.lexicals : hasNamed(realm.global, name) ? realm.global : undefined;
}

/** The object with what an eval has added to one of the first `count` scopes, if it has `name`. */
export function holderOfAdded(from: Scope, name: Atom, count: u16): JSObject | undefined {
  "use noinline";
  let s: Scope | null = from;
  for (let i = 0; i < count && s !== null; i++, s = s.parent) {
    const o = s.info.kind === ScopeKind.EvalVars ? s.vars[0] : undefined;
    if (o instanceof JSObject && o.has(name)) return o;
  }
  return undefined;
}

function isLeftToProxy(holder: JSObject, name: Atom): boolean {
  let o: JSObject | null = holder;
  while (o !== null && !(o instanceof ProxyObject)) o = o.shape.proto;
  if (o === null) return false;
  for (let at = holder; at !== o; at = at.shape.proto!) if (at.hasOwn(name)) return false;
  return true;
}

export function getResolved(holder: JS, name: Atom, orUndefined: boolean, strict: boolean): JS {
  let v: JS;
  if (holder instanceof Scope) v = holder.vars[holder.info.names.indexOf(name)];
  else if (!(holder instanceof JSObject)) return realm.find !== null ? slowGetGlobal(new Cache(name), orUndefined) : orUndefined ? undefined : notDefined(name);
  else if ((conventions.readsNamesAtOnce && isLeftToProxy(holder, name)) || hasNamed(holder, name)) v = getNamed(holder, name);
  else return (conventions.readsNamesAtOnce ? !orUndefined : strict) ? notDefined(name) : undefined;
  if (v === TDZ) uninitialized(name);
  return v instanceof Import ? importedValue(v) : v;
}

export function setResolved(holder: JS, name: Atom, value: JS, strict: boolean): void {
  if (holder instanceof Scope) {
    const i = holder.info.names.indexOf(name);
    const kind = holder.info.kinds[i];
    const now = holder.vars[i];
    if (now === TDZ) uninitialized(name);
    if (now instanceof Import) importedValue(now);
    if (kind === BindingKind.FunctionName && !strict) return;
    if (kind >= BindingKind.Const && kind <= BindingKind.Import) throwType(READ_ONLY);
    variableChanges(holder.vars, i);
    noteChanging(holder.info, i);
    holder.vars[i] = value;
  } else if (holder === realm.lexicals) {
    slowSetGlobal(new Cache(name), value, strict);
  } else {
    if (!(holder instanceof JSObject && hasNamed(holder, name)) && strict) notDefined(name);
    setNamed((holder ?? realm.global) as JSObject, name, value, strict);
  }
}

/** What eval adds to the variables of a function. */
export class EvalVariables extends Loose {}

export function thisOfResolved(holder: JS): JS {
  const isWith = holder instanceof JSObject && !(holder instanceof EvalVariables) && holder !== realm.global && holder !== realm.lexicals;
  return isWith ? holder : undefined;
}

export function deleteName(from: Scope, name: Atom): boolean {
  const holder = resolve(from, name);
  return holder === undefined || (holder instanceof JSObject && holder !== realm.lexicals && holder.delete(name));
}
