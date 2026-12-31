use bun_core::strings;
use crate::import_export_record::may_be_module;
use crate::import_resolve::Resolvers;
use crate::import_settings::Settings;
use crate::import_type::ImportTypes;
use crate::module_visitor::{self, Systems};
use crate::oxlint;
use bun_lint::modules::{
    Declaration, Flavor, ModuleId, ModuleSystem, Modules, Request, RequestKind, ResolveBy, requests_of, set_lines,
};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use rustc_hash::FxHashSet;
use std::collections::VecDeque;
use std::fmt::Write;
use std::sync::Arc;

/// Forbid a module from importing a module with a dependency path back to itself.
pub struct NoCycle {
    max_depth: usize,
    ignore_external: bool,
    allow_unsafe_dynamic_cyclic_dependency: bool,
    disable_scc: bool,
    /// oxlint's option, which can be turned off there. eslint-plugin-import always ignores type imports.
    ignore_types: bool,
    commonjs: bool,
    amd: bool,
    esmodule: bool,
    ignore: Vec<Regex>,
}

const DETECTED: &Message = &Message::new("", "Dependency cycle detected.");
const VIA: &Message = &Message::new("", "Dependency cycle via {{route}}");
const DETECTED_BY_OXLINT: &Message = &Message::new("", "Dependency cycle detected");

const OXLINT_HELP: &str = "Refactor to remove the cycle. Consider extracting shared code into a separate module that both files can import.";

#[derive(Copy, Clone, PartialEq, Eq)]
enum Via {
    Declaration,
    ImportCall,
    /// `require()`, or a string in AMD's list.
    Require,
}

impl Via {
    fn module_system(self) -> ModuleSystem {
        match self {
            Via::Declaration | Via::ImportCall => ModuleSystem::Import,
            Via::Require => ModuleSystem::Require,
        }
    }
}

/// The arguments that `moduleVisitor` passes to its visitor.
struct Check<'a> {
    specifier: &'a [u8],
    /// The span to report.
    importer: Span,
    via: Via,
}

impl Rule for NoCycle {
    const META: Meta = Meta::plugin(Plugin::Import, "no-cycle", Kind::Suggestion).needs_modules();
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NoCycle {
            max_depth: options.usize("maxDepth").unwrap_or(usize::MAX),
            ignore_external: options.bool_or("ignoreExternal", false),
            allow_unsafe_dynamic_cyclic_dependency: options.bool_or("allowUnsafeDynamicCyclicDependency", false),
            disable_scc: options.bool_or("disableScc", false),
            ignore_types: options.bool_or("ignoreTypes", true),
            commonjs: options.bool_or("commonjs", false),
            amd: options.bool_or("amd", false),
            esmodule: options.bool_or("esmodule", true),
            ignore: options.strings("ignore").iter().filter_map(|it| Regex::new(it, "").ok()).collect(),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        let modules = file.modules().filter(|_| file.path() != b"<text>")?;
        let flavor = oxlint::module_flavor(file);
        if modules.is_complete() {
            return Some(());
        }
        let mut requests = requests_of(file, flavor);
        if flavor == Flavor::Oxlint {
            if !self.ignore_types {
                let types = requests.iter_mut().filter(|it| it.kind == RequestKind::StaticTypes);
                types.for_each(|it| it.kind = RequestKind::Static);
            }
            modules.record(file.path(), &requests, false, flavor);
            return None;
        }
        // How a specifier resolves depends on the settings, in every file the graph reaches.
        Resolvers::of(file.settings())?;
        modules.resolve_by(&|| {
            let settings = Arc::new(file.settings().clone());
            let same = Arc::clone(&settings);
            ResolveBy {
                resolve: Box::new(move |modules, from, specifier, module_system| {
                    let found = Resolvers::of(&settings)?.resolve_from(modules, from, specifier, module_system);
                    found.file().map(<[u8]>::to_vec)
                }),
                is_known: Box::new(move |path, text| has_export_map(&Settings::new(&same), path, text)),
            }
        });
        let has_export_map = has_export_map(&Settings::new(file.settings()), file.path(), file.text());
        if !has_export_map {
            requests.clear();
        }
        // A cycle can go through a package.
        modules.follow_packages();
        let checks = if self.commonjs || self.amd || !has_export_map { self.checks(file) } else { Vec::new() };
        let known = requests.len();
        requests.extend(checks.iter().filter(|it| it.via == Via::Require).map(|it| Request {
            specifier: it.specifier,
            span: it.importer,
            line: it.importer.start,
            kind: RequestKind::Other,
            may_reexport_itself: false,
        }));
        set_lines(file.text(), &mut requests[known..]);
        // Cases the strongly connected components can't answer, because they're built from value imports only.
        let imports_no_value = known > 0 && requests[..known].iter().all(|it| it.kind == RequestKind::StaticTypes);
        let is_always_checked = requests.len() > known
            || self.disable_scc
            || !self.ignore_types
            || imports_no_value
            || !has_export_map && !checks.is_empty();
        modules.record(file.path(), &requests, is_always_checked, flavor);
        None
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        if oxlint::module_flavor(cx.file()) == Flavor::Oxlint { self.check_as_oxlint(cx) } else { self.check(cx) }
    }
}

