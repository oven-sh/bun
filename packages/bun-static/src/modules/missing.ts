// Modules and exports that the program asks for, and that are not there.

import { isBuiltin } from "node:module";
import { virtualPath } from "../loader";
import { findInCode } from "../skim";
import { applyEdits } from "../sloppy";
import { sectionsOf } from "./sections";

/** What the bundler leaves of a `require` in a `try` block. */
const REFUSED_REQUIRE = /\(\(\)=>\{throw new Error\("Cannot require module "\+("[^"]*")\);\}\)\(\)/g;
/** Such errors are ordinary ones, whose members show when they are printed. So they only have this one if the program may read it. */
export const READS_REQUIRERS = /\brequireStack\b/;

/** As "__notFound" of runtime/loader.js. It uses no variable of the entry, which would keep its module from being prebuilt. */
export function withErrorsOfRequire(source: string, entry: string, metafile?: Bun.BuildMetafile) {
  const found = [...findInCode(source, REFUSED_REQUIRE)];
  if (!found.length) return source;
  const [sections, isRead] = [metafile ? sectionsOf(source, metafile) : [], READS_REQUIRERS.test(source)];
  return applyEdits(
    source,
    found.map(({ 0: { length }, 1: name, index }) => {
      const from = JSON.stringify(virtualPath(sections.findLast(({ start }) => start < index)?.path ?? entry, entry));
      const steps = [
        `const error=new Error("Cannot find module '"+${name}+"'\\nRequire stack:\\n- "+${from})`,
        `error.name="ResolveMessage";error.code="MODULE_NOT_FOUND";error.specifier=${name};error.referrer=${from}`,
        ...(isRead ? [`error.requireStack=[${from}]`] : []),
      ];
      return [index, index + length, `(()=>{${steps.join(";")};throw error})()`];
    }),
  );
}
/** The same for an import statement in that file. */
export function errorOfImport(specifier: string, file: string, entry: string) {
  const referrer = virtualPath(file, entry);
  const what = /^[./]/.test(specifier)
    ? `module '${specifier}'`
    : `package '${specifier.split("/", specifier[0] === "@" ? 2 : 1).join("/")}'`;
  const members = { name: "ResolveMessage", code: "ERR_MODULE_NOT_FOUND", specifier, referrer };
  return `Object.assign(new Error(${JSON.stringify(`Cannot find ${what} imported from ${referrer}`)}), ${JSON.stringify(members)})`;
}

const IMPORT = /\bimport (?:[\w$]+, )?\{([^}]*)\} from "([\w:/]+)";/gm;
const withPrefix = (module: string) => "node:" + module.replace("node:", "");
/** As Bun's errors have it. */
export const fullName = (module: string) =>
  isBuiltin(module) && isBuiltin(withPrefix(module)) ? withPrefix(module) : module;
/** A worker of a cluster has other names than the build, and so has a process with a channel. */
const isOfNode = (module: string) =>
  isBuiltin(module) && fullName(module).startsWith("node:") && !/cluster|process$(?<!_process)/.test(module);
/** Whether a module of Node's lacks it, and none of the texts spells it as a key. Bun does not run a module that imports such a name. */
export function isMissing(name: string, module: string, texts: () => string[]) {
  if (!/^\w+$/.test(name) || name === "default" || !isOfNode(module) || name in require(module)) return false;
  const asKey = RegExp(String.raw`\.${name}\b|"${name}"|[{,]\s+(get |async )?\*?${name}(:|,|\s+\}|\(.*\) \{)`);
  return !texts().some(text => asKey.test(text.replace(IMPORT, "")));
}
/** Whether the text does more with the module than read its members, so that it may add computed names. */
export function mayExtend(text: string, module: string) {
  const [outer, inner = "default"] = module.replace("node:", "").split("/");
  const name = `"(?:node:)?${outer}(?:/${inner})?"`;
  // An import statement settles the names of its own module.
  const imports = `\\bfrom "(?:node:)?${module.replace("node:", "")}"`;
  const read = String.raw`\.(?!(?:default|${inner})\b)\w`;
  const uses = RegExp(
    String.raw`${imports}|${name}\)${read}|(${name})(?<=(?:(?<![\w$.])([\w$]+) = _*require\()?${name})`,
    "g",
  );
  return text.matchAll(uses).some(([, other, variable]) => {
    if (!variable) return !!other;
    return RegExp(String.raw`(?<![\w$"/:])${RegExp.escape(variable)}(?![\w$]|${read}| = _*require\()`).test(text);
  });
}
export const missingExports = (source: string) =>
  [...findInCode(source, IMPORT)].flatMap(([, list, module]) =>
    list
      .split(",")
      .map(clause => ({ name: clause.trim().split(" ")[0], module }))
      .filter(({ name }) => isMissing(name, module, () => [source])),
  );
