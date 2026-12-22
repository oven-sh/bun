// The projects and command lines that prettier-cli.mjs compares. `files`: path -> text, or `{ link }` for a symbolic link.
// The code is simple on purpose: this is about which files are formatted and with which options.

const ugly = `const a = {b:1,  c:"two"}\nfunction f(x){return [x,\n'y']}\n`;
const wide = `const value = someFunction(argumentNumberOne, argumentNumberTwo, argumentNumberThree, four);\n`;
const pretty = `const a = 1;\n`;

const project = {
  "a.js": ugly,
  "b.js": pretty,
  "src/c.ts": ugly,
  "src/d.tsx": "export const d = <div   className='x'>hi</div>\n",
  "src/e.mjs": ugly,
  "src/f.cjs": ugly,
  "src/deep/er/g.jsx": ugly,
  "src/.hidden/h.js": ugly,
  "src/.dot.js": ugly,
  "src/B.js": ugly,
  "src/a-b.js": ugly,
  "src/a_b.js": ugly,
  "src/a1.js": ugly,
  "src/a.b.js": ugly,
  "lib/style.css": "a {\n  color: red;\n}\n",
  "lib/data.json": '{ "a": 1 }\n',
  "lib/unknown.xyz": "???\n",
  "node_modules/pkg/i.js": ugly,
  "vendor/node_modules/pkg/j.js": ugly,
};

const withConfig = (name, text, more = {}) => ({ "a.js": ugly + wide, "src/b.ts": ugly + wide, [name]: text, ...more });

