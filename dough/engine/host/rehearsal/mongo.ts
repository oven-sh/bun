"use dough";
"use on demand";
// The protocol of MongoDB. Documents are kept as they come.
import { Slot } from "./clues.ts";
import { below } from "./lines.ts";
import { answers, big, bigAt, hasNothing, howToAnswer, mood, Service } from "./service.ts";

const enum Type {
  Double = 1,
  Text = 2,
  Document = 3,
  List = 4,
  Binary = 5,
  Id = 7,
  Flag = 8,
  Time = 9,
  Null = 10,
  Int = 16,
  Long = 18,
}
const SIZES = [0, 8, -4, 0, 0, -5, 0, 12, 1, 8, 0, 0, 0, -4, 0, 0, 4, 8, 8, 16];
const QUERY = 2004;
const MESSAGE = 2013;
const ONE = "\0\0\0\0\0\0\xf0\x3f";

function reversed(text: string): string {
  return [...text].reverse().join("");
}

function little(value: int, size: int): string {
  return reversed(big(value, size));
}

function littleAt(text: string, at: int): int {
  return bigAt(reversed(text.slice(at, at + 4)), 0, 4);
}

function element(type: Type, name: string, value: string): string {
  return String.fromCharCode(type) + name + "\0" + value;
}

function document(elements: string[]): string {
  const all = elements.join("");
  return little(all.length + 5, 4) + all + "\0";
}

function whole(name: string, value: int): string {
  return element(Type.Int, name, little(value, 4));
}

function text(name: string, value: string): string {
  return element(Type.Text, name, little(value.length + 1, 4) + value + "\0");
}

function list(name: string, documents: string[]): string {
  return element(Type.List, name, document(documents.map((each, i) => element(Type.Document, String(i), each))));
}

function elementsOf(of: string): string[] {
  const all: string[] = [];
  for (let at = 4; at < of.length - 1;) {
    const type = of.charCodeAt(at),
      start = of.indexOf("\0", at) + 1,
      size = SIZES.at(type) ?? 0,
      isSized = size < 0 || type === Type.Document || type === Type.List;
    const end = start + (isSized ? littleAt(of, start) - size : size);
    if (start === 0 || end <= at) break;
    all.push(of.slice(at, end));
    at = end;
  }
  return all;
}

function nameOf(e: string): string {
  return e.slice(1, e.indexOf("\0"));
}

function valueOf(e: string): string {
  return e.slice(e.indexOf("\0") + 1);
}

/** What has been made up as JSON */
class Translator {
  private at = 0;

  constructor(private readonly json: string) {}

  private quoted(): string {
    const start = ++this.at;
    this.at = this.json.indexOf('"', start) + 1 || this.json.length;
    return this.json.slice(start, this.at - 1);
  }

  value(name: string): string {
    const first = this.json.charAt(this.at),
      start = this.at;
    if (first === '"') return text(name, this.quoted());
    if (first === "{" || first === "[") {
      const all: string[] = [];
      for (this.at++; !"]}".includes(this.json.charAt(this.at)); this.at += this.json.charAt(this.at) === "," ? 1 : 0) {
        const key = first === "[" ? String(all.length) : this.quoted();
        if (first === "{") this.at++;
        all.push(this.value(key));
      }
      this.at++;
      return element(first === "{" ? Type.Document : Type.List, name, document(all));
    }
    while (this.at < this.json.length && !",]}".includes(this.json[this.at])) this.at++;
    if (first === "t" || first === "f") return element(Type.Flag, name, first === "t" ? "\x01" : "\0");
    const n = Number(this.json.slice(start, this.at));
    return first === "n"
      ? element(Type.Null, name, "")
      : (n | 0) === n && n >= 0
        ? whole(name, n | 0)
        : element(Type.Double, name, "\0\0\0\0\0\0\x04\x40");
  }
}

class Collection {
  readonly slot = new Slot();
  documents: string[] = [];

  find(filter: string): string[] {
    const wanted = elementsOf(filter).filter(e => !e.slice(1).includes("$") && e.charCodeAt(0) !== 11);
    const found = this.documents.filter(each => wanted.every(e => each.includes(e)));
    if (found.length > (wanted.length > 0 ? 0 : 2) || hasNothing()) return found;
    for (let i = wanted.length > 0 ? 1 : below(20) + 1; i > 0; i--) {
      const made = new Translator(answers().document(this.slot, howToAnswer())).value("");
      const all = elementsOf(
        this.documents.at(below(this.documents.length)) ?? (made.charCodeAt(0) === Type.Document ? valueOf(made) : document([])),
      );
      const id = element(Type.Id, "_id", big(below(1000000000), 12)),
        given = [...wanted, ...(wanted.some(e => nameOf(e) === "_id") ? [] : [id])];
      found.push(document([...given, ...all.filter(e => !given.some(other => nameOf(other) === nameOf(e)))]));
    }
    return found;
  }
}

