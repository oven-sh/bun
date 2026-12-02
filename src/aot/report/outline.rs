use core::cmp::Reverse;
use core::iter::once;
use core::mem::take;
use core::ops::Range;

use bun_ast::{Loader, Target};
use bun_core::strings;
use bun_resolve_builtins::{Alias, Cfg};
use bun_sema::atom::Atom;
use bun_sema::bind::{BindingInitializer, BindingKind, Bound, Decl, Parent, PatParent, SymbolId};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, File, Flags, FnBody, FnId, MemberId, MemberKind, PropKey, PropKind,
    Stmt, StmtKind, UnOp, end_of_expr,
};
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::is_relative;
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};

pub(super) use self::binds::{Bind, BoundCall, Holder, Work};
pub(super) use self::calls::{CalledFrom, Repeater};
use self::calls::{Callee, Calls, Construction, Elsewhere, Run, UseOfExport};
use self::handovers::{ForeignCall, NamesInType, Relay};
pub(super) use self::handovers::{Handover, HandoverKind, Subject, is_method_of_collection};
pub(super) use self::inputs::{Change, Exited, Site, Slot, Trail, Variations};
use self::inputs::{Loan, Meanings, Supplier, Supply};
use self::readings::MAX_CALLERS_FOLLOWED;
pub(super) use self::readings::{Items, Pace, Reading, Share, SourceKind};
use self::steps::Exit;
pub(super) use self::steps::{Addition, Operand, Part, Role, WorkOnBigInts};
use self::touches::{ChangedFields, Reliance, Time};
use self::tree::{Node, Tree};
use self::values::Entry;
pub(super) use self::values::Key;
use self::waits::Wait;
use super::blocks::{Blocks, sort_by_offset};
use crate::ir::parallel::{InParallel, for_each_mut};
use crate::lower::{class_position, last_token_position};

mod binds;
mod calls;
mod handovers;
mod inputs;
mod readings;
mod steps;
mod touches;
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
    TryBlock,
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
    /// It's a function or a loop with a loop in it.
    has_loop: bool,
    /// The same, or with a call that loops, and it tends to get there.
    runs_loop: bool,
    /// It's a loop with a `try` in it.
    has_try: bool,
    /// It's a loop that a jump leaves.
    may_end_early: bool,
    is_in_try_block: bool,
    /// It's the callback of a timer or a promise or in one, as far as the function goes.
    runs_later: bool,
    /// It's a handler that only a call leads to.
    follows_failed_call: bool,
    runs_once: bool,
    may_run_other_code: bool,
    awaits: bool,
    calls_unseen_code: bool,
    makes_long_call: bool,
    /// For a function that runs per element, the call that it's an argument of.
    only_call: Option<Call>,
}

#[derive(Copy, Clone)]
struct Call {
    callee: ExprId,
    is_direct: bool,
    /// Where the engine reports it.
    at: u32,
    /// The same, or the `new` in front of it.
    start: u32,
    site: Site,
}

/// What runs the code at a place, apart from the loops of the function itself.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Runner {
    TopLevel,
    RunsOnce,
    Callback {
        scope: Scope,
        call_at: u32,
    },
    OnlyCall {
        at: u32,
    },
    /// The only use is `call()`, `setTimeout()` or the like.
    OnlyUse {
        at: u32,
    },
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
    Test,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Load {
    BuiltinModule,
    DataFile,
    /// The file waits for another one of its project, before it does anything else.
    LikeStaticImport,
    OtherModule,
}

