//! Finds the places of the counters of a file by its code alone: once to count, and once more to read the counts.

use bun_alloc::AstVec;
use bun_ast::b::B;
use bun_ast::coverage::{Event, MAX_COUNTERS, NO_BRACES, Span};
use bun_ast::g::PropertyKind;
use bun_ast::{
    AssignTarget, Binding, Case, Catch, E, Expr, ExprData, G, Loc, LocRef, OpCode, S, Stmt,
    StmtData, StmtNodeList, StmtOrExpr, StoreRef, StoreSlice, flags,
};
use bun_collections::VecExt;
use bun_core::fmt::FormatDouble;
use bun_core::strings;
use bun_sema::check::spans::{LanguageVariant, token_end};

use crate::Syntax;
use crate::files::Counts;
use crate::hints::{Hint, Hints};
use crate::inline_map::InlineMap;
use crate::places::PlacesInFile;
use crate::positions::Positions;
use crate::report::{Arms, Branch, BranchKind, Counted, Function, KnownTo, Report, Warning};
use crate::tree::{Tokens, Tree, offset};

pub(crate) fn find_places(tree: &Tree<'_>) -> PlacesInFile {
    Walk::new(tree, None).run().number_places()
}

pub(crate) fn add_counters(tree: &Tree<'_>) -> Option<u32> {
    let sites = Some(Vec::new());
    let walk = Walk::new(tree, None);
    let walk = Walk { sites, ..walk }.run();
    let places = Some(walk.number_places()).filter(|it| it.counters() <= MAX_COUNTERS)?;
    // What is in parentheses comes later.
    for site in walk.sites?.into_iter().rev() {
        site.add_counters(tree, &places);
    }
    Some(places.counters())
}

/// Where counters go in the tree.
enum Site {
    Value(StoreRef<Expr>, u32),
    /// A statement that is a part of another.
    Body(StoreRef<Stmt>, u32),
    Else(StoreRef<S::If>, u32),
    List(StoreRef<StmtNodeList>),
    EndOfList(StoreRef<StmtNodeList>, u32),
    StaticBlock(StoreRef<G::ClassStaticBlock>),
}

fn is_code(s: &Stmt) -> bool {
    !matches!(s.data, StmtData::SComment(_) | StmtData::SDirective(_))
}

impl Site {
    fn add_counters(self, tree: &Tree<'_>, places: &PlacesInFile) -> Option<()> {
        let arena = tree.arena;
        let reached = |place| places.counter_at(place, Event::Reached);
        let without_braces = |stmts: &[Stmt], loc| {
            let block = S::Block {
                stmts: arena.alloc_slice_copy(stmts).into(),
                close_brace_loc: NO_BRACES,
            };
            Stmt::alloc(block, loc)
        };
        let with_counters = |list: &[Stmt], last: Option<u32>| {
            let mut stmts = Vec::with_capacity(2 * list.len() + 1);
            for s in list {
                let place = is_code(s).then(|| tree.tokens_of_item(s.loc).start);
                stmts.extend(place.and_then(reached).map(Stmt::count));
                stmts.push(*s);
            }
            stmts.extend(last.map(Stmt::count));
            arena.alloc_slice_copy(&stmts)
        };
        match self {
            Site::Value(mut e, place) => {
                let (op, left, right) = (OpCode::BinComma, Expr::count(reached(place)?), *e);
                *e = Expr::init(E::Binary { op, left, right }, right.loc);
            }
            Site::Body(mut s, place) => {
                *s = without_braces(&[Stmt::count(reached(place)?), *s], s.loc);
            }
            Site::Else(mut s, place) => {
                let count = Stmt::count(places.counter_at(place, Event::Skipped)?);
                s.no = Some(without_braces(&[count], Loc::EMPTY));
            }
            Site::List(mut list) => *list = with_counters(&list, None).into(),
            Site::EndOfList(mut list, place) => *list = with_counters(&list, reached(place)).into(),
            Site::StaticBlock(mut block) => {
                block.stmts = AstVec::from_slice(with_counters(&block.stmts, None));
            }
        }
        Some(())
    }
}

pub(crate) enum NoReport {
    IsIgnored,
    IsNotMeasured(Warning),
}

/// What the code of a plugin ran in the place of.
pub(crate) struct ReplacedFile<'a> {
    pub(crate) path: &'a [u8],
    pub(crate) syntax: Syntax,
    pub(crate) text: &'a [u8],
}

/// `counts`: of `text` and of all versions of the file. `None` if it was not loaded.
pub(crate) fn report<'a>(
    tree: &Tree<'_>,
    text: &'a [u8],
    counts: Option<(&Counts, &[Counts])>,
    replaced: Option<ReplacedFile<'a>>,
) -> Result<Report<'a>, NoReport> {
    let mut positions = Positions::new(text);
    let mut hints = Hints::of(tree, &positions);
    let replaced = replaced.map(|it| {
        let positions = Positions::new(it.text);
        let hints = Hints::of_file(it.syntax, &positions);
        (it, hints, positions)
    });
    if hints.ignores_file || replaced.as_ref().is_some_and(|it| it.1.ignores_file) {
        return Err(NoReport::IsIgnored);
    }
    let found = counts.map(|_| Walk::new(tree, None).run());
    let starts = found.iter().flat_map(|it| &it.places).map(|it| it.0);
    let (mut map, mut warning) = (None, None);
    if let Some((it, hints_in_file, file)) = replaced {
        match InlineMap::find(tree, &positions, (it.path, it.syntax, &file), starts) {
            Ok(found) => {
                hints.take_lines_from(hints_in_file);
                (map, positions) = (Some(found), file);
            }
            Err(why) => warning = why,
        }
    }
    let counts = counts.map(|(it, versions)| it.of_all_alike(versions));
    let counts = found.map(|it| it.number_places()).zip(counts.as_deref());
    // It has too many, or the thread that loaded it as it is written ran out of stack.
    if (counts.as_ref()).is_some_and(|it| it.0.counters() as usize != it.1.len()) {
        return Err(NoReport::IsNotMeasured(Warning::CannotBeParsed));
    }
    let mut report = Report::new(positions);
    report.warnings.extend(warning);
    let reporting = Reporting {
        report: &mut report,
        counts,
        hints: &hints,
        map: map.as_ref(),
    };
    Walk::new(tree, Some(reporting)).run();
    if let Some(map) = &map {
        report.move_to_file(map);
    }
    report.finish(&hints);
    Ok(report)
}

