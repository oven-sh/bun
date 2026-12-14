//! CommonJS files that run no code but their own while they are evaluated.

use super::interop::ModuleKind;
use super::requests::{FileScan, ScannedSite};
use super::wrapped::{InnerModule, InnerModuleKind, WrappedModules};
use super::{BindInput, ModuleRef};
use crate::builtins::id::BuiltinId;
use crate::known_helpers::Quiet;
use crate::load::SourceKind;
use crate::load::loaders::gives_data;
use crate::load::sources::parsed_source;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, Bound, CommonJsVariable, SymbolId};
use bun_sema::hir::{
    self, CallId, Chain, ClassId, ExprId, ExprKind, Flags, FnBody, FnId, MemberKey, MemberKind,
    ModifierKind, NodeData, PropKey, PropKind, StmtId, StmtKind,
};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::program::FileId;

/// Nobody finds such a file half-done, unless a file that it requires runs other code.
pub(super) fn runs_its_own_code_alone(
    input: &BindInput<'_, '_>,
    scan: &FileScan,
    file: FileId,
) -> bool {
    if input.sources.kind(file) != SourceKind::Program {
        return input.sources.kind(file) == SourceKind::Data
            && gives_data(input.sources.loader(file));
    }
    if scan.interop.kind != ModuleKind::CommonJs {
        return false;
    }
    let analysis = input.files.analysis(file);
    let sites = analysis.import_sites.iter().zip(&scan.sites);
    let required = sites.filter_map(|(site, answer)| match (site.kind, answer) {
        (ImportSiteKind::Require(call), ScannedSite::Module(ModuleRef::File(_))) => Some(call),
        _ => None,
    });
    is_quiet_body(input, file, None, required)
}

/// The same of a module in a bundler's wrapper.
pub(super) fn inner_module_runs_its_own_code_alone(
    input: &BindInput<'_, '_>,
    wrapped: &WrappedModules,
    file: FileId,
    inner: &InnerModule,
) -> bool {
    inner.kind == InnerModuleKind::CommonJs
        && !inner.exposes_first_exports()
        && input.sources.kind(file) == SourceKind::Program
        && is_quiet_body(
            input,
            file,
            Some(inner),
            wrapped.calls_in(file).map(|it| it.0),
        )
}

fn is_quiet_body(
    input: &BindInput<'_, '_>,
    file: FileId,
    inner: Option<&InnerModule>,
    required: impl Iterator<Item = ExprId>,
) -> bool {
    let files = input.files;
    let Some(source) = parsed_source(files, file) else {
        return false;
    };
    let (hir, bound, analysis) = (files.hir(file), files.bound(file), files.analysis(file));
    let statements = match inner.map(|inner| hir[inner.callback].body) {
        None => hir.body,
        Some(FnBody::Block(statements)) => statements,
        Some(FnBody::Expr(_) | FnBody::None) => return false,
    };
    let quiet = Quiet {
        atoms: &files.atoms,
        hir,
        bound,
        decisions: &analysis.decisions,
        builtins: &source.builtins,
        allows_reads_of_open_globals: false,
        exports_parameter: None,
        runs_nothing: &|_| false,
    };
    let required: Vec<CallId> = required
        .filter_map(|call| match hir[call].kind {
            ExprKind::Call(call) => Some(call),
            _ => None,
        })
        .collect();
    let makes_symbol = |call: CallId| {
        let mut operands = hir.ids::<ExprId>(hir[call].args);
        let is_described_plainly = match operands.next() {
            Some(text) => matches!(
                hir[hir.skip_type_assertions(text)].kind,
                ExprKind::String(_)
            ),
            None => true,
        };
        is_described_plainly
            && operands.next().is_none()
            && quiet.find_locked_builtin(hir[call].callee) == Some(BuiltinId::Symbol)
    };
    let runs_nothing = |call: CallId| required.contains(&call) || makes_symbol(call);
    let mut body = Body {
        input,
        hir,
        bound,
        quiet: Quiet {
            runs_nothing: &runs_nothing,
            ..quiet
        },
        exports_take_any_name: true,
        exports_parameter: inner.and_then(|inner| inner.exports_parameter),
        module_parameter: inner.and_then(|inner| inner.module_parameter),
    };
    let mut statements = hir.ids::<StmtId>(statements);
    statements.all(|statement| body.is_quiet_statement(statement))
}

struct Body<'a, 'i, 's> {
    input: &'a BindInput<'i, 's>,
    hir: &'a hir::File<'s>,
    bound: &'a Bound<'s>,
    quiet: Quiet<'a, 's>,
    /// No setter can stand on what `module.exports` holds.
    exports_take_any_name: bool,
    /// Of a wrapped module.
    exports_parameter: Option<SymbolId>,
    module_parameter: Option<SymbolId>,
}

