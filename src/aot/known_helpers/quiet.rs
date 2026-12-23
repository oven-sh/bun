use crate::builtins::ResolvedBuiltins;
use crate::builtins::id::BuiltinId;
use crate::builtins::table::{self, BuiltinFlags, BuiltinKind, MemberLookup, Mutability, Origin};
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Binding, BindingInitializer, Bound, CommonJsVariable, Parent, SymbolId};
use bun_sema::fold::Decisions;
use bun_sema::hir::{
    self, BinOp, Chain, ExprId, ExprKind, Flags, FnBody, FnId, MemberKey, NodeData, PatKind,
    PropKey, PropKind, StmtId, StmtKind, UnOp, VarDeclId, VarKind,
};

pub struct Quiet<'a, 's> {
    pub atoms: &'a Interner<'s>,
    pub hir: &'a hir::File<'s>,
    pub bound: &'a Bound<'s>,
    pub decisions: &'a Decisions<'s>,
    pub builtins: &'a ResolvedBuiltins,
    pub allows_reads_of_open_globals: bool,
    /// The exports of a module in a wrapper, whose body begins with the head.
    pub exports_parameter: Option<SymbolId>,
    pub runs_nothing: &'a dyn Fn(hir::CallId) -> bool,
}

pub(super) fn is_absent_from_object_prototype(
    atoms: &Interner<'_>,
    added: &[(BuiltinId, Atom)],
    name: Atom,
) -> bool {
    let known_name = table::find_name(atoms.bytes(name));
    let is_inherited = known_name
        .is_some_and(|name| table::own_member(BuiltinId::ObjectPrototype, name).is_some());
    let sought = (BuiltinId::ObjectPrototype, atoms.bytes(name));
    let is_added = added
        .binary_search_by(|&(holder, laid)| (holder, atoms.bytes(laid)).cmp(&sought))
        .is_ok();
    !is_inherited && !is_added && name != known::__proto__
}

pub(super) fn is_in_statement_of_file(bound: &Bound<'_>, expression: ExprId) -> bool {
    bound
        .statement_of_expr(expression)
        .is_some_and(|statement| bound.parent_of_stmt(statement) == Parent::File)
}

pub(super) fn has_fixed_binding(bound: &Bound<'_>, name: ExprId) -> bool {
    bound.dynamic_lookup_scope(NodeData::Expr(name)).is_none()
}

pub(super) fn is_global_name(bound: &Bound<'_>, name: ExprId) -> bool {
    bound.binding(name) == Binding::Free && has_fixed_binding(bound, name)
}

pub(super) fn is_global_undefined(hir: &hir::File<'_>, bound: &Bound<'_>, name: ExprId) -> bool {
    matches!(hir[name].kind, ExprKind::Ident(known::undefined)) && is_global_name(bound, name)
}

pub(super) fn plain_member(hir: &hir::File<'_>, expression: ExprId) -> Option<(ExprId, Atom)> {
    let (ExprKind::Dot {
        chain: Chain::No, ..
    }
    | ExprKind::Index {
        chain: Chain::No, ..
    }) = hir[expression].kind
    else {
        return None;
    };
    match hir.member_key(expression)? {
        (object, MemberKey::Name(name)) => Some((object, name)),
        (_, MemberKey::PrivateName(_) | MemberKey::Computed(_)) => None,
    }
}

/// The host calls no function of the file where the file hands it none.
pub fn is_host_call_with_plain_arguments(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    builtins: &ResolvedBuiltins,
    call: hir::CallId,
) -> bool {
    has_plain_arguments_for_host(hir, bound, builtins, call, 4)
}