struct Reporting<'a, 't> {
    report: &'a mut Report<'t>,
    counts: Option<(PlacesInFile, &'a [u64])>,
    hints: &'a Hints,
    map: Option<&'a InlineMap>,
}

#[derive(Clone, Copy, Default)]
struct At {
    is_ignored: bool,
    /// The name that `var` assigns to is looked up in the object first, which can run code.
    is_in_with: bool,
}

impl At {
    fn ignored_if(self, is_ignored: bool) -> At {
        let is_ignored = is_ignored || self.is_ignored;
        At { is_ignored, ..self }
    }
}

type Word<'a> = Option<&'a [u8]>;

/// What a function that has no name of its own is called.
#[derive(Clone, Copy)]
struct Name<'a> {
    owner: Word<'a>,
    name: Word<'a>,
}

impl<'a> Name<'a> {
    const NONE: Name<'a> = Name::new(None);
    const DEFAULT: Name<'a> = Name::new(Some(b"default"));

    const fn new(name: Word<'a>) -> Name<'a> {
        Name { owner: None, name }
    }
}

struct Head<'a> {
    order: u64,
    /// After decorators and modifiers other than `async`.
    start: u32,
    args: StoreSlice<G::Arg>,
    kind: PropertyKind,
    name: Result<LocRef, Name<'a>>,
}

enum Work<'a> {
    Statements(StmtNodeList, At),
    /// With the start of its first label, or its own.
    Statement(Stmt, Tokens, u32, At),
    Expression(StoreRef<Expr>, At, Name<'a>),
    Target(StoreRef<Expr>, At),
    Pattern(Binding, At),
}

struct Walk<'a, 't> {
    tree: &'a Tree<'a>,
    places: Vec<(u32, Event)>,
    /// The other places. They are reached whenever the code before them is done.
    first_operands: Vec<(u32, Event)>,
    /// A bit for each byte.
    are_reached: Vec<u64>,
    sites: Option<Vec<Site>>,
    reporting: Option<Reporting<'a, 't>>,
    work: Vec<Work<'a>>,
    operands: Vec<(StoreRef<Expr>, Tokens, u64, At)>,
}

impl<'a, 't> Walk<'a, 't> {
    fn new(tree: &'a Tree<'a>, reporting: Option<Reporting<'a, 't>>) -> Self {
        Walk {
            tree,
            places: Vec::new(),
            first_operands: Vec::new(),
            are_reached: vec![0; tree.text.len() / 64 + 1],
            sites: None,
            reporting,
            work: Vec::new(),
            operands: Vec::new(),
        }
    }

    fn run(mut self) -> Self {
        let mut body = (self.body_of_commonjs_wrapper()).unwrap_or(self.tree.stmts);
        self.walk_statements(&mut body, At::default());
        while let Some(work) = self.work.pop() {
            match work {
                Work::Statements(it, at) => self.statements(it, at),
                Work::Statement(it, tokens, place, at) => self.statement(it, tokens, place, at),
                Work::Expression(mut it, at, name) => self.expression(&mut it, at, name),
                Work::Target(mut it, at) => self.target(&mut it, at),
                Work::Pattern(it, at) => self.pattern(it, at),
            }
        }
        self
    }

    fn number_places(&self) -> PlacesInFile {
        let all = self.places.iter().chain(&self.first_operands);
        PlacesInFile::new(self.tree.text.len(), all.copied())
    }

