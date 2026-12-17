//! Writes the registry. In `createRegistry()`, for the copy with the number 7:
//!
//! - `n7` is what registry.js links and evaluates for an import, and `c7` what runs a CommonJS or JSON file
//! - `x7` holds a function for each variable that other copies read, and `o7` is the namespace object
//! - `m7` is the `module` of a CommonJS or JSON file, `d7` the same once it has ended, and `v7_0` an imported member
//! - `r7()` is `require()` and `i7()` is `import()`

use std::fmt::Write;

use bun_ast::Loader;
use bun_core::fmt::format_json_string_utf8;
use bun_sema::atom::{Atom, known};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{CodeAnswer, ComputedTargets, FileId};
use bun_sema::util::SharedSort;

use super::factory::{Factory, written_range};
use super::plan::{
    Copy, Entry, Form, Imported, Planner, Value, find_written_call, is_import_statement,
};
use super::{LINKS, Plan, Rewrite, Role, SPECIFIER, WrittenFile};
use crate::load::contents::worker_entries::write_url_of_module;
use crate::load::sources::parsed_source;

pub(super) fn quote(text: &[u8]) -> String {
    format_json_string_utf8(text, Default::default()).to_string()
}

#[derive(Default)]
pub(super) struct Needs {
    pub variables: Vec<Entry>,
    members: Vec<Atom>,
    is_required: bool,
    is_imported_by_call: bool,
    is_imported: bool,
    has_namespace: bool,
    /// The properties of the namespace, and the calls that add the names behind an `export *`.
    namespace: (String, String),
}

pub(super) struct Writer<'p, 'i, 's> {
    pub planner: &'p Planner<'i, 's>,
    pub needs: Vec<Needs>,
    unwritten_namespaces: Vec<usize>,
    /// For `require()` and for `import()`.
    has_finder_of_unknown_names: [bool; 2],
    finders: String,
}

fn place_in<T: PartialEq>(list: &mut Vec<T>, item: T) -> usize {
    list.iter().position(|it| *it == item).unwrap_or_else(|| {
        list.push(item);
        list.len() - 1
    })
}

impl<'p, 'i, 's> Writer<'p, 'i, 's> {
    pub(super) fn new(planner: &'p Planner<'i, 's>) -> Self {
        Writer {
            planner,
            needs: planner.copies.iter().map(|_| Needs::default()).collect(),
            unwritten_namespaces: Vec::new(),
            has_finder_of_unknown_names: [false; 2],
            finders: String::new(),
        }
    }

    pub(super) fn quote(&self, name: Atom) -> String {
        quote(self.planner.input.files.atoms.bytes(name))
    }

    pub(super) fn path(&self, file: FileId) -> String {
        quote(self.planner.input.sources.public_path(file))
    }

    #[optimize(size)]
    pub(super) fn read(&mut self, value: Value) -> String {
        match value {
            Value::Own(number, entry) => {
                let place = place_in(&mut self.needs[number].variables, entry);
                format!("x{number}.e{place}()")
            }
            Value::Namespace(number) => {
                if !std::mem::replace(&mut self.needs[number].has_namespace, true) {
                    self.unwritten_namespaces.push(number);
                }
                format!("o{number}")
            }
            Value::OfCommonJs(number, name) => {
                let place = place_in(&mut self.needs[number].members, name);
                format!("v{number}_{place}")
            }
            Value::OfNamespace(number, name) => {
                format!(
                    "{}[{}]",
                    self.read(Value::Namespace(number)),
                    self.quote(name)
                )
            }
            Value::Ambiguous | Value::Missing => "undefined".to_owned(),
        }
    }

    /// A function that loads the copy for `file`.
    #[optimize(size)]
    pub(super) fn loader(
        &mut self,
        file: Option<FileId>,
        target: usize,
        is_import: bool,
    ) -> String {
        let planner = self.planner;
        let copy = &planner.copies[target];
        if is_import || copy.form == Form::Module {
            self.read(Value::Namespace(target));
        }
        let needs = &mut self.needs[target];
        if is_import {
            (needs.is_imported, needs.is_imported_by_call) = (true, true);
            return format!("i{target}");
        }
        needs.is_required = true;
        match file.filter(|_| super::factory::shows_module(planner, target)) {
            None => format!("r{target}"),
            Some(file) => {
                let path = self.path(file);
                let exports = match planner.number_of(file) {
                    Some(it) if planner.copies[it].form == Form::CommonJs => {
                        format!("m{it}?.exports")
                    }
                    _ => "undefined".to_owned(),
                };
                format!(
                    "()=>r{target}({{id:{path},filename:{path},get exports(){{return {exports}??{{}}}}}})"
                )
            }
        }
    }

