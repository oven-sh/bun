"use strict";
// `Bun.openInEditor`, from runtime/cli/open.rs
const { member } = require("internal/declared");
const { basename } = require("internal/paths");

const BINARIES = { __proto__: null, sublime: "subl", vscode: "code", textmate: "mate", neovim: "nvim", vi: "vim" };
for (const name of ["subl", "code", "mate", "atom", "idea", "webstorm", "nvim", "vim", "emacs"]) BINARIES[name] = name;
const PREFERRED = ["code", "subl", "atom", "nvim", "webstorm", "idea", "mate", "vim"];

const byName = name => BINARIES[basename(name).split(" ")[0]];
/** `editor` is undefined until one has been looked for, and null if there is none. */
let chosen = { name: "", editor: undefined, path: "" };

function detect(name) {
  if (name.startsWith("/")) return { name, editor: byName(name) ?? "", path: name };
  const [EDITOR, VISUAL, PATH] = ["EDITOR", "VISUAL", "PATH"].map(binding.variableAtFirst);
  for (const editor of [byName(name), byName(EDITOR ?? "") ?? byName(VISUAL ?? ""), ...PREFERRED]) {
    const path = editor && PATH !== undefined && binding.which(editor, { PATH });
    if (path) return { name, editor, path };
  }
  return { name, editor: null, path: "" };
}

function commandFor({ editor, path }, file, line, column) {
  const ahead = ["vim", "emacs", "nvim"].includes(editor) ? ["xdg-open", path, path] : [path];
  const place = line && column && editor !== "idea" && editor !== "webstorm" ? `${line}:${column}` : line;
  if (!line) return [...ahead, file];
  if (editor === "mate") return [path, "--line", place, file];
  if (editor === "code") return [path, "--goto", `${file}:${place}`];
  return [...ahead, ["subl", "atom", "webstorm", "idea"].includes(editor) ? `${file}:${place}` : file];
}

module.exports = function openInEditor(path, options) {
  path = `${path ?? ""}`;
  const [name, line, column] = ["editor", "line", "column"].map(key => `${member(options, key) ?? ""}`);
  if (name !== "" && name !== chosen.name) {
    const found = detect(name);
    if (found.editor === null) throw new Error(`Could not find editor "${name}"`);
    chosen = found;
  }
  if (chosen.editor === undefined) chosen = detect("");
  if (chosen.editor === null) throw new Error("Failed to auto-detect editor");
  if (path === "") throw new Error("No file path specified");
  const cmd = commandFor(chosen, path, line, column);
  if (cmd.at(-1).length > 5120) throw new Error("Failed to open the editor: WriteFailed");
  try {
    require("internal/spawn").spawn({ cmd, stdio: ["inherit", "inherit", "inherit"] }).unref();
  } catch {}
};
Object.defineProperty(module.exports, "length", { __proto__: null, value: 0 });
