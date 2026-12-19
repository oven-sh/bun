//! Whether a function that is called off a namespace, `ns.f()`, may see the namespace, which is its `this`. One that
//! can't is given `undefined` instead, and the call keeps no other export of the module.

use core::cell::Cell;

use bun_sema::atom::Atom;
use bun_sema::bind::{
    Binding, BindingInitializer, BindingKind, BindingStability, Bound, Decl, FunctionFlags, Parent,
    PatParent, SymbolId, SymbolStore,
};
use bun_sema::hir::{
    BinOp, CallId, ExprId, ExprKind, File, Flags, FnBody, FnId, FnKind, IdList, PatKind, PropKey,
    PropKind, StmtId, StmtKind,
};
use bun_sema::module_format::{ThisPositions, evaluates_own_this};
use bun_sema::program::{FileId, Sym};

use super::{Walk, find_stable_function};
use crate::builtins::table::BuiltinId;
use crate::load::sources::parsed_source;
use crate::modules::ImportBinding;

/// Values looked at on the way to the function. Behind more than that, it counts as one that may see the namespace.
const MOST_STEPS: u32 = 64;

/// Where a value is written, and the call that the value is made in if it is written in a function.
#[derive(Copy, Clone)]
struct Place<'p> {
    file: FileId,
    made_by: Option<&'p MakingCall<'p>>,
}

struct MakingCall<'p> {
    function: FnId,
    arguments: IdList<ExprId>,
    written_at: Place<'p>,
}

enum Argument {
    Given(ExprId),
    LeftOut,
    Unknown,
}

/// The variable of `let name;` holds nothing until something is stored into it.
fn has_no_initializer(hir: &File<'_>, bound: &Bound<'_>, variable: SymbolId) -> bool {
    match bound.initializing_declaration(variable) {
        Some(Decl::Var(name)) => matches!(bound.pat_parent[name.idx()],
            PatParent::Var(declaration) if hir[declaration].init.is_none()),
        Some(_) => false,
        None => bound.binding_kind(variable) == BindingKind::Var,
    }
}

impl Walk<'_, '_> {
    fn reads_this(&self, file: FileId, function: FnId) -> bool {
        let (hir, bound) = (self.input.files.hir(file), self.input.files.bound(file));
        if hir.runtime_function_kind(function) == FnKind::Arrow {
            return false;
        }
        bound.fns[function.idx()].contains_this
            || bound
                .function_flags(function)
                .contains(FunctionFlags::HAS_DIRECT_EVAL)
            || match &self.files[file.idx()] {
                Some(units) => {
                    let jsx_takes_this = || self.input.files.analysis(file).jsx_takes_this();
                    let positions = &units.this_positions;
                    let positions =
                        positions.get_or_init(|| ThisPositions::of(hir, jsx_takes_this()));
                    positions.evaluates_own_this(hir, function)
                }
                None => {
                    let jsx_takes_this = self.input.files.analysis(file).jsx_takes_this();
                    evaluates_own_this(hir, function, jsx_takes_this)
                }
            }
    }

    pub(super) fn may_see_namespace(&self, called: Sym) -> bool {
        self.binding_may_see_namespace(called, &Cell::new(0))
    }

    fn binding_may_see_namespace(&self, defined: Sym, steps: &Cell<u32>) -> bool {
        let place = Place {
            file: defined.file,
            made_by: None,
        };
        self.variable_may_see_namespace(place, defined.id, steps)
    }

    fn variable_may_see_namespace(
        &self,
        place: Place<'_>,
        variable: SymbolId,
        steps: &Cell<u32>,
    ) -> bool {
        let (hir, bound) = (
            self.input.files.hir(place.file),
            self.input.files.bound(place.file),
        );
        match bound.binding_stability(variable) {
            BindingStability::Stable => {}
            BindingStability::Stored => {
                let mut stores = bound.stores_to(variable).iter();
                if stores.any(|store| self.stored_value_may_see_namespace(place, store, steps)) {
                    return true;
                }
                if has_no_initializer(hir, bound, variable) {
                    return false;
                }
            }
            _ => return true,
        }
        match bound.binding_initializer(hir, variable) {
            BindingInitializer::Function(function) => self.reads_this(place.file, function),
            BindingInitializer::Expression(value) => {
                self.value_may_see_namespace(place, value, steps)
            }
            BindingInitializer::Class(_)
            | BindingInitializer::Namespace(_)
            | BindingInitializer::Enum(_) => false,
            BindingInitializer::PatternProperty { source, path } => match path[..] {
                [name] => self.property_may_see_namespace(place, source, name, steps),
                _ => true,
            },
            BindingInitializer::EntityName(_)
            | BindingInitializer::Import
            | BindingInitializer::Opaque => true,
        }
    }

