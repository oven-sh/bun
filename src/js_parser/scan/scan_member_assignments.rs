//! A top-level `X.y = v` on a local, never reassigned class or function lives exactly when `X` does.
//! The part that declares `X` (or its root-most local ancestor) depends on it, so no other part keeps it.

use bun_alloc::Arena as Bump;
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast::ast_result::TopLevelSymbolToParts;
use bun_ast::g::PropertyKind;
use bun_ast::{self as js_ast, E, Expr, ExprData, G, Ref, S, Stmt, StmtData, StmtOrExpr, StoreRef};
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
    /// Hoisted: a write above the declaration runs.
    FunctionDeclaration,
    FunctionExpression,
    /// Has no `prototype`.
    Arrow,
}

#[derive(Clone, Copy)]
struct Owner {
    declaring_part: u32,
    shape: OwnerShape,
}

/// A part to remove with its owner, and the part whose liveness keeps it.
struct Claimed {
    part_index: u32,
    kept_by: u32,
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
        ExprData::EClass(class) => Some(OwnerShape::Class(ClassSource::Expr(class))),
        ExprData::EFunction(_) => Some(OwnerShape::FunctionExpression),
        ExprData::EArrow(_) => Some(OwnerShape::Arrow),
        _ => None,
    }
}

/// A write to one of these on a function or class throws in strict code.
fn is_read_only_on_functions(key: &[u8]) -> bool {
    matches!(key, b"name" | b"length" | b"caller" | b"arguments")
}

/// The claim step's view of one file, and what it learns about it.
struct Claim<'p, 'a> {
    symbols: &'p [js_ast::Symbol<'p>],
    parts: &'p [js_ast::Part],
    top_level_symbols_to_parts: &'p TopLevelSymbolToParts,
    candidates: &'p [Candidate<'a>],
    arena: &'a Bump,
    /// `None` caches "does not qualify".
    owners: HashMap<Ref, Option<Owner>>,
}

