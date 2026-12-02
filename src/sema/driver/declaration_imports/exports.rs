//! Makes a declaration file export what its JavaScript exports, with the syntax of the format that is written.

use super::edits::{
    Edits, FreshNames, Parsed, braced, cat, end_line, export_specifier, quoted, with_parsed,
};
use super::globals::meanings_of;
use super::{Build, OptionalExport, Warning, module_of, native};
use bun_core::lexer::is_identifier;
use bun_core::strings;
use bun_sema::atom::known;
use bun_sema::check::{Checker, ExportedName, Importer, ModuleExports, TypeParameters};
use bun_sema::hir::{
    ExportSpec, Flags, ImportEqualsTarget, ModuleName, ResolutionMode, SpecifierKind, StmtId,
    StmtKind, has_export_declarations,
};
use bun_sema::program::Sym;
use bun_sema::util::FxHashMap;

/// `declare module "./a"` adds to what `export =` exports, but not to a default export. It has this name too.
pub(super) const AUGMENTED: &[u8] = b"_augmented";

#[derive(Default)]
pub(super) struct Exported {
    pub(super) text: Vec<u8>,
    pub(super) optional: Vec<OptionalExport>,
    pub(super) warnings: Vec<Warning>,
}

/// True if the file that is written for `module` has `export =`, or would have it as CommonJS.
pub(super) fn is_assigned(checker: &mut Checker<'_, '_>, module: Sym, build: &Build<'_>) -> bool {
    match checker.module_exports_of(module) {
        ModuleExports::Namespace => false,
        ModuleExports::Assigned | ModuleExports::AssignedInSource => true,
        _ => build.format == ResolutionMode::Require,
    }
}

pub(super) fn rewrite_exports(
    checker: &mut Checker<'_, '_>,
    importer: Importer<'_>,
    module: Sym,
    text: Vec<u8>,
    is_entry_point: bool,
    build: &Build<'_>,
) -> Exported {
    if !is_assigned(checker, module, build) {
        return rewrite_named_exports(checker, importer, module, text, is_entry_point, build);
    }
    let text = match checker.is_commonjs_javascript(module) {
        true => with_parsed(&text, unwrap_namespaces),
        false => text,
    };
    with_parsed(&text, |parsed| {
        Assignment::find(checker, importer, module, parsed, build).write(checker, module, build)
    })
}

fn rewrite_named_exports(
    checker: &mut Checker<'_, '_>,
    importer: Importer<'_>,
    module: Sym,
    mut text: Vec<u8>,
    is_entry_point: bool,
    build: &Build<'_>,
) -> Exported {
    const MODULE_EXPORTS: &[u8] = b"module.exports";
    let is_commonjs = build.format == ResolutionMode::Require;
    let mut warnings = Vec::new();
    let without_value = checker.exports_without_value(module);
    if !without_value.is_empty() {
        text = with_parsed(&text, |it| export_as_types(it, &without_value));
        if checker.file_text(module.file).is_some() && !checker.is_installed(module.file) {
            let file = checker.file_path(module.file);
            warnings.extend(without_value.into_iter().map(|name| Warning::HasNoValue {
                file: native(file),
                name,
            }));
        }
    }
    if !checker.is_installed(module.file) {
        let types = checker.exported_types_of_packages(module);
        if !types.is_empty() {
            text = with_parsed(&text, |it| export_as_types(it, &types));
        }
    }
    if checker.file_text(module.file).is_some() {
        let hidden = with_parsed(&text, |parsed| {
            let statements = parsed.top_level().filter_map(|star| {
                let target = module_of_star(checker, importer, parsed, star, build)?;
                let names = checker.added_exports_without_value(module, target);
                let (start, end) = parsed.specifier_after(parsed.range(star).0)?;
                Some(export_types_from(&names, parsed.slice(start, end)))
            });
            statements.collect::<Vec<_>>().concat()
        });
        if !hidden.is_empty() {
            end_line(&mut text);
            text.extend(hidden);
        }
    }
    // It's for `require()` of an ECMAScript module.
    if is_commonjs && strings::contains(&text, MODULE_EXPORTS) {
        text = with_parsed(&text, |parsed| {
            let mut edits = Edits::default();
            for export in parsed.hir.exports.iter() {
                let items = export.items.iter().map(|it| &parsed.hir[it]);
                let (dropped, kept): (Vec<&ExportSpec>, Vec<&ExportSpec>) =
                    items.partition(|it| parsed.name(it.exported) == MODULE_EXPORTS);
                let all = || export.items.iter().map(|it| &parsed.hir[it]);
                if let (false, Some(first), Some(last)) =
                    (dropped.is_empty(), all().next(), all().next_back())
                {
                    let kept = kept.iter().map(|it| parsed.slice(it.start, it.end));
                    let kept = kept.collect::<Vec<_>>().join(&b", "[..]);
                    edits.replace((first.start, last.end), kept);
                    warnings.extend(is_entry_point.then(|| Warning::ModuleExportsName {
                        file: native(checker.file_path(module.file)),
                    }));
                }
            }
            edits.apply(parsed.text).0
        });
    }
    if is_commonjs && is_entry_point && checker.has_to_declare_es_module_marker(module) {
        end_line(&mut text);
        text.extend_from_slice(b"export declare const __esModule: true;\n");
    } else if is_commonjs && is_entry_point {
        let named = with_parsed(&text, |parsed| {
            parsed.top_level().find_map(|star| {
                let target = module_of_star(checker, importer, parsed, star, build)?;
                let name = checker.value_to_name_beside_default(module, target)?;
                let (start, end) = parsed.specifier_after(parsed.range(star).0)?;
                let items = braced(&[export_specifier_as_is(&name)]);
                let specifier = parsed.slice(start, end);
                Some(cat!(b"export ", items, b" from ", specifier, b";\n"))
            })
        });
        if let Some(named) = named {
            end_line(&mut text);
            text.extend(named);
        }
    }
    Exported {
        text,
        optional: Vec::new(),
        warnings,
    }
}