/// True if `ExportMapBuilder.for` returns a map for the file at `path` with this text.
fn has_export_map(settings: &Settings, path: &[u8], text: &[u8]) -> bool {
    !settings.is_ignored(path) && may_be_module(text)
}

/// State shared by all of a file's imports.
struct Search<'s, 'a> {
    rule: &'s NoCycle,
    modules: &'a dyn Modules,
    settings: Settings<'a>,
    types: ImportTypes<'a>,
    file: &'a File<'a>,
    me: ModuleId,
    /// [`Modules::aliases_in_cycles`] of `me`.
    aliases: &'a [ModuleId],
}

impl Search<'_, '_> {
    /// `ignoreModule`. Like upstream, it resolves the name from the linted file even if another file imports it.
    fn ignores(&self, name: &[u8], module_system: ModuleSystem) -> bool {
        self.rule.ignore_external
            && (self.types).is_external_module(name, &self.types.resolvers().resolve(self.file, name, module_system))
    }

    fn is_me(&self, module: ModuleId) -> bool {
        module == self.me || self.aliases.contains(&module)
    }

    fn is_in_my_component(&self, module: ModuleId, uses_components: bool) -> bool {
        let component = |module: ModuleId| self.modules.component(module);
        let is_in_component_of = |&alias: &ModuleId| {
            let mut paths = std::iter::once(&module).chain(self.modules.aliases_in_cycles(module));
            paths.any(|&it| component(it) == component(alias))
        };
        !uses_components || component(module) == component(self.me) || self.aliases.iter().any(is_in_component_of)
    }

    /// Breadth-first search for a path from `imported` back to the file. Returns the declarations along it, or `None`
    /// if there's no path. `traversed`: the modules already visited, for this import or an earlier one in the file.
    fn find_cycle<'m>(&'m self, imported: ModuleId, uses_components: bool, traversed: &mut FxHashSet<ModuleId>) -> Option<Vec<&'m Declaration>> {
        // (module, index in `routes` of the declaration that led to it, depth)
        let mut untraversed: VecDeque<(ModuleId, Option<usize>, usize)> = VecDeque::from([(imported, None, 0)]);
        // (declaration, index of the declaration that led to the module it's in)
        let mut routes: Vec<(&Declaration, Option<usize>)> = Vec::new();
        while let Some((module, route, depth)) = untraversed.pop_front() {
            if self.settings.is_ignored(self.modules.path(module)) || !traversed.insert(module) {
                continue;
            }
            for import in self.modules.imports(module) {
                if !self.is_in_my_component(import.module, uses_components) || traversed.contains(&import.module) {
                    continue;
                }
                let is_traversed = |it: &&Declaration| {
                    !self.ignores(&it.specifier, ModuleSystem::Import)
                        && !(self.rule.ignore_types && it.kind == RequestKind::StaticTypes)
                };
                let mut to_traverse = import.declarations.iter().filter(is_traversed).peekable();
                if self.rule.allow_unsafe_dynamic_cyclic_dependency
                    && to_traverse.clone().any(|it| it.kind == RequestKind::Dynamic)
                {
                    break;
                }
                if self.is_me(import.module) && to_traverse.peek().is_some() {
                    let mut found = Vec::new();
                    let mut at = route;
                    while let Some((declaration, before)) = at.and_then(|at| routes.get(at)) {
                        found.push(*declaration);
                        at = *before;
                    }
                    found.reverse();
                    return Some(found);
                }
                if depth + 1 < self.rule.max_depth {
                    for declaration in to_traverse {
                        routes.push((declaration, route));
                        untraversed.push_back((import.module, Some(routes.len() - 1), depth + 1));
                    }
                }
            }
        }
        None
    }
}

