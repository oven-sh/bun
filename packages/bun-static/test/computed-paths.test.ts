import { expect, test } from "bun:test";
import { tempDir } from "../../../test/harness";
import { flatten } from "../src/bundle";
import { hasTier } from "./tier";

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "the build names the manifests of other projects, without the %s",
  async without => {
    using cwd = tempDir("bun-static-paths", {
      ...Object.fromEntries(
        ["app", "app/plugins/a", "billing", "confirmed", "spelled/out"].map(name => [`${name}/package.json`, "{}"]),
      ),
      "app/src/main.js": `import { readFileSync } from "node:fs";
      readFileSync(import.meta.dir + "/../../" + process.argv[2] + "/package.json");
      readFileSync(import.meta.dir + "/../plugins/" + process.argv[2] + "/package.json");
      readFileSync(import.meta.dir + "/../../spelled/out/package.json");`,
    });
    const options = { script: "main.js", without: [without], assets: [`${cwd}/confirmed/package.json`] };
    const { warnings } = await flatten(`${cwd}/app/src/main.js`, true, options, {});
    expect(warnings).toEqual([expect.stringContaining('/billing/package.json" is outside the project')]);
  },
);

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "a computed name only matches a dotfile of a package if it spells the dot, without the %s",
  async without => {
    const names = {
      "fine-dirname": "__dirname + name",
      "fine-dot": '"." + name',
      "fine-ending": '__dirname + name + ".json"',
      "fine-slash": '__dirname + "/" + name',
      "known": '__dirname + (name ? "/.settings.json" : "/package.json")',
      "relative": '"./." + name + ".json"',
      "split": '"./" + `.${name}.json`',
      "template": "`${__dirname}/.${name}.json`",
    };
    const files: Record<string, string> = { "main.js": "" };
    for (const [name, argument] of Object.entries(names)) {
      files["main.js"] += `console.log(require("${name}")(process.argv[2]));`;
      files[`node_modules/${name}/package.json`] = "{}";
      files[`node_modules/${name}/index.js`] = `module.exports = name => require(${argument});`;
      files[`node_modules/${name}/.settings.json`] = `["hidden in ${name}"]`;
    }
    using cwd = tempDir("bun-static-paths", files);
    const { source, warnings } = await flatten(`${cwd}/main.js`, true, { script: "main.js", without: [without] }, {});
    expect(source.match(/(?<=hidden in )[\w-]+/g)?.sort()).toEqual(["known", "relative", "split", "template"]);
    expect(warnings).toEqual(
      ["relative", "split", "template"].map(name =>
        expect.stringContaining(`/${name}/.settings.json" is in the executable`),
      ),
    );
  },
);

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "the build names the data files that keep their comments, without the %s",
  async without => {
    const files = {
      "a.json5": "{ a: 1 /* comment */ }",
      "a.jsonc": '{ "a": "http://a" } // comment',
      "a.toml": 'a = "#"# comment',
      "a.yaml": "a: it's # it's a comment",
      "fine-confirmed.yaml": "a: 1 # comment",
      "fine.json": '["#", "//"]',
      "fine.jsonc": '{ "a": "http://a/*" }',
      "fine.toml": 'a = " # text"',
      "fine.yaml": 'a: "#fff"\nb: a#b\nc: |\n  # text\n',
    };
    const name = Object.keys(files).reduce(
      (rest, name, n) => `process.argv[${n}] ? "${name}" : ${rest}`,
      '"fine.json"',
    );
    using cwd = tempDir("bun-static-paths", {
      settings: files,
      "spelled.yaml": "a: 1 # comment",
      "main.js": `import { readFileSync } from "node:fs"; import spelled from "./spelled.yaml";
        const path = import.meta.dir + "/settings/" + (${name});
        console.log(spelled, await import(path), readFileSync(path));`,
    });
    const options = { script: "main.js", without: [without], assets: [`${cwd}/settings/fine-confirmed.yaml`] };
    const { warnings } = await flatten(`${cwd}/main.js`, true, options, {});
    expect(warnings).toEqual(
      ["json5", "jsonc", "toml", "yaml"].map(end => expect.stringMatching(`^the comments of ".*/a.${end}" may be`)),
    );
  },
);