fn has_plain_arguments_for_host(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    builtins: &ResolvedBuiltins,
    call: hir::CallId,
    steps_left: u32,
) -> bool {
    let site = hir[call];
    let callee = builtins.builtin_of_expression(hir.skip_type_assertions(site.callee));
    let is_function_of_host = callee.is_some_and(|callee| {
        let entry = table::entry(table::canonical_id(callee));
        let runs_code_by_name = BuiltinFlags::LOADS_MODULE_BY_NAME
            | BuiltinFlags::EVALUATES_TEXT
            | BuiltinFlags::RUNS_UNSEEN_CODE;
        entry.origin == Origin::Host
            && matches!(entry.kind, BuiltinKind::Function | BuiltinKind::Method)
            && !entry.flags.intersects(runs_code_by_name)
            && entry.mutability != Mutability::ChangesOnItsOwn
            && !builtins.is_unlocked(callee)
    });
    is_function_of_host
        && site.chain == Chain::No
        && steps_left > 0
        && hir
            .ids(site.args)
            .all(|argument| is_plain_argument(hir, bound, builtins, argument, steps_left - 1))
}

fn is_plain_argument(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    builtins: &ResolvedBuiltins,
    expression: ExprId,
    steps_left: u32,
) -> bool {
    let expression = hir.skip_type_assertions(expression);
    match hir[expression].kind {
        ExprKind::Null
        | ExprKind::True
        | ExprKind::False
        | ExprKind::Number(_)
        | ExprKind::String(_) => true,
        ExprKind::Template { exprs } => exprs.is_empty(),
        ExprKind::Dot { .. } => {
            let object = plain_member(hir, expression).map(|(object, _)| object);
            !bound.import_meta_may_be_modified()
                && object.is_some_and(|object| matches!(hir[object].kind, ExprKind::ImportMeta))
        }
        ExprKind::Ident(_) if steps_left > 0 && has_fixed_binding(bound, expression) => {
            let Binding::Symbol(symbol) = bound.binding(expression) else {
                return false;
            };
            bound.is_stable_binding(symbol)
                && match bound.binding_initializer(hir, symbol) {
                    BindingInitializer::Expression(value) => {
                        is_plain_argument(hir, bound, builtins, value, steps_left - 1)
                    }
                    _ => false,
                }
        }
        ExprKind::Call(call) => {
            has_plain_arguments_for_host(hir, bound, builtins, call, steps_left)
        }
        _ => false,
    }
}

impl Quiet<'_, '_> {
    pub fn find_locked_builtin(&self, expression: ExprId) -> Option<BuiltinId> {
        let (hir, bound) = (self.hir, self.bound);
        let expression = hir.skip_type_assertions(expression);
        let found = match hir[expression].kind {
            ExprKind::Ident(name) if is_global_name(bound, expression) => {
                table::global(table::find_name(self.atoms.bytes(name))?)?
            }
            _ => {
                let (object, name) = plain_member(hir, expression)?;
                return self.find_locked_member(self.find_locked_builtin(object)?, name);
            }
        };
        self.is_fixed_value(found).then_some(found)
    }

    fn find_locked_member(&self, holder: BuiltinId, name: Atom) -> Option<BuiltinId> {
        let name = table::find_name(self.atoms.bytes(name))?;
        let MemberLookup::Found(found) = table::member(holder, name) else {
            return None;
        };
        self.is_fixed_value(found).then_some(found)
    }

    fn is_fixed_value(&self, builtin: BuiltinId) -> bool {
        let entry = table::entry(builtin);
        entry.mutability == Mutability::AlwaysLocked
            && entry.kind != BuiltinKind::Accessor
            && !self.builtins.is_unlocked(builtin)
    }

    pub fn names_locked_object(&self, expression: ExprId) -> bool {
        self.find_locked_builtin(expression).is_some_and(|found| {
            !matches!(
                table::entry(found).kind,
                BuiltinKind::Accessor
                    | BuiltinKind::DataProperty
                    | BuiltinKind::Constant
                    | BuiltinKind::NativeBinding
            )
        })
    }

    pub fn is_this_of_file(&self, expression: ExprId) -> bool {
        let expression = self.hir.skip_type_assertions(expression);
        matches!(self.hir[expression].kind, ExprKind::This)
            && is_in_statement_of_file(self.bound, expression)
    }

    fn is_untouched_exports(&self, expression: ExprId) -> bool {
        let expression = self.hir.skip_type_assertions(expression);
        let names_exports = match self.bound.binding(expression) {
            Binding::CommonJs(variable) => variable == CommonJsVariable::Exports,
            Binding::Symbol(symbol) => self.exports_parameter == Some(symbol),
            Binding::Arguments(_) | Binding::Free => false,
        };
        let is_exports_variable = matches!(self.hir[expression].kind, ExprKind::Ident(_))
            && names_exports
            && has_fixed_binding(self.bound, expression);
        is_exports_variable || self.is_this_of_file(expression)
    }