/// What the syntax of a module says about a place, which the engine only knows by its offset.
#[derive(Default)]
pub struct Outline {
    file: Option<FileId>,
    is_in_program: bool,
    is_data: bool,
    regions: Vec<Region>,
    regions_by_start: Blocks,
    members: Vec<Member>,
    members_by_offset: Blocks,
    methods: Vec<u32>,
    /// Where the engine may report one, and its `at`.
    only_calls: Vec<(u32, u32)>,
    /// The name of `then()` or the like, and where the function that it gets is.
    arguments_called_once: Vec<(Atom, u32)>,
    functions_of_timers_passed_on: Vec<u32>,
    refreshes_timer: bool,
    constructions: Vec<Construction>,
    /// By `value.constructor` or `new.target`.
    finds_constructors: bool,
    /// Of the functions of a package that pass a parameter to `setInterval()` or `on()`.
    names_of_repeaters: Vec<Atom>,
    accessors_of_literals: Vec<u32>,
    computed_keys_of_literals: Vec<u32>,
    /// The name of a variable or a class, and the first `eval` that sees it.
    seen_by_eval: Vec<(u32, u32)>,
    /// A use of a variable, and the first `eval` that can assign to it.
    assigned_by_eval: Vec<(u32, u32)>,
    direct_evals: Vec<u32>,
    foreign_calls: Vec<ForeignCall>,
    calls_that_change_shapes: Vec<u32>,
    binds: Vec<Bind>,
    calls_of_bound_functions: Vec<(u32, u32, BoundCall)>,
    /// With the scope around each. Those of one scope and kind don't overlap.
    exits: Vec<(u32, Range<u32>, Exit)>,
    loops_that_yield: Vec<(u32, u32)>,
    generators: Vec<u32>,
    work_on_bigints: Vec<(u32, WorkOnBigInts)>,
    makers_of_data: Vec<u32>,
    additions: Vec<(u32, Addition)>,
    /// A call whose result a loop stores on some iterations, and the code that only runs on these.
    occasional_calls: Vec<(u32, Range<u32>)>,
    calls_that_loop: Vec<u32>,
    /// With the function that each gets, if that's known.
    calls_on_older_lists: Vec<(u32, Option<Scope>)>,
    pairs: Vec<u32>,
    names_of_functions_that_loop: Vec<Atom>,
    /// A loop, and the name of a function that it tends to call.
    names_called_by_loops: Vec<(u32, Atom)>,
    conversions: Vec<u32>,
    computed_uses: Vec<(u32, ComputedUse)>,
    /// The start of the load or the name of what gets its result, and the start of the load.
    loads: Vec<(Range<u32>, Load, u32)>,
    callees: Vec<Callee>,
    uses_of_exports: Vec<UseOfExport>,
    waits: Vec<Wait>,
    /// For a call of `readFileSync()` or the like, which may not be the function of the runtime.
    waits_by_name: Vec<(Atom, Wait)>,
    names_of_functions_that_do_not_block: Vec<Atom>,
    readings: Vec<Reading>,
    readings_by_offset: Blocks,
    operands: Vec<Operand>,
    operands_by_offset: Blocks,
    entries: Vec<Entry>,
    handovers: Vec<Handover>,
    relays: Vec<Relay>,
    /// The start of a class, and where its name is, or that of its variable.
    names_of_classes: Vec<(u32, u32)>,
    imported_names: Vec<(u32, Sym)>,
    /// Of classes, interfaces and type aliases.
    names_of_types: Vec<(SymbolId, u32)>,
    fields_of_types: Vec<(u32, u32)>,
    types_of_fields: Vec<(Atom, NamesInType)>,
    fields_of_literals: Vec<(u32, u32)>,
    changed_fields: Vec<(Atom, Time)>,
    fields_relied_on: Vec<Reliance>,
    names_of_functions: Vec<Atom>,
    calls_by_name: Vec<(u32, Atom)>,
    own_calls: Vec<u32>,
    /// Of functions, and of the constructors of classes.
    names_of_scopes: Vec<(u32, Atom)>,
    /// What is called or passed to a call, if a function has that name.
    names_called: Vec<(Site, Atom)>,
    /// With the scope of the function that is written as an argument.
    sites_of_callbacks: Vec<(u32, Site)>,
    supplies: Vec<Supply>,
    changes: Vec<(Slot, Change)>,
    loans: Vec<Loan>,
    names_read: Vec<(Site, Atom)>,
    names_of_accessors: Vec<Atom>,
    /// With the name of the function that it stands for, or of the class that has the constructor.
    other_names: Vec<(Atom, Atom)>,
    names_of_imports: Vec<(Atom, Sym)>,
    names_of_exports: Vec<(Sym, Atom)>,
    calls_of_other_code: Vec<(u32, Option<Atom>)>,
    /// In a package.
    names_of_functions_that_store: Vec<Atom>,
    names_of_functions_that_fill: Vec<Atom>,
    suppliers_of_results: Vec<(Atom, Supplier)>,
    /// Where the engine reports something, and where it would in the text of a file.
    places_in_evaluated_texts: Vec<(u32, u32)>,
}