/// It hides what `export *` exports under these names.
fn export_types_from(names: &[Vec<u8>], specifier: &[u8]) -> Vec<u8> {
    let items: Vec<Vec<u8>> = names.iter().map(|it| export_specifier_as_is(it)).collect();
    match items.is_empty() {
        true => Vec::new(),
        false => cat!(
            b"export type ",
            braced(&items),
            b" from ",
            specifier,
            b";\n"
        ),
    }
}

pub(super) fn export_specifier_as_is(name: &[u8]) -> Vec<u8> {
    match is_identifier(name) {
        true => name.to_vec(),
        false => quoted(name),
    }
}

/// What `statement` names, if it's `export * from`.
fn module_of_star(
    checker: &Checker<'_, '_>,
    importer: Importer<'_>,
    parsed: &Parsed<'_, '_>,
    statement: StmtId,
    build: &Build<'_>,
) -> Option<Sym> {
    match parsed.hir[statement].kind {
        StmtKind::ExportStar {
            spec, alias, mode, ..
        } if alias.is_none() => {
            let (specifier, kind) = (parsed.name(spec), SpecifierKind::Import);
            let declared = build.resolve(checker, importer, specifier, kind, mode);
            module_of(checker, &declared)
        }
        _ => None,
    }
}

fn export_as_types(parsed: &Parsed<'_, '_>, names: &[Vec<u8>]) -> Vec<u8> {
    let hir = &parsed.hir;
    let is_meant = |name: &[u8]| names.iter().any(|it| it == name);
    let mut locals = Locals::new(parsed);
    // All the declarations of a name are exported, or none is (TS2395).
    let mut moved: Vec<&[u8]> = names.iter().map(Vec::as_slice).collect();
    let mut kept: Vec<StmtId> = parsed.top_level().collect();
    kept.retain(|&it| locals.is_exported(it));
    while let Some(at) = kept
        .iter()
        .position(|&it| (locals.exported_names_of(it).iter()).any(|name| moved.contains(name)))
    {
        let statement = kept.remove(at);
        moved.extend(locals.exported_names_of(statement));
        locals.stop_exporting(statement);
    }
    for statement in kept {
        if !parsed.modifiers(statement).contains(Flags::EXPORT) {
            locals.edits.insert(hir[statement].start, b"export ");
        }
    }
    for statement in parsed.top_level() {
        match hir[statement].kind {
            StmtKind::ExportDefault(_) if is_meant(b"default") => locals.stop_exporting(statement),
            StmtKind::ExportNamed(it) if !hir[it].type_only => {
                let items = hir[it].items.iter().map(|it| &hir[it]);
                for item in items.filter(|it| !it.type_only && is_meant(parsed.name(it.exported))) {
                    locals.edits.insert(item.start, b"type ");
                }
            }
            _ => {}
        }
    }
    let Locals { edits, extras, .. } = locals;
    let mut text = edits.apply(parsed.text).0;
    let (types, values): (Vec<_>, Vec<_>) = extras.iter().partition(|it| is_meant(&it.exported));
    for (keyword, extras) in [(&b"export "[..], values), (b"export type ", types)] {
        let items = extras
            .iter()
            .map(|it| export_specifier(&it.local, &it.exported));
        let items: Vec<Vec<u8>> = items.collect();
        if !items.is_empty() {
            end_line(&mut text);
            text.extend(cat!(keyword, braced(&items), b";\n"));
        }
    }
    text
}

/// Without what `export *` adds.
pub(super) fn exported_names<'a>(parsed: &Parsed<'a, '_>) -> Vec<&'a [u8]> {
    let (hir, locals) = (&parsed.hir, Locals::new(parsed));
    let names = parsed.top_level().flat_map(|it| match hir[it].kind {
        StmtKind::ExportNamed(it) => (hir[it].items.iter())
            .map(|it| parsed.name(hir[it].exported))
            .collect(),
        StmtKind::ExportStar { alias, .. } if alias.is_some() => vec![parsed.name(alias)],
        _ if locals.is_exported(it) => locals.exported_names_of(it),
        _ => Vec::new(),
    });
    names.collect()
}

