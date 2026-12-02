//! `module.exports = value` in a file that isn't CommonJS to TypeScript: it's TypeScript, or it has `export` too.

use super::*;
use crate::bind::required_specifier;
use crate::program::AssigningEntryPoint;

const MAX_FOLLOWED: usize = 64;

#[derive(Clone, Copy)]
pub(in crate::check) enum AssignedInSource {
    /// It has the type of what the file exports with `export default`.
    DefaultExport,
    Value(ExprId),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Variable {
    Module,
    Exports,
    Require,
}

struct Assignments<'a, 's> {
    hir: &'a File<'s>,
    /// The name of `Object.assign`.
    assign: Option<Atom>,
    /// The values of those that always run.
    certain: Vec<ExprId>,
}

impl Assignments<'_, '_> {
    /// `module.exports` is `Variable::Exports`.
    fn variable(&self, e: ExprId) -> Option<Variable> {
        match self.hir[self.hir.skip_type_assertions(e)].kind {
            ExprKind::Ident(known::module) => Some(Variable::Module),
            ExprKind::Ident(known::exports) => Some(Variable::Exports),
            ExprKind::Ident(known::require) => Some(Variable::Require),
            _ => self.is_module_exports(e).then_some(Variable::Exports),
        }
    }

    fn member(&self, e: ExprId) -> Option<(ExprId, Atom)> {
        match self.hir.checked_kind(self.hir.skip_type_assertions(e)) {
            ExprKind::Dot { obj, name, .. } => Some((obj, name)),
            ExprKind::Index { obj, index, .. } => match self.hir[index].kind {
                ExprKind::String(name) => Some((obj, name)),
                _ => None,
            },
            _ => None,
        }
    }

    fn is_module_exports(&self, e: ExprId) -> bool {
        self.member(e).is_some_and(|(object, name)| {
            name == known::exports && self.variable(object) == Some(Variable::Module)
        })
    }

    fn is_default_member(&self, e: ExprId) -> bool {
        self.member(e).is_some_and(|(object, name)| {
            name == known::default && self.variable(object) == Some(Variable::Exports)
        })
    }

    /// For a test of the environment, like `typeof module !== "undefined"`.
    fn is_true_in_commonjs(&self, test: ExprId) -> Option<bool> {
        let hir = self.hir;
        let (op, left, right) = match hir[test].kind {
            ExprKind::Binary { op, left, right } => (op, left, right),
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => return self.is_true_in_commonjs(operand).map(|it| !it),
            _ => return self.variable(test).map(|_| true),
        };
        let is_equal = |left: ExprId, right: ExprId| match (hir[left].kind, hir[right].kind) {
            (
                ExprKind::Unary {
                    op: UnOp::Typeof,
                    operand,
                },
                ExprKind::String(name),
            ) => Some(match self.variable(operand)? {
                Variable::Require => name == known::function,
                _ => name == known::object,
            }),
            (_, ExprKind::Null | ExprKind::Ident(known::undefined)) => {
                self.variable(left).map(|_| false)
            }
            _ => None,
        };
        let is_equal = || is_equal(left, right).or_else(|| is_equal(right, left));
        let operands = || [left, right].map(|it| self.is_true_in_commonjs(it));
        match op {
            BinOp::EqEq | BinOp::EqEqEq => is_equal(),
            BinOp::NotEq | BinOp::NotEqEq => is_equal().map(|it| !it),
            BinOp::And => match operands() {
                [Some(false), _] | [_, Some(false)] => Some(false),
                [left, right] => left.and(right),
            },
            BinOp::Or => match operands() {
                [Some(true), _] | [_, Some(true)] => Some(true),
                [left, right] => left.and(right),
            },
            _ => None,
        }
    }

