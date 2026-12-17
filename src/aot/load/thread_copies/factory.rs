//! Writes the factory of a file: a header, the file's text without its imports and exports, and a footer.

use std::fmt::Write;

use bun_ast::Loader;
use bun_core::strings;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, BindingKind, Bound, CodeUnit, CommonJsVariable, Decl, Parent, SymbolId,
};
use bun_sema::check::spans::skip_trivia;
use bun_sema::fold::{Constant, Decisions, FoldedValue};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, File, Flags, ImportEqualsTarget, ImportId, ImportPhase, ModifierKind,
    StmtId, StmtKind, UnOp,
};
use bun_sema::import_sites::{ImportSiteKind, ImportSpecifier, JsxImportSet};
use bun_sema::program::{CodeAnswer, FileId};
use rustc_hash::FxHashMap;

use super::plan::{Entry, Form, Imported, Planner, Value, find_written_call};
use super::registry::{Writer, quote};
use super::{DEFAULT, LINKS, NEVER, Rewrite, Role, WrittenFile};
use crate::load::bundled_commonjs::{blank_commonjs_wrapper, is_bundled_commonjs};
use crate::load::text_for_json_parse::is_taken_by_json_parse;

/// Fits in the place of the `export` of `export =`.
const ASSIGNED: &str = "$bun$e";

pub(super) fn written_range(hir: &File<'_>, expression: ExprId) -> (u32, u32) {
    let start = hir.written_position(hir[expression].pos);
    (
        start,
        start + hir[expression].end.saturating_sub(hir[expression].pos),
    )
}

fn evaluated_names(hir: &File<'_>, bound: &Bound<'_>) -> Vec<(ExprId, Binding)> {
    let all = (0..hir.exprs.len() as u32).map(ExprId);
    let names = all
        .filter(|&it| matches!(hir[it].kind, ExprKind::Ident(_)) && bound.is_evaluated_ident(it));
    names.map(|it| (it, bound.binding(it))).collect()
}

/// `typeof module` or `require.main === module`, and what it is.
fn find_folded_use(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    name: ExprId,
) -> Option<(ExprId, Constant)> {
    let Parent::Expr(user) = bound.parent_of_expr(name) else {
        return None;
    };
    let has_no_effect = matches!(
        hir[user].kind,
        ExprKind::Unary {
            op: UnOp::Typeof,
            ..
        } | ExprKind::Binary {
            op: BinOp::EqEq | BinOp::EqEqEq | BinOp::NotEq | BinOp::NotEqEq,
            ..
        }
    );
    match decisions.constant(hir, user) {
        FoldedValue::Constant(constant) if has_no_effect => Some((user, constant)),
        _ => None,
    }
}

/// Whether the file can see more of its `module` than `exports`.
pub(super) fn shows_module(planner: &Planner<'_, '_>, number: usize) -> bool {
    let (files, copy) = (planner.input.files, &planner.copies[number]);
    let (hir, bound) = (files.hir(copy.file), files.bound(copy.file));
    let decisions = &files.analysis(copy.file).decisions;
    let shows = |&(name, binding): &(ExprId, Binding)| {
        binding == Binding::CommonJs(CommonJsVariable::Module)
            && !decisions.is_dead_expr(name)
            && !matches!(bound.parent_of_expr(name), Parent::Expr(user)
                if matches!(hir[user].kind, ExprKind::Dot { name: known::exports, .. } | ExprKind::Unary { .. }))
            && find_folded_use(hir, bound, decisions, name).is_none()
    };
    copy.form == Form::CommonJs
        && (bound.file_uses_arguments()
            || !bound.runtime.eval_scopes().is_empty()
            || bound.ident_bindings().iter().any(shows))
}

pub(super) struct Factory<'f, 's> {
    pub number: usize,
    pub file: FileId,
    hir: &'f File<'s>,
    bound: &'f Bound<'s>,
    /// The properties of `$bun$`, as the registry writes them.
    pub links: String,
    link_count: usize,
    /// The statements that import shared modules.
    shared_imports: String,
    /// The declarations of what it imports from copies.
    constants: String,
    linked_jsx: JsxImportSet,
    assigns_exports: bool,
    written: WrittenFile,
}