    /// In what the transpiler or the bundler printed.
    fn body_of_commonjs_wrapper(&self) -> Option<StoreRef<StmtNodeList>> {
        let all = self.tree.stmts.iter();
        let mut all = all.filter(|it| !matches!(it.data, StmtData::SComment(_)));
        let only = all.next().filter(|_| all.next().is_none())?;
        let (args, body) = match only.data.s_expr()?.value.data {
            ExprData::EFunction(mut it) => {
                (it.func.args, StoreRef::from_bump(&mut it.func.body.stmts))
            }
            ExprData::EArrow(mut it) if !it.prefer_expr => {
                (it.args, StoreRef::from_bump(&mut it.body.stmts))
            }
            _ => return None,
        };
        let names = args.iter().map(|it| match it.binding.data {
            B::BIdentifier(it) => self.tree.name_of(it.r#ref),
            _ => b"",
        });
        let expected: [&[u8]; 3] = [b"exports", b"require", b"module"];
        names.take(expected.len()).eq(expected).then_some(body)
    }

    fn add_site(&mut self, site: Site) {
        if let Some(sites) = &mut self.sites {
            sites.push(site);
        }
    }

    fn count(&mut self, place: u32, event: Event) -> u64 {
        let Some(reporting) = &self.reporting else {
            self.places.push((place, event));
            return 0;
        };
        let counts = reporting.counts.as_ref();
        let count = counts.and_then(|it| it.1.get(it.0.counter_at(place, event)? as usize));
        count.copied().unwrap_or(0)
    }

    fn reached(&mut self, place: u32) -> u64 {
        self.are_reached[place as usize / 64] |= 1 << (place % 64);
        self.count(place, Event::Reached)
    }

    /// The counter belongs to the outermost code that has one there.
    fn evaluated_from(&mut self, place: u32, e: &mut Expr) -> u64 {
        if self.are_reached[place as usize / 64] >> (place % 64) & 1 == 0 {
            self.add_site(Site::Value(StoreRef::from_bump(e), place));
        }
        self.reached(place)
    }

    fn evaluated(&mut self, e: &mut Expr) -> u64 {
        self.evaluated_from(self.tree.tokens_of(e).start, e)
    }

    /// `loc`: of its brace or its `case`.
    fn entered(&mut self, list: &mut StmtNodeList, loc: Loc) -> u64 {
        if let Some(first) = list.iter().find(|it| is_code(it)) {
            return self.reached(self.tree.tokens_of_item(first.loc).start);
        }
        let end = self.tree.tokens_of_list(loc).next;
        self.add_site(Site::EndOfList(StoreRef::from_bump(list), end));
        self.reached(end)
    }

    fn entered_body(&mut self, s: &mut Stmt, tokens: Tokens, at: At) -> u64 {
        self.walk_body_with(tokens, s, at);
        match s.data {
            StmtData::SBlock(mut it) => self.entered(&mut it.stmts, s.loc),
            _ => self.reached(tokens.start),
        }
    }

    fn has_hint(&self, node: u32, hint: Hint) -> bool {
        (self.reporting.as_ref()).is_some_and(|it| it.hints.has(node, hint))
    }

    fn has_hints(&self) -> bool {
        (self.reporting.as_ref()).is_some_and(|it| it.hints.ignores_nodes())
    }

    fn hinted(&self, node: u32, at: At) -> At {
        at.ignored_if(self.has_hint(node, Hint::Next))
    }

    fn hinted_at(&self, node: impl FnOnce(&Tree<'a>) -> u32, at: At) -> At {
        at.ignored_if(self.has_hints() && self.has_hint(node(self.tree), Hint::Next))
    }

    fn at_arm_with(&self, tokens: Tokens, e: &Expr, at: At) -> At {
        let is_hinted = |it: Tokens| self.has_hint(it.start, Hint::Next);
        at.ignored_if(self.has_hints() && self.tree.layers(e, tokens).any(is_hinted))
    }

    fn at_arm(&self, e: &Expr, at: At) -> At {
        self.at_arm_with(self.for_report(|it| it.tokens_of(e)), e, at)
    }

    fn is_hinted(&self, e: &Expr) -> bool {
        self.has_hints() && (self.tree.starts(e)).any(|it| self.has_hint(it, Hint::Next))
    }

    /// `at`, for what `Report::finish` cannot leave out by its start.
    fn on_line(&self, part: (u32, u32), whole: (u32, u32), at: At) -> At {
        let reporting = (self.reporting.as_ref()).filter(|it| it.hints.ignores_lines());
        at.ignored_if(reporting.is_some_and(|it| {
            let in_file = match it.map {
                Some(map) => map.in_file(part).or_else(|| map.in_file(whole)),
                None => Some(part),
            };
            in_file.is_some_and(|part| it.hints.ignores_line_at(part.0))
        }))
    }

    fn report_for(&mut self, at: At) -> Option<&mut Report<'t>> {
        (self.reporting.as_mut().filter(|_| !at.is_ignored)).map(|it| &mut *it.report)
    }

    fn add_statement(&mut self, order: u64, (start, end): (u32, u32), count: u64, at: At) {
        if let Some(report) = self.report_for(at) {
            (report.statements).push((order, Counted { start, end, count }));
        }
    }

    fn branch(&mut self, kind: BranchKind, decision: (u32, u32), at: At) -> Option<Branch> {
        let known_to = match kind {
            BranchKind::Catch | BranchKind::LogicalAssignment => KnownTo::Bun,
            _ => KnownTo::Istanbul,
        };
        self.report_for(at).map(|_| Branch {
            order: known_to.order(decision.0),
            kind,
            decision,
            arms: Arms::new(),
        })
    }

    fn add(&mut self, branch: Option<Branch>) {
        if let Some(reporting) = &mut self.reporting {
            reporting.report.branches.extend(branch);
        }
    }

    /// Code of which Istanbul does not say whether it ran.
    fn add_only_arm(
        &mut self,
        kind: BranchKind,
        [decision, arm]: [(u32, u32); 2],
        count: u64,
        at: At,
    ) {
        let mut branch = self.branch(kind, decision, at);
        add_arm(&mut branch, arm, count, at);
        self.add(branch);
    }

    fn for_report<T: Default>(&self, find: impl FnOnce(&'a Tree<'a>) -> T) -> T {
        (self.reporting.as_ref()).map_or_else(T::default, |_| find(self.tree))
    }

    fn range(&self, e: &Expr) -> (u32, u32) {
        self.for_report(|tree| tree.range_without_parentheses(e, tree.tokens_of(e)))
    }

    fn range_up_to(&self, start: u32, last: &Expr) -> (u32, u32) {
        self.for_report(|tree| (start, tree.range(tree.tokens_of(last)).1))
    }

    fn keyword(&self, start: u32) -> (u32, u32) {
        let rest = self.tree.text.get(start as usize..).unwrap_or_default();
        let letters = rest.iter().take_while(|it| it.is_ascii_lowercase());
        (start, start + letters.count() as u32)
    }

    fn walk(&mut self, e: &mut Expr, at: At) {
        self.walk_named(e, at, Name::NONE);
    }

    fn walk_named(&mut self, e: &mut Expr, at: At, name: Name<'a>) {
        match e.data {
            ExprData::EIdentifier(_)
            | ExprData::EThis(_)
            | ExprData::EString(_)
            | ExprData::ENumber(_)
            | ExprData::EMissing(_) => {}
            _ => (self.work).push(Work::Expression(StoreRef::from_bump(e), at, name)),
        }
    }

    fn walk_all<'e>(&mut self, all: impl IntoIterator<Item = &'e mut Expr>, at: At) {
        for e in all {
            self.walk(e, at);
        }
    }

    fn walk_target(&mut self, e: &mut Expr, at: At) {
        self.work.push(Work::Target(StoreRef::from_bump(e), at));
    }

    fn walk_pattern(&mut self, pattern: Binding, at: At) {
        match pattern.data {
            B::BIdentifier(_) => {}
            _ => self.work.push(Work::Pattern(pattern, at)),
        }
    }

    fn walk_body_with(&mut self, tokens: Tokens, s: &mut Stmt, at: At) {
        (self.work).push(Work::Statement(*s, tokens, tokens.start, at));
        self.add_site(Site::Body(StoreRef::from_bump(s), tokens.start));
    }

    fn walk_body(&mut self, s: &mut Stmt, at: At) {
        self.walk_body_with(self.tree.tokens_of_item(s.loc), s, at);
    }

