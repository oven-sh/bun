//! A top-level `X.y = v` on a local, never reassigned class, function, or object literal lives exactly when `X` does.
//! The part that declares `X` depends on it, so no part keeps it but `X` itself.

use bun_alloc::Arena as Bump;
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast::ast_result::TopLevelSymbolToParts;
use bun_ast::g::PropertyKind;
use bun_ast::{
    self as js_ast, E, Expr, ExprData, Flags, G, Ref, S, Stmt, StmtData, StmtOrExpr, StoreRef,
};
use bun_collections::{HashMap, VecExt as _};

use crate::p::P;

/// One `X.a.b = v` part.
#[derive(Clone, Copy)]
pub(crate) struct Candidate<'a> {
    part_index: u32,
    owner: Ref,
    /// Outermost first: `[a, b]`.
    keys: &'a [&'a [u8]],
}

#[derive(Clone, Copy)]
enum ClassSource {
    Stmt(StoreRef<S::Class>),
    Expr(StoreRef<G::Class>),
}

impl ClassSource {
    fn class(&self) -> &G::Class {
        match self {
            Self::Stmt(stmt) => &stmt.class,
            Self::Expr(class) => class,
        }
    }
}

#[derive(Clone, Copy)]
enum OwnerShape {
    Class(ClassSource),
    Function {
        is_arrow: bool,
    },
    /// The `EObject` initializer.
    Object(Expr),
}

#[derive(Clone, Copy)]
struct Owner {
    declaring_part: u32,
    shape: OwnerShape,
}

/// A part to remove with its owner, and the part that declares the owner.
struct Claimed {
    part_index: u32,
    declaring_part: u32,
}

const MAX_EXTENDS_DEPTH: usize = 32;

fn key_bytes<'b>(s: &E::EString, arena: &'b Bump) -> &'b [u8] {
    bun_core::handle_oom(s.flattened(arena).string(arena))
}

/// `X.y = v` as a statement, judged by node tags alone.
fn member_assignment_stmt(stmt: &Stmt) -> Option<StoreRef<E::Binary>> {
    let StmtData::SExpr(s_expr) = &stmt.data else {
        return None;
    };
    let ExprData::EBinary(bin) = s_expr.value.data else {
        return None;
    };
    (!s_expr.does_not_affect_tree_shaking
        && bin.op == js_ast::op::Code::BinAssign
        && matches!(bin.left.data, ExprData::EDot(_) | ExprData::EIndex(_)))
    .then_some(bin)
}

fn chain_root(mut expr: Expr) -> Option<E::Identifier> {
    loop {
        match expr.data {
            ExprData::EDot(dot) => expr = dot.target,
            ExprData::EIndex(index) => expr = index.target,
            ExprData::EIdentifier(id) => return Some(id),
            _ => return None,
        }
    }
}

/// A binding that is declared in this file and never written again.
fn can_own(symbol: &js_ast::Symbol) -> bool {
    !symbol.has_been_assigned_to()
        && matches!(
            symbol.kind,
            js_ast::symbol::Kind::Hoisted
                | js_ast::symbol::Kind::HoistedFunction
                | js_ast::symbol::Kind::GeneratorOrAsyncFunction
                | js_ast::symbol::Kind::Class
                | js_ast::symbol::Kind::Constant
                | js_ast::symbol::Kind::Other
        )
}

/// Calls `f` with the identifier that each class declared by `stmt` extends.
fn each_extended_class(stmt: &Stmt, f: &mut impl FnMut(Ref)) {
    let mut visit = |class: &G::Class| {
        if let Some(extends) = class.extends
            && let ExprData::EIdentifier(id) = extends.data
        {
            f(id.ref_);
        }
    };
    match &stmt.data {
        StmtData::SClass(class) => visit(&class.class),
        StmtData::SLocal(local) => {
            for decl in local.decls.slice() {
                if let Some(value) = decl.value
                    && let ExprData::EClass(class) = value.data
                {
                    visit(&class);
                }
            }
        }
        StmtData::SExportDefault(export_default) => {
            if let StmtOrExpr::Stmt(inner) = &export_default.value
                && let StmtData::SClass(class) = &inner.data
            {
                visit(&class.class);
            }
        }
        _ => {}
    }
}

