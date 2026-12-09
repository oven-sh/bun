"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { ThrownVecU8 } from "../../../common/records.ts";
import { type Options, Precedence } from "./cli.ts";
import { isPrettierOption } from "./config.ts";
import { describe as driverFsDescribe, isFile, writeAtomically } from "../fs.ts";
import { type Files, read } from "../git.ts";
import type { Environment } from "../run.ts";
import { Host } from "../../js-plugin/host.ts";
import { ThrownUnformatted, type Unformatted, UnformattedKind } from "../../js-plugin/prettier.ts";
import { parse } from "../../json.ts";
import { writeJson } from "../../linter/message.ts";
import { dirname, join } from "../../paths.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type Json, JsonKind, jsonClone } from "../../../sema/json.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { GuardedBy } from "../../../threading/guarded.ts";
import { OfBuf } from "../../../common/manuals.ts";

const BOM: Bytes = bytesOf("\xef\xbb\xbf");

/** True if the package `name` resolves from `directory`. */
export function isInstalled(directory: Bytes, name: Bytes): boolean {
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: boolean = false;
  for (let item = next2(); item !== null; item = next2()) {
    const package_ = pinned(join(join(item, letters("node_modules")).bytes(), name));
    if (isFile(join(package_.bytes(), letters("package.json")).bytes())) {
      found = true;
      break;
    }
  }
  return found;
}

export class Prettier implements Value {
  constructor(
    readonly host: Pinned<Host>,
    readonly cwd: Pinned<Buf>,
    /** The settings shared by all files, in the shape that `formatWithPrettier` in `worker/prettier.js` reads. */
    readonly run: Pinned<Vec<[Pinned<Buf>, Json]>>,
    readonly writtenFiles: Pinned<GuardedBy<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>>,
  ) {}

  /** `files` and `size` are the number of files that will be handed over and their total size. `threads` is `--threads`. */
  static new(environment: Pinned<Environment>, options: Pinned<Options>, given: [usize, u64], threads: usize): Prettier {
    const [files, size] = given;
    const host = pinned(Host.withEngine(environment.jsEngine, environment.cwd.bytes()));
    // A string flag's value has no quotes, so it isn't valid JSON.
    host.expect(files, size, threads);
    const all = options.format.all();
    const flags = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of all) {
      if (!isPrettierOption(item[0])) continue;
      const x = pinned(Buf.of(item[0]));
      const text = item[1].bytes();
      const value = parse(text);
      flags.push([
        x,
        value !== null && (value.kind === JsonKind.Bool || value.kind === JsonKind.Number)
          ? value
          : { kind: JsonKind.String, value: pinned(Buf.of(text)) },
      ]);
    }
    if (options.plugins.length !== 0) {
      const bufs = options.plugins.all();
      const ofText = pinned(Buf.ofText("plugins"));
      const vec = pinned(new Vec<Json>());
      vec.reserve(bufs.length);
      for (const buf of bufs) vec.push({ kind: JsonKind.String, value: pinned(buf.clone()) });
      flags.push([ofText, { kind: JsonKind.Array, value: vec }]);
    }
    const configPrecedence = options.configPrecedence;
    let precedence: Bytes;
    switch (configPrecedence) {
      case Precedence.CliOverride:
        precedence = letters("cli-override");
        break;
      case Precedence.FileOverride:
        precedence = letters("file-override");
        break;
      default:
        precedence = letters("prefer-file");
        break;
    }
    const readsStdin = options.stdinFilepath !== null || options.formatsUnnamedStdin();
    const looksAtStdin = readsStdin && (options.check_ || options.listDifferent);
    const run = pinned(
      vecOf<[Pinned<Buf>, Json]>([
        [Buf.ofText("looksAtStdin"), { kind: JsonKind.Bool, value: looksAtStdin }],
        [Buf.ofText("usesConfig"), { kind: JsonKind.Bool, value: options.configLookup }],
        [Buf.ofText("editorconfig"), { kind: JsonKind.Bool, value: options.editorconfig }],
        [Buf.ofText("flags"), { kind: JsonKind.Object, value: flags }],
        [Buf.ofText("precedence"), { kind: JsonKind.String, value: pinned(Buf.of(precedence)) }],
      ]),
    );
    return new Prettier(
      host,
      environment.cwd.clone(),
      run,
      /* writtenFiles */ GuardedBy.default(() => HashSet.default<Pinned<Buf>, typeof OfBuf>(OfBuf)),
    );
  }

  /** `Host.forEach` */
  forEach(count: usize, isHeavy: (a: usize) => boolean, work: (a: usize) => void): void {
    this.host.forEach(count, isHeavy, work);
  }

  /**
   * Formats the file at `path`. With `writes`, the file is written if it changes. Returns whether it changed. `Err`
   * is the message to print.
   */
  formatFile(given: [Bytes, Bytes], config: Bytes | null, writes: boolean, only: Pinned<Files> | null): boolean {
    const [path, displayName] = given;
    let text: Pinned<Buf>;
    try {
      text = read(only, path);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      const why = driverFsDescribe(e.error).bytes();
      throw new ThrownVecU8(concat(letters("Unable to read"), letters(' file "'), displayName, letters('":\n'), why));
    }
    let formatted: Pinned<Buf>;
    try {
      formatted = this.format(path, config, text.bytes());
    } catch (e) {
      if (!(e instanceof ThrownUnformatted)) throw e;
      throw new ThrownVecU8(concat(displayName, letters(": "), describe(e.error).bytes()));
    }
    if (isSame(formatted.bytes(), text.bytes())) return false;
    if (writes) {
      try {
        writeAtomically(this.writtenFiles, this.cwd.bytes(), path, formatted.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        const why = e.error.bytes();
        throw new ThrownVecU8(concat(letters("Unable to write"), letters(' file "'), displayName, letters('":\n'), why));
      }
    }
    return true;
  }

  /**
   * Returns Prettier's output for `text`, the contents of the file at `path`. `path` is `null` if it has no file
   * name. `config` is its config file.
   */
  format(path: Bytes | null, config: Bytes | null, text: Bytes): Buf {
    const how = pinned(vecOf<[Pinned<Buf>, Json]>(this.run.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
    how.push([Buf.ofText("path"), path !== null ? { kind: JsonKind.String, value: pinned(Buf.of(path)) } : { kind: JsonKind.Null }]);
    how.push([Buf.ofText("config"), config !== null ? { kind: JsonKind.String, value: pinned(Buf.of(config)) } : { kind: JsonKind.Null }]);
    const json = pinned(new Buf());
    writeJson(json, { kind: JsonKind.Object, value: how });
    // Prettier keeps a byte order mark, but decoding the text for JavaScript may strip it first. So it's re-added
    // here.
    let mark: Bytes;
    const text2 = stripPrefixBytes(text, BOM);
    let text3: Bytes;
    if (text2 !== null) {
      mark = BOM;
      text3 = text2;
    } else {
      mark = NOTHING;
      text3 = text;
    }
    const formatted = pinned(this.host.formatWithPrettier(json.bytes(), text3));
    return concat(mark, formatted.bytes());
  }
}

/** The message to print after the file name. */
export function describe(why: Unformatted): Buf {
  "use inline";
  if (why.kind === UnformattedKind.NotInstalled) return Buf.ofText("prettier is not installed");
  return why.value.moved();
}