    fn walk_statements(&mut self, list: &mut StmtNodeList, at: At) {
        self.work.push(Work::Statements(*list, at));
        self.add_site(Site::List(StoreRef::from_bump(list)));
    }

    fn statements(&mut self, list: StmtNodeList, at: At) {
        for &s in list.iter() {
            let tokens = self.tree.tokens_of_item(s.loc);
            self.statement(s, tokens, tokens.start, at);
        }
    }

    fn statement(&mut self, s: Stmt, tokens: Tokens, place: u32, at: At) {
        let start = tokens.start;
        let mut at = self.hinted(start, at);
        let is_name = |it: Expr| it.data.e_identifier().is_some() && !self.tree.has_type(&it, 0);
        let known_to = match s.data {
            StmtData::SLocal(it) if it.origin.is_ts_import_equals() => return,
            StmtData::SLocal(it) => return self.variables(it, place, at),
            StmtData::SFunction(mut it) => {
                if !it.func.flags.contains(flags::Function::IsExport) {
                    at = self.labels_of_function(s.loc, place, at);
                }
                return self.function_at(s.loc, &mut it.func, Name::DEFAULT, at);
            }
            StmtData::SBlock(mut it) => return self.walk_statements(&mut it.stmts, at),
            StmtData::SNamespace(it) if has_only_types(it) => return,
            StmtData::SExportDefault(it) if let StmtOrExpr::Stmt(it) = it.value => {
                return self.statement(it, tokens, place, at);
            }
            // A name can be that of a type.
            StmtData::SExportDefault(it) if is_name(it.value.to_expr()) => return,
            StmtData::SExportEquals(it) if is_name(it.value) => return,
            StmtData::SExportDefault(_)
            | StmtData::SExportEquals(_)
            | StmtData::SClass(_)
            | StmtData::SEnum(_)
            | StmtData::SNamespace(_) => KnownTo::Bun,
            StmtData::SComment(_)
            | StmtData::SDirective(_)
            | StmtData::SEmpty(_)
            | StmtData::SExportClause(_)
            | StmtData::SExportFrom(_)
            | StmtData::SExportStar(_)
            | StmtData::SImport(_)
            | StmtData::SLazyExport(_)
            | StmtData::STypeScript(_) => return,
            StmtData::SBreak(_)
            | StmtData::SContinue(_)
            | StmtData::SDebugger(_)
            | StmtData::SDoWhile(_)
            | StmtData::SExpr(_)
            | StmtData::SFor(_)
            | StmtData::SForIn(_)
            | StmtData::SForOf(_)
            | StmtData::SIf(_)
            | StmtData::SLabel(_)
            | StmtData::SReturn(_)
            | StmtData::SSwitch(_)
            | StmtData::SThrow(_)
            | StmtData::STry(_)
            | StmtData::SWhile(_)
            | StmtData::SWith(_) => KnownTo::Istanbul,
        };
        let (count, range) = (self.reached(place), self.for_report(|it| it.range(tokens)));
        self.add_statement(known_to.order(start), range, count, at);
        match s.data {
            StmtData::SClass(mut it) => self.class(&mut it.class, at, Name::DEFAULT.name),
            StmtData::SEnum(it) => {
                for it in it.values.slice_mut() {
                    let at = self.hinted(offset(it.loc), at);
                    self.walk_all(&mut it.value, at);
                }
            }
            StmtData::SNamespace(mut it) => {
                // `namespace a.b`
                while let [only] = *it.stmts
                    && let StmtData::SNamespace(nested) = only.data
                    && self.tree.text[only.loc.i()] == b'.'
                {
                    (it, at) = (nested, self.hinted(offset(nested.name.loc), at));
                }
                self.walk_statements(&mut it.stmts, at);
            }
            StmtData::SExportDefault(mut it) => {
                if let StmtOrExpr::Expr(e) = &mut it.value {
                    self.walk_named(e, at, Name::DEFAULT);
                }
            }
            StmtData::SExportEquals(mut it) => self.walk_named(&mut it.value, at, Name::DEFAULT),
            StmtData::SExpr(mut it) => self.walk(&mut it.value, at),
            StmtData::SReturn(mut it) => self.walk_all(&mut it.value, at),
            StmtData::SThrow(mut it) => self.walk(&mut it.value, at),
            StmtData::SIf(it) => self.if_statement(it, tokens, range, at),
            StmtData::SFor(mut it) => {
                if let Some(init) = it.init {
                    self.start_of_loop(init, Walk::walk, place, at);
                }
                self.walk_all(&mut it.update, at);
                self.walk_all(&mut it.test, at);
                self.walk_body(&mut it.body, at);
            }
            StmtData::SWhile(mut it) => {
                self.walk(&mut it.test, at);
                self.walk_body(&mut it.body, at);
            }
            StmtData::SDoWhile(mut it) => {
                self.walk(&mut it.test, at);
                self.walk_body(&mut it.body, at);
            }
            StmtData::SWith(mut it) => {
                let is_in_with = true;
                self.walk(&mut it.value, at);
                self.walk_body(&mut it.body, At { is_in_with, ..at });
            }
            StmtData::SForIn(mut it) => {
                self.walk(&mut it.value, at);
                self.walk_body(&mut it.body, at);
                self.start_of_loop(it.init, Walk::walk_target, place, at);
            }
            StmtData::SForOf(mut it) => {
                self.walk(&mut it.value, at);
                self.walk_body(&mut it.body, at);
                self.start_of_loop(it.init, Walk::walk_target, place, at);
            }
            StmtData::SSwitch(mut it) => {
                self.walk(&mut it.test, at);
                self.cases(range, it.cases, at);
            }
            StmtData::STry(mut it) => {
                let at_block = self.hinted(offset(it.body_loc), at);
                self.walk_statements(&mut it.body, at_block);
                if let Some(it) = &mut it.catch {
                    self.catch_clause(it, at);
                }
                if let Some(it) = &mut it.finally {
                    let at = self.hinted(offset(it.loc), self.hinted(offset(it.body_loc), at));
                    self.walk_statements(&mut it.stmts, at);
                }
            }
            StmtData::SLabel(it) => {
                let tokens = self.tree.tokens_of_item(it.stmt.loc);
                self.work.push(Work::Statement(it.stmt, tokens, place, at));
            }
            _ => {}
        }
    }

