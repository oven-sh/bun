use crate::import_resolve::{Resolved, Resolvers};
use bun_core::strings;
use bun_lint::modules::ModuleSystem;
use bun_lint::paths;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ts_utils;
use bun_lint_oxlint::import::{ImportImportName, import_declarations, import_entries_of};
use bun_lint_oxlint::module_record::{
    get_loaded_module, in_hash_order, is_waiting_for_modules, requested_modules,
};
use bun_lint_oxlint::text::find_next_token_within;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;
use std::borrow::Cow;
use std::cell::LazyCell;

/// Forbid repeated import of the same module in multiple places.
pub struct NoDuplicates {
    prefer_inline: bool,
    consider_query_string: bool,
}

const IMPORTED_MULTIPLE_TIMES: &Message =
    &Message::new("", "'{{module}}' imported multiple times.");
const MODULE: &Message = &Message::new(
    "",
    "Module '{{module_name}}' is imported more than once in this file",
);
const MODULES: &Message = &Message::new(
    "",
    "Modules should not be imported multiple times in the same file",
);

type Imports<'a> = SmallVec<[Import<'a>; 2]>;
/// The sorted key-value pairs of `with { key: "value" }`.
type Attributes<'a> = SmallVec<[(&'a [u8], &'a [u8]); 2]>;

fn attributes_of<'a>(import: Import<'a>) -> Attributes<'a> {
    let bytes = |name: Option<Name<'a>>| name.map_or(&b""[..], Name::bytes);
    let entries = import.attributes().into_iter().flat_map(|it| it.entries());
    let key_and_value = |it: Prop<'a>| {
        (
            bytes(it.key().and_then(Key::name)),
            bytes(it.value().and_then(Expr::as_string)),
        )
    };
    let mut attributes: Attributes<'a> = entries.map(key_and_value).collect();
    utils::sort::sort_unstable(&mut attributes);
    attributes
}

impl Rule for NoDuplicates {
    const META: Meta = Meta::plugin(Plugin::Import, "no-duplicates", Kind::Problem)
        .fixable(Fixable::Code)
        .needs_modules()
        .reports_at_the_end();
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NoDuplicates {
            prefer_inline: options
                .bool("preferInline")
                .or_else(|| options.bool("prefer-inline"))
                .unwrap_or(false),
            consider_query_string: options.bool_or("considerQueryString", false),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        // oxlint only checks the top level, and uses its module records.
        match file.language().tool() {
            Tool::Oxlint => (!is_waiting_for_modules(file) && import_declarations(file).nth(1).is_some())
                .then_some(()),
            Tool::Eslint => file
                .stmts_of_kind(StmtTag::Import)
                .nth(1)
                .is_some()
                .then_some(()),
        }
    }

    fn finish<'a>(&self, cx: &mut Cx<'a, Self>) {
        let file = cx.file();
        if !file.language().is_oxlint() {
            return self.check_resolved(cx);
        }
        let mut by_specifier: FxHashMap<Name<'a>, Imports<'a>> = FxHashMap::default();
        for import in import_declarations(file) {
            by_specifier.entry(import.spec()).or_default().push(import);
        }
        // Groups the imports by resolved file, or by specifier if it doesn't resolve. Only specifiers that are adjacent
        // in oxlint's hash map end up in one group.
        let mut groups: Vec<Imports<'a>> = Vec::new();
        let mut previous_key: Option<Cow<'a, [u8]>> = None;
        for (specifier, _) in in_hash_order(requested_modules(file)) {
            let source = specifier.bytes();
            let resolved_absolute_path =
                get_loaded_module(file, source).map_or(source, |it| it.path());
            let grouping_key = match strings::index_of_char_usize(source, b'?')
                .filter(|_| self.consider_query_string)
            {
                Some(query) => Cow::Owned(
                    [
                        resolved_absolute_path,
                        source.get(query..).unwrap_or_default(),
                    ]
                    .concat(),
                ),
                None => Cow::Borrowed(resolved_absolute_path),
            };
            if previous_key.as_ref() != Some(&grouping_key) {
                groups.push(Imports::new());
            }
            if let (Some(group), Some(imports)) = (groups.last_mut(), by_specifier.get(&specifier))
            {
                group.extend(imports.iter().copied());
            }
            previous_key = Some(grouping_key);
        }
        for group in groups.iter().filter(|it| it.len() > 1) {
            if group.iter().all(|it| attributes_of(*it).is_empty()) {
                self.check_group(group, cx);
                continue;
            }
            // The same file with different attributes is a different module.
            let mut attribute_groups: FxHashMap<Attributes<'a>, Imports<'a>> = FxHashMap::default();
            for &import in group {
                attribute_groups
                    .entry(attributes_of(import))
                    .or_default()
                    .push(import);
            }
            // oxlint sorts them by attributes.
            let several = attribute_groups.iter().filter(|it| it.1.len() > 1);
            for (_, group) in utils::sort::collect_sorted_by_key(several, |it| it.0) {
                self.check_group(group, cx);
            }
        }
    }
}

