use core::cmp::Reverse;
use core::mem::take;
use core::ops::Range;

use bun_ast::{Loader, Target};
use bun_resolve_builtins::{Alias, Cfg};
use bun_sema::atom::Atom;
use bun_sema::bind::{BindingKind, Bound, Decl, SymbolId};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, File, Flags, FnId, MemberId, MemberKind, PatKind, PropKey, PropKind,
    StmtKind, UnOp,
};
use bun_sema::program::{FileId, Sym};
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};

use self::calls::{Callee, Calls, Run, UseOfExport};
use self::handovers::{ForeignCall, NamesInType, Relay};
pub(super) use self::handovers::{Handover, HandoverKind, Subject};
pub(super) use self::readings::{Pace, Reading, Share, SourceKind};
use self::tree::Tree;
use self::values::Entry;
use self::waits::Wait;
use super::blocks::{Blocks, sort_by_offset};
use crate::ir::parallel::{InParallel, for_each_mut};
use crate::lower::last_token_position;

mod calls;
mod handovers;
mod readings;
mod tree;
mod values;
mod waits;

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
    /// The callback of `forEach()`, `map()` and the like.
    FunctionRunPerElement,
    Function,
    Copy,
}

impl RegionKind {
    fn is_scope(self) -> bool {
        use RegionKind::{Function, FunctionRunInPlace, FunctionRunPerElement, Loop};
        matches!(
            self,
            Loop | Function | FunctionRunInPlace | FunctionRunPerElement
        )
    }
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
    outer_scope: Option<u32>,
    /// The innermost function that is called from somewhere else, which may be the region itself.
    function: Option<u32>,
    entry_of_loop: Range<u32>,
    /// It's a loop or in one, as far as the function goes.
    may_be_in_loop: bool,
    runs_once: bool,
    may_run_other_code: bool,
    /// For a function that runs per element, the call that it's an argument of.
    only_call: Option<Call>,
}

#[derive(Copy, Clone)]
struct Call {
    callee: ExprId,
    /// Where the engine reports it.
    at: u32,
}

/// What runs the code at a place, apart from the loops of the function itself.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Runner {
    TopLevel,
    RunsOnce,
    Callback { scope: Scope, call_at: u32 },
    OnlyCall { at: u32 },
    Unknown,
}

/// A loop, a function or a class.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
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

#[derive(Copy, Clone, Default, PartialEq, Eq)]
enum Outlined {
    ProgramFile(FileId),
    #[default]
    ForeignFile,
    DataFile,
}

/// What the syntax of a module says about a place, which the engine only knows by its offset.
#[derive(Default)]
pub struct Outline {
    of: Outlined,
    regions: Vec<Region>,
    regions_by_start: Blocks,
    members: Vec<Member>,
    members_by_offset: Blocks,
    methods: Vec<u32>,
    only_calls: Vec<u32>,
    accessors_of_literals: Vec<u32>,
    seen_by_eval: Vec<u32>,
    foreign_calls: Vec<ForeignCall>,
    calls_that_change_shapes: Vec<u32>,
    makers_of_data: Vec<u32>,
    computed_uses: Vec<(u32, ComputedUse)>,
    loads: Vec<(Range<u32>, Load)>,
    callees: Vec<Callee>,
    uses_of_exports: Vec<UseOfExport>,
    waits: Vec<Wait>,
    readings: Vec<Reading>,
    readings_by_offset: Blocks,
    entries: Vec<Entry>,
    handovers: Vec<Handover>,
    relays: Vec<Relay>,
    /// The start of a class, and where its name is.
    names_of_classes: Vec<(u32, u32)>,
    fields_of_types: Vec<(u32, u32)>,
    types_of_fields: Vec<(Atom, NamesInType)>,
    fields_of_literals: Vec<(u32, u32)>,
    changed_fields: Vec<Atom>,
    fields_relied_on: Vec<(u32, Atom)>,
    names_of_functions: Vec<Atom>,
    /// With whether a built-in has the name too.
    calls_by_name: Vec<(u32, Atom, bool)>,
    own_calls: Vec<u32>,
    own_calls_by_names_of_builtins: Vec<u32>,
    calls_of_parameters_and_of_this: Vec<u32>,
    calls_of_parameters_of_functions_given_away: Vec<u32>,
}

