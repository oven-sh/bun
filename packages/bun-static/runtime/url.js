// URL and URLSearchParams. Bun's parser needs no engine, which gets a copy of these.

const wellFormed = x =>
  typeof x === "symbol" ? throwTypeError("Cannot convert a Symbol value to a string") : `${x}`.toWellFormed();
/** The same for a whole URL, which is about to be read. One that begins with "data:" tends to be a sum with a whole file. */
function textOfURL(x) {
  if (typeof x === "symbol") return wellFormed(x);
  const text = `${x}`;
  if (text.length > HUGE && !$c_str_can_be_read(text)) throwTooLong();
  return text.toWellFormed();
}
/** A copy would lack its methods. */
const subclassInEngine = (o, C, ...args) =>
  __open ? engine("construct", o.constructor, C, ...args) : $unsupported("extending a host API");
/** A program tends to ask about the same URL over and over. */
const latestURL = { text: "", href: "", part: -1, found: "" };
function parseURL(text, base) {
  "use shared";
  if (base === undefined && text && text === latestURL.text) return latestURL.href;
  const href = $c_url_parse(text, base ?? "", +(base !== undefined));
  if (base === undefined && href !== undefined && text.length < 200)
    [latestURL.text, latestURL.href, latestURL.part] = [text, href, -1];
  return href;
}
function partOfURL(href, part) {
  "use shared";
  if (href !== latestURL.href) return $c_url_part(href, part, 0, "");
  if (part !== latestURL.part) [latestURL.part, latestURL.found] = [part, $c_url_part(href, part, 0, "")];
  return latestURL.found;
}
const optionalText = x => (x === undefined ? x : wellFormed(x));
function validURL(text, base) {
  "use shared";
  const href = parseURL(text, base);
  if (href) return href;
  if (href !== undefined) throwTooLong();
  const error = withCode(new TypeError("Invalid URL"), "ERR_INVALID_URL");
  error.input = text;
  if (base !== undefined) error.base = base;
  throw error;
}
/** Whether the engine may have a copy of one. */
let sharesURLs = false;
/** "$$isCopied" of each, which other code only takes as true. A field of its own would make every URL slower. */
const TextCopy = { NONE: true, CURRENT: 1, BEHIND: 2 };
function afterChangeOfQuery(query, change, name, text) {
  "use inline";
  if (sharesURLs && (query.$$isCopied === TextCopy.CURRENT || query.$$idOfURL))
    noteChangedQuery(query, change, name, text);
}
function noteTextCopy(o) {
  "use inline";
  sharesURLs = true;
  if (o.$$isCopied === TextCopy.NONE) o.$$isCopied = TextCopy.CURRENT;
}
function sendAsText(o, kind, text) {
  "use reserve";
  noteTextCopy(o);
  if (kind === "url" && o.$$query) return sendWithQuery(o, text);
  // See `followed` in engine.js.
  sendCopy(kind, text, true, kind === "query" && idOfURL(o));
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
  if (!__open) return $is(url, "object") && url instanceof URL && url.$$query === query && url;
  return url && $hasOwn(url, "$$query") && url.$$query === query && url;
}
/** That of the exposed URL whose query it is, or 0. */
function idOfURL(query) {
  "use reserve";
  "use shared";
  const id = query.$$idOfURL < 0 ? -query.$$idOfURL : query.$$idOfURL;
  return id && ownerOfQuery(query, id) ? id : 0;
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
  if (id) url.$$query.$$idOfURL = id;
  if (__open && id) url.$$query.$$keptURL = url;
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
/** For a closed program, what the copy of a URL or a query has become. */
function renewText(o, text) {
  "use shared";
  "use rare";
  if (!$is(o, "object") || $is(o, "host")) return false;
  const outer = renewedText;
  try {
    if (o instanceof URL) changeURL((renewedText = o), validURL(text));
    else if (o instanceof URLSearchParams) changeQuery((renewedText = o), text);
  } finally {
    renewedText = outer;
  }
  return true;
}
function changeQuery(query, text) {
  replaceQuery(query, text);
  query.$$isChanged = true;
  afterChangeOfQuery(query, TextChange.WHOLE, "", "");
}
function hrefOf(url) {
  "use shared";
  const [href, query] = [url.$$href ?? badReceiver(), url.$$query];
  if (!query?.$$isChanged) return href;
  // This may throw, so it comes first.
  const text = textOfQuery(query);
  query.$$isChanged = false;
  return (url.$$href = $c_url_part(href, SEARCH, 1, text));
}
function changeURL(url, href) {
  const isOtherQuery = sharesURLs && url.$$query?.$$isCopied === TextCopy.CURRENT && changesQuery(url, href);
  if (url.$$query) replaceQuery(url.$$query, $c_url_part(href, SEARCH, 0, ""));
  url.$$href = href;
  if (!sharesURLs) return;
  if (url.$$isCopied === TextCopy.CURRENT) noteChangedText(url);
  if (isOtherQuery) noteChangedText(url.$$query);
}
provideClass(
  "URL",
  function (text, base) {
    $runtimeOnly();
    if (!(this instanceof URL)) return refuse("globalThis", "URL");
    if (!arguments.length) throw new CodedTypeError("Not enough arguments", "ERR_MISSING_ARGS");
    if (this.constructor !== URL) return subclassInEngine(this, URL, text, base);
    this.$$isCopied = true;
    this.$$href = validURL(textOfURL(text), optionalText(base));
    this.$$query = undefined;
  },
  {
    get href() {
      return hrefOf(this);
    },
    set href(text) {
      if (__open && this.$$href === undefined) badReceiver();
      changeURL(this, validURL(textOfURL(text)));
    },
    get origin() {
      return $c_url_part(hrefOf(this), SEARCH + 1, 0, "");
    },
  },
);
/** As in `url_part`. */
const URL_PARTS = ["protocol", "username", "password", "host", "hostname", "port", "pathname", "hash", "search"];
const SEARCH = URL_PARTS.length - 1;
URL_PARTS.forEach((name, part) =>
  addMembers("URL.prototype", {
    get [name]() {
      return partOfURL(hrefOf(this), part);
    },
    set [name](given) {
      const text = wellFormed(given);
      changeURL(this, $c_url_part(hrefOf(this), part, 1, text));
    },
  }),
);
function addQuery(url) {
  "use inline";
  const query = (url.$$query = new URLSearchParams($c_url_part(hrefOf(url), SEARCH, 0, "")));
  if (sharesURLs && url.$$isCopied !== TextCopy.NONE) linkQuery(url);
  return query;
}
addMembers("URL.prototype", {
  get searchParams() {
    return this.$$query ?? addQuery(this);
  },
  toJSON() {
    return hrefOf(this);
  },
  toString() {
    return hrefOf(this);
  },
});
addUnlisted("URL.prototype", "$$send", function () {
  "use reserve";
  if (__open) return $hasOwn(this, "$$href") ? sendAsText(this, "url", hrefOf(this)) : $c_host_text("object");
  (noteTextCopy(this), linkQuery(this));
  ($c_host_text("url"), sendPrimitive(hrefOf(this)), sendPrimitive(true));
  sendPrimitive(this.$$query && exposedIds.get(this.$$query));
  // node:http takes its options from these. The engine reads a value when it needs it.
  const values = [];
  for (const name of namesOf(this, false)) {
    const found = plainOwnValue(this, name);
    if (found) (sendPrimitive(name), $push(values, found[0]));
  }
  if (values.length) send(values);
  $c_host_number(Tag.END);
});
provide("URL", {
  canParse(text, base) {
    if (!arguments.length) refuse("URL", "canParse");
    return parseURL(textOfURL(text), optionalText(base)) !== undefined;
  },
  parse(text, base) {
    if (!arguments.length) refuse("URL", "parse");
    const [given, against] = [textOfURL(text), optionalText(base)];
    return parseURL(given, against) === undefined ? null : new URL(given, against);
  },
});

function decodeForm(text) {
  "use shared";
  if (!text.includes("%") && !text.includes("+")) return $c_str_excerpt(text, 0, text.length);
  return $c_str_decode_form(text) ?? throwTooLong();
}
/** Each name is followed by its text. */
function newPairs() {
  "use shared";
  return [];
}
const pairsOf = query => query.$$pairs ?? badReceiver();
const hasTooManyPairs = count => false;
function pushPair(pairs, name, text) {
  "use shared";
  if (hasTooManyPairs(pairs.length >> 1)) throwTooLong();
  ($push(pairs, name), $push(pairs, text));
}
function addPair(query, name, text) {
  "use shared";
  const pairs = pairsOf(query);
  if ((pairs.length & 511) === 510 && !canGrowTo(16 * pairs.length)) throwTooLong();
  pushPair(pairs, name, text);
  query.$$isChanged = true;
}
function addRecord(query, record) {
  let mayRepeat = false;
  for (const key of __open ? ownKeys(record) : namesOf(record, false))
    // The conversion of an earlier value may have changed that.
    if (!__open || isListedKey(record, key)) {
      const name = wellFormed(key);
      mayRepeat ||= name !== key;
      addPair(query, name, wellFormed(ownValue(record, key)));
    }
  if (mayRepeat) mergePairs(query);
}
/** Keys that only differ in lone surrogates become the same name. */
function mergePairs(query) {
  "use rare";
  const [pairs, firsts] = [pairsOf(query), new Map()];
  for (let i = 0; i < pairs.length; i += 2) {
    const first = firsts.get($at(pairs, i));
    first === undefined ? firsts.set($at(pairs, i), i) : $put(pairs, first + 1, $at(pairs, i + 1));
  }
  keepPairs(query, (pairs, i) => firsts.get($at(pairs, i)) === i);
}
const isListedKey = (o, key) => true;
function setPair(query, name, text) {
  "use shared";
  const pairs = pairsOf(query);
  let [count, isFound] = [0, false];
  for (let i = 0; i < pairs.length; i += 2) {
    if ($at(pairs, i) === name) {
      if (isFound) continue;
      ($put(pairs, i + 1, text), (isFound = true));
    }
    ($swap(pairs, count++, i), $swap(pairs, count++, i + 1));
  }
  if (!isFound) return addPair(query, name, text);
  $truncate(pairs, count);
  query.$$isChanged = true;
}
function sequenceOnly(x) {
  "use rare";
  if (!$is(x, "object")) throw new CodedTypeError("Value is not a sequence", "ERR_INVALID_ARG_TYPE");
  return x[Symbol.iterator] == null ? throwTypeError("Type error") : x;
}
function keepPairs(query, test) {
  const pairs = pairsOf(query);
  let count = 0;
  for (let i = 0; i < pairs.length; i += 2)
    if (test(pairs, i)) ($swap(pairs, count++, i), $swap(pairs, count++, i + 1));
  $truncate(pairs, count);
  query.$$isChanged = true;
}
function needRoomForPairs(count) {
  "use shared";
  "use rare";
  isHeapNearlyFull() ? throwTooLong() : needRoom($min(32 * count, 2 ** 32 - 1));
}
function parseQuery(pairs, text) {
  "use shared";
  let count = 0;
  // A list of all the parts could fill the heap.
  for (let from = +text.startsWith("?") | 0; from < text.length;) {
    const end = text.indexOf("&", from);
    const part = text.slice(from, end < 0 ? text.length : end);
    from = end < 0 ? text.length : end + 1;
    if (part && !(++count & 16383)) needRoomForPairs(count);
    const at = part.includes("=") ? part.indexOf("=") : part.length;
    if (part) pushPair(pairs, decodeForm(part.slice(0, at)), decodeForm(part.slice(at + 1)));
  }
}
/** If the heap has no room, it stays as it is. */
function replaceQuery(query, text) {
  "use shared";
  const [pairs, fresh] = [pairsOf(query), newPairs()];
  parseQuery(fresh, text);
  $truncate(pairs, 0);
  for (let i = 0; i < fresh.length; i++) $push(pairs, $at(fresh, i));
  query.$$isChanged = false;
}
function textOfQuery(query) {
  "use shared";
  const [pairs, start] = [pairsOf(query), $c_text_begin()];
  let at = start;
  for (let i = 0; i < pairs.length; i++)
    at = $c_text_escape(i ? $c_text_unit(at, i & 1 ? 61 : 38) : at, textOnly($at(pairs, i)), 1);
  return $c_text_end(start, at) ?? throwTooLong();
}
function pairTest(key, value) {
  const [name, text] = [wellFormed(key), optionalText(value)];
  return (pairs, i) => $at(pairs, i) === name && (text === undefined || $at(pairs, i + 1) === text);
}
function sortPairs(query) {
  const [pairs, names, texts] = [pairsOf(query), [], []];
  for (let i = 0; i < pairs.length; i += 2) (pushText(names, $at(pairs, i)), pushText(texts, $at(pairs, i + 1)));
  const order = orderOfTexts(names);
  $truncate(pairs, 0);
  for (let n = 0; n < order.length; n++) pushPair(pairs, $at(names, order[n] | 0), $at(texts, order[n] | 0));
  query.$$isChanged = true;
}
function findPair(pairs, test) {
  for (let i = 0; i < pairs.length; i += 2) if (test(pairs, i)) return i;
  return -1;
}
class PairSteps extends Steps {
  constructor(query, kind) {
    super();
    this.$$pairs = pairsOf(query);
    this.$$kind = kind;
    this.$$index = -2;
  }
  $$step() {
    const hasMore = this.$$index + 2 < this.$$pairs.length;
    // It stays done, even if the query grows.
    return ((this.$$index = hasMore ? (this.$$index + 2) & 536870911 : 536870911), hasMore);
  }
  next() {
    if (!(this instanceof PairSteps))
      throw withCode(new TypeError("Cannot call next() on a non-Iterator object"), "ERR_INVALID_THIS");
    return this.$$step() ? { value: this.$$current(), done: false } : { value: undefined, done: true };
  }
  $$current() {
    const [name, text] = [this.$$pairs[this.$$index] ?? "", this.$$pairs[this.$$index + 1] ?? ""];
    return this.$$kind === "keys" ? name : this.$$kind === "values" ? text : [name, text];
  }
}
Object.defineProperty(PairSteps.prototype, Symbol.toStringTag, { value: "URLSearchParams Iterator" });
provideClass(
  "URLSearchParams",
  function (source = "") {
    "use sparse";
    if (($runtimeOnly(), !(this instanceof URLSearchParams))) return refuse("globalThis", "URLSearchParams");
    if (this.constructor !== URLSearchParams) return subclassInEngine(this, URLSearchParams, source);
    this.$$isCopied = true;
    this.$$isChanged = false;
    this.$$pairs = newPairs();
    if (!$is(source, "object")) parseQuery(pairsOf(this), wellFormed(source));
    else if (source[Symbol.iterator] == null) addRecord(this, source);
    else
      for (const entry of source) {
        const pair = arrayFrom($is(entry, "array") ? entry : sequenceOnly(entry), wellFormed);
        pair.length === 2 ? addPair(this, textOnly(pair[0]), textOnly(pair[1])) : throwTypeError("Type error");
      }
  },
  {
    append(key, value) {
      const [name, text] = [wellFormed(key), wellFormed(value)];
      addPair(this, name, text);
      afterChangeOfQuery(this, TextChange.APPEND, name, text);
    },
    delete(key, value = undefined) {
      const [name, text] = [wellFormed(key), optionalText(value)];
      const test = pairTest(name, text);
      keepPairs(this, (pairs, i) => !test(pairs, i));
      afterChangeOfQuery(this, text === undefined ? TextChange.DELETE : TextChange.DELETE_PAIR, name, text ?? "");
    },
    get(key) {
      const test = pairTest(key);
      const at = findPair(pairsOf(this), test);
      return at < 0 ? null : $at(pairsOf(this), at + 1);
    },
    getAll(key) {
      const [test, out] = [pairTest(key), []];
      for (let i = 0, pairs = pairsOf(this); i < pairs.length; i += 2)
        if (test(pairs, i)) $push(out, $at(pairs, i + 1));
      return out;
    },
    has(key, value = undefined) {
      return findPair(pairsOf(this), pairTest(key, value)) >= 0;
    },
    set(key, value) {
      const [name, text] = [wellFormed(key), wellFormed(value)];
      setPair(this, name, text);
      afterChangeOfQuery(this, TextChange.SET, name, text);
    },
    sort() {
      sortPairs(this);
      afterChangeOfQuery(this, TextChange.SORT, "", "");
    },
    entries() {
      return new PairSteps(this, "entries");
    },
    keys() {
      return new PairSteps(this, "keys");
    },
    values() {
      return new PairSteps(this, "values");
    },
    forEach(f, self = undefined) {
      if (typeof f !== "function") refuse("query", "forEach", f);
      for (let i = 0, pairs = pairsOf(this); i < pairs.length; i += 2)
        $call(f, self, $at(pairs, i + 1), $at(pairs, i), this);
    },
    toString() {
      return textOfQuery(this);
    },
    get size() {
      return pairsOf(this).length >> 1;
    },
  },
);
for (const [name, { value: run }] of Object.entries(
  Object.getOwnPropertyDescriptors(HOST["URLSearchParams.prototype"]),
)) {
  const length = run?.length;
  const { [name]: method } = {
    [name](...args) {
      if ($is(this, "host")) return forward(method, this, ...args);
      if (!(this instanceof URLSearchParams)) return refuse("query prototype", name);
      if (args.length < length) return refuse("query", name, ...args);
      return $call(run, this, ...args);
    },
  };
  if (run) HOST["URLSearchParams.prototype"][name] = Object.defineProperty(method, "length", { value: length });
}
addUnlisted("URLSearchParams.prototype", Symbol.iterator, HOST["URLSearchParams.prototype"].entries);
addUnlisted("URLSearchParams.prototype", "$$send", function () {
  "use reserve";
  __open && !$hasOwn(this, "$$pairs") ? $c_host_text("object") : sendAsText(this, "query", textOfQuery(this));
});