impl NoDuplicates {
    fn resolver<'a>(
        &self,
        resolvers: &Resolvers,
        file: &'a File<'a>,
        source: &'a [u8],
    ) -> Cow<'a, [u8]> {
        let default_resolver = |path: &'a [u8]| match resolvers.resolve(file, path, ModuleSystem::Import) {
            Resolved::File(found) => Cow::Owned(found),
            Resolved::Nothing | Resolved::Builtin => Cow::Borrowed(path),
        };
        // `/^([^?]*)\?(.*)$/`
        let parts = strings::split_once_char(source, b'?')
            .filter(|it| !strings::contains_js_line_break(it.1));
        match parts.filter(|_| self.consider_query_string) {
            Some((path, query)) => Cow::Owned([&default_resolver(path)[..], b"?", query].concat()),
            None => default_resolver(source),
        }
    }

    /// upstream's `getImportMap`: `imported`, `nsImported`, `defaultTypesImported`, `namedTypesImported`.
    fn import_map(&self, import: Import) -> u8 {
        if !self.prefer_inline && import.is_type_only() {
            return if import.default().is_some() { 2 } else { 3 };
        }
        if !self.prefer_inline && import.named().iter().any(|it| it.is_type_only()) {
            return 3;
        }
        u8::from(import.namespace().is_some())
    }

    /// The plugin's version: groups the imports of each block, at any depth, by `import_map` and by what its resolvers
    /// return.
    fn check_resolved<'a>(&self, cx: &Cx<'a, Self>) {
        let file = cx.file();
        let Some(resolvers) = Resolvers::of(file.settings()) else {
            return;
        };
        // `import source a from "a"` can't be merged with another import.
        let imports = || {
            file.stmts_of_kind(StmtTag::Import)
                .filter_map(|it| match it.kind() {
                    StmtKind::Import(import) if !import.is_source_phase() => Some(import),
                    _ => None,
                })
        };
        let mut resolved: FxHashMap<Name<'a>, Cow<'a, [u8]>> = FxHashMap::default();
        for specifier in imports().map(Import::spec) {
            resolved
                .entry(specifier)
                .or_insert_with(|| self.resolver(&resolvers, file, specifier.bytes()));
        }
        let key = |it: Import<'a>| {
            let block = match it.stmt().parent() {
                Node::File(_) => u32::MAX,
                parent => parent.span().start,
            };
            let path = &**resolved.get(&it.spec())?;
            // The plugin compares only the files.
            let module = match file.language().has_no_foreign_config() {
                true => module_in_file(it, path),
                false => Default::default(),
            };
            Some(((block, self.import_map(it), path, module), it))
        };
        type GroupKey<'a, 'k> = (u32, u8, &'k [u8], ModuleInFile<'a>);
        let mut keyed: Vec<(GroupKey, Import<'a>)> = imports().filter_map(key).collect();
        utils::sort::sort_by(&mut keyed, |a, b| a.0.cmp(&b.0));
        for group in keyed.chunk_by(|a, b| a.0 == b.0) {
            if let [((_, _, module, _), _), _, ..] = group {
                let imports: Imports<'a> = group.iter().map(|it| it.1).collect();
                self.check_duplicates(&imports, Some(*module), cx);
            }
        }
    }

    fn check_group<'a>(&self, group: &[Import<'a>], cx: &Cx<'a, Self>) {
        // [values, plus named types with `preferInline`; named types; namespaces; default-imported types]
        let mut import_entries_maps: [Imports<'a>; 4] = Default::default();
        // A side-effect import and an `import type` can't be merged with each other, but either can merge into a value
        // import.
        let (mut key0_side_effect_imports, mut key0_type_only_imports) =
            (Imports::new(), Imports::new());
        let mut key0_has_runtime_specifiers = false;
        let mut push = |key: usize, import: Import<'a>| {
            if let Some(imports) = import_entries_maps.get_mut(key) {
                imports.push(import);
            }
        };
        for &import in group {
            let mut keys =
                import_entries_of(import).map(|entry| match (entry.import_name, entry.is_type()) {
                    (ImportImportName::NamespaceObject(_), _) => 2,
                    (ImportImportName::Name(_), true) => usize::from(!self.prefer_inline),
                    (ImportImportName::Default(_), true) => 3,
                    (_, false) => 0,
                });
            let is_in_key0 = match keys.next() {
                None => {
                    let key = usize::from(import.is_type_only() && !self.prefer_inline);
                    push(key, import);
                    if key == 0 && !import.is_type_only() {
                        key0_side_effect_imports.push(import);
                        continue;
                    }
                    key == 0
                }
                Some(first) => {
                    let mut is_pushed = [false; 4];
                    for key in std::iter::once(first).chain(keys) {
                        if let Some(is_pushed) = is_pushed.get_mut(key).filter(|it| !**it) {
                            *is_pushed = true;
                            push(key, import);
                        }
                    }
                    is_pushed[0]
                }
            };
            if is_in_key0 && import.is_type_only() {
                key0_type_only_imports.push(import);
            } else if is_in_key0 {
                key0_has_runtime_specifiers = true;
            }
        }
        let [key0, others @ ..] = &import_entries_maps;
        match key0_has_runtime_specifiers {
            true => self.check_duplicates(key0, None, cx),
            false => {
                self.check_duplicates(&key0_side_effect_imports, None, cx);
                self.check_duplicates(&key0_type_only_imports, None, cx);
            }
        }
        for imports in others {
            self.check_duplicates(imports, None, cx);
        }
    }

    /// `module`: the plugin's name for the module in the message. `None` for oxlint.
    fn check_duplicates<'a>(
        &self,
        imports: &[Import<'a>],
        module: Option<&[u8]>,
        cx: &Cx<'a, Self>,
    ) {
        let [first, _, ..] = imports else {
            return;
        };
        let Some(first) = first.spec_span() else {
            return;
        };
        let tool = if module.is_none() { Tool::Oxlint } else { Tool::Eslint };
        let merge = LazyCell::new(|| {
            let Some(module) = module else {
                return Merge::of(self.prefer_inline, tool, imports);
            };
            let mut by_module: FxHashMap<ModuleInFile<'a>, Imports<'a>> = FxHashMap::default();
            for &it in imports {
                by_module.entry(module_in_file(it, module)).or_default().push(it);
            }
            let mut merges = imports
                .iter()
                .filter_map(|it| by_module.get(&module_in_file(*it, module)))
                .filter(|it| it.len() > 1)
                .filter_map(|it| Merge::of(self.prefer_inline, tool, it))
                .peekable();
            let first = merges.peek().cloned();
            // The next pass merges the others.
            merges.find(Merge::is_safe).or(first)
        });
        let is_safe = || merge.as_ref().is_some_and(Merge::is_safe);
        let fix = |fixer| merge.as_ref().map(|it| it.fix(fixer));
        // The plugin reports every import. oxlint reports the first, with a label on each of the others.
        if let Some(module) = module {
            cx.report(first, IMPORTED_MULTIPLE_TIMES)
                .data("module", module.to_vec())
                .fix_where_safe(is_safe, fix);
            for other in imports.iter().skip(1).filter_map(|it| it.spec_span()) {
                cx.report(other, IMPORTED_MULTIPLE_TIMES)
                    .data("module", module.to_vec());
            }
            return;
        }
        let mut module_name = cx.slice(first);
        for quote in *b"'\"" {
            let start = module_name.iter().take_while(|b| **b == quote).count();
            module_name = module_name.get(start..).unwrap_or_default();
            let end = module_name.len()
                - module_name
                    .iter()
                    .rev()
                    .take_while(|b| **b == quote)
                    .count();
            module_name = module_name.get(..end).unwrap_or_default();
        }
        let message = if module_name.len() > 16 {
            MODULES
        } else {
            MODULE
        };
        let report = cx.report(first, message).data("module_name", module_name);
        let report = report.first_label("It is first imported here");
        let report = report.help("Merge these imports into a single import statement");
        (imports.iter().skip(1).filter_map(|it| it.spec_span()))
            .fold(report, |report, other| report.label(other, ""))
            .fix_where_safe(is_safe, fix);
    }
}