impl<'f, 's> Factory<'f, 's> {
    #[optimize(size)]
    pub(super) fn new(writer: &mut Writer<'_, 'f, 's>, number: usize) -> Self {
        let planner = writer.planner;
        let (files, file) = (planner.input.files, planner.copies[number].file);
        let hir = files.hir(file);
        let text = &hir.text[..hir.written_text_end() as usize];
        let unwrapped = is_bundled_commonjs(text).then(|| blank_commonjs_wrapper(text));
        let text = match planner.copies[number].form {
            Form::Json => planner
                .input
                .host
                .read_source(files.module(file).file_name())
                .into_owned(),
            _ => unwrapped.flatten().unwrap_or_else(|| text.to_vec()),
        };
        let mut factory = Factory {
            number,
            file,
            hir,
            bound: files.bound(file),
            links: String::new(),
            link_count: 0,
            shared_imports: String::new(),
            constants: String::new(),
            linked_jsx: JsxImportSet::default(),
            assigns_exports: false,
            written: WrittenFile::new(Role::None, planner.input.sources.loader(file), text),
        };
        if planner.copies[number].form != Form::Json {
            factory.link_imports(writer);
            factory.link_loads(writer);
            for statement in hir.ids::<StmtId>(hir.body) {
                factory.remove_module_syntax(writer, statement);
            }
        }
        factory
    }

    fn add_link(&mut self, function: &str) -> String {
        let name = format!("l{}", self.link_count);
        self.link_count += 1;
        let _ = write!(self.links, "{name}:{function},");
        name
    }

    fn rewrite(&mut self, expression: ExprId, rewrite: Rewrite) {
        (self.written.rewrites).insert(written_range(self.hir, expression), rewrite);
    }

    /// `"specifier" with { .. }`
    fn write_source(
        &self,
        writer: &Writer<'_, '_, '_>,
        specifier: Atom,
        attributes: ExprId,
    ) -> String {
        let mut text = writer.quote(specifier);
        if attributes.is_some()
            && let ExprKind::Object(properties) = self.hir[attributes].kind
        {
            text.push_str(" with{");
            for property in properties.iter().map(|it| self.hir[it]) {
                if let bun_sema::hir::PropKey::Name(key) = property.key
                    && let ExprKind::String(value) = self.hir[property.value].kind
                {
                    let _ = write!(text, "{}:{},", writer.quote(key), writer.quote(value));
                }
            }
            text.push('}');
        }
        text
    }

    fn write_source_of_site(&self, writer: &Writer<'_, '_, '_>, site: usize) -> String {
        let site = writer.planner.sites(self.file)[site];
        let ImportSpecifier::Constant(specifier) = site.specifier else {
            unreachable!("a statement names one module");
        };
        self.write_source(writer, specifier, site.attributes)
    }

    fn import_shared(
        &mut self,
        writer: &Writer<'_, '_, '_>,
        source: &str,
        import: Option<ImportId>,
        name: Option<Atom>,
        local: &str,
    ) {
        let clause = match (import.map(|it| self.hir[it].phase), name) {
            (Some(ImportPhase::Source), _) => format!("source {local}"),
            (Some(ImportPhase::Defer), _) => format!("defer * as {local}"),
            (_, None) => format!("* as {local}"),
            (_, Some(known::default)) => local.to_owned(),
            (_, Some(name)) => format!("{{{} as {local}}}", writer.quote(name)),
        };
        let _ = write!(self.shared_imports, "import {clause} from {source};");
    }

    /// The build adds statements of its own, and adds them again to the factory.
    fn is_written(&self, statement: StmtId) -> bool {
        let StmtKind::Import(import) = self.hir[statement].kind else {
            return true;
        };
        let (start, end) = (self.hir[statement].start, self.hir[statement].loc.end);
        let text = self.hir.text.get(start as usize..end as usize);
        let rest = text.and_then(|it| it.strip_prefix(b"import"));
        self.hir[import].stmt == statement && rest.is_some_and(|it| !it.starts_with(b"."))
    }

    fn name_of(&self, writer: &Writer<'_, '_, '_>, symbol: SymbolId) -> String {
        let symbol = self.bound.symbol(symbol);
        let own_name = symbol.decls.iter().find_map(|&it| match it {
            Decl::Fn(function) => Some(self.hir[function].name),
            Decl::Class(class) => Some(self.hir[class].name),
            _ => None,
        });
        match own_name.filter(|it| it.is_some()).unwrap_or(symbol.name) {
            known::default => DEFAULT.to_owned(),
            name => bstr::BStr::new(writer.planner.input.files.atoms.bytes(name)).to_string(),
        }
    }

