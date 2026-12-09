"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, tinted } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, chunkByList, mappedList, only, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { TerminalHyperlink } from "../../bun-core/fmt.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { indexOf, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u8sAndStrAndBoolCmpOrd2 } from "../../common/answers.ts";
import { OfBytes4, OfRulePluginAndString } from "../../common/manuals.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { Severity, severityCmp } from "../context.ts";
import { pluginDocsDirectory } from "../docs.ts";
import { defaults } from "./configs.ts";
import { plugin } from "./format/oxlint.ts";
import { NameSource, unknownRule } from "./native.ts";
import { printConfigObject, printConfigText } from "./print-config.ts";
import type { Environment } from "./run.ts";
import { FileConfigKind } from "../linter/config/index.ts";
import { oxlintCategory } from "../linter/config/rc.ts";
import { writeJsonIndented } from "../linter/message.ts";
import type { Registry } from "../linter/registry.ts";
import { schemaAndDefaults } from "../linter/schema/index.ts";
import { Fixable, Kind, type Meta, type Plugin, pluginPackage, pluginPrefix } from "../rule.ts";
import type { RuleEntry } from "../runner.ts";
import { Theme, detectLightBackground, renderToAnsi } from "../../md/ansi-renderer.ts";
import { ThrownParserParserError } from "../../md/parser.ts";
import { Options } from "../../md/root.ts";
import { newOnce } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Json, JsonKind } from "../../sema/json.ts";

import FILE_LINT_RULE_PAGES_TXT from "../../text/lint-rule-pages.txt" with { type: "text" };

/**
 * Every page: a NUL, its [name](Meta::page), a newline, then its Markdown. That's the description on one line, an
 * empty line, then the rest.
 */
function explainPages(): Bytes {
  makeOnce(CELL, 0, () => FILE_LINT_RULE_PAGES_TXT);
  const s = CELL[0]!;
  return bytesNear(s);
}

/** Descriptions by page name. */
function explainDescriptions(): HashMap<Bytes, Bytes, typeof OfBytes4> {
  const iterator = split(explainPages(), letters("\u0000"));
  const map = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const f = (page: Bytes): [Bytes, Bytes] | null => {
      const lines = split(page, letters("\n"));
      const bytes = lines.next();
      if (bytes === null) return null;
      const linesBytes = lines.next();
      if (linesBytes === null) return null;
      return [bytes, linesBytes];
    };
    const nextF = f(next);
    if (nextF === null) continue;
    const [k, v] = nextF;
    map.insert(k, v);
  }
  return map.moved();
}

/** The rule's docs page in Markdown. */
function docsPage(meta: Pinned<Meta>): Bytes | null {
  const pages = explainPages();
  const buffer = pinned(meta.page());
  const head = pinned(concat(letters("\u0000"), buffer.bytes(), letters("\n")));
  const index = indexOf(pages, head.bytes());
  if (index === null) return null;
  const page = cut(pages, index + head.length);
  return cut(page, 0, indexOfCharUsize(page, 0) ?? page.length);
}

function newDefaults(registry: Pinned<Registry>): HashMap<[Plugin, string], [Severity, Lasting<Json[]>], typeof OfRulePluginAndString> {
  const on = pinned(HashMap.default2<[Plugin, string], [Severity, Lasting<Json[]>], typeof OfRulePluginAndString>(OfRulePluginAndString));
  const config = defaults(registry);
  const all: Lasting<Bytes[]> = [letters("/a.js"), letters("/a.jsx"), letters("/a.ts"), letters("/a.tsx")];
  for (const path of all) {
    const fileConfig2 = config !== null ? config.get(registry, path) : null;
    if (!(fileConfig2 !== null && fileConfig2.kind === FileConfigKind.Matched)) continue;
    const fileConfig = fileConfig2.value;
    for (const rule of fileConfig.rules.all()) {
      const meta = rule.entry.meta;
      const ones = on.findOrInsert([meta.plugin, meta.name], [rule.severity, rule.options]);
      const other = on.rows.values.room[ones][0];
      const severity = rule.severity;
      on.rows.values.room[ones] = [severityCmp(severity, other) < 0 ? other : severity, on.rows.values.room[ones][1]];
    }
  }
  return on.moved();
}