const collections = new Map<string, Collection>();

function cursor(name: string, documents: string[]): string {
  return element(
    Type.Document,
    "cursor",
    document([list("firstBatch", documents), element(Type.Long, "id", little(0, 8)), text("ns", "a." + name)]),
  );
}

function greeting(): string[] {
  const flags = ["ismaster", "helloOk", "isWritablePrimary"].map(name => element(Type.Flag, name, "\x01"));
  const names = [
    "maxBsonObjectSize",
    "maxMessageSizeBytes",
    "maxWriteBatchSize",
    "logicalSessionTimeoutMinutes",
    "connectionId",
    "minWireVersion",
    "maxWireVersion",
  ];
  const values = [16777216, 48000000, 100000, 30, 1, 0, 21];
  return [...flags, ...names.map((name, i) => whole(name, values[i])), element(Type.Time, "localTime", little(1700000000000, 8))];
}

/** `more` has come next to the command. */
function run(command: string[], more: string[]): string[] {
  const verb = nameOf(command.at(0) ?? "\0\0"),
    name = valueOf(command.at(0) ?? "\0\0").slice(4, -1),
    part = (of: string[], key: string): string => valueOf(of.find(e => nameOf(e) === key) ?? "\0\0");
  if (["hello", "ismaster", "isMaster"].includes(verb)) return greeting();
  if (!collections.has(name)) collections.set(name, new Collection());
  const c = collections.get(name)!,
    given = [...more, ...["documents", "updates", "deletes"].flatMap(key => elementsOf(part(command, key)).map(valueOf))];
  if (verb === "insert" && mood.isBad && below(30) === 0)
    return [whole("n", 0), list("writeErrors", [document([whole("index", 0), whole("code", 11000), text("errmsg", "E11000")])])];
  if (verb === "insert") c.documents = [...c.documents.slice(-200), ...given];
  if (verb === "insert") return [whole("n", given.length)];
  if (verb === "find") return [cursor(name, c.find(part(command, "filter")).slice(0, littleAt(part(command, "limit"), 0) || 50))];
  if (verb === "aggregate" && part(command, "pipeline").includes("\x03n\0"))
    return [cursor(name, [document([whole("_id", 1), whole("n", below(50))])])];
  if (verb === "aggregate") return [cursor(name, c.find(""))];
  if (verb === "listCollections" || verb === "listIndexes") return [cursor(name, [])];
  if (verb === "distinct") return [list("values", [])];
  if (verb === "buildInfo" || verb === "buildinfo") return [text("version", "7.0.0")];
  if (verb === "count") return [whole("n", below(50))];
  if (verb === "findAndModify") {
    const found = c.find(part(command, "query")).at(0);
    const told = element(
      Type.Document,
      "lastErrorObject",
      document([whole("n", found === undefined ? 0 : 1), element(Type.Flag, "updatedExisting", found === undefined ? "\0" : "\x01")]),
    );
    return [told, found === undefined ? element(Type.Null, "value", "") : element(Type.Document, "value", found)];
  }
  if (verb !== "update" && verb !== "delete") return [];
  const found = given.flatMap(each => c.find(part(elementsOf(each), "q")).slice(0, 1));
  if (verb === "delete") c.documents = c.documents.filter(each => !found.includes(each));
  return [whole("n", found.length), whole("nModified", found.length)];
}

export class Mongo extends Service {
  private reply(to: string, code: int, before: string, elements: string[]): void {
    const body = before + document([...elements, element(Type.Double, "ok", ONE)]);
    this.say(little(body.length + 16, 4) + little(1, 4) + to.slice(4, 8) + little(code, 4) + body);
  }

  serve(text: string): int {
    const size = Math.max(littleAt(text, 0), 16),
      code = littleAt(text, 12);
    if (size > text.length) return 0;
    if (code === QUERY) this.reply(text, 1, little(8, 4) + little(0, 12) + little(1, 4), greeting());
    if (code !== MESSAGE) return size;
    const more: string[] = [];
    let command = "";
    for (let at = 20; at + 5 <= size;) {
      const end = Math.min(at + 1 + Math.max(littleAt(text, at + 1), 4), size);
      if (text[at] === "\0") command = text.slice(at + 1, end);
      for (let i = text.indexOf("\0", at + 5) + 1; text[at] === "\x01" && i > 0 && i < end; i += Math.max(littleAt(text, i), 5))
        more.push(text.slice(i, i + littleAt(text, i)));
      at = end;
    }
    const answer = run(elementsOf(command), more);
    if ((bigAt(text, 16, 1) & 2) === 0) this.reply(text, MESSAGE, little(0, 5), answer);
    return size;
  }
}