fn is_in_node_modules(path: &[u8]) -> bool {
    strings::contains(path, b"/node_modules/")
}

/// oxlint's `ModuleGraphVisitor` with a `max_depth`. Returns the path from `start` to `needle` if it finds one, as
/// (specifier, module it resolves to) pairs. It searches depth first in specifier order, visits each module once, and
/// gives up entirely the first time it gets too deep.
fn oxlint_find_path_within(
    modules: &dyn Modules,
    start: ModuleId,
    needle: ModuleId,
    max_depth: usize,
) -> Option<Vec<(&[u8], ModuleId)>> {
    // (specifier, module, whether it's followed)
    let entries_of = |module: ModuleId| {
        let mut entries: Vec<(&[u8], ModuleId, bool)> = Vec::new();
        for import in modules.imports(module) {
            let is_followed = !is_in_node_modules(modules.path(import.module));
            let follows = |it: &Declaration| is_followed && it.kind != RequestKind::StaticTypes;
            entries.extend(import.declarations.iter().map(|it| (&it.specifier[..], import.module, follows(it))));
        }
        utils::sort::sort_unstable(&mut entries);
        entries.dedup();
        entries.into_iter()
    };
    let mut traversed = FxHashSet::default();
    let (mut stack, mut cycle_path) = (vec![entries_of(start)], Vec::new());
    while let Some(entries) = stack.last_mut() {
        let Some((specifier, module, is_followed)) = entries.next() else {
            stack.pop();
            cycle_path.pop();
            continue;
        };
        if stack.len() - 1 > max_depth {
            return None;
        }
        if !is_followed || !traversed.insert(module) {
            continue;
        }
        cycle_path.push((specifier, module));
        if module == needle {
            return Some(cycle_path);
        }
        stack.push(entries_of(module));
    }
    None
}

/// oxlint's note.
fn oxlint_format_cycle(modules: &dyn Modules, cycle_path: &[(&[u8], ModuleId)]) -> String {
    let mut text = String::from("These paths form a cycle:\n");
    for (i, (specifier, module)) in cycle_path.iter().enumerate() {
        let path = modules.path(*module);
        let in_cwd = path.strip_prefix(modules.cwd()).and_then(|it| it.strip_prefix(b"/"));
        let (start, specifier, path) = (
            if i == 0 { "╭──▶ " } else { "│         ⬇ imports\n│    " },
            bstr::BStr::new(specifier),
            bstr::BStr::new(in_cwd.unwrap_or(path)),
        );
        let _ = writeln!(text, "{start}{specifier} ({path})");
    }
    text + "╰─────────╯ imports the current file"
}