/// True for `a`, `a/b` and `#a`, which a package.json or a tsconfig.json can map to any file.
fn is_bare(specifier: &[u8]) -> bool {
    !specifier.starts_with(b".") && !paths::is_absolute(specifier)
}

/// Tells apart the modules that one file can be: its name if they share their types, the query and the attributes.
type ModuleInFile<'a> = (&'a [u8], &'a [u8], Attributes<'a>);

/// `./m`, `./m?raw` and `./m` with `{ type: "macro" }` are three modules. `resolved`: the file that `import` resolves to.
fn module_in_file<'a>(import: Import<'a>, resolved: &[u8]) -> ModuleInFile<'a> {
    let specifier = import.spec().bytes();
    let query = strings::index_of_char_usize(specifier, b'?').and_then(|at| specifier.get(at..));
    (
        name_in_shared_types(specifier, resolved),
        query.unwrap_or_default(),
        attributes_of(import),
    )
}

/// Returns what tells `specifier` apart from others that resolve to the file `resolved`. A package can have one
/// declaration file for several modules: `"./*": { "types": "./all.d.ts", "default": "./*.js" }`. Empty if only the file
/// matters. `a`, `a.js`, `a/index` and `a/index.js` are the same module.
fn name_in_shared_types<'a>(specifier: &'a [u8], resolved: &[u8]) -> &'a [u8] {
    // `considerQueryString` adds the query to the file.
    let file = strings::split_once_char(resolved, b'?').map_or(resolved, |it| it.0);
    if !is_bare(specifier) || !ts_utils::is_definition_file(paths::basename(file)) {
        return b"";
    }
    let name = strings::split_once_char(specifier, b'?').map_or(specifier, |it| it.0);
    let name = name.strip_suffix(b".js").unwrap_or(name);
    name.strip_suffix(b"/index").unwrap_or(name)
}

