"use on demand";
"use among threads";
import { Buf, bytesOf64, concat, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { rotateLeftU64 } from "../../../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, load64, u64, wrapU64 } from "dough";
import { split, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import type { Meta } from "./index.ts";
import { type Info, Source } from "./info.ts";
import { docsPage, isError, oxlintNumber, plugin } from "./oxlint.ts";
import { FIXES } from "./oxlint-fixes.ts";
import { printConfigObject, printConfigText } from "../print-config.ts";
import type { FileResult } from "../results.ts";
import { oxlintCategory } from "../../linter/config/rc.ts";
import { type LintMessage, writeJsonIndented } from "../../linter/message.ts";
import { dirname, inside, isAbsolute, join } from "../../paths.ts";
import { pluginFromOxlintPrefix, pluginPrefix } from "../../rule.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";
import { exists } from "../../../sys/index.ts";

const AN_OXLINT_DIAGNOSTIC_THAT_IS_ASSOCIATED_WITH_AN: Bytes = letters(
  "An oxlint diagnostic that is associated with an artifact but not with a lint rule.",
);

const AN_OXLINT_DIAGNOSTIC_THAT_IS_NOT_ASSOCIATED_WITH: Bytes = letters(
  "An oxlint diagnostic that is not associated with a specific artifact.",
);

const HTTPS_DOCS_OASIS: Bytes = letters("https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json");

/** The oxlint version to report. With an oxlint config, this output claims to be oxlint's. */
const VERSION: Bytes = bytesOf("1.87.0");

function forEach(results: Lasting<FileResult[]>, meta: Pinned<Meta>, print: (a: Pinned<LintMessage>, b: Pinned<Info>) => void): void {
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const source = Source.new(result, meta);
    for (const message of result.messages.all()) print(message, pinned(source.info(message)));
  }
}

/**
 * SipHash-1-3 with the key 0, 0, which is `DefaultHasher.new()` in the Rust that oxlint is built with. Another Rust
 * version's `DefaultHasher` isn't guaranteed to match.
 */
function hash(bytes: Bytes): u64 {
  let v: [u64, u64, u64, u64] = [0x736f6d6570736575n, 0x646f72616e646f6dn, 0x6c7967656e657261n, 0x7465646279746573n];
  const length = bytes.length;
  const count = Math.trunc(length / 8);
  const rest = cut(bytes, length - (length % 8));
  let sum: u64 = 0n;
  for (let i = rest.length - 1; i >= 0; i--) sum = wrapU64(sum << 8n) | u64(rest[i]);
  const last: u64 = sum | wrapU64(u64(bytes.length) << 56n);
  for (let i = 0; i < count; i++) {
    const word = load64(bytes.subarray(i * 8, (i + 1) * 8), 0);
    v = [v[0], v[1], v[2], v[3] ^ word];
    const ref = new Ref<[u64, u64, u64, u64]>(v);
    round(ref);
    v = ref.value;
    v = [v[0] ^ word, v[1], v[2], v[3]];
  }
  for (const word of [last] as const) {
    v = [v[0], v[1], v[2], v[3] ^ word];
    const ref = new Ref<[u64, u64, u64, u64]>(v);
    round(ref);
    v = ref.value;
    v = [v[0] ^ word, v[1], v[2], v[3]];
  }
  v = [v[0], v[1], v[2] ^ 255n, v[3]];
  const ref = new Ref<[u64, u64, u64, u64]>(v);
  round(ref);
  v = ref.value;
  const ref2 = new Ref<[u64, u64, u64, u64]>(v);
  round(ref2);
  v = ref2.value;
  const ref3 = new Ref<[u64, u64, u64, u64]>(v);
  round(ref3);
  v = ref3.value;
  return v[0] ^ v[1] ^ v[2] ^ v[3];
}

function round(v: Ref<[u64, u64, u64, u64]>): void {
  v.value = [wrapU64(v.value[0] + v.value[1]), v.value[1], v.value[2], v.value[3]];
  v.value = [v.value[0], rotateLeftU64(v.value[1], 13) ^ v.value[0], v.value[2], v.value[3]];
  v.value = [rotateLeftU64(v.value[0], 32), v.value[1], v.value[2], v.value[3]];
  v.value = [v.value[0], v.value[1], wrapU64(v.value[2] + v.value[3]), v.value[3]];
  v.value = [v.value[0], v.value[1], v.value[2], rotateLeftU64(v.value[3], 16) ^ v.value[2]];
  v.value = [wrapU64(v.value[0] + v.value[3]), v.value[1], v.value[2], v.value[3]];
  v.value = [v.value[0], v.value[1], v.value[2], rotateLeftU64(v.value[3], 21) ^ v.value[0]];
  v.value = [v.value[0], v.value[1], wrapU64(v.value[2] + v.value[1]), v.value[3]];
  v.value = [v.value[0], rotateLeftU64(v.value[1], 17) ^ v.value[2], v.value[2], v.value[3]];
  v.value = [v.value[0], v.value[1], rotateLeftU64(v.value[2], 32), v.value[3]];
}

/** GitLab's Code Quality report. */
export function writeGitlab(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  // The path from the repository root to the working directory.
  let next: Bytes | null = meta.cwd;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let directory: Bytes | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    if (exists(join(item, letters(".git")).bytes())) {
      directory = item;
      break;
    }
  }
  const bytes = directory !== null ? inside(directory, meta.cwd) : null;
  const prefix = bytes !== null && bytes.length !== 0 ? bytes : null;
  const all = pinned(new Vec<Json>());
  forEach(results, meta, (given, info) => {
    const severity = info.isError ? letters("critical") : letters("major");
    // The bytes that `Hash` feeds a hasher: a `usize` as it is in memory, a `String` followed by 0xFF.
    const fingerprint = hash(
      concat(
        bytesOf64(u64(info.start.line)),
        bytesOf64(u64(info.end.line)),
        info.filename,
        letters("\xff"),
        info.message,
        letters("\xff"),
        severity,
        letters("\xff"),
      ).bytes(),
    );
    // `PathBuf::join`
    const path = prefix !== null && !isAbsolute(info.filename) ? pinned(join(prefix, info.filename)) : pinned(Buf.of(info.filename));
    all.push(
      printConfigObject(
        vecOf([
          [letters("description"), printConfigText(info.message)],
          [letters("check_name"), printConfigText((info.code ?? pinned(new Buf())).bytes())],
          [letters("fingerprint"), printConfigText(bytesNear(fingerprint.toString(16)))],
          [letters("severity"), printConfigText(severity)],
          [
            letters("location"),
            printConfigObject(
              vecOf([
                [letters("path"), printConfigText(path.bytes())],
                [
                  letters("lines"),
                  printConfigObject(
                    vecOf([
                      [letters("begin"), oxlintNumber(info.start.line)],
                      [letters("end"), oxlintNumber(info.end.line)],
                    ]),
                  ),
                ],
              ]),
            ),
          ],
        ]),
      ),
    );
  });
  writeJsonIndented(out, { kind: JsonKind.Array, value: all }, 0);
}