/** `null` if the rule is off by default. */
function defaultsGet(
  self: Pinned<HashMap<[Plugin, string], [Severity, Lasting<Json[]>], typeof OfRulePluginAndString>>,
  meta: Pinned<Meta>,
): Severity | null {
  const k = meta.plugin;
  const x = self.lookUp([k, meta.name]);
  if (x === undefined) return null;
  const severity = x[0];
  return severity !== Severity.Off ? severity : null;
}

function defaultsOptions(
  self: Pinned<HashMap<[Plugin, string], [Severity, Lasting<Json[]>], typeof OfRulePluginAndString>>,
  meta: Pinned<Meta>,
): Lasting<Json[]> {
  const k = meta.plugin;
  const x = self.lookUp([k, meta.name]);
  return x !== undefined ? x[1] : [];
}

/** All rules, sorted, each with oxlint's name for its plugin. One entry per docs page. */
function explainListed(registry: Pinned<Registry>): Vec<[Bytes, Pinned<Meta>]> {
  const all = registry.all();
  const all2 = mappedList<RuleEntry, [Bytes, Pinned<Meta>]>(all, item => [plugin(bytesNear(pluginPrefix(item.meta.plugin))), item.meta]);
  // React Compiler rules are also registered as `react-hooks/..`. Keep the one under oxlint's own plugin name.
  sortSliceByKey<[Bytes, Pinned<Meta>], [Bytes, string, boolean]>(
    all2.all(),
    it => [it[0], it[1].name, !isText(it[0], pluginPrefix(it[1].plugin))],
    u8sAndStrAndBoolCmpOrd2,
  );
  all2.dedup((x, y) => isSame(x[0], y[0]) && x[1].name === y[1].name);
  return all2.moved();
}

/** The rule that runs in place of `meta` in a project with no ESLint or oxlint config. */
function inNativeMode(registry: Pinned<Registry>, meta: Pinned<Meta>, id: Bytes): Pinned<Meta> {
  "use inline";
  const byAnyName = registry.findByAnyName(id);
  return byAnyName !== null ? byAnyName.meta : meta;
}