    fn visit_statement(&mut self, statement: StmtId) {
        let hir = self.hir;
        if statement.is_none() {
            return;
        }
        match hir[statement].kind {
            StmtKind::Expr(e) | StmtKind::ExportDefault(e) => self.visit_expression(e),
            StmtKind::Var(declarations) => {
                (declarations.iter()).for_each(|it| self.visit_expression(hir[it].init));
            }
            StmtKind::Block(body) => hir.ids(body).for_each(|it| self.visit_statement(it)),
            StmtKind::Try { block, .. } => self.visit_statement(block),
            StmtKind::If { test, yes, no } => match self.is_true_in_commonjs(test) {
                Some(true) => self.visit_statement(yes),
                Some(false) => self.visit_statement(no),
                None => {}
            },
            _ => {}
        }
    }

    fn visit_expression(&mut self, e: ExprId) {
        if e.is_none() {
            return;
        }
        match self.hir[self.hir.skip_type_assertions(e)].kind {
            ExprKind::Assign {
                op: None,
                target,
                value,
            } => {
                self.visit_expression(value);
                (self.certain).extend(self.is_module_exports(target).then_some(value));
            }
            ExprKind::Binary {
                op: BinOp::Comma,
                left,
                right,
            } => {
                self.visit_expression(left);
                self.visit_expression(right);
            }
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } if self.is_true_in_commonjs(left) == Some(true) => self.visit_expression(right),
            _ => {}
        }
    }

    /// `a` in `Object.assign(a, { b }, exports)`, if each name that it gets is one of those.
    fn target_of_assign(&self, e: ExprId, is_exported: &dyn Fn(Atom) -> bool) -> Option<ExprId> {
        let hir = self.hir;
        let ExprKind::Call(call) = hir[e].kind else {
            return None;
        };
        let (object, name) = self.member(hir[call].callee)?;
        let mut arguments = hir.ids(hir[call].args);
        let target = arguments.next()?;
        let adds_exports = |it: ExprId| match hir[it].kind {
            ExprKind::Object(properties) => {
                (properties.iter()).all(|it| hir[it].key.name().is_some_and(is_exported))
            }
            _ => self.variable(it) == Some(Variable::Exports),
        };
        (matches!(hir[object].kind, ExprKind::Ident(known::Object))
            && Some(name) == self.assign
            && arguments.all(adds_exports))
        .then_some(target)
    }
}