    fn is_quiet_name(&self, expression: ExprId, name: Atom) -> bool {
        if !has_fixed_binding(self.bound, expression) {
            return false;
        }
        match self.bound.binding(expression) {
            Binding::Symbol(_) | Binding::CommonJs(_) => true,
            Binding::Arguments(_) => false,
            Binding::Free => {
                name == known::undefined
                    || self.allows_reads_of_open_globals
                    || self.find_locked_builtin(expression).is_some()
            }
        }
    }

    fn is_path_from_global(&self, expression: ExprId) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        let expression = hir.skip_type_assertions(expression);
        match hir[expression].kind {
            ExprKind::ImportMeta => true,
            ExprKind::Ident(_) => is_global_name(bound, expression),
            _ => plain_member(hir, expression)
                .is_some_and(|(object, _)| self.is_path_from_global(object)),
        }
    }

    fn is_quiet_member(&self, expression: ExprId) -> bool {
        plain_member(self.hir, expression).is_some_and(|(object, _)| {
            self.find_locked_builtin(expression).is_some()
                || self.is_untouched_exports(object)
                || (self.allows_reads_of_open_globals && self.is_path_from_global(object))
        })
    }

    fn is_quiet_literal(&self, properties: hir::Span<hir::PropId>) -> bool {
        properties.iter().all(|property| {
            let property = self.hir[property];
            let has_plain_key = matches!(property.key, PropKey::Name(_));
            match property.kind {
                PropKind::Init | PropKind::Shorthand => {
                    has_plain_key && self.is_quiet_expression(property.value)
                }
                PropKind::Method | PropKind::Getter | PropKind::Setter => has_plain_key,
                PropKind::Spread => false,
            }
        })
    }

    fn is_quiet_when_called(&self, function: FnId) -> bool {
        let record = self.hir[function];
        let has_plain_parameters = record.params.iter().all(|parameter| {
            let parameter = self.hir[parameter];
            matches!(self.hir[parameter.pat].kind, PatKind::Ident(_))
                && parameter.default.is_none()
                && !parameter.flags.contains(Flags::REST)
        });
        if record.flags.intersects(Flags::ASYNC | Flags::GENERATOR) || !has_plain_parameters {
            return false;
        }
        match record.body {
            FnBody::None => false,
            FnBody::Expr(body) => self.is_quiet_expression(body),
            FnBody::Block(statements) => {
                let mut statements = self.hir.ids(statements);
                statements.all(|statement| self.is_quiet_statement(statement))
            }
        }
    }

    fn is_quiet_call(&self, call: hir::CallId) -> bool {
        let hir = self.hir;
        let site = hir[call];
        if site.chain != Chain::No {
            return false;
        }
        if (self.runs_nothing)(call) {
            return self.are_quiet_arguments(call);
        }
        match hir[hir.skip_type_assertions(site.callee)].kind {
            ExprKind::Fn(function) => {
                self.is_quiet_when_called(function) && self.are_quiet_arguments(call)
            }
            _ => false,
        }
    }

    fn are_quiet_arguments(&self, call: hir::CallId) -> bool {
        let mut arguments = self.hir.ids(self.hir[call].args);
        arguments.all(|argument| self.is_quiet_expression(argument))
    }

    fn is_quiet_construction(&self, call: hir::CallId) -> bool {
        self.find_locked_builtin(self.hir[call].callee) == Some(BuiltinId::Proxy)
            && self.are_quiet_arguments(call)
    }

    pub fn is_quiet_expression(&self, mut expression: ExprId) -> bool {
        let hir = self.hir;
        loop {
            if expression.is_none() || self.decisions.is_dead_expr(expression) {
                return true;
            }
            expression = hir.skip_type_assertions(expression);
            expression = match hir[expression].kind {
                ExprKind::Binary {
                    op:
                        BinOp::And
                        | BinOp::Or
                        | BinOp::Nullish
                        | BinOp::Comma
                        | BinOp::EqEqEq
                        | BinOp::NotEqEq,
                    left,
                    right,
                } if self.is_quiet_expression(right) => left,
                _ => return self.is_quiet_operand(expression),
            };
        }
    }

    fn is_quiet_operand(&self, expression: ExprId) -> bool {
        let hir = self.hir;
        match hir[expression].kind {
            ExprKind::Missing
            | ExprKind::This
            | ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex { .. }
            | ExprKind::Decimal(_)
            | ExprKind::ImportMeta
            | ExprKind::Fn(_) => true,
            ExprKind::Template { exprs } => exprs.is_empty(),
            ExprKind::Ident(name) => self.is_quiet_name(expression, name),
            ExprKind::Dot { .. } | ExprKind::Index { .. } => self.is_quiet_member(expression),
            ExprKind::Unary {
                op: UnOp::Not | UnOp::Void | UnOp::Typeof,
                operand,
            } => self.is_quiet_expression(operand),
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                self.is_quiet_expression(test)
                    && self.is_quiet_expression(branches.yes)
                    && self.is_quiet_expression(branches.no)
            }
            ExprKind::Object(properties) => self.is_quiet_literal(properties),
            ExprKind::Array(elements) => hir
                .ids(elements)
                .all(|element| self.is_quiet_expression(element)),
            ExprKind::Call(call) => self.is_quiet_call(call),
            ExprKind::New(call) => self.is_quiet_construction(call),
            _ => false,
        }
    }

    fn is_quiet_declaration(&self, declaration: VarDeclId) -> bool {
        let declaration = self.hir[declaration];
        matches!(
            declaration.kind,
            VarKind::Var | VarKind::Let | VarKind::Const
        ) && match self.hir[declaration.pat].kind {
            PatKind::Ident(_) => self.is_quiet_expression(declaration.init),
            PatKind::Object(properties) => {
                !declaration.init.is_none()
                    && self
                        .find_locked_builtin(declaration.init)
                        .is_some_and(|holder| self.reads_locked_members(holder, properties))
            }
            PatKind::Array(_) | PatKind::Missing => false,
        }
    }

    fn reads_locked_members(
        &self,
        holder: BuiltinId,
        properties: hir::Span<hir::PatPropId>,
    ) -> bool {
        properties.iter().all(|property| {
            let property = &self.hir[property];
            let PropKey::Name(name) = property.key else {
                return false;
            };
            !property.is_rest
                && property.default.is_none()
                && matches!(self.hir[property.value].kind, PatKind::Ident(_))
                && self.find_locked_member(holder, name).is_some()
        })
    }

    pub fn is_quiet_statement(&self, statement: StmtId) -> bool {
        let hir = self.hir;
        if self.decisions.is_dead_stmt(statement) {
            return true;
        }
        match hir[statement].kind {
            StmtKind::Empty
            | StmtKind::Directive { .. }
            | StmtKind::Fn(_)
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Import(_)
            | StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. }
            | StmtKind::ExportAsNamespace(_) => true,
            StmtKind::Var(declarations) => declarations
                .iter()
                .all(|declaration| self.is_quiet_declaration(declaration)),
            StmtKind::Expr(value) | StmtKind::Return(value) | StmtKind::ExportDefault(value) => {
                self.is_quiet_expression(value)
            }
            _ => false,
        }
    }

    pub fn find_end_of_head(&self) -> u32 {
        self.find_end_of_head_in(self.hir.body)
    }

    pub fn find_end_of_head_in(&self, statements: hir::IdList<StmtId>) -> u32 {
        let hir = self.hir;
        let mut statements = hir.ids(statements);
        let Some(first) = statements.find(|&statement| !self.is_quiet_statement(statement)) else {
            return u32::MAX;
        };
        let StmtKind::Var(declarations) = hir[first].kind else {
            return hir[first].start;
        };
        let mut declarations = declarations.iter();
        let first = declarations.find(|&declaration| !self.is_quiet_declaration(declaration));
        let first = first.expect("a statement whose declarations are quiet is quiet");
        hir[hir[first].pat].pos
    }
}