/// Finds the next two `\n` after an offset. Caches the last answer, since the next query is often about the same line.
#[derive(Default)]
struct NextNewlines {
    from: u32,
    /// `None` before the first query. An inner `None` means there's no such `\n`.
    found: Option<[Option<u32>; 2]>,
}

impl NextNewlines {
    fn after(&mut self, file: &File, from: u32) -> [Option<u32>; 2] {
        if let Some(found @ [first, _]) = self.found
            && self.from <= from
            && first.is_none_or(|it| from <= it)
        {
            return found;
        }
        let next = |from: u32| {
            Some(
                from + strings::index_of_char_usize(file.text().get(from as usize..)?, b'\n')?
                    as u32,
            )
        };
        let first = next(from);
        let found = [first, first.and_then(|it| next(it + 1))];
        (self.from, self.found) = (from, Some(found));
        found
    }
}

/// Returns the offset of the first `brace` in `within`. oxlint searches the text, so a brace inside a string counts.
fn find_brace<'a>(file: &'a File<'a>, within: Span, brace: &str, tool: Tool) -> Option<u32> {
    match tool {
        Tool::Oxlint => find_next_token_within(file, within, brace.as_bytes()),
        Tool::Eslint => file
            .tokens_in(within)
            .find(|it| it.is_punctuator(brace))
            .map(Token::start),
    }
}