/** `--rules -f json`. oxlint's keys come first, with oxlint's values except for `docsUrl`. Bun's own keys follow. */
export function writeRulesAsJson(out: Pinned<Buf>, registry: Pinned<Registry>): void {
  const descriptions = pinned(explainDescriptions());
  const defaults = pinned(newDefaults(registry));
  const all = explainListed(registry).all();
  const vec = pinned(new Vec<Json>());
  vec.reserve(all.length);
  for (const [scope, meta] of all) {
    const category = oxlintCategory(meta.plugin, meta.name);
    const names = registry.namesOf(meta);
    const native = inNativeMode(registry, meta, names.id.bytes());
    const fixes = native.fixable !== Fixable.No && !native.neverFixes;
    const x = native.hasSuggestions && !native.neverSuggests;
    const fix =
      fixes && x
        ? letters("fixable_safe_fix_or_suggestion")
        : fixes && !x
          ? letters("fixable_fix")
          : !fixes && x
            ? letters("fixable_suggestion")
            : letters("none");
    const modes: [[boolean, Bytes], [boolean, Bytes], [boolean, Bytes]] = [
      [names.modes.native, letters("native")],
      [names.modes.eslint, letters("eslint")],
      [names.modes.oxlint, letters("oxlint")],
    ];
    const it = schemaAndDefaults(native, defaultsOptions(defaults, native));
    const json: [Json, Json] =
      it !== null ? [it[0], { kind: JsonKind.Array, value: it[1] }] : [{ kind: JsonKind.Null }, { kind: JsonKind.Null }];
    const [schema, defaultOptions] = json;
    const scopeText = printConfigText(scope);
    const text2 = printConfigText(bytesNear(meta.name));
    const json2: Json = category !== null ? printConfigText(bytesNear(category)) : { kind: JsonKind.Null };
    const json3: Json = { kind: JsonKind.Bool, value: meta.requiresTypes };
    const fixText = printConfigText(fix);
    const json4: Json = {
      kind: JsonKind.Bool,
      value:
        category === "correctness" &&
        (isText(scope, "eslint") || isText(scope, "typescript") || isText(scope, "oxc") || isText(scope, "unicorn")),
    };
    const text3 = printConfigText(meta.docsUrl().bytes());
    const text4 = printConfigText(names.id.bytes());
    const bufs = names.aliases.all();
    const vec2 = pinned(new Vec<Json>());
    vec2.reserve(bufs.length);
    for (const buf of bufs) vec2.push(printConfigText(buf.bytes()));
    const json5: Json = { kind: JsonKind.Array, value: vec2 };
    const buffer = pinned(meta.page());
    const descriptionsIsSame = descriptions.find(buffer.bytes());
    const json6 = printConfigText(descriptionsIsSame !== null ? descriptions.rows.values.room[descriptionsIsSame] : NOTHING);
    const kind = native.kind;
    let json7: Json;
    switch (kind) {
      case Kind.Problem:
        json7 = printConfigText(letters("problem"));
        break;
      case Kind.Suggestion:
        json7 = printConfigText(letters("suggestion"));
        break;
      case Kind.Layout:
        json7 = printConfigText(letters("layout"));
        break;
      default:
        json7 = { kind: JsonKind.Null };
        break;
    }
    const json8: Json = { kind: JsonKind.Bool, value: native.isDeprecated };
    const severity = defaultsGet(defaults, native);
    const json9: Json =
      severity !== null && severity === Severity.Error
        ? printConfigText(letters("error"))
        : severity !== null && severity === Severity.Warn
          ? printConfigText(letters("warn"))
          : { kind: JsonKind.Bool, value: false };
    const vec3 = pinned(new Vec<Json>());
    for (const item of [modes[0], modes[1], modes[2]] as const) {
      if (!item[0]) continue;
      vec3.push(printConfigText(item[1]));
    }
    const json10: Json = { kind: JsonKind.Array, value: vec3 };
    const list = mappedList<string, Json>(meta.languages, item => printConfigText(bytesNear(item)));
    const package2 = pluginPackage(meta.plugin);
    vec.push(
      printConfigObject(
        vecOf<[Bytes, Json]>([
          [letters("scope"), scopeText],
          [letters("value"), text2],
          [letters("category"), json2],
          [letters("type_aware"), json3],
          [letters("fix"), fixText],
          [letters("default"), json4],
          [letters("docs_url"), text3],
          [letters("id"), text4],
          [letters("aliases"), json5],
          [letters("description"), json6],
          [letters("kind"), json7],
          [letters("deprecated"), json8],
          [letters("on_by_default"), json9],
          [letters("modes"), json10],
          [letters("schema"), schema],
          [letters("default_options"), defaultOptions],
          [letters("languages"), { kind: JsonKind.Array, value: list }],
          [letters("package"), package2 !== null ? printConfigText(bytesNear(package2)) : { kind: JsonKind.Null }],
        ]),
      ),
    );
  }
  writeJsonIndented(out, { kind: JsonKind.Array, value: vec }, 0);
  out.push(10);
}

/** `--rules` when stdout is a pipe or a file: one rule per line, under oxlint's name for it. */
export function writeRules(out: Pinned<Buf>, registry: Pinned<Registry>): void {
  const all = explainListed(registry).all();
  for (const [scope, meta] of all) {
    out.add(scope);
    out.push(47);
    out.addText(meta.name);
    out.push(10);
  }
}

