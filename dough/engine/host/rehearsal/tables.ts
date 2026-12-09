"use dough";
"use on demand";
// A database that has every table. It remembers what it is told and makes up the rest.
import { lowered } from "../../../bun/net/ascii.ts";
import { MARKED } from "../../index.ts";
import { sourcesRead } from "../loader.ts";
import { isOnStage } from "../loop.ts";
import { Slot } from "./clues.ts";
import { below, How, pick } from "./lines.ts";
import { answers, hasNothing, howToAnswer, mood } from "./service.ts";
import { find, isName, kindNamed, listAt, tokensIn, unquoted } from "./sql.ts";

const VERBS = ["select", "insert", "update", "delete"];
const CLAUSES = [
  "from",
  "where",
  "group",
  "having",
  "order",
  "limit",
  "offset",
  "union",
  "returning",
  "for",
  "into",
  "set",
  "using",
  "on",
  ";",
];
const JOINS = ["join", "left", "right", "inner", "full", "cross", "natural", "values", "default", "select"];
const CONSTRAINTS = ["primary", "foreign", "unique", "constraint", "check", "like", "exclude", "key", "index"];
const SUMS = ["count", "sum", "avg", "min", "max", "json_agg", "jsonb_agg", "array_agg", "string_agg", "bool_or", "bool_and"];
const MOST_ROWS = 200;

type Cell = string | null;
type Row = Map<string, Cell>;

export class Refusal extends Error {
  constructor(readonly code: string) {
    super("refused");
  }
}

function fits(kind: string, text: string): boolean {
  if (kind === "uuid") return text.length === 36;
  if (kind === "boolean") return ["t", "f", "true", "false", "1", "0"].includes(text);
  if (kind === "time" || kind === "date") return text.charAt(4) === "-";
  if (kind === "strings") return text.startsWith("{");
  if (kind === "json") return text.startsWith("{") || text.startsWith("[");
  if (!["integer", "bigint", "number", "numeric"].includes(kind)) return true;
  return text !== "" && isFinite(Number(text)) && (kind[0] === "n" || !text.includes("."));
}

class Table {
  readonly slot = new Slot();
  /** With their kinds, as far as these have been said */
  readonly columns = new Map<string, string>();
  readonly defaults = new Map<string, string>();
  readonly unique: string[] = [];
  rows: Gc<Row>[] = [];
  isDeclared = false;
  isNew = false;
  private lastId = 0;

  constructor(readonly name: string) {}

  declare(parts: string[]): void {
    if (CONSTRAINTS.includes(parts[0])) return;
    const name = unquoted(parts[0]),
      first = parts.at(parts.indexOf("default") + 1) ?? "";
    this.columns.set(name, parts.includes("[") ? "strings" : kindNamed(parts.at(1) ?? "") || "string");
    if (parts.includes("unique") || parts.includes("primary")) this.unique.push(name);
    if (parts.includes("default") && (!isName(first) || first === "true" || first === "false"))
      this.defaults.set(name, first.replace("'", ""));
  }

  names(): string[] {
    if (this.isDeclared) return [...this.columns.keys()];
    const all = new Set<string>(["id", ...this.columns.keys(), ...this.slot.members.keys()]);
    return howToAnswer() === How.Probing ? [...all, MARKED] : [...all];
  }

  kindOf(name: string): string {
    const slot = this.slot.members.get(name),
      seen = slot === undefined ? "" : slot.members.size > 0 || slot.type === "array" || slot.type === "object" ? "json" : slot.type;
    const isTime = seen === "date" || ["_at", "At", "date", "Date", "time", "Time"].some(end => name.endsWith(end));
    const usual = answers().kindOf(name);
    return this.columns.get(name) || (isTime ? "time" : seen || (usual === "array" ? "string" : usual === "object" ? "json" : usual));
  }

  check(name: string, value: Cell): void {
    if (value === null || fits(this.kindOf(name), value)) return;
    if (this.isDeclared) throw new Refusal("22P02");
    this.columns.set(name, fits("json", value) ? "json" : fits("number", value) ? "number" : "string");
  }

