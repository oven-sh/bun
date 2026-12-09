"use dough";
// After the URL Pattern Standard
const PARTS = ["protocol", "username", "password", "hostname", "port", "pathname", "search", "hash"], PORTS = { __proto__: null, ftp: "21", file: "", http: "80", https: "443", ws: "80", wss: "443" };
const BEGINS = /^[\p{ID_Start}$_]$/u, GOES_ON = /^[\p{ID_Continue}$\u200c\u200d]$/u, ALL = ".*";
const forRegExp = text => text.replace(/[.+*?^${}()[\]|/\\]/g, "\\$&"), forPattern = text => text.replace(/[+*?:{}()\\]/g, "\\$&");

/** Where the expression that begins at `from` ends, or what is wrong with it */
function endOfExpression(all, from) {
  for (let at = from, depth = 1; at < all.length; at++) {
    const c = all[at];
    if (c > "\x7f") return "Current codepoint is not ascii.";
    if (at === from && c === "?") return "Regex cannot start with modifier.";
    if (c === "\\") {
      if (++at === all.length || all[at] > "\x7f") return "No character is provided after escape.";
    } else if (c === ")" && --depth === 0) {
      return at === from ? "Regex length is zero." : at;
    } else if (c === "(") {
      depth++;
      if (all[at + 1] !== "?") return "Required ( is not followed by ?.";
    }
  }
  return "Current open token does not have a corresponding close token.";
}

function tokensOf(text, isLenient) {
  const all = [...text], tokens = [], SIGNS = { "*": "asterisk", "+": "modifier", "?": "modifier", "{": "open", "}": "close" };
  for (let at = 0; at < all.length; ) {
    const c = all[at], add = (type, value, next) => void (tokens.push({ type, value, at }), (at = next));
    const refuse = why => {
      if (!isLenient) throw new TypeError(why);
      add("invalid", c, at + 1);
    };
    if (c === "\\") {
      if (at + 1 === all.length) refuse("No character is provided after escape.");
      else add("escaped", all[at + 1], at + 2);
    } else if (c === ":") {
      let end = at + 1;
      while (end < all.length && (end === at + 1 ? BEGINS : GOES_ON).test(all[end])) end++;
      if (end === at + 1) refuse(`Name position ${end} is less than name start ${end}`);
      else add("name", all.slice(at + 1, end).join(""), end);
    } else if (c === "(") {
      const end = endOfExpression(all, at + 1);
      if (typeof end === "string") refuse(end);
      else add("regexp", all.slice(at + 1, end).join(""), end + 1);
    } else {
      add(Object.hasOwn(SIGNS, c) ? SIGNS[c] : "char", c, at + 1);
    }
  }
  return [...tokens, { type: "end", value: "", at: all.length }];
}

function partsOf(text, { prefix: usual, segment }, encode) {
  const tokens = tokensOf(text, false), parts = [];
  let at = 0, pending = "", count = 0;
  const take = (...types) => (types.includes(tokens[at].type) ? tokens[at++] : undefined), must = type => {
    if (!take(type)) throw new TypeError("Null token was produced when consuming a required token.");
  };
  const flush = () => void (pending !== "" && parts.push({ type: "fixed", value: encode(pending), modifier: "" }), (pending = ""));
  const words = () => {
    let all = "";
    for (let it; (it = take("char", "escaped")); ) all += it.value;
    return all;
  };
  const add = (prefix, name, matcher, suffix) => {
    const modifier = take("modifier", "asterisk")?.value ?? "";
    if (!name && !matcher && modifier === "") return void (pending += prefix);
    flush();
    if (!name && !matcher) return void (prefix !== "" && parts.push({ type: "fixed", value: encode(prefix), modifier }));
    const value = !matcher ? segment : matcher.type === "asterisk" ? ALL : matcher.value, called = name?.value ?? `${count++}`;
    if (parts.some(it => it.name === called)) throw new TypeError("Duplicate name token produced when adding to parser part list.");
    parts.push({ type: value === segment ? "segment" : value === ALL ? "all" : "regexp", value, modifier, name: called, prefix: encode(prefix), suffix: encode(suffix) });
  };
  while (at < tokens.length) {
    const char = take("char"), name = take("name"), matcher = take("regexp") ?? (name ? undefined : take("asterisk"));
    if (name || matcher) {
      const before = char?.value ?? "";
      if (before !== usual) pending += before;
      flush();
      add(before === usual ? before : "", name, matcher, "");
      continue;
    }
    const fixed = char ?? take("escaped");
    if (fixed) {
      pending += fixed.value;
    } else if (take("open")) {
      const prefix = words(), called = take("name"), inner = take("regexp") ?? (called ? undefined : take("asterisk")), suffix = words();
      must("close");
      add(prefix, called, inner, suffix);
    } else {
      flush();
      must("end");
    }
  }
  return parts;
}