/// What the module graph knows about a file.
pub struct Links<'a> {
    pub file: FileId,
    pub is_in_program: bool,
    /// The functions that hold the modules of a bundle.
    pub inner_modules: &'a [FnId],
    pub export_behind_import: &'a dyn Fn(SymbolId) -> Option<Sym>,
    /// For `namespace.name`.
    pub export_behind_member: &'a dyn Fn(ExprId) -> Option<Sym>,
    pub exports_read_from_object: &'a [Sym],
}

fn last_token(hir: &File<'_>, expression: ExprId) -> u32 {
    last_token_position(hir, expression, |_, _| false)
}

fn load_of(tree: &Tree<'_, '_>, expression: ExprId) -> Option<Load> {
    let hir = tree.hir;
    let arguments = match hir[expression].kind {
        ExprKind::ImportCall { args, .. } => args,
        ExprKind::Call(site) if tree.identifier(hir[site].callee) == b"require" => hir[site].args,
        _ => return None,
    };
    let path = hir.skip_type_assertions(hir.ids(arguments).next()?);
    let is_quoted = matches!(
        hir[path].kind,
        ExprKind::String(_) | ExprKind::Template { .. }
    );
    let specifier = tree.text(tree.between_quotes(path));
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
    pub fn of<'s>(hir: &File<'s>, bound: &Bound<'s>, links: &Links<'_>) -> Outline {
        let tree = &Tree::new(hir, bound);
        let mut outline = Outline {
            of: match links.is_in_program {
                true => Outlined::ProgramFile(links.file),
                false => Outlined::ForeignFile,
            },
            ..Outline::default()
        };
        outline.add_functions(tree, links);
        outline.add_uses_of_exports(tree, links);
        outline.add_expressions(tree);
        outline.add_statements(tree);
        outline.add_declarations(tree);
        outline.add_foreign_calls(tree, links);
        if links.is_in_program {
            outline.add_types(tree);
            outline.add_names_of_calls(tree);
        }
        outline.sort();
        outline.add_waits(tree);
        outline.add_effects_of_calls(tree);
        outline.add_readings(tree, links);
        outline
    }

    /// Adds what takes all the modules to know.
    pub(super) fn link(outlines: &mut [Option<Outline>], in_parallel: InParallel<'_>) {
        calls::settle(outlines);
        let relays = handovers::collect_relays(outlines);
        let (mut by_program, mut by_any) = (FxHashSet::default(), FxHashSet::default());
        let (mut own_names, mut own_files) = (FxHashSet::default(), FxHashSet::default());
        let mut typed_fields = FxHashSet::default();
        for outline in outlines.iter_mut().flatten() {
            if let Outlined::ProgramFile(file) = outline.of {
                by_program.extend(&outline.changed_fields);
                own_names.extend(take(&mut outline.names_of_functions));
                own_files.insert(file);
                let fields = outline.types_of_fields.iter();
                typed_fields.extend(fields.filter(|it| !it.1.is_empty()).map(|it| it.0));
            }
            by_any.extend(take(&mut outline.changed_fields));
        }
        for_each_mut(outlines, in_parallel, &|outline| {
            let Some(outline) = outline else {
                return;
            };
            outline.find_own_calls(&own_names);
            outline.forget_fields_but(&typed_fields);
            outline.follow_relays(&relays);
            outline.forget_own_calls(&own_files, &own_names);
            outline.distrust_fields(match outline.of {
                Outlined::ProgramFile(_) => &by_program,
                Outlined::ForeignFile | Outlined::DataFile => &by_any,
            });
        });
    }

    pub fn of_data() -> Outline {
        Outline {
            of: Outlined::DataFile,
            ..Outline::default()
        }
    }

    fn add_region(&mut self, kind: RegionKind, range: Range<u32>) -> &mut Region {
        self.regions.push_mut(Region {
            range,
            kind,
            parent: None,
            outer_scope: None,
            function: None,
            entry_of_loop: 0..0,
            may_be_in_loop: false,
            runs_once: false,
            may_run_other_code: false,
            only_call: None,
        })
    }

    fn add_functions(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let (hir, file) = (tree.hir, links.file);
        let mut add = |range: Range<u32>, run| {
            let (kind, callee) = match run {
                Run::InPlace => (RegionKind::FunctionRunInPlace, None),
                Run::PerElement { callee } => (RegionKind::FunctionRunPerElement, Some(callee)),
                Run::Unknown => (RegionKind::Function, None),
                Run::From { calls, export } => {
                    self.callees.push(Callee {
                        start: range.start,
                        callers: calls.iter().map(|&it| hir[it].pos).collect(),
                        export: export.map(|id| Sym { file, id }),
                    });
                    match (&calls[..], export) {
                        (&[callee], None) => (RegionKind::Function, Some(callee)),
                        _ => (RegionKind::Function, None),
                    }
                }
            };
            self.add_region(kind, range).only_call = callee.map(|callee| Call {
                callee,
                at: last_token(hir, callee),
            });
        };
        let inner_modules: FxHashSet<FnId> = links.inner_modules.iter().copied().collect();
        for expression in tree.expressions() {
            if let ExprKind::Fn(function) = tree.kind(expression) {
                let run = match inner_modules.contains(&function) {
                    true => Run::InPlace,
                    false => tree.run_of_expression(expression, function),
                };
                add(tree.range(expression), run);
            }
        }
        for statement in hir.stmts.iter() {
            if let StmtKind::Fn(function) = statement.kind {
                let range = statement.start..statement.loc.end;
                add(range, tree.run_of_declaration(function));
            }
        }
        let mut calls_of_members = tree.calls_of_members();
        for (index, member) in (0..).zip(hir.members.iter()) {
            let runs_with_class = match member.kind {
                MemberKind::StaticBlock => true,
                MemberKind::Property => member.flags.contains(Flags::STATIC),
                _ => false,
            };
            let run = match calls_of_members.remove(&MemberId(index)) {
                _ if runs_with_class => Run::InPlace,
                Some(calls) => Run::From {
                    calls,
                    export: None,
                },
                None => Run::Unknown,
            };
            let start = match member.key {
                PropKey::Computed(key) => hir[key].end,
                _ => member.start,
            };
            add(start..member.loc.end, run);
        }
    }

    fn add_uses_of_exports(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let mut uses: FxHashMap<Sym, Calls> = FxHashMap::default();
        for expression in tree.expressions() {
            let is_import = |&it: &SymbolId| tree.bound.binding_kind(it) == BindingKind::Import;
            let export = match tree.kind(expression) {
                ExprKind::Ident(_) => (tree.symbol_of(expression).filter(is_import))
                    .and_then(links.export_behind_import),
                ExprKind::Dot { .. } => (links.export_behind_member)(expression),
                _ => None,
            };
            if let Some(export) = export {
                uses.entry(export).or_default().push(expression);
            }
        }
        for (export, uses) in uses {
            let calls = tree.as_calls(uses.into_iter());
            let callers = calls.map(|it| it.iter().map(|&it| tree.hir[it].pos).collect());
            self.uses_of_exports.push(UseOfExport { export, callers });
        }
        for &export in links.exports_read_from_object {
            let callers = None;
            self.uses_of_exports.push(UseOfExport { export, callers });
        }
    }

    fn add_expressions(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        let is_operand = find_operands(hir);
        let mut is_called = vec![false; hir.exprs.len()];
        for expression in tree.expressions() {
            let (ExprKind::Call(site) | ExprKind::New(site) | ExprKind::TaggedTemplate(site)) =
                hir[expression].kind
            else {
                continue;
            };
            let callee = hir.skip_type_assertions(hir[site].callee);
            is_called[callee.idx()] = true;
            if let Some((object, name)) = tree.member(callee) {
                match tree.text(name) {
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
                || tree.is_conversion(callee) && !is_operand[expression.idx()];
            if copies {
                self.add_region(RegionKind::Copy, hir[callee].end..hir[expression].end);
            }
        }
        for expression in tree.expressions() {
            let range = tree.range(expression);
            let is_called = is_called[expression.idx()];
            match hir[expression].kind {
                ExprKind::Object(_) => _ = self.add_region(RegionKind::Copy, range),
                ExprKind::Class(_) => _ = self.add_region(RegionKind::Class, range),
                ExprKind::Unary {
                    op: UnOp::Delete,
                    operand,
                } => {
                    let member = hir.skip_type_assertions(operand);
                    if tree.member(member).is_some_and(|(_, name)| name.is_empty()) {
                        let key = last_token(hir, member);
                        self.computed_uses.push((key, ComputedUse::Delete));
                    }
                }
                ExprKind::Assign { target, .. } => {
                    if let Some((object, name)) = tree.member(hir.skip_type_assertions(target))
                        && name.is_empty()
                    {
                        let object = last_token(hir, object);
                        self.computed_uses.push((object, ComputedUse::Store));
                    }
                }
                _ => {}
            }
            if let Some((object, name)) = tree.member(expression) {
                let member_at = |reported_at| Member {
                    reported_at,
                    object: tree.range(object),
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
            if let Some(load) = load_of(tree, expression) {
                let start = hir[expression].pos;
                self.loads.push((start..start + 1, load));
            }
        }
    }

    fn add_statements(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        for statement in hir.stmts.iter() {
            let range = statement.start..statement.loc.end;
            match statement.kind {
                StmtKind::Class(class) => {
                    self.names_of_classes
                        .push((range.start, hir[class].name_pos));
                    self.add_region(RegionKind::Class, range);
                }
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
                    self.add_region(RegionKind::LoopEntry, tree.range(expr));
                }
                StmtKind::Try { block, handler, .. } if handler.is_some() => {
                    let clause = hir[block].loc.end..hir[handler].loc.end;
                    self.add_region(RegionKind::Handler, clause);
                }
                _ => {}
            }
        }
    }

    fn add_declarations(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        for member in hir.members.iter().filter(|it| it.func.is_some()) {
            self.methods.push(hir[member.func].anchor);
        }
        let properties = hir.props.iter();
        let accessors =
            properties.filter(|it| matches!(it.kind, PropKind::Getter | PropKind::Setter));
        self.accessors_of_literals = accessors.map(|it| it.pos).collect();
        let variables = hir.var_decls.iter().map(|it| (it.pat, Decl::Var(it.pat)));
        let parameters = hir.params.iter().map(|it| (it.pat, Decl::Param(it.pat)));
        for (name, declaration) in variables.chain(parameters) {
            if name.is_some()
                && matches!(hir[name].kind, PatKind::Ident(_))
                && (tree.bound.declared_symbol(declaration).some())
                    .is_some_and(|it| tree.bound.is_visible_to_eval(it))
            {
                self.seen_by_eval.push(hir[name].pos);
            }
        }
        for declaration in hir.var_decls.iter().filter(|it| it.init.is_some()) {
            let mut value = hir.skip_type_assertions(declaration.init);
            if let ExprKind::Await(operand) = hir[value].kind {
                value = hir.skip_type_assertions(operand);
            }
            if let Some(load) = load_of(tree, value) {
                let pattern = hir[declaration.pat];
                self.loads.push((pattern.pos..pattern.end, load));
            }
        }
    }

    fn sort(&mut self) {
        sort_by_offset(&mut self.regions, |it| it.range.start);
        for with_one_start in (self.regions).chunk_by_mut(|a, b| a.range.start == b.range.start) {
            with_one_start.shared_sort_unstable_by_key(|it| (Reverse(it.range.end), it.kind));
        }
        // A tree that the loader has rewritten still has the nodes that it replaced.
        (self.regions).dedup_by(|a, b| (&a.range, a.kind) == (&b.range, b.kind));
        self.regions.shrink_to_fit();
        let starts: Vec<u32> = self.regions.iter().map(|it| it.range.start).collect();
        self.regions_by_start = Blocks::of_offsets(&starts);
        for index in 0..self.regions.len() as u32 {
            self.nest(index);
        }
        self.members.shrink_to_fit();
        self.members_by_offset = sort_by_offset(&mut self.members, |it| it.reported_at);
        let functions = (self.regions.iter()).filter(|it| it.kind == RegionKind::Function);
        self.only_calls = functions.filter_map(|it| Some(it.only_call?.at)).collect();
        sort_by_offset(&mut self.only_calls, |&it| it);
        sort_by_offset(&mut self.methods, |&it| it);
        sort_by_offset(&mut self.accessors_of_literals, |&it| it);
        sort_by_offset(&mut self.names_of_classes, |it| it.0);
        sort_by_offset(&mut self.seen_by_eval, |&it| it);
        sort_by_offset(&mut self.computed_uses, |it| it.0);
        sort_by_offset(&mut self.loads, |it| it.0.start);
    }

    fn nest(&mut self, index: u32) {
        use RegionKind::{Function, FunctionRunPerElement, Loop, LoopEntry};
        let Region { range, kind, .. } = &self.regions[index as usize];
        let (range, kind) = (range.clone(), *kind);
        let parent = self.first_around(range.start, index.checked_sub(1));
        let above = parent.map(|it| &self.regions[it as usize]);
        let outer_scope = match above {
            Some(above) if above.kind.is_scope() && kind != LoopEntry => parent,
            _ => above.and_then(|it| it.outer_scope),
        };
        let (function, may_be_in_loop) = match kind {
            Function => (Some(index), false),
            _ => (
                above.and_then(|it| it.function),
                matches!(kind, Loop | FunctionRunPerElement)
                    || above.is_some_and(|it| it.may_be_in_loop),
            ),
        };
        if let (LoopEntry, Some(parent)) = (kind, parent) {
            self.regions[parent as usize].entry_of_loop = range;
        }
        let region = &mut self.regions[index as usize];
        (region.parent, region.outer_scope) = (parent, outer_scope);
        (region.function, region.may_be_in_loop) = (function, may_be_in_loop);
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

    fn innermost_at(&self, offset: u32) -> Option<u32> {
        let block = self.regions_by_start.around(offset);
        let in_block = self.regions[block.clone()].partition_point(|it| it.range.start <= offset);
        self.first_around(offset, ((block.start + in_block) as u32).checked_sub(1))
    }

    /// The innermost comes first. The entry of a loop is outside the loop.
    fn around(&self, offset: u32) -> impl Iterator<Item = (u32, RegionKind)> {
        let mut next = self.innermost_at(offset);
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
        let first = self.innermost_at(offset).and_then(|index| {
            let region = &self.regions[index as usize];
            (region.kind.is_scope().then_some(index)).or(region.outer_scope)
        });
        let scopes = core::iter::successors(first, |&it| self.regions[it as usize].outer_scope);
        scopes.map(|it| (it, self.regions[it as usize].kind))
    }

    /// The innermost function that is called from somewhere else.
    fn function_of(&self, offset: u32) -> Option<Scope> {
        let region = &self.regions[self.innermost_at(offset)? as usize];
        region.function.map(Scope)
    }

    pub(super) fn is_data(&self) -> bool {
        self.of == Outlined::DataFile
    }

    /// The innermost loop or function.
    pub(super) fn scope_of(&self, offset: u32) -> Option<Scope> {
        Some(Scope(self.scopes_around(offset).next()?.0))
    }

    pub(super) fn class_of(&self, offset: u32) -> Option<Scope> {
        let class = self.around(offset).find(|it| it.1 == RegionKind::Class)?;
        Some(Scope(class.0))
    }

    pub(super) fn name_of_class_at(&self, offset: u32) -> Option<u32> {
        let start = self.regions[self.class_of(offset)?.0 as usize].range.start;
        let found = self
            .names_of_classes
            .binary_search_by_key(&start, |it| it.0);
        Some(self.names_of_classes[found.ok()?].1)
    }

    pub(super) fn is_in_scope(&self, offset: u32, scope: Scope) -> bool {
        let region = &self.regions[scope.0 as usize];
        region.range.contains(&offset) && !region.entry_of_loop.contains(&offset)
    }

    pub(super) fn runner_of(&self, offset: u32) -> Runner {
        let scopes = self.scopes_around(offset);
        let mut scopes = (scopes.skip_while(|it| it.1 == RegionKind::Loop)).peekable();
        if scopes.peek().is_none() {
            return Runner::TopLevel;
        }
        let Some((index, kind)) = scopes.find(|it| it.1 != RegionKind::FunctionRunInPlace) else {
            return Runner::RunsOnce;
        };
        let region = &self.regions[index as usize];
        match (kind, region.only_call) {
            _ if region.runs_once => Runner::RunsOnce,
            (RegionKind::FunctionRunPerElement, Some(call)) => Runner::Callback {
                scope: Scope(index),
                call_at: call.at,
            },
            (RegionKind::Function, Some(call)) => Runner::OnlyCall { at: call.at },
            _ => Runner::Unknown,
        }
    }

    pub(super) fn is_only_call(&self, offset: u32) -> bool {
        self.only_calls.binary_search(&offset).is_ok()
    }

    pub(super) fn is_directly_in_loop(&self, offset: u32) -> bool {
        (self.scopes_around(offset).next()).is_some_and(|it| it.1 == RegionKind::Loop)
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
        let found = (self.members_by_offset).at(&self.members, offset, |it| it.reported_at);
        self.members[found].iter().min_by_key(|it| it.is_called)
    }

    /// Where a method or a constructor of a class is reported.
    pub(super) fn is_method(&self, offset: u32) -> bool {
        self.methods.binary_search(&offset).is_ok()
    }

    /// At the name of a getter or a setter.
    pub(super) fn is_accessor_of_literal(&self, offset: u32) -> bool {
        self.accessors_of_literals.binary_search(&offset).is_ok()
    }

    /// At the declaration of such a variable.
    pub(super) fn is_seen_by_eval(&self, offset: u32) -> bool {
        self.seen_by_eval.binary_search(&offset).is_ok()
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