    fn stored_value_may_see_namespace(
        &self,
        place: Place<'_>,
        store: &SymbolStore,
        steps: &Cell<u32>,
    ) -> bool {
        let (hir, bound) = (
            self.input.files.hir(place.file),
            self.input.files.bound(place.file),
        );
        let Parent::Expr(assignment) = bound.parent_of_expr(store.target) else {
            return true;
        };
        match hir[assignment].kind {
            ExprKind::Assign {
                op: None,
                target,
                value,
            } if target == store.target => self.value_may_see_namespace(place, value, steps),
            _ => true,
        }
    }

    /// `name` of an object that `source` has just made.
    fn property_may_see_namespace(
        &self,
        place: Place<'_>,
        source: ExprId,
        name: Atom,
        steps: &Cell<u32>,
    ) -> bool {
        if steps.replace(steps.get() + 1) == MOST_STEPS {
            return true;
        }
        let hir = self.input.files.hir(place.file);
        let source = hir.skip_type_assertions(source);
        match hir[source].kind {
            ExprKind::Call(call) => self.any_returned_value(place, call, &|inside, returned| {
                self.property_may_see_namespace(inside, returned, name, steps)
            }),
            ExprKind::Object(properties) => {
                let mut last = None;
                for property in properties.iter() {
                    match hir.runtime_property_key(property) {
                        _ if hir[property].kind == PropKind::Spread => return true,
                        PropKey::Name(key) if key == name => last = Some(property),
                        PropKey::Name(_) => {}
                        _ => return true,
                    }
                }
                last.is_none_or(|property| {
                    let property = &hir[property];
                    !matches!(
                        property.kind,
                        PropKind::Init | PropKind::Shorthand | PropKind::Method
                    ) || self.value_may_see_namespace(place, property.value, steps)
                })
            }
            _ => true,
        }
    }

    /// `false` also for a value that can't be called.
    fn value_may_see_namespace(&self, place: Place<'_>, value: ExprId, steps: &Cell<u32>) -> bool {
        if steps.replace(steps.get() + 1) == MOST_STEPS {
            return true;
        }
        let hir = self.input.files.hir(place.file);
        let value = hir.skip_type_assertions(value);
        match hir[value].kind {
            ExprKind::Fn(function) => self.reads_this(place.file, function),
            ExprKind::Ident(_) => self.identifier_may_see_namespace(place, value, steps),
            ExprKind::Call(call) => self.result_may_see_namespace(place, call, steps),
            ExprKind::Cond { branches, .. } => {
                let branches = hir.branches(branches);
                self.value_may_see_namespace(place, branches.yes, steps)
                    || self.value_may_see_namespace(place, branches.no, steps)
            }
            ExprKind::Binary { op, left, right } => match op {
                BinOp::Comma => self.value_may_see_namespace(place, right, steps),
                BinOp::And | BinOp::Or | BinOp::Nullish => {
                    self.value_may_see_namespace(place, left, steps)
                        || self.value_may_see_namespace(place, right, steps)
                }
                _ => false,
            },
            ExprKind::Class(_)
            | ExprKind::Object(_)
            | ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex { .. }
            | ExprKind::Template { .. }
            | ExprKind::Array(_) => false,
            _ => true,
        }
    }

    fn identifier_may_see_namespace(
        &self,
        place: Place<'_>,
        name: ExprId,
        steps: &Cell<u32>,
    ) -> bool {
        let bound = self.input.files.bound(place.file);
        let Binding::Symbol(symbol) = bound.binding(name) else {
            return true;
        };
        if let Some((call, argument)) = self.find_argument(place, symbol) {
            return match argument {
                Argument::Given(value) => {
                    self.value_may_see_namespace(call.written_at, value, steps)
                }
                Argument::LeftOut => false,
                Argument::Unknown => true,
            };
        }
        match self.input.graph.import_binding(place.file, symbol) {
            ImportBinding::Local => self.variable_may_see_namespace(place, symbol, steps),
            ImportBinding::Variable(defined) if !self.input.mocks_any_module => {
                self.binding_may_see_namespace(defined, steps)
            }
            _ => true,
        }
    }