    #[optimize(size)]
    fn link_imports(&mut self, writer: &mut Writer<'_, '_, '_>) {
        let planner = writer.planner;
        let (hir, bound, file) = (self.hir, self.bound, self.file);
        let files = planner.input.files;
        let (analysis, cycle) = (files.analysis(file), planner.copies[self.number].cycle);
        for (index, site) in analysis.import_sites.iter().enumerate() {
            let evaluates = match site.kind {
                ImportSiteKind::Import(it) => {
                    hir[it].phase == ImportPhase::Evaluation && self.is_written(hir[it].stmt)
                }
                kind => matches!(
                    kind,
                    ImportSiteKind::ExportFrom(_) | ImportSiteKind::ExportStar(_)
                ),
            };
            let answer = planner.answer(file, index);
            if evaluates
                && planner.target(file, index).is_none()
                && matches!(answer, CodeAnswer::File(_) | CodeAnswer::External { .. })
            {
                let source = self.write_source_of_site(writer, index);
                let _ = write!(self.shared_imports, "import {source};");
            }
        }
        let names = evaluated_names(hir, bound);
        let mut is_read = vec![false; bound.symbols.len()];
        for &(_, binding) in &names {
            if let Binding::Symbol(symbol) = binding {
                is_read[symbol.idx()] = true;
            }
        }
        // For each import from a copy, the link that a use of it calls in place of reading a constant.
        let mut linked: FxHashMap<SymbolId, Option<Atom>> = FxHashMap::default();
        let locals = bound.scopes[bound.top_scope(hir, CodeUnit::File).idx()].locals;
        for &(_, symbol) in bound.table(locals) {
            let Some((import, name)) = planner.find_import(file, symbol) else {
                continue;
            };
            if hir[import].type_only
                || analysis.unused_import_symbols.contains(&symbol)
                || !self.is_written(hir[import].stmt)
            {
                continue;
            }
            let local = self.name_of(writer, symbol);
            let is_read = is_read[symbol.idx()];
            let site = planner.find_loaded_site(file, ImportSiteKind::Import(import));
            let Some(site) = site.filter(|&it| planner.target(file, it).is_some()) else {
                if site.is_some() || is_read {
                    let source =
                        self.write_source(writer, hir[import].spec, hir[import].attributes);
                    self.import_shared(writer, &source, Some(import), name, &local);
                }
                continue;
            };
            let value = planner.resolve_import(self.number, Imported { site, name });
            let mut read = writer.read(value);
            if let Value::OfCommonJs(target, name) = value
                && name != known::default
                && is_read
            {
                let (name, path) = (writer.quote(name), writer.path(planner.copies[target].file));
                read = format!(
                    "{read}??(d{target}&&!({name} in Object(d{target}.exports))?missingExport({name},{path}):{read})"
                );
            }
            let link = self.add_link(&format!("()=>{read}"));
            // JSX, decorator metadata and eval() find the constant even if every name is rewritten.
            let _ = match cycle {
                None => write!(self.constants, "const {local}={LINKS}.{link}();"),
                Some(_) if matches!(value, Value::OfCommonJs(..) | Value::Namespace(_)) => {
                    write!(self.constants, "const {local}={LINKS}.{link}();")
                }
                Some(_)
                    if hir.is_js()
                        && hir.jsx.is_empty()
                        && bound.runtime.eval_scopes().is_empty() =>
                {
                    write!(self.constants, "const {local}=void 0;")
                }
                Some(_) => write!(
                    self.constants,
                    "const {local}=(()=>{{try{{return {LINKS}.{link}()}}catch{{}}}})();"
                ),
            };
            let is_live = cycle.is_some() || !planner.is_settled(value);
            linked.insert(symbol, is_live.then(|| files.atoms.intern(link.as_bytes())));
        }
        for (name, binding) in names {
            match binding {
                Binding::Symbol(symbol) if let Some(&link) = linked.get(&symbol) => {
                    if bound.get_assignment_target(hir, name).is_some() {
                        continue;
                    }
                    if let FoldedValue::Constant(constant) = analysis.decisions.constant(hir, name)
                    {
                        self.rewrite(name, Rewrite::Constant(constant));
                    } else if let Some(link) = link {
                        self.rewrite(name, Rewrite::Link(link));
                    }
                }
                Binding::CommonJs(CommonJsVariable::Module | CommonJsVariable::Exports) => {
                    if let Some((user, constant)) =
                        find_folded_use(hir, bound, &analysis.decisions, name)
                    {
                        self.rewrite(user, Rewrite::Constant(constant));
                    }
                }
                _ => {}
            }
        }
        for import in analysis.jsx_imports.iter() {
            let Some(site) = planner.find_loaded_site(file, import.site_kind()) else {
                continue;
            };
            let (Some(target), ImportSpecifier::Constant(specifier)) = (
                planner.target(file, site),
                analysis.import_sites[site].specifier,
            ) else {
                continue;
            };
            let name = files.atoms.intern(import.export_name());
            let key = writer.quote(name);
            let read = match planner.copies[self.number].form {
                Form::Module => writer.read(planner.resolve_import(
                    self.number,
                    Imported {
                        site,
                        name: Some(name),
                    },
                )),
                _ => format!("{}()[{key}]", writer.loader(None, target, false)),
            };
            let _ = write!(self.links, "{key}:()=>{read},");
            self.linked_jsx.insert(import);
            (self.written.linked_jsx_specifiers).push(files.atoms.bytes(specifier).to_vec());
        }
    }