impl<'p, 's> Checker<'p, 's> {
    fn assigning_entry_point(&self, file: FileId) -> Option<&'p AssigningEntryPoint> {
        let files = self.files();
        let mut known = files.options.build_files.assigning_entry_points.iter();
        known.find(|it| it.path == self.file_path(file))
    }

    pub(super) fn is_commonjs_to_bundler(&self, file: FileId) -> bool {
        (self.assigning_entry_point(file)).is_some_and(|it| it.is_commonjs)
    }

    /// True if `file` can assign what other packages have too, like the value of `require("path")`.
    pub fn assigns_a_shared_value(&mut self, file: FileId) -> bool {
        let (assignments, by_kind) = (self.assignments_in(file), self.exprs_by_kind(file));
        by_kind.of(ExprTag::Assign).iter().any(|&it| {
            matches!(assignments.hir[it].kind, ExprKind::Assign { target, .. }
                if assignments.is_module_exports(target))
                && self.is_shared_value(file, it, &mut Vec::new())
        })
    }

    fn is_shared_value(
        &mut self,
        file: FileId,
        e: ExprId,
        visited: &mut Vec<(FileId, ExprId)>,
    ) -> bool {
        if e.is_none() || visited.contains(&(file, e)) || visited.len() == MAX_FOLLOWED {
            return false;
        }
        visited.push((file, e));
        let (files, assignments) = (self.files(), self.assignments_in(file));
        let hir = assignments.hir;
        let e = hir.skip_type_assertions(e);
        let member = assignments.member(e);
        let operands = match hir[e].kind {
            ExprKind::Ident(name) => {
                let symbol = self.symbol_of_identifier(file, e, name);
                return symbol.is_none_or(|it| self.is_shared_symbol(it, visited));
            }
            _ if let Some((object, name)) = member
                && assignments.variable(object) == Some(Variable::Exports) =>
            {
                let module = self.module_of_file(file);
                let exported = module.and_then(|it| files.module_export(it, name));
                return exported.is_some_and(|it| self.is_shared_symbol(it, visited));
            }
            _ if let Some(specifier) = required_specifier(hir, e) => {
                let mode = files.mode_of_require(file);
                return match files.module_of_specifier_as(file, specifier, mode) {
                    Some(module) => self.is_shared_symbol(files.module_value(module), visited),
                    None => !is_relative(self.atoms().bytes(specifier)),
                };
            }
            ExprKind::Assign { value: it, .. }
            | ExprKind::Dot { obj: it, .. }
            | ExprKind::Index { obj: it, .. } => [it, ExprId::NONE],
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
                left,
                right,
            } => [left, right],
            ExprKind::Cond { branches, .. } => {
                let branches = hir.branches(branches);
                [branches.yes, branches.no]
            }
            _ => match assignments.target_of_assign(e, &|_| true) {
                Some(target) => [target, ExprId::NONE],
                None => return false,
            },
        };
        (operands.into_iter()).any(|it| self.is_shared_value(file, it, visited))
    }

    fn is_shared_symbol(&mut self, symbol: Sym, visited: &mut Vec<(FileId, ExprId)>) -> bool {
        let files = self.files();
        let resolved = self.resolve_symbol(symbol).symbol();
        let declarations = files.decls_of(resolved.unwrap_or(symbol));
        declarations.into_iter().any(|(file, decl)| {
            let hir = self.hir(file);
            let is_package = |it: Atom| it.is_some() && !is_relative(self.atoms().bytes(it));
            let value = match decl {
                _ if self.is_installed(file) || files.module(file).is_lib => return true,
                _ if self.is_in_ambient_context((file, decl)) => {
                    return self.module_of_file(file).is_none();
                }
                // It has no types.
                Decl::ImportDefault(it) | Decl::ImportNamespace(it) => {
                    return is_package(hir[it].spec);
                }
                Decl::ImportSpec(it) => return is_package(hir[hir[it].import].spec),
                Decl::ExportSpec(it) => return is_package(hir[hir[it].export].spec),
                Decl::Var(name) | Decl::Require(name) => {
                    self.bound(file).pat_parent[name.idx()].initializer(hir)
                }
                Decl::ExportExpr(statement) => match hir[statement].kind {
                    StmtKind::ExportDefault(it) | StmtKind::ExportAssign(it) => it,
                    _ => return false,
                },
                Decl::ModuleExports(it) => it,
                _ => return false,
            };
            self.is_shared_value(file, value, visited)
        })
    }

    fn assignments_in(&self, file: FileId) -> Assignments<'p, 's> {
        Assignments {
            hir: self.hir(file),
            assign: self.atoms().lookup(b"assign"),
            certain: Vec::new(),
        }
    }

    /// `None` also if it only shows at run time whether the file assigns to it.
    pub(in crate::check) fn assigned_in_source(
        &mut self,
        file: FileId,
    ) -> Option<AssignedInSource> {
        let entry_point = self.assigning_entry_point(file)?;
        let (files, hir, atoms) = (self.files(), self.hir(file), self.atoms());
        let module = self.module_of_file(file);
        let default = module.and_then(|it| files.export(it, known::default));
        if files.module(file).is_commonjs()
            || module.is_none() && !self.do_scripts_become_modules()
            || module.is_some_and(|it| self.has_export_assignment(it))
            // With `export =`, `import a from` only finds a value.
            || default.is_some_and(|it| !self.get_symbol_flags_ex(it).intersects(SymFlags::VALUE))
        {
            return None;
        }
        let mut assignments = self.assignments_in(file);
        (hir.ids(hir.body)).for_each(|it| assignments.visit_statement(it));
        let by_kind = self.exprs_by_kind(file);
        let all = (by_kind.of(ExprTag::Assign).iter()).filter(|&&it| {
            matches!(hir[it].kind, ExprKind::Assign { target, .. }
                if assignments.is_module_exports(target))
        });
        if all.count() != assignments.certain.len() {
            return None;
        }

        let exported_as = |name: Atom| files.module_export(module?, name);
        let is_exported =
            |name: Atom| atoms.bytes(name) == b"__esModule" || exported_as(name).is_some();
        let mut value = *assignments.certain.last()?;
        let mut ty;
        loop {
            ty = self.type_of_expr(file, value);
            value = match hir[value].kind {
                ExprKind::Assign {
                    op: None, value, ..
                } => value,
                ExprKind::As { expr, .. } if self.is_any(ty) => expr,
                ExprKind::Satisfies { expr, .. } | ExprKind::NonNull(expr) => expr,
                _ => match assignments.target_of_assign(value, &is_exported) {
                    Some(target) => target,
                    None => break,
                },
            };
        }
        if entry_point.is_commonjs {
            return Some(AssignedInSource::Value(value));
        }
        let default = default.map(|it| self.type_of_symbol(it));
        ty = match assignments.is_default_member(value) {
            true => default?,
            false => {
                let regular = self.regular(ty);
                self.widened(regular)
            }
        };
        // The exports of the file are properties of it.
        let is_object = |checker: &Self, ty: TypeId| {
            checker.flags(ty) & (tf::OBJECT | tf::INTERSECTION) != 0
                && !checker.maybe_type_of_kind(ty, tf::PRIMITIVE)
        };
        if !self.every_type(ty, is_object) || self.is_array_or_tuple(ty) {
            return None;
        }
        for name in self.properties_that_are_exports(ty) {
            let exported = exported_as(name)
                .filter(|&it| self.get_symbol_flags_ex(it).intersects(SymFlags::VALUE));
            if let Some(exported) = exported
                && let Some(property) = self.type_of_property_of_type(ty, name)
            {
                let exported = self.type_of_symbol(exported);
                if !self.is_assignable(exported, property) {
                    return None;
                }
            }
        }
        Some(match default.is_some_and(|it| self.is_identical(it, ty)) {
            true => AssignedInSource::DefaultExport,
            false => AssignedInSource::Value(value),
        })
    }
}