    /// What the call that `place` is in passes for `symbol`, if that is a parameter of the function it calls.
    fn find_argument<'p>(
        &self,
        place: Place<'p>,
        symbol: SymbolId,
    ) -> Option<(&'p MakingCall<'p>, Argument)> {
        let call = place.made_by?;
        let (hir, bound) = (
            self.input.files.hir(place.file),
            self.input.files.bound(place.file),
        );
        let mut parameters = hir[call.function].params.iter().enumerate();
        let (index, parameter) = parameters.find_map(|(index, parameter)| {
            let parameter = hir[parameter];
            let declared = bound.declared_symbol(Decl::Param(parameter.pat));
            (declared == symbol).then_some((index, parameter))
        })?;
        if !bound.is_stable_binding(symbol)
            || parameter.flags.contains(Flags::REST)
            || parameter.default.is_some()
            || !matches!(hir[parameter.pat].kind, PatKind::Ident(_))
        {
            return Some((call, Argument::Unknown));
        }
        let written = self.input.files.hir(call.written_at.file);
        let mut given = None;
        for (position, argument) in written.ids(call.arguments).enumerate().take(index + 1) {
            if matches!(written[argument].kind, ExprKind::Spread(_)) {
                return Some((call, Argument::Unknown));
            }
            given = (position == index).then_some(argument);
        }
        Some((call, given.map_or(Argument::LeftOut, Argument::Given)))
    }

    /// `export const load = memoize(read)`: whether a function that `memoize` returns may see it.
    fn result_may_see_namespace(&self, place: Place<'_>, call: CallId, steps: &Cell<u32>) -> bool {
        let hir = self.input.files.hir(place.file);
        let builtins = parsed_source(self.input.files, place.file).map(|source| &source.builtins);
        let callee = hir.skip_type_assertions(hir[call].callee);
        if builtins.and_then(|it| it.builtin_of_expression(callee)) == Some(BuiltinId::ObjectAssign)
        {
            // Returns its first argument.
            return hir.ids(hir[call].args).next().is_none_or(|target| {
                matches!(hir[target].kind, ExprKind::Spread(_))
                    || self.value_may_see_namespace(place, target, steps)
            });
        }
        self.any_returned_value(place, call, &|inside, returned| {
            self.value_may_see_namespace(inside, returned, steps)
        })
    }

    /// Whether `test` holds for a value that the called function returns, or the function isn't known.
    fn any_returned_value(
        &self,
        place: Place<'_>,
        call: CallId,
        test: &dyn Fn(Place<'_>, ExprId) -> bool,
    ) -> bool {
        let hir = self.input.files.hir(place.file);
        let site = hir[call];
        let callee = hir.skip_type_assertions(site.callee);
        let Some((file, function)) = self.find_called_function(place.file, callee) else {
            return true;
        };
        let (hir, bound) = (self.input.files.hir(file), self.input.files.bound(file));
        if hir[function]
            .flags
            .intersects(Flags::ASYNC | Flags::GENERATOR | Flags::AMBIENT | Flags::REPLACED_BODY)
        {
            return true;
        }
        let making_call = MakingCall {
            function,
            arguments: site.args,
            written_at: place,
        };
        let inside = Place {
            file,
            made_by: Some(&making_call),
        };
        let holds = |returned: ExprId| test(inside, returned);
        match hir[function].body {
            FnBody::None => true,
            FnBody::Expr(returned) => holds(returned),
            FnBody::Block(_) => {
                bound
                    .ids(bound.fns[function.idx()].returns)
                    .any(|statement: StmtId| match hir[statement].kind {
                        StmtKind::Return(returned) => returned.some().is_some_and(holds),
                        _ => true,
                    })
            }
        }
    }

    fn find_called_function(&self, file: FileId, callee: ExprId) -> Option<(FileId, FnId)> {
        let (hir, bound) = (self.input.files.hir(file), self.input.files.bound(file));
        let graph = self.input.graph;
        let binding = match (hir[callee].kind, bound.binding(callee)) {
            (ExprKind::Ident(_), Binding::Symbol(symbol)) => {
                match graph.import_binding(file, symbol) {
                    ImportBinding::Local => {
                        return Some((file, find_stable_function(hir, bound, symbol)?));
                    }
                    binding => binding,
                }
            }
            (ExprKind::Dot { .. }, _) => graph.member_binding(file, callee)?,
            _ => return None,
        };
        if self.input.mocks_any_module {
            return None;
        }
        let ImportBinding::Variable(defined) = binding else {
            return None;
        };
        let (hir, bound) = (
            self.input.files.hir(defined.file),
            self.input.files.bound(defined.file),
        );
        let function = find_stable_function(hir, bound, defined.id)?;
        Some((defined.file, function))
    }
}
