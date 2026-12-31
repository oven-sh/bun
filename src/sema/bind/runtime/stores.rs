use super::bits::{has_bit, insert_bit};
use super::queries::{find_entry, find_symbol};
use super::references::ReferencePass;
use super::{Binding, StoreKind, SymbolStore};
use crate::atom::{Atom, known};
use crate::bind::{AssignmentTarget, BoundBuilder, Parent, SymbolId};
use crate::hir::*;

impl ReferencePass<'_, '_> {
    pub(super) fn collect_stores(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        for (index, expr) in hir.exprs.iter().enumerate() {
            let e = ExprId(index as u32);
            match expr.kind {
                ExprKind::Assign { op, target, .. } => {
                    if bound.parent_of_expr(e) == Parent::None {
                        continue;
                    }
                    let is_pattern_default = bound.is_shorthand_property_assignment(hir, e)
                        || bound.get_assignment_target(hir, e).is_some();
                    if !is_pattern_default {
                        let kind = op.map_or(StoreKind::Assign, StoreKind::CompoundAssign);
                        self.collect_store_targets(target, kind);
                    }
                }
                ExprKind::Unary {
                    op: op @ (UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec),
                    operand,
                } => {
                    if bound.parent_of_expr(e) != Parent::None {
                        self.collect_store_targets(operand, StoreKind::Update(op));
                    }
                }
                ExprKind::ImportMeta => {
                    let import_meta = self.import_meta.get_or_insert_default();
                    if bound.parent_of_expr(e) != Parent::None {
                        import_meta.may_be_modified |= may_modify_import_meta(hir, bound, e);
                        import_meta.has_path_written |= writes_import_meta_path(hir, bound, e);
                    }
                }
                _ => {}
            }
        }
        if let Some(import_meta) = &mut self.import_meta
            && import_meta.may_be_modified
            && !import_meta.has_path_written
        {
            import_meta.has_path_written = may_write_path_under_alias(hir, bound);
        }
        for (index, stmt) in hir.stmts.iter().enumerate() {
            let (StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. }) = stmt.kind else {
                continue;
            };
            if bound.parent_of_stmt(StmtId(index as u32)) == Parent::None {
                continue;
            }
            if let StmtKind::Expr(target) = hir[left].kind {
                let is_for_in = matches!(stmt.kind, StmtKind::ForIn { .. });
                let kind = if is_for_in {
                    StoreKind::ForIn
                } else {
                    StoreKind::ForOf
                };
                self.collect_store_targets(target, kind);
            }
        }
    }

    fn collect_store_targets(&mut self, root: ExprId, root_kind: StoreKind) {
        let hir = self.lookup.hir;
        let mut targets = Vec::new();
        let mut next = Some((root, root_kind));
        while let Some((target, kind)) = next.take().or_else(|| targets.pop()) {
            match hir[target].kind {
                ExprKind::As { expr, .. }
                | ExprKind::Satisfies { expr, .. }
                | ExprKind::AsConst(expr)
                | ExprKind::NonNull(expr)
                | ExprKind::Instantiation { expr, .. }
                | ExprKind::Spread(expr)
                | ExprKind::Assign {
                    op: None,
                    target: expr,
                    ..
                } => next = Some((expr, kind)),
                ExprKind::Ident(_) => self.record_store(target, kind),
                ExprKind::Array(items) => {
                    let items = hir.ids(items);
                    targets.extend(items.map(|item| (item, StoreKind::Destructure)));
                }
                ExprKind::Object(props) => {
                    let values = props.iter().map(|prop| hir[prop].value);
                    let values = values.filter(|value| value.is_some());
                    targets.extend(values.map(|value| (value, StoreKind::Destructure)));
                }
                ExprKind::Missing
                | ExprKind::PrivateIdentifier(_)
                | ExprKind::This
                | ExprKind::Super
                | ExprKind::Null
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Number(_)
                | ExprKind::String(_)
                | ExprKind::BigInt(_)
                | ExprKind::Regex { .. }
                | ExprKind::Decimal(_)
                | ExprKind::Template { .. }
                | ExprKind::TaggedTemplate(_)
                | ExprKind::Fn(_)
                | ExprKind::Class(_)
                | ExprKind::Dot { .. }
                | ExprKind::Index { .. }
                | ExprKind::Call(_)
                | ExprKind::New(_)
                | ExprKind::Unary { .. }
                | ExprKind::Binary { .. }
                | ExprKind::Assign { op: Some(_), .. }
                | ExprKind::Cond { .. }
                | ExprKind::Await(_)
                | ExprKind::Yield { .. }
                | ExprKind::Jsx(_)
                | ExprKind::ImportCall { .. }
                | ExprKind::ImportMeta
                | ExprKind::NewTarget(_)
                | ExprKind::JsxText(_) => {}
            }
        }
    }

    fn record_store(&mut self, target: ExprId, kind: StoreKind) {
        if !has_bit(&self.references.evaluated_idents, target.idx()) {
            return;
        }
        let binding = self.evaluated_ident_binding(target);
        insert_bit(&mut self.references.store_targets, target.idx());
        match binding {
            Binding::Symbol(symbol) => {
                let symbol = self.find_binding_that_takes_store(target, symbol);
                self.references.stores.push(SymbolStore {
                    symbol,
                    target,
                    kind,
                });
            }
            Binding::Free | Binding::CommonJs(_) | Binding::Arguments(_) => {
                self.references.unbound_name_stores.push((target, kind));
            }
        }
    }

    fn find_binding_that_takes_store(&mut self, target: ExprId, named: SymbolId) -> SymbolId {
        let Some(own) = self.lookup.bound.own_binding_of_decorated_class(named) else {
            return named;
        };
        let bindings = &mut self.references.ident_bindings;
        match bindings.binary_search_by_key(&target, |entry| entry.0) {
            Ok(index) => bindings[index].1 = Binding::Symbol(own),
            Err(index) => bindings.insert(index, (target, Binding::Symbol(own))),
        }
        own
    }

    /// `class A { [A.key]() {} }` reads the name before the class is made. Elsewhere in a decorated class the name is undefined until then.
    pub(super) fn bind_names_in_keys_of_decorated_classes(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        let declarations = &bound.runtime.declarations;
        if declarations.own_bindings_of_decorated_classes.is_empty() {
            return;
        }
        for (index, class) in hir.classes.iter().enumerate() {
            let inner = find_symbol(&declarations.inner_class_symbols, ClassId(index as u32));
            let Some(inner) = inner else {
                continue;
            };
            for member in class.members.iter() {
                let PropKey::Computed(key) = hir.runtime_member_key(member) else {
                    continue;
                };
                let mut root = hir.skip_type_assertions(key);
                while let ExprKind::Dot { obj, .. } = hir[root].kind {
                    root = hir.skip_type_assertions(obj);
                }
                if has_bit(&self.references.evaluated_idents, root.idx())
                    && self.evaluated_ident_binding(root) == Binding::Symbol(inner)
                {
                    self.find_binding_that_takes_store(root, inner);
                }
            }
        }
    }

    fn evaluated_ident_binding(&self, ident: ExprId) -> Binding {
        let binding = find_entry(&self.references.ident_bindings, ident).copied();
        binding.unwrap_or_else(|| self.lookup.bound.default_binding(ident))
    }
}

