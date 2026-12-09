"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, caught } from "../../../../rust/core.ts";
import { tinted } from "../../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../../rust/highway.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownFatal } from "../../../common/records.ts";
import {
  type How,
  kindsAdd,
  kindsAddEnding,
  kindsCount,
  kindsJson,
  kindsSummary,
  modulesPackages,
  sorted,
  texts,
  writeCount,
  writeNotes,
} from "../doctor.ts";
import { NeedKind, Packages, isForFormatting } from "../doctor/packages.ts";
import type { Options } from "./cli.ts";
import {
  type Configs,
  Flavor,
  type Plugins as FmtConfigPlugins,
  type Resolved,
  isBuiltInPlugin,
  isMissingPlugin,
  isSveltePlugin,
} from "./config.ts";
import { type Expanded, ExpandedKind, type Target } from "./files.ts";
import { printConfigObject, printConfigText } from "../print-config.ts";
import type { Pool } from "../run.ts";
import { writeJsonIndented } from "../../linter/message.ts";
import { relative } from "../../paths.ts";
import { cowDeref2 } from "../../../model/alloc/borrow.ts";
import { JsonKind } from "../../../sema/json.ts";
import { type GuardedBy, GuardedBy2 } from "../../../threading/guarded.ts";

/** How a run sorts the files it found, before it formats any of them. */
export class Sorted implements Value {
  constructor(
    /** Every file, whichever group it ends up in. */
    public found: Lasting<Expanded[]>,
    readonly formatted: Lasting<[usize, Pinned<Target>][]>,
    /** Sent to the project's own Prettier. */
    readonly handedOver: Lasting<[usize, Pinned<Target>][]>,
    /** Files in a language `bun fmt` doesn't support that can't go to Prettier either, as (extension, count) pairs. */
    readonly others: Lasting<[Bytes, usize][]>,
    /** Number of files skipped because their config uses plugins that `bun fmt` doesn't include. */
    readonly leftForPlugins: usize,
    /** Packages to install so that more files can be sent to Prettier. */
    readonly notInstalled: Lasting<Bytes[]>,
  ) {}
}