function sourceOf(parts) {
  return parts.map(({ type, value, modifier, prefix, suffix }) => {
    if (type === "fixed") return modifier === "" ? forRegExp(value) : `(?:${forRegExp(value)})${modifier}`;
    const isOnce = modifier === "" || modifier === "?", [before, after] = [forRegExp(prefix), forRegExp(suffix)];
    if (prefix + suffix === "") return isOnce ? `(${value})${modifier}` : `((?:${value})${modifier})`;
    if (isOnce) return `(?:${before}(${value})${after})${modifier}`;
    return `(?:${before}((?:${value})(?:${after}${before}(?:${value}))*)${after})${modifier === "*" ? "?" : ""}`;
  }).join("");
}

function textOf(parts, { prefix: usual, segment }) {
  return parts.map((it, i) => {
    const { type, value, modifier, name, prefix, suffix } = it, last = parts[i - 1], next = parts[i + 1];
    if (type === "fixed") return modifier === "" ? forPattern(value) : `{${forPattern(value)}}${modifier}`;
    const isNamed = !/^\d/.test(name);
    let isGrouped = suffix !== "" || (prefix !== "" && prefix !== usual);
    if (!isGrouped && isNamed && type === "segment" && modifier === "" && next && !next.prefix && !next.suffix) isGrouped = next.type === "fixed" ? GOES_ON.test([...next.value][0]) : /^\d/.test(next.name);
    isGrouped ||= prefix === "" && last?.type === "fixed" && last.value.at(-1) === usual;
    const isStar = !isNamed && (!last || last.type === "fixed" || last.modifier !== "" || isGrouped || prefix !== "");
    const matcher = type === "regexp" ? `(${value})` : type === "segment" ? (isNamed ? "" : `(${segment})`) : isStar ? "*" : `(${ALL})`;
    const guard = type === "segment" && isNamed && suffix !== "" && GOES_ON.test([...suffix][0]) ? "\\" : "", inner = forPattern(prefix) + (isNamed ? ":" + name : "") + matcher + guard + forPattern(suffix);
    return (isGrouped ? `{${inner}}` : inner) + modifier;
  }).join("");
}

function compiled(text, encode, { delimiter = "", prefix = "", ignoreCase = false }) {
  const how = { prefix, segment: `[^${forRegExp(delimiter)}]+?` }, parts = partsOf(text, how, encode);
  try {
    const matcher = new RegExp(`^${sourceOf(parts).replaceAll("[^]", "[\\s\\S]")}$`, ignoreCase ? "vi" : "v");
    return { text: textOf(parts, how), matcher, names: parts.filter(it => it.type !== "fixed").map(it => it.name), hasExpressions: parts.some(it => it.type === "regexp") };
  } catch {
    throw new TypeError("Unable to create RegExp object regular expression from provided URLPattern string.");
  }
}