/// For a file that gets its first `export { }`.
pub(super) fn export_explicitly(parsed: &Parsed<'_, '_>, edits: &mut Edits) {
    let locals = Locals::new(parsed);
    for statement in parsed.top_level().filter(|&it| locals.is_exported(it)) {
        if !parsed.modifiers(statement).contains(Flags::EXPORT) {
            edits.insert(parsed.hir[statement].start, b"export ");
        }
    }
}

/// For `module.exports = {}; module.exports.a = 1`, TypeScript emits a namespace that can't merge with the variable
/// (TS2451), and for `module.exports.default` an `export default` in a namespace (TS1319).
fn unwrap_namespaces(parsed: &Parsed<'_, '_>) -> Vec<u8> {
    let hir = &parsed.hir;
    let mut edits = Edits::default();
    let value = parsed.top_level().find_map(|it| match hir[it].kind {
        StmtKind::ExportAssign(value) => Some(parsed.expression(value)),
        _ => None,
    });
    let declarations = declarations_of(parsed, value.unwrap_or_default());
    let is_variable = (declarations.iter()).any(|&it| matches!(hir[it].kind, StmtKind::Var(_)));
    let at_top_level = |statement: StmtId, modifier: &[u8]| {
        let (start, end) = parsed.range(statement);
        let comments = parsed
            .slice(hir[statement].loc.pos, start)
            .trim_ascii_start();
        let text = cat!(comments, modifier, parsed.slice(start, end));
        let lines = strings::split(&text, b"\n").map(|it| it.strip_prefix(b"    ").unwrap_or(it));
        lines.collect::<Vec<_>>().join(&b"\n"[..])
    };
    for block in declarations {
        let StmtKind::Module(namespace) = hir[block].kind else {
            continue;
        };
        let body: Vec<StmtId> = hir.ids(hir[namespace].body).collect();
        if is_variable && !parsed.only_declares_types(block) {
            let exports_all = !has_export_declarations(hir, hir[namespace].body);
            let statements = body.iter().map(|&it| {
                let is_bare =
                    parsed.needs_declare(it) && !parsed.modifiers(it).contains(Flags::EXPORT);
                at_top_level(
                    it,
                    match (is_bare, exports_all) {
                        (false, _) => b"",
                        (true, true) => b"export ",
                        (true, false) => b"declare ",
                    },
                )
            });
            let statements = statements.collect::<Vec<_>>().join(&b"\n"[..]);
            edits.replace(parsed.range(block), statements);
            continue;
        }
        let Some((export, local, others)) = body.iter().find_map(|&it| match hir[it].kind {
            StmtKind::ExportDefault(value) => Some((it, parsed.expression(value), Vec::new())),
            StmtKind::ExportNamed(export) => {
                let items = hir[export].items.iter().map(|it| &hir[it]);
                let (default, others): (Vec<&ExportSpec>, Vec<&ExportSpec>) =
                    items.partition(|it| it.exported == known::default);
                let others = others
                    .iter()
                    .map(|it| parsed.slice(it.start, it.end).to_vec());
                Some((it, parsed.name(default.first()?.local), others.collect()))
            }
            _ => None,
        }) else {
            continue;
        };
        let declares_it = |it: &StmtId| parsed.names_bound_by(*it).contains(&local);
        let declaration = body.iter().copied().find(declares_it);
        let mut hoisted =
            declaration.map_or(Vec::new(), |it| cat!(at_top_level(it, b"declare "), b"\n"));
        hoisted.extend(cat!(b"export { ", local, b" as default };"));
        let is_emptied =
            others.is_empty() && (body.iter()).all(|&it| it == export || Some(it) == declaration);
        if is_emptied {
            edits.replace(parsed.range(block), hoisted);
            continue;
        }
        match others.is_empty() {
            true => edits.remove(parsed.text, parsed.range(export)),
            false => edits.replace(
                parsed.range(export),
                cat!(b"export ", braced(&others), b";"),
            ),
        }
        if let Some(declaration) = declaration {
            edits.remove(parsed.text, parsed.range(declaration));
        }
        edits.insert(parsed.range(block).1, cat!(b"\n", hoisted));
    }
    edits.apply(parsed.text).0
}

fn declarations_of(parsed: &Parsed<'_, '_>, name: &[u8]) -> Vec<StmtId> {
    let declares_it = |it: &StmtId| parsed.names_bound_by(*it).contains(&name);
    parsed.top_level().filter(declares_it).collect()
}

/// A name that the file doesn't export any more.
struct Extra {
    exported: Vec<u8>,
    local: Vec<u8>,
    is_type_only: bool,
}

