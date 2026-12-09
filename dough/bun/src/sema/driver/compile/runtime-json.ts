"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type JsonValue, JsonValueKind, type ObjectJSON } from "../../../ast/e.ts";
import { DataKind } from "../../../ast/expr.ts";
import { Log, Source } from "../../../ast/index.ts";
import { storeRefGet2 } from "../../../ast/nodes.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { ThrownParsersErrorError } from "../../../parsers/error.ts";
import { type ParsedJson, parsedJsonParseJsonc, parsedJsonParsePackageJson } from "../../../parsers/json.ts";
import { type Json, JsonKind } from "../../json.ts";

function runtimeJsonValue(value: JsonValue): Json | null {
  if (!isSafeToRecurse(init())) return null;
  let json: Json;
  switch (value.kind) {
    case JsonValueKind.Null:
      json = { kind: JsonKind.Null };
      break;
    case JsonValueKind.Boolean:
      json = { kind: JsonKind.Bool, value: value.value };
      break;
    case JsonValueKind.Number: {
      const number = value.value;
      json = { kind: JsonKind.Number, value: number };
      break;
    }
    case JsonValueKind.String: {
      const text = value.value;
      json = { kind: JsonKind.String, value: pinned(Buf.of(text)) };
      break;
    }
    case JsonValueKind.Array: {
      const array = value.value;
      const items = storeRefGet2(array).items();
      const elements = pinned(roomy<Json>(items.length));
      for (const item of items) {
        const jsonValue = runtimeJsonValue(item);
        if (jsonValue === null) return null;
        elements.push(jsonValue);
      }
      json = { kind: JsonKind.Array, value: elements };
      break;
    }
    case JsonValueKind.Object: {
      const object = value.value;
      const jsonObject = runtimeJsonObject(storeRefGet2(object));
      if (jsonObject === null) return null;
      json = jsonObject;
      break;
    }
  }
  return json;
}

function runtimeJsonObject(object: ObjectJSON): Json | null {
  const properties = object.properties();
  const entries = pinned(roomy<[Pinned<Buf>, Json]>(properties.length));
  for (const property of properties) {
    const value = runtimeJsonValue(property.value);
    if (value === null) return null;
    entries.push([Buf.of(property.key), value]);
  }
  return { kind: JsonKind.Object, value: entries };
}

function parseRuntimeJson(
  name: Bytes,
  text: Bytes,
  parse: (a: Pinned<Source>, b: Log) => ParsedJson | ThrownParsersErrorError,
  inPlaceOfAnotherValue: Json | null,
): Json | null {
  const source = pinned(Source.initPathString(name, text));
  const log = Log.init();
  const sourceParse = parse(source, log);
  const parsed = sourceParse instanceof ThrownParsersErrorError ? null : sourceParse;
  if (parsed === null) return null;
  const data = parsed.root.data;
  if (data.kind === DataKind.EObjectJSON) {
    const root = data.value;
    return runtimeJsonObject(storeRefGet2(root));
  }
  return inPlaceOfAnotherValue;
}

export function parseRuntimePackageJson(text: Bytes): Json | null {
  "use inline";
  return parseRuntimeJson(letters("package.json"), text, parsedJsonParsePackageJson, null);
}

export function parseRuntimeTsconfig(text: Bytes): Json | null {
  "use inline";
  const empty: Json = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  return parseRuntimeJson(letters("tsconfig.json"), text, parsedJsonParseJsonc, empty);
}