    fn labels_of_function(&mut self, loc: Loc, place: u32, mut at: At) -> At {
        for &[Span { start, next, .. }, _] in self.tree.labels_and_function(loc).array_windows() {
            at = self.hinted(start, at);
            let range = self.for_report(|it| it.range(Tokens { start, next }));
            let count = self.reached(place);
            self.add_statement(KnownTo::Istanbul.order(start), range, count, at);
        }
        at
    }

    fn start_of_loop(&mut self, s: Stmt, walk: fn(&mut Self, &mut Expr, At), place: u32, at: At) {
        match s.data {
            StmtData::SExpr(mut it) => walk(self, &mut it.value, at),
            StmtData::SLocal(it) => self.variables(it, place, self.hinted(offset(s.loc), at)),
            _ => {}
        }
    }

    fn variables(&mut self, mut all: StoreRef<S::Local>, place: u32, at: At) {
        let mut start = (!at.is_in_with).then_some(place);
        for it in &mut all.decls {
            let owner = offset(it.binding.loc);
            let (at, start) = (self.hinted(owner, at), start.take());
            if let Some(value) = &mut it.value {
                let order = KnownTo::Istanbul.order(owner);
                let count = match start {
                    Some(start) => self.reached(start),
                    None => self.evaluated(value),
                };
                self.add_statement(order, self.range(value), count, at);
                self.walk_named(value, at, self.name_of(it.binding));
            }
            self.walk_pattern(it.binding, at);
        }
    }

    fn if_statement(
        &mut self,
        mut it: StoreRef<S::If>,
        Tokens { start, next }: Tokens,
        range: (u32, u32),
        at: At,
    ) {
        let at_arm = |hint, arm: Option<Tokens>| {
            (at.ignored_if(self.has_hint(start, hint)))
                .ignored_if(arm.is_some_and(|it| self.has_hint(it.start, Hint::Next)))
        };
        let yes = self.tree.tokens_of_item(it.yes.loc);
        // `else if` is parsed with the first `if`.
        let no = it.no.map(|it| Tokens {
            next,
            ..self.tree.tokens_of_item(it.loc)
        });
        let (at_yes, mut at_no) = (at_arm(Hint::If, Some(yes)), at_arm(Hint::Else, no));
        let keyword = it.else_loc.to_nullable().map(offset);
        let taken = self.entered_body(&mut it.yes, yes, at_yes);
        let (not_taken, mut other) = match it.no.as_mut().zip(no) {
            Some((it, no)) => (self.entered_body(it, no, at_no), (no.start, range.1)),
            None => {
                self.add_site(Site::Else(it, start));
                (self.count(start, Event::Skipped), (start, start))
            }
        };
        let mut branch = self.branch(BranchKind::If, range, at);
        let at_yes = self.on_line(self.for_report(|it| it.range(yes)), range, at_yes);
        add_arm(&mut branch, range, taken, at_yes);
        // Istanbul merges branches whose first arms have one range, and its HTML report throws if there is none.
        if let Some(branch) = branch.as_mut().filter(|it| it.arms.is_empty()) {
            at_no = self.on_line(other, range, at_no);
            (branch.kind, other) = (BranchKind::Else, self.keyword(keyword.unwrap_or(start)));
        }
        add_arm(&mut branch, other, not_taken, at_no);
        self.add(branch);
        self.walk(&mut it.test, at);
    }

    fn cases(&mut self, range: (u32, u32), cases: StoreSlice<Case>, at: At) {
        let mut branch = self.branch(BranchKind::Switch, range, at);
        for case in cases.slice_mut() {
            let at = self.hinted(offset(case.loc), at);
            let count = self.entered(&mut case.body, case.loc);
            let range = self.for_report(|it| it.range(it.tokens_of_list(case.loc)));
            add_arm(&mut branch, range, count, at);
            self.walk_all(&mut case.value, at);
            self.walk_statements(&mut case.body, at);
        }
        self.add(branch);
    }

    fn catch_clause(&mut self, it: &mut Catch, at: At) {
        let keyword = offset(it.loc);
        let mut at = self.hinted(keyword, self.hinted(offset(it.body_loc), at));
        if it.body.iter().any(is_code) {
            self.walk_statements(&mut it.body, at);
        } else {
            at = self.hinted_at(|tree| tree.tokens_of_list(it.body_loc).start, at);
            let count = self.entered(&mut it.body, it.body_loc);
            self.add_only_arm(BranchKind::Catch, [self.keyword(keyword); 2], count, at);
        }
        if let Some(pattern) = it.binding {
            self.walk_pattern(pattern, at);
        }
    }

