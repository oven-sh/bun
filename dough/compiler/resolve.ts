"use dough";
// Which file a module asks for, as Bun looks for it
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { K, Node, SyntaxErr } from "./ast.ts";
import { parseModule } from "./parser.ts";
import { dirname, joinPath } from "./program.ts";

/** For `import` and `require()`, then the same in packages, and for `main` */
const ENDS = ["tsx jsx mts ts mjs js cts cjs json", "tsx ts jsx cts cjs js mjs mts json node", "mjs jsx mts js cjs tsx ts cts json", "jsx cjs js mjs mts tsx ts cts json node", "js cjs cts tsx ts jsx json"];

function endsAt(way: int): string[] {
  return ENDS[way].split(" ").map(end => "." + end);
}

function isFile(path: string): boolean {
  return existsSync(path) && !existsSync(path + "/.");
}

export function namesIn(dir: string): string[] {
  const all: string[] = [];
  if (existsSync(dir + "/.")) for (const e of readdirSync(dir, { withFileTypes: true })) all.push(e.name);
  all.sort();
  return all;
}

function keyOf(p: Node): string {
  return p.a?.str ?? "";
}

function at(data: Node | null, key: string): Node | null {
  return data?.kind === K.Object ? (data!.list.findLast(p => keyOf(p) === key)?.b ?? null) : null;
}

function textAt(data: Node | null, key: string): string {
  return at(data, key)?.kind === K.Str ? at(data, key)!.str : "";
}

/** What stands for the star, or null if the pattern does not fit */
function starIn(pattern: string, it: string): string | null {
  const star = pattern.indexOf("*"), before = pattern.slice(0, Math.max(star, 0)), after = pattern.slice(star + 1);
  if (star < 0) return pattern === it ? "" : null;
  return it.length >= pattern.length - 1 && it.startsWith(before) && it.endsWith(after) ? it.slice(before.length, it.length - after.length) : null;
}

function best(table: Node | null, it: string): Node | null {
  const fits = (table?.list ?? []).filter(p => starIn(keyOf(p), it) !== null), rank = (p: Node): number => (keyOf(p).includes("*") ? keyOf(p).indexOf("*") + keyOf(p).length / 4096 : 4096);
  return fits.reduce<Node | null>((top, p) => (top === null || rank(p) > rank(top) ? p : top), null);
}

export class Resolver {
  private readonly read = new Map<string, Node | null>();

  private data(path: string): Node | null {
    if (this.read.has(path)) return this.read.get(path) ?? null;
    let got: Node | null = null;
    try {
      if (isFile(path)) got = parseModule("(" + readFileSync(path, "utf8") + "\n)", true).list[0].a;
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
    }
    this.read.set(path, got);
    return this.read.get(path) ?? null;
  }

  private nearest(dir: string, names: string[]): string {
    for (let here = dir; ; here = dirname(here)) {
      const found = names.find(name => isFile(here + "/" + name));
      if (found !== undefined) return here + "/" + found;
      if (here === "" || here === "/") return "";
    }
  }

  /** `module`, `commonjs` or nothing */
  typeAround(path: string): string {
    return textAt(this.data(this.nearest(dirname(path), ["package.json"])), "type");
  }

  private inDirectory(dir: string, ends: string[]): string {
    const about = this.data(dir + "/package.json"), by = (field: string): string => {
      const path = textAt(about, field) === "" ? "" : joinPath(dir, textAt(about, field));
      return path === "" ? "" : this.asFile(path, endsAt(4)) || this.indexIn(path, endsAt(4));
    };
    return by("main") || (textAt(about, "main") === "" ? this.indexIn(dir, ends) : "") || by("module") || by("jsnext:main") || this.indexIn(dir, ends);
  }

  private indexIn(dir: string, ends: string[]): string {
    return ends.map(end => dir + "/index" + end).find(isFile) ?? "";
  }

  private asFile(path: string, ends: string[]): string {
    const others = path.endsWith(".js") || path.endsWith(".jsx") ? [".ts", ".tsx", ".mts"] : path.includes("/node_modules/") ? [] : path.endsWith(".mjs") ? [".mts"] : path.endsWith(".cjs") ? [".cts"] : [];
    return [path, ...ends.map(end => path + end), ...others.map(end => path.slice(0, path.lastIndexOf(".")) + end)].find(isFile) ?? "";
  }

  private atPath(dir: string, spec: string, isRequired: boolean): string {
    const path = joinPath(dir, spec), ends = endsAt((path.includes("/node_modules/") ? 2 : 0) + (isRequired ? 1 : 0)), last = spec.slice(spec.lastIndexOf("/") + 1);
    return (last === "" || last === "." || last === ".." ? "" : this.asFile(path, ends)) || this.inDirectory(path, ends);
  }

  /** Null if none of the conditions holds */
  private target(to: Node, star: string, isRequired: boolean): string | null {
    if (to.kind === K.Str) return to.str.split("*").join(star);
    if (to.kind === K.Null) return "";
    for (const each of to.list) {
      const holds = to.kind === K.Array || ["default", "bun", "node", "node-addons", isRequired ? "require" : "import"].includes(keyOf(each)), got = holds ? this.target(to.kind === K.Array ? each : each.b!, star, isRequired) : null;
      if (got !== null) return got;
    }
    return null;
  }