/** Returns a rule's `fix` from `oxlint --rules -f json`. `scope` is oxlint's name for its plugin there. */
function fixOf(scope: Bytes, name: Bytes): string {
  let found: [string, Lasting<[string, string][]>] | null = null;
  for (const item of FIXES) {
    const lists = item[1];
    let holds: boolean = false;
    for (const list of lists) {
      if (!isText(scope, list[0])) continue;
      const iterator = split(bytesNear(list[1]), letters(" "));
      let holds2: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (isSame(next, name)) {
          holds2 = true;
          break;
        }
      }
      if (holds2) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = item;
      break;
    }
  }
  return found !== null ? found[0] : "none";
}

/**
 * Returns the `rules` entry for the rule reported as `code`. oxlint looks for a rule that matches `plugin(name)`,
 * using the plugin's name from `--rules`, so it never finds `jsx-a11y(..)`, `react-perf(..)`, `next(..)` or
 * `react-hooks(..)`.
 */
function ruleDescriptor(code: Bytes): Json | null {
  const parts = splitOnceChar(code, ch("("));
  if (parts === null) return null;
  const [scope, rest] = parts;
  const name = stripSuffix(rest, ")");
  if (name === null) return null;
  const of2 = pluginFromOxlintPrefix(scope);
  if (of2 === null) return null;
  if (!isSame(plugin(bytesNear(pluginPrefix(of2))), scope)) return null;
  if (!isUtf8(name)) return null;
  const category = oxlintCategory(of2, latin1(name));
  if (category === null) return null;
  const url = docsPage(of2, name);
  if (url === null) return null;
  return printConfigObject(
    vecOf([
      [letters("id"), printConfigText(code)],
      [letters("name"), printConfigText(name)],
      [letters("helpUri"), printConfigText(url.bytes())],
      [
        letters("properties"),
        printConfigObject(
          vecOf([
            [letters("category"), printConfigText(bytesNear(category))],
            [letters("plugin"), printConfigText(scope)],
            [letters("fix"), printConfigText(bytesNear(fixOf(scope, name)))],
          ]),
        ),
      ],
    ]),
  );
}