const isWrong = what => new TypeError(`Invalid input to canonicalize a URL ${what} string.`), set = (name, value, base = "https://dummy.invalid/") => Object.assign(new URL(base), { [name]: value })[name];
const CANONICAL = {
  protocol(value) {
    if (!URL.canParse(value + "://dummy.invalid/")) throw isWrong("protocol");
    return new URL(value + "://dummy.invalid/").protocol.slice(0, -1);
  },
  username: value => set("username", value),
  password: value => set("password", value),
  hostname(value) {
    const name = value.replace(/[\t\n\r]/g, "").split(/[/?#\\]/)[0];
    if (/[:@]/.test(name.replace(/^\[.*\]$/, "")) || !URL.canParse(`https://${name}/`)) throw isWrong("host");
    return new URL(`https://${name}/`).hostname;
  },
  address(value) {
    if (!/^[\da-f[\]:]*$/i.test(value)) throw isWrong("IPv6 host");
    return value.toLowerCase();
  },
  port(value, protocol) {
    const digits = /^\d*/.exec(value.replace(/[\t\n\r]/g, ""))[0];
    if (digits === "" || +digits > 65535) throw isWrong("port");
    return PORTS[protocol] === `${+digits}` ? "" : `${+digits}`;
  },
  pathname: value => (value[0] === "/" ? set("pathname", value) : set("pathname", "/-" + value).slice(2)),
  opaque: value => new URL("a:-" + value.split(/[?#]/)[0] + "-").pathname.slice(1, -1),
  search: value => set("search", "?" + value).slice(1),
  hash: value => set("hash", "#" + value).slice(1),
};
const canonical = (name, value, protocol) => (value === "" ? "" : CANONICAL[name](value, protocol)), encoder = name => value => canonical(name, value);
const isSpecial = ({ matcher }) => Object.keys(PORTS).some(it => matcher.test(it));

function processed(init, isPattern, result) {
  const has = (...names) => names.some(name => init[name] !== undefined), seen = text => (isPattern ? forPattern(text) : text), made = (name, value) => (isPattern ? value : canonical(name, value, result.protocol));
  let base;
  if (has("baseURL")) {
    if (!URL.canParse(init.baseURL)) throw new TypeError("Invalid baseURL.");
    base = new URL(init.baseURL);
    const order = ["protocol", "hostname", "port", "pathname", "search", "hash"], values = [base.protocol.slice(0, -1), base.hostname, base.port, base.pathname, base.search.slice(1), base.hash.slice(1)];
    order.forEach((name, i) => has(...order.slice(0, i + 1)) || (result[name] = seen(values[i])));
    if (!isPattern && !has("protocol", "hostname", "port", "username")) result.username = base.username;
    if (!isPattern && !has("protocol", "hostname", "port", "username", "password")) result.password = base.password;
  }
  if (has("protocol")) result.protocol = made("protocol", init.protocol.replace(/:$/, ""));
  for (const name of ["username", "password", "hostname", "port"]) if (has(name)) result[name] = made(name, init[name]);
  if (has("pathname")) {
    const isAbsolute = (isPattern ? /^(\/|\\\/|\{\/)/ : /^\//).test(init.pathname), above = base?.pathname[0] === "/" && !isAbsolute ? seen(base.pathname).replace(/[^/]*$/, "") : "";
    result.pathname = made(!result.protocol || result.protocol in PORTS ? "pathname" : "opaque", above + init.pathname);
  }
  if (has("search")) result.search = made("search", init.search.replace(/^\?/, ""));
  if (has("hash")) result.hash = made("hash", init.hash.replace(/^#/, ""));
  return result;
}

function taken(text) {
  const all = [...text], tokens = tokensOf(text, true), result = {}, ORDER = ["init", "protocol", "authority", "username", "password", "hostname", "port", "pathname", "search", "hash"];
  let state = "init", start = 0, at = 0, step = 1, depth = 0, brackets = 0, isUsual = false;
  const is = (value, i = at) => tokens[i]?.value === value && ["char", "escaped", "invalid"].includes(tokens[i].type), part = () => all.slice(tokens[Math.min(start, tokens.length - 1)].at, tokens[at].at).join("");
  const isSearch = () => is("?") || (tokens[at].value === "?" && !["name", "regexp", "close", "asterisk"].includes(tokens[at - 1]?.type));
  const rewind = to => void (([at, step] = [start, 0]), (state = to ?? state));
  const change = (to, skip) => {
    if (state !== "init" && state !== "authority") result[state] = part();
    for (const name of state === "init" || to === "done" ? [] : ["hostname", "pathname", "search"]) {
      if (ORDER.indexOf(state) < ORDER.indexOf(name) && ORDER.indexOf(name) < ORDER.indexOf(to)) result[name] ??= name === "pathname" && isUsual ? "/" : "";
    }
    [state, start, step] = [to, (at += skip), 0];
  };
  const onwards = (...names) => {
    if (names.includes("pathname") && is("/")) change("pathname", 0);
    else if (names.includes("search") && isSearch()) change("search", 1);
    else if (is("#")) change("hash", 1);
  };
  for (; at < tokens.length; at += step) {
    const { type } = tokens[at];
    step = 1;
    if (type === "end") {
      if (state === "init") rewind(), change(is("#") ? "hash" : isSearch() ? "search" : "pathname", +(is("#") || isSearch()));
      else if (state === "authority") rewind("hostname");
      else break;
    } else if (type === "open" || (depth > 0 && type !== "close")) {
      depth += +(type === "open");
    } else {
      depth -= +(depth > 0);
      if (state === "init" && is(":")) rewind("protocol");
      else if (state === "protocol" && is(":")) {
        isUsual = isSpecial(compiled(part(), encoder("protocol"), {}));
        const hasSlashes = is("/", at + 1) && is("/", at + 2);
        change(hasSlashes || isUsual ? "authority" : "pathname", hasSlashes ? 3 : 1);
      } else if (state === "authority" && is("@")) rewind("username");
      else if (state === "authority" && (is("/") || isSearch() || is("#"))) rewind("hostname");
      else if (state === "username" && (is(":") || is("@"))) change(is(":") ? "password" : "hostname", 1);
      else if (state === "password" && is("@")) change("hostname", 1);
      else if (state === "hostname" && (is("[") || is("]"))) brackets += is("[") ? 1 : -1;
      else if (state === "hostname" && is(":") && brackets === 0) change("port", 1);
      else if (state === "hostname" || state === "port") onwards("pathname", "search");
      else if (state === "pathname") onwards("search");
      else if (state === "search") onwards();
    }
  }
  change("done", 0);
  if (result.hostname !== undefined) result.port ??= "";
  return result;
}

const textsIn = init => Object.fromEntries([...PARTS, "baseURL"].sort().filter(name => init?.[name] !== undefined).map(name => [name, `${init[name]}`]));
const isInit = x => x == null || (typeof x === "object" && !(x instanceof URL));

export class URLPattern {
  #parts;

  constructor(input, base, options) {
    if (isInit(base)) [base, options] = [undefined, options ?? base];
    if (isInit(input) && base !== undefined) throw new TypeError("Constructor with a URLPatternInit should have a null baseURL argument.");
    const init = isInit(input) ? textsIn(input) : { ...taken(`${input}`), ...(base !== undefined && { baseURL: `${base}` }) };
    if (!isInit(input) && base === undefined && !init.protocol) throw new TypeError("Relative constructor string must have additional baseURL argument.");
    const all = { ...Object.fromEntries(PARTS.map(name => [name, "*"])), ...processed(init, true, {}) }, ignoreCase = !!options?.ignoreCase;
    if (PORTS[all.protocol] === all.port) all.port = "";
    const protocol = compiled(all.protocol, encoder("protocol"), {}), plainly = name => compiled(all[name], encoder(name), {});
    this.#parts = {
      protocol,
      username: plainly("username"),
      password: plainly("password"),
      hostname: compiled(all.hostname, encoder(/^(\[.|\{\[|\\\[)/.test(all.hostname) ? "address" : "hostname"), { delimiter: "." }),
      port: plainly("port"),
      pathname: isSpecial(protocol) ? compiled(all.pathname, encoder("pathname"), { delimiter: "/", prefix: "/", ignoreCase }) : compiled(all.pathname, encoder("opaque"), { ignoreCase }),
      search: compiled(all.search, encoder("search"), { ignoreCase }),
      hash: compiled(all.hash, encoder("hash"), { ignoreCase }),
    };
  }

  test(input, base) {
    return this.exec(input, base) !== null;
  }

  exec(input, base) {
    let given;
    if (isInit(input)) {
      if (base !== undefined) throw new TypeError("Base URL string is provided with a URLPatternInit. If URLPatternInit is provided, please use URLPatternInit.baseURL property instead");
      try {
        given = processed((input = textsIn(input)), false, Object.fromEntries(PARTS.map(name => [name, ""])));
      } catch {
        return null;
      }
    } else {
      const url = URL.parse((input = `${input}`), base);
      if (url === null) return null;
      given = Object.fromEntries(PARTS.map(name => [name, name === "protocol" ? url[name].slice(0, -1) : name === "search" || name === "hash" ? url[name].slice(1) : url[name]]));
    }
    const result = { inputs: base === undefined ? [input] : [input, `${base}`] };
    for (const name of PARTS) {
      const { matcher, names } = this.#parts[name], found = matcher.exec(given[name]);
      if (found === null) return null;
      result[name] = { input: given[name], groups: Object.fromEntries(names.map((it, i) => [it, found[i + 1]])) };
    }
    return result;
  }

  get hasRegExpGroups() {
    return PARTS.some(name => this.#parts[name].hasExpressions);
  }

  get [Symbol.toStringTag]() {
    return "URLPattern";
  }

  static {
    for (const name of PARTS) {
      Object.defineProperty(this.prototype, name, {
        get() {
          return this.#parts[name].text;
        },
        enumerable: true,
        configurable: true,
      });
    }
  }
}
