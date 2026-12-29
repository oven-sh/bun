// The static half of the bridge in an open program. Whatever crosses is dynamic, so a request costs inference nothing.

/** The compiler fills in every built-in of the image. The engine names one by its position. */
const BUILTINS = [];
/** The function of a built-in that only the engine has. */
const forwarded = function callee(...args) {
  "use factory";
  "use rare";
  return new.target ? newInEngine(new.target, callee, args) : callInEngine(callee, this, args);
};
function newInEngine(target, F, args) {
  const made = target === F ? newFromCopies(F, args) : undefined;
  return made === undefined ? engine("construct", target, F, ...args) : made;
}
const forwardedMethod = function callee(...args) {
  "use rare";
  return callInEngine(callee, this, args);
};
// The two most frequent requests.
function callInEngine(f, self, args) {
  "use reserve";
  if (!engineLeads) (handOver(), replayChanges());
  const receiver = sendable(self);
  for (let i = 0; i < args.length; i++) $put(args, i, sendable($at(args, i)));
  $c_host_text("call");
  try {
    (send(f), send(receiver));
    for (const value of args) send(value);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
function getInEngine(handle, key) {
  "use reserve";
  if (readsAtOnce(handle, key)) return takeRead();
  const word = readWord(handle, key);
  if (word !== undefined) return word;
  (giveContext(), $c_host_text("get"), $c_host_reference(Tag.HOST, handle.$$id));
  try {
    typeof key === "string" ? ($c_host_number(Tag.STRING), $c_host_text(key)) : send(key);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
function newHandle(id, isFunction) {
  "use reserve";
  const handle = !isFunction
    ? $c_dyn_exotic($c_dyn_blank_handle(), 1)
    : $c_dyn_exotic(function self(...args) {
        "use factory";
        "use rare";
        // By its own name, it would be taken for a static function.
        const callee = $any(self);
        if (new.target) return newInEngine(new.target, callee, args);
        const given = n => (n < args.length ? $at(args, n) : undefined);
        const result = accessAtOnce(callee, this, given(0), given(1), given(2));
        if (result === result) return result < Infinity ? result : undefined;
        const [kind, f] = [walkerOf(callee, this), given(0)];
        if (kind && $is(this, "host") && typeof f === "function" && !$is(f, "host"))
          return walkHost(kind, this, f, args.length > 1, given(1));
        if (__inParts && typeof f === "function" && !$is(f, "host") && isLongView(this)) {
          const name = engine("nameOfViewWalker", callee, this);
          if (typeof name === "string") return walkView(name, $any(this), $any(args.length > 1 ? [f, given(1)] : [f]));
        }
        return callInEngine(callee, this, args);
      }, 1);
  return ((handle.$$id = id), handle);
}
const idOf = handle => handle.$$id;
const builtinAt = position => BUILTINS[position];
/** A handle that has the private fields of its object, or what waits for that, has to live as long as that does. */
const isPinned = handle => !!(handle.$$isPinned || handle.$$waiter || handle.$$followers?.length);
function preparePrivate(o, isPresent, isBrand) {
  if ($is(o, "host")) o.$$isPinned = true;
  if (isPresent)
    throwAbout(
      (isBrand
        ? "Cannot install same private methods on object more than once"
        : "Cannot redefine existing private field") + QUOTES_CALLER,
    );
}
/** A static promise in place of one of the engine, so that waiting for that exposes nothing. */
const ownPromise = x => ($is(x, "host") && $c_host_is_promise(x.$$id | 0) ? followerOf(x) : x);
function followerOf(handle) {
  "use shared";
  const follower = newPromise();
  if ($c_host_read_result(handle.$$id | 0)) return (fulfill(follower, takeRead()), follower);
  const followers = listOnly((handle.$$followers ??= $any([])));
  $push(followers, follower);
  try {
    return (giveContext(), $c_host_watch(handle.$$id | 0) || engine("watch", handle), follower);
  } catch (error) {
    // It would take the turn of the next one.
    throw (followers.length && $pop(followers), error);
  }
}
function stepInStream(next, source) {
  "use shared";
  if (!$is(source, "host") || source.$$waiter) return $call(next, source);
  const promise = (source.$$waiter = newPromise());
  try {
    return (advanceInEngine(hostOnly(next), source), promise);
  } catch (error) {
    throw ((source.$$waiter = undefined), error);
  }
}
function advanceInEngine(next, source) {
  "use reserve";
  const [method, id] = [next.$$id, source.$$id];
  (giveContext(), $c_host_text("advance"), $c_host_reference(Tag.HOST, id));
  ($c_host_reference(Tag.HOST, method), $c_host_reference(Tag.HOST, id));
  try {
    awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
function settleFollower(handle, outcome, value) {
  const waiter = handle.$$waiter;
  if (!waiter) {
    const followers = handle.$$followers;
    // The request for this may have thrown once the engine had served it.
    return void (followers?.length && settleNow($shift(listOnly(followers)), !!outcome, value));
  }
  handle.$$waiter = undefined;
  settleNow(waiter, !!outcome, outcome === 1 ? { value, done: false } : value);
}

const kindOfBuffer = o => "buffer";
function sendObject(o) {
  "use reserve";
  exposesObjects = true;
  // See static_tier/borrowers.h. Once `staysAttached` has returned, a view that a native call has also has its buffer.
  if (__inParts && $is(o, "typed") && (staysAttached(o), $c_dyn_send_view(o))) return;
  let id = exposedIds.get(o);
  const isNew = id === undefined;
  if (id === undefined) {
    exposed.set((id = newId()), o);
    try {
      exposedIds.set(o, id);
    } catch (error) {
      throw (exposed.delete(id), error);
    }
  }
  const isDecorated = mayBeDecorated(o) && isCopiedKind(o) && (hasDecorated = o.$$wasDecorated = true);
  if (isDecorated) ($c_host_reference(Tag.STATIC, id), $c_host_text("decorated"));
  $c_host_reference(Tag.STATIC, id);
  const prototype = $prototypeOf(o);
  if ($is(o, "typed")) sendView(o, prototype === Buffer.prototype && isBytes(o) ? "Buffer" : o.$$kindOfArray);
  else if (isProxy(o) && !$hasOwn(o, "$$primitive")) sendProxy(o);
  else if ($is(o, "array"))
    ($c_host_text(prototype === Array.prototype ? "usual array" : "array"), $c_host_number(o.length));
  else if ($hasOwn(o, "$$twinAt")) sendCopy("twin", o.$$twinIn, o.$$twinAt);
  else if (typeof o === "function" && prototype !== Function.prototype && isForeign(innermostOf(o))) sendBound(o);
  else if (typeof o === "function") $c_host_text($c_dyn_is_constructor(o) ? "function" : "method");
  else if (isUsualObject(o)) $c_host_text("usual object");
  else if ($hasOwn(o, "$$view")) sendView(o.$$view, "DataView");
  else if ($hasOwn(o, "$$detached") && o.$$detached) sendCopy("detached");
  else if ($hasOwn(o, "$$bytes")) sendBuffer(o, id);
  else if ($hasOwn(o, "$$pattern")) sendPattern(o.$$pattern, o.$$lastIndex);
  else if ($hasOwn(o, "$$primitive")) ($c_host_text("primitive"), send(o.$$primitive), $c_host_number(Tag.END));
  else if ($hasOwn(o, "$$time")) (__mentions.vm && shareDate(o), sendCopy("date", o.$$time));
  else if ($hasOwn(o, "$$isCopied") && o.$$send) o.$$send();
  else if ($hasOwn(o, "$$handled")) sendPromise(o);
  else if (__inParts && isNew && awaitedClasses && awaitedClassOf(o)) sendInstance(o);
  else $c_host_text(isRealError(o) ? "error" : "object");
  // A copy must not have its prototype of the main realm again, not even until it has asked.
  if (!isDecorated) return;
  send($is(prototype, "host") ? prototype : prototype && undefined);
  (sendPrimitive(!!($state(o) & CLOSED)), $c_host_number(Tag.END));
}
/** The last of the classes of the library that the engine hears of with their first instance. Each has the one before. */
let awaitedClasses;
function awaitedClassOf(o) {
  "use reserve";
  "use shared";
  for (; $is(o, "object") && !$is(o, "host"); o = $prototypeOf(o))
    for (let it = awaitedClasses; it; it = it.earlier) if (it.prototype === o) return it;
}
/** See expectInstances in engine.js. */
function sendInstance(o) {
  "use reserve";
  "use shared";
  "use rare";
  for (let it; (it = awaitedClassOf(o)); it.prototype = undefined)
    $c_host_leave_note("noteInstance", textOnly(it.path));
  $c_host_text(isRealError(o) ? "error" : "object");
}
const isForeign = x => $is(x, "host") && $c_host_origin(x.$$id | 0) === Origin.FOREIGN;
function innermostOf(f) {
  "use reserve";
  "use shared";
  while (typeof f === "function" && !$is(f, "host") && $hasOwn(f, "$$boundTarget")) f = f.$$boundTarget;
  return f;
}
/** The engine takes the realm of a wrapper from its target. */
function sendBound(f) {
  "use reserve";
  "use shared";
  "use rare";
  ($c_host_text("bound"), send(innermostOf(f)), sendPrimitive(!!$c_dyn_is_constructor(f)), $c_host_number(Tag.END));
}
/** Once it has had some, the engine may have to remove them. */
const mayBeDecorated = o =>
  $is(o, "list") ||
  typeof o === "function" ||
  !$c_dyn_is_bare(o) ||
  !isBuiltin($prototypeOf(o) ?? o) ||
  (hasDecorated && $hasOwn(o, "$$wasDecorated"));
let hasDecorated = false;
function sendPattern({ source, flags }, lastIndex) {
  "use reserve";
  ($c_host_text("pattern"), sendPrimitive(source), sendPrimitive(flags));
  // That could lead back here.
  const isNested = $is(lastIndex, "object") && (isProxy(lastIndex) || $hasOwn(lastIndex, "$$pattern"));
  (send(isNested ? 0 : lastIndex), $c_host_number(Tag.END));
}
/** Not the elements, which its class makes. */
function decorationsOf(o) {
  "use shared";
  if ($is(o, "typed") || isProxy(o)) return $c_dyn_added_keys(o);
  const [keys, text] = [$c_dyn_keys(o, 7), $hasOwn(o, "$$primitive") && o.$$primitive];
  for (let n = typeof text === "string" ? text.length : 0; n > 0; n--) $shift(keys);
  return keys;
}
function listDecorations(o) {
  "use reserve";
  "use shared";
  const items = [sendable($prototypeOf(o))];
  for (const name of listOnly(decorationsOf(o))) {
    const key = keyOnly(name);
    const flags = $c_dyn_flags(o, key);
    ($push(items, key), $push(items, flags));
    if (flags < ACCESSOR) $push(items, sendable(o[key]));
    else ($push(items, $c_dyn_own(o, key)[0]), $push(items, $c_dyn_own(o, key)[1]));
  }
  $c_host_text("list");
  try {
    for (const item of items) send(item);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
/** How many are inside the outermost one. */
let sentProxies = 0;
function sendProxy(o) {
  "use reserve";
  "use shared";
  "use rare";
  const before = sentProxies;
  if (before > 4096) return sendCopy("too deep");
  sentProxies = (before + 1) | 0;
  const handler = o.$$handler;
  try {
    ($c_host_text(handler ? "proxy" : "revoked"), send(o.$$target), send(handler));
    (sendPrimitive(o === environment), $c_host_number(Tag.END));
  } finally {
    if (!before) sentProxies = 0;
  }
}
function revokeProxy(proxy) {
  "use shared";
  proxy.$$handler = null;
  if (exposesObjects && exposedIds.has(proxy)) engine("list", proxy);
}
/** The engine makes its own object from the slots of such a one, and has to ask for the rest. */
const isCopiedKind = o =>
  $is(o, "typed") || (typeof o === "object" && !$is(o, "list") && !isUsualObject(o) && hasCopiedSlots(o));
const hasCopiedSlots = o =>
  $c_dyn_has_slots(o) &&
  ($hasOwn(o, "$$handled") ||
    $hasOwn(o, "$$bytes") ||
    $hasOwn(o, "$$time") ||
    $hasOwn(o, "$$pattern") ||
    $hasOwn(o, "$$view") ||
    $hasOwn(o, "$$primitive") ||
    ($hasOwn(o, "$$isCopied") && !$hasOwn(o, "$$number") && !$hasOwn(o, "$$file") && !!o.$$send));
/** After a timeout or an overflow in the middle of one, the engine may have another prototype than static code. */
let unfinishedReparentings = 0;
/** A context of node:vm may have the engine's object already, so that is cut off from the main realm first, and joined to it last. */
function reparentWithEngine(o, proto) {
  "use shared";
  "use rare";
  const isExposed = exposedIds.has(o);
  const crossesAsCopy = isExposed && isCopiedKind(o);
  const isCopied = crossesAsCopy || (isExposed && mayHaveOldCopy(o));
  if (!isCopied && !$hasOwn(o, "$$real")) {
    if (isExposed) engine("reparented");
    return void (isRemote(o) || $c_dyn_set_prototype(o, proto));
  }
  const mayCutOff = $prototypeOf(o) !== null && !leadsToBuiltin(proto);
  unfinishedReparentings = (unfinishedReparentings + 1) | 0;
  let hasCopy = false;
  try {
    if (mayCutOff) hasCopy = tellPrototype(o, proto, isCopied, crossesAsCopy);
  } catch (error) {
    // Only the copy may have changed, so it has to ask when it next crosses.
    if (isCopied) hasDecorated = o.$$wasDecorated = true;
    throw error;
  }
  // Either request makes the wrappers forget their prototypes.
  if (isExposed && !(mayCutOff && isCopied)) engine("reparented");
  if (!isRemote(o)) $c_dyn_set_prototype(o, proto);
  if (!mayCutOff) {
    const staysCopied = crossesAsCopy && proto !== Object.prototype && !$hasOwn(o, "$$isCopied");
    tellPrototype(o, proto, isCopied, staysCopied || (isCopied && isCopiedKind(o)));
  } else if (hasCopy && !crossesAsCopy && isCopiedKind(o)) tellPrototype(o, proto, true, true);
  unfinishedReparentings = (unfinishedReparentings - 1) | 0;
}
/** One that would cross as a wrapper now may have crossed with another prototype. */
const mayHaveOldCopy = o =>
  $hasOwn(o, "$$isCopied") ||
  (typeof o === "object" && !$is(o, "list") && $c_dyn_has_slots(o) && $prototypeOf(o) === Object.prototype);
/** Crossing renews the properties of a copy, but must not make a wrapper in its place. Returns whether there is a copy. */
function tellPrototype(o, proto, isCopied, crosses) {
  "use shared";
  "use rare";
  if ($hasOwn(o, "$$real") && o.$$real && !leadsToBuiltin(proto)) engine("reparented", o.$$real, proto);
  return isCopied && !!engine("reparented", crosses ? o : exposedIds.get(o), proto);
}
function shareDate(date) {
  "use reserve";
  if ($c_host_has_realms()) sharesDates = date.$$isShared = true;
}
function syncTime(date, hasChanged) {
  "use shared";
  const id = exposedIds.get(date);
  if (id !== undefined) date.$$time = $c_host_sync_time(id | 0, numberOnly(date.$$time), +hasChanged);
}
/** The URLs and queries whose copies need their whole text, if any. The engine tells of its own changes, in `tell_changed_texts`. */
let changedTexts;
/** The one that is given what its copy has. */
let renewedText;
function noteChangedText(o) {
  "use reserve";
  "use shared";
  if (o === renewedText) return;
  if (exposedIds.has(o)) ($push((changedTexts ??= []), o), (o.$$isCopied = TextCopy.BEHIND));
  else o.$$isCopied = TextCopy.NONE;
}
/** The copies repeat the change before the engine next runs. If too many are waiting, they get the whole text. */
function noteChangedQuery(query, change, name, text) {
  "use reserve";
  "use shared";
  if (query.$$isCopied === TextCopy.CURRENT) repeatChange(query, exposedIds.get(query), change, name, text);
  const id = query.$$idOfURL;
  if (!(id > 0)) return;
  const url = ownerOfQuery(query, id);
  if (url && url.$$isCopied === TextCopy.CURRENT) repeatChange(url, id, change, name, text);
  // It is negative until the copy has got the whole text.
  else query.$$idOfURL = url ? -id : 0;
}
/** The id may have been used again. */
function ownerOfQuery(query, id) {
  "use inline";
  const url = exposed.get(id);
  return url && $hasOwn(url, "$$query") && url.$$query === query && url;
}
/** That of the exposed URL whose query it is, or 0. */
function idOfURL(query) {
  "use reserve";
  "use shared";
  const id = query.$$idOfURL < 0 ? -query.$$idOfURL : query.$$idOfURL;
  return id && ownerOfQuery(query, id) ? id : 0;
}
/** If its query is exposed and may have properties, that crosses with it. */
function sendWithQuery(url, href) {
  "use reserve";
  "use shared";
  linkQuery(url);
  const id = exposedIds.get(url.$$query);
  if (!id || !mayBeDecorated(url.$$query)) return sendCopy("url", href, true, id);
  ($c_host_text("url"), sendPrimitive(href), sendPrimitive(true), send(url.$$query), $c_host_number(Tag.END));
}
function repeatChange(o, id, change, name, text) {
  "use reserve";
  "use shared";
  if (o === renewedText) return;
  const isStep = change !== TextChange.WHOLE && change !== TextChange.SORT;
  if (!id || !isStep || !$c_host_change_text(id | 0, change | 0, textOnly(name), textOnly(text))) noteChangedText(o);
}
/** If it does not, the copy of the query needs no text. */
function changesQuery(url, href) {
  "use shared";
  if (url.$$query.$$isChanged && url !== renewedText) return true;
  return $c_url_part(hrefOf(url), SEARCH, 0, "") !== $c_url_part(textOnly(href), SEARCH, 0, "");
}
/** The query keeps the URL, since only the copy of that leads to the query that a script may have taken from it. */
function linkQuery(url) {
  "use reserve";
  "use shared";
  const id = url.$$query && exposedIds.get(url);
  if (id) [url.$$query.$$idOfURL, url.$$query.$$keptURL] = [id, url];
}
function sendChangedTexts(all) {
  "use reserve";
  "use shared";
  changedTexts = undefined;
  for (let n = 0; n < all.length; n++) {
    const o = $at(all, n);
    const id = exposedIds.get(o);
    o.$$isCopied = id ? TextCopy.CURRENT : TextCopy.NONE;
    if (!id) continue;
    const query = o.$$query;
    if (query) query.$$idOfURL = id;
    const href = o.$$href;
    const pairs = href === undefined ? pairsOf(o) : query?.$$isChanged ? pairsOf(query) : undefined;
    if (!pairs || isShortURL(href ?? "", pairs)) {
      $c_host_change_text(id | 0, TextChange.WHOLE, textOnly(href === undefined ? textOfQuery(o) : hrefOf(o)), "");
      continue;
    }
    // This is in the middle of a message, and making a long text may throw.
    $c_host_change_text(id | 0, TextChange.WHOLE, textOnly(href ?? ""), "");
    $c_host_change_text(id | 0, TextChange.NO_PAIRS, "", "");
    for (let i = 0; i + 1 < pairs.length; i += 2)
      $c_host_change_text(id | 0, TextChange.PAIR, textOnly($at(pairs, i)), textOnly($at(pairs, i + 1)));
  }
}
function isShortURL(href, pairs) {
  "use reserve";
  "use shared";
  let length = textOnly(href).length;
  for (let n = 0; n < pairs.length && length < 16384; n++) length += textOnly($at(pairs, n)).length + 1;
  return length < 16384;
}
/** A loop that fills a query reads a property in each turn. Only a getter, a trap or a copy could show that the query is behind. */
function catchUpFor(given, name) {
  "use shared";
  const key = keyOnly(name);
  for (let o = given; $is(o, "object"); o = $prototypeOf(o)) {
    if ($is(o, "host") || isExotic(o) || key === "stack") return engine("touch");
    const flags = $c_dyn_flags(o, key);
    if (flags < 0) continue;
    const value = flags < ACCESSOR && $c_dyn_own(o, key);
    return (flags >= ACCESSOR || ($is(value, "object") && $hasOwn(value, "$$isCopied"))) && engine("touch");
  }
}
/** Does to a query, or to that of a URL, what the engine has done to its copy. */
function takeSteps(o, values) {
  "use shared";
  const query = $hasOwn(o, "$$pairs") ? o : (o.$$query ?? addQuery(o));
  const outer = renewedText;
  try {
    renewedText = o;
    for (let n = 2; n + 2 < values.length; n += 3) {
      const [change, name, text] = [
        numberOnly($at(values, n)),
        textOnly($at(values, n + 1)),
        textOnly($at(values, n + 2)),
      ];
      if (change === TextChange.APPEND) addPair(query, name, text);
      else if (change === TextChange.SET) setPair(query, name, text);
      else if (change === TextChange.SORT) sortPairs(query);
      else
        keepPairs(
          query,
          (pairs, i) => $at(pairs, i) !== name || (change !== TextChange.DELETE && $at(pairs, i + 1) !== text),
        );
      afterChangeOfQuery(query, change, name, text);
    }
  } finally {
    renewedText = outer;
  }
}
function renewIfUnchanged(o, kind, values) {
  "use shared";
  if (kind === null) return takeSteps(o, values);
  // Such a copy has all that the program has done to the original.
  const isFollowed = (kind === "url" || kind === "query") && o.$$isCopied !== TextCopy.NONE;
  if (!isFollowed && values.length > 3 && !sameValueZero(stateOfOriginal(o, kind), values[3])) return false;
  const outer = renewedText;
  try {
    renewedText = o;
    return (renew(o, kind, values[2]), true);
  } finally {
    renewedText = outer;
  }
}
function renew(o, kind, state) {
  "use shared";
  if (kind === "date") o.$$time = numberOnly(state);
  else if (kind === "properties") o.$$ownProperties?.adopt();
  else if (kind === "pattern" && $prototypeOf(o) !== RegExp.prototype)
    defineOwn(o, "lastIndex", { __proto__: null, value: state });
  else if (kind === "url") changeURL(o, validURL(wellFormed(state)));
  else if (kind !== "query") o.lastIndex = state;
  else (replaceQuery(o, textOnly(state)), (o.$$isChanged = true), afterChangeOfQuery(o, TextChange.WHOLE, "", ""));
}
const stateOfOriginal = (o, kind) =>
  kind === "date" ? o.$$time : kind === "query" ? textOfQuery(o) : kind === "url" ? hrefOf(o) : o.lastIndex;
const keysToSend = o =>
  isOrdinaryData(o) && !isBuiltin(o) && (!$is(o, "list") ? ownKeys(o) : $isRegular(o) && $c_dyn_added_keys(o));
const flagsToSend = (o, key) => $c_dyn_flags(o, key);
const onlyWrapped = () => o => ($is(o, "object") && !$is(o, "typed") && !isExotic(o) ? o : undefined);
const isRealError = o => $hasOwn(o, "$$error");
const flavorOf = f =>
  $hasOwn(f, "$$firstFlavor") ? numberOnly(f.$$firstFlavor) : $max(FUNCTION_PROTOTYPES.indexOf($prototypeOf(f)), 0);
function keepFlavor(f, proto) {
  if (!$hasOwn(f, "$$boundTarget") && (flavorOf(f) || FUNCTION_PROTOTYPES.indexOf(proto) > 0))
    f.$$firstFlavor = flavorOf(f);
}
/** Comes before an object gets another prototype. As a rule, one of a built-in tells what the object is. */
function keepKind(o, proto) {
  "use shared";
  if (typeof o === "function") return keepFlavor(o, proto);
  if (!proto || !isBuiltin(proto)) return;
  if (isBytes(o) && (proto === Buffer.prototype || proto === Uint8Array.prototype)) return;
  if ($is(o, "typed") || hasCopiedSlots(o) || (proto === Object.prototype && isRealError(o)))
    hasDecorated = o.$$wasDecorated = true;
}
const isUsualObject = o => $prototypeOf(o) === Object.prototype && !(hasDecorated && $hasOwn(o, "$$wasDecorated"));
function contentsOf(o) {
  "use shared";
  if (!isMap(o) && !isSet(o)) return weakTargetOf(o) || (isCursor(o) && restOf(o));
  const items = [];
  if (isMap(o)) $call(Map.prototype.forEach, o, (value, key) => void $push(items, [key, value]));
  else $call(Set.prototype.forEach, o, value => void $push(items, value));
  return items;
}
function skipMembers(o, at, end) {
  "use rare";
  if (!Array.isArray(o)) for (; at < end; at++) o.$$step();
  else while (at < end && !Object.hasOwn(o, at)) at++;
  return at;
}
function sendBuffer(o, id) {
  "use reserve";
  const isPinned = staysAttached(o);
  if (isPinned) ($c_host_text("pinned"), $c_host_reference(Tag.STATIC, id));
  ($c_host_text(kindOfBuffer(o)), $c_host_bytes(o.$$bytes));
  if (isPinned) $c_host_number(Tag.END);
}
function sendView(view, name) {
  "use reserve";
  const buffer = bufferOf(view);
  $c_host_text("view");
  sendPrimitive(name);
  sendObject(objectOnly(buffer));
  (sendPrimitive($c_bytes_offset(view, buffer.$$bytes)), sendPrimitive(view.length), $c_host_number(Tag.END));
}
/** The engine's object, for whatever the static one in front of it does not do. The engine sees only that one. */
function realOf(o) {
  "use shared";
  if ($is(o, "host")) return o;
  if (!$is(o, "object") || !$hasOwn(o, "$$makeReal")) return badReceiver();
  return o.$$real ?? (__open && engineLeads && movesInSteps(o) ? uninterrupted(newRealOf, o) : newRealOf(o));
}
const newRealOf = o => linkReal(o, o.$$makeReal());
/** A target, an event or a controller is the engine's before all of its state has arrived. */
const movesInSteps = o => $hasOwn(o, "$$listeners") || $hasOwn(o, "$$event") || $hasOwn(o, "$$signal");
/** A timeout of node:vm fails none of the function's requests, even one that has already passed. */
function uninterrupted(f, given) {
  "use shared";
  const hasBegun = $c_begin_setup();
  try {
    return f(given);
  } finally {
    if (hasBegun) $c_end_setup();
  }
}
function linkReal(o, real) {
  "use shared";
  if (!$is(real, "host")) return o.$$real;
  real.$$owner = o;
  return (o.$$real = real);
}
const ownerOf = handle => ($hasOwn(handle, "$$owner") ? handle.$$owner : handle);
const sendable = x => ($is(x, "object") && !$is(x, "host") && $hasOwn(x, "$$makeReal") ? realUnlessBare(x) : x);
/** For an exception, whose request still needs a reply. */
function sendableOrAsItIs(x) {
  "use reserve";
  "use shared";
  try {
    return sendable(x);
  } catch {
    return x;
  }
}
/** The real one would bring its prototype of the main realm, where the program has taken that away. */
function realUnlessBare(o) {
  "use shared";
  if ($hasOwn(o, "$$ownProperties")) o.$$ownProperties.whenSent();
  return isProxy(o) || leadsToBuiltin($prototypeOf(o)) ? (realOf(o) ?? o) : o;
}
/** A script may have put another bare object in between. */
function leadsToBuiltin(prototype) {
  "use shared";
  for (let o = prototype; o && !$is(o, "host") && !isProxy(o); o = $prototypeOf(o)) if (isBuiltin(o)) return true;
  return false;
}
function send(x) {
  "use reserve";
  if ($is(x, "host")) $c_host_reference(Tag.HOST, x.$$id);
  else if (!$is(x, "object")) typeof x === "symbol" ? sendSymbol(x) : sendPrimitive(x);
  else if (isBuiltin(x)) ($c_host_number(Tag.BUILTIN), $c_host_number(x.$$position), $c_host_text(x.$$path));
  else sendObject(x);
}
function askAbout(what, ...values) {
  "use shared";
  try {
    return textOnly(engine("answer", what, ...values));
  } catch (reply) {
    if (typeof reply !== "string") throw reply;
    throwAnswer(reply);
  }
}
const show = send;
const inspect = () => {};
const showTo = (f, self, ...args) => engine("read", f, self, ...args);
function engine(operation, ...values) {
  "use reserve";
  if (!engineLeads) (handOver(), replayChanges());
  for (const value of values) sendable(value);
  $c_host_text(operation);
  try {
    for (const value of values) send(sendable(value));
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
/** The first object from `start` upward that has the key or that the engine answers for. */
function holderOf(start, key) {
  "use shared";
  let o = start;
  while (o && isOurs(o) && $c_dyn_flags(o, key) < 0) o = $prototypeOf(o);
  return o;
}
const isOurs = o => !!o && !isExotic(o) && (!isBuiltin(o) || o === Generator.prototype);
const inherit = prototype => (sendable(prototype), (replyName = "inherit"), prototype);
/** Not `tail`, where the lists of all requests could meet a dynamic one. */
function argumentsAmong(values) {
  "use shared";
  const out = [];
  for (let n = 2; n < values.length; n++) $push(out, $at(values, n));
  return out;
}
const callForEngine = (f, self, values) =>
  values.length === 3 ? $call(f, self, values[2]) : $call(f, self, ...argumentsAmong(values));
function serveObject(request, o, values) {
  "use shared";
  const [, name, value] = values;
  if (request === Op.MIRROR) return takeMirroredFields(o, values);

  if (!$is(o, "object")) return cannot("this request of the engine");
  if (o.$$handler === LONG_WRAPPER) return serveObject(request, withListedCharacters(o.$$target), values);
  switch (request) {
    case Op.CALL:
      return callForEngine(o, name, values);
    case Op.NEW:
      return construct(o, argumentsAmong(values), name);
    case Op.SETTLED:
      if (!$is(o, "host")) return void o.$$onSettled?.(!!name, value);
      return settleFollower(o, name, value);
    case Op.RENEW:
      return renewIfUnchanged(o, name, values);
    case Op.ANCHOR:
      return void (o.$$anchor = name);
    case Op.LEND:
      return typeof name === "string" && lendGlobal(o, textOnly(name));
    case Op.SHARE:
      if (name) return void (engineRunsScripts = true);
      return (shareWithCode(), namesOfOwnModules());
    case Op.OWN_VERSION:
      return ownVersionAt(textOnly(name), textOnly(value), values[3]);
    case Op.REPEAT: {
      if (value === "syncBuiltinESMExports") return (exportsAge++, syncForOtherCode());
      const module = ownVersionAt(textOnly(name), "") ?? (isWatched(o) && o);
      return void (module && (values[3] ? module[value](...values.slice(4)) : (module[value] = values[4])));
    }
    case Op.CHANGED: {
      const d = values.length > 4 ? descriptorAmong(values, 4) : undefined;
      return takeChange(o, propertyKey(keyOnly(name)), numberOnly(value), values[3], d);
    }
    case Op.STREAM:
      return takeStream(textOnly(name), value);
    case Op.PASS_TIMER:
      if (typeof name === "number" && value) return +timersInEngine.get(name);
      if (typeof name === "number") return !!(numberedTimers.get(name) ?? idleTimer(name));
      return callTimerFunction(textOnly(name), ...argumentsAmong(values));
    case Op.ACCEPT:
      return acceptClasses(textOnly(name), textOnly(value));
    case Op.PAIR:
      return name ? pairModule(textOnly(name), textOnly(value), values[3], values[4]) : pairVersions();
    case Op.IMPORTED:
      return values[3] ? settleImports(textOnly(name), textOnly(values[3])) : importedMembers(textOnly(name), value);
    case Op.IS_POLYFILL:
      return (
        !!o["__core-js_shared__"]?.state?.has(name) ||
        Object.getOwnPropertyNames(name).some(key => key.startsWith("Symbol(src)"))
      );
    case Op.FREEZE_BUILTIN:
      if (name === undefined) return !!($state(o) & CLOSED);
      return void restrict(o, value ? READ_ONLY | PERMANENT : name ? PERMANENT : 0);
    case Op.JSON:
      return __mentions.sendsJSON && originalStringify(o);
    case Op.FRAMES:
      return lacksStack(o) ? framesOf(o, 0) : "";
    case Op.COPY:
      return __mentions.messages && name === Copy.SERIALIZED ? sendPlanned(o) : copyExposed(o, numberOnly(name));
    case Op.KIND:
      return kindOf(o);
    case Op.CONTENTS:
      return contentsOf(o);
    case Op.SKIP:
      return skipMembers(o, numberOnly(name), numberOnly(value));
    case Op.DETACH:
      return detach(o, __mentions.wasm && !!o.$$latestOfMemory);
    case Op.SOURCE:
      return Function.prototype.toString.call(o);
    case Op.FREEZE:
      return $c_dyn_close(o, numberOnly(name) & 7);
    case Op.METHOD: {
      const { prototype } =
        o instanceof Map
          ? Map
          : o instanceof Set
            ? Set
            : o instanceof WeakMap
              ? WeakMap
              : o instanceof WeakSet
                ? WeakSet
                : Object;
      if (prototype === Object.prototype) return name === "size" ? badReceiver() : o[name](value, values[3], values[4]);
      return name === "size" ? $c_dyn_get_for(prototype, name, o) : $call(prototype[name], o, value, values[3]);
    }
    case Op.PROTOTYPE:
      return values.length > 1 ? !changePrototype(o, name) : $prototypeOf(o);
    case Op.IS_CLOSED:
      return !isExtensible(o);
    case Op.KEYS:
      return listInEngine(listOnly(name ? $c_dyn_added_keys(o) : ownKeys(o)));
    case Op.DECORATIONS:
      return listDecorations(o);
  }
  // If the program deletes it, so must the copy.
  if (isCopiedKind(o)) hasDecorated = o.$$wasDecorated = true;
  return !defineOwn(o, propertyKey(keyOnly(name)), descriptorAmong(values, 2));
}
function descriptorAmong(values, start) {
  "use shared";
  const d = $create(null);
  for (let n = start; n < values.length; n += 2) d[values[n]] = values[n + 1];
  return d;
}
/** These are frequent and have at most four values, so they take no list. */
// prettier-ignore
const isAboutKey = request => request >= Op.FLAGS &&
  (request <= Op.SET || request === Op.LOOKUP || request === Op.STORE || request === Op.OWN || request === Op.DELETE || request === Op.ACCESSOR);
function replyAboutKey(request, count) {
  "use reserve";
  "use shared";
  const o = receive();
  const name = receive();
  let value = count > 2 ? receive() : undefined;
  let last = count > 3 ? receive() : undefined;
  (sweepTables(), $c_host_end_message());
  if (hasNewArrivals()) (loadArrivals(), (value = ourVersionOf(value)), (last = ourVersionOf(last)));
  let result;
  let hasContext = false;
  try {
    (takeContext(), (hasContext = true));
    if (sharesURLs && $c_host_has_changed_texts()) catchUpFor(o, name);
    result = sendable(serveKey(request, count, o, name, value, last));
    (giveContext(), $c_host_text(replyName));
    replyName = "return";
  } catch (error) {
    replyName = "return";
    result = sendableOrAsItIs(error);
    if (hasContext) giveContextWithError();
    $c_host_text("throw");
  }
  send(result);
}
/** Whether it only needs a wrapper to cross. */
function isRow(x) {
  if (typeof x !== "object" || !x || $is(x, "host") || !isOrdinaryData(x) || $c_dyn_has_slots(x)) return false;
  return $is(x, "array") || !$is(x, "indexed");
}
/**
 * The engine reads an element in place once that has a wrapper. See static_tier/peeking.h. So while it walks over a list,
 * it gets about as many wrappers at once as it has used. It keeps none of them, and always reads what the list has by then.
 */
function wrapAhead(list, index) {
  "use shared";
  if (index < 8 || !$is(list, "array") || !isOrdinaryData(list) || $isSparse(list) || index + 2 >= list.length) return;
  let used = 0;
  for (let back = 1; back <= 64 && back <= index && exposedIds.has($at(list, index - back)); back *= 2) used = back;
  if (used < 8 || exposedIds.has($at(list, index + 1))) return;
  const rows = [];
  for (let n = index; n < index + used && n < list.length && isRow($at(list, n)); n++) $push(rows, $at(list, n));
  if (rows.length > 2) engine("wrap", ...rows);
}
function serveKey(request, count, given, name, value, last) {
  "use shared";
  const o = $is(given, "object") && given.$$handler === LONG_WRAPPER ? withCharacters(given.$$target, "0") : given;
  if (!$is(o, "object")) return cannot("this request of the engine");
  const key = keyOnly(name);
  switch (request) {
    case Op.FLAGS: {
      const flags = $c_dyn_flags(o, key);
      if (flags < 0 && hasLastIndex(o, key)) return UNLISTED | PERMANENT | (hasFixedIndex(o) ? READ_ONLY : 0);
      if (hasMarks && isExport(o, key, flags) && describeExport(o, key, flags)) return EXPORT_FLAGS;
      return flags >= ACCESSOR && !$c_dyn_own(o, key)[1] ? flags | READ_ONLY : flags;
    }
    case Op.LOOKUP: {
      if (key === "stack") ownStack(o);
      // The engine's getter would not take the wrapper for an instance.
      if (__mentions.wasm && key === "exports" && $hasOwn(o, "$$wasmExports")) return $c_dyn_get_for(o, key, value);
      // The engine's Object.prototype.toString has no other way to tell.
      if (key === Symbol.toStringTag && o === value && $is(o, "list") && !$is(o, "array") && !(key in o))
        return "Arguments";
      const holder = holderOf(o, key);
      if (__inParts && holder === o && $is(o, "array") && typeof key !== "symbol") wrapAhead(o, +key | 0);
      // The engine's Array.prototype gets no elements.
      const isElement = holder === Array.prototype && typeof key !== "symbol" && +key >= 0;
      return isOurs(holder) || isElement
        ? $c_dyn_get_for(holder, key, value)
        : (memberForEngine(o, key) ?? inherit(holder));
    }
    case Op.STORE: {
      const holder = holderOf(o, key);
      const isPlain = o === value && (!holder || (isBuiltin(holder) && !isRemote(holder) && !(key in holder)));
      if (!isPlain && !isOurs(holder)) return inherit(holder);
      if ($state(o) || o !== value || (!isPlain && $c_dyn_flags(holder, key) & (READ_ONLY | ACCESSOR | PERMANENT)))
        return !setProperty(o, key, last, value);
      return ((o[key] = last), true);
    }
    case Op.OWN: {
      if (!isOurs(o) || key === "lastIndex") return inherit(false);
      const flags = $c_dyn_flags(o, key);
      const stores = count > 2;
      if (flags >= ACCESSOR) return inherit($c_dyn_own(o, key)[+stores] ?? false);
      if (flags < 0 && (!stores || $prototypeOf(o))) return inherit(null);
      return stores ? !setProperty(o, key, value, o) : o[key];
    }
    case Op.GET:
      return o[key];
    case Op.SET:
      return void (o[key] = value);
    case Op.ACCESSOR:
      return $c_dyn_own(o, key)[+!!value];
    case Op.DELETE:
      if (isWatched(o)) (refuseIfSealed(o, key, undefined), changeMirrored(o, key, undefined));
      return $c_dyn_remove(o, key);
  }
}

// Changes to built-ins

/** Those that the engine has not been told of. It need not start for them. */
const changes = [];
function replayChanges() {
  "use shared";
  if (!changes.length) return;
  const pending = tail(changes, 0);
  ($truncate(changes, 0), (changesByName = undefined), (voidChanges = 0), (hasReplayed = true));
  for (const change of pending) if (change.length) engine(...change);
}
function hasPendingGetter(key) {
  "use shared";
  "use rare";
  for (const change of changes)
    if (change[0] === "change" && change[2] === key && change[3] && !hasValue(change[3])) return true;
  return false;
}
let changesByName;
let [voidChanges, hasReplayed, deletedNames] = [0, false, 0];
function tellEngine(...change) {
  if (!engineLeads) keepChange($any(change));
  else if (!takenHolder || change[1] !== takenHolder || change[2] !== takenKey) return engine(...change);
}
const hasValue = d => !!d && $hasOwn(d, "value");
/** Whether a change removes what the first has added. */
function undoes(change, first) {
  if (change[0] === "environment") return change[2] === undefined && first[3] && change[1] !== "TZ";
  return !change[3] && (change[0] === "subscribe" ? !hasReplayed : change[0] === "change" && first[6]);
}
function keepChange(change) {
  "use single";
  "use rare";
  $c_dyn_changes_builtin();
  // The engine may never start, so a member or a variable that is set again and again has only its first change and its last.
  const [kind, o, key, d] = [change[0], change[1], change[2], change[3]];
  // An invalid zone leaves the one before it, so that goes for each zone, of which there are fewer than this.
  const isOneVariable = () => kind === "environment" && (o !== "TZ" || named.length > 2048);
  const isSame = other => other[0] === kind && other[1] === o && (other[2] === key || isOneVariable());
  const name = kind === "environment" ? o : key;
  if (kind === "environment" && name === "TZ") $c_dyn_sets_zone();
  const heading = typeof name === "symbol" ? name : textOnly(name);
  const named = ((changesByName ??= Object.create(null))[heading] ??= []);
  let last = named.length - 1;
  while (last > 0 && !isSame(named[last])) last--;
  let first = 0;
  while (first < last && !isSame(named[first])) first++;
  const isTotal = kind !== "change" || !d || $hasOwn(d, "value");
  if (kind === "change" && last >= 0 && isSame(named[last])) {
    // Nor do those keep a value that the program has put there and then replaced.
    const [earliest, latest, old] = [named[first][3], named[last][3], change[4]];
    if (hasValue(latest) && latest.value === old && !($is(old, "object") && isBuiltin(old))) change[4] = undefined;
    // But the engine may call a method before it hears that this is gone, and that an inherited one shows again.
    const isMethod = hasValue(earliest) && typeof earliest.value === "function" && o.$$path !== '["globalThis"]';
    if (isTotal && hasValue(earliest) && (!isMethod || typeof d?.value === "function")) earliest.value = d?.value;
  }
  // What has come and gone has none, since a program may go through ever new names.
  const isUndone = changes.length > 256 && last >= 0 && isSame(named[last]) && undoes(change, named[first]);
  if (isUndone) {
    const others = $any([]);
    for (const other of listOnly(named))
      other[1] === o && (isSame(other) || other[0] === "followGlobal")
        ? ((other.length = 0), voidChanges++)
        : $push(listOnly(others), other);
    others.length ? (changesByName[heading] = others) : delete changesByName[heading];
  } else if (first < last && isTotal) {
    const before = kind === "change" && named[last][3];
    for (const part of before && d ? ["enumerable", "configurable", "writable"] : [])
      if ($hasOwn(before, part) && !$hasOwn(d, part)) d[part] = before[part];
    ((named[last].length = 0), (named[last] = change), voidChanges++);
  } else $push(listOnly(named), change);
  if (!isUndone) $push(changes, change);
  // Only the engine knows what the other built-ins have had. It takes less memory than any more of these.
  if (!isUndone && kind === "change" && !d && first >= last && ++deletedNames > 30000) return replayChanges();
  if (2 * voidChanges < changes.length + 16) return;
  let count = (voidChanges = 0);
  for (let i = 0; i < changes.length; i++) if (changes[i].length) changes[count++] = changes[i];
  $truncate(changes, count);
}
/** Some programs set Error.stackTraceLimit around each error. While the engine has yet to hear of the last such store, this one takes its place. */
function amendsSetting(key, value) {
  const named = changesByName?.[key];
  const last = named && named[named.length - 1];
  const flags = last && last[0] === "change" && last[1] === Error && last[3] ? $c_dyn_flags(Error, key) : -1;
  if (flags & (READ_ONLY | ACCESSOR) || engineLeads || !$hasOwn(last[3], "value")) return false;
  return ((last[3].value = value), $c_dyn_put(Error, key, value, flags), true);
}
/** Called by the compiler, for what the program did to a host API during the build. */
const changedEarly = (...change) => changes.push(change);
const hasOwnExit = () => changes.some(change => change[1] === process && change[2] === "reallyExit");
const keepImport = (o, key) => {};
const keepOriginal = (o, key, d) => {};
/** Whether compiled code takes that member of a built-in for a constant. */
const isLocked = (o, key) => $is(o, "object") && isBuiltin(o) && textOnly(o.$$folded).includes(`\n${String(key)}\n`);
/** Those above the stand-ins for the engine's kinds of streams. */
const TWIN_STAND_INS = __twinStandIns;
const changeMirrored = (o, key, d) => false;
const isBeingMade = o => false;
const takeMirrored = (o, key, d) => takeMember(o, key, d);
function takeMirroredFields(o, values) {
  "use shared";
  "use rare";
  return takeMirrored(o, textOnly(values[1]), values.length > 2 ? descriptorAmong(values, 2) : undefined);
}
/** The built-in that is given a change which the engine's has had. */
let followingBuiltin;
function takeMember(o, key, d) {
  if (isLocked(o, key)) return false;
  if (!$is(o, "object") || !isBuiltin(o)) return true;
  try {
    (settleMember(o, key), (followingBuiltin = o));
    return (d ? defineOwn(o, key, d) : deleteProperty(o, key), true);
  } finally {
    followingBuiltin = undefined;
  }
}
const memberForEngine = (o, key) => {};
const refuseIfSealed = (o, key, d) => {};
const isSealedHolder = o => false;
const sealRejected = promise => {};
const isOnlySealed = o => false;
const textOfAllFunctions = () => "";
/** Whether Object.prototype has ever had more than its usual names. */
let hasAddedNames = false;
/** Symbols count too. */
let hasAddedKeys = false;
const mayInheritOptions = () => hasAddedNames || isPolluted();
const isAddition = (o, key) => hasAddedNames && isOfObjectPrototype(o, key);
function isOfObjectPrototype(o, key) {
  "use rare";
  if (!(key in Object.prototype)) return false;
  while (o && !Object.hasOwn(o, key)) o = Object.getPrototypeOf(o);
  return o === Object.prototype;
}
function changeBuiltin(o, key, d, old) {
  "use shared";
  if (isBeingMade(o)) return;
  $c_dyn_changes_builtin();
  if (o === Object.prototype && d && $c_dyn_flags(o, key) < 0)
    ((hasAddedKeys = true), (hasAddedNames ||= typeof key === "string"));
  if (isSealedHolder(o)) refuseIfSealed(o, key, d);
  if (isOnlySealed(o) || changeMirrored(o, key, d)) return;
  keepExport(o, key, d, old);
  const standIn = !isBuiltin(o) && TWIN_STAND_INS[textOnly(o.$$twinAt)];
  if (standIn && d && $hasOwn(d, "value")) $c_dyn_put(standIn, key, d.value, 0);
  if (standIn && !d) $c_dyn_remove(standIn, key);
  if (!isBuiltin(o)) return tellEngine("change", o, key, d && fromDescriptor(d), old);
  if (isLocked(o, key)) throwLocked();
  refuseIfSealed(o, key, d);
  const isGlobal = o.$$path === '["globalThis"]';
  if (isGlobal && typeof key === "string" && noteGlobal(o, key, d)) return;
  keepImport(o, key);
  keepOriginal(o, key, d);
  noteChange(o, key);
  // Many programs set these for each error.
  const isFrequent = engineLeads && o === Error && (key === "stackTraceLimit" || key === "prepareStackTrace");
  if (
    isFrequent &&
    hasValue(d) &&
    $c_dyn_keys(d, WITH_NAMES).length === 1 &&
    tellEngine("changeAgain", o, key, d.value)
  )
    return;
  const isNew = isGlobal && !engineLeads && $c_dyn_flags(o, key) < 0 && !GLOBAL_NAMES.includes(` ${String(key)} `);
  if (o !== followingBuiltin) tellEngine("change", o, key, d && fromDescriptor(d), old, false, isNew);
}
/** How often the program has set each of its global variables. The engine comes to ask for a busy one, and is told no more. */
const globalStores = Object.create(null);
const BUSY_STORES = 16;
const isBusyGlobal = (o, key) => isWatched(o) && globalStores[key] === BUSY_STORES && o.$$path === '["globalThis"]';
function noteGlobal(o, key, d) {
  const isStore = !!d && $c_dyn_flags(o, key) === 0 && $hasOwn(d, "value") && $c_dyn_keys(d, WITH_NAMES).length === 1;
  const count = numberOnly(globalStores[key] ?? 0);
  if (isStore && count === BUSY_STORES) return true;
  if (count === BUSY_STORES) tellEngine("change", o, key, plainly($c_dyn_own(o, key)), undefined);
  if (!d && o !== takenHolder) delete engineStores[key];
  if (!d) return (delete globalStores[key], false);
  globalStores[key] = isStore && !GLOBAL_NAMES.includes(` ${key} `) ? count + 1 : 0;
  if (globalStores[key] !== BUSY_STORES) return false;
  if (!engineLeads) tellEngine("change", o, key, plainly(undefined), undefined);
  return (tellEngine("followGlobal", o, key), true);
}
/** The member that the engine has changed, and need not be told of. */
let takenHolder, takenKey;
/** How often the engine has changed each global variable. */
const engineStores = Object.create(null);
/** Returns a Taken. After the first of those, static code need not hear of the next change. */
function takeChange(o, key, how, old, given) {
  "use shared";
  "use rare";
  const isGlobal = isBuiltin(o) && o.$$path === '["globalThis"]';
  if (isExotic(o) || (isGlobal && $c_dyn_flags(o, key) < 0 && !isNamedGlobal(String(key)))) return Taken.NOT;
  if (how & Change.IS_ALIAS && $c_dyn_flags(o, key) >= 0) return Taken.BACK;
  if (isLocked(o, key)) return (reportLocked(key), Taken.NOT);
  settleMember(o, key);
  if (how & Change.IS_UNSEEN_BY_LIBRARY && $hasOwn(o, "$$interface")) how |= Change.IS_UNSEEN;
  if (!isBuiltin(o) && (how & 3) !== Former.ACCESSOR && hasValue(given) && hasOnlyGetter(o, key)) return Taken.NOT;
  const isVariable = isGlobal && typeof key === "string" && !isNamedGlobal(key);
  const d = isVariable || how & Change.IS_UNSEEN ? given : memberAfter(o, key, how, old, given);
  try {
    refuseIfSealed(o, key, d);
  } catch {
    return (engine("warnOfSealed", key), Taken.NOT);
  }
  if (how & Change.IS_UNSEEN) return (engine("warnOfChange", key), Taken.NOT);
  if (isVariable) globalStores[key] = 0;
  try {
    ((takenHolder = o), (takenKey = key));
    // The program may have frozen its version.
    if (d ? defineOwn(o, key, objectOnly(d)) && !isSameMember(d, heldMember(o, key), old) : !deleteProperty(o, key))
      // Each copy of graceful-fs has a queue for its own version of node:fs.
      key === Symbol.for("graceful-fs.queue") || engine("warnOfChange", key);
  } finally {
    takenHolder = takenKey = undefined;
  }
  if (!isVariable) return d === given ? Taken.AS_GIVEN : Taken.BACK;
  engineStores[key] = numberOnly(engineStores[key] ?? 0) + 1;
  return numberOnly(engineStores[key]) < BUSY_STORES || !lendGlobal(o, textOnly(key)) ? Taken.AS_GIVEN : Taken.NOT;
}
/** Whether a change leaves a member as either tier had it, apart from its attributes. */
const isSameMember = (d, held, old) =>
  !!held && [held.value ?? held.get, old].some(x => sameValueZero(x, hasValue(d) ? d.value : d.get));
/** Of the program. The engine's module does not have it, or it would have refused a store. */
function hasOnlyGetter(o, key) {
  const pair = $c_dyn_flags(o, key) >= ACCESSOR && $c_dyn_own(o, key);
  return !!pair?.[0] && !pair[1] && !pair[0].$$isStub && !$is(pair[0], "host") && !isLazyMember(pair[0]);
}
/** The tiers may have had different members. Code that puts back what the engine had then puts back what static code had. */
function memberAfter(o, key, how, old, given) {
  const [former, member] = [how & 3, heldMember(o, key)];
  if (!$hasOwn(o, "$$overwritten")) o.$$overwritten = $create(null);
  const all = o.$$overwritten;
  if (!(how & Change.IS_REPEATED) && !isFormerMember(member, former, old, false)) {
    const earlier = all[key]?.count === 8 ? all[key].earlier : all[key];
    all[key] = { former, old, member, earlier, count: earlier ? earlier.count + 1 : 1 };
  }
  for (let it = all[key]; it; it = it.earlier) {
    if (!isFormerMember(given, it.former, it.old, !!(how & Change.IS_ORIGINAL))) continue;
    all[key] = it.earlier;
    if (!hasValue(given) || !hasValue(it.member)) return it.member ?? given;
    return { __proto__: null, ...given, value: it.member.value };
  }
  return given;
}
function isFormerMember(d, former, old, isOriginal) {
  if (former === Former.LAZY) return isOriginal;
  if (!d) return former === Former.ABSENT;
  return former === Former.ACCESSOR ? !hasValue(d) && d.get === old : hasValue(d) && sameValueZero(d.value, old);
}
function callTimerFunction(name, ...args) {
  "use shared";
  "use rare";
  return $call(TIMER_FUNCTIONS[name] ?? engine("original", name), undefined, ...args);
}
const TIMER_FUNCTIONS = Object.fromEntries(TIMER_NAMES.split(" ").map(name => [name, HOST[name]]));
/** The engine takes a built-in that it is sent for its own object. */
const takeStream = (key, stream) => (key === "stdout" ? standardOutput : standardError);
function acceptClasses(name, replaced) {
  "use shared";
  "use rare";
  const module = ownModule(name);
  const isCopy = o => $is(o, "object") && !isExotic(o) && !isBuiltin(o) && !$hasOwn(o, "$$twinAt");
  if (!isCopy(module)) return;
  for (const key of $c_dyn_keys(objectOnly(module), WITH_NAMES)) {
    const C = $c_dyn_own(objectOnly(module), key);
    if (key < "A" || key > "[" || typeof C !== "function" || !isCopy(C)) continue;
    if ($c_dyn_flags(objectOnly(C), Symbol.hasInstance) >= 0) continue;
    const value = function (o) {
      if (isInstance(o, this)) return true;
      return this === C && $is(o, "host") && !!engine("instanceof", o, engine("original", `${name}.${key}`));
    };
    defineOwn(objectOnly(C), Symbol.hasInstance, { __proto__: null, value, configurable: true });
  }
}
/** Unlike "describe", it does not ask the engine what an accessor stands for. */
function heldMember(o, key) {
  const [flags, held] = [$c_dyn_flags(o, key), $c_dyn_own(o, key)];
  if (flags < 0) return;
  const d = $create(null);
  ((d.enumerable = !(flags & UNLISTED)), (d.configurable = !(flags & PERMANENT)));
  if (flags & ACCESSOR) ((d.get = held[0]), (d.set = held[1]));
  else ((d.value = held), (d.writable = !(flags & READ_ONLY)));
  return d;
}
/** It is too late to refuse the store. */
function reportLocked(key) {
  // Fake timers are stored regardless. See startFakeTimer.
  const faked = ` ${TIMER_NAMES} now performance hrtime nextTick queueMicrotask `;
  if (__mentions.testRunner && faked.includes(` ${String(key)} `)) return;
  engine("warnOfChange", key);
}
/** The built-in modules that are compiled with the program. */
const OWN_MODULES = Object.create(null);
const ownModule = name => OWN_MODULES[name];
const pairModule = (name, path, id, standIn) => {};
const pairVersions = () => {};
const syncForOtherCode = () => {};
/** Between spaces. They are unknown if the program may bring their exports up to date, since the engine does that. */
const STATED_MODULES = __inParts ? "" : ` ${__statedModules()} `;
const isImportedModule = id => STATED_MODULES.includes(` ${id} `);
/** How often the exports of the built-in modules have been brought up to date. */
let exportsAge = 0;
/** Other code that imports a module after the program has must not get what has been stored since. */
function keepExport(o, key, d, old) {
  if (typeof key !== "string" || !(isBuiltin(o) ? textOnly(o.$$path).startsWith('["node:') : o.$$twinAt === "")) return;
  if (!$hasOwn(o, "$$exportsAge") || o.$$exportsAge !== exportsAge)
    [o.$$exportsAge, o.$$exported] = [exportsAge, $create(null)];
  const exported = o.$$exported;
  if (!(key in exported)) exported[key] = old;
  else if (!d && exported[key] === undefined) delete exported[key];
}
const formerExports = module => {};
const settleImports = (name, accessors) => {};
/** What the members were that have changed. That is undefined for a new one, and may be for an original. */
function importedMembers(name, standIn) {
  "use shared";
  "use rare";
  if (!isImportedModule(name.replace("node:", ""))) return;
  const o = ownVersionAt(name, "", standIn);
  if (!$is(o, "object") || isExotic(o)) return;
  return $hasOwn(o, "$$exportsAge") ? o.$$exportsAge === exportsAge && o.$$exported : formerExports(objectOnly(o));
}
const namesOfOwnModules = () => ["", "node:events", ...Object.keys(OWN_MODULES)].join(" ");
function ownVersionAt(module, path, standIn) {
  let o = ownModule(module) ?? standIn;
  for (const key of path.split(".")) if (key && o && !$is(o, "host")) o = o[key];
  return $is(o, "host") ? undefined : o;
}
function putVariable(name, value) {
  const variables = objectOnly(readEnvironment().$$target);
  if (isExotic(variables)) return;
  value === undefined ? deleteProperty(variables, propertyKey(name)) : (variables[name] = value);
}
/** Either tier may change the arguments in place. The engine follows a twin once it has seen that. */
function shareWithCode() {
  "use shared";
  "use rare";
  if ($c_dyn_flags(process, "argv") >= ACCESSOR && $c_dyn_own(process, "argv")[0] === ARGUMENTS_GETTER)
    engine("set", process, "argv", process.argv);
  for (const twin of twins) if (textOnly(twin.$$twinIn).endsWith("events")) engine("list", twin);
}
let engineRunsScripts = false;
const ARGUMENTS_GETTER = Object.getOwnPropertyDescriptor(HOST.process, "argv").get;
/** The global variables that the engine's code keeps setting. Only the engine has them. */
const lentGlobals = Object.create(null);
const isLent = (o, key) => isBuiltin(o) && key in lentGlobals && o.$$path === '["globalThis"]';
function lendGlobal(global, name) {
  const isConstant = textOnly(global.$$folded).includes(`\n${name}\n`) || GLOBAL_NAMES.includes(` ${name} `);
  return !isConstant && !isBusyGlobal(global, name) && $c_dyn_remove(global, name) && (lentGlobals[name] = true);
}
const GLOBAL_NAMES = ` ${__globalNames} `;
let globalNames;
const isNamedGlobal = key => (globalNames ??= new Set(GLOBAL_NAMES.split(" "))).has(key);
const mayBeRemote = (o, key) =>
  o.$$path !== '["globalThis"]' ||
  (typeof key === "string" ? isNamedGlobal(key) || (engineLeads && !$c_host_lacks_global(key)) : engineLeads);
function readGlobal(name) {
  "use shared";
  if (name in globalThis) return globalThis[name];
  const holder = holderOfGlobal(name);
  return holder === globalThis ? throwReferenceError(`${name} is not defined`) : holder[name];
}
/** A script of node:vm may have declared it with let, const or class. */
function holderOfGlobal(name) {
  "use shared";
  return (engineRunsScripts && engine("lexicalHolder", name)) || globalThis;
}
function sharedArguments(list) {
  if (__mentions.parsesArguments) tellEngine("set", process, "argv", list);
  return list;
}
const isPolluted = () => $c_dyn_inherits_keys(Array.prototype);
/** Whether a store is to an object that only inherits from process.env. */
const isHeir = receiver => receiver !== environment && !isProxy(receiver);
function noteZoneVariable(value) {
  "use shared";
  "use rare";
  hasOtherZoneVariable = value !== firstZone();
}
const ENVIRONMENT_HANDLER = {
  __proto__: null,
  set(variables, name, value, receiver = environment) {
    if (isHeir(receiver)) return Reflect.set(variables, name, value, receiver);
    if (name === "") return true;
    const isNew = !$hasOwn(variables, name);
    tellEngine("environment", `${name}`, (variables[name] = `${value}`), isNew);
    if (name === "TZ") noteZoneVariable(variables[name]);
    return true;
  },
  defineProperty: (variables, name, d) =>
    d.writable && d.enumerable && d.configurable && "value" in d
      ? ENVIRONMENT_HANDLER.set(variables, name, d.value)
      : inEngine("defineProperty", engine("get", process, "env"), name, d),
  deleteProperty(variables, name) {
    if (name === "TZ") noteZoneVariable(undefined);
    return typeof name === "symbol" || (tellEngine("environment", name, undefined), delete variables[name]);
  },
};
const watchedEnvironment = variables => (
  $c_dyn_set_prototype(variables, Object.prototype),
  newProxy(variables, ENVIRONMENT_HANDLER)
);

/** Where the engine may change the variables at any time, static code has none of its own. */
function shareEnvironment() {
  const [ours, theirs] = [readEnvironment(), engine("sharedEnvironment")];
  sharesEnvironment = true;
  // Code in parts remembers where the variables were.
  $c_forget_everything();
  ours.$$target = theirs;
  ours.$$handler = {
    __proto__: null,
    set: (variables, name, value, receiver = environment) =>
      isHeir(receiver)
        ? Reflect.set($create(Object.prototype), name, value, receiver)
        : ((variables[name] = value), true),
  };
}
addMembers("node:worker_threads", {
  get SHARE_ENV() {
    return ($runtimeOnly(), shareEnvironment(), Symbol.for("nodejs.worker_threads.SHARE_ENV"));
  },
});
HOST["process.loadEnvFile"] = function loadEnvFile(path) {
  ($runtimeOnly(), forward(loadEnvFile, process, path));
  Object.assign(readEnvironment().$$target, engine("get", process, "env"));
  noteZoneVariable(environment.TZ);
};

// Modules, code from strings and asynchronous context

let meta;
const newMeta = () => engine("meta");
const importMeta = () => (meta ??= newMeta());
function importModule(name, options) {
  // The engine's classes come back as these once it has seen them.
  if (twins.length && textOnly(name).endsWith("stream")) engine("list", ...twins);
  return engine("import", name, options);
}
let namedModules;
/** For a `require` that has been passed on. */
const modulesByName = () =>
  (namedModules ??= Object.setPrototypeOf(
    Object.fromEntries(__namedModules().map(name => [name, __module(name)])),
    null,
  ));
const spelledModule = name => $fold(modulesByName)[textOnly(name)];
/** That package only adds its exports to the class. */
function loadInEngine(name) {
  // Its classes extend these, and it is only the engine's if the program does not spell its name.
  if (twins.length && (name === "http2" || name === "node:http2")) engine("list", ...twins);
  if (!__mentions.abortController || name !== "abort-controller") return engine("load", name);
  const module = ($runtimeOnly(), AbortController);
  if (!module.default) Object.assign(module, { AbortSignal, AbortController: module, default: module });
  return module;
}
__native(__module, name => {
  "use generic";
  return $fold(builtinModule, name) ?? spelledModule(name) ?? loadInEngine(name);
});
for (const key of ["resolve", "cache", "main", "extensions"])
  __native(Object.getOwnPropertyDescriptor(__module, key).get, () => engine("require")[key]);
/** runtime/evaluator replaces these three. */
const namesInText = (text, scan) => scan(text);
const evaluateText = (text, scope, self, isStrict, inEngine) => inEngine();
const functionOfText = parts => engine("new", Function, ...parts);
globalThis.__evalIn = (scope, self, context) => (
  $runtimeOnly(),
  hideOuter(scope, textOnly(context?.outer)),
  code =>
    evaluateText(code, scope, self, !context?.isSloppy, () =>
      engine(
        "evaluate",
        scope,
        self,
        code,
        !!context?.isSloppy,
        !!context?.declares,
        textOnly(context?.outer),
        textOnly(context?.lexical),
      ),
    )
);
globalThis.__evalIn.namesIn = (text, scan) => ($runtimeOnly(), namesInText(textOnly(text), scan));
/** What earlier text has declared comes before the variables of the functions around. */
function hideOuter(scope, outer) {
  if (!outer || !scope.__hides) return;
  const declared = Object.getPrototypeOf(scope);
  for (const name of outer.split(",")) if (name in declared) delete scope[name];
}
/** Where node:vm may set a time limit, each function, turn of a loop and handler starts with this. */
function stopIfAsked() {
  "use inline";
  if ($c_host_may_stop()) throw "Script execution was terminated";
}
/** Old code finds the global object this way. */
const returnsGlobal = () => globalThis;
__native(Function, function (...parts) {
  "use factory";
  return __mentions.returnThis && parts.length === 1 && parts[0] === "return this"
    ? returnsGlobal
    : functionOfText(parts);
});
/** In Bun, a `for await` or a `yield*` over a generator or a synchronous iterable goes on in the context that ended the step. */
function noteContext(promise) {
  if (__mentions.entersContext) promise.$$settledIn = currentContext();
}
/** An async iterator for a synchronous one. The program never sees it. */
class LiftedSteps {
  constructor(iterator, next) {
    $any(this).$$lifted = $any(iterator);
    this.$$next = $any(next);
  }
  next(...sent) {
    return liftedStep(this.$$lifted, this.$$next, true, ...sent);
  }
  return(...sent) {
    return liftedStep(this.$$lifted, this.$$lifted.return, false, ...sent);
  }
  throw(...sent) {
    return liftedStep(this.$$lifted, this.$$lifted.throw, true, ...sent);
  }
}
const NEXT_LIFTED = LiftedSteps.prototype.next;
const stepsDirectly = (source, iterator, next) =>
  next === NEXT_STEP && iterator === source
    ? source instanceof AsyncGenerator && !$hasOwn(source, Symbol.asyncIterator)
    : next === NEXT_LIFTED;
function adoptContext(isDirect, promise) {
  if (isDirect && $is(promise, "object") && $hasOwn(promise, "$$settledIn")) enterContext(promise.$$settledIn);
}
let hasRejectionContexts = false;
/** A listener of "unhandledRejection" runs in it. */
function keepRejectionContext(promise) {
  const context = currentContext();
  if (context && promise.$$handled !== true) [promise.$$rejectedIn, hasRejectionContexts] = [context, true];
}
const attachRejectionContexts = () => {};
/** A promise that has been dealt with must not keep the stores alive. */
function takeRejectionContext(promise) {
  if (!__inParts && (!__mentions.unhandled || !__mentions.context)) return;
  attachRejectionContexts();
  if (!hasRejectionContexts) return;
  const context = promise.$$rejectedIn;
  if (context) promise.$$rejectedIn = undefined;
  return context;
}
function frameOfEngine() {
  "use reserve";
  const id = $c_host_context();
  return id ? handleFor(id, false) : undefined;
}
const enterFrame = frame => $c_host_enter(frame ? frame.$$id | 0 : 0);
/** The engine notes its own context when it rejects its copy. */
function inRejectionContext(promise, tell) {
  const context = takeRejectionContext(promise);
  const outer = frameOfEngine();
  try {
    (enterFrame(context), tell());
  } finally {
    enterFrame(outer);
  }
}
function currentGraph() {
  const id = engineLeads && $c_host_has_graphs() ? $c_host_context() : 0;
  return id ? engine("askAboutFrame", handleFor(id, false), "ModuleGraphOfFrame") : undefined;
}
/** That of one that is queued now. */
const contextOfJob = () => (__mentions.context && engineLeads ? currentContext() : undefined);
function inCurrentContext(job) {
  const context = contextOfJob();
  return context ? () => void (enterContext(context), job()) : job;
}
