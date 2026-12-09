"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { latin1, letters } from "dough";
import { CodesCode } from "../../aot/diagnostic-codes.ts";
import { DataFailure, type SourceFile, ThrownDataFailure, dataFailureFrom, isShortBlankText } from "../../aot/load/source-provider.ts";
import { bunAotLogDiagnostic } from "../../aot/interface/linked.ts";
import type { Expr } from "../../ast/expr.ts";
import { LOC_EMPTY, type Log, Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { xmlParseInc } from "../../bun-core/global.ts";
import { isValidUtf8 } from "../../bun-core/string/immutable.ts";
import type { EmbeddedFiles } from "./assets.ts";
import { exportedNames } from "./css-modules.ts";
import { ThrownNotData, dataValueFromExpr, reportNotData } from "./data-values.ts";
import { type BuildContext, withAstScope } from "./services.ts";
import { ThrownFailed } from "../../common/records.ts";
import { isModulePath } from "../../css/css-modules.ts";
import { ThrownParserParserError } from "../../md/parser.ts";
import { renderToHtml } from "../../md/root.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { materialize, parseJsonIntoArena, parseJsoncIntoArena } from "../../parsers/json.ts";
import { JSON5Parser, ThrownExternalError } from "../../parsers/json5.ts";
import { tomlParse } from "../../parsers/toml.ts";
import { InputEncoding, Options, xmlParse } from "../../parsers/xml.ts";
import { CyclicAliases, ThrownYamlParseError, yamlParse } from "../../parsers/yaml.ts";
import { isAbsolute } from "../../paths/index.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { type DataModule, DataModuleKind, type DataValue, DataValueKind, DatabasePlace } from "../../sema/hir-from-data.ts";
import { exists } from "../../sys/index.ts";

const REPLACEMENT_CHARACTER: Bytes = letters("\xef\xbf\xbd");

const enum StructuredFormat {
  Json,
  Jsonc,
  Json5,
  Toml,
  Yaml,
  Xml,
}

export function parseData(
  context: Pinned<BuildContext>,
  embedded: EmbeddedFiles,
  file: SourceFile,
  atoms: Pinned<Interner>,
  log: Log,
): DataModule {
  const source = pinned(Source.initPathString(file.path, file.contents));
  switch (file.loader) {
    case Loader.Json:
      return parseStructured(StructuredFormat.Json, source, atoms, log);
    case Loader.Jsonc:
      return parseStructured(StructuredFormat.Jsonc, source, atoms, log);
    case Loader.Json5:
      return parseStructured(StructuredFormat.Json5, source, atoms, log);
    case Loader.Toml:
      return parseStructured(StructuredFormat.Toml, source, atoms, log);
    case Loader.Yaml:
      return parseStructured(StructuredFormat.Yaml, source, atoms, log);
    case Loader.Xml:
      return parseStructured(StructuredFormat.Xml, source, atoms, log);
    case Loader.Text:
      return createStringModule(cowDeref_U8s(decodeUtf8Lossy(file.contents)), atoms);
    case Loader.Md: {
      const html = renderToHtml(file.contents);
      if (!(html instanceof ThrownParserParserError)) return createStringModule(cowDeref_U8s(decodeUtf8Lossy(html)), atoms);
      log.addError(source, LOC_EMPTY, letters("Failed to render markdown to HTML"));
      throw new ThrownDataFailure(DataFailure.InvalidText);
    }
    case Loader.Dataurl:
    case Loader.Base64:
    case Loader.Bunsh:
      return createStringModule(NOTHING, atoms);
    case Loader.Css: {
      if (isModulePath(file.path)) {
        let default_: DataValue;
        try {
          default_ = exportedNames(context, file, atoms, log);
        } catch (e) {
          if (!(e instanceof ThrownFailed)) throw e;
          throw new ThrownDataFailure(dataFailureFrom());
        }
        return { kind: DataModuleKind.Value, default_, exportsKeys: true };
      }
      const box = boxed<DataValue>({ kind: DataValueKind.Object, value: [] });
      return { kind: DataModuleKind.MarkedDefault, value: box.value };
    }
    case Loader.File:
    case Loader.Wasm: {
      let path: Pinned<Buf>;
      try {
        path = embedded.embedFile(context, file, log);
      } catch (e) {
        if (!(e instanceof ThrownFailed)) throw e;
        throw new ThrownDataFailure(dataFailureFrom());
      }
      const runsInPlace = context.modulePrefix.length === 0;
      if (runsInPlace) {
        const box = boxed<DataValue>({ kind: DataValueKind.String, value: atoms.intern(path.bytes()) });
        return { kind: DataModuleKind.FileInPlace, value: box.value };
      }
      return { kind: DataModuleKind.EmbeddedFile, path: atoms.intern(path.bytes()) };
    }
    case Loader.Napi: {
      let path2: Pinned<Buf>;
      try {
        path2 = embedded.embedFile(context, file, log);
      } catch (e) {
        if (!(e instanceof ThrownFailed)) throw e;
        throw new ThrownDataFailure(dataFailureFrom());
      }
      const path = atoms.intern(path2.bytes());
      return { kind: DataModuleKind.NativeAddon, path };
    }
    case Loader.SqliteEmbedded: {
      let path: Pinned<Buf>;
      try {
        path = embedded.embedFile(context, file, log);
      } catch (e) {
        if (!(e instanceof ThrownFailed)) throw e;
        throw new ThrownDataFailure(dataFailureFrom());
      }
      return { kind: DataModuleKind.Database, path: atoms.intern(path.bytes()), place: DatabasePlace.Executable };
    }
    case Loader.Sqlite:
      return {
        kind: DataModuleKind.Database,
        path: atoms.intern(file.path),
        place: isAbsolute(file.path) && exists(file.path) ? DatabasePlace.Disk : DatabasePlace.WorkingDirectory,
      };
    case Loader.Html:
      return { kind: DataModuleKind.Page };
    case Loader.C: {
      let bufs: [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null];
      try {
        bufs = embedded.embedCompiledC(context, file, log);
      } catch (e) {
        if (!(e instanceof ThrownFailed)) throw e;
        throw new ThrownDataFailure(dataFailureFrom());
      }
      const [path, functions] = bufs;
      let functions2: Lasting<SemaAtom[]> | null;
      if (functions !== null) {
        const all = functions.all();
        const names = pinned(new Vec<u32>());
        names.reserve(all.length);
        for (const item of all) names.push(atoms.intern(item.bytes()));
        functions2 = allocSliceCopy(names.all());
      } else {
        functions2 = null;
      }
      const atomsPath = atoms.intern(path.bytes());
      return { kind: DataModuleKind.CompiledC, path: atomsPath, functions: functions2 };
    }
    default:
      bunAotLogDiagnostic(log, CodesCode.UnsupportedOption, [letters("a script loader as data")]);
      throw new ThrownDataFailure(DataFailure.Build);
  }
}

function decodeUtf8Lossy(contents: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (isValidUtf8(contents)) return { kind: CowKind.Borrowed, value: contents };
  const decoded = pinned(new Buf(contents.length + REPLACEMENT_CHARACTER.length));
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(contents);
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    decoded.addText(latin1(chunk.valid));
    // The bundler puts the character in the place of each byte, of a sequence that is cut off too.
    for (const item of chunk.invalid) decoded.add(REPLACEMENT_CHARACTER);
  }
  return { kind: CowKind.Owned, value: decoded };
}