impl Extra {
    fn specifier(&self) -> Vec<u8> {
        let modifier: &[u8] = if self.is_type_only { b"type " } else { b"" };
        cat!(modifier, export_specifier(&self.local, &self.exported))
    }
}

struct Locals<'p, 'a, 's> {
    parsed: &'p Parsed<'a, 's>,
    /// A declaration file without `export {}` or the like exports all that it declares.
    exports_all: bool,
    edits: Edits,
    fresh: FreshNames,
    extras: Vec<Extra>,
}

impl<'p, 'a, 's> Locals<'p, 'a, 's> {
    fn new(parsed: &'p Parsed<'a, 's>) -> Self {
        Locals {
            parsed,
            exports_all: !has_export_declarations(&parsed.hir, parsed.hir.body),
            edits: Edits::default(),
            fresh: FreshNames::default(),
            extras: Vec::new(),
        }
    }

    fn is_exported(&self, statement: StmtId) -> bool {
        let kind = self.parsed.hir[statement].kind;
        match kind {
            StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. }
            | StmtKind::ExportDefault(_)
            | StmtKind::ExportAssign(_)
            | StmtKind::ExportAsNamespace(_) => false,
            _ if self.parsed.modifiers(statement).contains(Flags::EXPORT) => true,
            StmtKind::Import(_) | StmtKind::ImportEquals(_) => false,
            _ => self.exports_all && !self.parsed.names_bound_by(statement).is_empty(),
        }
    }

    fn exported_names_of(&self, statement: StmtId) -> Vec<&'a [u8]> {
        match self.parsed.modifiers(statement).contains(Flags::DEFAULT) {
            true => vec![b"default"],
            false => self.parsed.names_bound_by(statement),
        }
    }

    fn add(&mut self, exported: &[u8], local: &[u8], is_type_only: bool) {
        if self.extras.iter().all(|it| it.exported != exported) {
            self.extras.push(Extra {
                exported: exported.to_vec(),
                local: local.to_vec(),
                is_type_only,
            });
        }
    }

    fn stop_exporting(&mut self, statement: StmtId) {
        let (parsed, hir) = (self.parsed, &self.parsed.hir);
        let range = parsed.range(statement);
        match hir[statement].kind {
            StmtKind::ExportDefault(value) => {
                self.add(b"default", parsed.expression(value), false);
                self.edits.remove(parsed.text, range);
            }
            StmtKind::ExportNamed(it) if !hir[it].has_module_specifier => {
                for item in hir[it].items.iter().map(|it| &hir[it]) {
                    let (exported, local) = (parsed.name(item.exported), parsed.name(item.local));
                    self.add(exported, local, hir[it].type_only || item.type_only);
                }
                self.edits.remove(parsed.text, range);
            }
            StmtKind::ExportNamed(it) => {
                let items = hir[it].items.iter().map(|it| &hir[it]);
                let items = items.map(|item| {
                    let (imported, exported) =
                        (parsed.name(item.local), parsed.name(item.exported));
                    (imported, exported, item.type_only)
                });
                self.import_instead(statement, hir[it].type_only, items);
            }
            StmtKind::ExportStar {
                alias, type_only, ..
            } => {
                let local = self.fresh.like(parsed, parsed.name(alias));
                self.add(parsed.name(alias), &local, type_only);
                self.start_import(statement, type_only, &cat!(b"* as ", local));
            }
            _ => self.remove_export_modifier(statement),
        }
    }

    /// `items`: the name in the other module, the name that it's exported as, and whether only as a type.
    fn import_instead<'n>(
        &mut self,
        statement: StmtId,
        is_type_only: bool,
        items: impl Iterator<Item = (&'n [u8], &'n [u8], bool)>,
    ) {
        let mut specifiers = Vec::new();
        for (imported, exported, is_type) in items {
            let local = self.fresh.like(self.parsed, exported);
            self.add(exported, &local, is_type_only || is_type);
            specifiers.push(import_specifier(imported, &local));
        }
        self.start_import(statement, is_type_only, &braced(&specifiers));
    }

    fn start_import(&mut self, statement: StmtId, is_type_only: bool, clause: &[u8]) {
        let start = self.parsed.range(statement).0;
        if let Some((specifier, _)) = self.parsed.specifier_after(start) {
            let keyword: &[u8] = match is_type_only {
                true => b"import type ",
                false => b"import ",
            };
            (self.edits).replace((start, specifier), cat!(keyword, clause, b" from "));
        }
    }

    fn remove_export_modifier(&mut self, statement: StmtId) {
        let (parsed, hir) = (self.parsed, &self.parsed.hir);
        let modifiers = parsed.modifiers(statement);
        if let Some(export) = parsed.range_of_modifier(statement, Flags::EXPORT) {
            let default = parsed.range_of_modifier(statement, Flags::DEFAULT);
            let declare: &[u8] =
                match parsed.needs_declare(statement) && !modifiers.contains(Flags::AMBIENT) {
                    true => b"declare ",
                    false => b"",
                };
            (self.edits).replace((export.0, default.unwrap_or(export).1), declare);
        }
        let names = parsed.names_bound_by(statement);
        if !modifiers.contains(Flags::DEFAULT) {
            let is_type_only = matches!(hir[statement].kind, StmtKind::ImportEquals(it)
                if hir[it].flags.contains(Flags::TYPE_ONLY));
            names.iter().for_each(|it| self.add(it, it, is_type_only));
            return;
        }
        if let [name] = names[..] {
            return self.add(b"default", name, false);
        }
        let after_keyword = match hir[statement].kind {
            StmtKind::Fn(it) => hir[it].text_start + b"function".len() as u32,
            StmtKind::Class(it) => hir[it].text_start + b"class".len() as u32,
            _ => return,
        };
        // Overloads get the same name.
        let named = self.extras.iter().find(|it| it.exported == b"default");
        let name = named.map(|it| it.local.clone());
        let name = name.unwrap_or_else(|| self.fresh.like(parsed, b"default"));
        self.edits.insert(after_keyword, cat!(b" ", name));
        self.add(b"default", &name, false);
    }
}