impl DeclarationEmit<'_, '_, '_> {
    /// `export = value`, beside the other exports. Nothing if its type can't be written.
    pub(in crate::check) fn transform_assignment_in_source(&mut self) {
        let file = self.file();
        let Some(AssignedInSource::Value(value)) = self.c.assigned_in_source(file) else {
            return;
        };
        let (hir, files) = (self.c.hir(file), self.c.files());
        let saved = self.tracker.get_symbol_accessibility_diagnostic;
        self.tracker.get_symbol_accessibility_diagnostic = Context::DefaultExport(hir.node(value));
        let reported = self.tracker.diagnostics.len();
        let export_of = |name: &[u8]| {
            let text = cat!(b"export = ", name, b";");
            Statement::new(StatementKind::ExportAssignment, text)
        };
        let is_of_file = |name: Atom| {
            let inside = self.c.enclosing_scope_of_expr(file, value);
            let [meant, outside] = [inside, ScopeId(0)]
                .map(|scope| files.resolve_name(file, scope, name, SymFlags::VALUE));
            meant == outside
                && meant.is_some_and(|it| files.decls_of(it).iter().all(|it| it.0 == file))
        };
        let statements = match hir[value].kind {
            ExprKind::Ident(name) if is_of_file(name) => {
                self.check_entity_name_visibility(name, hir[value].pos, Meaning::Value);
                vec![export_of(self.name(name))]
            }
            ExprKind::Class(_) | ExprKind::Fn(_) => {
                let node = hir.node(value);
                self.transform_export_assignment(node, node, value, true)
            }
            _ => {
                let name = self.unique_name(b"_exports");
                let ty = self.create_type_of_expression(value);
                let variable = Statement {
                    kind: StatementKind::Other,
                    comments: Vec::new(),
                    modifiers: vec![Flags::AMBIENT],
                    text: cat!(b"const ", name, b": ", ty, b";"),
                };
                vec![variable, export_of(&name)]
            }
        };
        self.tracker.get_symbol_accessibility_diagnostic = saved;
        if self.tracker.diagnostics.len() == reported {
            self.cjs_export_assignment = statements;
            self.result_has_external_module_indicator = true;
        }
        self.tracker.diagnostics.truncate(reported);
    }
}