/// What the module graph knows about a file.
pub struct Links<'a> {
    pub file: FileId,
    pub is_in_program: bool,
    /// The functions that hold the modules of a bundle.
    pub inner_modules: &'a [FnId],
    pub export_behind_import: &'a dyn Fn(SymbolId) -> Option<Sym>,
    pub is_import_of_runtime: &'a dyn Fn(SymbolId) -> bool,
    /// Also for a name that is only a type.
    pub declaration_behind_import: &'a dyn Fn(SymbolId) -> Option<Sym>,
    /// For `namespace.name`.
    pub export_behind_member: &'a dyn Fn(ExprId) -> Option<Sym>,
    /// The module object hands them out, or JSX calls them.
    pub exports_used_without_name: &'a [Sym],
}

fn last_token(hir: &File<'_>, expression: ExprId) -> u32 {
    last_token_position(hir, expression, |_, _| false)
}

fn is_require(tree: &Tree<'_, '_>, mut function: ExprId) -> bool {
    if tree.identifier(function) == b"require" {
        return true;
    }
    if tree.mentions_other_require
        && let Some(symbol) = tree.symbol_of(function).filter(|&it| tree.is_constant(it))
        && let BindingInitializer::Expression(it) = tree.bound.binding_initializer(tree.hir, symbol)
    {
        function = tree.hir.skip_type_assertions(it);
    }
    if let ExprKind::Call(site) = tree.kind(function) {
        let member = tree.named_member(tree.callee(site));
        let name = member.map_or_else(|| tree.identifier(tree.callee(site)), |it| it.1);
        return name == b"createRequire";
    }
    tree.named_member(function).is_some_and(|(object, name)| {
        name == b"require"
            && (matches!(tree.kind(object), ExprKind::ImportMeta)
                || tree.global(object) == b"module")
    })
}

/// The `".json"` of `name + ".json"` and of `join(folder, "a.json")`.
fn text_at_end_of<'a>(tree: &Tree<'a, '_>, mut path: ExprId) -> Option<&'a [u8]> {
    loop {
        path = tree.hir.skip_type_assertions(match tree.kind(path) {
            ExprKind::String(_) | ExprKind::Template { .. } => {
                return Some(tree.text(tree.between_quotes(path)));
            }
            ExprKind::Binary {
                op: BinOp::Add,
                right,
                ..
            } => right,
            ExprKind::Call(site) => tree.hir.ids(tree.hir[site].args).next_back()?,
            _ => return None,
        });
    }
}

fn load_of(tree: &Tree<'_, '_>, expression: ExprId) -> Option<Load> {
    let hir = tree.hir;
    let arguments = match hir[expression].kind {
        ExprKind::ImportCall { args } => args,
        ExprKind::Call(site) if is_require(tree, tree.callee(site)) => hir[site].args,
        _ => return None,
    };
    let path = hir.skip_type_assertions(hir.ids(arguments).next()?);
    let is_quoted = matches!(
        hir[path].kind,
        ExprKind::String(_) | ExprKind::Template { .. }
    );
    let specifier = text_at_end_of(tree, path).unwrap_or_default();
    if is_quoted && Alias::has(specifier, Target::Bun, Cfg::default()) {
        return Some(Load::BuiltinModule);
    }
    let dot = strings::last_index_of_char(specifier, b'.');
    match dot.and_then(|it| Loader::from_string(&specifier[it..])) {
        Some(Loader::Json | Loader::Jsonc | Loader::Json5 | Loader::Toml | Loader::Yaml) => {
            Some(Load::DataFile)
        }
        _ if matches!(hir[path].kind, ExprKind::String(_))
            && is_relative(specifier)
            && tree.is_awaited_at_top_level(expression)
            && tree.is_before_first_effect(expression) =>
        {
            Some(Load::LikeStaticImport)
        }
        _ => Some(Load::OtherModule),
    }
}