    /// A function that takes the path or the URL of a module, and returns the loader of its copy if there is one.
    #[optimize(size)]
    pub(super) fn finder(&mut self, file: FileId, site: usize) -> Option<String> {
        let planner = self.planner;
        let is_import = matches!(
            planner.sites(file)[site].kind,
            ImportSiteKind::ImportCall(_)
        );
        let name = format!("f{}", self.finders.len());
        let (name, requirer, targets): (_, _, Vec<usize>) = match planner.answer(file, site) {
            CodeAnswer::File(target) => {
                let loader = self.loader(Some(file), planner.number_of(target)?, is_import);
                let _ = writeln!(self.finders, "const {name}=()=>{loader};");
                return Some(name);
            }
            CodeAnswer::Computed(ComputedTargets::Modules { files, .. }) => {
                let targets: Vec<_> = files
                    .iter()
                    .filter_map(|&it| planner.number_of(it))
                    .collect();
                targets.first()?;
                (name, Some(file), targets)
            }
            CodeAnswer::Computed(ComputedTargets::All { .. }) => {
                let which = usize::from(is_import);
                let name = format!("any{which}");
                if std::mem::replace(&mut self.has_finder_of_unknown_names[which], true) {
                    return Some(name);
                }
                let is_found =
                    |&it: &usize| planner.is_found_by_unknown_name(planner.copies[it].file);
                (
                    name,
                    None,
                    (0..planner.copies.len()).filter(is_found).collect(),
                )
            }
            _ => return None,
        };
        let mut cases = String::new();
        for target in targets {
            let path = planner
                .input
                .sources
                .public_path(planner.copies[target].file);
            if is_import && let Some(url) = write_url_of_module(path) {
                let _ = write!(cases, "case {}:", quote(&url));
            }
            let loader = self.loader(requirer, target, is_import);
            let _ = write!(cases, "case {}:return {loader};", quote(path));
        }
        let _ = writeln!(
            self.finders,
            "const {name}=path=>{{switch(path){{{cases}}}}};"
        );
        Some(name)
    }

    #[optimize(size)]
    fn write_namespace(&mut self, number: usize) {
        let planner = self.planner;
        let atoms = &planner.input.files.atoms;
        let (mut properties, mut additions) = (String::new(), String::new());
        let mut names: Vec<Vec<u8>> = Vec::new();
        let mut reached = vec![number];
        let mut next = 0;
        while let Some(&from) = reached.get(next) {
            next += 1;
            let copy = &planner.copies[from];
            names.extend(copy.exports.keys().map(|&it| atoms.bytes(it).to_vec()));
            for &site in &copy.stars {
                if let Some(target) = planner.find_module_behind_star(from, site) {
                    place_in(&mut reached, target);
                } else {
                    let source =
                        self.read(planner.resolve_import(from, Imported { site, name: None }));
                    let _ = write!(additions, "addNames(o{number},{source}??{{}});");
                }
            }
        }
        names.shared_sort_unstable();
        names.dedup();
        for name in names {
            let value = planner.resolve_export(number, atoms.intern(&name), &mut Vec::new());
            if !matches!(value, Value::Ambiguous | Value::Missing) {
                let _ = write!(
                    properties,
                    "get {}(){{return {}}},",
                    quote(&name),
                    self.read(value)
                );
            }
        }
        self.needs[number].namespace = (properties, additions);
    }