impl Body<'_, '_, '_> {
    fn is_quiet_statement(&mut self, statement: StmtId) -> bool {
        if matches!(
            self.hir[statement].kind,
            StmtKind::Import(_)
                | StmtKind::ExportNamed(_)
                | StmtKind::ExportStar { .. }
                | StmtKind::ExportDefault(_)
        ) {
            return false;
        }
        if self.quiet.is_quiet_statement(statement) {
            return true;
        }
        match self.hir[statement].kind {
            StmtKind::Expr(value) => self.marks_exports(value) || self.is_quiet_store(value),
            StmtKind::Class(class) => self.is_quiet_class(class),
            _ => false,
        }
    }

    fn is_variable(&self, expression: ExprId, variable: CommonJsVariable) -> bool {
        let expression = self.hir.skip_type_assertions(expression);
        let parameter = match variable {
            CommonJsVariable::Exports => self.exports_parameter,
            CommonJsVariable::Module => self.module_parameter,
            _ => None,
        };
        let is_named = |binding: Binding| match binding {
            Binding::CommonJs(named) => named == variable,
            Binding::Symbol(symbol) => parameter == Some(symbol),
            _ => false,
        };
        matches!(self.hir[expression].kind, ExprKind::Ident(_))
            && is_named(self.bound.binding(expression))
            && (self.bound)
                .dynamic_lookup_scope(NodeData::Expr(expression))
                .is_none()
    }

    fn named_member(&self, expression: ExprId) -> Option<(ExprId, Atom)> {
        let expression = self.hir.skip_type_assertions(expression);
        let (ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. }) =
            self.hir[expression].kind
        else {
            return None;
        };
        match self.hir.member_key(expression)? {
            (object, MemberKey::Name(name)) if chain == Chain::No => Some((object, name)),
            _ => None,
        }
    }

    fn is_exports(&self, expression: ExprId) -> bool {
        self.is_variable(expression, CommonJsVariable::Exports)
            || self.named_member(expression).is_some_and(|(object, name)| {
                name == known::exports && self.is_variable(object, CommonJsVariable::Module)
            })
    }

    /// `Object.defineProperty(exports, "__esModule", { value: true })`
    fn marks_exports(&self, expression: ExprId) -> bool {
        let hir = self.hir;
        let ExprKind::Call(call) = hir[hir.skip_type_assertions(expression)].kind else {
            return false;
        };
        let defined = self.quiet.find_locked_builtin(hir[call].callee);
        let mut operands = hir.ids::<ExprId>(hir[call].args);
        let (Some(object), Some(key), Some(descriptor), None) = (
            operands.next(),
            operands.next(),
            operands.next(),
            operands.next(),
        ) else {
            return false;
        };
        let ExprKind::Object(members) = hir[hir.skip_type_assertions(descriptor)].kind else {
            return false;
        };
        defined == Some(BuiltinId::ObjectDefineProperty)
            && self.is_variable(object, CommonJsVariable::Exports)
            && matches!(
                hir[hir.skip_type_assertions(key)].kind,
                ExprKind::String(name) if name == known::__esModule
            )
            && members.iter().all(|member| {
                let member = hir[member];
                let names_value = matches!(
                    member.key,
                    PropKey::Name(name) if self.input.files.atoms.bytes(name) == b"value"
                );
                names_value
                    && member.kind == PropKind::Init
                    && self.quiet.is_quiet_expression(member.value)
            })
    }

    /// `module.exports = { a }`, `exports.a = a` and `exports.a = exports.b = void 0`
    fn is_quiet_store(&mut self, expression: ExprId) -> bool {
        let hir = self.hir;
        let expression = hir.skip_type_assertions(expression);
        let ExprKind::Assign {
            op: None,
            target,
            value,
        } = hir[expression].kind
        else {
            return self.quiet.is_quiet_expression(expression);
        };
        if !self.is_quiet_store(value) {
            return false;
        }
        if self.is_exports(target) {
            let mut held = hir.skip_type_assertions(value);
            while let ExprKind::Assign { value, .. } = hir[held].kind {
                held = hir.skip_type_assertions(value);
            }
            let (takes_any_name, is_function) = match hir[held].kind {
                ExprKind::Object(members) => (self.takes_any_name(members), false),
                ExprKind::Fn(_) => (false, true),
                _ => (false, false),
            };
            self.exports_take_any_name &= takes_any_name;
            let is_read_without_getters = takes_any_name || is_function;
            return is_read_without_getters || !self.is_variable(target, CommonJsVariable::Exports);
        }
        self.named_member(target).is_some_and(|(object, name)| {
            self.is_exports(object)
                && self.exports_take_any_name
                && name != known::__proto__
                && self.input.is_plain_name(name)
        })
    }

    fn takes_any_name(&self, members: hir::Span<hir::PropId>) -> bool {
        members.iter().all(|member| {
            let member = self.hir[member];
            let is_value = matches!(
                member.kind,
                PropKind::Init | PropKind::Shorthand | PropKind::Method
            );
            is_value && !matches!(member.key, PropKey::Name(known::__proto__))
        })
    }

    fn is_quiet_class(&self, class: ClassId) -> bool {
        let hir = self.hir;
        let class = &hir[class];
        let has_decorator = |modifiers: hir::Span<hir::ModifierId>| {
            modifiers
                .iter()
                .any(|modifier| matches!(hir[modifier].kind, ModifierKind::Decorator(_)))
        };
        let has_parameter_decorator = |function: FnId| {
            let mut parameters = hir[function].params.iter();
            parameters.any(|parameter| has_decorator(hir.param_modifiers(parameter)))
        };
        class.extends.is_none()
            && !has_decorator(class.modifiers)
            && class.members.iter().all(|member| {
                let member = hir[member];
                let is_static = member.flags.intersects(Flags::STATIC);
                !has_decorator(member.modifiers)
                    && !member.func.some().is_some_and(has_parameter_decorator)
                    && !matches!(member.key, PropKey::Computed(_))
                    && member.kind != MemberKind::StaticBlock
                    && !(is_static && member.kind == MemberKind::Property)
            })
    }
}
