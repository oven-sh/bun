"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { ESLINTRC, evaluateWith } from "../../ahead.ts";
import { ThrownFatal } from "../../common/records.ts";
import type { Environment } from "./run.ts";
import { writeJson } from "../linter/message.ts";
import { fromNative, join, resolve } from "../paths.ts";
import { type Json, JsonKind, jsonAsStr, jsonClone, jsonGet } from "../../sema/json.ts";

/**
 * Returns [`LegacyOptions.rules`](bun_lint::linter::LegacyOptions::rules) for `directories`, which are as typed on
 * the command line. `evaluate-eslintrc.js` loads every file, like ESLint does, so a file that throws stops the run
 * even if the config never uses its rule.
 */
export function load(environment: Pinned<Environment>, directories: Lasting<Pinned<Buf>[]>): Json {
  const cwd = environment.cwd.bytes();
  // An empty config instead of a file.
  const ofText = pinned(Buf.ofText("pluginsFrom"));
  const json: Json = { kind: JsonKind.String, value: pinned(Buf.of(cwd)) };
  const ofText2 = pinned(Buf.ofText("content"));
  const json2: Json = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  const all = pinned(new Vec<Json>());
  all.reserve(directories.length);
  for (const directory of directories) {
    all.push({ kind: JsonKind.String, value: pinned(resolve(cwd, fromNative(directory.bytes()).bytes())) });
  }
  const argument: Json = {
    kind: JsonKind.Object,
    value: pinned(
      vecOf([
        [ofText, json],
        [ofText2, json2],
        [Buf.ofText("rulesdir"), { kind: JsonKind.Array, value: all }],
      ]),
    ),
  };
  const text = pinned(new Buf());
  writeJson(text, argument);
  // This file doesn't exist. The script runs in its directory.
  const path = pinned(join(cwd, letters("--rulesdir")));
  const printed = evaluateWith(environment, ESLINTRC, path.bytes(), text.bytes());
  const rules = jsonGet(printed, letters("rules"));
  const location = rules !== null ? jsonGet(rules, letters("location")) : null;
  if (location !== null) return jsonClone(location);
  let why2: Bytes | null;
  if (rules !== null) {
    const f = (it: Json): Bytes | null => {
      const json = jsonGet(it, letters("$error"));
      if (json === null) return null;
      return jsonAsStr(json);
    };
    why2 = f(rules);
  } else {
    why2 = null;
  }
  const why = why2 ?? letters("the rules could not be loaded");
  throw new ThrownFatal(concat(letters("--rulesdir: "), why));
}