    #[optimize(size)]
    fn write_module(&self, out: &mut String, k: usize, links: &str) {
        let planner = self.planner;
        let (copy, needs) = (&planner.copies[k], &self.needs[k]);
        let (mut requests, mut imports_shared_code) = (Vec::new(), false);
        for (index, site) in planner.sites(copy.file).iter().enumerate() {
            match planner.target(copy.file, index) {
                _ if !is_import_statement(site.kind) => {}
                Some(target) => _ = place_in(&mut requests, format!("n{target}")),
                None => {
                    let answer = planner.answer(copy.file, index);
                    imports_shared_code |=
                        matches!(answer, CodeAnswer::File(_) | CodeAnswer::External { .. });
                }
            }
        }
        let specifier = format!("\"{SPECIFIER}{k}\"");
        let (mut namespace, mut add_star_names) = (String::new(), "undefined".to_owned());
        if needs.has_namespace {
            let (properties, additions) = &needs.namespace;
            let prototype = if needs.is_required {
                "{__proto__:null}"
            } else {
                "null"
            };
            let _ = write!(namespace, "o{k}={{__proto__:{prototype},{properties}}};");
            match additions.is_empty() {
                true => _ = write!(namespace, "finishNamespace(o{k});"),
                false => add_star_names = format!("()=>{{{additions}finishNamespace(o{k})}}"),
            }
        }
        let cycle = match copy.import_cycle {
            Some(it) => {
                let _ = write!(out, "var y{it};");
                format!("y{it}??={{root:undefined}}")
            }
            None => "undefined".to_owned(),
        };
        let (factory, import_shared) = match imports_shared_code {
            true => (
                format!("(b{k}??require({specifier}).default)"),
                format!("async()=>{{b{k}=(await import({specifier})).default}}"),
            ),
            false => (
                format!("(0,require({specifier}).default)"),
                "undefined".to_owned(),
            ),
        };
        let awaits = planner
            .input
            .files
            .analysis(copy.file)
            .has_live_top_level_await;
        let requests = requests.join(",");
        let _ = writeln!(
            out,
            "var x{k},o{k},b{k},d{k};const n{k}=new Module(files[{k}],()=>{{{namespace}return {factory}({{set(x){{x{k}=x}},{links}}})}},\
             ()=>[{requests}],{cycle},{awaits},{import_shared},{add_star_names});"
        );
        if needs.is_required {
            let name = planner.input.files.atoms.intern(b"module.exports");
            let own = if copy.exports.contains_key(&name) {
                format!("o{k}[\"module.exports\"]??")
            } else {
                String::new()
            };
            let _ = writeln!(
                out,
                "const r{k}=()=>{{if(d{k}!==undefined)return d{k};requireModule(n{k},{});\
                 Object.defineProperty(Object.getPrototypeOf(o{k}),\"__esModule\",{{value:true}});\
                 return n{k}.hasEnded?d{k}={own}o{k}:o{k}}};",
                self.path(copy.file)
            );
        }
    }

    #[optimize(size)]
    fn write_commonjs(&self, out: &mut String, k: usize, links: &str) {
        let (copy, needs) = (&self.planner.copies[k], &self.needs[k]);
        let _ = writeln!(
            out,
            "var m{k},d{k},p{k};const c{k}=new CommonJS(files[{k}],()=>{{require(\"{SPECIFIER}{k}\")({{parent:p{k},set(m){{m{k}=m}},{links}}});d{k}=m{k}}}),\
             r{k}=parent=>(d{k}??(p{k}=parent,c{k}.evaluate(),m{k})).exports;"
        );
        if !needs.is_imported {
            return;
        }
        let ignores_marker =
            copy.form == Form::Json || self.planner.input.files.is_package_type_module(copy.file);
        let marker = if ignores_marker {
            "false"
        } else {
            "e?.__esModule"
        };
        let mut copies = String::new();
        for (place, &name) in needs.members.iter().enumerate() {
            let _ = write!(out, "var v{k}_{place};");
            let _ = match name == known::default {
                true => write!(copies, "v{k}_{place}=d;"),
                false => write!(copies, "v{k}_{place}=e?.[{}];", self.quote(name)),
            };
        }
        if needs.has_namespace {
            let named = if copy.form == Form::Json {
                "Array.isArray(e)?null:e"
            } else {
                "e"
            };
            let _ = write!(copies, "o{k}=namespaceOfExports({named},d,marker)");
        }
        let _ = writeln!(
            out,
            "var o{k};const n{k}=new CommonJS(undefined,()=>{{const e=r{k}(),marker={marker},d=marker&&\"default\" in e?e.default:e;{copies}}});"
        );
    }