    fn name_of(&self, pattern: Binding) -> Name<'a> {
        match pattern.data {
            B::BIdentifier(it) => Name::new(self.for_report(|tree| Some(tree.name_of(it.r#ref)))),
            _ => Name::NONE,
        }
    }

    fn name_of_target(&self, target: &Expr) -> Name<'a> {
        let tree = self.tree;
        let (mut object, name) = match target.data {
            ExprData::EIdentifier(it) => return Name::new(Some(tree.name_of(it.ref_))),
            ExprData::EDot(it) => (it.target, Some(it.name.slice())),
            ExprData::EIndex(it) => (it.target, self.name_of_key(&it.index)),
            _ => return Name::NONE,
        };
        if let Some(it) = object.data.e_dot().filter(|it| it.name == b"prototype") {
            object = it.target;
        }
        let owner = object.data.e_identifier().map(|it| tree.name_of(it.ref_));
        let owner = owner.filter(|it| it != b"exports");
        Name { owner, name }
    }

    fn default_value(&mut self, start: u32, value: &mut Expr, at: At, name: Name<'a>) {
        let (count, used) = (self.evaluated(value), self.at_arm(value, at));
        let mut branch = self.branch(BranchKind::DefaultArg, self.range_up_to(start, value), at);
        add_arm(&mut branch, self.range(value), count, used);
        self.add(branch);
        self.walk_named(value, used, name);
    }

    fn binding(&mut self, pattern: Binding, default: &mut Option<Expr>, at: At) {
        let start = offset(pattern.loc);
        let at = self.hinted(start, at);
        self.walk_pattern(pattern, at);
        if let Some(default) = default {
            self.default_value(start, default, at, self.name_of(pattern));
        }
    }

    fn pattern(&mut self, pattern: Binding, at: At) {
        match pattern.data {
            B::BObject(it) => {
                let all = it.properties.slice_mut().iter_mut();
                for it in all.filter(|it| !it.key.is_missing()) {
                    let at = self.hinted_at(|tree| start_of_property(tree, &it.key), at);
                    self.walk(&mut it.key, at);
                    self.binding(it.value, &mut it.default_value, at);
                }
            }
            B::BArray(it) => {
                for it in it.items.slice_mut() {
                    self.binding(it.binding, &mut it.default_value, at);
                }
            }
            B::BMissing(_) | B::BIdentifier(_) => {}
        }
    }

    fn target(&mut self, e: &mut Expr, at: At) {
        match e.data {
            ExprData::EArray(mut it) => {
                for it in &mut it.items {
                    self.element_of_target(it, at);
                }
            }
            ExprData::EObject(mut it) => {
                for it in &mut it.properties {
                    let Some(value) = &mut it.value else {
                        continue;
                    };
                    let first = it.key.unwrap_or(*value);
                    let at = self.hinted_at(|tree| start_of_property(tree, &first), at);
                    self.walk_all(&mut it.key, at);
                    self.element_of_target(value, at);
                    if let Some(default) = &mut it.initializer {
                        let name = self.name_of_target(value);
                        self.default_value(offset(value.loc), default, at, name);
                    }
                }
            }
            _ => self.walk(e, at),
        }
    }

    fn element_of_target(&mut self, e: &mut Expr, at: At) {
        match e.data {
            ExprData::EBinary(mut it) if it.op == OpCode::BinAssign => {
                let (start, name) = (self.tree.start(e), self.name_of_target(&it.left));
                let at = self.hinted(start, at);
                self.walk_target(&mut it.left, at);
                self.default_value(start, &mut it.right, at, name);
            }
            ExprData::ESpread(mut it) => self.walk_target(&mut it.value, at),
            _ => self.walk_target(e, at),
        }
    }

    fn key(&mut self, key: &mut Option<Expr>, at: At) -> Word<'a> {
        self.walk_all(&mut *key, at);
        self.name_of_key(key.as_ref()?)
    }

    fn name_of_key(&self, key: &Expr) -> Word<'a> {
        let arena = self.tree.arena;
        self.for_report(|tree| match key.data {
            ExprData::EString(it) => Some(it.string(arena)),
            ExprData::EPrivateIdentifier(it) => Some(tree.name_of(it.ref_)),
            ExprData::ENumber(it) => {
                Some(&*arena.alloc_slice_copy(FormatDouble::dtoa(&mut [0; 124], it.value())))
            }
            _ => None,
        })
    }

    fn block_of_function(&mut self, body: &mut G::FnBody, at: At) -> Counted {
        let start = offset(body.loc);
        self.walk_statements(&mut body.stmts, self.hinted(start, at));
        Counted {
            start,
            end: self.for_report(|it| it.tokens_of_list(body.loc).next + 1),
            count: self.entered(&mut body.stmts, body.loc),
        }
    }

    fn function_at(&mut self, loc: Loc, it: &mut G::Fn, name: Name<'a>, at: At) {
        let head = &Head {
            order: KnownTo::Istanbul.order(offset(loc)),
            start: offset(loc),
            args: it.args,
            kind: PropertyKind::Normal,
            name: it.name.ok_or(name),
        };
        self.function_with_block(head, &mut it.body, at);
    }

    fn function_with_block(&mut self, head: &Head<'a>, body: &mut G::FnBody, at: At) {
        let at = self.hinted(head.start, at);
        let body = self.block_of_function(body, at);
        self.function(head, body.end, body, at);
    }

    fn arrow(&mut self, loc: Loc, it: &mut E::Arrow, name: Name<'a>, at: At) {
        let head = &Head {
            order: KnownTo::Istanbul.order(offset(loc)),
            start: offset(loc),
            args: it.args,
            kind: PropertyKind::Normal,
            name: Err(name),
        };
        if it.prefer_expr
            && let [only] = *it.body.stmts
            && let StmtData::SReturn(mut only) = only.data
            && let Some(e) = &mut only.value
        {
            let (range @ (start, end), count) = (self.range(e), self.evaluated(e));
            self.add_statement(KnownTo::Istanbul.order(start), range, count, at);
            self.walk(e, at);
            let body = Counted { start, end, count };
            return self.function(head, self.range_up_to(start, e).1, body, at);
        }
        self.function_with_block(head, &mut it.body, at);
    }

    fn method(&mut self, order: u64, it: &G::Property, name: Name<'a>, at: At) -> Option<()> {
        let is_method = it.flags.contains(flags::Property::IsMethod);
        let (key, mut value) = (it.key?, it.value.filter(|_| is_method)?.data.e_function()?);
        let start = self.for_report(|tree| {
            let (mut start, is) = (tree.tokens_of(&key).start, value.func.flags);
            for (is_written, token) in [
                (it.flags.contains(flags::Property::IsComputed), "["),
                (is.contains(flags::Function::IsGenerator), "*"),
                (it.kind != PropertyKind::Normal, "get"),
            ] {
                if is_written {
                    start = tree.token_before(start, token);
                }
            }
            if is.contains(flags::Function::IsAsync) {
                start = tree.token_before(start, "async");
                // `async public a() {}`
                while start > 0 && !tree.text[start as usize..].starts_with(b"async") {
                    start = tree.token_before(start, "c");
                }
            }
            start
        });
        let head = &Head {
            order,
            start,
            args: value.func.args,
            kind: it.kind,
            name: Err(name),
        };
        self.function_with_block(head, &mut value.func.body, at);
        Some(())
    }

