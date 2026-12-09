"use strict";
const { guardMembers, wrongThis } = require("internal/declared");
const errors = require("internal/errors");
const NOT_TOKEN = /[^!#$%&'*+\-.^_`|~A-Za-z0-9]/;
const NOT_QUOTABLE = /[^\t\x20-\x7e\x80-\xff]/;

function checked(text, part, whole, unwanted = NOT_TOKEN) {
  const at = text.search(unwanted);
  if (at >= 0 || (text === "" && unwanted === NOT_TOKEN)) throw errors.ERR_INVALID_MIME_SYNTAX(part, whole, at);
  return text;
}

const lower = text => text.replace(/[A-Z]/g, c => c.toLowerCase());
const quoted = value => (value !== "" && !NOT_TOKEN.test(value) ? value : `"${value.replace(/["\\]/g, "\\$&")}"`);

const limited = text => (binding.expectText(text.length), text);

let isParams, isType, add;

class MIMEParams {
  #all = new Map();

  static {
    isParams = v => Object(v) === v && #all in v;
    add = (params, name, value) => params.#all.has(name) || params.#all.set(name, value);
  }

  get(name) {
    return this.#all.get(`${name}`) ?? null;
  }

  has(name) {
    return this.#all.has(`${name}`);
  }

  set(name, value) {
    this.#all.set(checked(`${name}`, "parameter name", `${name}`), checked(`${value}`, "parameter value", `${value}`, NOT_QUOTABLE));
  }

  delete(name) {
    this.#all.delete(`${name}`);
  }

  toString() {
    return limited(Array.from(this.#all, ([name, value]) => `${name}=${quoted(value)}`).join(";"));
  }

  entries() {
    return this.#all.entries();
  }

  keys() {
    return this.#all.keys();
  }

  values() {
    return this.#all.values();
  }
}

class MIMEType {
  #type;
  #subtype;
  #params = new MIMEParams();

  static {
    isType = v => Object(v) === v && #type in v;
  }

  constructor(input) {
    const text = `${input}`;
    const parts = binding.partsOfMime(text);
    if (parts[0] === undefined) throw errors.ERR_INVALID_MIME_SYNTAX(parts[1], text, parts[2]);
    this.#type = parts[0];
    this.#subtype = parts[1];
    for (let i = 2; i < parts.length; i += 2) add(this.#params, parts[i], parts[i + 1]);
  }

  get type() {
    return this.#type;
  }

  set type(v) {
    this.#type = lower(checked(`${v}`, "type", `${v}`));
  }

  get subtype() {
    return this.#subtype;
  }

  set subtype(v) {
    this.#subtype = lower(checked(`${v}`, "subtype", `${v}`));
  }

  get essence() {
    return limited(`${this.#type}/${this.#subtype}`);
  }

  get params() {
    return this.#params;
  }

  toString() {
    const params = `${this.#params}`;
    return params === "" ? this.essence : limited(`${this.essence};${params}`);
  }
}

for (const [c, isOne] of [[MIMEParams, isParams], [MIMEType, isType]]) {
  guardMembers(c, isOne, { enumerable: true }, (key, v) => wrongThis(c.name, v));
  c.prototype.toJSON = c.prototype.toString;
  errors.arrange(c.prototype, ["constructor"]);
  errors.withoutNew(c, "function is not a constructor", "");
}
Object.defineProperty(MIMEParams.prototype, Symbol.iterator, { __proto__: null, value: MIMEParams.prototype.entries, writable: true, configurable: true });
for (const c of [MIMEParams, MIMEType]) Object.defineProperty(c.prototype, Symbol.toStringTag, { __proto__: null, value: c.name, configurable: true });
Object.assign(exports, { MIMEParams, MIMEType });
