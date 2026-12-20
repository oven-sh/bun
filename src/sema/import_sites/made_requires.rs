use super::call_sites::{
    expr_kind, find_module_printed_as_require, find_request_of_exports, is_free_common_js,
    is_free_name,
};
use super::parameters::{
    find_only_name_of, find_parameter_key_path, find_values_passed_for_pattern,
    is_exported as is_exported_by_any_form,
};
use super::touched_exports::is_only_tested;
use super::wrapper_variables::{
    names_redeclared_module, names_redeclared_require, redeclares_module,
};
use crate::atom::{Atom, known};
use crate::bind::{
    Binding, BindingInitializer, BindingKind, BindingStability, Bound, CodeUnit, CommonJsVariable,
    Decl, FnOwner, FunctionFlags, InitialState, Parent, PatParent, StoreKind, SymbolId,
    SymbolStore, has_mapped_arguments,
};
use crate::fold::{Decisions, outermost_cast};
use crate::hir::{
    BinOp, Branches, Call, Chain, ExprId, ExprKind, File, Flags, FnBody, FnId, FnKind, IdList,
    ImportedRequire, MemberKey, NodeData, OtherValues, PatKind, PropKey, PropKind, RequireOrigin,
    StmtKind, UnOp,
};
use crate::util::{FxHashMap, FxHashSet, SharedSort};
use smallvec::SmallVec;
use std::cell::{Cell, RefCell};

fn is_node_module(specifier: Atom) -> bool {
    specifier == known::module || specifier == known::node_module
}