    #[optimize(size)]
    fn link_loads(&mut self, writer: &mut Writer<'_, '_, '_>) {
        let planner = writer.planner;
        let (hir, file, atoms) = (self.hir, self.file, &planner.input.files.atoms);
        let mut asks = false;
        for (index, site) in planner.sites(file).iter().enumerate() {
            let Some(call) = find_written_call(hir, site) else {
                continue;
            };
            let is_literal = site.specifier_node.is_some()
                && matches!(hir[site.specifier_node].kind, ExprKind::String(_));
            if is_literal && let Some(target) = planner.target(file, index) {
                let is_import = matches!(site.kind, ImportSiteKind::ImportCall(_));
                let link = self.add_link(&writer.loader(Some(file), target, is_import));
                self.rewrite(call, Rewrite::Link(atoms.intern(link.as_bytes())));
                continue;
            }
            // `module.require()`, whose `module` is a parameter now.
            if let ExprKind::Call(it) = hir[call].kind
                && let ExprKind::Dot {
                    obj,
                    name: known::require,
                    ..
                } = hir[hir[it].callee].kind
                && matches!(hir[obj].kind, ExprKind::Ident(known::module))
            {
                self.rewrite(hir[it].callee, Rewrite::Require);
            }
            if let Some(finder) = writer.finder(file, index) {
                let link = self.add_link(&format!("()=>{finder}"));
                self.rewrite(call, Rewrite::Ask(atoms.intern(link.as_bytes())));
                asks = true;
            }
        }
        if asks {
            let _ = write!(self.links, "{NEVER},");
        }
    }

    /// Keeps the length, and the line breaks behind `text`.
    fn overwrite(&mut self, start: u32, end: u32, text: &[u8]) {
        let place = &mut self.written.text[start as usize..end as usize];
        let (front, rest) = place.split_at_mut(text.len());
        front.copy_from_slice(text);
        for byte in rest.iter_mut().filter(|it| !matches!(it, b'\n' | b'\r')) {
            *byte = b' ';
        }
    }

    /// Where the next token starts.
    fn skip_trivia(&self, at: u32) -> u32 {
        skip_trivia(&self.hir.text, at as usize) as u32
    }