impl<'a> Claim<'_, 'a> {
    fn follow(&self, ref_: Ref) -> Ref {
        js_ast::symbol::follow_symbols(self.symbols, ref_)
    }

    /// The candidates whose write stays inside what their owner created.
    fn run(&mut self) -> BumpVec<'a, Claimed> {
        let candidates = self.candidates;
        let mut written: HashMap<(Ref, &[&[u8]]), ()> = HashMap::new();
        for candidate in candidates {
            written.insert((candidate.owner, candidate.keys), ());
        }
        let mut claimed = BumpVec::new_in(self.arena);
        for candidate in candidates {
            let Some(owner) = self.owner(candidate.owner) else {
                continue;
            };
            // Above a class or a `const`, the write throws. Only a function declaration is hoisted.
            if candidate.part_index < owner.declaring_part
                && !matches!(owner.shape, OwnerShape::FunctionDeclaration)
            {
                continue;
            }
            let keys = candidate.keys;
            // `F.prototype = other; F.prototype.x = v` writes through to `other`.
            if (1..keys.len()).any(|n| written.contains(&(candidate.owner, &keys[..n]))) {
                continue;
            }
            if let Some(kept_by) = self.keeper(owner, keys) {
                claimed.push(Claimed {
                    part_index: candidate.part_index,
                    kept_by,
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
        // `export default class X {}` lists its part twice, once per name.
        let (&declaring_part, rest) = self.top_level_symbols_to_parts.get(&ref_)?.split_first()?;
        if rest.iter().any(|&part| part != declaring_part) {
            return None;
        }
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
                (self.follow(name.ref_) == owner).then_some(OwnerShape::FunctionDeclaration)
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

    /// The part whose liveness keeps the write, if the write runs no accessor and cannot throw.
    fn keeper(&mut self, owner: Owner, keys: &[&[u8]]) -> Option<u32> {
        let owned = match (owner.shape, keys) {
            (_, [key]) if is_read_only_on_functions(key) => false,
            // A class's `prototype` is not writable.
            (OwnerShape::Class(_), [b"prototype"]) => false,
            (OwnerShape::Class(source), [name] | [b"prototype", name]) => {
                return self.root_class_without_accessor(owner.declaring_part, source, name);
            }
            (OwnerShape::Arrow, keys) => matches!(keys, [_]),
            (OwnerShape::FunctionDeclaration | OwnerShape::FunctionExpression, keys) => {
                matches!(keys, [_] | [b"prototype", _])
            }
            (OwnerShape::Class(_), _) => false,
        };
        owned.then_some(owner.declaring_part)
    }

    /// The declaring part of the root-most local class of the `extends` chain, if no class on
    /// it declares an accessor `name`, static or not. Code that installs one later has to reach
    /// a class of the chain first, and each of them keeps the root live.
    fn root_class_without_accessor(
        &mut self,
        declaring_part: u32,
        source: ClassSource,
        name: &[u8],
    ) -> Option<u32> {
        let (mut current, mut root) = (source, declaring_part);
        for _ in 0..MAX_EXTENDS_DEPTH {
            let class = current.class();
            for property in class.properties.iter() {
                if !matches!(
                    property.kind,
                    PropertyKind::Get | PropertyKind::Set | PropertyKind::AutoAccessor
                ) {
                    continue;
                }
                match property.key?.data {
                    ExprData::EString(s) => {
                        if key_bytes(&s, self.arena) == name {
                            return None;
                        }
                    }
                    // `#name` never collides with a public key.
                    ExprData::EPrivateIdentifier(_) => {}
                    _ => return None,
                }
            }
            let Some(extends) = class.extends else {
                return Some(root);
            };
            let ExprData::EIdentifier(parent) = extends.data else {
                return None;
            };
            let Owner {
                declaring_part,
                shape: OwnerShape::Class(parent_source),
            } = self.owner(parent.ref_)?
            else {
                return None;
            };
            (current, root) = (parent_source, declaring_part);
        }
        None
    }
}

/// The owner and the keys of `X.a.b`, if `X` is a binding that can own the write.
fn owned_path<'a>(
    symbols: &[js_ast::Symbol],
    exports_ref: Ref,
    module_ref: Ref,
    target: Expr,
    arena: &'a Bump,
) -> Option<(Ref, &'a [&'a [u8]])> {
    let root = chain_root(target)?;
    let owner = js_ast::symbol::follow_symbols(symbols, root.ref_);
    if owner == exports_ref
        || owner == module_ref
        || !can_own(&symbols[owner.inner_index() as usize])
    {
        return None;
    }
    Some((owner, member_chain_keys(target, arena)?))
}

/// Each claimed part becomes removable, and live with the part that keeps it.
fn claim<'a>(
    symbols: &[js_ast::Symbol],
    parts: &mut [js_ast::Part],
    top_level_symbols_to_parts: &TopLevelSymbolToParts,
    candidates: &[Candidate<'a>],
    arena: &'a Bump,
    source_index: js_ast::Index,
) {
    if candidates.is_empty() {
        return;
    }
    let claimed = Claim {
        symbols,
        parts,
        top_level_symbols_to_parts,
        candidates,
        arena,
        owners: HashMap::new(),
    }
    .run();
    for claim in &claimed {
        let part = &mut parts[claim.part_index as usize];
        part.can_be_removed_if_unused = true;
        part.tag = js_ast::PartTag::OwnedWrite;
        parts[claim.kept_by as usize]
            .dependencies
            .push(js_ast::Dependency {
                source_index,
                part_index: claim.part_index,
            });
    }
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// The member assignment that alone keeps `part` from being removable.
    /// The caller passes only parts that declare no top-level symbol.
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
                && let Some((owner, keys)) = owned_path(
                    &self.symbols,
                    self.exports_ref,
                    self.module_ref,
                    bin.left,
                    self.arena,
                )
                && self.expr_can_be_removed_if_unused_without_dce_check(&bin.right)
            {
                if found.is_some() {
                    return None;
                }
                found = Some(Candidate {
                    part_index,
                    owner,
                    keys,
                });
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
        claim(
            &self.symbols,
            parts,
            top_level_symbols_to_parts,
            candidates,
            self.arena,
            self.source.index,
        );
    }
}