/** A descriptor for something that isn't a rule. */
function ownDescriptor(id: Bytes, name: Bytes, short: Bytes, full: Bytes): Json {
  "use inline";
  return printConfigObject(
    vecOf([
      [letters("id"), printConfigText(id)],
      [letters("name"), printConfigText(name)],
      [letters("shortDescription"), printConfigObject(vecOf<[Bytes, Json]>([[letters("text"), printConfigText(short)]]))],
      [letters("fullDescription"), printConfigObject(vecOf<[Bytes, Json]>([[letters("text"), printConfigText(full)]]))],
    ]),
  );
}

/** SARIF 2.1.0. The columns are bytes, whatever `columnKind` says. */
export function writeSarif(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const rules = pinned(new Vec<Json>());
  // Each `ruleId` seen so far, and its index in `rules` if it's described there.
  const ruleIds = pinned(new Vec<[Pinned<Buf>, usize | null]>());
  const uris = pinned(new Vec<Pinned<Buf>>());
  const all = pinned(new Vec<Json>());
  const notifications = pinned(new Vec<Json>());
  let isSuccessful: boolean = true;
  let hasRegions: boolean = false;
  forEach(results, meta, (problem, info) => {
    // A problem without a location gets its level and message too. In oxlint's `Info` it has neither.
    const level = printConfigText(isError(problem) ? letters("error") : letters("warning"));
    const message = printConfigObject(vecOf([[letters("text"), printConfigText(problem.message.bytes())]]));
    const hasFile = info.filename.length !== 0;
    const hasRuleCode = info.code !== null;
    if (!hasRuleCode && !hasFile) {
      isSuccessful &&= !isError(problem);
      notifications.push(
        printConfigObject(
          vecOf([
            [
              letters("descriptor"),
              printConfigObject(
                vecOf([
                  [letters("id"), printConfigText(letters("OXL0999"))],
                  [letters("index"), oxlintNumber(0)],
                ]),
              ),
            ],
            [letters("level"), level],
            [letters("message"), message],
          ]),
        ),
      );
      return;
    }
    // For example a syntax error, or a disable comment that disables nothing.
    const id = info.code ?? pinned(Buf.ofText("OXL0001"));
    const bufs = ruleIds.all();
    let found: [Pinned<Buf>, usize | null] | null = null;
    for (const buf of bufs) {
      if (isSame(buf[0].bytes(), id.bytes())) {
        found = buf;
        break;
      }
    }
    const known = found !== null ? found[1] : undefined;
    let rule: usize | null;
    if (known !== undefined) {
      rule = known;
    } else {
      const descriptor = hasRuleCode
        ? ruleDescriptor(id.bytes())
        : ownDescriptor(
            id.bytes(),
            letters("oxlint-diagnostic"),
            letters("Oxlint diagnostic"),
            AN_OXLINT_DIAGNOSTIC_THAT_IS_ASSOCIATED_WITH_AN,
          );
      let at: usize | null;
      if (descriptor !== null) {
        rules.push(descriptor);
        at = rules.length - 1;
      } else {
        at = null;
      }
      ruleIds.push([id.clone(), at]);
      rule = at;
    }
    const entries = pinned(vecOf<[Bytes, Json]>([[letters("ruleId"), printConfigText(id.bytes())]]));
    if (rule !== null) entries.push([letters("ruleIndex"), oxlintNumber(rule)]);
    entries.push([letters("level"), level]);
    entries.push([letters("message"), message]);
    if (hasFile) {
      // A file's problems are consecutive.
      if (uris.length === 0 || !isSame(uris.room[uris.length - 1].bytes(), info.filename)) uris.push(Buf.of(info.filename));
      const physical = pinned(
        vecOf<[Bytes, Json]>([
          [
            letters("artifactLocation"),
            printConfigObject(
              vecOf([
                [letters("uri"), printConfigText(info.filename)],
                [letters("index"), oxlintNumber(uris.length - 1)],
              ]),
            ),
          ],
        ]),
      );
      // A problem without a location has no region.
      if (info.start.line > 0) {
        hasRegions = true;
        physical.push([
          letters("region"),
          printConfigObject(
            vecOf([
              [letters("startLine"), oxlintNumber(info.start.line)],
              [letters("startColumn"), oxlintNumber(info.start.column)],
              [letters("endLine"), oxlintNumber(info.end.line)],
              [letters("endColumn"), oxlintNumber(info.end.column)],
            ]),
          ),
        ]);
      }
      const location = printConfigObject(vecOf<[Bytes, Json]>([[letters("physicalLocation"), printConfigObject(physical)]]));
      entries.push([letters("locations"), { kind: JsonKind.Array, value: vecOf<Json>([location]) }]);
    }
    all.push(printConfigObject(entries));
  });
  let name: Bytes;
  let version: Bytes;
  let page: Bytes;
  if (meta.isOxlint) {
    name = letters("oxlint");
    version = VERSION;
    page = letters("https://oxc.rs/docs/guide/usage/linter.html");
  } else {
    name = letters("bun lint");
    version = meta.version;
    page = letters("https://bun.com/docs/lint");
  }
  const driver = pinned(
    vecOf<[Bytes, Json]>([
      [letters("name"), printConfigText(name)],
      [letters("version"), printConfigText(version)],
      [letters("semanticVersion"), printConfigText(version)],
      [letters("informationUri"), printConfigText(page)],
      [letters("rules"), { kind: JsonKind.Array, value: rules }],
    ]),
  );
  if (notifications.length !== 0) {
    driver.push([
      letters("notifications"),
      {
        kind: JsonKind.Array,
        value: vecOf<Json>([
          ownDescriptor(
            letters("OXL0999"),
            letters("oxlint-configuration"),
            letters("Oxlint configuration or execution diagnostic"),
            AN_OXLINT_DIAGNOSTIC_THAT_IS_NOT_ASSOCIATED_WITH,
          ),
        ]),
      },
    ]);
  }
  const run = pinned(
    vecOf<[Bytes, Json]>([[letters("tool"), printConfigObject(vecOf<[Bytes, Json]>([[letters("driver"), printConfigObject(driver)]]))]]),
  );
  const hasArtifacts = uris.length !== 0;
  if (hasArtifacts) {
    const bufs = uris.all();
    const vec = pinned(new Vec<Json>());
    vec.reserve(bufs.length);
    for (const buf of bufs) {
      const location = printConfigObject(vecOf<[Bytes, Json]>([[letters("uri"), printConfigText(buf.bytes())]]));
      vec.push(printConfigObject(vecOf<[Bytes, Json]>([[letters("location"), location]])));
    }
    run.push([letters("artifacts"), { kind: JsonKind.Array, value: vec }]);
  }
  run.push([letters("results"), { kind: JsonKind.Array, value: all }]);
  if (notifications.length !== 0) {
    run.push([
      letters("invocations"),
      {
        kind: JsonKind.Array,
        value: vecOf<Json>([
          printConfigObject(
            vecOf<[Bytes, Json]>([
              [letters("executionSuccessful"), { kind: JsonKind.Bool, value: isSuccessful }],
              [letters("toolConfigurationNotifications"), { kind: JsonKind.Array, value: notifications }],
            ]),
          ),
        ]),
      },
    ]);
  }
  if (hasRegions) run.push([letters("columnKind"), printConfigText(letters("unicodeCodePoints"))]);
  const log = printConfigObject(
    vecOf<[Bytes, Json]>([
      [letters("version"), printConfigText(letters("2.1.0"))],
      [letters("$schema"), printConfigText(HTTPS_DOCS_OASIS)],
      [letters("runs"), { kind: JsonKind.Array, value: vecOf<Json>([printConfigObject(run)]) }],
    ]),
  );
  writeJsonIndented(out, log, 0);
}