export const cases = [
  // ───────────── which files ─────────────
  { name: "dot", files: project, args: ["."] },
  { name: "check dot", files: project, args: ["--check", "."] },
  { name: "list dot", files: project, args: ["-l", "."] },
  { name: "one file", files: project, args: ["a.js"] },
  { name: "check one file", files: project, args: ["--check", "a.js"] },
  { name: "check a formatted file", files: project, args: ["--check", "b.js"] },
  { name: "list a formatted file", files: project, args: ["-l", "b.js"] },
  { name: "check two files", files: project, args: ["--check", "src/c.ts", "a.js"] },
  { name: "the same file twice", files: project, args: ["-l", "a.js", "./a.js", "src/../a.js"] },
  { name: "a directory", files: project, args: ["-l", "src"] },
  { name: "a directory with a slash", files: project, args: ["-l", "src/"] },
  { name: "a directory and a file in it", files: project, args: ["-l", "src/c.ts", "src"] },
  { name: "two directories", files: project, args: ["-l", "src/deep", "src"] },
  { name: "glob", files: project, args: ["-l", "src/*.js"] },
  { name: "globstar", files: project, args: ["-l", "**/*.{js,ts}"] },
  { name: "glob braces", files: project, args: ["-l", "src/*.{mjs,cjs}"] },
  { name: "glob that matches nothing", files: project, args: ["-l", "nothing/*.js"] },
  {
    name: "glob that matches nothing, tolerated",
    files: project,
    args: ["-l", "--no-error-on-unmatched-pattern", "nothing/*.js"],
  },
  { name: "a file that does not exist", files: project, args: ["-l", "nothing.js", "a.js"] },
  { name: "negative pattern", files: project, args: ["-l", "src", "!src/deep/**", "!**/*.ts"] },
  { name: "a file excluded by a negative pattern", files: project, args: ["-l", "a.js", "!a.js"] },
  { name: "a directory without supported files", files: { "a/x.xyz": "?" }, args: ["-l", "a"] },
  { name: "node_modules", files: project, args: ["-l", "node_modules/pkg/i.js", "a.js"] },
  { name: "node_modules only", files: project, args: ["-l", "node_modules"] },
  { name: "with-node-modules", files: project, args: ["-l", "--with-node-modules", "."] },
  { name: "an unknown file", files: project, args: ["-l", "lib/unknown.xyz", "a.js"], ignores: ["stderr"] },
  { name: "an unknown file, ignored", files: project, args: ["-l", "-u", "lib/unknown.xyz", "a.js"] },
  { name: "from a subdirectory", files: project, cwd: "src", args: ["-l", "."] },
  { name: "from a subdirectory, the parent", files: project, cwd: "src/deep", args: ["-l", ".."] },
  { name: "a link to a file", files: { ...project, "src/link.js": { link: "../a.js" } }, args: ["-l", "src"] },
  { name: "a link to a file, named", files: { ...project, "link.js": { link: "a.js" } }, args: ["-l", "link.js"] },
  { name: "a link to a directory", files: { ...project, linked: { link: "src" } }, args: ["-l", "."] },
  { name: "write and check", files: project, args: ["--check", "--write", "src"] },
  { name: "write and list", files: project, args: ["-l", "--write", "src"] },
  {
    name: "syntax error",
    files: { "a.js": "const = 1;\n", "b.js": ugly },
    args: ["--check", "."],
    ignores: ["stderr"],
  },
  { name: "syntax error, write", files: { "a.js": "const = 1;\n", "b.js": ugly }, args: ["."] },

  // ───────────── JSON ─────────────
  ...[
    [],
    ["--tab-width", "4"],
    ["--use-tabs"],
    ["--print-width", "20"],
    ["--single-quote", "--quote-props", "consistent"],
    ["--trailing-comma", "none"],
    ["--end-of-line", "crlf"],
  ].map(flags => ({
    name: `json ${flags.join(" ")}`,
    files: {
      "a.json":
        '{"a":1,"b":[1,2,3],"c":{"d":null,"e":[{"f":true}]},\n"long":["aaaaaaaaaaaaaaaaaaaaaaa","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","cccccccccccccccccccccccccccc"]}',
      "b.jsonc": '// comment\n{"a":1, /* c */ "b":[1,2,],}\n',
      "c.json5": "{a:1,'b':\"two\",c:[1,2,],}\n",
      "package.json": '{"name":"x","version":"1.0.0","scripts":{"a":"b"},"files":[]}',
      "package-lock.json": '{"name":"x","lockfileVersion":3,"packages":{}}',
      "tsconfig.json": '{"compilerOptions":{"strict":true,},// c\n"include":["src"]}',
      ".babelrc": '{"presets":[]}',
      "empty.json": "",
      "bad.json": '{"a":}',
    },
    args: [...flags, "."],
  })),

  // ───────────── other languages ─────────────
  {
    name: "css and graphql",
    files: {
      "a.css": "a{color:RED;margin:0 0 0 0}\n@media (max-width:100px){b{c:d}}\n",
      "b.scss": "$a:1px;a{b{c:$a}}\n",
      "c.less": "@a:1px;a{b{c:@a}}\n",
      "d.graphql": "query Q($a:Int){b(c:$a){d e}}\n",
      "e.gql": "type A{b:Int!}\n",
    },
    args: ["."],
  },
  {
    name: "types in JavaScript",
    files: {
      "a.js": "const x: number = 0;\n",
      "b.js": "interface A {}\n",
      "c.mjs": "a as T;\n",
      "d.ts": "const x:number = 0\n",
      "e.js": "// @flow\nconst x:number = 0\n",
    },
    args: ["."],
    ignores: ["stderr"],
  },
  {
    name: "types in JavaScript, with a parser that takes them",
    files: { "a.js": "const x:number = 0\n" },
    args: ["--parser", "babel-ts", "a.js"],
  },
  { name: "the parser option", files: { "a.txt": '{"a":1}', "b.js": ugly }, args: ["--parser", "json", "a.txt"] },

  // ───────────── ignoring ─────────────
  { name: "prettierignore", files: { ...project, ".prettierignore": "src/deep\n*.mjs\n/a.js\n" }, args: ["-l", "."] },
  {
    name: "prettierignore, the file is named",
    files: { ...project, ".prettierignore": "a.js\n" },
    args: ["-l", "a.js", "src/c.ts"],
  },
  {
    name: "prettierignore negation",
    files: { ...project, ".prettierignore": "src/*\n!src/c.ts\n" },
    args: ["-l", "."],
  },
  { name: "gitignore", files: { ...project, ".gitignore": "src/deep/\n*.cjs\n" }, args: ["-l", "."] },
  {
    name: "gitignore and prettierignore",
    files: { ...project, ".gitignore": "a.js\n", ".prettierignore": "!a.js\nsrc\n" },
    args: ["-l", "."],
  },
  { name: "nested gitignore is not read", files: { ...project, "src/.gitignore": "c.ts\n" }, args: ["-l", "."] },
  {
    name: "ignore files of the working directory only",
    files: { ...project, ".prettierignore": "c.ts\n" },
    cwd: "src",
    args: ["-l", "."],
  },
  {
    name: "ignore-path",
    files: { ...project, ".prettierignore": "a.js\n", "other.ignore": "src\n" },
    args: ["-l", "--ignore-path", "other.ignore", "."],
  },
  {
    name: "ignore-path twice",
    files: { ...project, "one.ignore": "a.js\n", "two.ignore": "src\n" },
    args: ["-l", "--ignore-path", "one.ignore", "--ignore-path", "two.ignore", "."],
  },
  {
    name: "ignore-path in a directory",
    files: { ...project, "src/x.ignore": "c.ts\n" },
    args: ["-l", "--ignore-path", "src/x.ignore", "."],
  },

  // ───────────── configuration ─────────────
  { name: ".prettierrc json", files: withConfig(".prettierrc", `{ "semi": false, "singleQuote": true }`), args: ["."] },
  {
    name: ".prettierrc yaml",
    files: withConfig(".prettierrc", `semi: false\nsingleQuote: true\nprintWidth: 40\n`),
    args: ["."],
  },
  {
    name: ".prettierrc.json",
    files: withConfig(".prettierrc.json", `{ "tabWidth": 4, "trailingComma": "none", "printWidth": 40 }`),
    args: ["."],
  },
  { name: ".prettierrc.yaml", files: withConfig(".prettierrc.yaml", `useTabs: true\nprintWidth: 40\n`), args: ["."] },
  { name: ".prettierrc.yml", files: withConfig(".prettierrc.yml", `bracketSpacing: false\n`), args: ["."] },
  {
    name: ".prettierrc.json5",
    files: withConfig(".prettierrc.json5", `{ semi: false, /* c */ quoteProps: 'consistent', }`),
    args: ["."],
  },
  { name: ".prettierrc.toml", files: withConfig(".prettierrc.toml", `semi = false\nprintWidth = 40\n`), args: ["."] },
  {
    name: ".prettierrc json with tabs",
    files: withConfig(
      ".prettierrc",
      `{\n\t"semi": false,\n\t"overrides": [\n\t\t{ "files": "*.ts", "options": { "singleQuote": true } }\n\t]\n}\n`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc yaml with a byte order mark",
    files: withConfig(".prettierrc", `\ufeffsemi: false\n`),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc yaml, overrides and an alias",
    files: withConfig(
      ".prettierrc",
      `semi: false\nx: &x\n  singleQuote: true\noverrides:\n  - files: "*.ts"\n    options: *x\n  - files: [a.js]\n    options: { printWidth: 40 }\n`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc yaml, a flow mapping",
    files: withConfig(".prettierrc", `{ semi: false, 'singleQuote': true }\n`),
    args: ["a.js", "src"],
  },
  { name: ".prettierrc is empty", files: withConfig(".prettierrc", ``), args: ["a.js", "src"] },
  {
    name: ".prettierrc has nothing but a comment",
    files: withConfig(".prettierrc", `# semi: false\n`),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc is not YAML",
    files: withConfig(".prettierrc", `semi: [\n`),
    args: ["-l", "a.js", "src"],
    ignores: ["stderr"],
  },
  {
    name: ".prettierrc is a number",
    files: withConfig(".prettierrc", `1\n`),
    args: ["-l", "a.js", "src"],
    ignores: ["stderr"],
  },
  {
    name: ".prettierrc names a file",
    files: withConfig(".prettierrc", `./shared.json\n`, { "shared.json": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc.yaml is not YAML",
    files: withConfig(".prettierrc.yaml", `a: b: c\n`),
    args: ["-l", "a.js", "src"],
    ignores: ["stderr"],
  },
  {
    name: ".prettierrc.json5 is not JSON5",
    files: withConfig(".prettierrc.json5", `{ semi: }`),
    args: ["-l", "a.js", "src"],
    ignores: ["stderr"],
  },
  {
    name: ".prettierrc.toml, overrides",
    files: withConfig(
      ".prettierrc.toml",
      `semi = false\n\n[[overrides]]\nfiles = "*.ts"\n\n[overrides.options]\nsingleQuote = true\n`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc.toml is not TOML",
    files: withConfig(".prettierrc.toml", `semi = \n`),
    args: ["-l", "a.js", "src"],
    ignores: ["stderr"],
  },
  {
    name: "package.yaml",
    files: withConfig("package.yaml", `name: x\nprettier:\n  semi: false\n`),
    args: ["a.js", "src"],
  },
  {
    name: "package.yaml without prettier, .prettierrc",
    files: withConfig("package.yaml", `name: x\n`, { ".prettierrc": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: "package.yaml is not YAML, .prettierrc",
    files: withConfig("package.yaml", `name: [\n`, { ".prettierrc": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: "package.yaml names a file",
    files: withConfig("package.yaml", `prettier: ./shared.json\n`, { "shared.json": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: "package.yaml wins over .prettierrc",
    files: withConfig("package.yaml", `prettier: { singleQuote: true }\n`, { ".prettierrc": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc.js",
    files: withConfig(".prettierrc.js", `module.exports = { semi: false };`),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc.mjs",
    files: withConfig(".prettierrc.mjs", `export default { singleQuote: true };`),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc.cjs",
    files: withConfig(".prettierrc.cjs", `module.exports = { singleQuote: true };`),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc.ts",
    files: withConfig(".prettierrc.ts", `const semi: boolean = false;\nexport default { semi };`),
    args: ["a.js", "src"],
  },
  {
    name: "prettier.config.js",
    files: withConfig("prettier.config.js", `module.exports = { arrowParens: "avoid", printWidth: 40 };`),
    args: ["a.js", "src"],
  },
  {
    name: "prettier.config.mjs",
    files: withConfig("prettier.config.mjs", `export default { printWidth: 40 };`),
    args: ["a.js", "src"],
  },
  {
    name: "package.json",
    files: withConfig("package.json", `{ "name": "x", "prettier": { "semi": false } }`),
    args: ["a.js", "src"],
  },
  {
    name: "package.json without prettier, .prettierrc",
    files: withConfig("package.json", `{ "name": "x" }`, { ".prettierrc": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: "package.json wins over .prettierrc",
    files: withConfig("package.json", `{ "prettier": { "singleQuote": true } }`, { ".prettierrc": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: "package.json names a file",
    files: withConfig("package.json", `{ "prettier": "./shared.json" }`, { "shared.json": `{"semi": false}` }),
    args: ["a.js", "src"],
  },
  {
    name: ".prettierrc wins over .prettierrc.json",
    files: withConfig(".prettierrc", `{"semi": false}`, { ".prettierrc.json": `{"singleQuote": true}` }),
    args: ["a.js", "src"],
  },
  {
    name: "the nearest configuration",
    files: withConfig(".prettierrc", `{"semi": false}`, { "src/.prettierrc": `{"singleQuote": true}` }),
    args: ["a.js", "src"],
  },
  {
    name: "a package.json without prettier in between",
    files: withConfig(".prettierrc", `{"semi": false}`, { "src/package.json": `{"name": "p"}` }),
    args: ["a.js", "src"],
  },
  {
    name: "configuration above the working directory",
    files: withConfig(".prettierrc", `{"semi": false}`),
    cwd: "src",
    args: ["."],
  },
  {
    name: "overrides",
    files: withConfig(
      ".prettierrc",
      `{"semi": false, "overrides": [{"files": "*.ts", "options": {"semi": true, "singleQuote": true}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "overrides with a path",
    files: withConfig(
      ".prettierrc",
      `{"overrides": [{"files": ["src/**/*.ts", "nothing/*"], "options": {"semi": false}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "overrides excludeFiles",
    files: withConfig(
      ".prettierrc",
      `{"overrides": [{"files": "*.{js,ts}", "excludeFiles": "b.ts", "options": {"semi": false}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "overrides excludeFiles with a path",
    files: withConfig(
      ".prettierrc",
      `{"overrides": [{"files": "*.{js,ts}", "excludeFiles": "src/*.ts", "options": {"semi": false}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "overrides with a path, excludeFiles without",
    files: withConfig(
      ".prettierrc",
      `{"overrides": [{"files": "src/*.ts", "excludeFiles": "b.ts", "options": {"semi": false}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "overrides in order",
    files: withConfig(
      ".prettierrc",
      `{"overrides": [{"files": "*.ts", "options": {"semi": false}}, {"files": "b.*", "options": {"semi": true, "tabWidth": 8}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "overrides of a nested configuration",
    files: withConfig(
      "src/.prettierrc",
      `{"overrides": [{"files": "b.ts", "options": {"semi": false}}, {"files": "src/b.ts", "options": {"singleQuote": true}}]}`,
    ),
    args: ["a.js", "src"],
  },
  {
    name: "--config",
    files: withConfig(".prettierrc", `{"semi": false}`, { "other.json": `{"singleQuote": true}` }),
    args: ["--config", "other.json", "a.js", "src"],
  },
  {
    name: "--config with overrides",
    files: withConfig("configs/other.json", `{"overrides": [{"files": "../src/*.ts", "options": {"semi": false}}]}`),
    args: ["--config", "configs/other.json", "a.js", "src"],
  },
  {
    name: "--no-config",
    files: withConfig(".prettierrc", `{"semi": false}`, { ".editorconfig": "[*]\nindent_size = 8\n" }),
    args: ["--no-config", "a.js", "src"],
  },
  {
    name: "flags override the file",
    files: withConfig(".prettierrc", `{"semi": false, "singleQuote": true}`),
    args: ["--semi", "--tab-width", "4", "a.js", "src"],
  },
  {
    name: "file-override",
    files: withConfig(".prettierrc", `{"semi": false}`),
    args: ["--config-precedence", "file-override", "--semi", "--single-quote", "a.js", "src"],
  },
  {
    name: "prefer-file",
    files: withConfig("src/.prettierrc", `{"semi": false}`),
    args: ["--config-precedence", "prefer-file", "--single-quote", "a.js", "src"],
  },
  {
    name: "find-config-path",
    files: withConfig(".prettierrc", `{}`, { "src/.prettierrc.json": `{}` }),
    args: ["--find-config-path", "src/b.ts"],
  },
  {
    name: "find-config-path above",
    files: withConfig(".prettierrc", `{}`),
    args: ["--find-config-path", "src/deep/nothing.ts"],
  },
  {
    name: "options for other languages",
    files: withConfig(
      ".prettierrc",
      `{"proseWrap": "always", "htmlWhitespaceSensitivity": "ignore", "semi": false, "$schema": "x"}`,
    ),
    args: ["a.js", "src"],
  },

  // ───────────── flags ─────────────
  ...[
    ["--print-width", "40"],
    ["--print-width=40"],
    ["--tab-width", "4"],
    ["--use-tabs"],
    ["--no-semi"],
    ["--single-quote"],
    ["--jsx-single-quote"],
    ["--quote-props", "consistent"],
    ["--trailing-comma", "none"],
    ["--trailing-comma", "es5"],
    ["--no-bracket-spacing"],
    ["--bracket-same-line"],
    ["--arrow-parens", "avoid"],
    ["--object-wrap", "collapse"],
    ["--single-attribute-per-line"],
    ["--end-of-line", "crlf"],
  ].map(flags => ({
    name: `flag ${flags.join(" ")}`,
    files: {
      "a.jsx": `const a = {b:1,\n 'c-d':"two"}\nconst f = x => [x,\n'y', someFunction(argumentNumberOne, argumentNumberTwo, argumentNumberThree)]\nconst e = <div className="aaaaaaaaaaaaaaaaaaaaaaaaa" id="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" title="ccccccccccccc">x</div>\n`,
    },
    args: [...flags, "a.jsx"],
  })),

  // ───────────── pragmas ─────────────
  ...[["--require-pragma"], ["--check-ignore-pragma"]].map(flags => ({
    name: `pragmas ${flags[0]}`,
    files: {
      "none.js": ugly,
      "format.js": `/** @format */\n${ugly}`,
      "prettier.js": `/**\n * Text.\n *\n * @prettier\n */\n${ugly}`,
      "plain-comment.js": `/* @format */\n${ugly}`,
      "line-comment.js": `// @format\n${ugly}`,
      "not-first.js": `const z = 1;\n/** @format */\n${ugly}`,
      "in-text.js": `/** see @format */\n${ugly}`,
      "longer.js": `/** @formatted */\n${ugly}`,
      "with-value.js": `/** @format yes */\n${ugly}`,
      "shebang.js": `#!/usr/bin/env node\n/** @format */\n${ugly}`,
      "blank-lines.js": `\n\n  /** @format */\n${ugly}`,
      "noformat.js": `/** @noformat */\n${ugly}`,
      "noprettier.js": `/**\n * @noprettier\n */\n${ugly}`,
    },
    args: ["-l", ...flags, "."],
  })),
  {
    name: "requirePragma in the configuration",
    files: withConfig(".prettierrc", `{"requirePragma": true}`, { "c.js": `/** @format */\n${ugly}` }),
    args: ["-l", "."],
  },

  // ───────────── .editorconfig ─────────────
  {
    name: "editorconfig",
    files: withConfig(
      ".editorconfig",
      "root = true\n[*]\nindent_style = tab\nmax_line_length = 40\nend_of_line = crlf\n",
    ),
    args: ["."],
  },
  {
    name: "editorconfig indent_size",
    files: withConfig(".editorconfig", "[*]\nindent_style = space\nindent_size = 4\n"),
    args: ["."],
  },
  { name: "editorconfig tab_width", files: withConfig(".editorconfig", "[*]\ntab_width = 8\n"), args: ["."] },
  {
    name: "editorconfig indent_size tab",
    files: withConfig(".editorconfig", "[*]\nindent_size = tab\ntab_width = 3\n"),
    args: ["."],
  },
  {
    name: "editorconfig sections",
    files: withConfig(
      ".editorconfig",
      "[*.js]\nindent_size = 4\n[*.ts]\nindent_size = 8\n[src/**]\nmax_line_length = 40\n",
    ),
    args: ["."],
  },
  {
    name: "editorconfig braces",
    files: withConfig(".editorconfig", "[*.{js,ts}]\nindent_size = 4\n[{a,x}.js]\nindent_size = 6\n"),
    args: ["."],
  },
  {
    name: "editorconfig max_line_length off",
    files: withConfig(".editorconfig", "[*]\nmax_line_length = off\n"),
    args: ["."],
  },
  { name: "editorconfig quote_type", files: withConfig(".editorconfig", "[*]\nquote_type = single\n"), args: ["."] },
  {
    name: "editorconfig comments and case",
    files: withConfig(".editorconfig", "# c\n; c\nROOT = TRUE\n[*]\nIndent_Size = 4\nindent_style = SPACE\n"),
    args: ["."],
  },
  {
    name: "editorconfig nested",
    files: withConfig(".editorconfig", "[*]\nindent_size = 4\nmax_line_length = 40\n", {
      "src/.editorconfig": "[*]\nindent_size = 8\n",
    }),
    args: ["."],
  },
  {
    name: "editorconfig nested root",
    files: withConfig(".editorconfig", "[*]\nindent_size = 4\nmax_line_length = 40\n", {
      "src/.editorconfig": "root = true\n[*]\nindent_size = 8\n",
    }),
    args: ["."],
  },
  {
    name: "editorconfig stops at the repository",
    files: withConfig(".editorconfig", "[*]\nindent_size = 8\n", { "src/.git/HEAD": "x" }),
    args: ["."],
  },
  {
    name: "editorconfig unset",
    files: withConfig(".editorconfig", "[*]\nindent_size = 8\n", { "src/.editorconfig": "[*]\nindent_size = unset\n" }),
    args: ["."],
  },
  {
    name: "editorconfig and .prettierrc",
    files: withConfig(".editorconfig", "[*]\nindent_size = 8\nmax_line_length = 40\n", {
      ".prettierrc": `{"tabWidth": 3}`,
    }),
    args: ["."],
  },
  {
    name: "no-editorconfig",
    files: withConfig(".editorconfig", "[*]\nindent_size = 8\n"),
    args: ["--no-editorconfig", "."],
  },

  // ───────────── stdin ─────────────
  { name: "stdin", files: project, args: ["--stdin-filepath", "x.js"], stdin: ugly },
  { name: "stdin ts", files: project, args: ["--stdin-filepath=src/x.ts"], stdin: "const a:number=1" },
  {
    name: "stdin with a configuration",
    files: withConfig("src/.prettierrc", `{"semi": false}`),
    args: ["--stdin-filepath", "src/x.ts"],
    stdin: ugly,
  },
  {
    name: "stdin ignored",
    files: { ...project, ".prettierignore": "x.js\n" },
    args: ["--stdin-filepath", "x.js"],
    stdin: ugly,
  },
  { name: "stdin check", files: project, args: ["--check", "--stdin-filepath", "x.js"], stdin: ugly },
  { name: "stdin list, formatted", files: project, args: ["-l", "--stdin-filepath", "x.js"], stdin: pretty },
  {
    name: "stdin syntax error",
    files: project,
    args: ["--stdin-filepath", "x.js"],
    stdin: "const = 1",
    ignores: ["stderr"],
  },
];