    #[optimize(size)]
    fn remove_module_syntax(&mut self, writer: &mut Writer<'_, '_, '_>, statement: StmtId) {
        const KEYWORD: u32 = "export".len() as u32;
        let (hir, bound, planner) = (self.hir, self.bound, writer.planner);
        let (start, end) = (hir[statement].start, hir[statement].loc.end);
        if end > hir.written_text_end() || start >= end || !self.is_written(statement) {
            return;
        }
        let modifiers = hir.stmt_modifiers(statement);
        let export = hir.find_modifier(modifiers, Flags::EXPORT);
        let default = hir.find_modifier(modifiers, Flags::DEFAULT);
        let has_value = |declaration| bound.has_runtime_value(bound.declared_symbol(declaration));
        match hir[statement].kind {
            // Decorator metadata looks at them. One from a JSDoc comment has no modifiers.
            StmtKind::Interface(_) | StmtKind::TypeAlias(_) => {}
            StmtKind::Import(_) | StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } => {
                return self.overwrite(start, end, b";");
            }
            _ if hir.is_erased_statement(statement) => return self.overwrite(start, end, b";"),
            StmtKind::ExportDefault(_)
                if bound
                    .exported_variable(Decl::ExportExpr(statement))
                    .is_none() =>
            {
                return self.overwrite(start, end, b";");
            }
            StmtKind::ExportDefault(_) => {
                let behind = self.skip_trivia(start + KEYWORD) + "default".len() as u32;
                return self.overwrite(start, behind, format!(";const {DEFAULT}=").as_bytes());
            }
            StmtKind::ExportAssign(_) => {
                self.assigns_exports = true;
                return self.overwrite(start, start + KEYWORD, ASSIGNED.as_bytes());
            }
            StmtKind::ImportEquals(alias) => {
                let symbol = bound.declared_symbol(Decl::ImportEquals(alias));
                let site = planner.find_loaded_site(self.file, ImportSiteKind::ImportEquals(alias));
                let analysis = planner.input.files.analysis(self.file);
                let is_erased = match hir[alias].target {
                    ImportEqualsTarget::Require(_) => site.is_none(),
                    ImportEqualsTarget::Entity(_) => {
                        !has_value(Decl::ImportEquals(alias))
                            || analysis.unused_import_symbols.contains(&symbol)
                    }
                };
                return match site.and_then(|it| planner.target(self.file, it)) {
                    _ if is_erased => self.overwrite(start, end, b";"),
                    Some(target) => {
                        let link = self.add_link(&writer.loader(Some(self.file), target, false));
                        let text =
                            format!("var {}={LINKS}.{link}();", self.name_of(writer, symbol));
                        self.overwrite(start, end, text.as_bytes());
                    }
                    None => self.overwrite(start, hir[alias].name_pos, b";const"),
                };
            }
            _ => {}
        }
        let Some(export) = export.filter(|&it| hir.text[it as usize..].starts_with(b"export"))
        else {
            return;
        };
        let Some(default) = default else {
            return self.overwrite(export, export + KEYWORD, b"");
        };
        let behind = default + "default".len() as u32;
        let place_of_name = match hir[statement].kind {
            StmtKind::Fn(function) if hir[function].name.is_none() => {
                let mut at = behind;
                for token in ["async", "function", "*"] {
                    let next = self.skip_trivia(at);
                    if hir.text[next as usize..].starts_with(token.as_bytes()) {
                        at = next + token.len() as u32;
                    }
                }
                at
            }
            StmtKind::Class(class) if hir[class].name.is_none() => {
                let ends = hir.modifier_list(modifiers).iter().map(|it| match it.kind {
                    ModifierKind::Decorator(decorator) => hir[decorator].end,
                    ModifierKind::Keyword(_) => it.pos,
                });
                let mut at = ends.fold(behind, u32::max);
                while !hir.text[at as usize..].starts_with(b"class") {
                    at = self.skip_trivia(at).max(at + 1);
                }
                at + "class".len() as u32
            }
            _ => return self.overwrite(export, behind, b""),
        };
        let keywords = &hir.text[behind as usize..place_of_name as usize];
        self.overwrite(
            export,
            place_of_name,
            &[keywords, b" ", DEFAULT.as_bytes()].concat(),
        );
    }

    #[optimize(size)]
    fn write_module(&mut self, writer: &Writer<'_, '_, '_>) -> (String, &'static str) {
        let mut variables = String::new();
        for (place, &entry) in writer.needs[self.number].variables.iter().enumerate() {
            let local = match entry {
                Entry::Local(symbol) => self.name_of(writer, symbol),
                Entry::Imported(Imported { site, name }) => {
                    let (local, source) = (
                        format!("{LINKS}{place}"),
                        self.write_source_of_site(writer, site),
                    );
                    let import = match writer.planner.sites(self.file)[site].kind {
                        ImportSiteKind::Import(import) => Some(import),
                        _ => None,
                    };
                    self.import_shared(writer, &source, import, name, &local);
                    local
                }
            };
            let _ = write!(variables, "e{place}:()=>{local},");
        }
        let mut header = format!(";{}export default(0,", self.shared_imports);
        if self.hir.has_top_level_await() {
            let awaits = writer
                .planner
                .input
                .files
                .analysis(self.file)
                .has_live_top_level_await;
            self.written.never_awaits_at = (!awaits).then_some(header.len() as u32);
            header.push_str("async ");
        }
        let _ = write!(
            header,
            "function*({LINKS}){{{LINKS}.set({{{variables}}});yield;{}",
            self.constants
        );
        (header, "\n})")
    }

    #[optimize(size)]
    fn write_commonjs(&self, writer: &Writer<'_, '_, '_>) -> (String, String) {
        let bound = self.bound;
        let locals = bound.scopes[bound.top_scope(self.hir, CodeUnit::File).idx()].locals;
        let (mut parameters, mut arguments) = (String::new(), String::new());
        let names = ["exports", "require", "module", "__filename", "__dirname"];
        for (place, name) in names.into_iter().enumerate() {
            let declared = bound.lookup(
                locals,
                writer.planner.input.files.atoms.intern(name.as_bytes()),
            );
            let kind = declared.map_or(BindingKind::NoBinding, |it| bound.binding_kind(it));
            // The others are those of the factory's own module, so that the build goes on following them.
            let own = match name {
                "exports" => Some("$bun$m.exports"),
                "module" => Some("$bun$m"),
                _ => None,
            };
            let is_parameter =
                kind == BindingKind::Var || (kind == BindingKind::NoBinding && own.is_some());
            let _ = match is_parameter {
                true => write!(parameters, "{name},"),
                false => write!(parameters, "{LINKS}{place},"),
            };
            let is_passed = is_parameter || bound.file_uses_arguments();
            let _ = write!(
                arguments,
                ",{}",
                if is_passed { own.unwrap_or(name) } else { "0" }
            );
        }
        let (module, mut end) = match shows_module(writer.planner, self.number) {
            true => (
                "{id:__filename,path:__dirname,exports:{},filename:__filename,loaded:false,parent:$bun$.parent,children:[],\
                 get paths(){return module.paths},get require(){return require}}",
                ";$bun$m.loaded=true".to_owned(),
            ),
            false => ("{exports:{}}", String::new()),
        };
        if self.assigns_exports {
            let _ = write!(end, ";var {ASSIGNED};$bun$m.exports={ASSIGNED}");
        }
        (
            format!(
                ";{}module.exports={LINKS}=>{{const $bun$m={module};{LINKS}.set($bun$m);(function({parameters}){{",
                self.shared_imports
            ),
            format!("\n}}).call($bun$m.exports{arguments}){end}}}"),
        )
    }

    #[optimize(size)]
    pub(super) fn finish(mut self, writer: &Writer<'_, '_, '_>) -> WrittenFile {
        let hir = self.hir;
        // Behind the comments and the directives, which say how the file is compiled.
        let statements = hir
            .ids::<StmtId>(hir.body)
            .filter(|&it| self.is_written(it));
        let directives =
            statements.take_while(|&it| matches!(hir[it].kind, StmtKind::Directive { .. }));
        let behind = directives.last().map_or(0, |it| hir[it].loc.end);
        let mut at = (self.skip_trivia(behind) as usize).min(self.written.text.len());
        let (mut header, footer) = match writer.planner.copies[self.number].form {
            Form::Module => {
                let (header, footer) = self.write_module(writer);
                (header, footer.to_owned())
            }
            Form::CommonJs => self.write_commonjs(writer),
            Form::Json => {
                let text = strings::without_utf8_bom(&self.written.text);
                self.written.text = match text {
                    _ if is_taken_by_json_parse(text) => {
                        format!("JSON.parse({})", quote(text)).into_bytes()
                    }
                    _ if skip_trivia(text, 0) == text.len() => b"{}".to_vec(),
                    _ => text.to_vec(),
                };
                (self.written.loader, at) = (Loader::Js, 0);
                (
                    format!("module.exports={LINKS}=>{LINKS}.set({{exports:"),
                    "\n})".to_owned(),
                )
            }
        };
        let mut written = self.written;
        if at == written.text.len() {
            header.insert(0, '\n');
        }
        let (header_at, header_length) = (at as u32, header.len() as u32);
        let (front, rest) = written.text.split_at(at);
        written.text = [front, header.as_bytes(), rest, footer.as_bytes()].concat();
        let moved = |((start, end), it): ((u32, u32), Rewrite)| {
            ((start + header_length, end + header_length), it)
        };
        written.rewrites = written.rewrites.into_iter().map(moved).collect();
        written.never_awaits_at = written.never_awaits_at.map(|it| it + header_at);
        written.role = Role::Factory {
            header_at,
            header_length,
            linked_jsx: self.linked_jsx,
        };
        written
    }
}