pub(crate) fn settled_symbol(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> Option<SymbolId> {
    let Some(ExprKind::Ident(_)) = expr_kind(hir, e) else {
        return None;
    };
    let Binding::Symbol(symbol) = bound.binding(e) else {
        return None;
    };
    if bound.dynamic_lookup_scope(NodeData::Expr(e)).is_some() {
        return None;
    }
    match bound.binding_stability(symbol) {
        BindingStability::Stable | BindingStability::Linked => Some(symbol),
        _ => None,
    }
}

pub(crate) fn find_imported_export(
    hir: &File<'_>,
    bound: &Bound<'_>,
    symbol: SymbolId,
) -> Option<(Atom, Option<Atom>)> {
    let mut declarations = bound.symbol(symbol).decls.iter();
    let imported = declarations.find_map(|&declaration| match declaration {
        Decl::ImportDefault(import) | Decl::ImportNamespace(import) => {
            (!hir[import].type_only).then_some((hir[import].spec, None))
        }
        Decl::ImportSpec(spec) => {
            let spec = &hir[spec];
            let import = &hir[spec.import];
            let export = (spec.imported != known::default).then_some(spec.imported);
            (!spec.type_only && !import.type_only).then_some((import.spec, export))
        }
        Decl::ImportEquals(import) => {
            let import = &hir[import];
            (!import.flags.contains(Flags::TYPE_ONLY)).then_some((import.target.spec(), None))
        }
        _ => None,
    });
    imported.filter(|(specifier, _)| !specifier.is_none())
}

fn is_import_meta_require(hir: &File<'_>, e: ExprId) -> bool {
    matches!(hir.member_key(e), Some((object, MemberKey::Name(name)))
        if name == known::require
            && matches!(expr_kind(hir, hir.skip_type_assertions(object)), Some(ExprKind::ImportMeta)))
}

#[derive(Copy, Clone)]
pub(super) struct StepsLeft {
    parameters: usize,
    requests: usize,
    bindings: usize,
    pub(super) passes_get_builtin_module: bool,
    passes_choices: bool,
    passes_and: bool,
    passes_late: bool,
}

impl StepsLeft {
    pub(super) const ALL: StepsLeft = StepsLeft {
        parameters: LONGEST_CHAIN_OF_PARAMETERS,
        requests: LONGEST_CHAIN_OF_REQUESTS,
        bindings: LONGEST_CHAIN_OF_BINDINGS,
        passes_get_builtin_module: true,
        passes_choices: true,
        passes_and: true,
        passes_late: true,
    };

    fn proofs_alone(self) -> StepsLeft {
        StepsLeft {
            passes_choices: false,
            passes_and: false,
            ..self
        }
    }

    fn is_proofs_alone(self) -> bool {
        !self.passes_choices && !self.passes_and
    }

    fn most_other_values(self) -> OtherValues {
        match (self.passes_choices, self.passes_and) {
            (true, _) => OtherValues::Any,
            (false, true) => OtherValues::Falsy,
            (false, false) => OtherValues::None,
        }
    }
    pub(super) fn without_late(self) -> StepsLeft {
        StepsLeft {
            passes_late: false,
            ..self
        }
    }

    pub(super) fn without_choices(self) -> StepsLeft {
        StepsLeft {
            passes_choices: false,
            ..self
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum ModuleFace {
    Namespace,
    Exports,
}

#[derive(Copy, Clone)]
pub(super) struct Text<'a, 'h, 'b, 'd> {
    pub(super) hir: &'a File<'h>,
    pub(super) bound: &'a Bound<'b>,
    pub(super) decisions: Option<&'a Decisions<'d>>,
    urls_handed: Option<&'a UrlsHanded>,
}

type Handed = (SymbolId, Option<Atom>);

#[derive(Default)]
pub(super) struct UrlsHanded {
    known: RefCell<FxHashMap<Handed, bool>>,
    pub(super) found_own_file: Cell<bool>,
}

impl<'a, 'h, 'b, 'd> Text<'a, 'h, 'b, 'd> {
    #[inline]
    pub(super) fn of(
        hir: &'a File<'h>,
        bound: &'a Bound<'b>,
        decisions: Option<&'a Decisions<'d>>,
    ) -> Self {
        Text {
            hir,
            bound,
            decisions,
            urls_handed: None,
        }
    }

    pub(super) fn with_urls_handed(self, urls_handed: &'a UrlsHanded) -> Self {
        Text {
            urls_handed: Some(urls_handed),
            ..self
        }
    }

    fn find_requested_module(self, e: ExprId, left: StepsLeft) -> Option<(Atom, ModuleFace)> {
        let hir = self.hir;
        let (argument, face) = match expr_kind(hir, e)? {
            ExprKind::Await(promise) => match expr_kind(hir, hir.skip_type_assertions(promise))? {
                ExprKind::ImportCall { args, .. } => (hir.ids(args).next(), ModuleFace::Namespace),
                _ => return None,
            },
            ExprKind::Call(_) => {
                let requests = left.requests.checked_sub(1)?;
                let text = Text::of(hir, self.bound, None);
                let argument = find_request_of_exports(text, e, StepsLeft { requests, ..left });
                (argument, ModuleFace::Exports)
            }
            _ => return None,
        };
        match expr_kind(hir, argument?)? {
            ExprKind::String(specifier) => Some((specifier, face)),
            _ => None,
        }
    }

    fn find_names_read_off_module(
        self,
        e: ExprId,
        left: StepsLeft,
    ) -> Option<(Atom, ModuleFace, SmallVec<[Atom; 4]>)> {
        let Text { hir, bound, .. } = self;
        let mut names = SmallVec::new();
        let mut e = e;
        for _ in 0..=LONGEST_CHAIN_OF_BINDINGS {
            e = hir.skip_type_assertions(e);
            while let Some((object, key)) = hir.member_key(e) {
                let MemberKey::Name(name) = key else {
                    return None;
                };
                names.push(name);
                e = hir.skip_type_assertions(object);
            }
            if let Some(returned) = iife_return_value(hir, e) {
                e = returned;
                continue;
            }
            let Some(symbol) = settled_symbol(hir, bound, e) else {
                let (specifier, face) = self.find_requested_module(e, left)?;
                return Some((specifier, face, names));
            };
            match bound.binding_initializer(hir, symbol) {
                BindingInitializer::Import => {
                    let (specifier, export) = find_imported_export(hir, bound, symbol)?;
                    names.extend(export);
                    let declarations = bound.symbol(symbol).decls;
                    let is_namespace = |it: &Decl| matches!(it, Decl::ImportNamespace(_));
                    let face = match export.is_some() || declarations.iter().any(is_namespace) {
                        true => ModuleFace::Namespace,
                        false => ModuleFace::Exports,
                    };
                    return Some((specifier, face, names));
                }
                BindingInitializer::Expression(source) => e = source,
                BindingInitializer::PatternProperty { source, path } => {
                    names.extend(path.iter().rev().copied());
                    e = source;
                }
                _ => return None,
            }
        }
        None
    }

    fn find_export_read_off_module(
        self,
        e: ExprId,
        left: StepsLeft,
        modules: [Atom; 2],
    ) -> Option<Atom> {
        let (specifier, face, names) = self.find_names_read_off_module(e, left)?;
        let (&export, before) = names.split_first()?;
        let is_export = match *before {
            [] => true,
            [first] => face == ModuleFace::Namespace && first == known::default,
            _ => false,
        };
        (is_export && modules.contains(&specifier)).then_some(export)
    }

    fn is_create_require(self, e: ExprId, left: StepsLeft) -> bool {
        let callee = self.hir.skip_type_assertions(e);
        if let Some((_, key)) = self.hir.member_key(callee)
            && !matches!(key, MemberKey::Name(known::createRequire))
        {
            return false;
        }
        let Some((specifier, face, names)) = self.find_names_read_off_module(e, left) else {
            return false;
        };
        let Some((&last, before)) = names.split_first() else {
            return false;
        };
        let before = match before.split_last() {
            Some((&first, later)) if face == ModuleFace::Namespace && first == known::default => {
                later
            }
            _ => before,
        };
        is_node_module(specifier)
            && last == known::createRequire
            && before.iter().all(|&name| name == known::Module)
    }
}

pub fn may_be_modified(hir: &File<'_>, bound: &Bound<'_>, variable: CommonJsVariable) -> bool {
    is_declared_or_assigned(bound, variable)
        || bound.file_uses_arguments() && has_mapped_arguments(hir, CodeUnit::File)
        || !bound.runtime.eval_scopes().is_empty()
}

/// Leaves out what a direct eval and the `arguments` of the file may do.
pub(super) fn is_declared_or_assigned(bound: &Bound<'_>, variable: CommonJsVariable) -> bool {
    let mut redeclared = bound.runtime.redeclared_commonjs_variables().iter();
    let is_redeclared = redeclared.any(|it| it.1 == variable);
    let variable = Binding::CommonJs(variable);
    let mut stores = bound.runtime.unbound_name_stores().iter();
    is_redeclared || stores.any(|&(target, _)| bound.binding(target) == variable)
}

fn is_exported(bound: &Bound<'_>, holder: SymbolId) -> bool {
    let exports = bound.table(bound.symbol(bound.file_symbol).exports);
    exports.iter().any(|&(_, symbol)| {
        let mut declarations = bound.symbol(symbol).decls.iter();
        declarations.any(|&declaration| match declaration {
            Decl::ExportSpec(specifier) => {
                bound.exported_binding(specifier) == Binding::Symbol(holder)
            }
            Decl::Var(_) => bound.declared_symbol(declaration) == holder,
            _ => false,
        })
    })
}

fn is_only_called_or_read(
    hir: &File<'_>,
    bound: &Bound<'_>,
    function: ExprId,
    bindings_left: usize,
) -> bool {
    let outermost_cast = |mut e: ExprId| {
        while let Parent::Expr(parent) = bound.parent_of_expr(e)
            && hir.type_assertion_operand(parent).is_some()
        {
            e = parent;
        }
        e
    };
    let function = outermost_cast(function);
    let user = match bound.parent_of_expr(function) {
        Parent::Expr(user) => user,
        Parent::VarInit(declaration) if bindings_left > 0 => {
            let pattern = hir[declaration].pat;
            let holder = bound.declared_symbol(Decl::Var(pattern));
            return matches!(hir[pattern].kind, PatKind::Ident(_))
                && bound.binding_stability(holder) == BindingStability::Stable
                && !is_exported(bound, holder)
                && (0..hir.exprs.len() as u32).map(ExprId).all(|e| {
                    !bound.is_evaluated_ident(e)
                        || bound.binding(e) != Binding::Symbol(holder)
                        || is_only_called_or_read(hir, bound, e, bindings_left - 1)
                });
        }
        _ => return false,
    };
    match expr_kind(hir, user) {
        Some(ExprKind::Call(call)) => hir[call].callee == function,
        Some(ExprKind::Unary {
            op: UnOp::Typeof, ..
        }) => true,
        Some(ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) if obj == function => {
            let member = outermost_cast(user);
            let is_deleted = matches!(bound.parent_of_expr(member), Parent::Expr(above)
                if matches!(expr_kind(hir, above), Some(ExprKind::Unary { op: UnOp::Delete, .. })));
            let may_define_accessor = match hir.member_key(user) {
                Some((_, MemberKey::Name(name))) => {
                    name == known::__defineGetter__ || name == known::__defineSetter__
                }
                _ => matches!(bound.parent_of_expr(member), Parent::Expr(above)
                    if matches!(expr_kind(hir, above), Some(ExprKind::Call(call)) if hir[call].callee == member)),
            };
            !is_deleted
                && !may_define_accessor
                && bound.get_assignment_target(hir, member).is_none()
        }
        _ => false,
    }
}

pub fn may_require_get_members(hir: &File<'_>, bound: &Bound<'_>) -> bool {
    bound.may_require_get_members(|| compute_may_require_get_members(hir, bound))
}

fn compute_may_require_get_members(hir: &File<'_>, bound: &Bound<'_>) -> bool {
    let own_require = Binding::CommonJs(CommonJsVariable::Require);
    let mut names = bound.ident_bindings().iter();
    bound.import_meta_may_be_modified()
        || !bound.runtime.eval_scopes().is_empty()
        || names.any(|&(name, binding)| {
            binding == own_require
                && !is_only_called_or_read(hir, bound, name, LONGEST_CHAIN_OF_BINDINGS)
        })
        || (0..hir.exprs.len() as u32).map(ExprId).any(|e| {
            is_import_meta_require(hir, e)
                && !is_only_called_or_read(hir, bound, e, LONGEST_CHAIN_OF_BINDINGS)
        })
}

pub(crate) fn names_own_file(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    let text = Text::of(hir, bound, None);
    names_own_file_behind(text, e, LONGEST_CHAIN_OF_BINDINGS, StepsLeft::ALL)
}

fn names_own_file_behind(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    conversions_left: usize,
    left: StepsLeft,
) -> bool {
    settled_chain(text.hir, text.bound, e)
        .any(|e| is_written_as_own_file(text, e, conversions_left, left))
}

fn is_import_meta_path(hir: &File<'_>, e: ExprId) -> bool {
    matches!(hir.member_key(e), Some((object, MemberKey::Name(name)))
        if (name == known::url || name == known::meta_filename || name == known::path)
            && matches!(expr_kind(hir, hir.skip_type_assertions(object)), Some(ExprKind::ImportMeta)))
}

fn is_written_as_own_file(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    conversions_left: usize,
    left: StepsLeft,
) -> bool {
    let Text { hir, bound, .. } = text;
    if is_free_common_js(hir, bound, e, CommonJsVariable::Filename) {
        return !may_be_modified(hir, bound, CommonJsVariable::Filename);
    }
    if is_import_meta_path(hir, e) {
        return !bound.import_meta_may_be_modified();
    }
    let Some(conversions_left) = conversions_left.checked_sub(1) else {
        return false;
    };
    if let Some((url, MemberKey::Name(known::href))) = hir.member_key(e) {
        return settled_chain(hir, bound, url).any(|url| {
            let makes_url = match expr_kind(hir, url) {
                Some(ExprKind::New(_)) => true,
                Some(ExprKind::Call(call)) => {
                    let export =
                        text.find_export_read_off_module(hir[call].callee, left, URL_MODULES);
                    export == Some(known::pathToFileURL)
                }
                _ => false,
            };
            makes_url && is_written_as_own_file(text, url, conversions_left, left)
        });
    }
    if let Some(ExprKind::Binary {
        op: BinOp::Add,
        left: scheme,
        right: path,
    }) = expr_kind(hir, e)
    {
        return matches!(expr_kind(hir, hir.skip_type_assertions(scheme)), Some(ExprKind::String(scheme))
            if scheme == known::file_scheme || scheme == known::file_scheme_and_slashes)
            && settled_chain(hir, bound, path)
                .any(|path| is_path_of_own_file(text, path, conversions_left, left));
    }
    let is_path = |path| is_path_of_own_file(text, path, conversions_left, left);
    let (call, is_conversion) = match expr_kind(hir, e) {
        Some(ExprKind::Call(call)) => {
            let call = hir[call];
            let export = text.find_export_read_off_module(call.callee, left, URL_MODULES);
            if export == Some(known::pathToFileURL) {
                return call.args.len() == 1
                    && settled_chain(hir, bound, hir.id_at(call.args, 0)).any(is_path);
            }
            (call, export == Some(known::fileURLToPath))
        }
        Some(ExprKind::New(call)) => {
            let callee = hir.skip_type_assertions(hir[call].callee);
            (hir[call], is_free_name(hir, bound, callee, &[known::URL]))
        }
        _ => return false,
    };
    is_conversion
        && call.args.len() == 1
        && names_own_file_behind(text, hir.id_at(call.args, 0), conversions_left, left)
}

fn is_path_of_own_file(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    conversions_left: usize,
    left: StepsLeft,
) -> bool {
    let hir = text.hir;
    let is_url = matches!(hir.member_key(e), Some((_, MemberKey::Name(name)))
        if name == known::url || name == known::href);
    let is_path = match expr_kind(hir, e) {
        Some(ExprKind::Call(call)) => {
            let export = text.find_export_read_off_module(hir[call].callee, left, URL_MODULES);
            export == Some(known::fileURLToPath)
        }
        Some(ExprKind::New(_) | ExprKind::Binary { .. }) => false,
        _ => !is_url,
    };
    is_path && is_written_as_own_file(text, e, conversions_left, left)
}

const URL_MODULES: [Atom; 2] = [known::url, known::node_url];
const PATH_MODULES: [Atom; 2] = [known::path, known::node_path];

fn names_own_folder(text: Text<'_, '_, '_, '_>, e: ExprId, left: StepsLeft) -> bool {
    let Text { hir, bound, .. } = text;
    if is_free_common_js(hir, bound, e, CommonJsVariable::Dirname) {
        return !may_be_modified(hir, bound, CommonJsVariable::Dirname);
    }
    if let Some(ExprKind::Call(call)) = expr_kind(hir, e) {
        let call = hir[call];
        let export = text.find_export_read_off_module(call.callee, left, PATH_MODULES);
        let file = hir.ids(call.args).next();
        return call.args.len() == 1
            && export == Some(known::meta_dirname)
            && file.is_some_and(|file| {
                names_own_file_behind(text, file, LONGEST_CHAIN_OF_BINDINGS, left)
            });
    }
    matches!(expr_kind(hir, e), Some(ExprKind::Dot { obj, name, chain: Chain::No, .. })
        if (name == known::meta_dir || name == known::meta_dirname)
            && matches!(expr_kind(hir, hir.skip_type_assertions(obj)), Some(ExprKind::ImportMeta)))
        && !bound.import_meta_may_be_modified()
}

fn starts_at_own_folder(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    parts_left: usize,
    left: StepsLeft,
) -> bool {
    let Text { hir, bound, .. } = text;
    let Some(parts_left) = parts_left.checked_sub(1) else {
        return false;
    };
    settled_chain(hir, bound, e).any(|e| {
        let first = match expr_kind(hir, e) {
            Some(ExprKind::Binary {
                op: BinOp::Add,
                left: first,
                ..
            }) => Some(first),
            Some(ExprKind::Template { exprs }) => hir.ids(exprs).next(),
            Some(ExprKind::Call(call)) => {
                let callee = hir[call].callee;
                let export = text.find_export_read_off_module(callee, left, PATH_MODULES);
                let joins = export == Some(known::join) || export == Some(known::resolve);
                let is_path_of_url = hir[call].args.len() == 1
                    && text.find_export_read_off_module(callee, left, URL_MODULES)
                        == Some(known::fileURLToPath);
                hir.ids(hir[call].args)
                    .next()
                    .filter(|_| joins || is_path_of_url)
            }
            _ => None,
        };
        let is_url_from_own_file = matches!(expr_kind(hir, e), Some(ExprKind::New(call))
            if hir[call].args.len() == 2
                && is_free_name(hir, bound, hir.skip_type_assertions(hir[call].callee), &[known::URL])
                && names_own_file_behind(text, hir.id_at(hir[call].args, 1), parts_left, left));
        names_own_folder(text, e, left)
            || is_url_from_own_file
            || first.is_some_and(|first| starts_at_own_folder(text, first, parts_left, left))
    })
}

fn find_arguments_of_create_require(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    left: StepsLeft,
) -> Option<IdList<ExprId>> {
    let hir = text.hir;
    let Some(ExprKind::Call(call)) = expr_kind(hir, hir.skip_type_assertions(e)) else {
        return None;
    };
    let skip_discarded = |mut e: ExprId| {
        while let Some(ExprKind::Binary {
            op: BinOp::Comma,
            right,
            ..
        }) = expr_kind(hir, hir.skip_type_assertions(e))
        {
            e = right;
        }
        hir.skip_type_assertions(e)
    };
    let Call { callee, args, .. } = hir[call];
    let callee = skip_discarded(callee);
    if text.is_create_require(callee, left) {
        return Some(args);
    }
    let Some((function, MemberKey::Name(known::call))) = hir.member_key(callee) else {
        return None;
    };
    let receiver = hir.ids(args).next()?;
    let is_call = !matches!(expr_kind(hir, receiver), None | Some(ExprKind::Spread(_)))
        && text.is_create_require(skip_discarded(function), left);
    is_call.then(|| IdList::new(args.start + 1, args.len - 1))
}

fn find_made_require(text: Text<'_, '_, '_, '_>, e: ExprId, left: StepsLeft) -> Option<OwnRequire> {
    let arguments = find_arguments_of_create_require(text, e, left)?;
    let base = text.hir.ids(arguments).next()?;
    if names_own_file_behind(text, base, LONGEST_CHAIN_OF_BINDINGS, left)
        || is_handed_own_file_by_calls_in_sight(text, base, left)
    {
        Some(OwnRequire::Made)
    } else if starts_at_own_folder(text, base, LONGEST_CHAIN_OF_BINDINGS, left) {
        Some(OwnRequire::MadeForPath(base))
    } else {
        None
    }
}

fn find_identifiers_written(hir: &File<'_>, name: Atom) -> Vec<ExprId> {
    let all = hir.lazy.cells.identifiers_by_name.get_or_init(|| {
        let exprs = (0..).map(ExprId).zip(hir.exprs.iter());
        let mut all: Vec<(Atom, ExprId)> = exprs
            .filter_map(|(e, written)| match written.kind {
                ExprKind::Ident(name) => Some((name, e)),
                _ => None,
            })
            .collect();
        all.shared_sort_unstable_by_key(|it| (it.0.0, it.1));
        all.into_boxed_slice()
    });
    let first = all.partition_point(|it| it.0.0 < name.0);
    let count = all[first..].partition_point(|it| it.0 == name);
    all[first..first + count].iter().map(|it| it.1).collect()
}

fn is_handed_own_file_by_calls_in_sight(
    text: Text<'_, '_, '_, '_>,
    base: ExprId,
    left: StepsLeft,
) -> bool {
    let Text {
        hir,
        bound,
        decisions,
        urls_handed,
    } = text;
    let (true, Some(decisions), Some(urls_handed)) = (left.passes_late, decisions, urls_handed)
    else {
        return false;
    };
    let find_written = |name: Atom| find_identifiers_written(hir, name);
    let mut is_handed = false;
    let mut walked: Vec<(Handed, usize, bool)> = Vec::new();
    let mut places: FxHashMap<Handed, usize> = FxHashMap::default();
    let mut to_ask: Vec<(ExprId, usize)> = vec![(base, usize::MAX)];
    let refused = 'walk: loop {
        let Some((value, asker)) = to_ask.pop() else {
            break None;
        };
        let all = StepsLeft::ALL;
        let mut reaches_own_file =
            names_own_file_behind(text, value, LONGEST_CHAIN_OF_BINDINGS, all);
        if !reaches_own_file {
            let value = hir.skip_type_assertions(value);
            let (mention, key) = match hir.member_key(value) {
                Some((object, MemberKey::Name(key))) => {
                    (hir.skip_type_assertions(object), Some(key))
                }
                Some(_) => break Some(asker),
                None => (value, None),
            };
            let (Some(ExprKind::Ident(name)), Binding::Symbol(parameter)) =
                (expr_kind(hir, mention), bound.binding(mention))
            else {
                break Some(asker);
            };
            let handed = (parameter, key);
            let known = urls_handed.known.borrow().get(&handed).copied();
            match (places.get(&handed), known) {
                (Some(&place), _) => reaches_own_file = walked[place].2,
                (None, Some(true)) => reaches_own_file = true,
                (None, Some(false)) => break Some(asker),
                (None, None) => {
                    let place = walked.len();
                    walked.push((handed, asker, false));
                    places.insert(handed, place);
                    if key.is_some()
                        && !is_only_read_by_member(hir, bound, parameter, name, &|_| false)
                    {
                        break Some(place);
                    }
                    let passed = find_parameter_key_path(hir, bound, mention).and_then(|it| {
                        find_values_passed_for_pattern(
                            hir,
                            bound,
                            decisions,
                            it,
                            &find_written,
                            true,
                        )
                    });
                    let Some((values, path, _)) = passed else {
                        break Some(place);
                    };
                    for value in values {
                        let mut keys = path.iter().copied().chain(key);
                        let written = keys.try_fold(value, |object, key| {
                            find_value_written_under(hir, object, key)
                        });
                        match written {
                            Some(value) => to_ask.push((value, place)),
                            None => break 'walk Some(place),
                        }
                    }
                }
            }
        }
        if reaches_own_file {
            let mut place = asker;
            while let Some(it) = walked.get_mut(place)
                && !it.2
            {
                it.2 = true;
                place = it.1;
            }
            is_handed |= place == usize::MAX;
        }
    };
    let mut known = urls_handed.known.borrow_mut();
    if let Some(mut place) = refused {
        while let Some(it) = walked.get(place) {
            known.insert(it.0, false);
            place = it.1;
        }
        return false;
    }
    known.extend(walked.iter().filter(|it| it.2).map(|it| (it.0, true)));
    if is_handed {
        urls_handed.found_own_file.set(true);
    }
    is_handed
}

pub(super) fn is_only_read_by_member(
    hir: &File<'_>,
    bound: &Bound<'_>,
    object: SymbolId,
    name: Atom,
    is_other_read: &dyn Fn(ExprId) -> bool,
) -> bool {
    let is_callee = |member: ExprId| match bound.parent_of_expr(member) {
        Parent::Expr(user) => match expr_kind(hir, user) {
            Some(ExprKind::Call(call)) => hir[call].callee == member,
            Some(ExprKind::TaggedTemplate(_)) | None => true,
            Some(_) => false,
        },
        _ => false,
    };
    find_identifiers_written(hir, name)
        .into_iter()
        .all(|written| {
            if !bound.is_evaluated_ident(written)
                || bound.binding(written) != Binding::Symbol(object)
            {
                return true;
            }
            let Parent::Expr(member) = bound.parent_of_expr(written) else {
                return is_other_read(written);
            };
            hir.member_key(member).is_some_and(|(of, _)| of == written)
                && !is_callee(member)
                && is_only_called_or_read(hir, bound, written, 0)
        })
}

/// Returns where the file mentions `object`, whose name is `name`.
pub(super) fn find_mentions_of(
    hir: &File<'_>,
    bound: &Bound<'_>,
    object: SymbolId,
    name: Atom,
) -> Vec<ExprId> {
    let mut mentions = find_identifiers_written(hir, name);
    mentions.retain(|&it| bound.is_evaluated_ident(it));
    mentions.retain(|&it| bound.binding(it) == Binding::Symbol(object));
    mentions
}

fn find_value_written_under(hir: &File<'_>, object: ExprId, key: Atom) -> Option<ExprId> {
    let Some(ExprKind::Object(properties)) = expr_kind(hir, hir.skip_type_assertions(object))
    else {
        return None;
    };
    let is_plain = properties.iter().all(|id| {
        matches!(hir[id].kind, PropKind::Init | PropKind::Shorthand)
            && matches!(hir[id].key, PropKey::Name(_))
    });
    let mut written = properties
        .iter()
        .filter(|&id| hir[id].key == PropKey::Name(key));
    match (is_plain, written.next(), written.next()) {
        (true, Some(property), None) => Some(hir[property].value),
        _ => None,
    }
}

fn find_require_made_for_choice(
    text: Text<'_, '_, '_, '_>,
    call: ExprId,
    left: StepsLeft,
) -> Option<OwnRequire> {
    may_use_own_file(text, call, left, true).then_some(OwnRequire::MadeForChoice)
}

/// `asks_run`: where something may modify `import.meta`, the run asks whether the base is the own file.
fn may_use_own_file(
    text: Text<'_, '_, '_, '_>,
    call: ExprId,
    left: StepsLeft,
    asks_run: bool,
) -> bool {
    let Text { hir, bound, .. } = text;
    let is_held = find_name_that_takes(hir, bound, call).is_some();
    let base = find_arguments_of_create_require(text, call, left)
        .and_then(|arguments| hir.ids(arguments).next());
    left.passes_choices
        && (is_held || asks_run)
        && base.is_some_and(|base| {
            let steps = LONGEST_CHAIN_OF_BINDINGS;
            may_name_own_file(text, base, steps, left, (is_held, asks_run))
        })
}

fn may_name_own_file(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    steps_left: usize,
    left: StepsLeft,
    (converts, asks_run): (bool, bool),
) -> bool {
    let Text { hir, bound, .. } = text;
    let Some(steps_left) = steps_left.checked_sub(1) else {
        return false;
    };
    settled_chain(hir, bound, e).any(|e| {
        if (asks_run && is_import_meta_path(hir, e))
            || is_written_as_own_file(text, e, LONGEST_CHAIN_OF_BINDINGS, left)
        {
            return true;
        }
        let only_argument = |call: Call| (call.args.len() == 1).then(|| hir.id_at(call.args, 0));
        let parts: [Option<ExprId>; 2] = match expr_kind(hir, e) {
            Some(ExprKind::Cond { branches, .. }) => {
                let Branches { yes, no } = hir.branches(branches);
                [Some(yes), Some(no)]
            }
            Some(ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish | BinOp::And | BinOp::Comma,
                left: first,
                right: second,
            }) => [Some(first), Some(second)],
            _ if !converts => [None, None],
            Some(ExprKind::Binary {
                op: BinOp::Add,
                left: first,
                right: second,
            }) => [Some(first), Some(second)],
            Some(ExprKind::Template { exprs }) => [hir.ids(exprs).next(), None],
            Some(ExprKind::Dot { obj, name, .. }) if name == known::href => [Some(obj), None],
            Some(ExprKind::New(call)) => [only_argument(hir[call]), None],
            Some(ExprKind::Call(call)) => {
                let callee = follow_settled_bindings(hir, bound, hir[call].callee);
                [
                    only_argument(hir[call]),
                    return_value_of(hir, hir[call], callee),
                ]
            }
            _ => [None, None],
        };
        let mut parts = parts.into_iter().flatten();
        parts.any(|part| may_name_own_file(text, part, steps_left, left, (converts, asks_run)))
    })
}

pub fn is_call_of_create_require(hir: &File<'_>, bound: &Bound<'_>, call: ExprId) -> bool {
    find_arguments_of_create_require(Text::of(hir, bound, None), call, StepsLeft::ALL).is_some()
}

pub fn is_create_require_called_through_call(
    hir: &File<'_>,
    bound: &Bound<'_>,
    call: ExprId,
) -> bool {
    let Some(ExprKind::Call(written)) = expr_kind(hir, hir.skip_type_assertions(call)) else {
        return false;
    };
    find_arguments_of_create_require(Text::of(hir, bound, None), call, StepsLeft::ALL)
        .is_some_and(|given| given.len != hir[written].args.len)
}

pub fn find_base_that_a_call_made_of_own_file(
    hir: &File<'_>,
    bound: &Bound<'_>,
    call: ExprId,
) -> Option<usize> {
    let text = Text::of(hir, bound, None);
    let ExprKind::Call(written) = expr_kind(hir, call)? else {
        return None;
    };
    let given = find_arguments_of_create_require(text, call, StepsLeft::ALL)?;
    let base = hir.ids(given).next()?;
    let names_own_file =
        |conversions_left| names_own_file_behind(text, base, conversions_left, StepsLeft::ALL);
    (names_own_file(LONGEST_CHAIN_OF_BINDINGS) && !names_own_file(0))
        .then(|| (given.start - hir[written].args.start) as usize)
}

pub fn may_call_have_made_base_of_require(hir: &File<'_>, bound: &Bound<'_>, made: ExprId) -> bool {
    let chain = settled_chain(hir, bound, made).take(LONGEST_CHAIN_OF_BINDINGS);
    chain.last().is_none_or(|call| {
        !is_call_of_create_require(hir, bound, call)
            || find_base_that_a_call_made_of_own_file(hir, bound, call).is_some()
    })
}

pub fn may_call_have_made_path(hir: &File<'_>, bound: &Bound<'_>, path: ExprId) -> bool {
    !is_written_out_of_texts(Text::of(hir, bound, None), path, LONGEST_CHAIN_OF_BINDINGS)
}

fn is_written_out_of_texts(text: Text<'_, '_, '_, '_>, e: ExprId, parts_left: usize) -> bool {
    let Text { hir, bound, .. } = text;
    let Some(parts_left) = parts_left.checked_sub(1) else {
        return false;
    };
    let is_text = |part: ExprId| is_written_out_of_texts(text, part, parts_left);
    let e = follow_settled_bindings(hir, bound, e);
    match expr_kind(hir, e) {
        Some(ExprKind::String(_)) => true,
        Some(ExprKind::Binary {
            op: BinOp::Add,
            left,
            right,
        }) => is_text(left) && is_text(right),
        Some(ExprKind::Template { exprs }) => hir.ids(exprs).all(is_text),
        Some(ExprKind::Call(_)) => false,
        _ => names_own_folder(text, e, StepsLeft::ALL),
    }
}

pub fn find_chosen_require_base(hir: &File<'_>, bound: &Bound<'_>, call: ExprId) -> Option<usize> {
    let text = Text::of(hir, bound, None);
    let given = find_arguments_of_create_require(text, call, StepsLeft::ALL)?;
    if find_made_require(text, call, StepsLeft::ALL).is_some() {
        return None;
    }
    find_require_made_for_choice(text, call, StepsLeft::ALL)?;
    let ExprKind::Call(written) = expr_kind(hir, call)? else {
        return None;
    };
    Some((given.start - hir[written].args.start) as usize)
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum OwnRequire {
    OfFile,
    Made,
    MadeForPath(ExprId),
    MadeForChoice,
    OfOtherFile(Atom),
    MadeInOtherFile(Atom),
}

const LONGEST_CHAIN_OF_BINDINGS: usize = 8;
const LONGEST_CHAIN_OF_PARAMETERS: usize = 3;
const LONGEST_CHAIN_OF_REQUESTS: usize = 3;

fn iife_return_value(hir: &File<'_>, e: ExprId) -> Option<ExprId> {
    let Some(ExprKind::Call(call)) = expr_kind(hir, e) else {
        return None;
    };
    return_value_of(hir, hir[call], hir[call].callee)
}

fn return_value_of(hir: &File<'_>, call: Call, callee: ExprId) -> Option<ExprId> {
    let Some(ExprKind::Fn(function)) = expr_kind(hir, hir.skip_type_assertions(callee)) else {
        return None;
    };
    return_value_of_function(hir, call, function)
}

fn return_value_of_settled_function(
    hir: &File<'_>,
    bound: &Bound<'_>,
    e: ExprId,
) -> Option<ExprId> {
    let Some(ExprKind::Call(call)) = expr_kind(hir, e) else {
        return None;
    };
    let callee = follow_settled_bindings(hir, bound, hir[call].callee);
    let declared =
        settled_symbol(hir, bound, callee).map(|function| bound.binding_initializer(hir, function));
    match (declared, hir[call].chain) {
        (Some(BindingInitializer::Function(function)), Chain::No) => last_answer_of(hir, function),
        (Some(BindingInitializer::Function(_)), _) => None,
        _ => return_value_of(hir, hir[call], callee),
    }
}

/// Returns every function that `name` may hold, where the file declares `name` with a function and stores nothing but
/// plain functions to it. A function that puts another in its own place at its first call is held so.
fn find_functions_stored_to(
    hir: &File<'_>,
    bound: &Bound<'_>,
    name: SymbolId,
) -> Option<SmallVec<[FnId; 2]>> {
    let declared = match *bound.symbol(name).decls {
        [Decl::Fn(function)] if hir[function].kind == FnKind::Decl => function,
        [Decl::Var(pattern)] => {
            let PatParent::Var(declaration) = bound.pat_parent[pattern.idx()] else {
                return None;
            };
            let initial = hir.skip_type_assertions(hir[declaration].init.some()?);
            match (hir[pattern].kind, expr_kind(hir, initial)) {
                (PatKind::Ident(_), Some(ExprKind::Fn(function)))
                    if bound.dynamic_lookup_scope(NodeData::Pat(pattern)).is_none() =>
                {
                    function
                }
                _ => return None,
            }
        }
        _ => return None,
    };
    let other_ways = FunctionFlags::USES_ARGUMENTS | FunctionFlags::HAS_DIRECT_EVAL;
    let mut hoisted = bound.runtime.annex_b_functions().iter();
    let is_stored_as_written = bound.binding_stability(name) == BindingStability::Stored
        && !bound.is_visible_to_eval(name)
        && !bound.is_appended_symbol(name)
        && !bound.runtime.is_stored_by_function_of_block(name)
        && !(bound.runtime.redeclared_commonjs_variables().iter()).any(|it| it.0 == name)
        && !hoisted.any(|it| it.function == declared)
        && !bound.function_flags(declared).intersects(other_ways)
        && (hir[declared].kind == FnKind::Decl || !bound.finds_itself(hir, declared))
        && !is_exported_by_any_form(hir, bound, name);
    if !is_stored_as_written {
        return None;
    }
    let mut functions = SmallVec::new();
    functions.push(declared);
    for store in bound.stores_to(name) {
        let Parent::Expr(assignment) = bound.parent_of_expr(store.target) else {
            return None;
        };
        let Some(ExprKind::Assign {
            op: None,
            target,
            value,
        }) = expr_kind(hir, assignment)
        else {
            return None;
        };
        let Some(ExprKind::Fn(stored)) = expr_kind(hir, hir.skip_type_assertions(value)) else {
            return None;
        };
        // The value of the assignment is the function, so nothing may take it.
        let is_dropped = match bound.parent_of_expr(outermost_cast(hir, bound, assignment)) {
            Parent::Stmt(statement) => matches!(hir[statement].kind, StmtKind::Expr(_)),
            Parent::Expr(above) => matches!(expr_kind(hir, above),
                Some(ExprKind::Binary { op: BinOp::Comma, left, .. }) if left == assignment),
            _ => false,
        };
        let is_plain_store = store.kind == StoreKind::Assign
            && target == store.target
            && is_dropped
            && !bound.finds_itself(hir, stored);
        if !is_plain_store {
            return None;
        }
        functions.push(stored);
    }
    Some(functions)
}

/// `e` calls a name that is not settled. Returns what each function answers with that the name may hold.
fn find_answers_of_stored_functions(
    hir: &File<'_>,
    bound: &Bound<'_>,
    e: ExprId,
) -> Option<SmallVec<[ExprId; 2]>> {
    let Some(ExprKind::Call(call)) = expr_kind(hir, e) else {
        return None;
    };
    let callee = hir.skip_type_assertions(hir[call].callee);
    let (Some(ExprKind::Ident(_)), Binding::Symbol(name)) =
        (expr_kind(hir, callee), bound.binding(callee))
    else {
        return None;
    };
    if hir[call].chain != Chain::No || bound.dynamic_lookup_scope(NodeData::Expr(callee)).is_some()
    {
        return None;
    }
    let functions = find_functions_stored_to(hir, bound, name)?.into_iter();
    let answers: Option<SmallVec<_>> = functions.map(|it| last_answer_of(hir, it)).collect();
    answers.filter(|_| !is_answer_used_otherwise_than_called(hir, bound, name))
}

fn is_answer_of_callee_only_called(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    let Some(ExprKind::Call(call)) = expr_kind(hir, e) else {
        return false;
    };
    !settled_chain(hir, bound, hir[call].callee).any(|name| {
        settled_symbol(hir, bound, name)
            .is_some_and(|name| is_answer_used_otherwise_than_called(hir, bound, name))
    })
}

pub(super) fn is_nothing(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    let e = hir.skip_type_assertions(e);
    matches!(
        expr_kind(hir, e),
        Some(ExprKind::Null | ExprKind::Unary { op: UnOp::Void, .. })
    ) || is_free_name(hir, bound, e, &[known::undefined])
}

fn find_require_among_all_that_is_stored(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    left: StepsLeft,
) -> Option<OwnRequire> {
    let Text { hir, bound, .. } = text;
    if !left.passes_late || !left.passes_and || !left.passes_get_builtin_module {
        return None;
    }
    let (Some(ExprKind::Ident(_)), Binding::Symbol(holder)) = (expr_kind(hir, e), bound.binding(e))
    else {
        return None;
    };
    if bound.dynamic_lookup_scope(NodeData::Expr(e)).is_some() {
        return None;
    }
    if IS_ASKING_WHOLE_FILE.replace(true) {
        return None;
    }
    let holders = &hir.lazy.cells.names_that_hold_own_requires;
    let holders = holders.get_or_init(|| list_names_that_hold_own_requires(text));
    IS_ASKING_WHOLE_FILE.set(false);
    let found = holders.binary_search_by_key(&holder, |it| it.0).ok()?;
    if lets_made_requires_out_of_sight(text) {
        return None;
    }
    Some(match holders[found].1 {
        true => OwnRequire::Made,
        false => OwnRequire::OfFile,
    })
}

/// How a mention uses a name that it neither calls nor only tests. The entries of a name lie in this order, and
/// `is_used_otherwise_than_called` reads the first of them, so `OfCallResult` stays the last.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(crate) enum OtherUse {
    Escaped,
    Tracked,
    /// The mention is what a plain function answers with.
    Answered,
    OfCallResult,
}

const _: () = assert!(size_of::<(SymbolId, OtherUse)>() == 8);

fn list_names_used_otherwise_than_called(
    hir: &File<'_>,
    bound: &Bound<'_>,
) -> Box<[(SymbolId, OtherUse)]> {
    let mut names: Vec<(SymbolId, OtherUse)> = Vec::new();
    for mention in (0..hir.exprs.len() as u32).map(ExprId) {
        if !bound.is_evaluated_ident(mention) || bound.is_store_target(mention) {
            continue;
        }
        let Binding::Symbol(name) = bound.binding(mention) else {
            continue;
        };
        let written = outermost_cast(hir, bound, mention);
        let is_callee = matches!(bound.parent_of_expr(written), Parent::Expr(user)
            if matches!(expr_kind(hir, user), Some(ExprKind::Call(call)) if hir[call].callee == written));
        if !is_called_or_asked_to_resolve(hir, bound, mention)
            && !is_only_tested(hir, bound, written)
        {
            let other_use = match bound.parent_of_expr(written) {
                Parent::Expr(member)
                    if (hir.member_key(member)).is_some_and(|(object, _)| object == written) =>
                {
                    OtherUse::Tracked
                }
                Parent::VarInit(declaration)
                    if matches!(bound.initialized_binding(hir[declaration].pat),
                        Binding::Symbol(taker) if bound.is_stable_binding(taker)) =>
                {
                    OtherUse::Tracked
                }
                _ if find_function_answered_by(hir, bound, written).is_some() => OtherUse::Answered,
                _ => OtherUse::Escaped,
            };
            names.push((name, other_use));
        } else if let (true, Parent::Expr(answer)) = (is_callee, bound.parent_of_expr(written))
            && !is_called_or_asked_to_resolve(hir, bound, answer)
            && !is_only_tested(hir, bound, outermost_cast(hir, bound, answer))
        {
            names.push((name, OtherUse::OfCallResult));
        }
    }
    names.shared_sort_unstable();
    names.dedup();
    names.into_boxed_slice()
}

fn is_used_otherwise_than_called(hir: &File<'_>, bound: &Bound<'_>, name: SymbolId) -> bool {
    let names = &hir.lazy.cells.names_used_otherwise_than_called;
    let names = names.get_or_init(|| list_names_used_otherwise_than_called(hir, bound));
    let start = names.partition_point(|it| it.0 < name);
    (names[start..].first()).is_some_and(|it| it.0 == name && it.1 != OtherUse::OfCallResult)
}

fn has_other_use(hir: &File<'_>, bound: &Bound<'_>, name: SymbolId, other_use: OtherUse) -> bool {
    let names = &hir.lazy.cells.names_used_otherwise_than_called;
    let names = names.get_or_init(|| list_names_used_otherwise_than_called(hir, bound));
    names.binary_search(&(name, other_use)).is_ok()
}

fn is_answer_used_otherwise_than_called(
    hir: &File<'_>,
    bound: &Bound<'_>,
    function: SymbolId,
) -> bool {
    let names = &hir.lazy.cells.names_used_otherwise_than_called;
    let names = names.get_or_init(|| list_names_used_otherwise_than_called(hir, bound));
    names.binary_search_by_key(&function, |it| it.0).is_ok()
}

/// Returns the plain function that answers with `written`, which `last_answer_of` gives.
fn find_function_answered_by(hir: &File<'_>, bound: &Bound<'_>, written: ExprId) -> Option<FnId> {
    let mut value = written;
    let function = loop {
        match bound.parent_of_expr(value) {
            Parent::Expr(above)
                if matches!(expr_kind(hir, above),
                    Some(ExprKind::Binary { op: BinOp::Comma, right, .. }) if right == value) =>
            {
                value = outermost_cast(hir, bound, above);
            }
            Parent::FnBody(function) => break function,
            Parent::Stmt(statement) => match bound.parent_of_stmt(statement) {
                Parent::FnBody(function) => break function,
                _ => return None,
            },
            _ => return None,
        }
    };
    (last_answer_of(hir, function) == Some(value)).then_some(function)
}

fn find_name_of_function(hir: &File<'_>, bound: &Bound<'_>, function: FnId) -> Option<SymbolId> {
    match bound.fns[function.idx()].owner {
        FnOwner::Stmt(_) => Some(bound.declared_symbol(Decl::Fn(function))),
        FnOwner::Expr(written) => match bound.parent_of_expr(outermost_cast(hir, bound, written)) {
            Parent::VarInit(declaration) => match bound.initialized_binding(hir[declaration].pat) {
                Binding::Symbol(name) => Some(name),
                _ => None,
            },
            _ => None,
        },
        _ => None,
    }
}

/// Returns the name that is not settled and that `find_functions_stored_to` says may hold `function`.
fn find_name_stored_with(hir: &File<'_>, bound: &Bound<'_>, function: FnId) -> Option<SymbolId> {
    let name = find_name_of_function(hir, bound, function).or_else(|| {
        let FnOwner::Expr(written) = bound.fns[function.idx()].owner else {
            return None;
        };
        let written = outermost_cast(hir, bound, written);
        let Parent::Expr(assignment) = bound.parent_of_expr(written) else {
            return None;
        };
        match expr_kind(hir, assignment) {
            Some(ExprKind::Assign { target, value, .. }) if value == written => {
                match bound.binding(target) {
                    Binding::Symbol(name) => Some(name),
                    _ => None,
                }
            }
            _ => None,
        }
    })?;
    let functions = find_functions_stored_to(hir, bound, name)?;
    functions.contains(&function).then_some(name)
}

/// Returns true if the file reaches `function` by one name alone, only calls that name, and the build follows each of
/// those calls to a require.
fn is_followed_at_every_call_of(
    text: Text<'_, '_, '_, '_>,
    decisions: &Decisions<'_>,
    function: FnId,
) -> bool {
    let Text { hir, bound, .. } = text;
    let find_written = |name: Atom| find_identifiers_written(hir, name);
    let name = find_only_name_of(hir, bound, function, &find_written, false)
        .or_else(|| find_name_stored_with(hir, bound, function));
    let Some(name) = name else {
        return false;
    };
    // The load analysis follows a call with the decisions of the file, and so does this.
    let text = Text::of(hir, bound, Some(decisions));
    let mentions = find_mentions_of(hir, bound, name, bound.symbol(name).name);
    !is_answer_used_otherwise_than_called(hir, bound, name)
        && mentions.into_iter().all(|mention| {
            let callee = outermost_cast(hir, bound, mention);
            match bound.parent_of_expr(callee) {
                Parent::Expr(call) => {
                    // A call that the build finds late is held by its name from the folder of the file alone.
                    let found = || follow_to_own_require(text, call, StepsLeft::ALL);
                    !matches!(expr_kind(hir, call), Some(ExprKind::Call(id)) if hir[id].callee == callee)
                        || matches!(found(), Some(OwnRequire::Made | OwnRequire::OfFile))
                }
                _ => true,
            }
        })
}

/// `holder` is a settled name that holds a made require. Returns true if the build follows the require to every call:
/// no mention hands the name on, the build follows every call of each function that answers with it, and the same
/// holds for each settled name that takes it.
fn is_settled_holder_in_sight(
    text: Text<'_, '_, '_, '_>,
    decisions: &Decisions<'_>,
    holder: SymbolId,
    names_left: usize,
) -> bool {
    let Text { hir, bound, .. } = text;
    if is_exported(bound, holder) {
        return true;
    }
    let has = |other_use: OtherUse| has_other_use(hir, bound, holder, other_use);
    if has(OtherUse::Escaped) {
        return false;
    }
    if !has(OtherUse::Answered) && !has(OtherUse::Tracked) {
        return true;
    }
    let mentions = find_mentions_of(hir, bound, holder, bound.symbol(holder).name);
    mentions.into_iter().all(|mention| {
        let written = outermost_cast(hir, bound, mention);
        if let Some(function) = find_function_answered_by(hir, bound, written) {
            return is_followed_at_every_call_of(text, decisions, function);
        }
        let Parent::VarInit(declaration) = bound.parent_of_expr(written) else {
            return true;
        };
        match bound.initialized_binding(hir[declaration].pat) {
            Binding::Symbol(taker) if bound.is_stable_binding(taker) => {
                names_left > 0 && is_settled_holder_in_sight(text, decisions, taker, names_left - 1)
            }
            _ => true,
        }
    })
}

thread_local! {
    static IS_ASKING_WHOLE_FILE: Cell<bool> = const { Cell::new(false) };
}

fn is_called_or_asked_to_resolve(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    let e = outermost_cast(hir, bound, e);
    let is_callee = |e: ExprId| {
        matches!(bound.parent_of_expr(e), Parent::Expr(user)
            if matches!(expr_kind(hir, user), Some(ExprKind::Call(call)) if hir[call].callee == e))
    };
    is_callee(e)
        || matches!(bound.parent_of_expr(e), Parent::Expr(member)
            if matches!(hir.member_key(member), Some((object, MemberKey::Name(known::resolve))) if object == e)
                && is_callee(outermost_cast(hir, bound, member)))
}

fn find_choice_that_hands_on(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> Option<ExprId> {
    let Parent::Expr(above) = bound.parent_of_expr(e) else {
        return None;
    };
    let hands_on = match expr_kind(hir, above) {
        Some(ExprKind::Cond { test, .. }) => test != e,
        Some(ExprKind::Binary { op, .. }) => {
            matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma)
        }
        _ => false,
    };
    hands_on.then(|| outermost_cast(hir, bound, above))
}

fn goes_out_of_sight(hir: &File<'_>, bound: &Bound<'_>, made: ExprId) -> bool {
    let mut e = outermost_cast(hir, bound, made);
    loop {
        if is_called_or_asked_to_resolve(hir, bound, e) || is_only_tested(hir, bound, e) {
            return false;
        }
        // This runs below `lets_made_requires_out_of_sight`, which the load analysis asks, so it cannot ask the load
        // analysis about the calls as `is_followed_at_every_call_of` does.
        let is_answer_in_sight = |function: FnId| {
            find_name_of_function(hir, bound, function).is_some_and(|name| {
                bound.is_stable_binding(name)
                    && !is_exported(bound, name)
                    && !is_answer_used_otherwise_than_called(hir, bound, name)
            })
        };
        let call_where_written = |function: FnId| match bound.fns[function.idx()].owner {
            FnOwner::Expr(written) => {
                let written = outermost_cast(hir, bound, written);
                match bound.parent_of_expr(written) {
                    Parent::Expr(call) => (matches!(expr_kind(hir, call), Some(ExprKind::Call(id))
                        if hir[id].callee == written))
                    .then_some(call),
                    _ => None,
                }
            }
            _ => None,
        };
        let above = match bound.parent_of_expr(e) {
            Parent::Expr(above) => above,
            Parent::VarInit(declaration) => {
                return match (
                    hir[hir[declaration].pat].kind,
                    bound.initialized_binding(hir[declaration].pat),
                ) {
                    (PatKind::Ident(_), Binding::Symbol(name)) => {
                        !bound.is_stable_binding(name)
                            && is_used_otherwise_than_called(hir, bound, name)
                    }
                    _ => true,
                };
            }
            Parent::FnBody(function) => match call_where_written(function) {
                Some(call) => {
                    e = outermost_cast(hir, bound, call);
                    continue;
                }
                None => return !is_answer_in_sight(function),
            },
            Parent::Stmt(statement) => {
                return match hir[statement].kind {
                    StmtKind::Expr(_) => false,
                    StmtKind::Return(_) => {
                        let mut around = statement;
                        let function = loop {
                            around = match bound.parent_of_stmt(around) {
                                Parent::Stmt(above) => above,
                                Parent::Case(case) => bound.case_stmt[case.idx()],
                                Parent::FnBody(function) => break Some(function),
                                _ => break None,
                            };
                        };
                        !function.is_some_and(is_answer_in_sight)
                    }
                    _ => true,
                };
            }
            _ => return true,
        };
        if let Some(around) = find_choice_that_hands_on(hir, bound, e) {
            e = around;
            continue;
        }
        let Some(ExprKind::Assign {
            op: None | Some(BinOp::Or | BinOp::Nullish),
            target,
            value,
        }) = expr_kind(hir, above)
        else {
            return true;
        };
        let stays_in_sight = value == e
            && matches!((expr_kind(hir, target), bound.binding(target)),
                (Some(ExprKind::Ident(_)), Binding::Symbol(name))
                    if !is_used_otherwise_than_called(hir, bound, name)
                        && !is_exported(bound, name));
        if !stays_in_sight {
            return true;
        }
        e = outermost_cast(hir, bound, above);
    }
}

fn find_name_that_takes(hir: &File<'_>, bound: &Bound<'_>, made: ExprId) -> Option<SymbolId> {
    let mut e = outermost_cast(hir, bound, made);
    while let Some(around) = find_choice_that_hands_on(hir, bound, e) {
        e = around;
    }
    let taker = match bound.parent_of_expr(e) {
        Parent::VarInit(declaration) => bound.initialized_binding(hir[declaration].pat),
        Parent::Expr(above) => match expr_kind(hir, above) {
            Some(ExprKind::Assign { target, value, .. }) if value == e => bound.binding(target),
            _ => return None,
        },
        _ => return None,
    };
    match taker {
        Binding::Symbol(name) => Some(name),
        _ => None,
    }
}

fn is_followed_to_every_call(
    text: Text<'_, '_, '_, '_>,
    decisions: &Decisions<'_>,
    made: ExprId,
) -> bool {
    let Text { hir, bound, .. } = text;
    if goes_out_of_sight(hir, bound, made) {
        return false;
    }
    let is_base_read = find_made_require(text, made, StepsLeft::ALL).is_some()
        || may_use_own_file(text, made, StepsLeft::ALL, false);
    let Some(holder) = find_name_that_takes(hir, bound, made) else {
        let written = outermost_cast(hir, bound, made);
        return is_base_read
            || is_only_tested(hir, bound, written)
            || matches!(bound.parent_of_expr(written), Parent::Stmt(statement)
                if matches!(hir[statement].kind, StmtKind::Expr(_)));
    };
    if bound.is_stable_binding(holder) {
        let names_left = LONGEST_CHAIN_OF_BINDINGS;
        return is_base_read && is_settled_holder_in_sight(text, decisions, holder, names_left);
    }
    if IS_ASKING_WHOLE_FILE.replace(true) {
        return true;
    }
    let holders = &hir.lazy.cells.names_that_hold_own_requires;
    let holders = holders.get_or_init(|| list_names_that_hold_own_requires(text));
    IS_ASKING_WHOLE_FILE.set(false);
    holders.binary_search_by_key(&holder, |it| it.0).is_ok()
}

pub fn find_made_requires_that_go_out_of_sight(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
) -> Vec<ExprId> {
    let text = Text::of(hir, bound, None);
    let early = StepsLeft::ALL.without_late();
    let calls = (0..hir.exprs.len() as u32).map(ExprId);
    let made = calls.filter(|&e| {
        matches!(expr_kind(hir, e), Some(ExprKind::Call(_)))
            && !decisions.is_dead_expr(e)
            && find_arguments_of_create_require(text, e, early).is_some()
    });
    made.filter(|&made| !is_followed_to_every_call(text, decisions, made))
        .collect()
}

fn lets_made_requires_out_of_sight(text: Text<'_, '_, '_, '_>) -> bool {
    let Text { hir, bound, .. } = text;
    if IS_ASKING_WHOLE_FILE.replace(true) {
        return true;
    }
    let answer = bound.lets_made_requires_out_of_sight(|| {
        let text = Text::of(hir, bound, None);
        let early = StepsLeft::ALL.without_late();
        (0..hir.exprs.len() as u32).map(ExprId).any(|e| {
            matches!(expr_kind(hir, e), Some(ExprKind::Call(_)))
                && find_arguments_of_create_require(text, e, early).is_some()
                && goes_out_of_sight(hir, bound, e)
        })
    });
    IS_ASKING_WHOLE_FILE.set(false);
    answer
}

fn list_names_that_hold_own_requires(text: Text<'_, '_, '_, '_>) -> Box<[(SymbolId, bool)]> {
    let text = Text::of(text.hir, text.bound, None);
    let mut holders = Vec::new();
    let mut stores = text.bound.stores();
    while let Some(first) = stores.first() {
        let count = stores.partition_point(|store| store.symbol == first.symbol);
        let (of_holder, rest) = stores.split_at(count);
        match find_require_in_all_stores(text, first.symbol, of_holder) {
            Some(OwnRequire::Made) => holders.push((first.symbol, true)),
            Some(OwnRequire::OfFile) => holders.push((first.symbol, false)),
            _ => {}
        }
        stores = rest;
    }
    holders.into_boxed_slice()
}

fn find_require_in_all_stores(
    text: Text<'_, '_, '_, '_>,
    holder: SymbolId,
    stores: &[SymbolStore],
) -> Option<OwnRequire> {
    let Text { hir, bound, .. } = text;
    let [Decl::Var(pattern)] = *bound.symbol(holder).decls else {
        return None;
    };
    let is_stored_as_written = matches!(
        bound.binding_stability(holder),
        BindingStability::Stored | BindingStability::NotInitializedOnce
    ) && matches!(
        bound.binding_kind(holder),
        BindingKind::Let | BindingKind::Var
    ) && matches!(hir[pattern].kind, PatKind::Ident(_))
        && !bound.is_visible_to_eval(holder)
        && !bound.is_appended_symbol(holder)
        && !bound.runtime.is_stored_by_function_of_block(holder)
        && !(bound.runtime.redeclared_commonjs_variables().iter()).any(|it| it.0 == holder);
    if !is_stored_as_written {
        return None;
    }
    let PatParent::Var(declaration) = bound.pat_parent[pattern.idx()] else {
        return None;
    };
    let statement = bound.var_stmt[declaration.idx()];
    if let Parent::Stmt(above) = bound.parent_of_stmt(statement)
        && matches!(hir[above].kind,
            StmtKind::ForOf { left, .. } | StmtKind::ForIn { left, .. } if left == statement)
    {
        return None;
    }
    let within = StepsLeft {
        passes_and: false,
        passes_choices: false,
        ..StepsLeft::ALL
    };
    let mut held = None;
    let mut holds_no_other = |value: ExprId| {
        let found = follow_to_own_require(text, value, within);
        match found {
            Some(OwnRequire::Made | OwnRequire::OfFile) => *held.get_or_insert(found) == found,
            _ => is_nothing(hir, bound, value),
        }
    };
    if !hir[declaration].init.some().is_none_or(&mut holds_no_other) {
        return None;
    }
    for store in stores {
        let is_plain = matches!(
            store.kind,
            StoreKind::Assign | StoreKind::CompoundAssign(BinOp::Or | BinOp::Nullish)
        );
        let Parent::Expr(assignment) = bound.parent_of_expr(store.target) else {
            return None;
        };
        match expr_kind(hir, assignment) {
            Some(ExprKind::Assign { target, value, .. })
                if is_plain && target == store.target && holds_no_other(value) => {}
            _ => return None,
        }
    }
    // `is_exported` goes through every export of the file, so it comes last.
    held.flatten().filter(|_| {
        !is_used_otherwise_than_called(hir, bound, holder) && !is_exported(bound, holder)
    })
}

fn return_value_of_function(hir: &File<'_>, call: Call, function: FnId) -> Option<ExprId> {
    match (call.chain, hir[function].body) {
        (Chain::No, FnBody::Block(statements)) if statements.len() != 1 => None,
        (Chain::No, _) => last_answer_of(hir, function),
        _ => None,
    }
}

/// Returns what a plain function answers with: its body if that is an expression, or the value of the `return` that
/// ends its body, where each statement before is a declaration or an expression and so cannot answer.
fn last_answer_of(hir: &File<'_>, function: FnId) -> Option<ExprId> {
    let function = &hir[function];
    let is_plain_function = matches!(function.kind, FnKind::Arrow | FnKind::Expr | FnKind::Decl)
        && !function.flags.intersects(Flags::ASYNC | Flags::GENERATOR);
    if !is_plain_function {
        return None;
    }
    match function.body {
        FnBody::Expr(value) => Some(value),
        FnBody::Block(statements) => {
            let last = statements.len().checked_sub(1)?;
            let kind_at = |at: usize| hir[hir.id_at(statements, at)].kind;
            let cannot_answer = |at| matches!(kind_at(at), StmtKind::Var(_) | StmtKind::Expr(_));
            match kind_at(last) {
                StmtKind::Return(value) if (0..last).all(cannot_answer) => value.some(),
                _ => None,
            }
        }
        FnBody::None => None,
    }
}

fn live_branch(hir: &File<'_>, decisions: &Decisions<'_>, e: ExprId) -> Option<ExprId> {
    let Some(ExprKind::Cond { branches, .. }) = expr_kind(hir, e) else {
        return None;
    };
    let Branches { yes, no } = hir.branches(branches);
    match (decisions.is_dead_expr(yes), decisions.is_dead_expr(no)) {
        (false, true) => Some(yes),
        (true, false) => Some(no),
        (false, false) | (true, true) => None,
    }
}

pub fn find_result_expression(
    hir: &File<'_>,
    decisions: &Decisions<'_>,
    e: ExprId,
) -> Option<ExprId> {
    live_branch(hir, decisions, e).or_else(|| iife_return_value(hir, e))
}

fn find_settled_parameter(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> Option<(FnId, usize)> {
    let Some(ExprKind::Ident(_)) = expr_kind(hir, e) else {
        return None;
    };
    let Binding::Symbol(symbol) = bound.binding(e) else {
        return None;
    };
    let &[Decl::Param(pattern)] = bound.symbol(symbol).decls else {
        return None;
    };
    let PatParent::Param(id) = bound.pat_parent[pattern.idx()] else {
        return None;
    };
    let is_settled = bound.stores_to(symbol).is_empty()
        && !bound.is_visible_to_eval(symbol)
        && bound.dynamic_lookup_scope(NodeData::Expr(e)).is_none()
        && !hir[id].flags.contains(Flags::REST)
        && hir[id].default.is_none();
    let function = bound.param_fn[id.idx()];
    let index = hir[function].params.iter().position(|it| it == id)?;
    is_settled.then_some((function, index))
}

fn argument_at(hir: &File<'_>, arguments: IdList<ExprId>, index: usize) -> Option<ExprId> {
    let mut passed = hir.ids(arguments).take(index + 1);
    let is_spread = |it| matches!(expr_kind(hir, it), Some(ExprKind::Spread(_)));
    match passed.clone().any(is_spread) {
        true => None,
        false => passed.nth(index),
    }
}

fn find_call_around(hir: &File<'_>, bound: &Bound<'_>, function: FnId) -> Option<(ExprId, Call)> {
    let FnOwner::Expr(expression) = bound.fns[function.idx()].owner else {
        return None;
    };
    let Parent::Expr(above) = bound.parent_of_expr(expression) else {
        return None;
    };
    match expr_kind(hir, above) {
        Some(ExprKind::Call(call)) => Some((expression, hir[call])),
        _ => None,
    }
}

fn is_given_require_of_file(
    text: Text<'_, '_, '_, '_>,
    (function, index): (FnId, usize),
    left: StepsLeft,
) -> bool {
    let Text {
        hir,
        bound,
        decisions,
        ..
    } = text;
    let Some((expression, call)) = find_call_around(hir, bound, function) else {
        return false;
    };
    let is_require_of_file = |arguments: IdList<ExprId>| {
        argument_at(hir, arguments, index).is_some_and(|argument| {
            follow_to_own_require(text, argument, left) == Some(OwnRequire::OfFile)
        })
    };
    if call.callee == expression {
        return is_require_of_file(call.args);
    }
    let Some(ExprKind::Fn(caller)) = expr_kind(hir, hir.skip_type_assertions(call.callee)) else {
        return false;
    };
    let place = hir.ids(call.args).position(|it| it == expression);
    let Some(place) = place.filter(|&place| argument_at(hir, call.args, place).is_some()) else {
        return false;
    };
    let Some(held_by) = hir[caller].params.iter().nth(place).map(|id| hir[id]) else {
        return false;
    };
    let PatKind::Ident(name) = hir[held_by.pat].kind else {
        return false;
    };
    if held_by.flags.contains(Flags::REST) {
        return false;
    }
    let held_by = Binding::Symbol(bound.declared_symbol(Decl::Param(held_by.pat)));
    (0..hir.exprs.len() as u32).map(ExprId).any(|e| {
        let ExprKind::Call(inner) = hir[e].kind else {
            return false;
        };
        let inner = hir[inner];
        matches!(expr_kind(hir, inner.callee), Some(ExprKind::Ident(it)) if it == name)
            && bound.binding(inner.callee) == held_by
            && !decisions.is_some_and(|decisions| decisions.is_dead_expr(e))
            && is_require_of_file(inner.args)
    })
}

pub fn gives_first_argument_to_own_require(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    call: Call,
) -> bool {
    let text = Text::of(hir, bound, Some(decisions));
    let made = follow_settled_bindings(hir, bound, call.callee);
    let Some(ExprKind::Call(making)) = expr_kind(hir, made) else {
        return false;
    };
    let making = hir[making];
    let maker = follow_settled_bindings(hir, bound, making.callee);
    let Some(ExprKind::Fn(maker_function)) = expr_kind(hir, maker) else {
        return false;
    };
    let Some(loader) = return_value_of(hir, making, maker) else {
        return false;
    };
    let loader = hir.skip_type_assertions(loader);
    let Some(ExprKind::Fn(loading_function)) = expr_kind(hir, loader) else {
        return false;
    };
    let Some(answer) = return_value_of(hir, call, loader) else {
        return false;
    };
    let Some(ExprKind::Call(loading)) = expr_kind(hir, hir.skip_type_assertions(answer)) else {
        return false;
    };
    let loading = hir[loading];
    let given = find_settled_parameter(hir, bound, hir.skip_type_assertions(loading.callee));
    let Some((owner, place)) = given else {
        return false;
    };
    let names_own_parameter = argument_at(hir, loading.args, 0).is_some_and(|name| {
        let name = hir.skip_type_assertions(name);
        find_settled_parameter(hir, bound, name) == Some((loading_function, 0))
    });
    let is_given_own_require = argument_at(hir, making.args, place).is_some_and(|argument| {
        let left = StepsLeft::ALL.proofs_alone();
        follow_to_own_require(text, argument, left) == Some(OwnRequire::OfFile)
    });
    loading.chain == Chain::No
        && owner == maker_function
        && names_own_parameter
        && is_given_own_require
}

pub fn find_own_require(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: Option<&Decisions<'_>>,
    e: ExprId,
) -> Option<OwnRequire> {
    follow_to_own_require(Text::of(hir, bound, decisions), e, StepsLeft::ALL)
}

pub fn find_other_values_of_own_require(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: Option<&Decisions<'_>>,
    e: ExprId,
) -> OtherValues {
    let text = Text::of(hir, bound, decisions);
    let finds = |left: StepsLeft| follow_to_own_require(text, e, left).is_some();
    if finds(StepsLeft::ALL.proofs_alone()) {
        OtherValues::None
    } else if finds(StepsLeft::ALL.without_choices()) {
        OtherValues::Falsy
    } else {
        OtherValues::Any
    }
}
pub(super) fn follow_to_own_require(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    left: StepsLeft,
) -> Option<OwnRequire> {
    follow_each_side_once(text, e, left, &mut FxHashMap::default())
}

type SidesAsked = FxHashMap<(ExprId, [bool; 2], usize, usize), (usize, Option<OwnRequire>)>;

fn follow_each_side_once(
    text: Text<'_, '_, '_, '_>,
    e: ExprId,
    left: StepsLeft,
    asked: &mut SidesAsked,
) -> Option<OwnRequire> {
    let Text {
        hir,
        bound,
        decisions,
        ..
    } = text;
    if !bound.may_name_own_require() && hir.imported_requires.is_empty() {
        return None;
    }
    let is_parameter_with_require_of_file = |e: ExprId| {
        left.parameters.checked_sub(1).is_some_and(|parameters| {
            find_settled_parameter(hir, bound, e).is_some_and(|parameter| {
                is_given_require_of_file(text, parameter, StepsLeft { parameters, ..left })
            })
        })
    };
    let mut e = hir.skip_type_assertions(e);
    let mut holders = [None; LONGEST_CHAIN_OF_BINDINGS];
    let are_only_called = |holders: &[Option<SymbolId>]| {
        let mut holders = holders.iter().flatten();
        holders.all(|&holder| !is_used_otherwise_than_called(hir, bound, holder))
    };
    for bindings in (0..left.bindings).rev() {
        if is_free_common_js(hir, bound, e, CommonJsVariable::Require)
            || find_module_printed_as_require(hir, bound, e).is_some()
        {
            return Some(OwnRequire::OfFile);
        }
        if left.passes_late
            && matches!(expr_kind(hir, e), Some(ExprKind::Ident(_)))
            && bound.binding(e) == Binding::CommonJs(CommonJsVariable::Require)
        {
            return Some(OwnRequire::OfFile);
        }
        if !left.is_proofs_alone() && names_redeclared_require(hir, bound, e) {
            let written = settled_initializer(hir, bound, e).and_then(|source| {
                let left = StepsLeft { bindings, ..left };
                follow_each_side_once(text, source, left, asked)
            });
            return written.or(Some(OwnRequire::OfFile));
        }
        if let Some(result) =
            decisions.and_then(|decisions| find_result_expression(hir, decisions, e))
        {
            e = hir.skip_type_assertions(result);
            continue;
        }
        if left.passes_late
            && let Some(result) = return_value_of_settled_function(hir, bound, e)
            && let Some(found) =
                follow_each_side_once(text, result, StepsLeft { bindings, ..left }, asked)
            && is_answer_of_callee_only_called(hir, bound, e)
            && are_only_called(&holders)
            && !lets_made_requires_out_of_sight(text)
        {
            return Some(found);
        }
        if left.passes_late
            && let Some(answers) = find_answers_of_stored_functions(hir, bound, e)
        {
            let left = StepsLeft { bindings, ..left };
            let mut found = None;
            let is_one_require = answers.into_iter().all(|answer| {
                let of_answer = follow_each_side_once(text, answer, left, asked);
                matches!(of_answer, Some(OwnRequire::Made | OwnRequire::OfFile))
                    && *found.get_or_insert(of_answer) == of_answer
            });
            if is_one_require && are_only_called(&holders) && !lets_made_requires_out_of_sight(text)
            {
                return found.flatten();
            }
        }
        if left.passes_late
            && let Some(ExprKind::Assign { target, .. }) = expr_kind(hir, e)
            && matches!(expr_kind(hir, target), Some(ExprKind::Ident(_)))
        {
            e = target;
            continue;
        }
        if let Some(ExprKind::Binary {
            op: op @ (BinOp::And | BinOp::Comma),
            right,
            ..
        }) = expr_kind(hir, e)
            && (op == BinOp::Comma || left.passes_and)
        {
            e = hir.skip_type_assertions(right);
            continue;
        }
        if left.passes_choices {
            let sides = match expr_kind(hir, e) {
                Some(ExprKind::Cond { branches, .. }) => {
                    let Branches { yes, no } = hir.branches(branches);
                    Some([yes, no])
                }
                Some(ExprKind::Binary {
                    op: BinOp::Or | BinOp::Nullish,
                    left: first,
                    right: second,
                }) => Some([first, second]),
                _ => None,
            };
            if let Some(sides) = sides {
                let left = StepsLeft {
                    bindings: bindings + 1,
                    ..left
                };
                let mut follow_sides = |left: StepsLeft| {
                    sides.map(|side| {
                        let passes = [left.passes_and, left.passes_late];
                        let key = (side, passes, left.parameters, left.requests);
                        match asked.get(&key) {
                            Some(&(steps, found)) if steps >= left.bindings => found,
                            _ => {
                                let found = follow_each_side_once(text, side, left, asked);
                                asked.insert(key, (left.bindings, found));
                                found
                            }
                        }
                    })
                };
                let mut found = follow_sides(left);
                let mut left = left;
                if left.passes_late && found != [None; 2] && !are_only_called(&holders) {
                    left = left.without_late();
                    found = follow_sides(left);
                }
                if found.contains(&Some(OwnRequire::OfFile)) {
                    return Some(OwnRequire::OfFile);
                }
                let is_made_or_nothing = sides.into_iter().zip(found).all(|(side, found)| {
                    found == Some(OwnRequire::Made) || is_nothing(hir, bound, side)
                });
                let is_made = left.passes_late
                    && is_made_or_nothing
                    && found.contains(&Some(OwnRequire::Made))
                    && !lets_made_requires_out_of_sight(text);
                if is_made {
                    return Some(OwnRequire::Made);
                }
                let mut found = found.into_iter().flatten();
                return found.find(|&it| it == OwnRequire::MadeForChoice);
            }
        }
        if let Some((object, MemberKey::Name(known::require))) = hir.member_key(e) {
            let object = hir.skip_type_assertions(object);
            let is_own_module = is_free_common_js(hir, bound, object, CommonJsVariable::Module)
                && !may_be_modified(hir, bound, CommonJsVariable::Module);
            if is_own_module
                || !left.is_proofs_alone() && names_redeclared_module(hir, bound, object)
            {
                return Some(OwnRequire::OfFile);
            }
        }
        let Some(source) = settled_initializer(hir, bound, e) else {
            if let Some(made) = find_made_require(text, e, left) {
                return Some(made);
            }
            if let Some(made) = find_require_made_for_choice(text, e, left) {
                return Some(made);
            }
            let fewer = StepsLeft { bindings, ..left };
            if let Some(made) = find_require_among_all_that_is_stored(text, e, fewer)
                && are_only_called(&holders)
            {
                return Some(made);
            }
            if let Some(imported) = find_imported_require(hir, bound, e, left) {
                return Some(match imported.origin {
                    RequireOrigin::Made => OwnRequire::MadeInOtherFile(imported.path),
                    RequireOrigin::OfFile => OwnRequire::OfOtherFile(imported.path),
                });
            }
            return is_parameter_with_require_of_file(e).then_some(OwnRequire::OfFile);
        };
        holders[bindings.min(LONGEST_CHAIN_OF_BINDINGS - 1)] = settled_symbol(hir, bound, e);
        e = source;
    }
    None
}

fn find_imported_require_named(
    hir: &File<'_>,
    specifier: Atom,
    export: Atom,
    left: StepsLeft,
) -> Option<ImportedRequire> {
    let (imported, places) = (&hir.imported_requires, &hir.places_of_imported_requires);
    let found = ImportedRequire::find_by_names(imported, places, specifier, export)?;
    (found.other_values <= left.most_other_values()).then_some(*found)
}

fn find_require_imported_as(
    hir: &File<'_>,
    bound: &Bound<'_>,
    symbol: SymbolId,
    left: StepsLeft,
) -> Option<ImportedRequire> {
    let mut declarations = bound.symbol(symbol).decls.iter();
    let (import, export) = declarations.find_map(|&declaration| match declaration {
        Decl::ImportSpec(spec) => {
            (!hir[spec].type_only).then_some((hir[spec].import, hir[spec].imported))
        }
        Decl::ImportDefault(import) => Some((import, known::default)),
        _ => None,
    })?;
    match hir[import].type_only {
        true => None,
        false => find_imported_require_named(hir, hir[import].spec, export, left),
    }
}

fn find_imported_require(
    hir: &File<'_>,
    bound: &Bound<'_>,
    e: ExprId,
    left: StepsLeft,
) -> Option<ImportedRequire> {
    if hir.imported_requires.is_empty() {
        return None;
    }
    let Some((object, MemberKey::Name(export))) = hir.member_key(e) else {
        return find_require_imported_as(hir, bound, settled_symbol(hir, bound, e)?, left);
    };
    let namespace = settled_symbol(hir, bound, hir.skip_type_assertions(object))?;
    let mut declarations = bound.symbol(namespace).decls.iter();
    let import = declarations.find_map(|&declaration| match declaration {
        Decl::ImportNamespace(import) => (!hir[import].type_only).then_some(import),
        _ => None,
    })?;
    find_imported_require_named(hir, hir[import].spec, export, left)
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct ExportedRequire {
    pub export: Atom,
    pub path: Option<Atom>,
    pub origin: RequireOrigin,
    pub other_values: OtherValues,
}

type WrittenRequire = (Option<Atom>, RequireOrigin);

fn find_require_written_as(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    e: ExprId,
    left: StepsLeft,
) -> Option<WrittenRequire> {
    match follow_to_own_require(Text::of(hir, bound, Some(decisions)), e, left)? {
        OwnRequire::OfFile => (!may_be_modified(hir, bound, CommonJsVariable::Require)
            && !redeclares_module(bound))
        .then_some((None, RequireOrigin::OfFile)),
        OwnRequire::Made => Some((None, RequireOrigin::Made)),
        OwnRequire::MadeForPath(_) | OwnRequire::MadeForChoice => None,
        OwnRequire::OfOtherFile(path) => Some((Some(path), RequireOrigin::OfFile)),
        OwnRequire::MadeInOtherFile(path) => Some((Some(path), RequireOrigin::Made)),
    }
}

fn find_require_held_by(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    symbol: SymbolId,
    left: StepsLeft,
) -> Option<WrittenRequire> {
    let stability = bound.binding_stability(symbol);
    match (stability, bound.binding_initializer(hir, symbol)) {
        (BindingStability::Stable, BindingInitializer::Expression(source)) => {
            find_require_written_as(hir, bound, decisions, source, left)
        }
        (BindingStability::Linked, BindingInitializer::Import) => {
            let imported = find_require_imported_as(hir, bound, symbol, left)?;
            Some((Some(imported.path), imported.origin))
        }
        _ => None,
    }
}

pub fn find_exported_requires(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
) -> Vec<ExportedRequire> {
    let exports = bound.table(bound.symbol(bound.file_symbol).exports);
    let find_written = |declaration: Decl, left: StepsLeft| match declaration {
        Decl::ExportSpec(specifier) => {
            let item = hir[specifier];
            let statement = hir[item.export];
            if item.type_only || statement.type_only {
                return None;
            }
            if statement.has_module_specifier {
                let imported = find_imported_require_named(hir, statement.spec, item.local, left)?;
                return Some((Some(imported.path), imported.origin));
            }
            match bound.exported_binding(specifier) {
                Binding::Symbol(local) => find_require_held_by(hir, bound, decisions, local, left),
                Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => None,
            }
        }
        Decl::Var(_) => find_require_held_by(
            hir,
            bound,
            decisions,
            bound.declared_symbol(declaration),
            left,
        ),
        Decl::ExportExpr(statement) => match hir[statement].kind {
            StmtKind::ExportDefault(value) => {
                find_require_written_as(hir, bound, decisions, value, left)
            }
            _ => None,
        },
        _ => None,
    };
    let exported = exports.iter().filter_map(|&(export, symbol)| {
        let find = |left: StepsLeft| {
            let mut declarations = bound.symbol(symbol).decls.iter();
            declarations.find_map(|&declaration| find_written(declaration, left))
        };
        let (path, origin) = find(StepsLeft::ALL)?;
        let other_values = if find(StepsLeft::ALL.proofs_alone()).is_some() {
            OtherValues::None
        } else if find(StepsLeft::ALL.without_choices()).is_some() {
            OtherValues::Falsy
        } else {
            OtherValues::Any
        };
        Some(ExportedRequire {
            export,
            path,
            origin,
            other_values,
        })
    });
    let mut found: Vec<ExportedRequire> = exported.collect();
    let mut taken: Option<FxHashSet<Atom>> = None;
    for statement in hir.ids(hir.body) {
        let StmtKind::ExportStar {
            spec,
            alias,
            type_only: false,
            ..
        } = hir[statement].kind
        else {
            continue;
        };
        if alias.is_some() {
            continue;
        }
        for imported in hir
            .imported_requires
            .iter()
            .filter(|it| it.specifier == spec)
        {
            let taken = taken.get_or_insert_with(|| {
                let own = exports.iter().map(|&(export, _)| export);
                own.chain(found.iter().map(|it| it.export)).collect()
            });
            if taken.insert(imported.export) {
                found.push(ExportedRequire {
                    export: imported.export,
                    path: Some(imported.path),
                    origin: imported.origin,
                    other_values: imported.other_values,
                });
            }
        }
    }
    found
}

fn settled_initializer(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> Option<ExprId> {
    match bound.binding_initializer(hir, settled_symbol(hir, bound, e)?) {
        BindingInitializer::Expression(source) => Some(hir.skip_type_assertions(source)),
        _ => None,
    }
}

fn settled_chain(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> impl Iterator<Item = ExprId> {
    let first = hir.skip_type_assertions(e);
    let chain = std::iter::successors(Some(first), move |&e| settled_initializer(hir, bound, e));
    chain.take(LONGEST_CHAIN_OF_BINDINGS + 1)
}

pub(super) fn follow_settled_bindings(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> ExprId {
    settled_chain(hir, bound, e).last().unwrap_or(e)
}

pub fn holds_import_meta_require(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    if !bound.may_name_own_require() || is_import_meta_require(hir, e) {
        return false;
    }
    let is_import_meta = |e: ExprId| {
        let held = follow_settled_bindings(hir, bound, e);
        matches!(expr_kind(hir, held), Some(ExprKind::ImportMeta))
    };
    settled_chain(hir, bound, e).any(|e| {
        if let Some((object, MemberKey::Name(known::require))) = hir.member_key(e) {
            return is_import_meta(object);
        }
        let held = settled_symbol(hir, bound, e).map(|it| bound.binding_initializer(hir, it));
        matches!(held, Some(BindingInitializer::PatternProperty { source, path })
            if path[..] == [known::require] && is_import_meta(source))
    })
}

pub fn is_made_require(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    let text = Text::of(hir, bound, None);
    let chain = settled_chain(hir, bound, e).take(LONGEST_CHAIN_OF_BINDINGS);
    chain
        .last()
        .is_some_and(|e| find_arguments_of_create_require(text, e, StepsLeft::ALL).is_some())
}

/// `make()` and `(() => require)()`: a function of the file answers with a `require()`.
pub fn answers_with_require(
    hir: &File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    e: ExprId,
) -> bool {
    let mut e = follow_settled_bindings(hir, bound, e);
    for _ in 0..LONGEST_CHAIN_OF_BINDINGS {
        let Some(result) = return_value_of_settled_function(hir, bound, e) else {
            return false;
        };
        if is_made_require(hir, bound, result)
            || find_own_require(hir, bound, Some(decisions), result) == Some(OwnRequire::OfFile)
        {
            return true;
        }
        e = follow_settled_bindings(hir, bound, result);
    }
    false
}

pub fn is_create_require_behind_get_builtin_module(
    hir: &File<'_>,
    bound: &Bound<'_>,
    callee: ExprId,
) -> bool {
    let text = Text::of(hir, bound, None);
    let without = StepsLeft {
        passes_get_builtin_module: false,
        ..StepsLeft::ALL
    };
    text.is_create_require(callee, StepsLeft::ALL) && !text.is_create_require(callee, without)
}

pub fn may_still_be_undefined(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    let mut end = None;
    for e in settled_chain(hir, bound, e).take(LONGEST_CHAIN_OF_BINDINGS) {
        let symbol = settled_symbol(hir, bound, e);
        if symbol.is_some_and(|symbol| bound.initial_state(symbol) == InitialState::Undefined) {
            return true;
        }
        end = expr_kind(hir, e);
    }
    !matches!(end, Some(ExprKind::Call(_)))
}

pub fn is_require_made_for_own_file(hir: &File<'_>, bound: &Bound<'_>, callee: ExprId) -> bool {
    find_own_require(hir, bound, None, callee) == Some(OwnRequire::Made)
}