/// Also for `export { .. } from`, where both names can be strings.
pub(super) fn import_specifier(imported: &[u8], local: &[u8]) -> Vec<u8> {
    match imported == local {
        true => export_specifier_as_is(local),
        false => export_specifier(&export_specifier_as_is(imported), local),
    }
}

pub(super) fn type_alias(name: &[u8], of: &[u8], parameters: &TypeParameters) -> Vec<u8> {
    let TypeParameters { declared, passed } = parameters;
    cat!(b"type ", name, declared, b" = ", of, passed, b";\n")
}

fn namespace(name: &[u8], specifiers: &[Vec<u8>]) -> Vec<u8> {
    match specifiers.is_empty() {
        true => Vec::new(),
        false => cat!(
            b"declare namespace ",
            name,
            b" {\n    export ",
            braced(specifiers),
            b";\n}\n"
        ),
    }
}

/// A file with `export = value`, whose other exports are members of the value.
struct Assignment<'p, 'a, 's> {
    locals: Locals<'p, 'a, 's>,
    /// `export = value`
    statement: Option<StmtId>,
    value: Option<Vec<u8>>,
    names: Vec<ExportedName>,
    /// If `value` is a type too.
    as_type: Option<TypeParameters>,
}

impl<'p, 'a, 's> Assignment<'p, 'a, 's> {
    fn find(
        checker: &mut Checker<'_, '_>,
        importer: Importer<'_>,
        module: Sym,
        parsed: &'p Parsed<'a, 's>,
        build: &Build<'_>,
    ) -> Self {
        let hir = &parsed.hir;
        let is_commonjs = build.format == ResolutionMode::Require;
        let mut locals = Locals::new(parsed);
        let mut names = checker.exported_names(module);
        let (mut assignment, mut value) = (None, None);
        let mut stars = Vec::new();
        for statement in parsed.top_level() {
            match hir[statement].kind {
                StmtKind::ExportAssign(it) => {
                    (assignment, value) = (Some(statement), Some(parsed.expression(it).to_vec()));
                }
                StmtKind::ExportAsNamespace(_) if !is_commonjs => {
                    locals.edits.remove(parsed.text, parsed.range(statement));
                }
                StmtKind::ExportStar { alias, .. } if alias.is_none() => stars.push(statement),
                StmtKind::ExportDefault(_)
                | StmtKind::ExportNamed(_)
                | StmtKind::ExportStar { .. } => locals.stop_exporting(statement),
                _ if locals.is_exported(statement) => locals.stop_exporting(statement),
                _ => {}
            }
        }
        for star in stars.into_iter().filter(|_| is_commonjs) {
            let type_only = matches!(
                hir[star].kind,
                StmtKind::ExportStar {
                    type_only: true,
                    ..
                }
            );
            let mut added = module_of_star(checker, importer, parsed, star, build)
                .map_or(Vec::new(), |it| {
                    checker.names_exported_to(importer.file, it)
                });
            added.retain(|it| {
                it.name != b"default" && locals.extras.iter().all(|own| own.exported != it.name)
            });
            let items = added.iter().map(|it| (&it.name[..], &it.name[..], false));
            locals.import_instead(star, type_only, items);
            names.retain(|it| added.iter().all(|added| added.name != it.name));
            names.extend(added);
        }
        let as_type = match checker.module_exports_of(module) {
            ModuleExports::DefaultExport => {
                let default = (locals.extras.iter()).position(|it| it.exported == b"default");
                value = default.map(|at| locals.extras.remove(at).local);
                if let Some(value) = value.as_ref()
                    && checker.is_default_member_itself(module)
                {
                    locals.add(b"default", value, false);
                }
                let default = names.iter_mut().find(|it| it.name == b"default");
                default.and_then(|it| it.as_type.take())
            }
            _ => checker.type_parameters_of_module_value(module, None),
        };
        Assignment {
            locals,
            statement: assignment,
            value,
            names,
            as_type,
        }
    }