  add(row: Gc<Row>): void {
    for (const [name, value] of this.defaults) if (!row.has(name)) row.set(name, value);
    if (!row.has("id")) row.set("id", this.kindOf("id") === "uuid" ? invent("id", "uuid", undefined) : String(++this.lastId));
    if (this.unique.some(name => row.has(name) && this.rows.some(other => other.get(name) === row.get(name)))) throw new Refusal("23505");
    if (this.rows.push(row) > MOST_ROWS) this.rows.splice(MOST_ROWS >> 1, 1);
  }
}

function invent(name: string, kind: string, slot: Slot | undefined): Cell {
  if (mood.isBad && name !== "id" && below(20) === 0) return null;
  if (kind === "integer" || kind === "bigint" || kind === "int") return String(below(100) + 1);
  if (kind === "number" || kind === "numeric") return pick(["1", "2.5", "19.99", "100"]);
  if (kind === "boolean") return pick(["t", "f"]);
  if (kind === "time") return pick(["2024-01-15 10:30:00+00", "2024-02-29 23:59:59.123456+00", "2049-01-01 00:00:00+00"]);
  if (kind === "date") return "2024-01-15";
  if (kind === "uuid") return "3f2504e0-4f89-41d3-9a0c-" + String(100000000000 + below(1000000000));
  if (kind === "bytes") return "\\x00ff80";
  if (kind === "strings") return pick(["{}", "{a}", '{a,"b c",d}']);
  return kind === "json" ? answers().document(slot ?? new Slot(), howToAnswer()) : answers().plain(name, slot, howToAnswer());
}

const tables = new Map<string, Table>();

function declareAll(tokens: string[], isRun: boolean): void {
  const open = tokens.indexOf("("),
    table = tableNamed(unquoted(tokens.at(open - 1) ?? ""));
  table.isNew ||= isRun;
  if (table.isDeclared) return;
  table.isDeclared = true;
  for (const parts of listAt(tokens, open + 1, [])) table.declare(parts);
}

function tableNamed(name: string): Table {
  if (tables.size === 0) {
    tables.set("", new Table(""));
    for (const [path, { text }] of sourcesRead) {
      if (path.includes("/node_modules/")) continue;
      for (const mark of ["create table", "CREATE TABLE"])
        for (const rest of text.split(mark).slice(1, 60)) declareAll(tokensIn(rest.slice(0, 4000)), false);
    }
  }
  if (!tables.has(name)) tables.set(name, new Table(name));
  return tables.get(name)!;
}

export class Column {
  constructor(
    readonly name: string,
    readonly kind: string,
    private readonly table: Table,
    /** The name there, if it is just that */
    private readonly source: string,
    private readonly fixed: Cell,
  ) {}

  valueIn(row: Row, of: Table): Cell {
    if (this.name === MARKED) return this.table.slot.mark;
    const name = this.source || this.name,
      known = this.table === of && this.source !== "" ? row.get(name) : undefined;
    if (known !== undefined && (known === null || fits(this.kind, known))) return known === "true" || known === "false" ? known[0] : known;
    return this.fixed ?? invent(name, this.kind, this.table.slot.member(name));
  }
}

export class Statement {
  private readonly tokens: string[];
  private readonly start: int;
  readonly verb: string;
  private readonly aliases = new Map<string, Table>();
  private readonly main: Table;
  columns: Column[] = [];
  /** Of rows that it has been about */
  count = 0;

  constructor(text: string) {
    const tokens = (this.tokens = tokensIn(text));
    while (tokens.at(0) === "(") tokens.shift();
    this.start = tokens.at(0) === "with" ? find(tokens, 0, VERBS) : 0;
    this.verb = tokens.at(this.start) ?? "";
    if (VERBS.includes(this.verb)) this.findTables();
    this.main = [...this.aliases.values()].at(0) ?? tableNamed("");
  }

  get parameters(): int {
    return this.tokens.reduce<int>((most, t) => (t.startsWith("$") ? Math.max(most, parseInt(t.slice(1)) | 0) : most), 0) & 0xffff;
  }

  /** It only goes back to a savepoint. */
  get isPartial(): boolean {
    return this.tokens.includes("to");
  }

