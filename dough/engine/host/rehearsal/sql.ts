"use dough";
// As much of SQL as it takes to see what a statement is about
import { lowered } from "../../../bun/net/ascii.ts";

function isNameUnit(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_" || c === "$" || c >= "\x80";
}

/** Strings and names in quotes keep the first of these. Other names are in lower case. */
export function tokensIn(text: string): string[] {
  const all: string[] = [];
  const after = (mark: string, from: int): int => (text.includes(mark, from) ? text.indexOf(mark, from) + mark.length : text.length + 1);
  for (let at = 0; at < text.length;) {
    const c = text[at],
      start = at++;
    if (text.startsWith("--", start) || text.startsWith("/*", start)) {
      at = after(c === "-" ? "\n" : "*/", start);
    } else if (c === "'" || c === '"' || c === "`") {
      at = after(c, at);
      all.push((c === "'" ? c : '"') + text.slice(start + 1, at - 1));
    } else if (isNameUnit(c)) {
      while (at < text.length && (isNameUnit(text[at]) || (text[at] === "." && c <= "9" && c >= "0"))) at++;
      all.push(lowered(text.slice(start, at)));
    } else if (c > " ") {
      all.push(c);
    }
  }
  return all;
}

export function isName(token: string): boolean {
  return token.startsWith('"') || (token !== "" && isNameUnit(token[0]) && token[0] > "9");
}

export function unquoted(token: string): string {
  return token.startsWith('"') ? token.slice(1) : token;
}

/** The first of `words` that is in no more parentheses than the start, or else where these or the tokens end */
export function find(tokens: string[], from: int, words: string[]): int {
  let depth = 0;
  for (let i = from; i < tokens.length; i++) {
    if (depth === 0 && (words.includes(tokens[i]) || tokens[i] === ")")) return i;
    depth += tokens[i] === "(" ? 1 : tokens[i] === ")" ? -1 : 0;
  }
  return tokens.length;
}

/** What is between the commas, up to one of `ends` */
export function listAt(tokens: string[], from: int, ends: string[]): Gc<string[]>[] {
  const all: Gc<string[]>[] = [];
  for (let at = from; at < tokens.length;) {
    const end = find(tokens, at, [",", ...ends]);
    if (end > at) all.push(tokens.slice(at, end));
    at = tokens.at(end) === "," ? end + 1 : tokens.length;
  }
  return all;
}

const KINDS = [
  "bigint:bigint int8 bigserial serial8 count row_number rank nextval",
  "integer:int integer int4 int2 smallint serial serial4 smallserial length oid",
  "number:float float4 float8 real double extract random date_part",
  "numeric:numeric decimal money sum avg round",
  "boolean:bool boolean exists pg_try_advisory_lock bool_or bool_and",
  "time:timestamp timestamptz now current_timestamp date_trunc clock_timestamp datetime",
  "date:date current_date",
  "json:json jsonb json_agg jsonb_agg row_to_json to_json to_jsonb json_build_object jsonb_build_object json_object_agg",
  "uuid:uuid gen_random_uuid uuid_generate_v4",
  "bytes:bytea blob",
  "strings:array_agg array",
  "string:text varchar char character citext name version concat lower upper string_agg current_schema",
];

/** Of a type, or of what a function returns */
export function kindNamed(word: string): string {
  return (
    KINDS.find(line =>
      line
        .slice(line.indexOf(":") + 1)
        .split(" ")
        .includes(word),
    )?.split(":")[0] ?? ""
  );
}