    fn function(&mut self, head: &Head<'a>, end: u32, body: Counted, at: At) {
        for it in head.args.slice_mut() {
            self.walk_all(it.ts_decorators.slice_mut(), at);
            if it.default.is_some() || !matches!(it.binding.data, B::BIdentifier(_)) {
                let first = (it.ts_decorators.first()).map_or(it.binding.loc, |it| it.loc);
                let at = self.hinted_at(|it| it.start_of_element(offset(first)), at);
                self.binding(it.binding, &mut it.default, at);
            }
        }
        if self.reporting.is_none() {
            return;
        }
        let (name, declaration) = match head.name {
            Ok(LocRef { loc, ref_ }) => {
                let end = token_end(self.tree.text, loc.i(), LanguageVariant::Standard);
                (self.tree.name_of(ref_).to_vec(), (offset(loc), end as u32))
            }
            Err(name) => (spell(head.kind, name), (head.start, head.start + 1)),
        };
        let whole = (head.start, end);
        let at = self.on_line(declaration, whole, self.on_line(whole, whole, at));
        if let Some(report) = self.report_for(at) {
            report.functions.push(Function {
                order: head.order,
                name,
                declaration,
                body,
            });
        }
    }

    fn class(&mut self, class: &mut G::Class, at: At, name: Word<'a>) {
        let at = self.hinted(offset(class.class_keyword.loc), at);
        let owner = (class.class_name.map(|it| self.tree.name_of(it.ref_))).or(name);
        self.walk_all(class.ts_decorators.slice_mut(), at);
        self.walk_all(&mut class.extends, at);
        for it in class.properties.slice_mut() {
            if matches!(it.kind, PropertyKind::Declare | PropertyKind::Abstract) {
                continue;
            }
            let start = self.for_report(|tree| tree.tokens_of_item(it.loc_in_class()).start);
            let at = self.hinted(start, at);
            if let Some(mut block) = it.class_static_block {
                self.add_site(Site::StaticBlock(block));
                (self.work).push(Work::Statements(StoreSlice::new_mut(&mut block.stmts), at));
                continue;
            }
            self.walk_all(it.ts_decorators.slice_mut(), at);
            let name = self.key(&mut it.key, at);
            let name = Name { owner, name };
            let known_to = match it.key.map(|it| it.data) {
                Some(ExprData::EPrivateIdentifier(_)) if it.value.is_some() => KnownTo::Bun,
                _ if it.kind == PropertyKind::AutoAccessor => KnownTo::Bun,
                _ => KnownTo::Istanbul,
            };
            self.method(known_to.order(start), it, name, at);
            if let Some(value) = &mut it.initializer {
                let count = self.evaluated(value);
                self.add_statement(known_to.order(start), self.range(value), count, at);
                self.walk_named(value, at, name);
            }
        }
    }

    fn properties(&mut self, all: &mut [G::Property], at: At, owner: Word<'a>) {
        for it in all {
            let Some(first) = it.key.or(it.value) else {
                continue;
            };
            let at = self.hinted_at(|tree| start_of_property(tree, &first), at);
            let name = self.key(&mut it.key, at);
            let name = Name { owner, name };
            if it.flags.contains(flags::Property::IsMethod) {
                let start = self.for_report(|tree| start_of_property(tree, &first));
                self.method(KnownTo::Istanbul.order(start), it, name, at);
            } else if let Some(value) = &mut it.value {
                self.walk_named(value, at, name);
            }
        }
    }