pub(super) fn find_outermost_cast(hir: &File<'_>, bound: &BoundBuilder, e: ExprId) -> ExprId {
    let mut outermost = e;
    while let Parent::Expr(parent) = bound.parent_of_expr(outermost)
        && hir.type_assertion_operand(parent).is_some()
    {
        outermost = parent;
    }
    outermost
}

pub(super) fn is_object_of_element(hir: &File<'_>, bound: &BoundBuilder, object: ExprId) -> bool {
    let object = find_outermost_cast(hir, bound, object);
    match bound.parent_of_expr(object) {
        Parent::Expr(parent) if parent.is_some() => {
            matches!(hir[parent].kind, ExprKind::Index { obj, .. } if obj == object)
        }
        _ => false,
    }
}

pub(super) fn is_object_of_own_member_of_arguments(
    hir: &File<'_>,
    bound: &BoundBuilder,
    object: ExprId,
) -> bool {
    let object = find_outermost_cast(hir, bound, object);
    let Parent::Expr(access) = bound.parent_of_expr(object) else {
        return false;
    };
    match hir.exprs.get(access.idx()).map(|access| access.kind) {
        Some(ExprKind::Dot { obj, name, .. }) => {
            obj == object && (name == known::length || name == known::callee)
        }
        Some(ExprKind::Index { obj, index, .. }) => {
            obj == object && matches!(hir[index].kind, ExprKind::Number(_))
        }
        _ => false,
    }
}