impl NoCycle {
    /// oxlint's rule: one report per specifier that leads back to the file, at its first occurrence.
    fn check_as_oxlint<'a>(&self, cx: &mut Cx<'a, Self>) {
        let file = cx.file();
        let Some(modules) = file.modules() else {
            return;
        };
        let Some(me) = modules.find(file.path()) else {
            return;
        };
        // Modules are keyed by real path, so nothing leads back to a symlink's path.
        if !modules.is_path_of(me, file.path()) {
            return;
        }
        let requests = requests_of(file, Flavor::Oxlint);
        let mut seen = FxHashSet::default();
        for request in &requests {
            if !seen.insert(request.specifier) || self.ignore_types && request.kind == RequestKind::StaticTypes {
                continue;
            }
            let Some(imported) =
                modules.resolve(file.path(), request.specifier, ModuleSystem::Import).map(|it| it.module)
            else {
                continue;
            };
            let is_cyclic = if is_in_node_modules(modules.path(imported)) {
                false
            } else if imported == me {
                !request.may_reexport_itself
            } else if self.max_depth == usize::MAX {
                modules.component(imported) == modules.component(me)
            } else {
                oxlint_find_path_within(modules, imported, me, self.max_depth.saturating_sub(1)).is_some()
            };
            if is_cyclic {
                let report = cx.report(request.span, DETECTED_BY_OXLINT);
                if imported == me {
                    let mut imports = file.stmts_of_kind(StmtTag::Import);
                    report.first_label("this module references itself").help(
                        match imports.any(|it| it.span().contains(request.span)) {
                            true => "Remove the self-referencing import.",
                            false => "Remove the self-referencing export and consider using a named export instead.",
                        },
                    );
                    continue;
                }
                let mut note = String::new();
                let report = report.help_with(|| {
                    let rest = oxlint_find_path_within(modules, imported, me, self.max_depth.saturating_sub(1));
                    let cycle_path = [vec![(request.specifier, imported)], rest.unwrap_or_default()].concat();
                    note = oxlint_format_cycle(modules, &cycle_path);
                    OXLINT_HELP.to_owned()
                });
                report.note(note);
            }
        }
    }

    /// Returns what `moduleVisitor` visits, in source order, minus what the rule skips.
    fn checks<'a>(&self, file: &'a File<'a>) -> Vec<Check<'a>> {
        let systems = Systems { esmodule: self.esmodule, commonjs: self.commonjs, amd: self.amd };
        // False for an `import` without specifiers too, because upstream checks whether every specifier is a type.
        let has_values = |importer: Node<'a>| match importer {
            Node::Stmt(stmt) => match stmt.kind() {
                StmtKind::Import(import) if self.ignore_types => {
                    !import.is_type_only()
                        && (import.default().is_some()
                            || import.namespace().is_some()
                            || import.named().iter().any(|it| !it.is_type_only()))
                }
                _ => true,
            },
            _ => true,
        };
        let visited = module_visitor::visit(file, systems).into_iter().filter(|it| has_values(it.importer));
        let checks = visited.filter(|it| !self.ignore.iter().any(|ignored| ignored.test(it.specifier))).map(|it| Check {
            specifier: it.specifier,
            importer: it.importer.span(),
            via: match (it.module_system, it.importer) {
                (ModuleSystem::Require, _) => Via::Require,
                (ModuleSystem::Import, Node::Expr(e)) if e.tag() == ExprTag::ImportCall => Via::ImportCall,
                (ModuleSystem::Import, _) => Via::Declaration,
            },
        });
        checks.collect()
    }

    fn check<'a>(&self, cx: &mut Cx<'a, Self>) {
        let file = cx.file();
        let Some(modules) = file.modules() else {
            return;
        };
        let Some(me) = modules.find(file.path()) else {
            return;
        };
        let Some(types) = ImportTypes::of(file) else {
            return;
        };
        // A link's imports lead back to its target, not to the link. eslint-plugin-import misses that cycle.
        let aliases = if file.language().has_no_foreign_config() { modules.aliases_in_cycles(me) } else { &[] };
        let search = Search { rule: self, modules, settings: Settings::new(file.settings()), types, file, me, aliases };
        // `scc` covers the modules that value imports lead to from here. Without any it's empty, and all modules
        // compare equal in it.
        let imports_value = |it: &Request| {
            it.kind != RequestKind::StaticTypes
                && modules.resolve(file.path(), it.specifier, ModuleSystem::Import).is_some()
        };
        let has_components = has_export_map(&search.settings, file.path(), file.text())
            && requests_of(file, Flavor::EslintPluginImport).iter().any(imports_value);
        let uses_components = !self.disable_scc && self.ignore_types && has_components;
        let mut traversed = FxHashSet::default();
        for check in self.checks(file) {
            if search.ignores(check.specifier, check.via.module_system())
                || self.allow_unsafe_dynamic_cyclic_dependency && check.via == Via::ImportCall
            {
                continue;
            }
            let Some(imported) = modules.resolve(file.path(), check.specifier, check.via.module_system()) else {
                continue;
            };
            let imported = imported.module;
            if search.is_me(imported) || search.settings.is_ignored(modules.path(imported)) || !search.is_in_my_component(imported, uses_components) {
                continue;
            }
            let Some(route) = search.find_cycle(imported, uses_components, &mut traversed) else {
                continue;
            };
            if route.is_empty() {
                cx.report(check.importer, DETECTED);
                continue;
            }
            let mut text = Vec::new();
            for (i, declaration) in route.iter().enumerate() {
                if i > 0 {
                    text.extend_from_slice(b"=>");
                }
                text.extend_from_slice(&declaration.specifier);
                text.push(b':');
                text.extend_from_slice(declaration.line.to_string().as_bytes());
            }
            cx.report(check.importer, VIA).data("route", text);
        }
    }
}