/** The plugins that the config lists for the files in this run. */
class Plugins implements Value {
  constructor(
    readonly builtIn: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Plugins that add a language. Files in that language go to the project's own Prettier. */
    readonly forLanguages: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly notSupported: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  static default(): Plugins {
    "use inline";
    return new Plugins(new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>());
  }

  add(this: Pinned<Plugins>, name: Bytes, isBuiltIn: boolean): void {
    const list = isBuiltIn ? this.builtIn : isMissingPlugin(name) ? this.notSupported : this.forLanguages;
    if (!list.all().some(x => isSame(x.bytes(), name))) list.push(Buf.of(name));
  }
}

export function doctorReport(
  given: [Pinned<Configs>, Bytes],
  pool: Pool,
  files: Pinned<Sorted>,
  modules: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>,
  how: How,
): Buf {
  const [configs, cwd] = given;
  const own = configs.forDirectory(cwd);
  const path = configs.configFilePath(own);
  const file: Pinned<Buf> | null = path !== null ? relative(cwd, path) : null;
  const isOxfmt = configs.isOxfmtFor(own);
  const isSvelteOff = configs.turnsSvelteOff(own, cwd);
  const all = files.found;
  const plugins = pinned(Plugins.default());
  const nested = pinned(new Vec<Pinned<Buf>>());
  for (const target of all) {
    const target2 = target.kind === ExpandedKind.File ? target.value : null;
    if (target2 === null) continue;
    const { scope, path } = target2;
    const pluginsFor = configs.pluginsFor(scope, path.bytes());
    const pluginss: Lasting<FmtConfigPlugins[]> = pluginsFor !== null ? [pluginsFor] : [];
    const bufs = cowDeref2<Pinned<Options>>(configs.options).plugins.all();
    // With `svelte = false`, nothing does the Svelte plugin's job, so it isn't in use.
    const missingPlugins = configs.missingPlugins(scope, path.bytes());
    for (const part of pluginss) {
      for (const package2 of part.packages.all()) {
        const name = package2.bytes();
        if (!!(isSvelteOff && isSveltePlugin(name))) continue;
        const it = package2.bytes();
        plugins.add(it, isBuiltInPlugin(it));
      }
    }
    for (const buf of bufs) {
      const name = buf.bytes();
      if (!!(isSvelteOff && isSveltePlugin(name))) continue;
      const it = buf.bytes();
      plugins.add(it, isBuiltInPlugin(it));
    }
    for (const missingPlugin of missingPlugins) {
      const name = missingPlugin.bytes();
      if (!!(isSvelteOff && isSveltePlugin(name))) continue;
      const it = missingPlugin.bytes();
      plugins.add(it, isBuiltInPlugin(it));
    }
    const configFilePath = configs.configFilePath(scope);
    const buf: Pinned<Buf> | null = configFilePath !== null ? relative(cwd, configFilePath) : null;
    if (buf !== null) nested.push(buf);
  }
  const nested2 = pinned(sorted(nested));
  nested2.retain(it => !(file !== null && isSame(file.bytes(), it.bytes())));
  // Prettier loads every plugin listed in a file's config, so all of them have to stay installed.
  const handedOver = files.handedOver;
  // Packages that aren't installed yet are needed too. They're the reason some files can't go to Prettier.
  const prettier: Bytes | null = files.notInstalled.length > 0 ? letters("prettier") : null;
  const bytess: Lasting<Bytes[]> = prettier !== null ? [prettier] : [];
  const notInstalled = files.notInstalled;
  const names = pinned(new Vec<Pinned<Buf>>());
  for (const part of handedOver) {
    const target = part[1];
    const pluginsFor = configs.pluginsFor(target.scope, target.path.bytes());
    const pluginss: Lasting<FmtConfigPlugins[]> = pluginsFor !== null ? [pluginsFor] : [];
    const bufs = cowDeref2<Pinned<Options>>(configs.options).plugins.all();
    const bytess: Lasting<Bytes[]> = [letters("prettier")];
    for (const item of [letters("prettier")] as const) names.push(Buf.of(item));
    for (const part of pluginss) {
      for (const package2 of part.packages.all()) names.push(Buf.of(package2.bytes()));
    }
    for (const buf of bufs) names.push(Buf.of(buf.bytes()));
  }
  for (const item of bytess) names.push(Buf.of(item));
  for (const item of notInstalled) names.push(Buf.of(item));
  const forFiles = pinned(sorted(names));
  const byPrettier = pinned(new Vec<[Pinned<Buf>, usize]>());
  for (const item of files.handedOver) kindsAdd(byPrettier, item[1].path.bytes());
  const notFormatted = pinned(new Vec<[Pinned<Buf>, usize]>());
  for (const other of files.others) kindsAddEnding(notFormatted, other[0], other[1]);
  // Resolving each file's options is what fills in `unsupportedOptions`.
  const failure: Gc<Ref<Pinned<GuardedBy2<Pinned<Buf> | null>>>> = new Ref<Pinned<GuardedBy2<Pinned<Buf> | null>>>(
    GuardedBy2.new<Pinned<Buf> | null>(null),
  );
  pool.forEach(files.formatted.length, 16, (at): void => {
    const target = files.formatted[at][1];
    const resolved = caught((): Pinned<Resolved> => configs.optionsFor(target.scope, target.path.bytes()), ThrownFatal);
    if (resolved instanceof ThrownFatal) {
      const error = resolved.error;
      using made = failure.value.lock();
      if (made.unsynchronizedValue === null) made.unsynchronizedValue = error;
      return;
    }
  });
  const error = failure.value.unsynchronizedValue;
  failure.value.unsynchronizedValue = null;
  if (error !== null) throw new ThrownFatal(error);
  const made = configs.unsupportedOptions.lock();
  let options: Pinned<Vec<Pinned<Buf>>>;
  try {
    options = sorted(pinned(made.unsynchronizedValue.taken()));
  } finally {
    made.drop();
  }
  const configsMade = configs.warnings.lock();
  let notes: Pinned<Vec<Pinned<Buf>>>;
  try {
    notes = pinned(configsMade.unsynchronizedValue.taken());
  } finally {
    configsMade.drop();
  }
  const note = configs.getNote();
  if (note !== null) notes.push(Buf.of(note));
  if (isSvelteOff) {
    notes.push(Buf.ofText("Svelte files are not formatted (svelte = false)"));
  } else if (configs.turnsSvelteOffForSome(own, cwd)) {
    notes.push(Buf.ofText("Some Svelte files are not formatted (svelte = false in an override)"));
  }
  const configsNote = configs.classes.note();
  if (configsNote !== null) notes.push(configsNote);
  const loaded = pinned(modulesPackages(modules));
  const packages = pinned(
    Packages.new(
      cwd,
      name => {
        return isForFormatting(name) && !plugins.notSupported.all().some(x => isSame(x.bytes(), name));
      },
      name => {
        if (forFiles.all().some(x => isSame(x.bytes(), name))) return { kind: NeedKind.Files };
        if (files.leftForPlugins > 0 && (isText(name, "prettier") || plugins.notSupported.all().some(x => isSame(x.bytes(), name)))) {
          return { kind: NeedKind.SkippedFiles };
        }
        if (file !== null) {
          const providesTailwind = isText(name, "prettier-plugin-tailwindcss") && configs.classes.usesBundledTailwind();
          return providesTailwind || loaded.all().some(x => isSame(x.bytes(), name))
            ? { kind: NeedKind.Configuration, value: pinned(file.clone()) }
            : null;
        }
        return isOxfmt && (isText(name, "oxfmt") || isText(name, "vite-plus")) ? { kind: NeedKind.Defaults } : null;
      },
    ),
  );
  const notInstalled2 = mappedList<Bytes, Pinned<Buf>>(files.notInstalled, item => Buf.of(item));
  const kind = file === null && !isOxfmt ? letters("none") : isOxfmt ? letters("oxfmt") : letters("prettier");
  const out = pinned(new Buf());
  if (how.asJson) {
    const texts2 = texts(nested2.all());
    const bunfig = configs.bunfig();
    const report = printConfigObject(
      vecOf([
        [
          letters("config"),
          printConfigObject(
            vecOf([
              [letters("path"), file !== null ? printConfigText(file.bytes()) : { kind: JsonKind.Null }],
              [letters("kind"), printConfigText(kind)],
              [letters("nested"), texts2],
              [letters("editorconfig"), { kind: JsonKind.Bool, value: own.hasEditorconfig() }],
              [letters("bunfig"), bunfig !== null ? printConfigText(bunfig) : { kind: JsonKind.Null }],
            ]),
          ),
        ],
        [
          letters("files"),
          printConfigObject(
            vecOf([
              [letters("formatted"), { kind: JsonKind.Number, value: files.formatted.length }],
              [letters("by_prettier"), kindsJson(byPrettier)],
              [letters("not_formatted"), kindsJson(notFormatted)],
              [letters("left_for_plugins"), { kind: JsonKind.Number, value: files.leftForPlugins }],
            ]),
          ),
        ],
        [
          letters("plugins"),
          printConfigObject(
            vecOf([
              [letters("built_in"), texts(plugins.builtIn.all())],
              [letters("by_prettier"), texts(plugins.forLanguages.all())],
              [letters("not_supported"), texts(plugins.notSupported.all())],
              [letters("not_installed"), texts(notInstalled2.all())],
            ]),
          ),
        ],
        [letters("options_not_supported"), texts(options.all())],
        [letters("packages"), packages.json()],
        [letters("notes"), texts(notes.all())],
      ]),
    );
    writeJsonIndented(out, report, 0);
    out.push(10);
    return out.moved();
  }
  const colors = how.colors;
  const flavor = configs.flavor;
  if (file !== null) {
    const kind = isOxfmt ? "oxfmt config" : "Prettier config";
    let x: true | null;
    if (colors) {
      out.addText("Using \u001b[1m");
      addAsUtf8(out, file.bytes());
      out.addText("\u001b[0m \u001b[2m(");
      out.addText(kind);
      out.addShort(0xa6d305b1b29n, 6);
      x = true;
    } else {
      out.addShort(0x20676e697355n, 6);
      addAsUtf8(out, file.bytes());
      out.addShort(0x2820n, 2);
      out.addText(kind);
      out.addShort(0xa29n, 2);
      x = true;
    }
  } else if (!(file === null && flavor === Flavor.Prettier && configs.bunfig() !== null)) {
    if (file === null && flavor === Flavor.Prettier) {
      out.addText("No Prettier or oxfmt config found. Bun formats like Prettier by default.\n");
    } else {
      out.addText("No config file found. Using oxfmt's defaults.\n");
    }
  }
  const bunfig = configs.bunfig();
  if (bunfig !== null) {
    const what = file === null && !isOxfmt ? "[fmt], on top of Prettier's defaults" : "[fmt]";
    let x: true | null;
    if (colors) {
      out.addText("Using \u001b[1m");
      addAsUtf8(out, bunfig);
      out.addText("\u001b[0m \u001b[2m(");
      out.addText(what);
      out.addShort(0xa6d305b1b29n, 6);
      x = true;
    } else {
      out.addShort(0x20676e697355n, 6);
      addAsUtf8(out, bunfig);
      out.addShort(0x2820n, 2);
      out.addText(what);
      out.addShort(0xa29n, 2);
      x = true;
    }
  }
  if (nested2.length !== 0) {
    let x: true | null;
    if (colors) {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of nested2.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      out.addText("\u001b[2mAlso ");
      addAsUtf8(out, buf.bytes());
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of nested2.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      out.addShort(0x206f736c41n, 5);
      addAsUtf8(out, buf.bytes());
      out.push(10);
      x = true;
    }
  }
  if (own.hasEditorconfig()) {
    out.addText(tinted(colors, c => `${c.d}Also .editorconfig${c.r}\n`));
  }
  out.push(10);
  const formatted = files.formatted.length;
  const one = "file is formatted natively" as string;
  const many = "files are formatted natively" as string;
  const what = formatted === 1 ? one : many;
  writeCount(out, colors, formatted, what);
  if (kindsCount(byPrettier) > 0) {
    const count = kindsCount(byPrettier);
    const one = "file goes" as string;
    const many = "files go" as string;
    const what = count === 1 ? one : many;
    const what2 = `${what} to your installed Prettier: ${kindsSummary(byPrettier)}`;
    writeCount(out, colors, kindsCount(byPrettier), what2);
  }
  if (kindsCount(notFormatted) > 0) {
    const count = kindsCount(notFormatted);
    const one = "file" as string;
    const many = "files" as string;
    const what = count === 1 ? one : many;
    const what2 = `${what} cannot be formatted: ${kindsSummary(notFormatted)}`;
    writeCount(out, colors, kindsCount(notFormatted), what2);
  }
  if (files.leftForPlugins > 0) {
    const count = files.leftForPlugins;
    const one = "file is" as string;
    const many = "files are" as string;
    const what = count === 1 ? one : many;
    const what2 = `${what} skipped because a plugin is not supported`;
    writeCount(out, colors, files.leftForPlugins, what2);
    const hint = "Use --allow-unsupported to format them without it";
    let x: true | null;
    if (colors) {
      out.addText("        \u001b[2m");
      out.addText(hint);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      out.addShort(0x2020202020202020n, 8);
      out.addText(hint);
      out.push(10);
      x = true;
    }
  }
  const rows: [
    [string, Lasting<Pinned<Buf>[]>],
    [string, Lasting<Pinned<Buf>[]>],
    [string, Lasting<Pinned<Buf>[]>],
    [string, Lasting<Pinned<Buf>[]>],
    [string, Lasting<Pinned<Buf>[]>],
  ] = [
    ["Built-in plugins:", plugins.builtIn.all()],
    ["Plugins that use your installed Prettier:", plugins.forLanguages.all()],
    ["Plugins that are not supported:", plugins.notSupported.all()],
    ["Not installed:", notInstalled2.all()],
    ["Options that are not supported:", options.all()],
  ];
  const bufs: Lasting<[string, Lasting<Pinned<Buf>[]>][]> = [rows[0], rows[1], rows[2], rows[3], rows[4]];
  let count = 0;
  for (const at of bufs) {
    if (at[1].length === 0) continue;
    const i = count++;
    const [label, names] = at;
    if (i === 0) out.push(10);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const name of names) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(name.bytes());
    }
    out.addText(label);
    out.push(32);
    addAsUtf8(out, buf.bytes());
    out.push(10);
    const x: true | null = true;
  }
  packages.write(out, colors);
  if (file === null && !isOxfmt && configs.bunfig() === null) out.addText("\nRun bun fmt --init to add a [fmt] section to bunfig.toml\n");
  writeNotes(out, colors, notes.all());
  return out.moved();
}