fn brace_position(decl: Import, brace: &str, tool: Tool) -> Option<u32> {
    find_brace(decl.stmt().file(), decl.span(), brace, tool)
}

/// `newlines`: one cache for queries about the comments before the imports, one for the ends of the imports.
fn has_problematic_comments(
    decl: Import,
    [after_comment, after_import]: &mut [NextNewlines; 2],
    tool: Tool,
) -> bool {
    let (file, span) = (decl.stmt().file(), decl.span());
    // The plugin checks the comments directly next to the import. oxlint checks the closest ones, whatever is in
    // between.
    let (mut before, mut after) = match tool {
        Tool::Oxlint => (
            file.comments_in(Span::before(0, span)),
            file.comments_in(Span::new(span.end, file.span().end)),
        ),
        Tool::Eslint => (file.comments_before(span), file.comments_after(span)),
    };
    // A comment before the import with at most one `\n` in between. The plugin counts lines instead.
    let comment_before = before
        .next_back()
        .filter(|it| tool == Tool::Eslint || !it.text().starts_with(b"#!"));
    if comment_before.is_some_and(|it| match tool {
        Tool::Oxlint => after_comment.after(file, it.end())[1].is_none_or(|second| second >= span.start),
        Tool::Eslint => file.line_of(it.end()) + 1 >= file.line_of(span.start),
    }) {
        return true;
    }
    // A comment after the import with no `\n` in between.
    if after.next().is_some_and(|it| match tool {
        Tool::Oxlint => after_import.after(file, span.end)[0].is_none_or(|first| first >= it.start()),
        Tool::Eslint => file.line_of(it.start()) == file.line_of(span.end),
    }) {
        return true;
    }
    let braces = brace_position(decl, "{", tool).zip(brace_position(decl, "}", tool));
    file.comments_in(span)
        .any(|it| braces.is_none_or(|(open, close)| it.end() <= open || it.start() >= close))
}

/// True for `import "a"` and `import {} from "a"`.
fn only_loads_module(import: Import) -> bool {
    !import.is_type_only()
        && import.default().is_none()
        && import.namespace().is_none()
        && import.named().is_empty()
}

/// True if `import` surely loads its module. In TypeScript an import is dropped if none of its names is used as a value.
fn has_used_value(import: Import) -> bool {
    if import.is_type_only() {
        return false;
    }
    let named = import.named().iter().filter(|it| !it.is_type_only());
    let mut values = import.default().into_iter().chain(named.map(|it| it.local()));
    let statement = import.stmt();
    if statement.file().is_javascript() {
        return values.next().is_some();
    }
    let scope = Node::Stmt(statement).scope();
    let is_value_use = |it: Reference| {
        it.is_value() && !it.is_type() && it.expr().is_some_and(|it| !it.is_in_type_query())
    };
    values
        .filter_map(|it| scope.get_name(it.name()))
        .any(|it| it.references().any(is_value_use))
}

#[derive(Copy, Clone)]
struct MergeSpecifier<'a> {
    decl: Import<'a>,
    /// The text between the braces.
    identifiers: &'a [u8],
}

/// The imports that the fix merges into `first`.
#[derive(Clone)]
struct Merge<'a> {
    prefer_inline: bool,
    tool: Tool,
    first: Import<'a>,
    /// Those with braces.
    specifiers: Vec<MergeSpecifier<'a>>,
    /// Those without names, or with only a default import.
    unnecessary: Imports<'a>,
    /// The default import that `first` gets.
    default_name: Option<Name<'a>>,
}

