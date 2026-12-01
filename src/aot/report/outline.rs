use core::cmp::Reverse;
use core::ops::Range;

use bun_ast::{Loader, Target};
use bun_resolve_builtins::{Alias, Cfg};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, File, Flags, FnId, MemberKind, PropKey, StmtKind, UnOp,
};
use bun_sema::util::SharedSort;

use crate::lower::last_token_position;

const CONVERSIONS: [&[u8]; 4] = [b"BigInt", b"Boolean", b"Number", b"String"];

/// Of two regions with one range, the first kind is the outer one.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum RegionKind {
    /// What a loop evaluates before its first iteration.
    LoopEntry,
    Loop,
    LoopHead(LoopHead),
    Handler,
    Class,
    FunctionRunInPlace,
    Function,
    Copy,
}

/// What stands in front of the subject of a `for...of`.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) enum LoopHead {
    Awaits,
    OverNewValue,
    OverVariable,
    /// The loop is in another one.
    OverVariableAgain,
}

struct Region {
    range: Range<u32>,
    kind: RegionKind,
    parent: Option<u32>,
}

/// A loop, a function or a class.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) struct Scope(u32);

pub(super) struct Member {
    reported_at: u32,
    pub object: Range<u32>,
    /// Empty if the name is computed.
    pub name: Range<u32>,
    pub is_called: bool,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum ComputedUse {
    Call { object_at: u32 },
    Delete,
    Store,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Load {
    BuiltinModule,
    DataFile,
    OtherModule,
}

/// What the syntax of a module says about a place, which the engine only knows by its offset.
#[derive(Default)]
pub struct Outline {
    is_data: bool,
    regions: Vec<Region>,
    members: Vec<Member>,
    methods: Vec<u32>,
    calls_without_arguments: Vec<u32>,
    computed_uses: Vec<(u32, ComputedUse)>,
    loads: Vec<(Range<u32>, Load)>,
}

fn range_of(hir: &File<'_>, expression: ExprId) -> Range<u32> {
    hir[expression].pos..hir[expression].end
}

/// A node that the loader has written may have no text.
fn text_in<'h>(hir: &'h File<'_>, range: Range<u32>) -> &'h [u8] {
    let text = hir.text.get(range.start as usize..range.end as usize);
    text.unwrap_or_default()
}

fn between_quotes(hir: &File<'_>, literal: ExprId) -> Range<u32> {
    hir[literal].pos + 1..hir[literal].end.saturating_sub(1)
}

fn identifier<'h>(hir: &'h File<'_>, expression: ExprId) -> &'h [u8] {
    match hir[expression].kind {
        ExprKind::Ident(_) => text_in(hir, range_of(hir, expression)),
        _ => b"",
    }
}

fn last_token(hir: &File<'_>, expression: ExprId) -> u32 {
    last_token_position(hir, expression, |_, _| false)
}

fn member_name(hir: &File<'_>, member: ExprId) -> Option<(ExprId, Range<u32>)> {
    match hir.written_kind(member) {
        ExprKind::Dot { obj, .. } => Some((obj, hir.name_pos(member)..hir[member].end)),
        ExprKind::Index { obj, index, .. } => match hir[index].kind {
            ExprKind::String(_) => Some((obj, between_quotes(hir, index))),
            _ => Some((obj, 0..0)),
        },
        _ => None,
    }
}

fn load_of(hir: &File<'_>, expression: ExprId) -> Option<Load> {
    let arguments = match hir[expression].kind {
        ExprKind::ImportCall { args } => args,
        ExprKind::Call(site) if identifier(hir, hir[site].callee) == b"require" => hir[site].args,
        _ => return None,
    };
    let path = hir.skip_type_assertions(hir.ids(arguments).next()?);
    let is_quoted = matches!(
        hir[path].kind,
        ExprKind::String(_) | ExprKind::Template { .. }
    );
    let specifier = text_in(hir, between_quotes(hir, path));
    if is_quoted && Alias::has(specifier, Target::Bun, Cfg::default()) {
        return Some(Load::BuiltinModule);
    }
    match Loader::from_string(bun_paths::extension(specifier)) {
        Some(Loader::Json | Loader::Jsonc | Loader::Json5 | Loader::Toml | Loader::Yaml) => {
            Some(Load::DataFile)
        }
        _ => Some(Load::OtherModule),
    }
}

/// What an operator computes with isn't kept.
fn find_operands(hir: &File<'_>) -> Vec<bool> {
    use BinOp::{And, Comma, Nullish, Or};
    let mut is_operand = vec![false; hir.exprs.len()];
    for expression in hir.exprs.iter() {
        let (op, operands) = match expression.kind {
            ExprKind::Binary { op, left, right } => (op, [left, right]),
            ExprKind::Assign {
                op: Some(op),
                target,
                value,
            } => (op, [target, value]),
            _ => continue,
        };
        if !matches!(op, And | Comma | Nullish | Or) {
            for operand in operands {
                is_operand[hir.skip_type_assertions(operand).idx()] = true;
            }
        }
    }
    is_operand
}

impl Outline {
    /// `inner_modules` are the functions that hold the modules of a bundle.
    pub fn of(hir: &File<'_>, inner_modules: &[FnId]) -> Outline {
        let mut outline = Outline::default();
        outline.add_expressions(hir, inner_modules);
        outline.add_statements(hir);
        outline.add_declarations(hir);
        outline.sort();
        outline
    }

    pub fn of_data() -> Outline {
        Outline {
            is_data: true,
            ..Outline::default()
        }
    }

    fn add_region(&mut self, kind: RegionKind, range: Range<u32>) {
        let parent = None;
        self.regions.push(Region {
            range,
            kind,
            parent,
        });
    }

    fn add_expressions(&mut self, hir: &File<'_>, inner_modules: &[FnId]) {
        let expressions = || (0..hir.exprs.len() as u32).map(ExprId);
        let mut is_module = vec![false; hir.fns.len()];
        for module in inner_modules {
            is_module[module.idx()] = true;
        }
        let is_operand = find_operands(hir);
        let mut is_called = vec![false; hir.exprs.len()];
        for expression in expressions() {
            let (ExprKind::Call(site) | ExprKind::New(site) | ExprKind::TaggedTemplate(site)) =
                hir[expression].kind
            else {
                continue;
            };
            let callee = hir.skip_type_assertions(hir[site].callee);
            is_called[callee.idx()] = true;
            if hir[site].args.len() == 0 {
                self.calls_without_arguments.push(last_token(hir, callee));
            }
            if let Some((object, name)) = member_name(hir, callee) {
                match text_in(hir, name) {
                    b"" => {
                        let object_at = last_token(hir, object);
                        let call = ComputedUse::Call { object_at };
                        self.computed_uses.push((last_token(hir, callee), call));
                    }
                    b"call" | b"apply" => is_called[hir.skip_type_assertions(object).idx()] = true,
                    _ => {}
                }
            }
            let copies = matches!(hir[expression].kind, ExprKind::New(_))
                || CONVERSIONS.contains(&identifier(hir, callee)) && !is_operand[expression.idx()];
            if copies {
                self.add_region(RegionKind::Copy, hir[callee].end..hir[expression].end);
            }
        }
        for expression in expressions() {
            let range = range_of(hir, expression);
            let is_called = is_called[expression.idx()];
            match hir[expression].kind {
                ExprKind::Object(_) => self.add_region(RegionKind::Copy, range),
                // A function with a name can call itself.
                ExprKind::Fn(id) if is_called && hir[id].name.is_none() || is_module[id.idx()] => {
                    self.add_region(RegionKind::FunctionRunInPlace, range);
                }
                ExprKind::Fn(_) => self.add_region(RegionKind::Function, range),
                ExprKind::Class(_) => self.add_region(RegionKind::Class, range),
                ExprKind::Unary {
                    op: UnOp::Delete,
                    operand,
                } => {
                    let member = hir.skip_type_assertions(operand);
                    if member_name(hir, member).is_some_and(|(_, name)| name.is_empty()) {
                        let key = last_token(hir, member);
                        self.computed_uses.push((key, ComputedUse::Delete));
                    }
                }
                ExprKind::Assign { target, .. } => {
                    if let Some((object, name)) = member_name(hir, hir.skip_type_assertions(target))
                        && name.is_empty()
                    {
                        let object = last_token(hir, object);
                        self.computed_uses.push((object, ComputedUse::Store));
                    }
                }
                _ => {}
            }
            if let Some((object, name)) = member_name(hir, expression) {
                let member_at = |reported_at| Member {
                    reported_at,
                    object: range_of(hir, object),
                    name: name.clone(),
                    is_called,
                };
                // `new A()` may count as `new A`.
                let behind = last_token(hir, object);
                let at_callee = last_token_position(hir, object, |_, it| hir[it].args.len() == 0);
                self.members.push(member_at(behind));
                if at_callee != behind {
                    self.members.push(member_at(at_callee));
                }
            }
            if let Some(load) = load_of(hir, expression) {
                let start = hir[expression].pos;
                self.loads.push((start..start + 1, load));
            }
        }
    }

    fn add_statements(&mut self, hir: &File<'_>) {
        for statement in hir.stmts.iter() {
            let range = statement.start..statement.loc.end;
            match statement.kind {
                StmtKind::Fn(_) => self.add_region(RegionKind::Function, range),
                StmtKind::Class(_) => self.add_region(RegionKind::Class, range),
                StmtKind::While { .. } | StmtKind::DoWhile { .. } => {
                    self.add_region(RegionKind::Loop, range);
                }
                StmtKind::For { init, .. } => {
                    self.add_region(RegionKind::Loop, range);
                    if init.is_some() {
                        let entry = hir[init].start..hir[init].loc.end;
                        self.add_region(RegionKind::LoopEntry, entry);
                    }
                }
                StmtKind::ForIn { expr, .. } | StmtKind::ForOf { expr, .. } => {
                    if let StmtKind::ForOf { is_await, .. } = statement.kind {
                        let head = match hir[hir.skip_type_assertions(expr)].kind {
                            _ if is_await => LoopHead::Awaits,
                            ExprKind::Ident(_) | ExprKind::Dot { .. } => LoopHead::OverVariable,
                            _ => LoopHead::OverNewValue,
                        };
                        let range = statement.start..hir[expr].pos;
                        self.add_region(RegionKind::LoopHead(head), range);
                    }
                    self.add_region(RegionKind::Loop, range);
                    self.add_region(RegionKind::LoopEntry, range_of(hir, expr));
                }
                StmtKind::Try { block, handler, .. } if handler.is_some() => {
                    let clause = hir[block].loc.end..hir[handler].loc.end;
                    self.add_region(RegionKind::Handler, clause);
                }
                _ => {}
            }
        }
    }

    fn add_declarations(&mut self, hir: &File<'_>) {
        for member in hir.members.iter() {
            let runs_with_class = match member.kind {
                MemberKind::StaticBlock => true,
                MemberKind::Property => member.flags.contains(Flags::STATIC),
                _ => false,
            };
            let kind = match runs_with_class {
                true => RegionKind::FunctionRunInPlace,
                false => RegionKind::Function,
            };
            let start = match member.key {
                PropKey::Computed(key) => hir[key].end,
                _ => member.start,
            };
            self.add_region(kind, start..member.loc.end);
            if member.func.is_some() {
                self.methods.push(hir[member.func].anchor);
            }
        }
        for declaration in hir.var_decls.iter().filter(|it| it.init.is_some()) {
            let mut value = hir.skip_type_assertions(declaration.init);
            if let ExprKind::Await(operand) = hir[value].kind {
                value = hir.skip_type_assertions(operand);
            }
            if let Some(load) = load_of(hir, value) {
                let pattern = hir[declaration.pat];
                self.loads.push((pattern.pos..pattern.end, load));
            }
        }
    }

    fn sort(&mut self) {
        (self.regions)
            .shared_sort_unstable_by_key(|it| (it.range.start, Reverse(it.range.end), it.kind));
        // A tree that the loader has rewritten still has the nodes that it replaced.
        (self.regions).dedup_by(|a, b| (&a.range, a.kind) == (&b.range, b.kind));
        for index in 1..self.regions.len() {
            let start = self.regions[index].range.start;
            self.regions[index].parent = self.first_around(start, Some(index as u32 - 1));
        }
        (self.members).shared_sort_unstable_by_key(|it| (it.reported_at, it.is_called));
        self.methods.shared_sort_unstable();
        self.calls_without_arguments.shared_sort_unstable();
        (self.computed_uses).shared_sort_unstable_by_key(|it| it.0);
        (self.loads).shared_sort_unstable_by_key(|(range, _)| range.start);
    }

    /// `candidate` is the last region that starts at `offset` or before it.
    fn first_around(&self, offset: u32, mut candidate: Option<u32>) -> Option<u32> {
        while let Some(index) = candidate
            && self.regions[index as usize].range.end <= offset
        {
            candidate = self.regions[index as usize].parent;
        }
        candidate
    }

    /// The innermost comes first. The entry of a loop is outside the loop.
    fn around(&self, offset: u32) -> impl Iterator<Item = (u32, RegionKind)> {
        let before = self.regions.partition_point(|it| it.range.start <= offset) as u32;
        let mut next = self.first_around(offset, before.checked_sub(1));
        core::iter::from_fn(move || {
            loop {
                let index = next?;
                let region = &self.regions[index as usize];
                next = region.parent;
                if region.kind != RegionKind::LoopEntry {
                    return Some((index, region.kind));
                }
                next = self.regions[next? as usize].parent;
            }
        })
    }

    fn scopes_around(&self, offset: u32) -> impl Iterator<Item = (u32, RegionKind)> {
        use RegionKind::{Function, FunctionRunInPlace, Loop};
        let around = self.around(offset);
        around.filter(|(_, kind)| matches!(kind, Loop | Function | FunctionRunInPlace))
    }

    pub(super) fn is_data(&self) -> bool {
        self.is_data
    }

    /// The innermost loop or function.
    pub(super) fn scope_of(&self, offset: u32) -> Option<Scope> {
        Some(Scope(self.scopes_around(offset).next()?.0))
    }

    pub(super) fn class_of(&self, offset: u32) -> Option<Scope> {
        let class = self.around(offset).find(|it| it.1 == RegionKind::Class)?;
        Some(Scope(class.0))
    }

    pub(super) fn is_in_scope(&self, offset: u32, scope: Scope) -> bool {
        self.scopes_around(offset).any(|it| it.0 == scope.0)
    }

    /// In a function that the top-level code runs where it's written, or in the static part of a class.
    pub(super) fn runs_with_top_level(&self, offset: u32) -> bool {
        let mut scopes = self.scopes_around(offset).peekable();
        scopes.peek().is_some() && scopes.all(|it| it.1 == RegionKind::FunctionRunInPlace)
    }

    /// In an object literal, or in the arguments of `new` or of a conversion whose result is kept.
    pub(super) fn is_copied(&self, offset: u32) -> bool {
        (self.around(offset).next()).is_some_and(|it| it.1 == RegionKind::Copy)
    }

    pub(super) fn loop_head_at(&self, offset: u32) -> Option<LoopHead> {
        let RegionKind::LoopHead(head) = self.around(offset).next()?.1 else {
            return None;
        };
        let outer = self.scopes_around(offset).nth(1);
        match (head, outer) {
            (LoopHead::OverVariable, Some((_, RegionKind::Loop))) => {
                Some(LoopHead::OverVariableAgain)
            }
            _ => Some(head),
        }
    }

    /// In the innermost `catch` clause around `other`.
    pub(super) fn is_in_handler_of(&self, offset: u32, other: u32) -> bool {
        let handler = self.around(other).find(|it| it.1 == RegionKind::Handler);
        handler.is_some_and(|handler| self.around(offset).any(|it| it == handler))
    }

    /// The two members of ``a.b`c`.d`` have one place, and the one that isn't called wins.
    pub(super) fn member_at(&self, offset: u32) -> Option<&Member> {
        let first = self.members.partition_point(|it| it.reported_at < offset);
        (self.members.get(first)).filter(|it| it.reported_at == offset)
    }

    /// Where a method or a constructor of a class is reported.
    pub(super) fn is_method(&self, offset: u32) -> bool {
        self.methods.binary_search(&offset).is_ok()
    }

    /// In the head of a class or of a method, or at a call without arguments.
    pub(super) fn passes_nothing(&self, offset: u32) -> bool {
        (self.around(offset).next()).is_some_and(|it| it.1 == RegionKind::Class)
            || self.is_method(offset)
            || self.calls_without_arguments.binary_search(&offset).is_ok()
    }

    /// At the key of `object[key]()` and of `delete object[key]`, or at the object of `object[key] = value`.
    pub(super) fn computed_use_at(&self, offset: u32) -> Option<ComputedUse> {
        let found = self.computed_uses.binary_search_by_key(&offset, |it| it.0);
        Some(self.computed_uses[found.ok()?].1)
    }

    /// At an `import()` or a `require()`, or in the pattern that takes its result apart.
    pub(super) fn load_at(&self, offset: u32) -> Option<Load> {
        let before = self.loads.partition_point(|it| it.0.start <= offset);
        let (range, load) = self.loads[..before].last()?;
        range.contains(&offset).then_some(*load)
    }
}

#[cfg(test)]
mod tests;