/// `X.a['b'].c` to `[a, b, c]`; a `__proto__` key is never owned.
fn member_chain_keys<'a>(target: Expr, arena: &'a Bump) -> Option<&'a [&'a [u8]]> {
    let mut keys: BumpVec<'a, &'a [u8]> = BumpVec::new_in(arena);
    let mut cur = target;
    loop {
        let key: &'a [u8] = match cur.data {
            ExprData::EDot(dot) => {
                if dot.optional_chain.is_some() {
                    return None;
                }
                cur = dot.target;
                dot.name.slice()
            }
            ExprData::EIndex(index) => {
                if index.optional_chain.is_some() {
                    return None;
                }
                let ExprData::EString(s) = index.index.data else {
                    return None;
                };
                cur = index.target;
                key_bytes(&s, arena)
            }
            ExprData::EIdentifier(_) => {
                keys.reverse();
                return Some(keys.into_bump_slice());
            }
            _ => return None,
        };
        if key == b"__proto__" {
            return None;
        }
        keys.push(key);
    }
}

fn initializer_shape(value: Expr) -> Option<OwnerShape> {
    match value.data {
        ExprData::EObject(_) => Some(OwnerShape::Object(value)),
        ExprData::EClass(class) => Some(OwnerShape::Class(ClassSource::Expr(class))),
        ExprData::EFunction(_) => Some(OwnerShape::Function { is_arrow: false }),
        ExprData::EArrow(_) => Some(OwnerShape::Function { is_arrow: true }),
        _ => None,
    }
}

fn function_owns_path(is_arrow: bool, keys: &[&[u8]]) -> bool {
    match keys {
        [_] => true,
        [b"prototype", _] => !is_arrow,
        _ => false,
    }
}

/// The static or prototype member a class write names.
fn class_member_name<'k>(keys: &[&'k [u8]]) -> Option<&'k [u8]> {
    match keys {
        [name] | [b"prototype", name] => Some(name),
        _ => None,
    }
}

/// Each key but the last names a nested literal; the last is no accessor.
fn object_literal_owns_path(object: Expr, keys: &[&[u8]], arena: &Bump) -> bool {
    let mut current = object;
    for (i, key) in keys.iter().enumerate() {
        let ExprData::EObject(literal) = current.data else {
            return false;
        };
        let is_last = i + 1 == keys.len();
        let mut next: Option<Expr> = None;
        for property in literal.properties.slice() {
            if property.kind == PropertyKind::Spread
                || property.flags.contains(Flags::Property::IsSpread)
            {
                // A spread copies data properties, never accessors.
                if is_last {
                    continue;
                }
                return false;
            }
            let Some(property_key) = property.key else {
                return false;
            };
            let ExprData::EString(s) = property_key.data else {
                if is_last && property.kind == PropertyKind::Normal {
                    continue;
                }
                return false;
            };
            let bytes = key_bytes(&s, arena);
            if bytes == b"__proto__" {
                return false;
            }
            if bytes != *key {
                continue;
            }
            match property.kind {
                PropertyKind::Normal => {
                    if !is_last {
                        next = property.value;
                    }
                }
                _ => return false,
            }
        }
        if !is_last {
            let Some(n) = next else {
                return false;
            };
            current = n;
        }
    }
    true
}

/// The claim step's view of one file, and what it learns about it.
struct Claim<'p, 'a> {
    symbols: &'p [js_ast::Symbol<'p>],
    parts: &'p [js_ast::Part],
    top_level_symbols_to_parts: &'p TopLevelSymbolToParts,
    /// In part order, at most one per part.
    candidates: &'p [Candidate<'a>],
    arena: &'a Bump,
    stack_check: bun_core::StackCheck,
    /// `None` caches "does not qualify".
    owners: HashMap<Ref, Option<Owner>>,
    /// Per parent class, whether no part can mutate it at run time.
    parents: HashMap<Ref, bool>,
    /// Per class that a local class extends, the parts that use it. Built on the first parent query.
    parent_uses: Option<HashMap<Ref, Vec<u32>>>,
}