  private findTables(): void {
    const tokens = this.tokens,
      before = ["from", "join", "into", "update"];
    for (let at = find(tokens, this.start, before); at < tokens.length && tokens[at] !== ")"; at = find(tokens, at + 1, before)) {
      for (const parts of listAt(tokens, at + 1, [...CLAUSES, ...JOINS]).slice(0, 8)) {
        const open = parts.indexOf("("),
          named = open > 0 ? parts.slice(0, open) : parts,
          name = unquoted(open === 0 ? parts.join(" ") : (named.at(named.lastIndexOf(".") + 1) ?? ""));
        this.aliases.set(unquoted(named.at(-1)!), tableNamed(name));
      }
    }
  }

  private column(parts: string[]): Column[] {
    const of = parts.at(1) === "." ? this.aliases.get(unquoted(parts[0])) : undefined;
    if (parts.at(-1) === "*" && parts.length <= 3) {
      const all = of === undefined ? [...this.aliases.values()] : [of];
      return all.flatMap(table => table.names().map(name => new Column(name, table.kindOf(name), table, name, null)));
    }
    const last = parts.at(-1)!,
      before = parts.at(-2) ?? ".",
      isAlias =
        isName(last) &&
        (before === "as" ||
          before === ")" ||
          (isName(before) && !parts.includes(":")) ||
          before[0] === "'" ||
          (before[0] <= "9" && before[0] >= "0"));
    const value = isAlias ? parts.slice(0, before === "as" ? -2 : -1) : parts,
      cast = find(value, 0, [":"]),
      bare = value.slice(0, cast),
      first = bare.at(0) ?? "0",
      isPlain = bare.every(t => isName(t) || t === ".") && kindNamed(first) !== "time";
    const source = isPlain ? unquoted(bare.at(-1) ?? "") : "";
    const table = of ?? [...this.aliases.values()].find(each => each.columns.has(source)) ?? this.main;
    const name = isAlias ? unquoted(last) : source || (isName(first) ? first : "?column?");
    const fixed = bare.length === 1 && !isName(first) && !first.startsWith("$") ? first.replace("'", "") : null;
    const inner = bare.slice(1).find(t => isName(t) && kindNamed(t) !== "") ?? "";
    const kind = kindNamed(value.at(cast + 2) ?? "") || (isPlain ? "" : kindNamed(first) || kindNamed(inner));
    return [
      new Column(
        name,
        kind || (fixed !== null ? (fits("integer", fixed) ? "integer" : "string") : table.kindOf(source || name)),
        table,
        source,
        fixed,
      ),
    ];
  }

  /** What a table has may have turned out to be more. */
  describe(): void {
    const tokens = this.tokens;
    let from = this.verb === "select" || this.verb === "show" ? this.start + 1 : find(tokens, this.start, ["returning"]) + 1;
    if (tokens.at(from) === "distinct") from = tokens.at(from + 1) === "on" ? find(tokens, from + 3, []) + 1 : from + 1;
    this.columns =
      VERBS.includes(this.verb) || this.verb === "show" ? listAt(tokens, from, CLAUSES).flatMap(parts => this.column(parts)) : [];
  }

  /** Undefined if it has to be computed */
  private static valueOf(parts: string[], given: Cell[]): Cell | undefined {
    const t = parts.at(0) ?? "default";
    if (parts.length > 1 && parts[1] !== ":") return undefined;
    if (t.startsWith("$")) return given.at((parseInt(t.slice(1)) | 0) - 1);
    return t === "null" ? null : t === "true" || t === "false" || !isName(t) ? t.replace("'", "") : undefined;
  }

  private matching(given: Cell[]): Gc<Row>[] {
    const tokens = this.tokens,
      table = this.main,
      where = find(tokens, this.start, ["where"]),
      wanted: Gc<Row> = new Map<string, Cell>();
    for (let i = where + 2; i < find(tokens, where + 1, CLAUSES) - 1; i++) {
      const value = tokens[i] === "=" && isName(tokens[i - 1]) ? Statement.valueOf([tokens[i + 1]], given) : undefined,
        owner = tokens[i - 2] === "." ? this.aliases.get(unquoted(tokens.at(i - 3) ?? "")) : table;
      if (value === undefined || owner !== table) continue;
      table.check(unquoted(tokens[i - 1]), value);
      wanted.set(unquoted(tokens[i - 1]), value);
    }
    const found = table.rows.filter(row => [...wanted].every(([name, value]) => !row.has(name) || row.get(name) === value));
    const isReal =
      lowered(tokens.join(" ")).includes("information_schema") || table.name.startsWith("pg_") || (table.isNew && !isOnStage());
    if (isReal || found.length > (wanted.size > 0 ? 0 : 2) || hasNothing()) return found;
    const isOne = [...wanted.keys()].some(
      name => table.unique.includes(name) || ["id", "email", "username", "slug", "token"].includes(name),
    );
    for (let i = isOne ? 1 : below(20) + 1; i > 0; i--) {
      const row: Gc<Row> = new Map<string, Cell>();
      table.rows.at(below(table.rows.length))?.forEach((value, name) => void row.set(name, value));
      for (const [name, value] of wanted) row.set(name, value);
      found.push(row);
    }
    return found;
  }