impl<'a> Merge<'a> {
    /// The first half of upstream's `getFix`.
    #[cold]
    #[inline(never)]
    fn of(prefer_inline: bool, tool: Tool, decls: &[Import<'a>]) -> Option<Merge<'a>> {
        let (&first, rest) = decls.split_first()?;
        let file = first.stmt().file();
        let mut newlines = [NextNewlines::default(), NextNewlines::default()];
        // oxlint only merges imports with the same written specifier and without attributes.
        let is_unmergeable = |it: &Import<'a>| {
            it.spec() != first.spec()
                || it.attributes().is_some()
                || it.phase() != ImportPhase::Evaluation
        };
        if tool == Tool::Oxlint && decls.iter().any(is_unmergeable)
            || first.namespace().is_some()
            || has_problematic_comments(first, &mut newlines, tool)
        {
            return None;
        }
        let mut default_import_names = decls.iter().filter_map(|it| it.default()).map(Ident::name);
        let default_name = default_import_names.next();
        if default_import_names.any(|it| Some(it) != default_name) {
            return None;
        }
        let (mut specifiers, mut unnecessary): (Vec<MergeSpecifier<'a>>, Imports<'a>) =
            (Vec::new(), Imports::new());
        for &decl in rest {
            if decl.namespace().is_some() || has_problematic_comments(decl, &mut newlines, tool) {
                continue;
            }
            match brace_position(decl, "{", tool).zip(brace_position(decl, "}", tool)) {
                Some((open, close)) => specifiers.push(MergeSpecifier {
                    decl,
                    identifiers: file.slice(Span::new(open + 1, close)),
                }),
                None if decl.named().is_empty() => unnecessary.push(decl),
                None => {}
            }
        }
        let default_name = default_name.filter(|_| first.default().is_none());
        if default_name.is_none() && specifiers.is_empty() && unnecessary.is_empty() {
            return None;
        }
        Some(Merge {
            prefer_inline,
            tool,
            first,
            specifiers,
            unnecessary,
            default_name,
        })
    }

    fn imports(&self) -> impl Iterator<Item = Import<'a>> {
        let others = self.specifiers.iter().map(|it| it.decl);
        std::iter::once(self.first).chain(others).chain(self.unnecessary.iter().copied())
    }

    fn has_only_types(&self) -> bool {
        self.imports().all(Import::is_type_only)
    }

    /// True if the names of an `import type` get a `type` of their own.
    fn inlines_types(&self) -> bool {
        match self.tool {
            Tool::Oxlint => self.prefer_inline || !self.has_only_types(),
            // The plugin writes `import type { A, type B }` for an `import type { A }` that comes first.
            Tool::Eslint => {
                (self.prefer_inline || self.first.is_type_only()) && !self.has_only_types()
            }
        }
    }

    /// True if the merged import loads the module if one of them did, and each name is still a type or a value.
    fn is_safe(&self) -> bool {
        let has_default = |it: Import| it.default().is_some();
        // An import with a comment stays, and then keeps its default import.
        if self.default_name.is_some() && !self.imports().any(has_default) {
            return false;
        }
        if self.has_only_types() {
            // There's no `import type a, { b } from "a"`, also not with empty braces.
            let has_braces = |it: Import| it.has_named_imports();
            let is_valid = !self.imports().any(has_default) || !self.imports().any(has_braces);
            // `import { type A } from "a"` loads the module with `verbatimModuleSyntax`.
            return is_valid && !self.inlines_types();
        }
        let is_type = |it: &Import<'a>| it.is_type_only();
        let keeps_types = self
            .imports()
            .filter(is_type)
            .all(|it| !has_default(it) && (self.inlines_types() || it.named().is_empty()));
        keeps_types
            && (!self.imports().any(only_loads_module)
                || self.imports().all(only_loads_module)
                || self.imports().any(has_used_value))
            && self.keeps_load_order()
    }