/** `--rules` in a terminal: rules grouped by plugin, each with its default severity and description. */
export function writeRulesByPlugin(out: Pinned<Buf>, registry: Pinned<Registry>, colors: boolean): void {
  const descriptions = pinned(explainDescriptions());
  const defaults = pinned(newDefaults(registry));
  const all = pinned(explainListed(registry));
  for (const pluginRules of chunkByList(all.all(), (a, b) => isSame(a[0], b[0]))) {
    const rows = pinned(new Vec<[Pinned<Buf>, Pinned<Meta>]>());
    rows.reserve(pluginRules.length);
    for (const [, meta] of pluginRules) rows.push([registry.namesOf(meta).id, meta]);
    const directory = pluginDocsDirectory(pluginRules[0][1].plugin);
    const noun = rows.length === 1 ? "rule" : "rules";
    let x: true | null;
    if (colors) {
      out.addShort(0x6d315b1bn, 4);
      out.addText(directory);
      out.addText("\u001b[0m \u001b[2m(");
      out.addDigits(rows.length);
      out.push(32);
      out.addText(noun);
      out.addShort(0xa6d305b1b29n, 6);
      x = true;
    } else {
      out.addText(directory);
      out.addShort(0x2820n, 2);
      out.addDigits(rows.length);
      out.push(32);
      out.addText(noun);
      out.addShort(0xa29n, 2);
      x = true;
    }
    if (rows.all().every(x => x[1].languages.length !== 0)) {
      out.addText(tinted(colors, c => `${c.d}These need an ESLint config that says which files are in the language.${c.r}\n`));
    }
    const bufs = rows.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const buf of bufs) {
      const item = buf[0].length;
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    const width = best ?? 0;
    const rowsBufs = rows.all();
    for (const [id, meta] of rowsBufs) {
      const severity = defaultsGet(defaults, inNativeMode(registry, meta, id.bytes()));
      if (severity !== null && severity === Severity.Error) {
        out.addText(tinted(colors, c => `  ${c.red}error${c.r}  `));
        const x: true | null = true;
      } else if (severity !== null && severity === Severity.Warn) {
        out.addText(tinted(colors, c => `  ${c.yellow}warn${c.r}   `));
        const x: true | null = true;
      } else {
        out.addText("         ");
      }
      const buffer = pinned(meta.page());
      const description = descriptions.getOr(buffer.bytes(), NOTHING);
      // Backticks are Markdown. They'd only be noise in a terminal.
      const description2 = pinned(replaceOwned(description, letters("`"), NOTHING));
      const url = pinned(meta.docsUrl());
      out.addText(displayed(TerminalHyperlink.new(url.bytes(), id.bytes(), colors)));
      if (description2.length !== 0) {
        const padding = width - id.length;
        const how = Formatter.with(1744830496, padding, null);
        out.addText(how.padded(""));
        let x: true | null;
        if (colors) {
          out.addShort(0x6d325b1b2020n, 6);
          addAsUtf8(out, description2.bytes());
          out.addShort(0x6d305b1bn, 4);
          x = true;
        } else {
          out.addShort(0x2020n, 2);
          addAsUtf8(out, description2.bytes());
          x = true;
        }
      }
      out.push(10);
    }
    out.push(10);
  }
  out.addDigits(all.length);
  out.addText(" rules. The ones marked error or warn are on by default.\nRun bun lint --explain <rule> to read about a rule.\n");
}

/** One line of Markdown with the facts that come from the code, not the docs page. */
function explainFacts(
  meta: Pinned<Meta>,
  aliases: Lasting<Pinned<Buf>[]>,
  namesakes: Lasting<Pinned<Buf>[]>,
  default_: Severity | null,
): Buf {
  const facts = pinned(
    vecOf([
      default_ !== null && default_ === Severity.Error
        ? "On by default as an error"
        : default_ !== null && default_ === Severity.Warn
          ? "On by default as a warning"
          : "Off by default",
    ]),
  );
  if (meta.fixable !== Fixable.No) facts.push("fixable");
  if (meta.requiresTypes) facts.push("needs types");
  if (meta.isDeprecated) facts.push("deprecated");
  const line = pinned(Buf.ofText(`*${facts.all().join(", ")}.*`));
  const all: Lasting<[Bytes, Lasting<Pinned<Buf>[]>][]> = [
    [letters(" Also called "), aliases],
    [letters(" See also "), namesakes],
  ];
  for (const item of all) {
    const [before, names] = item;
    if (names.length !== 0) {
      const names2 = pinned(new Vec<Pinned<Buf>>());
      names2.reserve(names.length);
      for (const name of names) {
        names2.push(concat(letters("`"), name.bytes(), letters("`")));
      }
      line.add(before);
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of names2.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      line.add(buf.bytes());
      line.push(ch("."));
    }
  }
  return line.moved();
}

/**
 * Looks up a rule by any of its names, with or without the plugin prefix. `Err` has the message to print if no rule
 * matches, or more than one.
 */