/// Where the engine reports the variable that gets `value`, or the function that returns it.
fn places_that_get(tree: &Tree<'_, '_>, mut value: ExprId) -> [Option<Range<u32>>; 2] {
    let (hir, bound) = (tree.hir, tree.bound);
    let at = |offset: u32| Some(offset..offset + 1);
    loop {
        let (outer, user) = tree.user_of(value);
        value = match (user.map(|it| tree.kind(it)), bound.parent_of_expr(outer)) {
            (Some(ExprKind::Cond { test, .. }), _) if test == outer => return [None, None],
            (
                Some(
                    ExprKind::Await(_)
                    | ExprKind::Cond { .. }
                    | ExprKind::Binary {
                        op: BinOp::And | BinOp::Nullish | BinOp::Or,
                        ..
                    },
                ),
                Parent::Expr(user),
            ) => user,
            (Some(ExprKind::Assign { target, .. }), _) => {
                let declarations = tree.symbol_of(target).map(|it| bound.symbol(it).decls);
                let Some(&[Decl::Var(name)]) = declarations else {
                    return [None, None];
                };
                let statement = match bound.pat_parent[name.idx()] {
                    PatParent::Var(it) => bound.var_stmt[it.idx()].some().map(|it| hir[it]),
                    _ => None,
                };
                let is_alone = |it: &Stmt| matches!(it.kind, StmtKind::Var(all) if all.len() == 1);
                let start = statement.filter(is_alone).and_then(|it| at(it.start));
                return [start, Some(hir[name].pos..hir[name].end)];
            }
            (_, Parent::VarInit(it)) => {
                let pattern = hir[hir[it].pat];
                return [Some(pattern.pos..pattern.end), None];
            }
            (_, Parent::FnBody(it)) => return [at(hir[it].text_start), None],
            (_, Parent::Stmt(it)) if matches!(hir[it].kind, StmtKind::Return(_)) => {
                let function = tree.function_around(Node::Stmt(it));
                return [function.and_then(|it| at(hir[it].text_start)), None];
            }
            _ => return [None, None],
        };
    }
}

/// What an operator computes with isn't kept.
fn find_operands(hir: &File<'_>) -> Vec<bool> {
    use BinOp::{And, Comma, Nullish, Or};
    let (mut is_operand, mut pending) = (vec![false; hir.exprs.len()], Vec::new());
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
            pending.extend(operands);
        }
        while let Some(operand) = pending.pop().map(|it| hir.skip_type_assertions(it)) {
            is_operand[operand.idx()] = true;
            match hir[operand].kind {
                ExprKind::Binary {
                    op: And | Comma | Nullish | Or,
                    left,
                    right,
                } => pending.extend([left, right]),
                ExprKind::Cond { branches, .. } => {
                    pending.extend([hir.branches(branches).yes, hir.branches(branches).no]);
                }
                _ => {}
            }
        }
    }
    is_operand
}