pub(super) fn is_object_of_read(hir: &File<'_>, bound: &BoundBuilder, object: ExprId) -> bool {
    let object = find_outermost_cast(hir, bound, object);
    let access = match bound.parent_of_expr(object) {
        Parent::Expr(parent) if parent.is_some() => parent,
        _ => return false,
    };
    let (ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) = hir[access].kind else {
        return false;
    };
    if obj != object {
        return false;
    }
    let access = find_outermost_cast(hir, bound, access);
    if bound.get_assignment_target(hir, access).is_some() {
        return false;
    }
    let Parent::Expr(user) = bound.parent_of_expr(access) else {
        return true;
    };
    match hir.exprs.get(user.idx()).map(|user| user.kind) {
        Some(ExprKind::Unary {
            op: UnOp::Delete, ..
        }) => false,
        Some(ExprKind::Call(call) | ExprKind::TaggedTemplate(call)) => hir[call].callee != access,
        _ => true,
    }
}

#[inline]
pub fn is_condition_or_unused(hir: &File<'_>, node: ExprId, statement: StmtId) -> bool {
    match hir[statement].kind {
        StmtKind::Expr(_) => true,
        StmtKind::If { test, .. }
        | StmtKind::While { test, .. }
        | StmtKind::DoWhile { test, .. } => node == test,
        StmtKind::For { test, update, .. } => node == test || node == update,
        _ => false,
    }
}

/// Returns true if the code around `value` tests it and passes it nowhere.
fn is_only_tested(hir: &File<'_>, bound: &BoundBuilder, value: ExprId) -> bool {
    let mut node = value;
    loop {
        node = find_outermost_cast(hir, bound, node);
        let parent = match bound.parent_of_expr(node) {
            Parent::Expr(parent) if parent.is_some() => parent,
            Parent::Stmt(statement) => return is_condition_or_unused(hir, node, statement),
            _ => return false,
        };
        match hir[parent].kind {
            ExprKind::Unary {
                op: UnOp::Not | UnOp::Typeof | UnOp::Void,
                ..
            }
            | ExprKind::Binary {
                op: BinOp::EqEqEq | BinOp::NotEqEq,
                ..
            } => return true,
            ExprKind::Binary {
                op: BinOp::EqEq | BinOp::NotEq,
                left,
                right,
            } => {
                // Beside a string or a number, `==` converts the object.
                let other = if node == left { right } else { left };
                return matches!(
                    hir[hir.skip_type_assertions(other)].kind,
                    ExprKind::Null | ExprKind::Ident(known::undefined)
                );
            }
            ExprKind::Binary {
                op: BinOp::In,
                right,
                ..
            } => return node == right,
            ExprKind::Binary {
                op: BinOp::And | BinOp::Comma,
                left,
                ..
            } if node == left => return true,
            ExprKind::Cond { test, .. } if node == test => return true,
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
                ..
            }
            | ExprKind::Cond { .. } => node = parent,
            _ => return false,
        }
    }
}

/// Returns true if the code around `import.meta` writes a member that holds the path of the file.
fn writes_import_meta_path(hir: &File<'_>, bound: &BoundBuilder, import_meta: ExprId) -> bool {
    let object = find_outermost_cast(hir, bound, import_meta);
    let user = match bound.parent_of_expr(object) {
        Parent::Expr(parent) if parent.is_some() => parent,
        _ => return false,
    };
    if let ExprKind::Call(call) = hir[user].kind {
        let mut arguments = hir.ids(hir[call].args);
        let is_target = arguments.next() == Some(object);
        let name = arguments.next().map(|name| hir[name].kind);
        let defines = matches!(hir.member_key(hir[call].callee), Some((_, MemberKey::Name(name)))
            if name == known::defineProperty || name == known::set);
        return is_target
            && defines
            && !matches!(name, Some(ExprKind::String(name)) if !holds_path(name));
    }
    let is_path = match hir.member_key(user) {
        Some((obj, MemberKey::Name(name))) => obj == object && holds_path(name),
        Some((obj, MemberKey::Computed(_))) => obj == object,
        _ => false,
    };
    let access = find_outermost_cast(hir, bound, user);
    let is_deleted = matches!(bound.parent_of_expr(access), Parent::Expr(user)
        if matches!(hir.exprs.get(user.idx()).map(|it| it.kind), Some(ExprKind::Unary { op: UnOp::Delete, .. })));
    is_path && (is_deleted || stores_path(hir, bound, access))
}