impl<'a> Claim<'_, 'a> {
    fn follow(&self, ref_: Ref) -> Ref {
        js_ast::symbol::follow_symbols(self.symbols, ref_)
    }

    /// The candidates whose write stays inside what their owner created.
    fn run(&mut self) -> BumpVec<'a, Claimed> {
        let candidates = self.candidates;
        debug_assert!(candidates.is_sorted_by_key(|c| c.part_index));
        let mut written: HashMap<(Ref, &[&[u8]]), ()> = HashMap::new();
        for candidate in candidates {
            written.insert((candidate.owner, candidate.keys), ());
        }
        let mut claimed = BumpVec::new_in(self.arena);
        for candidate in candidates {
            let Some(owner) = self.owner(candidate.owner) else {
                continue;
            };
            let keys = candidate.keys;
            // `X.a = other; X.a.b = v` writes through to `other`.
            if (1..keys.len()).any(|n| written.contains(&(candidate.owner, &keys[..n]))) {
                continue;
            }
            if self.chain_is_owned(owner.shape, keys) {
                claimed.push(Claimed {
                    part_index: candidate.part_index,
                    declaring_part: owner.declaring_part,
                });
            }
        }
        claimed
    }

    fn owner(&mut self, ref_: Ref) -> Option<Owner> {
        let ref_ = self.follow(ref_);
        if let Some(cached) = self.owners.get(&ref_) {
            return *cached;
        }
        let owner = self.find_owner(ref_);
        self.owners.insert(ref_, owner);
        owner
    }

    fn find_owner(&self, ref_: Ref) -> Option<Owner> {
        if !can_own(&self.symbols[ref_.inner_index() as usize]) {
            return None;
        }
        let declaring_parts = self.top_level_symbols_to_parts.get(&ref_)?;
        let &[declaring_part] = declaring_parts.as_slice() else {
            return None;
        };
        let part = &self.parts[declaring_part as usize];
        // A static block or initializer with side effects can install accessors.
        if !part.can_be_removed_if_unused {
            return None;
        }
        let mut shape: Option<OwnerShape> = None;
        for stmt in part.stmts.slice() {
            let Some(found) = self.declaration_shape(stmt, ref_) else {
                continue;
            };
            if shape.is_some() {
                return None;
            }
            shape = Some(found);
        }
        Some(Owner {
            declaring_part,
            shape: shape?,
        })
    }

    /// The shape `stmt` gives `owner`, if `stmt` declares it.
    fn declaration_shape(&self, stmt: &Stmt, owner: Ref) -> Option<OwnerShape> {
        match &stmt.data {
            StmtData::SFunction(func) => {
                let name = func.func.name?;
                (self.follow(name.ref_) == owner)
                    .then_some(OwnerShape::Function { is_arrow: false })
            }
            StmtData::SClass(class) => {
                let name = class.class.class_name?;
                (self.follow(name.ref_) == owner)
                    .then_some(OwnerShape::Class(ClassSource::Stmt(*class)))
            }
            StmtData::SLocal(local) => {
                for decl in local.decls.slice() {
                    let js_ast::b::B::BIdentifier(id) = decl.binding.data else {
                        continue;
                    };
                    if self.follow(id.r#ref) != owner {
                        continue;
                    }
                    return initializer_shape(decl.value?);
                }
                None
            }
            StmtData::SExportDefault(export_default) => match &export_default.value {
                StmtOrExpr::Stmt(inner) => self.declaration_shape(inner, owner),
                StmtOrExpr::Expr(_) => None,
            },
            _ => None,
        }
    }

    /// The write reaches only objects the owner created and runs no accessor.
    fn chain_is_owned(&mut self, shape: OwnerShape, keys: &[&[u8]]) -> bool {
        match shape {
            OwnerShape::Function { is_arrow } => function_owns_path(is_arrow, keys),
            OwnerShape::Class(source) => class_member_name(keys)
                .is_some_and(|name| self.class_chain_declares_no_accessor(source, name)),
            OwnerShape::Object(object) => object_literal_owns_path(object, keys, self.arena),
        }
    }

    /// Static or not, on the class or any local class it extends.
    fn class_chain_declares_no_accessor(&mut self, source: ClassSource, name: &[u8]) -> bool {
        let mut current = source;
        for _ in 0..MAX_EXTENDS_DEPTH {
            let class = current.class();
            for property in class.properties.iter() {
                if !matches!(
                    property.kind,
                    PropertyKind::Get | PropertyKind::Set | PropertyKind::AutoAccessor
                ) {
                    continue;
                }
                let Some(key) = property.key else {
                    return false;
                };
                match key.data {
                    ExprData::EString(s) => {
                        if key_bytes(&s, self.arena) == name {
                            return false;
                        }
                    }
                    // `#name` never collides with a public key.
                    ExprData::EPrivateIdentifier(_) => {}
                    _ => return false,
                }
            }
            let Some(extends) = class.extends else {
                return true;
            };
            let ExprData::EIdentifier(parent) = extends.data else {
                return false;
            };
            let parent = self.follow(parent.ref_);
            let Some(Owner {
                shape: OwnerShape::Class(parent_source),
                ..
            }) = self.owner(parent)
            else {
                return false;
            };
            if !self.class_is_only_extended(parent, parent_source) {
                return false;
            }
            current = parent_source;
        }
        false
    }

    /// Any other use (a call argument, its own methods) may install an accessor a subclass inherits.
    fn class_is_only_extended(&mut self, class_ref: Ref, source: ClassSource) -> bool {
        if let Some(&known) = self.parents.get(&class_ref) {
            return known;
        }
        // A long `extends` chain with a write at each level recurses once per class.
        if !self.stack_check.is_safe_to_recurse() {
            return false;
        }
        // A cyclic `extends` chain re-enters here and reads this placeholder.
        self.parents.insert(class_ref, false);
        // The body of `const X = class Inner {}` names the class through `Inner`, a symbol of its own.
        if let Some(inner) = source.class().class_name
            && self.follow(inner.ref_) != class_ref
            && self.symbols[inner.ref_.inner_index() as usize].use_count_estimate > 0
        {
            return false;
        }
        let Some(uses) = self.parent_uses().remove(&class_ref) else {
            return false;
        };
        let only_extended = uses
            .iter()
            .all(|&part_index| self.use_is_inert(class_ref, source, part_index));
        self.parents.insert(class_ref, only_extended);
        only_extended
    }

    /// The part's use of the class neither mutates it nor hands it to code that could.
    fn use_is_inert(&mut self, class_ref: Ref, source: ClassSource, part_index: u32) -> bool {
        let part = &self.parts[part_index as usize];
        let candidates = self.candidates;
        if let Ok(index) = candidates.binary_search_by_key(&part_index, |c| c.part_index)
            && candidates[index].owner == class_ref
        {
            // A write that runs a setter is live code that can mutate the class.
            return class_member_name(candidates[index].keys)
                .is_some_and(|name| self.class_chain_declares_no_accessor(source, name));
        }
        // A subclass with a static block or initializer can reach this class through `this`.
        if part.can_be_removed_if_unused
            && part
                .symbol_uses
                .get(&class_ref)
                .is_some_and(|use_| use_.count_estimate() == 1)
            && self.part_extends(part, class_ref)
        {
            return true;
        }
        part.stmts
            .slice()
            .iter()
            .all(|stmt| matches!(stmt.data, StmtData::SExportClause(_)))
    }

    fn part_extends(&self, part: &js_ast::Part, class_ref: Ref) -> bool {
        let mut extends = false;
        for stmt in part.stmts.slice() {
            each_extended_class(stmt, &mut |parent| {
                extends |= self.follow(parent) == class_ref
            });
        }
        extends
    }

    fn parent_uses(&mut self) -> &mut HashMap<Ref, Vec<u32>> {
        let (symbols, parts) = (self.symbols, self.parts);
        self.parent_uses.get_or_insert_with(|| {
            let mut uses: HashMap<Ref, Vec<u32>> = HashMap::new();
            for part in parts {
                for stmt in part.stmts.slice() {
                    each_extended_class(stmt, &mut |parent| {
                        uses.entry(js_ast::symbol::follow_symbols(symbols, parent))
                            .or_default();
                    });
                }
            }
            for (part_index, part) in parts.iter().enumerate() {
                for ref_ in part.symbol_uses.keys() {
                    if let Some(list) = uses.get_mut(ref_) {
                        list.push(part_index as u32);
                    }
                }
            }
            uses
        })
    }
}