  private insert(given: Cell[]): Gc<Row>[] {
    const tokens = this.tokens,
      values = find(tokens, this.start, ["values", "select", "default"]),
      open = tokens.indexOf("(", this.start);
    const names = open >= 0 && open < values ? listAt(tokens, open + 1, []).map(parts => unquoted(parts[0])) : this.main.names();
    const tuples = tokens.at(values) === "values" ? listAt(tokens, values + 1, CLAUSES) : [[]];
    return tuples.map<Gc<Row>>(tuple => {
      const row: Gc<Row> = new Map<string, Cell>();
      listAt(tuple, 1, []).forEach((parts, i) => this.put(row, names.at(i) ?? "", Statement.valueOf(parts, given)));
      try {
        this.main.add(row);
      } catch (e) {
        if (!tokens.includes("conflict")) throw e;
      }
      return row;
    });
  }

  private put(row: Row, name: string, value: Cell | undefined): void {
    if (!this.main.columns.has(name) && !this.main.isDeclared) this.main.columns.set(name, "");
    if (value === undefined) return;
    this.main.check(name, value);
    row.set(name, value);
  }

  private select(given: Cell[]): Gc<Row>[] {
    const tokens = this.tokens,
      isSum = tokens.slice(0, find(tokens, this.start, ["from"])).some((t, i) => SUMS.includes(t) && tokens.at(i + 1) === "(");
    if (this.aliases.size === 0 || (isSum && !tokens.includes("group") && !tokens.includes("over"))) return [new Map<string, Cell>()];
    const limit = Statement.valueOf(tokens.slice(find(tokens, this.start, ["limit"]) + 1).slice(0, 1), given);
    return this.matching(given).slice(0, Math.max(parseInt(limit ?? "50") | 0, 0));
  }

  private change(given: Cell[]): Gc<Row>[] {
    const rows = this.matching(given);
    if (this.verb === "delete") this.main.rows = this.main.rows.filter(row => !rows.includes(row));
    const changes = this.verb === "delete" ? [] : listAt(this.tokens, find(this.tokens, this.start, ["set"]) + 1, CLAUSES);
    for (const parts of changes) for (const row of rows) this.put(row, unquoted(parts[0]), Statement.valueOf(parts.slice(2), given));
    return rows;
  }

  /** Throws a `Refusal` */
  run(given: Cell[]): Gc<Cell[]>[] {
    const tokens = this.tokens;
    if (mood.isBad && VERBS.includes(this.verb) && below(50) === 0) throw new Refusal(pick(["57014", "40001", "23503", "53300"]));
    if (this.verb === "create" && tokens.slice(0, 4).includes("table") && tokens.includes("(")) declareAll(tokens, true);
    if (this.verb === "alter" && tokens.includes("add")) {
      const rest = tokens.slice(tokens.indexOf("add") + 1).filter(t => !["column", "if", "not", "exists"].includes(t));
      if (rest.length > 1) tableNamed(unquoted(tokens.at(tokens.indexOf("add") - 1) ?? "")).declare(rest);
    }
    const isRead = this.verb === "select" || this.verb === "show";
    const rows = isRead
      ? this.select(given)
      : this.verb === "insert"
        ? this.insert(given)
        : VERBS.includes(this.verb)
          ? this.change(given)
          : [];
    this.count = rows.length;
    return this.columns.length === 0 ? [] : rows.map<Gc<Cell[]>>(row => this.columns.map<Cell>(column => column.valueIn(row, this.main)));
  }
}
