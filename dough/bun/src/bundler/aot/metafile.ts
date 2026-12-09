"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { caught, failureOf } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import {
  DataType,
  ImportTargetKind,
  ModuleFormat,
  type ModuleImport,
  ModuleImportKind,
  type ModuleInput,
  type ModuleList,
} from "../../aot/module-list.ts";
import { ImportKind, importKindLabel } from "../../ast/index.ts";
import { formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault } from "../../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { writeMetafileOutput } from "../bundle-v2.ts";
import { ThrownBundlerErrorError, errorFmt } from "../error.ts";
import { OutputKind } from "../index.ts";
import { generateMarkdown } from "../linker-context/metafile-builder.ts";
import type { OutputFile } from "../output-file.ts";
import { flush } from "../../model/core/output.ts";

export class MetafileOutput implements Value {
  constructor(
    readonly fileName: Bytes,
    readonly byteCount: u64,
  ) {}
}

/** Where `Bun.build` writes a metafile. An empty path: nowhere. */
export class MetafileFiles implements Value {
  constructor(
    readonly outputDirectory: Bytes,
    readonly jsonPath: Bytes,
    readonly markdownPath: Bytes,
  ) {}
}

export function writeMetafile(modules: ModuleList, output: MetafileOutput): Buf {
  const json = pinned(Buf.ofText('{\n  "inputs": {'));
  const all = modules.inputs.all();
  for (let index = 0; index < all.length; index++) {
    const input = all[index];
    json.add(index === 0 ? letters("\n    ") : letters(",\n    "));
    writeInput(json, modules, input);
  }
  json.addText('\n  },\n  "outputs": {\n    ');
  writeString(json, concat(letters("./"), output.fileName).bytes());
  json.addText(': {\n      "bytes": ');
  json.addText(String(output.byteCount));
  json.addText(',\n      "inputs": {');
  const moduleInputs = modules.inputs.all();
  for (let index = 0; index < moduleInputs.length; index++) {
    const input = moduleInputs[index];
    json.add(index === 0 ? letters("\n        ") : letters(",\n        "));
    writeString(json, input.path.bytes());
    json.addText(': {\n          "bytesInOutput": ');
    json.addText(String(input.codeByteCount));
    json.addText("\n        }");
  }
  json.addText('\n      },\n      "imports": [\n      ],\n      "exports": ');
  writeStrings(json, modules.exports.all());
  json.addText(',\n      "inlinedStrings": ');
  writeStrings(json, modules.inlinedStrings.all());
  const entryPoint = modules.entryPoint;
  if (entryPoint !== null) {
    json.addText(',\n      "entryPoint": ');
    writeString(json, modules.inputs.room[entryPoint].path.bytes());
  }
  json.addText("\n    }\n  }\n}\n");
  return json.moved();
}

/** Writes the files that the build asks for, and answers the markdown where it asks for that. */
export function writeMetafileFiles(json: Bytes, files: MetafileFiles): Bytes | null {
  const x = files.markdownPath.length === 0;
  let markdown: Bytes | null;
  if (x) {
    markdown = null;
  } else {
    const markdown2 = caught(() => generateMarkdown(json), ThrownBundlerErrorError);
    if (!(markdown2 instanceof ThrownBundlerErrorError)) {
      markdown = markdown2;
    } else {
      const error = markdown2.error;
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to generate metafile markdown: ${formatted(f => errorFmt(error, f))}\n`,
      );
      flush();
      markdown = null;
    }
  }
  // An executable is the only artifact of its build, as without `--aot`.
  const artifacts = pinned(new Vec<Pinned<OutputFile>>());
  const directory = files.outputDirectory;
  if (files.jsonPath.length !== 0) {
    failureOf(() => writeMetafileOutput(artifacts, directory, files.jsonPath, json, OutputKind.MetafileJson), ThrownBundlerErrorError);
  }
  if (markdown !== null) {
    const markdown2 = markdown;
    const path = files.markdownPath;
    failureOf(() => writeMetafileOutput(artifacts, directory, path, markdown2, OutputKind.MetafileMarkdown), ThrownBundlerErrorError);
  }
  return markdown;
}

function writeInput(json: Pinned<Buf>, modules: ModuleList, input: ModuleInput): void {
  writeString(json, input.path.bytes());
  json.addText(': {\n      "bytes": ');
  json.addText(String(input.byteCount));
  json.addText(',\n      "imports": [');
  const all = input.imports.all();
  for (let index = 0; index < all.length; index++) {
    const import_ = all[index];
    if (index > 0) json.push(ch(","));
    writeImport(json, modules, import_);
  }
  json.addShort(0x5d2020202020200an, 8);
  const format = input.format;
  if (format !== null) {
    json.addText(',\n      "format": "');
    let bytes: Bytes;
    switch (format) {
      case ModuleFormat.Esm:
        bytes = letters("esm");
        break;
      case ModuleFormat.Cjs:
        bytes = letters("cjs");
        break;
      case ModuleFormat.Json:
        bytes = letters("json");
        break;
      default:
        bytes = letters("css");
        break;
    }
    json.add(bytes);
    json.push(ch('"'));
  }
  json.addShort(0x7d202020200an, 6);
}

function writeImport(json: Pinned<Buf>, modules: ModuleList, import_: ModuleImport): void {
  const target = import_.target;
  const path = target.kind === ImportTargetKind.Input ? modules.inputs.room[target.value].path : target.value;
  json.addText('\n        {\n          "path": ');
  writeString(json, path.bytes());
  json.addText(',\n          "kind": "');
  json.add(importKindLabel(importKind(import_.kind)));
  json.push(ch('"'));
  if (import_.original.length !== 0 && !isSame(import_.original.bytes(), path.bytes())) {
    json.addText(',\n          "original": ');
    writeString(json, import_.original.bytes());
  }
  if (import_.target.kind === ImportTargetKind.External) json.addText(',\n          "external": true');
  const dataType = import_.dataType;
  if (dataType !== null) {
    json.addText(',\n          "with": { "type": "');
    let bytes: Bytes;
    switch (dataType) {
      case DataType.Json:
        bytes = letters("json");
        break;
      case DataType.Toml:
        bytes = letters("toml");
        break;
      default:
        bytes = letters("text");
        break;
    }
    json.add(bytes);
    json.addShort(0x7d2022n, 3);
  }
  json.addText("\n        }");
}

function importKind(kind: ModuleImportKind): ImportKind {
  "use inline";
  switch (kind) {
    case ModuleImportKind.ImportStatement:
      return ImportKind.Stmt;
    case ModuleImportKind.RequireCall:
      return ImportKind.Require;
    case ModuleImportKind.DynamicImport:
      return ImportKind.Dynamic;
    case ModuleImportKind.RequireResolve:
      return ImportKind.RequireResolve;
    default:
      return ImportKind.HtmlManifest;
  }
}

function writeStrings(json: Pinned<Buf>, strings: Lasting<Pinned<Buf>[]>): void {
  json.push(ch("["));
  for (let index = 0; index < strings.length; index++) {
    const string_ = strings[index];
    json.add(index === 0 ? letters("\n        ") : letters(",\n        "));
    writeString(json, string_.bytes());
  }
  if (strings.length !== 0) json.addShort(0x2020202020200an, 7);
  json.push(ch("]"));
}

function writeString(json: Pinned<Buf>, text: Bytes): void {
  "use inline";
  json.addText(displayed(formatJsonStringUtf8(text, jsonFormatterUTF8OptionsDefault())));
}