function find(registry: Pinned<Registry>, name: Bytes): Pinned<Meta> {
  // A rule for another language can only be looked up by its ESLint name.
  const byAnyName = registry.findByAnyName(name);
  let ruleEntry: RuleEntry | null;
  if (byAnyName !== null) {
    ruleEntry = byAnyName;
  } else {
    const registryRuleEntry = registry.find(name);
    ruleEntry = registryRuleEntry !== null && registryRuleEntry.meta.languages.length !== 0 ? registryRuleEntry : null;
  }
  if (ruleEntry !== null) {
    return ruleEntry.meta;
  }
  const all = explainListed(registry).all();
  const ids = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    if (!isText(name, item[1].name)) continue;
    ids.push(registry.namesOf(item[1]).id);
  }
  let meta: Pinned<Meta> | null;
  if (ids.length === 1) {
    const id = ids.room[0];
    const id2 = id.bytes();
    const byAnyName = registry.findByAnyName(id2);
    let ruleEntry: RuleEntry | null;
    if (byAnyName !== null) {
      ruleEntry = byAnyName;
    } else {
      const registryRuleEntry = registry.find(id2);
      ruleEntry = registryRuleEntry !== null && registryRuleEntry.meta.languages.length !== 0 ? registryRuleEntry : null;
    }
    meta = ruleEntry !== null ? ruleEntry.meta : null;
  } else if (ids.length === 0) {
    meta = null;
  } else {
    const ids2 = ids.all();
    const count = String(ids2.length);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of ids2) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(item.bytes());
    }
    throw new ThrownVecU8(concat(bytesNear(count), letters(' rules are called "'), name, letters('"\n  Choose one: '), buf.bytes()));
  }
  if (meta === null) throw new ThrownVecU8(unknownRule(registry, name, NameSource.Explain));
  return meta;
}

/** `--explain <rule>`. Returns the rendered docs page for `name`, or the error message to print. */
export function explain(registry: Pinned<Registry>, name: Bytes, environment: Pinned<Environment>, colors: boolean | null): Buf {
  const meta = find(registry, name);
  const names = registry.namesOf(meta);
  const all = explainListed(registry).all();
  const namesakes = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    if (item[1].name !== meta.name) continue;
    const buffer = pinned(item[1].page());
    const metaBuffer = pinned(meta.page());
    if (!!isSame(buffer.bytes(), metaBuffer.bytes())) continue;
    namesakes.push(registry.namesOf(item[1]).id);
  }
  const default_ = defaultsGet(newDefaults(registry), meta);
  const facts = pinned(explainFacts(meta, names.aliases.all(), namesakes.all(), default_));
  const page = docsPage(meta) ?? letters("\n\nThis version of Bun has no page about this rule.");
  const afterDescription = indexOf(page, letters("\n\n")) ?? page.length;
  const description = cut(page, 0, afterDescription);
  const rest = cut(page, afterDescription);
  const colors2 = colors ?? environment.stdout.colors;
  const hyperlinks = colors2 && environment.stdout.isTty;
  // Without hyperlinks the renderer prints links as "text (url)". Here the text is the URL, so it would show twice.
  let beforeUrl: Bytes;
  let afterUrl: Bytes;
  if (hyperlinks) {
    beforeUrl = letters("<");
    afterUrl = letters(">");
  } else {
    beforeUrl = NOTHING;
    afterUrl = NOTHING;
  }
  const markdown = pinned(
    concat(
      letters("# "),
      names.id.bytes(),
      letters("\n\n"),
      description,
      letters("\n\n"),
      facts.bytes(),
      rest,
      letters("\n\n"),
      beforeUrl,
      meta.docsUrl().bytes(),
      afterUrl,
      letters("\n"),
    ),
  );
  const theme = pinned(
    new Theme(
      detectLightBackground(),
      environment.columns(),
      colors2,
      hyperlinks,
      /* kittyGraphics */ false,
      /* remoteImagePaths */ null,
      /* imageBaseDir */ null,
    ),
  );
  const rendered = renderToAnsi(markdown.bytes(), Options.default(), theme);
  const buf: Pinned<Buf> = !(rendered instanceof ThrownParserParserError) && rendered !== null ? Buf.of(rendered) : markdown;
  return buf.moved();
}

const CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
