// The lint of the rule "decide by binding and by flow, never by text". It finds, in the front end's Rust, each line that compares the text
// of a name of the program with a literal: an identifier, a property, a module specifier, any string out of the syntax tree or the IR.
// `name == "eval"` says yes to a local that somebody called eval, and no to `const e = eval`. The question to ask is about a thing: this binding, this object, this cell.
//
// It reads tokens and knows no types, so it goes by what the compared expression is called:
// - A literal is a string or a character, but not the empty string, or a constant of the same file that holds one.
// - A constant that stands for a text is that text: `known::eval`, a list of such. `name == known::eval` asks what `name == "eval"` asks.
//   All but `keysOfLanguage`, which the language reads off whatever object it is handed, and `namesOfBinder`, which no program can write.
// - An expression is the text of a name where one of its words has a part out of `partsOfNames`, reads the table of strings, or was set from such an expression in the same block.
// - What stands in `Ident(..)` or `Name(..)` is held against a name, whatever the other side is called.
// - The id of a thing (BuiltinId, RuntimeModule, SymbolId, the key of one cell held against the key of another) has no literal beside it. Comparing those is what the rule asks for, and is never reported.
// - A finding is reported on the line of the literal: for `match`, on the line of each arm that has one.
// It cannot see whether a thing stands in front of a name. Where one does, an entry of `allowed` names the file, the names and the thing.
// A lint that finds nothing proves nothing: names-compared-as-text-control.txt has every pattern once.
//
//   bun test/aot/compiler/names-compared-as-text.ts [folder..]    each finding: file:line and the line. A folder stands in place of src/aot/, one of `load` for itself
//   bun test/aot/compiler/names-compared-as-text.ts --allowed     what each entry of `allowed` covers today
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** `load`: folders outside src/aot, each under the path that `allowed` writes for it: `{ "src/sema/fold/": "/checkout/src/sema/fold" }`. */
export type Roots = { frontEnd?: string; load?: Record<string, string> };

export class Finding {
  constructor(
    readonly file: string,
    readonly line: number,
    readonly text: string,
    readonly pattern: string,
    readonly subject: string,
  ) {}
  toString() {
    return `${this.file}:${this.line}: ${this.text}`;
  }
}

const repository = resolve(import.meta.dir, "../../..");

export const rootsOfThisCheckout: Roots = {
  frontEnd: join(repository, "src", "aot"),
  // Which files a build takes in, what it folds and what it asks the checker is decided outside src/aot.
  load: Object.fromEntries(
    ["src/sema/file_analysis", "src/sema/import_sites", "src/sema/fold", "src/sema/check/aot", "src/bundler/aot"].map(
      folder => [`${folder}/`, join(repository, folder)],
    ),
  ),
};

/**
 * Where text may be compared with a literal. With `lines`, only such lines of the file are allowed.
 * "A name is compared in two places only, and both have a thing in front of the name": an entry for such a place says which thing.
 */
