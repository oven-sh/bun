"use dough";
const isToken = text => /^[!#$%&'*+\-.^_`|~A-Za-z0-9]*$/.test(text), isQuotable = text => /^[\t\x20-\x7e\x80-\xff]*$/.test(text), lower = text => text.replace(/[A-Z]/g, c => c.toLowerCase());
const trimmedEnd = text => text.replace(/[\r\n\t ]+$/, "");

function isInvalid(what, text, at) {
  return $$coded("TypeError", "ERR_INVALID_MIME_SYNTAX", `The MIME syntax for a ${what} in "${text}" is invalid${at >= 0 ? " at " + at : ""}`);
}

function mustBeToken(what, part, whole) {
  if (part === "" || !isToken(part)) throw isInvalid(what, whole, [...part].findIndex(c => !isToken(c)));
  return part;
}

export class MIMEParams {
  #all = new Map();

  constructor(text = "") {
    for (let at = 0; at < text.length; ) {
      while ("\r\n\t ".includes(text[at] ?? "x")) at++;
      let end = at;
      while (end < text.length && text[end] !== ";" && text[end] !== "=") end++;
      const name = lower(text.slice(at, end));
      at = end + 1;
      if (text[end] !== "=") continue;
      let value = "";
      if (text[at] === '"') {
        for (at++; at < text.length && text[at] !== '"'; at++) value += text[at] === "\\" && at + 1 < text.length ? text[++at] : text[at];
        end = text.indexOf(";", at);
      } else {
        end = text.indexOf(";", at);
        value = trimmedEnd(text.slice(at, end < 0 ? text.length : end));
        if (value === "") value = null;
      }
      at = end < 0 ? text.length : end + 1;
      if (name !== "" && value !== null && isToken(name) && isQuotable(value) && !this.#all.has(name)) this.#all.set(name, value);
    }
  }

  delete(name) {
    this.#all.delete(name);
  }

  get(name) {
    return this.#all.get(name) ?? null;
  }

  has(name) {
    return this.#all.has(name);
  }

  set(name, value) {
    mustBeToken("parameter name", (name = `${name}`), name);
    if (!isQuotable((value = `${value}`))) throw isInvalid("parameter value", value, [...value].findIndex(c => !isQuotable(c)));
    this.#all.set(name, value);
  }

  *entries() {
    for (const each of this.#all.entries()) yield each;
  }

  *keys() {
    for (const each of this.#all.keys()) yield each;
  }

  *values() {
    for (const each of this.#all.values()) yield each;
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  toString() {
    return [...this.#all].map(([name, value]) => name + "=" + (value !== "" && isToken(value) ? value : `"${value.replace(/["\\]/g, "\\$&")}"`)).join(";");
  }

  toJSON() {
    return this.toString();
  }
}

export class MIMEType {
  #type;
  #subtype;
  #params;

  constructor(given) {
    const whole = `${given}`, text = whole.replace(/^[\r\n\t ]+/, ""), slash = text.indexOf("/"), end = text.indexOf(";", slash);
    if (slash < 0) throw isInvalid("type", whole, [...text].findIndex(c => !isToken(c)));
    this.#type = lower(mustBeToken("type", text.slice(0, slash), whole));
    this.#subtype = lower(mustBeToken("subtype", trimmedEnd(text.slice(slash + 1, end < 0 ? text.length : end)), whole));
    this.#params = new MIMEParams(end < 0 ? "" : trimmedEnd(text.slice(end + 1)));
  }

  get type() {
    return this.#type;
  }

  set type(to) {
    this.#type = lower(mustBeToken("type", `${to}`, to));
  }

  get subtype() {
    return this.#subtype;
  }

  set subtype(to) {
    this.#subtype = lower(mustBeToken("subtype", `${to}`, to));
  }

  get essence() {
    return this.#type + "/" + this.#subtype;
  }

  get params() {
    return this.#params;
  }

  toString() {
    const params = this.#params.toString();
    return this.essence + (params === "" ? "" : ";" + params);
  }

  toJSON() {
    return this.toString();
  }
}