function parseStructured(format: StructuredFormat, source: Pinned<Source>, atoms: Pinned<Interner>, log: Log): DataModule {
  let default_: DataValue;
  if (isShortBlankText(source.getContents())) {
    const box = boxed<DataValue>({ kind: DataValueKind.Object, value: [] });
    default_ = box.value;
  } else {
    default_ = parseStructuredValue(format, source, atoms, log);
  }
  return { kind: DataModuleKind.Value, default_, exportsKeys: true };
}

function parseStructuredValue(format: StructuredFormat, source: Pinned<Source>, atoms: Pinned<Interner>, log: Log): DataValue {
  const errorsBefore = log.errors;
  return withAstScope<DataValue>(() => {
    const root = parseTree(format, source, log);
    if (root === null) {
      if (log.errors === errorsBefore) {
        const path = source.path.text;
        log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, `"${asUtf8(path)}" could not be parsed`);
      }
      throw new ThrownDataFailure(DataFailure.InvalidText);
    }
    try {
      return dataValueFromExpr(root, atoms);
    } catch (e) {
      if (!(e instanceof ThrownNotData)) throw e;
      const error = e.error;
      reportNotData(log, source.path.text, "the value", error);
      throw new ThrownDataFailure(DataFailure.Build);
    }
  });
}

function parseTree(format: StructuredFormat, source: Pinned<Source>, log: Log): Expr | null {
  switch (format) {
    case StructuredFormat.Json: {
      const jsonIntoArena = parseJsonIntoArena(source, log);
      if (jsonIntoArena instanceof ThrownParsersErrorError) return null;
      return jsonIntoArena;
    }
    case StructuredFormat.Jsonc: {
      const jsoncIntoArena = parseJsoncIntoArena(source, log);
      if (jsoncIntoArena instanceof ThrownParsersErrorError) return null;
      return jsoncIntoArena;
    }
    case StructuredFormat.Json5: {
      const parse2 = JSON5Parser.parse(source, log);
      if (parse2 instanceof ThrownExternalError) return null;
      return parse2;
    }
    case StructuredFormat.Toml: {
      const sourceParse = tomlParse(source, log, false);
      if (sourceParse instanceof ThrownParsersErrorError) return null;
      return sourceParse;
    }
    case StructuredFormat.Yaml:
      return orNull(() => yamlParse(source, log, CyclicAliases.Reject), ThrownYamlParseError);
    default: {
      xmlParseInc();
      const options = new Options(true, InputEncoding.File);
      const sourceParse = xmlParse(source, log, options);
      const rows = sourceParse instanceof ThrownParsersErrorError ? null : sourceParse;
      if (rows === null) return null;
      const rowsMaterialize = materialize(rows, source, log);
      if (rowsMaterialize instanceof ThrownParsersErrorError) return null;
      return rowsMaterialize;
    }
  }
}

function createStringModule(text: Bytes, atoms: Pinned<Interner>): DataModule {
  "use inline";
  const box = boxed<DataValue>({ kind: DataValueKind.String, value: atoms.intern(text) });
  return { kind: DataModuleKind.Value, default_: box.value, exportsKeys: false };
}