export const allowed: { paths: RegExp; lines?: RegExp; reason: string }[] = [
  { paths: /(^|\/)generated\.rs$/, reason: "holds nothing but the include of generated tables" },
  {
    paths: /^src\/aot\/builtins\/table(\.rs$|\/)/,
    reason: "the table of built-ins: the one place where the text of a name, a module or a directive becomes an id",
  },
  {
    paths: /^src\/aot\/builtins\/resolve\/mentions\.rs$/,
    lines: /EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT\.contains\(&text\)/,
    reason:
      "the kind of an event is a text that the program hands over, no name: in front of it stands the built-in that adds a listener to the global object",
  },
  {
    paths: /^src\/aot\/builtins\/resolve\/written_members\.rs$/,
    lines: /known::(contexts|instances|mock\w*|withImplementation)\b/,
    reason:
      "the members through which a spy shows its receiver: asked only in a test file that spies on a built-in object, and all they do is expose that object. A function of the program with such a name changes no answer",
  },
  {
    paths: /^src\/aot\/ir\/name_class\.rs$/,
    reason:
      "the class of a name (an index, a number as JavaScript prints it, a word that the schema lists) is read off its text once",
  },
  {
    paths: /^src\/aot\/lower\/function\/original_asked_for\.rs$/,
    reason:
      "what `bun test` finds by searching the printed text of a mock's factory for three words is said at the build: the words are that search's own",
  },
  {
    paths: /^src\/aot\/options\.rs$/,
    reason: "option words are the build's own, not the program's",
  },
  {
    paths: /^src\/aot\/load\/import_functions\.rs$/,
    reason:
      "the text of a constant string that the program evaluates is code, and is read as code. `Function` and `eval` are asked for only in a file that declares neither",
  },
  {
    paths: /^src\/aot\/load\/known_evaluations(\.rs$|\/)/,
    reason:
      "a guess at the string that an eval is handed, made before any name is bound: a wrong guess is a string that never arrives. The program compares the string that arrives with the guess, and the function that it calls with the built-in `eval`",
  },
  {
    paths: /^src\/aot\/lower\/commonjs\/path_comparisons\.rs$/,
    lines: /^(?:\| )?b"\w+"$/,
    reason:
      "asked only of a value made of the file's own `__filename` or `__dirname`, and it only chooses the equalities that also compare the file's other path. A function of the program with such a name changes no answer: whole paths are compared",
  },
  {
    paths: /^src\/(?:aot\/compile\/bind_stage|sema\/import_sites\/call_sites)\.rs$/,
    lines: /\.ends_with\(b"(?:\.wasm|package\.json)"\)/,
    reason:
      "whether a string ends as the name of a WebAssembly file or of a package.json does is a question about a path",
  },
  {
    paths: /^src\/aot\/load\/test_runner_names\.rs$/,
    reason: "a name that begins with % is the build's own: no program can write one",
  },
  {
    paths: /^src\/aot\/(load\/(hoisted_mocks|react_compiler\/module_items)|lower\/quoted_source)\.rs$/,
    lines: /\.strip_prefix\(NAME_PREFIX\)|\.starts_with\((?:b"%"|NAMESPACE_PREFIX)/,
    reason: "an identifier that begins with % is the build's own too: what is asked is who made the variable",
  },
  {
    paths: /^src\/aot\/lower\/function\/text_read_back\.rs$/,
    reason:
      "a check of the compiler on itself: it holds the words of a kept text that it reads back against the tree's, and nothing is compiled by what it finds",
  },
  {
    paths:
      /^src\/aot\/load\/(contents\/(entry_points|load_names|worker_entries)|data_modules|disk_delegation|externals|host|loaders|manual_mocks|module_paths|plugin_modules|project|runtime_\w+|source_provider|sources)(\.rs$|\/)|^src\/aot\/compile\/(load_stage|paths)\.rs$|^src\/aot\/(load\/contents|module_keys|modules\/requests)\.rs$/,
    reason: "Load: what a file extension or a module specifier loads is a question about a path",
  },
  {
    paths: /^src\/aot\/(compile\/program_reach|modules\/spelled_files)\.rs$/,
    lines: /b"(?:\.{0,2}\/|\/index)"|b'@'/,
    reason:
      "a string of the program that begins like a relative path may spell a file that the program loads, and the path of a file tells its package and whether it is the index of its folder",
  },
  {
    paths: /^src\/aot\/lower\/module\/loads\.rs$/,
    lines: /\.strip_prefix\(b"(?:\.|\/\.\.)"\)/,
    reason:
      'the path that the build has made of `path.join(__dirname, "..", "a.js")` begins with its steps up: they are pieces of a path, and a path is bound to nothing',
  },
  {
    paths: /^src\/aot\/lower\/module\/loads\.rs$/,
    lines: /match bytes\.ends_with\(b"\/"\)/,
    reason:
      "whether the base that is written for createRequire() ends as a folder: the last byte of a path, and a path is bound to nothing",
  },
  {
    paths: /^src\/aot\/compile\/summary\.rs$/,
    lines: /_ if path\.ends_with\(b"\/"\) =>/,
    reason:
      "whether the base that is written for createRequire() ends as a folder: the last byte of a path, and a path is bound to nothing",
  },
  {
    paths: /^src\/aot\/lower\/module\/loads\.rs$/,
    lines: /!name\.starts_with\(b"node:"\)/,
    reason:
      "the scheme in the name of a built-in module, which the table of built-ins has found by then: how a transpiler prints that name is a question about a path",
  },
  {
    paths: /^src\/aot\/compile\/removable\.rs$/,
    lines: /== b"u";/,
    reason:
      '`typeof a < "u"`, as minifiers write `typeof a !== "undefined"`: the value of a string that the answer of `typeof` is compared with. A value is no name',
  },
  {
    paths: /^src\/aot\/lower\/jsx\/element\.rs$/,
    lines: /let \[quote @ \(b'"' \| b'\\''\)/,
    reason:
      "the first word of a JSX pragma that stands in quotes is a string, as Bun's transpiler prints it: no name begins with a quote",
  },
  {
    paths: /^src\/aot\/(compile\/)?module_list\.rs$/,
    reason: "the list of modules writes the specifier of a built-in module as the bundler writes it",
  },
  {
    paths: /^src\/aot\/(report|diagnostics|package_diagnostics)(\.rs$|\/)|^src\/aot\/diagnostic_codes\.rs$/,
    reason: "the wording of diagnostics",
  },
  {
    paths: /^src\/sema\/(import_sites|fold)\//,
    lines: /\bspecifier\b|^b"(?:fs|fs\/promises|bun)"(?: \| b"node:fs(?:\/promises)?")? => Holder::/,
    reason:
      "the specifier in the record of an import, or in a `require` that the binder has answered for: which module it names is a question about a path",
  },
  {
    paths: /^src\/sema\/import_sites\/(alternatives|call_sites|changed_files|named_paths)\.rs$/,
    lines: /b"(?:\.{1,2}\/?|\/)"/,
    reason:
      "the name that a loader, a resolver or the file system is handed is a path, and its steps are bound to nothing",
  },
  {
    paths:
      /^src\/sema\/(import_sites\/(alternatives|call_sites|made_requires)|fold\/(folder_fields|folder_names|known_to_bun_run|removed_by_bun_run|string_affixes))\.rs$/,
    lines:
      /known::(?:require|module|exports|arguments|resolve|getBuiltinModule|process|Module|call|apply|url|href|path|main|hot|join|meta_\w+)\b|b"(?:_?cache|sep|cwd|posix|normalize|dirname|format|parse|dir|base|platform|arch|fileURLToPath|pathToFileURL|realpathSync|native|relative|from|raw|bind|split|slice|push)"/,
    reason:
      "a member behind a thing: of `import.meta`, which is syntax; of `require`, `module` and `process`, where the binder has said that the object is the module's own parameter or the global; of what node:module, node:path, node:url, node:os, node:process and node:fs export, found by the record of the import",
  },
  {
    paths: /^src\/sema\/(import_sites\/alternatives|fold\/folder_calls)\.rs$/,
    lines:
      /known::charCodeAt\b|b"(?:forEach|map|filter|find|findLast|findIndex|findLastIndex|some|every|includes|indexOf|lastIndexOf|has|add|size|keys|values|entries|getOwnPropertyNames|ownKeys|defineProperty|defineProperties|assign|seal|preventExtensions|setPrototypeOf|set|deleteProperty|mainModule|join|href|pathname|length|default|toString|valueOf|toJSON|trim|trimStart|trimEnd|toLowerCase|toUpperCase|concat|replace|replaceAll|slice|substring)"|known::(?:join|push|parse|search|hash)\b/,
    reason:
      "a member behind a value: whoever follows a text has the list, the Set that `new Set(..)` of the free name made, the text, the URL, the object literal or the global `Object` or `Reflect` in hand where it reads the name of the member, and built-ins are frozen",
  },
  {
    paths: /^src\/sema\/import_sites\/alternatives\/execution\.rs$/,
    lines: /known::env\b|b"(?:dirname|assign)"/,
    reason:
      "a member behind a thing: of `process`, of what node:path exports, found by the record of the import, and of the free name `Object`",
  },
  {
    paths: /^src\/sema\/import_sites\/alternatives\.rs$/,
    lines:
      /^(?:\| )?b"(?:__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__|__proto__|constructor|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString)"$/,
    reason:
      "a table of built-ins: what every object inherits from `Object.prototype`, asked of a key that an object literal does not write",
  },
  {
    paths: /^src\/sema\/import_sites\/touched_exports\.rs$/,
    lines: /b"[\w:]+"|known::(?:exports|default|arguments)\b/,
    reason:
      "tables of what leads to the objects of modules: members behind `module`, `require`, `process` and the global object where the binder has said that the name is free, a few members behind anything, names of built-in modules, and the export that another file's import names. Each makes what a file follows through its own exports unknown: none decides for following",
  },
  {
    paths: /^src\/sema\/import_sites\/(changed_files|named_paths)\.rs$/,
    lines:
      /b"(?:writeFile|appendFile|truncate|unlink|createWriteStream|rm|copyFile|link|symlink|cp|rename|open|readFile|createReadStream|exists|stat|lstat|access|realpath|readdir|opendir|glob|scan|mkdir|mkdtemp)(?:Sync)?"|b"(?:promises|file|fetch|openAsBlob|loadEnvFile|Glob|cwd|write|writer|delete|recursive|read(?:only|Only)|text|json|bytes|arrayBuffer|stream|constants|bind|call|apply|chdir)"|known::(?:meta_\w+|path|url)\b|b"O_[A-Z]+"|b"[FR]_OK"/,
    reason:
      "a table of built-ins: which functions of node:fs, node:fs/promises, `Bun` and `Bun.file()` change, read or query a file or list a folder, which operand names it, and which flags and access modes of `fs.constants` only read. find_function() and find_members_below_holder() find the holder first, by the record of the import or as the free name `Bun`, and is_process() and is_free_name() the process and the global object",
  },
  {
    paths: /^src\/sema\/import_sites\/call_sites\.rs$/,
    lines:
      /known::(?:module|mock|doMock|unmock|doUnmock|dontMock|importActual|importMock)\b|^if requires\.contains\(&name\)/,
    reason:
      "a member of `mock`, `jest` or `vi`, which may_be_export_of_test_runner() finds by the record of the import from the test runner, and of the parameter that the binder finds for `build.module()`",
  },
  {
    paths: /^src\/sema\/import_sites\/call_sites\.rs$/,
    lines: /known::(?:toMatchInlineSnapshot|setup)\b/,
    reason:
      "left by text: Bun's transpiler keeps the frame of whoever calls a member `toMatchInlineSnapshot`, whatever the object is, and a build does as it does; and nobody follows an object literal with the key `setup` to `Bun.plugin`, which only takes a module in",
  },
  {
    paths: /^src\/sema\/import_sites\/call_sites\.rs$/,
    lines: /contains_char\(inputs\.atoms\.bytes\(name\), b'\?'\)/,
    reason: "whether a specifier has a query is a question about a path",
  },
  {
    paths: /^src\/sema\/import_sites\/call_sites\.rs$/,
    lines: /name == known::Worker\b/,
    reason:
      "`Worker` behind the global object, and a read off `unknown` (section 8): a constructor that neither the binder nor the record of an import leads to may be the platform's, so its name counts, which only takes more in",
  },
  {
    paths: /^src\/sema\/import_sites\/(changed_files|import_uses)\.rs$/,
    lines: /ExprKind::Ident\(name\) (?:if name ==|=> name !=) known::eval\b/,
    reason:
      "the language makes a call a direct eval by the identifier `eval` as it is written, whatever it is bound to: a file that spells it is taken to read each of its imports",
  },
  {
    paths: /^src\/sema\/import_sites\/jsx\.rs$/,
    lines: /PropKey::Name\(known::key\)/,
    reason: "the attribute `key` of a JSX element: the transform of JSX goes by that word",
  },
  {
    paths: /^src\/sema\/fold\/folder_calls\.rs$/,
    lines: /^b"[\^$]" => \[|\.starts_with\(b"data:"\)/,
    reason:
      'the text of a regular expression and the scheme of a URL are values. Appendix D, Workers: "Code in a `data:` URL that the program writes out is an entry point too"',
  },
  {
    paths:
      /^src\/sema\/fold\/folder_(names|operators)\.rs$|^src\/aot\/(builtins\/resolve\/module_objects|known_helpers\/(canonical|quiet)|load\/hoisted_mocks|lower\/(expression\/global_path|layouts\/namespace_literals))\.rs$/,
    lines: /known::(?:undefined|RegExp|ShadowRealm)\b|\bconstant_globals\.contains\(&name\)/,
    reason:
      "a global by its name, where the binder has said that the identifier is free: Binding::Free stands beside the name or in front of the call",
  },
  {
    paths: /^src\/sema\/fold\/known_constructors\.rs$/,
    lines: /^(?:\(|\| )?b"(?:Object|Array|Set|Map|WeakSet|WeakMap|Date|Headers|Response|TextEncoder|TextDecoder)"/,
    reason:
      "a global by its name, where the binder has said that the identifier is free: find_known_construction() returns in front of the list unless Binding::Free stands. The list is the one of Bun's transpiler (KnownGlobal::minify_global_constructor), which goes by the name of an unbound symbol, and a build says what the transpiler does",
  },
  {
    paths: /^src\/sema\/check\/aot\/early_errors\//,
    reason:
      "an early error is a rule of the language about a word as it is written: `let let`, `eval = 1` in strict code, a parameter `this` of an arrow function, an enum member that begins with a digit",
  },
  {
    paths: /^src\/sema\/check\/aot\/(constructor_evidence|prototype_links)\.rs$/,
    lines: /known::(?:call|apply|bind)\b/,
    reason:
      "a read off `unknown` (section 8): whatever is called through a member `call`, `apply` or `bind` may be handed a receiver, so what was gathered of that value is withdrawn: the match only takes an answer away",
  },
  {
    paths: /^src\/aot\/load\/(hoisted_mocks|asked_by_test_runner)\.rs$/,
    lines: /known::(?:vi|vitest|jest|mock|unmock|doMock|doUnmock)\b/,
    reason:
      "an export of the test runner and a member of it: find_api() finds the object by the symbol of its import or as a free name, as plain Bun's hoist_test_mocks.rs does, and the specifier stands in the record of the import",
  },
  {
    paths:
      /^src\/aot\/(builtins\/resolve\/module_objects|load\/(loader_aliases|stores_to_exports)|lower\/commonjs\/exports|modules\/(quiet_files|referents|wrapped))\.rs$/,
    lines: /known::(?:require|exports)\b/,
    reason:
      "`import.meta.require` and `module.exports`: `import.meta` is syntax, and the binder has said that the object is the parameter of the module",
  },
  {
    paths: /^src\/aot\/modules\/commonjs_exports\.rs$/,
    lines: /\bknown::exports\b/,
    reason:
      "whether a file that gets hold of the objects of other modules may delete or redefine their `exports`: any object counts but the parameter of the module itself, as the binder says, and a key of that name elsewhere only makes the build expect more",
  },
  {
    paths: /^src\/sema\/import_sites\/named_paths\.rs$/,
    lines: /FUNCTIONS\.contains\(&atoms\.bytes\(\*it\)\)/,
    reason: "what node:child_process exports, found by the record of the import",
  },
  {
    paths: /^src\/aot\/modules\/wrapped\.rs$/,
    lines: /\bknown::call\b/,
    reason:
      "a member of a function that is called in the same expression: in front of the name stands the function literal, and built-ins are frozen",
  },
  {
    paths: /^src\/aot\/modules\/wrapped\/bootstrap\.rs$/,
    lines: /known::exports\b|== b"(?:call|bind|then|o)"/,
    reason:
      "members of what webpack's runtime has made itself: in front of each name stands the binder's symbol of its cache, of the record that it makes of a module, of its object of function literals or of its require function",
  },
  {
    paths: /^src\/aot\/modules\/wrapped\/browserify\.rs$/,
    lines: /known::exports\b|== b"call"/,
    reason:
      "members of what browserify's runtime has made itself: in front of each name stands the binder's symbol of its object of bodies or of its cache",
  },
  {
    paths: /^src\/aot\/modules\/wrapped\/bootstrap\.rs$/,
    lines: /^b"name" \| b"length" \| b"prototype"/,
    reason:
      "a table of built-ins: what every function has of its own, asked of a key that webpack's runtime stores on its require function. A key that is in it only leaves the body as it is written",
  },
  {
    paths: /^src\/aot\/load\/copied_factories\.rs$/,
    lines: /b"(?:every|filter|find|findIndex|findLast|flatMap|forEach|map|reduce|reduceRight|some|sort)"/,
    reason:
      "whether a function is handed to a member that calls it again and again only chooses which factories are copied for their calls. A member of the program with such a name changes no answer",
  },
  {
    paths: /^src\/aot\/load\/objects_created_below\.rs$/,
    lines: /b"(?:create|Object|isPrototypeOf|call|apply)"/,
    reason:
      "`Object.create` where the binder has said that `Object` is free; and where a constant holds a literal of methods, the members behind which the file may name it: each mention reads the same object, so a member of the program with such a name changes no answer",
  },
  {
    paths: /^src\/aot\/lower\/layouts\/object_types\.rs$/,
    lines: /atom_bytes\(name\) [!=]= b"forEach"/,
    reason:
      "a member behind a value: the keys are those of the list that is gone through, where it is written as a literal, and they only give a layout more names",
  },
  {
    paths: /^src\/sema\/check\/aot\/(class_stores|inferred_from_use)\.rs$/,
    lines: /MemberKey::Name\(known::call\b/,
    reason:
      "a member behind a value: whoever follows a function has it in hand where it reads `call` or `apply` off it, and what is found is only expected",
  },
  {
    paths: /^src\/sema\/check\/aot\/constructor_evidence\.rs$/,
    lines: /known::(?:exports|default)\b/,
    reason:
      "a function that is stored under the name of a method is guessed to be one; under `exports` and `default` it is the whole module: the match only takes the guess away",
  },
  {
    paths: /^src\/aot\/load\/made_own_require\.rs$/,
    lines: /known::(?:node_module|module|createRequire|resolve|main)\b/,
    reason:
      "the specifier in a call of the file's own `require`, `createRequire` of what that call answers, and `resolve` and `main` of that `require`: the binder has said that the callee or the object is the parameter of the module",
  },
  {
    paths: /^src\/aot\/lower\/commonjs\/variables\.rs$/,
    lines: /known::(?:meta_dir|meta_dirname|path|meta_filename|url)\b/,
    reason: "a member of `import.meta`, which is syntax",
  },
  {
    paths: /^src\/aot\/lower\/function\/text_replaced_by_bundling\.rs$/,
    lines: /is_callee && name == known::eval\b/,
    reason:
      "the language makes a call a direct eval by the identifier `eval` as it is written, whatever it is bound to: a bundler that puts something else in its place would change what the call sees",
  },
  {
    paths: /^src\/aot\/lower\/known_call\.rs$/,
    lines: /atoms\.lookup\(b"key"\)/,
    reason:
      "a key of the descriptor that a helper of a compiler is handed: the helper, found by its definition, stands in front of it and reads that key off whatever it gets",
  },
  {
    paths: /^src\/aot\/lower\/call\/written_operands\.rs$/,
    lines: /== b"prototype"/,
    reason:
      "a read off `unknown` (section 8): `Object.create(x.prototype)`, whatever `x` is, is left to the form that every call has: the match only takes an answer away",
  },
  {
    paths: /^src\/aot\/(modules\/imports|test_run_loads\/changed_on_disk|test_runs\/mod)\.rs$/,
    lines: /\[b'\.' \| b'\/', \.\.\]|\[b'\/', \.\.\]|contains_char\(atoms\.bytes\(text\), b'\?'\)/,
    reason: "whether a specifier is a relative path, an absolute one or has a query is a question about a path",
  },
  {
    paths: /^src\/aot\/test_runs\/files_of_run\.rs$/,
    lines: /^b"(?:main|dependencies)" \||^b"exports" =>|\.starts_with\(b"[@.]"\)/,
    reason:
      "the keys of a package.json, the scope in the name of a package and the names of folders on the disk: data that a test run reads to find its files, no name of the program",
  },
  {
    paths: /^src\/aot\/test_runs\/files_of_run\.rs$/,
    lines: /known::(?:require|createRequire|resolve|getBuiltinModule)\b|^let may_load = \[$/,
    reason:
      "whether the whole analysis reads a file that the run does not load: a file that spells the name of a loader gets it, whatever the name is bound to, and the analysis asks the binding",
  },
  {
    paths: /^src\/aot\/test_runs\/texts\.rs$/,
    lines: /^b"@jest\/globals" \| b"vitest" =>/,
    reason: "the specifier in the record of an import: which module it names is a question about a path",
  },
  {
    paths: /^src\/aot\/test_runs\/texts\.rs$/,
    lines: /tree\.text_of\(name\) == b"length"/,
    reason:
      "a member behind a value: whoever follows a text has the text in hand where it reads the name of the member",
  },
  {
    paths: /^src\/aot\/test_run_loads\/keys_of_cache\.rs$/,
    lines: /atoms\.bytes\(method\) == b"startsWith"/,
    reason:
      "`if (key.startsWith(folder)) delete require.cache[key]`: a member behind the value that is the key of the table of loaded modules. A key that is no text and answers for itself makes the guess wrong, and a wrong guess is loud: to take out a file that the build has bound for good throws",
  },
  {
    paths: /^src\/sema\/check\/aot\/inferred_from_use\.rs$/,
    lines: /^b"__proto__" \| b"Infinity" \| b"NaN" \|/,
    reason: "the class of a name, read off its text: which keys of a literal a layout lists",
  },
  {
    paths: /^src\/aot\/lower\/statement\.rs$/,
    lines: /atom_bytes\(text\) == b"unlikely"/,
    reason:
      "the word that a module of Bun's own writes as the first statement of an arm that seldom runs: a mark of the library's dialect, read in no file of the program",
  },
  {
    paths: /^src\/aot\/lower\/condition\.rs$/,
    lines: /name == known::function\b/,
    reason: "an answer of `typeof` that a `switch` writes out: the value of a string. A value is no name",
  },
  {
    paths: /^src\/aot\/lower\/scope\/eval\.rs$/,
    lines: /known::arguments\b/,
    reason: "the text of an eval, which no binder has seen: all that follows is that the text is left to the run time",
  },
  {
    paths: /^src\/aot\/lower\/member\.rs$/,
    lines: /known::(?:arguments|caller)\b/,
    reason:
      "`f.arguments` and `f.caller`: the checker is asked next whether the object is a function, and all that follows is a warning",
  },
  {
    paths: /^src\/aot\/lower\/call\/(?:class|prototype)_makers\.rs$/,
    lines: /b"(?:create|setPrototypeOf)"/,
    reason:
      "a member of the global `Object`: the callee is asked next whether it is that locked built-in. Where it is not, the answer only says which variables are looked at",
  },
  {
    paths: /^src\/aot\/lower\/call\/prototype_makers\.rs$/,
    lines: /\.starts_with\(b"(?:__define|defineProp)"\)/,
    reason:
      "members that define accessors: the variables on which they are called are looked at closer. A function of the program with such a name changes no answer",
  },
  {
    paths: /^src\/aot\/lower\/call\/written_operands\.rs$/,
    lines: /^if name != known::apply$|NAMES\.contains\(/,
    reason:
      "`Reflect.construct.apply`, whose object is asked next for the locked built-in, and the members that `Object.defineProperty`, which was asked for in front, reads off a descriptor",
  },
  {
    paths: /^src\/aot\/lower\/statement\/loose_loops\.rs$/,
    lines: /atoms\.bytes\((?:name\) == b"return"|method\) == b"isArray")/,
    reason:
      "the member that iteration reads off its iterator, whose binding is asked in front; the member of Array, which is asked next to be free",
  },
  {
    paths: /^src\/aot\/modules\/evicted\.rs$/,
    lines: /atoms\.bytes\(name\) == b"call"/,
    reason: "a member of a function in hand",
  },
  {
    paths: /^src\/aot\/modules\/quiet_files\.rs$/,
    lines: /^PropKey::Name\(name\) if .*== b"value"$/,
    reason:
      "a key of the descriptor that is written in a call of the built-in `Object.defineProperty`, which find_locked_builtin() finds: the language reads `value` off it",
  },
  {
    paths: /^src\/sema\/import_sites\/made_requires\.rs$/,
    lines: /name == known::__defineGetter__ \|\| name == known::__defineSetter__/,
    reason:
      "members that define accessors: a function that the program calls one of them on is not taken to be only called or read. A function of the program with such a name only takes that answer away",
  },
  {
    paths: /^src\/sema\/import_sites\/made_requires\.rs$/,
    lines: /MemberKey::Name\(known::createRequire\)/,
    reason: "an export of `node:module`: the module that the name is read off is asked next",
  },
  {
    paths: /^src\/aot\/compile\/program_reach\/receivers\.rs$/,
    lines: /^Some\(\(function, MemberKey::Name\(known::call \| known::apply\)\)\) => Some\(function\),$/,
    reason:
      "a member of a function in hand: it is written in the call of the wrapper, and nothing but the wrapper gets hold of it, so `call` and `apply` are the language's",
  },
  {
    paths: /^src\/aot\/load\/contents\/held_requires\.rs$/,
    lines:
      /^let Some\(\(object, MemberKey::Name\(known::require\)\)\) = |obj == value && name == known::bind =>|^Some\(\(function, MemberKey::Name\(known::call\)\)\) => \{$|properties\.any\(\|it\| matches!\(it\.key, PropKey::Name\(known::createRequire\)\)\)$/,
    reason:
      "`module.require` and `import.meta.require`, whose object is asked next, and the members `bind` and `call` of a function in hand: what is found only names more files that a `require` may ask for. A pattern that takes `createRequire` out of an object only has the file read for one",
  },
  {
    paths: /^src\/aot\/load\/contents\/scan\.rs$/,
    lines:
      /^ExprKind::Ident\(known::require \| known::module\)$|^Some\(\(_, MemberKey::Name\(known::(?:require|createRequire)\)\)\) => \{$/,
    reason: "places that may hold a `require`: held_requires.rs asks the binding or the object of each",
  },
  {
    paths: /^src\/bundler\/aot\/defines\.rs$/,
    lines: /contains_char\((?:path|atoms\.bytes\(name\)), b'\.'\)/,
    reason:
      "whether a name that the build's --define gives is a dotted path: the text is the build's, not a name of the program",
  },
  {
    paths: /^src\/aot\/load\/defined_paths\.rs$/,
    lines: /name != known::this/,
    reason: "the name that this pass writes for a `this` that the build's --define replaces: no program can spell it",
  },
  {
    paths: /^src\/sema\/fold\/define_trie\.rs$/,
    lines: /state\.is_dropped && name != known::bind/,
    reason: "a member behind a path that the build's --drop names: the parser keeps `.bind` there by its text",
  },
  {
    paths: /^src\/aot\/known_helpers\/private_state\.rs$/,
    lines: /atoms\.bytes\(name\) == b"_"/,
    reason:
      "the accessor of the object that Babel's helper returns for a private name that is updated: the call is asked in front whether it calls that helper",
  },
  {
    paths: /^src\/sema\/check\/aot\/inferred_from_use\.rs$/,
    lines:
      /atom_bytes\(name\)\.starts_with\(NAME\)|atom_bytes\(holder\) == b"Symbol" && self\.atom_bytes\(name\) == b"iterator"/,
    reason:
      "a guess at what a parameter holds, of the function that Babel writes for a for-of: what arrives is tested. A function of the program with such a name changes no answer",
  },
];

/** Why the whole file is allowed, or, given a line of it, why that line is. */
export const reasonToAllow = (path: string, line?: string) =>
  allowed.find(({ paths, lines }) => paths.test(path) && (!lines || (line !== undefined && lines.test(line))))?.reason;

const isRust = (path: string) => path.endsWith(".rs");
const isTest = (path: string) => /^src\/(?:.*\/)?(?:(?:source_)?tests?|testing)(?:\.rs$|\/)|_tests?\.rs$/.test(path);

const partsOfNames =
  /^(?:names?|ident(?:ifier)?s?|symbols?|atoms?|keys?|propert(?:y|ies)|props?|members?|specifiers?|uid|spellings?|strings)$/;
// `file_name`, `optionName`: what has such a name is no part of the program.
const partsOfOtherThings =
  /^(?:files?|paths?|folders?|director(?:y|ies)|dir|extensions?|options?|flags?|commands?|sections?|threads?|stages?|phases?|statistics?)$/;
const comparingFunctions =
  /^(?:starts_with|ends_with|contains(?:_key|_char)?|r?find|strip_prefix|strip_suffix|eq|ne|eq_ignore_ascii_case)$/;
const connectors = new Set([".", "::", "?"]);

// Comments, strings and characters.
const lexemes =
  /\/\/.*|\/\*(?:[^*/]|\*(?!\/)|\/(?!\*)|\/\*[\s\S]*?\*\/)*\*\/|\b[bc]?r(#*)"[\s\S]*?"\1|(?:\b[bc])?"(?:[^"\\]|\\[\s\S])*"|(?:\bb)?'(?:[^'\\\n]|\\(?:u\{[^}]*\}|x[\da-fA-F]{2}|.))'/gu;
// The name of the constant or of the list, and the first interned text that it holds.
const constantsHoldingText =
  /\b(?:const|static)\s+(\w+)\s*:[^=]*=[\s&\[]*(?:"~|known::(\w+))|\blet\s+(\w+)\s*=\s*\[\s*known::(\w+)/g;
// What the language itself reads or writes under that very key, on whatever object it is handed: the links of prototypes, a property descriptor, the protocols of
// iteration, of promises and of conversion, the options of `import()`, the export `default`, and the mark that loaders read off what a CommonJS module exports.
// No binding stands behind such a key: a program that spells it means it. A well-known symbol is a thing, and no text at all.
const keysOfLanguage = new Set(
  `prototype __proto__ constructor length name default __esModule with then next done value
   get set writable enumerable configurable toString valueOf toJSON`.split(/\s+/),
);
// `export=`, `missing=`: each ends in `=`, so no program can write one.
const namesOfBinder = new Set(
  `export_equals returned own_declaration anonymous_function object_literal computed assignment_declaration missing constructor_declaration
   call_signature construct_signature index_signature type_literal global_augmentation`.split(/\s+/),
);
const standsForName = (constant: string) =>
  !keysOfLanguage.has(constant) && !namesOfBinder.has(constant) && !/Symbol$|^sym_/.test(constant);
const tokenPattern = /"[^"]*"\w*|'~+'|\w+|::|->|=>|\.\.=?|&&|\|\||[-+*\/%&|^<>=!]=|\S/g;

/** The source at the same length and with the same lines: blanks for comments, and `~` for what stands between quotes. */
function mask(source: string) {
  return source.replace(lexemes, lexeme => {
    if (lexeme.startsWith("/")) return lexeme.replace(/[^\n]/g, " ");
    const quote = /["']/.exec(lexeme)!;
    const close = lexeme.lastIndexOf(quote[0]);
    const contents = lexeme.slice(quote.index + 1, close).replace(/[^\n]/g, "~");
    return " ".repeat(quote.index) + quote[0] + contents + quote[0] + " ".repeat(lexeme.length - close - 1);
  });
}

const partsOf = (word: string) =>
  word
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split("_");

const isWordOfNameByWord = new Map<string, boolean>();
function isWordOfName(word: string) {
  let answer = isWordOfNameByWord.get(word);
  if (answer === undefined) {
    const parts = partsOf(word);
    answer = parts.some(part => partsOfNames.test(part)) && !parts.some(part => partsOfOtherThings.test(part));
    isWordOfNameByWord.set(word, answer);
  }
  return answer;
}

type Token = { text: string; at: number; line: number };

function comparisonsIn(source: string, file: string) {
  const masked = mask(source);
  const sourceLines = source.split("\n");
  const indents = masked.split("\n").map(line => (line.trim() ? line.search(/\S/) : Infinity));
  const constants = new Set<string>();
  for (const found of masked.matchAll(constantsHoldingText)) {
    const interned = found[2] ?? found[4];
    if (interned === undefined || standsForName(interned)) constants.add(found[1] ?? found[3]);
  }
  const localsHoldingNameText = new Map<string, [number, number][]>();
  const findings = new Map<number, Finding>();

  const tokens: Token[] = [];
  const partner: number[] = [];
  const unclosed: number[] = [];
  let linesCounted = 0;
  let counted = 0;
  for (const found of masked.matchAll(tokenPattern)) {
    for (; counted < found.index!; counted++) if (masked[counted] === "\n") linesCounted++;
    const index = tokens.push({ text: found[0], at: found.index!, line: linesCounted }) - 1;
    partner.push(-1);
    if (/^[([{]$/.test(found[0])) unclosed.push(index);
    else if (/^[)\]}]$/.test(found[0]) && unclosed.length) {
      partner[index] = unclosed.pop()!;
      partner[partner[index]] = index;
    }
  }

  const textAt = (index: number) => tokens[index]?.text ?? "";
  const touchesNext = (index: number) =>
    tokens[index] !== undefined && tokens[index].at + tokens[index].text.length === tokens[index + 1]?.at;
  const isInternedText = (index: number) =>
    textAt(index - 1) === "::" && textAt(index - 2) === "known" && /^[A-Za-z_]/.test(textAt(index));
  const isLiteral = (index: number) =>
    /^["']~/.test(textAt(index)) ||
    constants.has(textAt(index)) ||
    (isInternedText(index) && standsForName(textAt(index)));
  const firstLiteral = (from: number, to: number) => {
    for (let index = from; index <= to; index++) if (isLiteral(index)) return index;
    return -1;
  };
  // `Atom::NONE`, `strings::split(..)`: a word in front of `::` is a type or a module.
  const isName = (index: number) => {
    const token = tokens[index];
    if (token === undefined || isLiteral(index) || isInternedText(index) || textAt(index + 1) === "::") return false;
    if (isWordOfName(token.text) || (textAt(index + 1) === "(" && token.text === "string")) return true;
    return localsHoldingNameText.get(token.text)?.some(([from, to]) => from <= token.line && token.line < to) ?? false;
  };
  // What stands between the brackets of an index says which element, not what it holds.
  const isTextOfName = (from: number, to: number, except = -1) => {
    for (let index = from; index <= to; index++) {
      const isIndex = textAt(index) === "[" && touchesNext(index - 1) && /^[\w)\]]/.test(textAt(index - 1));
      if (index > from && isIndex && partner[index] > index) index = partner[index];
      else if (index !== except && isName(index)) return true;
    }
    return false;
  };
  // Passes over whole groups, and gives up where the group that holds `from` ends.
  const findAtThisDepth = (from: number, to: number, ...wanted: string[]) => {
    for (let index = from; index < to; index++) {
      if (wanted.includes(textAt(index))) return index;
      if (partner[index] > index) index = partner[index];
      else if (partner[index] >= 0) return -1;
    }
    return -1;
  };
  // An operand is a chain of words, calls and indexes: `atoms.bytes(name)?[1..]`.
  const startOfOperand = (last: number) => {
    let first = last;
    while (connectors.has(textAt(first))) first--;
    for (;;) {
      if (partner[first] >= 0 && partner[first] < first) {
        first = partner[first];
        if (touchesNext(first - 1) && /^[\w)\]]/.test(textAt(first - 1))) {
          first--;
          continue;
        }
      }
      let before = first - 1;
      while (connectors.has(textAt(before))) before--;
      if (before === first - 1 || !/^[\w)\]"']/.test(textAt(before))) return first;
      first = before;
    }
  };
  const endOfOperand = (first: number) => {
    let last = first;
    while (/^(?:&&?|[*!]|mut)$/.test(textAt(last))) last++;
    for (;;) {
      if (partner[last] > last) last = partner[last];
      while (touchesNext(last) && /^[([]$/.test(textAt(last + 1)) && partner[last + 1] > last) last = partner[last + 1];
      let after = last + 1;
      while (connectors.has(textAt(after))) after++;
      if (after === last + 1 || !/^\w/.test(textAt(after))) return after - 1;
      last = after;
    }
  };
  const report = (pattern: string, at: number, from: number, to: number) => {
    const line = tokens[at].line;
    if (findings.has(line)) return;
    const subject = source.slice(tokens[from].at, tokens[to].at + tokens[to].text.length).replace(/\s+/g, " ");
    findings.set(line, new Finding(file, line + 1, sourceLines[line].trim(), pattern, subject));
  };
  // `ExprKind::Ident(known::eval)`, `MemberKey::Name(known::eval)`: what wraps the literal says that it is a name.
  const isHeldAsName = (index: number) => {
    for (let before = index - 1; before >= 0; before--) {
      if (partner[before] >= 0 && partner[before] < before) before = partner[before];
      else if (partner[before] > index)
        return textAt(before) === "(" && touchesNext(before - 1) && isWordOfName(textAt(before - 1));
    }
    return false;
  };
  const reportEachLiteral = (pattern: string, from: number, to: number, first: number, last: number) => {
    const isOfName = isTextOfName(first, last);
    for (let index = from; index < to; index++)
      if (isLiteral(index) && (isOfName || isHeldAsName(index))) report(pattern, index, first, last);
  };

  for (let at = 0; at < tokens.length; at++) {
    const word = textAt(at);
    const endOfArguments = textAt(at + 1) === "(" ? partner[at + 1] : -1;
    if (word === "#" && textAt(at + 1) === "[" && partner[at + 1] > at) {
      const attribute = tokens.slice(at + 2, partner[at + 1]).map(token => token.text);
      if (!attribute.includes("test") || attribute.includes("not") || attribute[0] === "cfg_attr") continue;
      const body = findAtThisDepth(partner[at + 1] + 1, tokens.length, "{", ";");
      if (body >= 0) at = Math.max(body, partner[body]);
    } else if (word === "==" || word === "!=") {
      const left = [startOfOperand(at - 1), at - 1] as const;
      const right = [at + 1, endOfOperand(at + 1)] as const;
      for (const [one, other] of [
        [right, left],
        [left, right],
      ]) {
        const literal = firstLiteral(...one);
        if (literal < 0 || !(isTextOfName(...other) || isHeldAsName(literal))) continue;
        report(word, literal, ...other);
        break;
      }
    } else if (endOfArguments > at && comparingFunctions.test(word)) {
      // What a closure compares is judged where it compares it.
      if (/^(?:\|\|?|move)$/.test(textAt(at + 2))) continue;
      const first = startOfOperand(endOfArguments);
      const literal = firstLiteral(first, endOfArguments);
      if (literal >= 0 && isTextOfName(first, endOfArguments, at)) report(word, literal, first, endOfArguments);
    } else if (word === "matches" && textAt(at + 1) === "!" && partner[at + 2] > at) {
      const comma = findAtThisDepth(at + 3, partner[at + 2], ",");
      if (comma < 0) continue;
      // What a guard compares is judged where it compares it, as in an arm of `match`.
      const guard = findAtThisDepth(comma + 1, partner[at + 2], "if");
      reportEachLiteral("matches!", comma + 1, guard < 0 ? partner[at + 2] : guard, at + 3, comma - 1);
    } else if (word === "match") {
      const open = findAtThisDepth(at + 1, tokens.length, "{");
      if (open < 0) continue;
      for (let arm = open + 1; arm < partner[open];) {
        const arrow = findAtThisDepth(arm, partner[open], "=>");
        if (arrow < 0) break;
        const guard = findAtThisDepth(arm, arrow, "if");
        reportEachLiteral("match", arm, guard < 0 ? arrow : guard, at + 1, open - 1);
        const end = textAt(arrow + 1) === "{" ? partner[arrow + 1] : findAtThisDepth(arrow + 1, partner[open], ",");
        if (end < 0) break;
        arm = end + 1;
      }
    } else if (word === "let") {
      const equals = findAtThisDepth(at + 1, tokens.length, "=", ";");
      if (textAt(equals) !== "=" || firstLiteral(at + 1, equals) < 0) continue;
      reportEachLiteral("let", at + 1, equals, equals + 1, endOfOperand(equals + 1));
    } else if (word === "=" && /^[A-Za-z_]\w*$/.test(textAt(at - 1))) {
      // `let text = atoms.bytes(name);` makes `text` the text of a name down to the end of the block, which the formatter shows by the indentation.
      const end = findAtThisDepth(at + 1, tokens.length, ";");
      if (end < 0 || endOfOperand(at + 1) !== end - 1 || !isTextOfName(at + 1, end - 1)) continue;
      const line = tokens[at].line;
      let endOfBlock = line + 1;
      while (endOfBlock < indents.length && indents[endOfBlock] >= indents[line]) endOfBlock++;
      const local = textAt(at - 1);
      localsHoldingNameText.set(local, [...(localsHoldingNameText.get(local) ?? []), [line, endOfBlock]]);
    }
  }
  return [...findings.values()].sort((one, other) => one.line - other.line);
}

// A folder of `load` goes by its own path, so that no entry of `allowed` covers a file there that has the name of one in src/aot.
function foldersOf(roots: Roots | string[]): { folder: string; prefix?: string }[] {
  if (Array.isArray(roots)) {
    const ofThisCheckout = Object.entries(rootsOfThisCheckout.load!);
    return roots.map(folder => ({ folder, prefix: ofThisCheckout.find(([, own]) => own === folder)?.[0] }));
  }
  const { frontEnd, load = {} } = roots;
  return [
    ...(frontEnd === undefined ? [] : [{ folder: frontEnd }]),
    ...Object.entries(load).map(([prefix, folder]) => ({ folder, prefix })),
  ];
}

function sourcesUnder(roots: Roots | string[]) {
  return foldersOf(roots).flatMap(({ folder, prefix }) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .map(path => path.replaceAll("\\", "/"))
      .filter(isRust)
      .sort()
      .map(path => ({ path: (prefix ?? "src/aot/") + path, file: join(folder, path) }))
      .filter(({ path }) => !isTest(path)),
  );
}

/** The path of each file that is read, written as in `allowed`. A root that holds nothing reports nothing, and that reads like a clean one. */
export const pathsRead = (roots: Roots | string[]) => sourcesUnder(roots).map(({ path }) => path);

// `isWanted` is asked about a file before it is read, and then about each line with a comparison.
function findUnder(roots: Roots | string[], isWanted: (path: string, line?: string) => boolean) {
  return sourcesUnder(roots)
    .filter(({ path }) => isWanted(path))
    .flatMap(({ path, file }) =>
      comparisonsIn(readFileSync(file, "utf8"), file).filter(({ text }) => isWanted(path, text)),
    );
}

/** The findings in one text. The path is written as in `allowed` ("src/aot/lower/call.rs"): it says whether the file is a test or allowed. */
export function findInSource(path: string, source: string): Finding[] {
  return !isRust(path) || isTest(path) || reasonToAllow(path) !== undefined
    ? []
    : comparisonsIn(source, path).filter(({ text }) => reasonToAllow(path, text) === undefined);
}

/**
 * One finding for each line that compares the text of a name with a literal, in every .rs file under the roots but tests and what `allowed` lists.
 */
export function findNamesComparedAsText(roots: Roots | string[]): Finding[] {
  return findUnder(roots, (path, line) => reasonToAllow(path, line) === undefined);
}

if (import.meta.main) {
  const folders = process.argv.slice(2).filter(word => !word.startsWith("--"));
  const roots = folders.length ? folders.map(folder => resolve(folder)) : rootsOfThisCheckout;
  if (process.argv.includes("--allowed")) {
    for (const { paths, lines, reason } of allowed) {
      const covered = findUnder(roots, (path, line) => paths.test(path) && (!line || !lines || lines.test(line)));
      console.log([`${covered.length}: ${reason}`, ...covered.map(finding => `  ${finding}`)].join("\n"));
    }
  } else {
    const findings = findNamesComparedAsText(roots);
    if (findings.length) console.log(findings.join("\n"));
    console.error(`${findings.length} names compared as text`);
    process.exitCode = findings.length ? 1 : 0;
  }
}