  private offered(dir: string, all: Node, name: string, isRequired: boolean): string {
    const isTable = all.kind === K.Object && all.list.some(p => keyOf(p).startsWith(".") || keyOf(p).startsWith("#")), entry = isTable ? best(all, name) : null;
    const to = entry !== null ? this.target(entry.b!, starIn(keyOf(entry), name)!, isRequired) : !isTable && name === "." ? this.target(all, "", isRequired) : null;
    if (to === null || to === "") return "";
    if (!to.startsWith("./")) return name.startsWith("#") ? this.inPackages(dir, to, isRequired) : "";
    return isFile(joinPath(dir, to)) ? joinPath(dir, to) : this.asFile(joinPath(dir, to), []);
  }

  private inPackage(dir: string, rest: string, isRequired: boolean): string {
    const all = at(this.data(dir + "/package.json"), "exports");
    if (all === null || all.kind === K.Null) return this.atPath(dir, "." + (rest || "/"), isRequired);
    return this.offered(dir, all, "." + rest, isRequired) || (rest === "/package.json" ? dir + rest : "");
  }

  private inPackages(dir: string, spec: string, isRequired: boolean): string {
    const cut = spec.indexOf("/", spec.startsWith("@") ? spec.indexOf("/") + 1 : 0), name = cut < 0 ? spec : spec.slice(0, cut), rest = spec.slice(name.length), own = this.nearest(dir, ["package.json"]);
    if (textAt(this.data(own), "name") === name && at(this.data(own), "exports") !== null) return this.inPackage(dirname(own), rest, isRequired);
    for (let here = dir; ; here = dirname(here)) {
      const there = here + "/node_modules/" + name, found = existsSync(there + "/.") ? this.inPackage(there, rest, isRequired) : this.asFile(there + rest, endsAt(isRequired ? 3 : 2));
      if (found !== "" || here === "" || here === "/") return found;
    }
  }

  /** The option, and the directory of the file that has it */
  private option(config: string, name: string, depth: int): [Node | null, string] {
    const about = this.data(config), own = at(at(about, "compilerOptions"), name), above = at(about, "extends");
    if (own !== null || above === null || depth > 8) return [own, dirname(config)];
    for (const each of (above.kind === K.Array ? above.list.slice() : [above]).reverse()) {
      const path = each.str.startsWith(".") || each.str.startsWith("/") ? this.asFile(joinPath(dirname(config), each.str), [".json"]) : "", got = this.option(path, name, depth + 1);
      if (path !== "" && got[0] !== null) return got;
    }
    return [null, ""];
  }

  private byConfig(dir: string, spec: string, isRequired: boolean): string {
    const config = dir.includes("/node_modules/") ? "" : this.nearest(dir, ["tsconfig.json", "jsconfig.json"]);
    if (config === "") return "";
    const [paths, there] = this.option(config, "paths", 0), [url, from] = this.option(config, "baseUrl", 0), entry = best(paths, spec);
    const expand = (it: string): string => it.split("${configDir}").join(dirname(config)), base = url === null ? there : joinPath(from, expand(url.str));
    for (const to of entry?.b?.list ?? []) {
      const found = to.str.endsWith(".d.ts") ? "" : this.atPath(base, expand(to.str.split("*").join(starIn(keyOf(entry!), spec)!)), isRequired);
      if (found !== "") return found;
    }
    return url === null ? "" : this.atPath(base, spec, isRequired);
  }

  /** All that a bare name can begin with. Null if that cannot be told. */
  packagesFrom(dir: string): string[] | null {
    const all: string[] = [], config = this.nearest(dir, ["tsconfig.json", "jsconfig.json"]);
    if (config !== "" && ["paths", "baseUrl"].some(name => this.option(config, name, 0)[0] !== null)) return null;
    all.push(textAt(this.data(this.nearest(dir, ["package.json"])), "name"));
    for (let here = dir; all.length < 400; here = dirname(here)) {
      for (const name of namesIn(here + "/node_modules")) all.push(...(name.startsWith("@") ? namesIn(here + "/node_modules/" + name).map(each => name + "/" + each) : [name, name.split(".")[0]]));
      if (here === "" || here === "/") return all;
    }
    return null;
  }

  /** What only the checker reads */
  declarations(from: string, spec: string): string {
    const path = joinPath(dirname(from), spec), stem = path.slice(0, Math.max(path.lastIndexOf("."), 0));
    return spec.startsWith(".") ? ([path + ".d.ts", path.endsWith(".js") || path.endsWith(".ts") ? stem + ".d.ts" : "", path + "/index.d.ts"].find(isFile) ?? "") : "";
  }

  /** Of `compilerOptions` */
  setting(path: string, name: string): string {
    const config = path.includes("/node_modules/") ? "" : this.nearest(dirname(path), ["tsconfig.json", "jsconfig.json"]), it = config === "" ? null : this.option(config, name, 0)[0];
    return it?.kind === K.True ? "true" : it?.kind === K.False ? "false" : (it?.str ?? "");
  }

  /** Empty if there is none */
  find(from: string, spec: string, isRequired: boolean): string {
    const dir = dirname(from);
    if (spec.startsWith(".") || spec.startsWith("/")) return this.atPath(dir, spec, isRequired);
    if (spec === "") return "";
    const own = spec.startsWith("#") ? this.nearest(dir, ["package.json"]) : "", all = at(this.data(own), "imports");
    return this.byConfig(dir, spec, isRequired) || (all !== null ? this.offered(dirname(own), all, spec, isRequired) : this.inPackages(dir, spec, isRequired));
  }
}