fn holds_path(name: Atom) -> bool {
    matches!(
        name,
        known::url | known::path | known::meta_dir | known::meta_dirname | known::meta_filename
    )
}

fn stores_path(hir: &File<'_>, bound: &BoundBuilder, member: ExprId) -> bool {
    match bound.get_assignment_target(hir, member) {
        // Bun fills in every path, so `??=` and `||=` store nothing.
        Some(AssignmentTarget::Assign(Some(BinOp::Nullish | BinOp::Or))) | None => false,
        Some(AssignmentTarget::Assign(None)) => !stores_own_value(hir, bound, member),
        Some(_) => true,
    }
}

/// `import.meta.url = import.meta.url`
fn stores_own_value(hir: &File<'_>, bound: &BoundBuilder, member: ExprId) -> bool {
    let Parent::Expr(assignment) = bound.parent_of_expr(member) else {
        return false;
    };
    let ExprKind::Assign { target, value, .. } = hir[assignment].kind else {
        return false;
    };
    let key = |member: ExprId| {
        let (object, key) = hir.member_key(hir.skip_type_assertions(member))?;
        let object = hir[hir.skip_type_assertions(object)].kind;
        matches!(object, ExprKind::ImportMeta).then_some(key)
    };
    target == member
        && matches!((key(target), key(value)), (Some(MemberKey::Name(it)), Some(MemberKey::Name(other))) if it == other)
}

/// Returns true if the file stores to or defines a member that is named as a path of `import.meta`.
fn may_write_path_under_alias(hir: &File<'_>, bound: &BoundBuilder) -> bool {
    (0..hir.exprs.len() as u32).map(ExprId).any(|member| {
        let Some((object, MemberKey::Name(name))) = hir.member_key(member) else {
            return false;
        };
        if (name == known::defineProperty || name == known::set)
            && let Parent::Expr(call) = bound.parent_of_expr(member)
            && let ExprKind::Call(call) = hir[call].kind
        {
            let mut arguments = hir.ids(hir[call].args);
            return hir[call].callee == member
                && matches!(arguments.nth(1).map(|name| hir[name].kind), Some(ExprKind::String(name)) if holds_path(name));
        }
        let object = hir[hir.skip_type_assertions(object)].kind;
        holds_path(name)
            && !matches!(object, ExprKind::This | ExprKind::ImportMeta)
            && bound.parent_of_expr(member) != Parent::None
            && stores_path(hir, bound, find_outermost_cast(hir, bound, member))
    })
}

fn may_modify_import_meta(hir: &File<'_>, bound: &BoundBuilder, import_meta: ExprId) -> bool {
    let object = find_outermost_cast(hir, bound, import_meta);
    let access = match bound.parent_of_expr(object) {
        Parent::Expr(parent) if parent.is_some() => parent,
        Parent::VarInit(declaration) => {
            return !matches!(hir[hir[declaration].pat].kind, PatKind::Object(_));
        }
        _ => return !is_only_tested(hir, bound, object),
    };
    let name = match hir[access].kind {
        ExprKind::Dot { obj, name, .. } if obj == object => Some(name),
        ExprKind::Index { obj, .. } if obj == object => None,
        _ => return !is_only_tested(hir, bound, object),
    };
    let access = find_outermost_cast(hir, bound, access);
    if bound.get_assignment_target(hir, access).is_some() {
        return true;
    }
    let Parent::Expr(user) = bound.parent_of_expr(access) else {
        return false;
    };
    match hir.exprs.get(user.idx()).map(|user| user.kind) {
        Some(ExprKind::Unary {
            op: UnOp::Delete, ..
        }) => true,
        Some(ExprKind::TaggedTemplate(call)) => hir[call].callee == access,
        Some(ExprKind::Call(call)) if hir[call].callee == access => {
            !name.is_some_and(|name| name == known::require || name == known::resolve)
        }
        _ => false,
    }
}