/// Each claimed part becomes removable, and live with the part that declares its owner.
fn register_claims(parts: &mut [js_ast::Part], source_index: js_ast::Index, claimed: &[Claimed]) {
    for claim in claimed {
        parts[claim.part_index as usize].can_be_removed_if_unused = true;
        parts[claim.declaring_part as usize]
            .dependencies
            .push(js_ast::Dependency {
                source_index,
                part_index: claim.part_index,
            });
    }
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// The member assignment that alone keeps `part` from being removable.
    pub(crate) fn member_assignment_candidate(
        &mut self,
        part: &js_ast::Part,
        part_index: u32,
    ) -> Option<Candidate<'a>> {
        if part.can_be_removed_if_unused || part.tag != js_ast::PartTag::None {
            return None;
        }
        let stmts = part.stmts.slice();
        if !stmts
            .iter()
            .any(|stmt| member_assignment_stmt(stmt).is_some())
        {
            return None;
        }
        let mut found: Option<Candidate<'a>> = None;
        for stmt in stmts {
            if let Some(bin) = member_assignment_stmt(stmt)
                && let Some(candidate) = self.member_assignment(&bin, part_index)
            {
                if found.is_some() {
                    return None;
                }
                found = Some(candidate);
                continue;
            }
            if !self.stmts_can_be_removed_if_unused_without_dce_check(core::slice::from_ref(stmt)) {
                return None;
            }
        }
        found
    }

    /// Needs every real declaration in `top_level_symbols_to_parts` first.
    pub(crate) fn claim_member_assignments(
        &self,
        parts: &mut [js_ast::Part],
        top_level_symbols_to_parts: &TopLevelSymbolToParts,
        candidates: &[Candidate<'a>],
    ) {
        if candidates.is_empty() {
            return;
        }
        let claimed = Claim {
            symbols: &self.symbols,
            parts,
            top_level_symbols_to_parts,
            candidates,
            arena: self.arena,
            stack_check: self.stack_check,
            owners: HashMap::new(),
            parents: HashMap::new(),
            parent_uses: None,
        }
        .run();
        register_claims(parts, self.source.index, &claimed);
    }

    /// `X.a.b = v` with a side-effect-free `v`, rooted at a binding that can own it.
    fn member_assignment(&mut self, bin: &E::Binary, part_index: u32) -> Option<Candidate<'a>> {
        let root = chain_root(bin.left)?;
        if root.must_keep_due_to_with_stmt() {
            return None;
        }
        let owner = js_ast::symbol::follow_symbols(&self.symbols, root.ref_);
        if owner == self.exports_ref
            || owner == self.module_ref
            || !can_own(&self.symbols[owner.inner_index() as usize])
        {
            return None;
        }
        let keys = member_chain_keys(bin.left, self.arena)?;
        if !self.expr_can_be_removed_if_unused_without_dce_check(&bin.right) {
            return None;
        }
        Some(Candidate {
            part_index,
            owner,
            keys,
        })
    }
}