    fn write(self, checker: &mut Checker<'_, '_>, module: Sym, build: &Build<'_>) -> Exported {
        let Assignment {
            locals,
            statement,
            value,
            names,
            as_type,
        } = self;
        let Locals {
            parsed,
            mut edits,
            mut fresh,
            mut extras,
            ..
        } = locals;
        let hir = &parsed.hir;
        let by_name: FxHashMap<&[u8], &ExportedName> =
            names.iter().map(|it| (&it.name[..], it)).collect();
        let is_value = |extra: &Extra| {
            !extra.is_type_only && (by_name.get(&extra.exported[..])).is_none_or(|it| it.is_value)
        };

        let declarations = declarations_of(parsed, value.as_deref().unwrap_or_default());
        let is_declared_by = |is_meant: &dyn Fn(StmtKind) -> bool| {
            declarations.iter().any(|&it| is_meant(hir[it].kind))
        };
        let is_local = !declarations.is_empty()
            && !is_declared_by(&|it| matches!(it, StmtKind::Import(_) | StmtKind::ImportEquals(_)));
        // Only its own chunk adds the exports of the file to the value.
        let has_copies = checker.adds_exports_to_assigned_value(module)
            && checker.is_in_several_bundles(module.file);
        let merges_with_values = is_local
            && !has_copies
            && !is_declared_by(&|it| match it {
                StmtKind::Enum(it) => hir[it].flags.contains(Flags::CONST),
                it => matches!(it, StmtKind::Var(_)),
            });
        let members = members_of_namespaces(parsed, &declarations);
        let has_member = |name: &[u8]| {
            is_identifier(name)
                && value.is_some()
                && (!is_local
                    || members.contains(&name)
                    || is_declared_by(&|it| matches!(it, StmtKind::Enum(_))))
        };

        let is_itself = checker.is_default_member_itself(module);
        let has_marker = checker.has_es_module_marker(module);
        let default = extras.iter().position(|it| it.exported == b"default");
        if let (Some(at), Some(value), true) = (default, &value, is_itself) {
            extras[at].local.clone_from(value);
        }
        let needs_wrapper = value.is_none()
            || !merges_with_values && extras.iter().any(is_value)
            || !is_local && !extras.is_empty()
            || default.is_some() && !is_itself && !has_marker;
        // `export { a as default }` would be what `import a from` gets.
        let default_property = default.filter(|_| needs_wrapper && !has_marker);
        let default_property = default_property.map(|at| extras.remove(at));

        let mut tail: Vec<u8> = Vec::new();
        // Only a type of this file leaves a namespace that exports it without a value, so that a variable can have
        // its name.
        let as_local_type = |extra: &Extra, fresh: &mut FreshNames, tail: &mut Vec<u8>| {
            let declarations = declarations_of(parsed, &extra.local);
            let is_type = |it: &StmtId| match hir[*it].kind {
                StmtKind::Import(_) | StmtKind::ImportEquals(_) => false,
                StmtKind::Interface(_) | StmtKind::TypeAlias(_) => true,
                _ => parsed.only_declares_types(*it),
            };
            if !declarations.is_empty() && declarations.iter().all(is_type) {
                return Some(export_specifier(&extra.local, &extra.exported));
            }
            let parameters = by_name.get(&extra.exported[..])?.as_type.as_ref()?;
            let alias = fresh.like(parsed, &extra.exported);
            tail.extend(type_alias(&alias, &extra.local, parameters));
            Some(export_specifier(&alias, &extra.exported))
        };
        let is_commonjs = build.format == ResolutionMode::Require;
        let target = match value.as_ref().filter(|_| !needs_wrapper) {
            Some(value) => {
                // An `export { a }` can't merge with the member of that name (TS2323).
                let (mut declared, mut added): (Vec<&Extra>, Vec<&Extra>) = Default::default();
                for extra in &extras {
                    let member = declarations_of_member(parsed, &declarations, &extra.exported);
                    let is_only_value = |&it: &StmtId| {
                        matches!(hir[it].kind, StmtKind::Var(_) | StmtKind::Fn(_))
                            && parsed.names_bound_by(it).len() == 1
                    };
                    if member.is_empty() {
                        let statics = static_members(parsed, &declarations, &extra.exported);
                        (statics.into_iter().filter(|_| is_value(extra)))
                            .for_each(|it| edits.replace(it, b""));
                        added.push(extra);
                    } else if merges_with_values
                        && is_value(extra)
                        && member.iter().all(is_only_value)
                    {
                        (member.iter()).for_each(|&it| edits.remove(parsed.text, parsed.range(it)));
                        added.push(extra);
                    } else {
                        declared.push(extra);
                    }
                }
                let specifiers = added.iter().filter_map(|it| match merges_with_values {
                    true => Some(it.specifier()),
                    false => as_local_type(it, &mut fresh, &mut tail),
                });
                let specifiers: Vec<Vec<u8>> = specifiers.collect();
                tail.extend(namespace(value, &specifiers));
                for extra in declared {
                    let name = &extra.exported[..];
                    let member = declarations_of_member(parsed, &declarations, name);
                    let [has_value, has_type] =
                        [0, 1].map(|at| member.iter().any(|&it| meanings_of(parsed, it)[at]));
                    let (alias, mut member) = (fresh.like(parsed, name), Vec::new());
                    if is_value(extra) && !has_value && merges_with_values {
                        tail.extend(cat!(b"declare const ", alias, b": typeof "));
                        tail.extend(cat!(extra.local, b";\n"));
                        member.extend(cat!(b"    const ", name, b": typeof ", alias, b";\n"));
                    }
                    let as_type = by_name.get(name).and_then(|it| it.as_type.as_ref());
                    if let Some(parameters) = as_type.filter(|_| !has_type) {
                        tail.extend(type_alias(&alias, &extra.local, parameters));
                        member.extend(cat!(b"    ", type_alias(name, &alias, parameters)));
                    }
                    if !member.is_empty() {
                        tail.extend(cat!(b"declare namespace ", value, b" {\n", member, b"}\n"));
                    }
                }
                // `import * as a` and `import { a }` need a namespace or a variable before TypeScript 7.0 (TS2497).
                if is_commonjs
                    && is_local
                    && specifiers.is_empty()
                    && !is_declared_by(&|it| matches!(it, StmtKind::Var(_) | StmtKind::Module(_)))
                {
                    tail.extend(cat!(b"declare namespace ", value, b" {}\n"));
                }
                value.clone()
            }
            None => {
                let wrapper = fresh.like(parsed, b"exports");
                let mut parts: Vec<Vec<u8>> = value.iter().map(|it| cat!(b"typeof ", it)).collect();
                let values = extras.iter().filter(|it| is_value(it));
                let values: Vec<Vec<u8>> = values.map(Extra::specifier).collect();
                if !values.is_empty() {
                    let name = fresh.like(parsed, b"members");
                    tail.extend(namespace(&name, &values));
                    parts.push(cat!(b"typeof ", name));
                }
                if let Some(default) = &default_property {
                    parts.push(cat!(b"{\n    default: typeof ", default.local, b";\n}"));
                }
                let parts = parts.join(&b" & "[..]);
                tail.extend(cat!(b"declare const ", wrapper, b": ", parts, b";\n"));
                let mut types: Vec<Vec<u8>> = (extras.iter())
                    .filter_map(|it| as_local_type(it, &mut fresh, &mut tail))
                    .collect();
                if let Some(value) = &value {
                    if let Some(parameters) = &as_type {
                        tail.extend(type_alias(&wrapper, value, parameters));
                    }
                    for member in &names {
                        if let Some(parameters) = &member.as_type
                            && !member.is_out_of_reach
                            && member.name != b"default"
                            && has_member(&member.name)
                            && extras.iter().all(|it| it.exported != member.name)
                        {
                            let alias = fresh.like(parsed, &member.name);
                            let of = cat!(value, b".", member.name);
                            tail.extend(type_alias(&alias, &of, parameters));
                            types.push(export_specifier(&alias, &member.name));
                        }
                    }
                }
                tail.extend(namespace(&wrapper, &types));
                wrapper
            }
        };

        let assignment = match is_commonjs {
            true => cat!(b"export = ", target, b";"),
            false => cat!(b"export default ", target, b";"),
        };
        match statement {
            Some(statement) => edits.replace(parsed.range(statement), assignment),
            None => tail.extend(cat!(assignment, b"\n")),
        }
        let mut text = edits.apply(parsed.text).0;
        let mut optional = Vec::new();
        if !tail.is_empty() || !is_commonjs {
            end_line(&mut text);
        }
        text.extend(tail);
        if is_commonjs {
            return Exported {
                text,
                ..Default::default()
            };
        }

        let imported_module = declarations.iter().find(|&&it| match hir[it].kind {
            StmtKind::Import(it) => {
                hir[it].namespace.is_some()
                    && value.as_deref() == Some(parsed.name(hir[it].namespace))
            }
            StmtKind::ImportEquals(it) => matches!(hir[it].target, ImportEqualsTarget::Require(_)),
            _ => false,
        });
        let imported_module = imported_module.and_then(|&it| parsed.specifier_after(hir[it].start));
        let without_value = checker.exports_without_value(module);
        if let Some((start, end)) = imported_module {
            let specifier = parsed.slice(start, end);
            text.extend(cat!(b"export * from ", specifier, b";\n"));
            let names = without_value.iter().filter(|it| is_identifier(it));
            text.extend(export_types_from(
                &names.cloned().collect::<Vec<_>>(),
                specifier,
            ));
        }
        let export = |name: &[u8], specifier: &[u8]| {
            let is_missing = without_value.iter().any(|it| it == name);
            let modifier: &[u8] = match is_missing && !specifier.starts_with(b"type ") {
                true => b"type ",
                false => b"",
            };
            cat!(b"export { ", modifier, specifier, b" };\n")
        };
        let mut add = |name: &[u8], statements: Vec<u8>| {
            let start = text.len() as u32;
            text.extend(statements);
            optional.push(OptionalExport {
                name: name.to_vec(),
                // `import()` would call `then` on the namespace.
                is_public: is_identifier(name) && name != b"then" && name != AUGMENTED,
                start,
                end: text.len() as u32,
            });
        };
        for extra in extras.iter().filter(|it| it.exported != b"default") {
            add(&extra.exported, export(&extra.exported, &extra.specifier()));
        }
        if let Some(value) = &value {
            let local = fresh.like(parsed, b"assigned");
            let import = cat!(b"import ", local, b" = ", value, b";\n");
            let specifier = cat!(b"type ", export_specifier(&local, AUGMENTED));
            add(AUGMENTED, cat!(import, export(AUGMENTED, &specifier)));
        }
        for member in names.iter().filter(|_| imported_module.is_none()) {
            let name = &member.name[..];
            if name == b"default"
                || member.is_out_of_reach
                || extras.iter().any(|it| it.exported == name)
            {
                continue;
            }
            let of = (value.as_ref().filter(|_| has_member(name))).map(|it| cat!(it, b".", name));
            let local = fresh.like(parsed, name);
            let mut statements = Vec::new();
            match of {
                Some(of) if member.can_be_aliased => {
                    statements.extend(cat!(b"import ", local, b" = ", of, b";\n"));
                }
                of => {
                    if member.is_value {
                        statements.extend(declare_property(&local, &target, name));
                    }
                    if let (Some(of), Some(parameters)) = (of, &member.as_type) {
                        statements.extend(type_alias(&local, &of, parameters));
                    }
                }
            }
            if !statements.is_empty() {
                let specifier = export_specifier(&local, name);
                add(name, cat!(statements, export(name, &specifier)));
            }
        }
        Exported {
            text,
            optional,
            warnings: Vec::new(),
        }
    }
}