    /// The merged import is where `first` is. True if the module surely was loaded there before, or if no other module is
    /// loaded between `first` and the import that loads it.
    fn keeps_load_order(&self) -> bool {
        let surely_loads = |it: &Import<'a>| only_loads_module(*it) || has_used_value(*it);
        if surely_loads(&self.first) {
            return true;
        }
        let has_value = |it: &Import<'a>| {
            !it.is_type_only()
                && (it.default().is_some() || it.named().iter().any(|it| !it.is_type_only()))
        };
        let start = |it: Import| it.span().start;
        let first_load = self.imports().filter(surely_loads).map(start).min();
        // It isn't known which of them loads the module.
        let last_load = || self.imports().filter(has_value).map(start).max();
        let Some(end) = first_load.or_else(last_load) else {
            return true;
        };
        let file = self.first.stmt().file();
        let between = start(self.first) + 1..end;
        let is_merged = |it: Stmt<'a>| self.imports().any(|import| import.stmt() == it);
        let loads_module = |it: &Stmt<'a>| match it.kind() {
            StmtKind::Import(import) => !import.is_type_only() && !is_merged(*it),
            StmtKind::ImportEquals(_) => true,
            _ => it.module_specifier_span().is_some(),
        };
        [
            StmtTag::Import,
            StmtTag::ImportEquals,
            StmtTag::ExportNamed,
            StmtTag::ExportStar,
        ]
        .into_iter()
        .flat_map(|tag| file.stmts_of_kind(tag))
        .filter(|it| between.contains(&it.span().start))
        .all(|it| !loads_module(&it))
    }

    /// The second half of upstream's `getFix`.
    #[cold]
    #[inline(never)]
    fn fix(&self, fixer: Fixer<'a>) -> Vec<Fix> {
        let (file, first, tool) = (fixer.file(), self.first, self.tool);
        let should_add_specifiers = !self.specifiers.is_empty();
        let first_span = first.span();
        let open_brace = brace_position(first, "{", tool);
        let close_brace =
            |open: u32| find_brace(file, Span::new(open + 1, first_span.end), "}", tool);
        let braces = open_brace.and_then(|open| Some((open, close_brace(open)?)));
        let has_open_brace = open_brace.is_some();
        let import_keyword_end = Span::empty(first_span.start + "import".len() as u32);
        let first_is_empty = first.named().is_empty();
        let first_brace_content = braces.map_or(&b""[..], |(open, close)| {
            file.slice(Span::new(open + 1, close))
        });
        // oxlint checks the text, so a comment after the `,` hides it.
        let first_has_trailing_comma = match (tool, braces) {
            (Tool::Oxlint, _) => {
                !first_is_empty && strings::trim_js_whitespace_end(first_brace_content).ends_with(b",")
            }
            (Tool::Eslint, Some((_, close))) => file
                .token_before(Span::empty(close))
                .is_some_and(|it| it.is_punctuator(",")),
            (Tool::Eslint, None) => false,
        };
        let mut existing: FxHashSet<&[u8]> = FxHashSet::default();
        if !first_is_empty {
            existing.extend(strings::split(first_brace_content, b",").map(strings::trim_js_whitespace));
        }
        let should_inline_type_imports = self.inlines_types();
        let needs_comma = !first_has_trailing_comma && !first_is_empty;
        let specifiers_text = build_specifiers_text(
            &self.specifiers,
            &mut existing,
            needs_comma,
            should_inline_type_imports,
            tool,
        );

        let mut fixes = Vec::with_capacity(self.specifiers.len() + self.unnecessary.len() + 2);
        if should_inline_type_imports && first.is_type_only() {
            if let Some(type_start) = find_next_token_within(file, first_span, b"type") {
                let type_end = type_start + 4;
                // The plugin also removes the character after it, whatever it is.
                let after = match file.text().get(type_end as usize..) {
                    Some(tail) if tool == Tool::Eslint => strings::js_whitespace_len(tail).max(1) as u32,
                    tail => u32::from(tail.is_some_and(|it| it.starts_with(b" "))),
                };
                fixes.push(fixer.remove(Span::new(type_start, type_end + after)));
            }
            let named = first.named();
            fixes.extend(named.iter().map(|it| fixer.insert_before(it, "type ")));
        }
        let in_braces = || [b" {", &specifiers_text[..], b"}"].concat();
        match (self.default_name.map(Name::bytes), has_open_brace, braces) {
            (Some(default_name), false, _) if should_add_specifiers => {
                fixes.push(fixer.insert_before(
                    import_keyword_end,
                    [b" ", default_name, b",", &in_braces()[..], b" from"].concat(),
                ));
            }
            (Some(default_name), false, _) => {
                fixes.push(
                    fixer.insert_before(import_keyword_end, [b" ", default_name, b" from"].concat()),
                );
            }
            (Some(default_name), true, Some((open, close))) => {
                fixes
                    .push(fixer.insert_before(import_keyword_end, [b" ", default_name, b","].concat()));
                if should_add_specifiers {
                    fixes.push(merge_into_braces(
                        fixer,
                        Span::new(open + 1, close),
                        &specifiers_text,
                        tool,
                    ));
                }
            }
            (None, false, _) if should_add_specifiers => match first.default() {
                None => fixes.push(
                    fixer.insert_before(import_keyword_end, [&in_braces()[..], b" from"].concat()),
                ),
                Some(first_default) => {
                    fixes.push(fixer.insert_after(first_default, [b",", &in_braces()[..]].concat()))
                }
            },
            (None, true, Some((open, close))) => {
                fixes.push(merge_into_braces(
                    fixer,
                    Span::new(open + 1, close),
                    &specifiers_text,
                    tool,
                ));
            }
            _ => {}
        }
        for decl in self.imports().skip(1) {
            let span = decl.span();
            let has_newline = file.text().get(span.end as usize) == Some(&b'\n');
            fixes.push(fixer.remove(Span::new(span.start, span.end + u32::from(has_newline))));
        }
        fixes
    }
}