    fn attributes(&mut self, all: &mut [G::Property], at: At) {
        for it in all {
            let name = Name::new(self.key(&mut it.key, at));
            let Some(value) = &mut it.value else {
                continue;
            };
            let start = |tree: &Tree<'_>| match it.key.filter(|it| it.loc.start < value.loc.start) {
                Some(key) => offset(key.loc),
                None => tree.token_before(start_of_property(tree, value), "{"),
            };
            let at = self.hinted_at(start, at);
            self.walk_named(value, at, name);
        }
    }

    fn logical(&mut self, e: &mut Expr, last: &Expr, at: At) {
        let start = self.tree.start(e);
        let mut branch = self.branch(BranchKind::BinaryExpr, self.range_up_to(start, last), at);
        let count = self.evaluated_from(start, e);
        self.first_operands.extend(self.places.pop());
        (self.operands).push((StoreRef::from_bump(e), Tokens { start, next: 0 }, count, at));
        while let Some((mut e, tokens, count, at)) = self.operands.pop() {
            let logical = as_logical(&e).filter(|_| !self.tree.has_type(&e, tokens.start));
            let Some(mut it) = logical else {
                let range = self.for_report(|it| it.range_without_parentheses(&e, tokens));
                add_arm(&mut branch, range, count, at);
                self.walk(&mut e, at);
                continue;
            };
            let right = self.tree.tokens_of(&it.right);
            let left = Tokens {
                start: self.tree.start(&e),
                next: self.for_report(|it| it.token_before(right.start, "&&")),
            };
            let count_of_right = self.evaluated_from(right.start, &mut it.right);
            let operands = [
                (StoreRef::from_bump(&mut it.right), right, count_of_right),
                (StoreRef::from_bump(&mut it.left), left, count),
            ]
            .map(|(it, tokens, count)| (it, tokens, count, self.at_arm_with(tokens, &it, at)));
            self.operands.extend(operands);
        }
        self.add(branch);
    }

    fn conditional(&mut self, e: &Expr, it: &mut E::If, at: At) {
        let range = self.range_up_to(self.for_report(|it| it.start(e)), &it.no);
        let mut branch = self.branch(BranchKind::CondExpr, range, at);
        for it in [&mut it.yes, &mut it.no] {
            let at = self.at_arm(it, at);
            add_arm(&mut branch, self.range(it), self.evaluated(it), at);
            self.walk(it, at);
        }
        self.add(branch);
        self.walk(&mut it.test, at);
    }

    fn assignment(&mut self, e: &Expr, it: &mut E::Binary, at: At) {
        let E::Binary { op, left, right } = it;
        self.walk_target(left, at);
        if let OpCode::BinLogicalAndAssign
        | OpCode::BinLogicalOrAssign
        | OpCode::BinNullishCoalescingAssign = op
        {
            let (count, at) = (self.evaluated(right), self.at_arm(right, at));
            let ranges = [
                self.range_up_to(self.tree.start(e), right),
                self.range(right),
            ];
            self.add_only_arm(BranchKind::LogicalAssignment, ranges, count, at);
        }
        self.walk_named(right, at, self.name_of_target(left));
    }

    fn expression(&mut self, e: &mut Expr, at: At, name: Name<'a>) {
        let at = at.ignored_if(self.is_hinted(e));
        match e.data {
            ExprData::EBinary(it) if as_logical(e).is_some() => self.logical(e, &{ it.right }, at),
            ExprData::EBinary(mut it) if it.op.binary_assign_target() != AssignTarget::None => {
                self.assignment(e, &mut it, at);
            }
            ExprData::EBinary(mut it) => {
                self.walk(&mut it.left, at);
                self.walk(&mut it.right, at);
            }
            ExprData::EIndex(mut it) => {
                self.walk(&mut it.target, at);
                self.walk(&mut it.index, at);
            }
            ExprData::EIf(mut it) => self.conditional(e, &mut it, at),
            ExprData::ECall(mut it) => {
                self.walk(&mut it.target, at);
                self.walk_all(&mut it.args, at);
            }
            ExprData::ENew(mut it) => {
                self.walk(&mut it.target, at);
                self.walk_all(&mut it.args, at);
            }
            ExprData::ETemplate(mut it) => {
                self.walk_all(it.tag.as_mut().map(|it| &mut it.expr), at);
                self.walk_all(it.parts.slice_mut().iter_mut().map(|it| &mut it.value), at);
            }
            ExprData::EFunction(mut it) => self.function_at(e.loc, &mut it.func, name, at),
            ExprData::EArrow(mut it) => self.arrow(e.loc, &mut it, name, at),
            ExprData::EClass(mut it) => self.class(&mut it, at, name.name),
            ExprData::EObject(mut it) => self.properties(&mut it.properties, at, name.name),
            ExprData::EJsxElement(mut it) => {
                self.attributes(&mut it.properties, at);
                self.walk_all(&mut it.children, at);
            }
            ExprData::EArray(mut it) => self.walk_all(&mut it.items, at),
            ExprData::EImport(mut it) => {
                self.walk(&mut it.expr, at);
                self.walk(&mut it.options, at);
            }
            ExprData::EDot(mut it) => self.walk(&mut it.target, at),
            ExprData::EUnary(mut it) => self.walk(&mut it.value, at),
            ExprData::ESpread(mut it) => self.walk(&mut it.value, at),
            ExprData::EAwait(mut it) => self.walk(&mut it.value, at),
            ExprData::EYield(mut it) => self.walk_all(&mut it.value, at),
            ExprData::ERegExp(_)
            | ExprData::EIdentifier(_)
            | ExprData::EPrivateIdentifier(_)
            | ExprData::EBoolean(_)
            | ExprData::ENumber(_)
            | ExprData::EBigInt(_)
            | ExprData::EString(_)
            | ExprData::EMissing(_)
            | ExprData::EThis(_)
            | ExprData::ESuper(_)
            | ExprData::ENull(_)
            | ExprData::EUndefined(_)
            | ExprData::ENewTarget(_)
            | ExprData::EImportMeta(_)
            | ExprData::EJsxText(_)
            | ExprData::EObjectJSON(_)
            | ExprData::EArrayJSON(_)
            | ExprData::EImportIdentifier(_)
            | ExprData::ECommonjsExportIdentifier(_)
            | ExprData::EBranchBoolean(_)
            | ExprData::ERequireString(_)
            | ExprData::ERequireResolveString(_)
            | ExprData::ERequireCallTarget
            | ExprData::ERequireResolveCallTarget
            | ExprData::EImportMetaMain(_)
            | ExprData::ERequireMain
            | ExprData::ESpecial(_)
            | ExprData::EInlinedEnum(_)
            | ExprData::ENameOfSymbol(_) => {}
        }
    }
}

/// `first`: its key, or what is spread.
fn start_of_property(tree: &Tree<'_>, first: &Expr) -> u32 {
    tree.start_of_element(tree.tokens_of(first).start)
}

fn as_logical(e: &Expr) -> Option<StoreRef<E::Binary>> {
    e.data.e_binary().filter(|it| {
        matches!(
            it.op,
            OpCode::BinLogicalAnd | OpCode::BinLogicalOr | OpCode::BinNullishCoalescing
        )
    })
}

/// The transpiler makes an object of the `a` of such a `namespace a.b`. TypeScript does not.
fn has_only_types(namespace: StoreRef<S::Namespace>) -> bool {
    let mut pending = vec![namespace];
    while let Some(it) = pending.pop() {
        if it.stmts.is_empty() {
            return false;
        }
        for s in it.stmts.iter() {
            match s.data {
                StmtData::SNamespace(it) => pending.push(it),
                StmtData::SLocal(it) if it.origin.is_ts_import_equals() && !it.is_export => {}
                StmtData::STypeScript(_) | StmtData::SComment(_) => {}
                _ => return false,
            }
        }
    }
    true
}

fn add_arm(branch: &mut Option<Branch>, (start, end): (u32, u32), count: u64, at: At) {
    if let Some(branch) = branch.as_mut().filter(|_| !at.is_ignored) {
        branch.arms.push(Counted { start, end, count });
    }
}

fn spell(kind: PropertyKind, Name { owner, name }: Name<'_>) -> Vec<u8> {
    let Some(name) = name else {
        return Vec::new();
    };
    let prefix: &[u8] = match kind {
        PropertyKind::Get => b"get ",
        PropertyKind::Set => b"set ",
        _ => b"",
    };
    let dot: &[u8] = if owner.is_some() { b"." } else { b"" };
    let spelled = [prefix, owner.unwrap_or_default(), dot, name].concat();
    let ends_field_of_lcov =
        |it: &char| it.is_control() || matches!(it, ',' | '\u{2028}' | '\u{2029}');
    let characters = strings::wtf8_codepoints(&spelled)
        .map(|it| char::from_u32(it.1).filter(|it| !ends_field_of_lcov(it)));
    String::from_iter(characters.map(|it| it.unwrap_or('_'))).into_bytes()
}