pub(super) fn declare_property(local: &[u8], object: &[u8], name: &[u8]) -> Vec<u8> {
    cat!(
        b"declare const ",
        local,
        b": (typeof ",
        object,
        b")[",
        quoted(name),
        b"];\n"
    )
}

fn exported_by_namespaces(parsed: &Parsed<'_, '_>, declarations: &[StmtId]) -> Vec<StmtId> {
    let hir = &parsed.hir;
    let blocks = declarations.iter().filter_map(|&it| match hir[it].kind {
        StmtKind::Module(it) if matches!(hir[it].name, ModuleName::Ident(_)) => Some(hir[it].body),
        _ => None,
    });
    let exported = blocks.flat_map(|body| {
        let exports_all = !has_export_declarations(hir, body);
        hir.ids(body).filter(move |&it| {
            exports_all
                || parsed.modifiers(it).contains(Flags::EXPORT)
                || matches!(hir[it].kind, StmtKind::ExportNamed(_))
        })
    });
    exported.collect()
}

fn members_declared_by<'a>(parsed: &Parsed<'a, '_>, statement: StmtId) -> Vec<&'a [u8]> {
    let hir = &parsed.hir;
    match hir[statement].kind {
        StmtKind::ExportNamed(it) => (hir[it].items.iter())
            .map(|it| parsed.name(hir[it].exported))
            .collect(),
        _ => parsed.names_bound_by(statement),
    }
}