    #[optimize(size)]
    pub(super) fn write(mut self, asking: &[(FileId, usize)]) -> Plan {
        let planner = self.planner;
        let (files, host) = (planner.input.files, planner.input.host);
        let mut text = include_str!("registry.js").to_owned();
        let mut loads = String::new();
        let mut shared: Vec<(Vec<u8>, WrittenFile)> = Vec::new();
        for (index, &(file, site)) in asking.iter().enumerate() {
            let hir = files.hir(file);
            let call = find_written_call(hir, &planner.sites(file)[site]);
            let (Some(call), Some(finder)) = (call, self.finder(file, site)) else {
                continue;
            };
            let _ = write!(loads, "s{index}:{finder},");
            let test = if planner.runs_on_threads_alone(file, call) {
                ""
            } else {
                "if($isOnSpawnedThread())"
            };
            let _ = writeln!(
                text,
                "export function s{index}(){{{test}return loadsOfThread().s{index}}}"
            );
            let path = files.module(file).file_name();
            if shared.last().is_none_or(|it| it.0 != path) {
                let is_module = files.analysis(file).module_format == ModuleFormat::Esm;
                let appended = match is_module {
                    true => format!("\n// @ts-ignore\n;import * as {LINKS} from \"{SPECIFIER}\""),
                    false => format!(
                        "\n// @ts-ignore\n;function {LINKS}(){{return require(\"{SPECIFIER}\")}}"
                    ),
                };
                let mut written = WrittenFile::new(
                    Role::Asks,
                    planner.input.sources.loader(file),
                    appended.into_bytes(),
                );
                written.calls_links = !is_module;
                shared.push((path.to_vec(), written));
            }
            let name = files.atoms.intern(format!("s{index}").as_bytes());
            let last = shared.len() - 1;
            shared[last]
                .1
                .rewrites
                .insert(written_range(hir, call), Rewrite::Ask(name));
        }
        let mut factories = Vec::new();
        for (number, copy) in planner.copies.iter().enumerate() {
            for (index, site) in planner.sites(copy.file).iter().enumerate() {
                if let Some(target) = planner.target(copy.file, index) {
                    self.needs[target].is_imported |= is_import_statement(site.kind);
                }
            }
            factories.push(Factory::new(&mut self, number));
        }
        while let Some(number) = self.unwritten_namespaces.pop() {
            self.write_namespace(number);
        }
        let runs_alone = |it: &Copy| {
            it.form != Form::Json
                && crate::load::is_in_node_modules(files.module(it.file).file_name())
        };
        let marks: String = planner
            .copies
            .iter()
            .map(|it| if runs_alone(it) { '1' } else { '0' })
            .collect();
        let _ = writeln!(
            text,
            "const files=[];for(const mark of \"{marks}\")files.push(mark===\"1\"?{{}}:undefined);"
        );
        text.push_str("function createRegistry(){\n");
        for (k, factory) in factories.iter().enumerate() {
            match planner.copies[k].form {
                Form::Module => self.write_module(&mut text, k, &factory.links),
                Form::CommonJs | Form::Json => self.write_commonjs(&mut text, k, &factory.links),
            }
            if self.needs[k].is_imported_by_call {
                let _ = writeln!(text, "const i{k}=async()=>(await importModule(n{k}),o{k});");
            }
        }
        let _ = writeln!(text, "{}return{{{loads}}}}}", self.finders);
        let finish = |factory: Factory<'_, 's>| {
            let file = factory.file;
            let path = host.file_of_module(files.module(file).file_name());
            // Two forms of a file have one path.
            let with_query = parsed_source(files, file).and_then(|it| it.file_with_query.as_ref());
            let mut query = with_query.map_or_else(Vec::new, |it| it.query.to_vec());
            if planner.input.sources.is_second_form(file) {
                query.extend_from_slice(format!("?{}", factory.number).as_bytes());
            }
            (path.to_vec(), query, factory.finish(&self))
        };
        let main = files.module(planner.input.sources.entry_points()[0].file);
        let path = [
            &host.directory_of(main.file_name())[..],
            b"/bun-thread-modules",
        ]
        .concat();
        Plan {
            registry: (
                path,
                Vec::new(),
                WrittenFile::new(Role::Registry, Loader::Js, text.into_bytes()),
            ),
            factories: factories.into_iter().map(finish).collect(),
            asking: shared,
        }
    }
}
