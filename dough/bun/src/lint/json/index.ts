"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { LintJsonTreeTreeAsAny } from "../behind.ts";
import { type Tree, parse } from "./parse.ts";
import {
  type Comment,
  type JoinedComment,
  Language,
  Parsed,
  RejectionKind,
  ThrownLanguagesRejection,
  ThrownLanguagesSyntaxError,
} from "../languages.ts";
import { ThrownVecLanguagesSyntaxError } from "../records.ts";
import { Plugin } from "../rule.ts";
import { LineBreaks } from "../source.ts";
import { DynAny } from "../../model/core/any.ts";
import { type Json, JsonKind, jsonGet } from "../../sema/json.ts";

export class LintJsonJsonAsLanguage extends Language {
  plugin(): Plugin {
    return jsonPlugin();
  }

  names(): Lasting<string[]> {
    return jsonNames();
  }

  lineBreaks(): LineBreaks {
    return jsonLineBreaks();
  }

  configure(a: Bytes, b: Json): DynAny {
    return jsonConfigure(a, b);
  }

  parse(a: Bytes, b: DynAny): Parsed {
    return jsonParse(a, b);
  }
}

class LintJsonOptionsAsAny extends DynAny {
  constructor(readonly it: Gc<Ref<Options>>) {
    super();
  }
}

/** Every rule's `meta.languages`. */
export const LANGUAGES: Lasting<string[]> = ["json/json", "json/jsonc", "json/json5"];

export const enum Mode {
  Json,
  Jsonc,
  Json5,
}

export class Options implements Value {
  constructor(
    readonly mode: Mode,
    readonly allowsTrailingCommas: boolean,
  ) {}
}

function jsonPlugin(): Plugin {
  return Plugin.Json;
}

function jsonNames(): Lasting<string[]> {
  return ["json", "jsonc", "json5"];
}

function jsonLineBreaks(): LineBreaks {
  return LineBreaks.Newlines;
}

function jsonConfigure(name: Bytes, options: Json): DynAny {
  const mode = isText(name, "jsonc") ? Mode.Jsonc : isText(name, "json5") ? Mode.Json5 : Mode.Json;
  const json = jsonGet(options, letters("allowTrailingCommas"));
  let allowsTrailingCommas: boolean;
  if (json === null) {
    allowsTrailingCommas = false;
  } else {
    if (json !== null && json.kind === JsonKind.Bool && (mode as Mode) !== Mode.Jsonc) {
      throw new ThrownLanguagesRejection({
        kind: RejectionKind.Invalid,
        value: Buf.ofText("allowTrailingCommas option is only available in JSONC."),
      });
    }
    if (json !== null && json.kind === JsonKind.Bool) {
      allowsTrailingCommas = json.value;
    } else {
      throw new ThrownLanguagesRejection({
        kind: RejectionKind.Invalid,
        value: Buf.ofText("allowTrailingCommas must be a boolean if provided."),
      });
    }
  }
  return new LintJsonOptionsAsAny(boxed(new Options(mode, allowsTrailingCommas || (mode as Mode) === Mode.Json5)));
}

function jsonParse(text: Bytes, configured: DynAny): Parsed {
  const options = configured instanceof LintJsonOptionsAsAny ? configured.it.value : null;
  const options2 = options ?? new Options(Mode.Json, false);
  let result: [Pinned<Tree>, Pinned<Vec<Comment>>];
  try {
    result = parse(text, options2);
  } catch (e) {
    if (!(e instanceof ThrownLanguagesSyntaxError)) throw e;
    throw new ThrownVecLanguagesSyntaxError(vecOf([e.error]));
  }
  const [tree, comments] = result;
  return new Parsed(new LintJsonTreeTreeAsAny(tree), comments, new Records<JoinedComment>());
}

// From src/lint/json/lib.rs:
// The `json/json`, `json/jsonc` and `json/json5` languages and the rules of `@eslint/json` 2.1.1. Each rule is a port
// of the upstream rule with the same name, and has the same options, messages and report locations.
// - https://github.com/eslint/json (Copyright Nicholas C. Zakas, Apache License 2.0)