fn members_of_namespaces<'a>(parsed: &Parsed<'a, '_>, declarations: &[StmtId]) -> Vec<&'a [u8]> {
    let statements = exported_by_namespaces(parsed, declarations).into_iter();
    (statements.flat_map(|it| members_declared_by(parsed, it))).collect()
}

fn static_members(
    parsed: &Parsed<'_, '_>,
    declarations: &[StmtId],
    name: &[u8],
) -> Vec<(u32, u32)> {
    let hir = &parsed.hir;
    let classes = declarations.iter().filter_map(|&it| match hir[it].kind {
        StmtKind::Class(it) => Some(hir[it].members),
        _ => None,
    });
    (classes.flat_map(|it| it.iter()).map(|it| &hir[it]))
        .filter(|it| {
            it.flags.contains(Flags::STATIC)
                && it.key.name().is_some_and(|it| parsed.name(it) == name)
        })
        .map(|it| (it.loc.pos, it.loc.end))
        .collect()
}

fn declarations_of_member(
    parsed: &Parsed<'_, '_>,
    declarations: &[StmtId],
    name: &[u8],
) -> Vec<StmtId> {
    let mut statements = exported_by_namespaces(parsed, declarations);
    statements.retain(|&it| members_declared_by(parsed, it).contains(&name));
    statements
}