fn build_specifiers_text<'a>(
    specifiers: &[MergeSpecifier<'a>],
    existing: &mut FxHashSet<&'a [u8]>,
    mut needs_comma: bool,
    inline_type_imports: bool,
    tool: Tool,
) -> Vec<u8> {
    let mut result = Vec::new();
    for specifier in specifiers {
        let (start, is_empty) = (result.len(), specifier.decl.named().is_empty());
        for cur in strings::split(specifier.identifiers, b",") {
            let trimmed = strings::trim_js_whitespace(cur);
            // The plugin treats an empty entry as a name too, the first time.
            if tool == Tool::Oxlint && trimmed.is_empty() || !existing.insert(trimmed) {
                continue;
            }
            // The first one follows the specifiers that are already there.
            if result.len() > start || needs_comma && !is_empty && !cur.is_empty() {
                result.push(b',');
            }
            let is_type =
                inline_type_imports && specifier.decl.is_type_only() && !trimmed.is_empty();
            if is_type {
                result.extend_from_slice(b"type ");
            }
            // The plugin copies it with its surrounding whitespace.
            if tool == Tool::Eslint {
                result.extend_from_slice(cur);
            } else if ends_with_line_comment(trimmed) {
                result.extend_from_slice(trimmed);
                result.push(b'\n');
            } else if !is_type && strings::contains_char(cur, b'\n') {
                result.extend_from_slice(strip_leading_inline_whitespace(
                    strings::trim_js_whitespace_end(cur),
                ));
            } else {
                result.extend_from_slice(trimmed);
            }
        }
        needs_comma |= !is_empty;
    }
    result
}

fn ends_with_line_comment(source: &[u8]) -> bool {
    strings::contains(
        strings::rsplit_once_char(source, b'\n').map_or(source, |it| it.1),
        b"//",
    )
}

/// Strips leading whitespace, but not past the first line break.
fn strip_leading_inline_whitespace(source: &[u8]) -> &[u8] {
    let line = strings::split_once_char(source, b'\n').map_or(source, |it| it.0);
    source
        .get(line.len() - strings::trim_js_whitespace_start(line).len()..)
        .unwrap_or(source)
}

/// `inside`: the span between the braces.
fn merge_into_braces(fixer: Fixer, inside: Span, specifiers_text: &[u8], tool: Tool) -> Fix {
    let (content, close) = (fixer.file().slice(inside), inside.end);
    let trailing = content
        .get(strings::trim_js_whitespace_end(content).len()..)
        .unwrap_or_default();
    // The plugin inserts it right before the `}`.
    if tool == Tool::Eslint || trailing.is_empty() && !content.is_empty() {
        fixer.insert_before(Span::empty(close), specifiers_text)
    } else if trailing.len() == content.len() {
        fixer.replace(inside, specifiers_text)
    } else {
        fixer.replace(
            Span::new(close - trailing.len() as u32, close + 1),
            [specifiers_text, trailing, b"}"].concat(),
        )
    }
}