impl Outline {
    pub fn of<'s>(hir: &File<'s>, bound: &Bound<'s>, links: &Links<'_>) -> Outline {
        let tree = &Tree::new(hir, bound);
        let mut outline = Outline {
            file: Some(links.file),
            is_in_program: links.is_in_program,
            refreshes_timer: tree.refreshes_timers,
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
            outline.add_names_of_types(tree, links);
            outline.add_names_of_calls(tree);
        } else {
            outline.names_of_repeaters = tree.find_names_of_repeaters();
        }
        outline.add_arguments_called_once(tree);
        outline.add_places_in_evaluated_texts(tree);
        outline.sort();
        outline.add_constructions(tree);
        outline.add_names_called(tree, links);
        if links.is_in_program {
            outline.add_binds(tree);
            outline.add_exits(tree);
        }
        outline.add_early_ends(tree);
        outline.add_waits(tree, links);
        outline.add_effects_of_calls(tree);
        outline.add_readings(tree, links);
        outline
    }

    /// Adds what takes all the modules to know.
    pub(super) fn link(outlines: &mut [Option<Outline>], in_parallel: InParallel<'_>) {
        let relays = handovers::collect_relays(outlines);
        let (mut by_program, mut by_any) = (ChangedFields::default(), ChangedFields::default());
        let (mut own_names, mut own_files) = (FxHashSet::default(), FxHashSet::default());
        let (mut typed_fields, mut repeaters) = (FxHashSet::default(), FxHashSet::default());
        let mut names_that_loop = FxHashSet::default();
        let all = || outlines.iter().flatten();
        let elsewhere = Elsewhere {
            refreshes_timer: all().any(|it| it.refreshes_timer),
            program_finds_constructors: all().any(|it| it.finds_constructors && it.is_in_program),
            finds_constructors: all().any(|it| it.finds_constructors),
        };
        let blocking_names: FxHashSet<_> =
            (all().flat_map(|it| &it.waits_by_name).map(|it| it.0)).collect();
        let names_of_scopes: FxHashSet<_> =
            (all().flat_map(|it| &it.names_of_scopes).map(|it| it.1)).collect();
        let names_of_own_scopes: FxHashSet<_> = (all().filter(|it| it.is_in_program))
            .flat_map(|it| it.names_of_scopes.iter().map(|it| it.1))
            .collect();
        let mut misleading_names = FxHashSet::default();
        for outline in outlines.iter_mut().flatten() {
            let names = take(&mut outline.names_of_functions_that_do_not_block).into_iter();
            misleading_names.extend(names.filter(|it| blocking_names.contains(it)));
            repeaters.extend(take(&mut outline.names_of_repeaters));
            names_that_loop.extend(take(&mut outline.names_of_functions_that_loop));
            if outline.is_in_program {
                by_program.add(&outline.changed_fields);
                own_names.extend(take(&mut outline.names_of_functions));
                own_files.extend(outline.file);
                let fields = outline.types_of_fields.iter();
                typed_fields.extend(fields.filter(|it| !it.1.is_empty()).map(|it| it.0));
            }
            by_any.add(&take(&mut outline.changed_fields));
        }
        for outline in outlines.iter_mut().flatten() {
            outline.distrust_callers(&own_names, &repeaters, elsewhere);
        }
        calls::settle(outlines);
        Outline::use_declared_names(outlines, &names_of_scopes);
        let meanings = Meanings::collect(outlines, &own_names);
        for_each_mut(outlines, in_parallel, &|outline| {
            let Some(outline) = outline else {
                return;
            };
            outline.add_waits_by_name(&misleading_names);
            outline.find_calls_that_loop(&names_that_loop);
            outline.forget_loops_that_start_once();
            outline.find_own_calls(&own_names);
            outline.look_up_bound_functions(&own_names, &names_that_loop);
            outline.forget_fields_but(&typed_fields);
            outline.follow_relays(&relays);
            outline.forget_own_calls(&own_files, &own_names);
            outline.look_up_names(&meanings, &names_of_own_scopes);
            match outline.is_in_program {
                true => outline.distrust_fields(&by_program, &own_names),
                false => outline.distrust_fields(&by_any, &names_of_scopes),
            }
        });
    }

    pub fn of_data() -> Outline {
        Outline {
            is_data: true,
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
            has_loop: false,
            runs_loop: false,
            has_try: false,
            may_end_early: false,
            is_in_try_block: false,
            runs_later: false,
            follows_failed_call: false,
            runs_once: false,
            may_run_other_code: false,
            awaits: false,
            calls_unseen_code: false,
            makes_long_call: false,
            only_call: None,
        })
    }

    fn add_class(&mut self, range: Range<u32>, name: u32) {
        self.names_of_classes.push((range.start, name));
        self.add_region(RegionKind::Class, range);
    }

    fn add_functions(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let (hir, file) = (tree.hir, links.file);
        let mut add = |range: Range<u32>, run| {
            let runs_later = matches!(run, Run::Later);
            let (kind, callee) = match run {
                Run::InPlace | Run::Later => (RegionKind::FunctionRunInPlace, None),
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
            let region = self.add_region(kind, range);
            region.runs_later = runs_later;
            region.only_call = callee.map(|callee| {
                let at = last_token(hir, callee);
                let is_new = |it: &ExprId| matches!(tree.kind(*it), ExprKind::New(_));
                let is_direct = tree.call_of(callee).is_some();
                let construction = tree.user_of(callee).1.filter(|it| is_direct && is_new(it));
                Call {
                    callee,
                    is_direct,
                    at,
                    start: construction.map_or(at, |it| hir[it].pos),
                    site: tree
                        .site_of(callee)
                        .unwrap_or_else(|| Site::of_function(at)),
                }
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
        for class in hir.classes.iter().filter(|it| it.extends.is_some()) {
            let has_body = |it: FnId| it.is_some() && !matches!(hir[it].body, FnBody::None);
            let members = &hir.members[class.members.range()];
            if !(members.iter()).any(|it| it.kind == MemberKind::Constructor && has_body(it.func)) {
                let constructor = class_position(class);
                add(constructor..constructor + 1, Run::Unknown);
            }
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
            if links.is_in_program && matches!(tree.kind(uses[0]), ExprKind::Dot { .. }) {
                (self.imported_names).push((last_token(tree.hir, uses[0]), export));
            }
            let calls = tree.as_calls(uses.into_iter());
            let callers = calls.map(|it| it.iter().map(|&it| tree.hir[it].pos).collect());
            self.uses_of_exports.push(UseOfExport { export, callers });
        }
        let imports = (tree.symbols_named_without_expression())
            .filter(|&it| tree.bound.binding_kind(it) == BindingKind::Import);
        let unnamed = links.exports_used_without_name.iter().copied();
        for export in unnamed.chain(imports.filter_map(links.export_behind_import)) {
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
                ExprKind::Class(class) => {
                    let name = tree.name_of_class_expression(expression, class);
                    self.add_class(range.start.min(hir[class].start)..range.end, name);
                }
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
                ExprKind::Binary {
                    op: BinOp::In,
                    left,
                    right,
                } if !matches!(
                    hir[left].kind,
                    ExprKind::String(_) | ExprKind::PrivateIdentifier(_)
                ) =>
                {
                    let object = last_token(hir, right);
                    self.computed_uses.push((object, ComputedUse::Test));
                }
                _ => {}
            }
            if let Some((value, at)) = tree.converted_by(expression)
                && !is_operand[expression.idx()]
            {
                self.add_region(RegionKind::Copy, tree.range(value));
                let value = hir.skip_type_assertions(value);
                let is_operator = matches!(
                    hir[value].kind,
                    ExprKind::Binary { .. } | ExprKind::Unary { .. }
                ) && tree.converted_by(value).is_none();
                (self.conversions).extend((!is_operator || hir[value].pos != at).then_some(at));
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
                let places = places_that_get(tree, expression).into_iter().flatten();
                let places = once(start..start + 1).chain(places);
                self.loads.extend(places.map(|it| (it, load, start)));
            }
        }
    }

    fn add_statements(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        for statement in hir.stmts.iter() {
            let range = statement.start..statement.loc.end;
            match statement.kind {
                StmtKind::Class(class) => self.add_class(range, class_position(&hir[class])),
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
                StmtKind::Try { block, handler, .. } => {
                    self.add_region(RegionKind::TryBlock, hir[block].start..hir[block].loc.end);
                    if handler.is_some() {
                        let clause = hir[block].loc.end..hir[handler].loc.end;
                        self.add_region(RegionKind::Handler, clause);
                    }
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
        let computed = (hir.props.iter()).filter(|it| matches!(it.key, PropKey::Computed(_)));
        self.computed_keys_of_literals = computed.map(|it| it.pos).collect();
        let (bound, mut seen) = (tree.bound, FxHashSet::default());
        for &(call, scope) in bound.runtime.eval_scopes() {
            self.direct_evals.push(hir[call].pos);
            let lists = [scope.symbols, scope.file_symbols, scope.constructor_symbols];
            let symbols = lists.into_iter().flat_map(|it| bound.ids(it));
            for symbol in symbols.filter(|&it| seen.insert(it)) {
                for declaration in bound.symbol(symbol).decls {
                    let name = match *declaration {
                        Decl::Var(name) | Decl::Param(name) => hir[name].pos,
                        Decl::Class(class) => class_position(&hir[class]),
                        _ => continue,
                    };
                    self.seen_by_eval.push((name, hir[call].pos));
                }
                if !matches!(
                    bound.binding_kind(symbol),
                    BindingKind::Const | BindingKind::Import
                ) {
                    let uses = tree.references_to(symbol);
                    (self.assigned_by_eval).extend(uses.map(|it| (hir[it].pos, hir[call].pos)));
                }
            }
        }
    }

    fn add_places_in_evaluated_texts(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        if hir.known_evaluations.is_empty() {
            return;
        }
        let places = &mut self.places_in_evaluated_texts;
        for it in (tree.expressions()).filter(|&it| hir.is_in_known_evaluation(hir[it].pos)) {
            let reported = match tree.kind(it) {
                ExprKind::Call(site) | ExprKind::New(site) | ExprKind::TaggedTemplate(site) => {
                    hir[site].callee
                }
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
                ExprKind::Unary {
                    op: UnOp::Delete,
                    operand,
                } => operand,
                ExprKind::Ident(_) => {
                    places.push((hir[it].end, hir[it].pos));
                    continue;
                }
                _ => continue,
            };
            places.push((end_of_expr(hir, reported), last_token(hir, reported)));
        }
        sort_by_offset(places, |it| it.0);
        places.dedup_by_key(|it| it.0);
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
        let calls = functions.filter_map(|it| it.only_call);
        self.only_calls = (calls.flat_map(|it| [(it.start, it.at), (it.at, it.at)])).collect();
        sort_by_offset(&mut self.only_calls, |it| it.0);
        self.only_calls.dedup();
        sort_by_offset(&mut self.methods, |&it| it);
        sort_by_offset(&mut self.accessors_of_literals, |&it| it);
        sort_by_offset(&mut self.computed_keys_of_literals, |&it| it);
        sort_by_offset(&mut self.names_of_classes, |it| it.0);
        sort_by_offset(&mut self.seen_by_eval, |it| it.0);
        sort_by_offset(&mut self.assigned_by_eval, |it| it.0);
        sort_by_offset(&mut self.direct_evals, |&it| it);
        sort_by_offset(&mut self.conversions, |&it| it);
        sort_by_offset(&mut self.computed_uses, |it| it.0);
        sort_by_offset(&mut self.loads, |it| it.0.start);
    }

    fn nest(&mut self, index: u32) {
        use RegionKind::{Function, FunctionRunPerElement, Loop, LoopEntry, TryBlock};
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
        let is_in_try_block =
            kind == TryBlock || kind != Function && above.is_some_and(|it| it.is_in_try_block);
        let runs_later = self.regions[index as usize].runs_later
            || kind != Function && above.is_some_and(|it| it.runs_later);
        if let (LoopEntry, Some(parent)) = (kind, parent) {
            self.regions[parent as usize].entry_of_loop = range;
        }
        if matches!(kind, Loop | FunctionRunPerElement) {
            let function = function.filter(|_| !runs_later);
            for holder in [function, outer_scope].into_iter().flatten() {
                self.regions[holder as usize].has_loop = true;
            }
        }
        let mut next = outer_scope.filter(|_| kind == TryBlock);
        while let Some(holder) = next.map(|it| &mut self.regions[it as usize])
            && holder.kind == Loop
            && !holder.has_try
        {
            holder.has_try = true;
            next = holder.outer_scope;
        }
        let region = &mut self.regions[index as usize];
        (region.is_in_try_block, region.runs_later) = (is_in_try_block, runs_later);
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

    pub(super) fn has_evaluated_text(&self) -> bool {
        !self.places_in_evaluated_texts.is_empty()
    }

    /// In a string that the program evaluates, the engine reports the end of an expression and not its last token.
    pub(super) fn usual_place(&self, reported_at: u32) -> u32 {
        let places = &self.places_in_evaluated_texts;
        let found = places.binary_search_by_key(&reported_at, |it| it.0);
        found.map_or(reported_at, |it| places[it].1)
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

    pub(super) fn name_of_class_at(&self, offset: u32) -> Option<u32> {
        let start = self.range_of_class_at(offset)?.start;
        let found = (self.names_of_classes).binary_search_by_key(&start, |it| it.0);
        Some(self.names_of_classes[found.ok()?].1)
    }

    pub(super) fn range_of_class_at(&self, offset: u32) -> Option<Range<u32>> {
        Some(
            self.regions[self.class_of(offset)?.0 as usize]
                .range
                .clone(),
        )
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
            (RegionKind::Function, Some(call)) => match call.is_direct {
                true => Runner::OnlyCall { at: call.at },
                false => Runner::OnlyUse { at: call.at },
            },
            _ => Runner::Unknown,
        }
    }

    /// The `at` of its `Runner::OnlyCall`.
    pub(super) fn only_call_at(&self, offset: u32) -> Option<u32> {
        let found = self.only_calls.binary_search_by_key(&offset, |it| it.0);
        Some(self.only_calls[found.ok()?].1)
    }

    pub(super) fn is_in_function_run_in_place(&self, offset: u32) -> bool {
        let mut functions = (self.scopes_around(offset)).filter(|it| it.1 != RegionKind::Loop);
        (functions.next()).is_some_and(|it| it.1 == RegionKind::FunctionRunInPlace)
    }

    fn loop_directly_around(&self, offset: u32) -> Option<u32> {
        let (index, kind) = self.scopes_around(offset).next()?;
        (kind == RegionKind::Loop).then_some(index)
    }

    pub(super) fn is_directly_in_loop(&self, offset: u32) -> bool {
        self.loop_directly_around(offset).is_some()
    }

    pub(super) fn is_evaluated_once(&self, offset: u32) -> bool {
        matches!(self.runner_of(offset), Runner::TopLevel | Runner::RunsOnce)
            && !self.is_directly_in_loop(offset)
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

    /// In the scope around it.
    fn place_next_to(&self, function: &Region) -> u32 {
        let (Range { start, end }, region) =
            (function.range.clone(), |it| &self.regions[it as usize]);
        match (
            function.parent.map(region),
            function.outer_scope.map(region),
        ) {
            (Some(class), _) if class.kind == RegionKind::Class => class.range.end - 1,
            (_, Some(scope)) if scope.range.end <= end => start.saturating_sub(1),
            _ => end,
        }
    }

    /// `offset`, and the calls that each run the code there once.
    fn places_that_run(&self, offset: u32) -> impl Iterator<Item = u32> {
        let places = core::iter::successors(Some(offset), |&at| {
            let region = &self.regions[self.scope_of(at)?.0 as usize];
            match (region.kind, region.only_call) {
                (RegionKind::FunctionRunInPlace, _) => Some(self.place_next_to(region)),
                (RegionKind::Function, Some(call)) if call.is_direct => Some(call.at),
                _ => None,
            }
        });
        places.take(MAX_CALLERS_FOLLOWED)
    }

    fn handler_directly_around(&self, offset: u32) -> Option<&Region> {
        let mut in_scope = self.around(offset).take_while(|it| !it.1.is_scope());
        let (index, _) = in_scope.find(|it| it.1 == RegionKind::Handler)?;
        Some(&self.regions[index as usize])
    }

    pub(super) fn runs_in_handler(&self, offset: u32) -> bool {
        (self.places_that_run(offset)).any(|it| self.handler_directly_around(it).is_some())
    }

    pub(super) fn follows_failed_call(&self, offset: u32) -> bool {
        let places = self.places_that_run(offset);
        (places.filter_map(|it| self.handler_directly_around(it))).any(|it| it.follows_failed_call)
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

    /// At the bracket of `{ [key]: value }`.
    pub(super) fn is_computed_key_of_literal(&self, offset: u32) -> bool {
        (self.computed_keys_of_literals.binary_search(&offset)).is_ok()
    }

    /// `offset` is at the declaration of a variable.
    pub(super) fn eval_that_sees(&self, offset: u32) -> Option<u32> {
        let found = self.seen_by_eval.binary_search_by_key(&offset, |it| it.0);
        Some(self.seen_by_eval[found.ok()?].1)
    }

    /// `offset` is at a use of a variable.
    pub(super) fn eval_that_assigns(&self, offset: u32) -> Option<u32> {
        let found = (self.assigned_by_eval).binary_search_by_key(&offset, |it| it.0);
        Some(self.assigned_by_eval[found.ok()?].1)
    }

    pub(super) fn file(&self) -> Option<FileId> {
        self.file
    }

    /// Where each is written, and what it stands for.
    pub(super) fn imported_names(&self) -> &[(u32, Sym)] {
        &self.imported_names
    }

    /// Where each is written. A class expression may have no symbol.
    pub(super) fn names_of_types(&self) -> impl Iterator<Item = (SymbolId, u32)> {
        let classes = self.names_of_classes.iter();
        (self.names_of_types.iter().copied()).chain(classes.map(|it| (SymbolId::NONE, it.1)))
    }

    /// The name of each, and the `eval`.
    pub(super) fn classes_seen_by_eval(&self) -> impl Iterator<Item = (u32, u32)> {
        let names = self.names_of_classes.iter().map(|it| it.1);
        names.filter_map(|name| Some((name, self.eval_that_sees(name)?)))
    }

    pub(super) fn direct_evals(&self) -> &[u32] {
        &self.direct_evals
    }

    pub(super) fn is_direct_eval(&self, offset: u32) -> bool {
        self.direct_evals.binary_search(&offset).is_ok()
    }

    /// At the key of `object[key]()` and of `delete object[key]`, or at the object of `object[key] = value` and of
    /// `key in object`.
    pub(super) fn computed_use_at(&self, offset: u32) -> Option<ComputedUse> {
        let found = self.computed_uses.binary_search_by_key(&offset, |it| it.0);
        Some(self.computed_uses[found.ok()?].1)
    }

    /// At an `import()` or a `require()`, or at what gets its result. With the start of the load.
    pub(super) fn load_at(&self, offset: u32) -> Option<(Load, u32)> {
        let before = self.loads.partition_point(|it| it.0.start <= offset);
        let (range, load, start) = self.loads[..before].last()?;
        range.contains(&offset).then_some((*load, *start))
    }
}

#[cfg(test)]
mod tests;
