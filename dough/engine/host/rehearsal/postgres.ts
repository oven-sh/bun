"use dough";
// The protocol of PostgreSQL, version 3
import { big, bigAt, Service } from "./service.ts";
import { Refusal, Statement } from "./tables.ts";

const KINDS = ["boolean", "bytes", "bigint", "integer", "json", "number", "date", "time", "numeric", "uuid", "strings"];
const TYPES = [16, 17, 20, 23, 3802, 701, 1082, 1184, 1700, 2950, 1009];
const TEXT = 25;
const SETTINGS = ["server_version\x0016.2", "client_encoding\0UTF8", "DateStyle\0ISO, MDY", "integer_datetimes\0on", "TimeZone\0UTC"];
const OTHERS = ["begin", "commit", "rollback", "create", "alter", "drop", "show", "listen", "savepoint", "release"];
const WITH_TLS = 80877103;

function textAt(body: string, at: int): string {
  return body.slice(at, Math.max(body.indexOf("\0", at), at));
}

class Portal {
  constructor(
    readonly statement: Statement,
    readonly given: Gc<(string | null)[]>,
    /** As text, it is the same in both formats. */
    readonly wantsBinary: boolean,
  ) {}
}

export class Postgres extends Service {
  private hasStarted = false;
  private state = "I";
  private hasFailed = false;
  private readonly statements = new Map<string, Statement>();
  private readonly portals = new Map<string, Portal>();

  private send(type: string, body: string): void {
    this.say(type + big(body.length + 4, 4) + body);
  }

  private describe(statement: Statement, isBinary: boolean): string {
    statement.describe();
    const one = (name: string, type: int): string =>
      name + "\0" + big(0, 6) + big(type, 4) + "\xff\xff\xff\xff\xff\xff" + big(isBinary ? 1 : 0, 2);
    const all = statement.columns.map(c => one(c.name, isBinary || !KINDS.includes(c.kind) ? TEXT : TYPES[KINDS.indexOf(c.kind)]));
    return big(all.length, 2) + all.join("");
  }

  private execute(statement: Statement, given: (string | null)[]): void {
    const verb = statement.verb;
    if (verb === "") return this.send("I", "");
    try {
      if (this.state === "E" && verb !== "rollback" && verb !== "commit") throw new Refusal("25P02");
      for (const row of statement.run(given)) {
        this.send("D", big(row.length, 2) + row.map(cell => (cell === null ? "\xff\xff\xff\xff" : big(cell.length, 4) + cell)).join(""));
      }
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      this.hasFailed = true;
      if (this.state === "T") this.state = "E";
      return this.send("E", "SERROR\0VERROR\0C" + e.code + "\0Mrefused\0Dno\0Fa.c\0L1\0Ra\0\0");
    }
    if (verb === "begin" || verb === "start" || (verb === "rollback" && this.state === "E" && statement.isPartial)) this.state = "T";
    else if ((verb === "commit" || verb === "rollback" || verb === "end") && !statement.isPartial) this.state = "I";
    const isCounted = ["select", "insert", "update", "delete"].includes(verb);
    this.send(
      "C",
      (isCounted
        ? verb.toUpperCase() + (verb === "insert" ? " 0 " : " ") + statement.count
        : OTHERS.includes(verb)
          ? verb.toUpperCase()
          : "SET") + "\0",
    );
  }

  private query(text: string): void {
    const isOne = text.includes("'") || text.includes("$$");
    for (const part of isOne ? [text] : text.split(";").filter((each, i) => i === 0 || each.trim() !== "")) {
      const statement = new Statement(part),
        description = this.describe(statement, false);
      if (statement.columns.length > 0) this.send("T", description);
      this.execute(statement, []);
      if (this.hasFailed) break;
    }
    this.synchronize();
  }

  private synchronize(): void {
    this.hasFailed = false;
    this.send("Z", this.state);
  }

  private bind(body: string): void {
    const portal = textAt(body, 0),
      name = textAt(body, portal.length + 1);
    let at = portal.length + name.length + 2;
    const formats = at + 2,
      kinds = bigAt(body, at, 2),
      given: Gc<(string | null)[]> = [];
    at += 2 + 2 * kinds;
    const count = bigAt(body, at, 2);
    for (at += 2; given.length < count;) {
      const size = bigAt(body, at, 4),
        isBinary = kinds > 0 && bigAt(body, formats + (kinds === 1 ? 0 : 2 * given.length), 2) === 1;
      given.push(size === 4294967295 ? null : isBinary ? "\\x00" : body.slice(at + 4, at + 4 + size));
      at += size === 4294967295 ? 4 : 4 + size;
    }
    const statement = this.statements.get(name);
    if (statement !== undefined) this.portals.set(portal, new Portal(statement, given, body.includes("\x01", at + 2)));
    this.send("2", "");
  }

  private tell(body: string): void {
    const name = body.slice(1, -1),
      portal = body.startsWith("P") ? this.portals.get(name) : undefined,
      statement = portal?.statement ?? this.statements.get(name);
    if (statement === undefined) return this.send("n", "");
    if (portal === undefined) this.send("t", big(statement.parameters, 2) + big(TEXT, 4).repeat(statement.parameters));
    const description = this.describe(statement, portal?.wantsBinary ?? false);
    if (statement.columns.length > 0) this.send("T", description);
    else this.send("n", "");
  }

  private start(text: string): int {
    const size = bigAt(text, 0, 4);
    if (size > text.length) return 0;
    this.expectsTls = bigAt(text, 4, 4) === WITH_TLS;
    this.hasStarted = !this.expectsTls;
    if (this.expectsTls) return (this.say("S"), size);
    this.send("R", big(0, 4));
    for (const setting of SETTINGS) this.send("S", setting + "\0");
    this.send("K", big(1, 4) + big(1, 4));
    this.synchronize();
    return Math.max(size, 8);
  }

  serve(text: string): int {
    if (!this.hasStarted) return this.start(text);
    const size = Math.max(bigAt(text, 1, 4), 4) + 1,
      type = text[0],
      body = text.slice(5, size);
    if (text.length < 5 || size > text.length) return 0;
    if (type === "S") this.synchronize();
    else if (type === "X") this.socket.shutDown();
    else if (this.hasFailed) return size;
    else if (type === "Q") this.query(body.slice(0, -1));
    else if (type === "B") this.bind(body);
    else if (type === "D") this.tell(body);
    else if (type === "C") this.send("3", "");
    if (type === "P") {
      const name = textAt(body, 0);
      this.statements.set(name, new Statement(textAt(body, name.length + 1)));
      this.send("1", "");
    }
    const portal = type === "E" ? this.portals.get(textAt(body, 0)) : undefined;
    if (portal !== undefined) this.execute(portal.statement, portal.given);
    return size;
  }
}
