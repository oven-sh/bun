// What fetch and WebSocket share of HTTP/1.1 and of proxies.

const { nameOf, trimmed } = require("./headers");

function authorizationOf({ username, password }) {
  if (!username && !password) return;
  const text = `${username}:${password}`.replace(/%[\da-f]{2}/gi, x => String.fromCharCode(parseInt(x.slice(1), 16)));
  return `Basic ${Buffer.from(text, "latin1").toString("base64")}`;
}
/** Unlike a WebSocket, "fetch" sends none that are badly escaped. */
const credentialsOf = url =>
  !url.href.includes("@") || /%(?![\da-f]{2})/i.test(`${url.username}:${url.password}`)
    ? undefined
    : authorizationOf(url);
function linesOf(fields, defaults) {
  let text = "";
  const list = fields.count ? fields.forRequest() : [];
  for (let n = 0; n < list.length; n += 2) text += `${list[n]}: ${list[n + 1]}\r\n`;
  return defaults ? text + missingLines(fields, defaults) : text;
}
function missingLines(fields, defaults) {
  let text = "";
  for (const name of Object.keys(defaults))
    if (defaults[name] && !fields.has(nameOf(name).key)) text += `${name}: ${defaults[name]}\r\n`;
  return text;
}

/** A peer that has sent nonsense may never send the rest. This looks at the first line and at the latest input. */
const cannotStartHead = text =>
  /^.{7}(\D|.[^ ]|. +([^ \d]|\d{1,2}\D|\d{3}[^ \r\n]))/s.test(text.slice(0, 32)) ||
  /[\0-\x08\v\f\x0e-\x1f\x7f]|\r[^\n]|\n(?![\w!#$%&'*+.^\x60|~-]+(:|$)|\r?$)/.test(text.slice(-4224));

/** As src/dotenv/no_proxy.rs. */
function isExempt(list, url, ownPort) {
  const bare = name => name.replace(/^\[(.*)\]$|\.$/, "$1");
  const written = text => $sys.addressBytes(text)?.reduce((bits, byte) => bits + byte.toString(2).padStart(8, "0"), "");
  const bitsOf = text => written(text)?.replace(/^0{80}1{16}/, "");
  const host = bare(url.hostname);
  const address = bitsOf(host);
  return list
    .replace(/[A-Z]+/g, letters => letters.toLowerCase())
    .split(/[, \t\r\n]/)
    .some(entry => {
      const range = /^\[(.*:.*)\]\/(\d+)$/.exec(entry) ?? /^([^/]*)\/(\d+)$/.exec(entry);
      if (range) {
        const network = bitsOf(range[1]);
        const count = network && range[2] - written(range[1]).length + network.length;
        return (
          count >= 0 &&
          count <= network.length &&
          network.length === address?.length &&
          address.startsWith(network.slice(0, count))
        );
      }
      const [, given = entry, port] = /^\[(.*?)\](?::(.*))?/.exec(entry) ?? /^([^:]*):([^:]*)$/.exec(entry) ?? [];
      const name = given.replace(/^\*?\.|\.$/g, "");
      if (!name || (port !== undefined && !(/^\d+$/.test(port) && +port === ownPort))) return false;
      return entry === "*" || (address ? bitsOf(name) === address : `.${host}`.endsWith(`.${name}`));
    });
}

const connectRequest = (Host, fields, lines) =>
  Buffer.from(
    `CONNECT ${Host} HTTP/1.1\r\n${missingLines(fields, { Host, "Proxy-Connection": "Keep-Alive" })}${lines}\r\n`,
    "latin1",
  );

/** Of the text up to the empty line. The lines are names and values in turn. Undefined if it is malformed. */
function parseHead(text) {
  const all = text.split(/\r?\n/);
  const first = /^HTTP\/1\.(\d) +([1-9]\d\d)(?: +(?! )([^\0-\x08\n-\x1f\x7f]*))?$/.exec(all[0]);
  if (!first) return;
  const lines = [];
  for (let n = 1; n < all.length - 1; n++) {
    const line = all[n];
    const colon = line.indexOf(":");
    const name = colon > 0 && line.slice(0, colon);
    if (!name || !nameOf(name) || /[\0-\x08\n-\x1f\x7f]/.test(line)) return;
    lines.push(name, trimmed(line.slice(colon + 1)));
  }
  return { isOld: first[1] === "0", status: +first[2], statusText: first[3] ?? "", lines };
}

/** What the clients need of a URL, whatever the program has done to that class. The numbers are as in URL_PARTS. */
class Address {
  constructor(href) {
    this.href = href;
  }
  get protocol() {
    return $prelude.partOfURL(this.href, 0);
  }
  get username() {
    return $prelude.partOfURL(this.href, 1);
  }
  get password() {
    return $prelude.partOfURL(this.href, 2);
  }
  get host() {
    return $prelude.partOfURL(this.href, 3);
  }
  get hostname() {
    return $prelude.partOfURL(this.href, 4);
  }
  get port() {
    return $prelude.partOfURL(this.href, 5);
  }
  get pathname() {
    return $prelude.partOfURL(this.href, 6);
  }
  get hash() {
    return $prelude.partOfURL(this.href, 7);
  }
  get search() {
    return $prelude.partOfURL(this.href, 8);
  }
  get origin() {
    return $prelude.partOfURL(this.href, 9);
  }
  get withoutCredentials() {
    return $prelude.withoutPart($prelude.withoutPart(this.href, 2), 1);
  }
  dropHash() {
    const { href } = this;
    // A data: URL may be very long. If nearly all of it stays, this needs no copy.
    const at = href.length > 1024 && href.startsWith("data:") && href[5] !== "/" ? href.indexOf("#") : -1;
    this.href = at > 0.99 * href.length ? href.slice(0, at) : $prelude.withoutPart(href, 7);
  }
}
/** Null if it is not valid, and empty if there is no room for it. */
function parseURL(text, base) {
  const href = $prelude.hrefFor(text, base);
  return href ? new Address(href) : (href ?? null);
}

module.exports = {
  parseURL,
  authorizationOf,
  credentialsOf,
  linesOf,
  missingLines,
  connectRequest,
  cannotStartHead,
  parseHead,
  isExempt,
};
