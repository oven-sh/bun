//! Finds the places of the counters of a file by its code alone: once to count, and once more to read the counts.

use bun_ast::Loader;
use bun_ast::coverage::{Event, PlacesInFile};
use bun_core::strings;
use bun_sema::atom::{Atom, Intern, known};
use bun_sema::check::spans::{LanguageVariant, skip_trivia, token_end};
use bun_sema::hir::{
    BinOp, CaseId, ClassId, ExprId, ExprKind, FileBuilder, Flags, FnBody, FnId, FnKind, IdList,
    ModifierId, ModifierKind, PatId, PatKind, PropId, PropKey, PropKind, Span, StmtId, StmtKind,
    VarDeclId, end_of_expr, has_body, is_nested_namespace, parentheses_around,
};

use crate::files::Counts;
use crate::hints::{Hint, Hints};
use crate::inline_map::InlineMap;
use crate::positions::Positions;
use crate::report::{Arms, Branch, BranchKind, Counted, Function, KnownTo, Report, Warning};

pub(crate) fn token_after(text: &[u8], end: u32) -> u32 {
    skip_trivia(text, end as usize) as u32
}

pub(crate) fn find_places(hir: &FileBuilder, text: &[u8]) -> PlacesInFile {
    Walk::new(hir, text, None).run().number_places()
}

pub(crate) enum NoReport {
    IsIgnored,
    IsNotMeasured(Warning),
}

/// What the code of a plugin ran in the place of.
pub(crate) struct ReplacedFile<'a> {
    pub(crate) path: &'a [u8],
    pub(crate) loader: Loader,
    pub(crate) text: &'a [u8],
}

/// `counts`: of `text` and of all versions of the file. `None` if it was not loaded.
pub(crate) fn report<'a>(
    hir: &FileBuilder,
    atoms: &dyn Intern,
    text: &'a [u8],
    counts: Option<(&Counts, &[Counts])>,
    replaced: Option<ReplacedFile<'a>>,
) -> Result<Report<'a>, NoReport> {
    let mut positions = Positions::new(text);
    let mut hints = Hints::of(hir, &positions);
    let replaced = replaced.map(|it| {
        let positions = Positions::new(it.text);
        let hints = Hints::of_file(it.loader, &positions);
        (it, hints, positions)
    });
    if hints.ignores_file || replaced.as_ref().is_some_and(|it| it.1.ignores_file) {
        return Err(NoReport::IsIgnored);
    }
    let found = counts.map(|_| Walk::new(hir, text, None).run());
    let starts = found.iter().flat_map(|it| &it.places).map(|it| it.0);
    let (mut map, mut warning) = (None, None);
    if let Some((it, hints_in_file, file)) = replaced {
        match InlineMap::find(hir, &positions, (it.path, it.loader, &file), starts) {
            Ok(found) => {
                hints.take_lines_from(hints_in_file);
                (map, positions) = (Some(found), file);
            }
            Err(why) => warning = why,
        }
    }
    let counts = counts.map(|(it, versions)| it.of_all_alike(versions));
    let counts = found.map(Walk::number_places).zip(counts.as_deref());
    // The thread that loaded it can have run out of stack.
    if (counts.as_ref()).is_some_and(|it| it.0.counters as usize != it.1.len()) {
        return Err(NoReport::IsNotMeasured(Warning::CannotBeParsed));
    }
    let mut report = Report::new(positions);
    report.warnings.extend(warning);
    let reporting = Reporting {
        report: &mut report,
        counts,
        atoms,
        hints: &hints,
        map: map.as_ref(),
    };
    Walk::new(hir, text, Some(reporting)).run();
    if let Some(map) = &map {
        report.move_to_file(map);
    }
    report.finish(&hints);
    Ok(report)
}

struct Reporting<'a, 't> {
    report: &'a mut Report<'t>,
    counts: Option<(PlacesInFile, &'a [u64])>,
    atoms: &'a dyn Intern,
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

/// What a function that has no name of its own is called.
#[derive(Clone, Copy)]
struct Name {
    owner: Atom,
    name: Atom,
}

impl Name {
    const NONE: Name = Name::new(Atom::NONE);

    const fn new(name: Atom) -> Name {
        let owner = Atom::NONE;
        Name { owner, name }
    }
}

enum Work {
    Statements(IdList<StmtId>, At),
    /// With the start of its first label, or its own.
    Statement(StmtId, u32, At),
    Expression(ExprId, At, Name),
    Target(ExprId, At),
    Pattern(PatId, At),
}

struct Walk<'a, 't> {
    hir: &'a FileBuilder,
    text: &'a [u8],
    places: Vec<(u32, Event)>,
    /// The other places. They are reached whenever the code before them is done.
    first_operands: Vec<(u32, Event)>,
    reporting: Option<Reporting<'a, 't>>,
    work: Vec<Work>,
    operands: Vec<(ExprId, u64, At)>,
}

impl<'a, 't> Walk<'a, 't> {
    fn new(hir: &'a FileBuilder, text: &'a [u8], reporting: Option<Reporting<'a, 't>>) -> Self {
        Walk {
            hir,
            text,
            places: Vec::new(),
            first_operands: Vec::new(),
            reporting,
            work: Vec::new(),
            operands: Vec::new(),
        }
    }

    fn run(mut self) -> Self {
        let body = self.body_of_commonjs_wrapper().unwrap_or(self.hir.body);
        self.statements(body, At::default());
        while let Some(work) = self.work.pop() {
            match work {
                Work::Statements(it, at) => self.statements(it, at),
                Work::Statement(it, place, at) => self.statement(it, place, at),
                Work::Expression(it, at, name) => self.expression(it, at, name),
                Work::Target(it, at) => self.target(it, at),
                Work::Pattern(it, at) => self.pattern(it, at),
            }
        }
        self
    }

    fn number_places(self) -> PlacesInFile {
        let all = self.places.into_iter().chain(self.first_operands);
        PlacesInFile::new(self.text.len(), all)
    }

    /// In what the transpiler or the bundler printed.
    fn body_of_commonjs_wrapper(&self) -> Option<IdList<StmtId>> {
        let hir = self.hir;
        let only = hir.ids(hir.body).next().filter(|_| hir.body.len() == 1)?;
        let StmtKind::Expr(e) = hir[only].kind else {
            return None;
        };
        let ExprKind::Fn(wrapper) = hir[e].kind else {
            return None;
        };
        let names = (hir[wrapper].params.iter()).map(|it| self.name_of(hir[it].pat).name);
        let expected = [known::exports, known::require, known::module];
        match hir[wrapper].body {
            FnBody::Block(body) if names.take(expected.len()).eq(expected) => Some(body),
            _ => None,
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
        self.count(place, Event::Reached)
    }

    fn evaluated(&mut self, e: ExprId) -> u64 {
        let parentheses = parentheses_around(self.hir, e).iter();
        self.reached(parentheses.fold(self.start(e), |start, open| start.min(open.1)))
    }

    /// `end`: where the token after `list` starts.
    fn entered(&mut self, list: IdList<StmtId>, end: u32) -> u64 {
        let hir = self.hir;
        let first = (hir.ids(list)).find(|&it| !matches!(hir[it].kind, StmtKind::Directive { .. }));
        self.reached(first.map_or(end, |it| hir[it].start))
    }

    fn entered_body(&mut self, s: StmtId) -> u64 {
        match self.hir[s].kind {
            StmtKind::Block(list) => self.entered(list, self.hir[s].loc.end - 1),
            _ => self.reached(self.hir[s].start),
        }
    }

    fn has_hint(&self, node: u32, hint: Hint) -> bool {
        (self.reporting.as_ref()).is_some_and(|it| it.hints.has(node, hint))
    }

    fn hinted(&self, node: u32, at: At) -> At {
        at.ignored_if(self.has_hint(node, Hint::Next))
    }

    fn is_hinted(&self, e: ExprId) -> bool {
        self.reporting.as_ref().is_some_and(|it| {
            let mut parentheses = parentheses_around(self.hir, e).iter();
            it.hints.has(self.start(e), Hint::Next)
                || parentheses.any(|open| it.hints.has(open.1, Hint::Next))
        })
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

    fn start(&self, e: ExprId) -> u32 {
        match self.hir[e].kind {
            ExprKind::Class(class) => self.hir[class].start,
            _ => self.hir[e].pos,
        }
    }

    fn range(&self, e: ExprId) -> (u32, u32) {
        (self.start(e), self.hir[e].end)
    }

    fn keyword(&self, start: u32) -> (u32, u32) {
        let rest = self.text.get(start as usize..).unwrap_or_default();
        let letters = rest.iter().take_while(|it| it.is_ascii_lowercase());
        (start, start + letters.count() as u32)
    }

    fn walk(&mut self, e: ExprId, at: At) {
        self.walk_named(e, at, Name::NONE);
    }

    fn walk_named(&mut self, e: ExprId, at: At, name: Name) {
        match self.hir.exprs.get(e.idx()).map(|it| it.kind) {
            None
            | Some(
                ExprKind::Ident(_) | ExprKind::This | ExprKind::String(_) | ExprKind::Number(_),
            ) => {}
            Some(_) => self.work.push(Work::Expression(e, at, name)),
        }
    }

    fn walk_all(&mut self, list: IdList<ExprId>, at: At) {
        for e in self.hir.ids(list) {
            self.walk(e, at);
        }
    }

    fn walk_target(&mut self, e: ExprId, at: At) {
        self.work.push(Work::Target(e, at));
    }

    fn walk_pattern(&mut self, pattern: PatId, at: At) {
        match self.hir[pattern].kind {
            PatKind::Ident(_) => {}
            _ => self.work.push(Work::Pattern(pattern, at)),
        }
    }

    fn walk_statement(&mut self, s: StmtId, at: At) {
        if s.is_some() {
            self.work.push(Work::Statement(s, self.hir[s].start, at));
        }
    }

    fn walk_statements(&mut self, list: IdList<StmtId>, at: At) {
        self.work.push(Work::Statements(list, at));
    }

    fn statements(&mut self, list: IdList<StmtId>, at: At) {
        for s in self.hir.ids(list) {
            self.statement(s, self.hir[s].start, at);
        }
    }

    fn statement(&mut self, s: StmtId, place: u32, at: At) {
        let hir = self.hir;
        let range @ (start, end) = (hir[s].start, hir[s].loc.end);
        let at = self.hinted(start, at);
        let known_to = match hir[s].kind {
            _ if hir.is_erased_statement(s) => return,
            StmtKind::Var(all) => {
                return self.variables(all, place, at);
            }
            StmtKind::Fn(it) => {
                let range = (hir[it].text_start, end);
                return self.function(KnownTo::Istanbul, it, range, Name::new(known::default), at);
            }
            StmtKind::Block(list) => return self.walk_statements(list, at),
            StmtKind::Empty | StmtKind::Directive { .. } => return,
            StmtKind::Module(_) if has_only_types(hir, s) => return,
            StmtKind::Module(it) if is_nested_namespace(hir, s) => {
                return self.walk_statements(hir[it].body, at);
            }
            // A name can be that of a type.
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e)
                if !matches!(hir[e].kind, ExprKind::Ident(_)) =>
            {
                KnownTo::Bun
            }
            StmtKind::Class(_) | StmtKind::Enum(_) | StmtKind::Module(_) => KnownTo::Bun,
            kind if kind.may_have_modifiers() => return,
            _ => KnownTo::Istanbul,
        };
        let count = self.reached(place);
        self.add_statement(known_to.order(start), range, count, at);
        match hir[s].kind {
            StmtKind::Class(it) => self.class(it, at, known::default),
            StmtKind::Enum(it) => {
                for it in hir[it].members.iter() {
                    self.walk(hir[it].init, self.hinted(hir[it].pos, at));
                }
            }
            StmtKind::Module(it) => self.walk_statements(hir[it].body, at),
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                self.walk_named(e, at, Name::new(known::default));
            }
            StmtKind::Expr(e) | StmtKind::Return(e) | StmtKind::Throw(e) => self.walk(e, at),
            StmtKind::If { test, yes, no } => self.if_statement(range, test, (yes, no), at),
            StmtKind::For { test, body, .. }
            | StmtKind::While { test, body }
            | StmtKind::DoWhile { body, test }
            | StmtKind::With { object: test, body } => {
                if let StmtKind::For { init, update, .. } = hir[s].kind {
                    match init.some().map(|it| hir[it].kind) {
                        Some(StmtKind::Expr(e)) => self.walk(e, at),
                        Some(StmtKind::Var(all)) => {
                            self.variables(all, place, self.hinted(hir[init].start, at));
                        }
                        _ => {}
                    }
                    self.walk(update, at);
                }
                self.walk(test, at);
                let is_in_with = at.is_in_with || matches!(hir[s].kind, StmtKind::With { .. });
                self.walk_statement(body, At { is_in_with, ..at });
            }
            StmtKind::ForIn { left, expr, body }
            | StmtKind::ForOf {
                left, expr, body, ..
            } => {
                self.walk(expr, at);
                self.walk_statement(body, at);
                match hir[left].kind {
                    StmtKind::Expr(e) => self.walk_target(e, at),
                    StmtKind::Var(all) => {
                        self.variables(all, place, self.hinted(hir[left].start, at));
                    }
                    _ => {}
                }
            }
            StmtKind::Switch { expr, cases } => {
                self.walk(expr, at);
                self.cases(range, cases, at);
            }
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } => {
                self.walk_statement(block, at);
                if handler.is_some() {
                    let keyword = token_after(self.text, hir[block].loc.end);
                    self.catch_clause(keyword, param, handler, at);
                }
                if finalizer.is_some() {
                    let after_keyword = self.keyword(hir[finalizer].start).1;
                    let at = self.hinted(token_after(self.text, after_keyword), at);
                    self.walk_statement(finalizer, at);
                }
            }
            StmtKind::Labeled { body, .. } => self.work.push(Work::Statement(body, place, at)),
            _ => {}
        }
    }

    fn variables(&mut self, all: Span<VarDeclId>, place: u32, at: At) {
        let hir = self.hir;
        let mut start = (!at.is_in_with).then_some(place);
        for it in all.iter().map(|it| hir[it]) {
            let owner = hir[it.pat].pos;
            let (at, start) = (self.hinted(owner, at), start.take());
            if it.init.is_some() {
                let order = KnownTo::Istanbul.order(owner);
                let count = match start {
                    Some(start) => self.reached(start),
                    None => self.evaluated(it.init),
                };
                self.add_statement(order, self.range(it.init), count, at);
                self.walk_named(it.init, at, self.name_of(it.pat));
            }
            self.walk_pattern(it.pat, at);
        }
    }

    fn if_statement(
        &mut self,
        range @ (start, end): (u32, u32),
        test: ExprId,
        (yes, no): (StmtId, StmtId),
        at: At,
    ) {
        let hir = self.hir;
        let at_arm = |hint, arm: StmtId| {
            (at.ignored_if(self.has_hint(start, hint)))
                .ignored_if(arm.is_some() && self.has_hint(hir[arm].start, Hint::Next))
        };
        let (at_yes, mut at_no) = (at_arm(Hint::If, yes), at_arm(Hint::Else, no));
        self.walk_statement(yes, at_yes);
        self.walk_statement(no, at_no);
        let taken = self.entered_body(yes);
        let (not_taken, mut other) = match no.is_some() {
            true => (self.entered_body(no), (hir[no].start, end)),
            false => (self.count(start, Event::Skipped), (start, start)),
        };
        let mut branch = self.branch(BranchKind::If, range, at);
        let at_yes = self.on_line((hir[yes].start, hir[yes].loc.end), range, at_yes);
        add_arm(&mut branch, range, taken, at_yes);
        // Istanbul merges branches whose first arms have one range, and its HTML report throws if there is none.
        if let Some(branch) = branch.as_mut().filter(|it| it.arms.is_empty()) {
            at_no = self.on_line(other, range, at_no);
            let last_keyword = match no.is_some() {
                true => token_after(self.text, hir[yes].loc.end),
                false => start,
            };
            (branch.kind, other) = (BranchKind::Else, self.keyword(last_keyword));
        }
        add_arm(&mut branch, other, not_taken, at_no);
        self.add(branch);
        self.walk(test, at);
    }

    fn cases(&mut self, range: (u32, u32), cases: Span<CaseId>, at: At) {
        let hir = self.hir;
        let mut branch = self.branch(BranchKind::Switch, range, at);
        let ends = (cases.iter().skip(1).map(|it| hir[it].pos)).chain([range.1 - 1]);
        for (case, end) in cases.iter().map(|it| hir[it]).zip(ends) {
            let at = self.hinted(case.pos, at);
            let count = self.entered(case.body, end);
            add_arm(&mut branch, (case.pos, case.end), count, at);
            self.walk(case.test, at);
            self.walk_statements(case.body, at);
        }
        self.add(branch);
    }

    fn catch_clause(&mut self, keyword: u32, param: VarDeclId, handler: StmtId, at: At) {
        let (hir, brace) = (self.hir, self.hir[handler].start);
        let mut at = self.hinted(keyword, self.hinted(brace, at));
        match hir[handler].kind {
            StmtKind::Block(list) if kept_statements(hir, list).next().is_none() => {
                at = self.hinted(token_after(self.text, brace + 1), at);
                let count = self.entered_body(handler);
                self.add_only_arm(BranchKind::Catch, [self.keyword(keyword); 2], count, at);
            }
            _ => self.walk_statement(handler, at),
        }
        if param.is_some() {
            self.walk_pattern(hir[param].pat, at);
        }
    }

    fn name_of(&self, pattern: PatId) -> Name {
        match self.hir[pattern].kind {
            PatKind::Ident(name) => Name::new(name),
            _ => Name::NONE,
        }
    }

    fn name_of_target(&self, target: ExprId) -> Name {
        let (mut object, name) = match self.hir[target].kind {
            ExprKind::Ident(name) => return Name::new(name),
            ExprKind::Dot { obj, name, .. } => (obj, name),
            _ => return Name::NONE,
        };
        if let ExprKind::Dot {
            obj,
            name: known::prototype,
            ..
        } = self.hir[object].kind
        {
            object = obj;
        }
        match self.hir[object].kind {
            ExprKind::Ident(owner) if owner != known::exports => Name { owner, name },
            _ => Name::new(name),
        }
    }

    fn default_value(&mut self, start: u32, value: ExprId, at: At, name: Name) {
        let (count, used) = (self.evaluated(value), at.ignored_if(self.is_hinted(value)));
        let range = (start, end_of_expr(self.hir, value));
        let mut branch = self.branch(BranchKind::DefaultArg, range, at);
        add_arm(&mut branch, self.range(value), count, used);
        self.add(branch);
        self.walk_named(value, used, name);
    }

    fn binding(&mut self, pattern: PatId, default: ExprId, at: At) {
        let start = self.hir[pattern].pos;
        let at = self.hinted(start, at);
        self.walk_pattern(pattern, at);
        if default.is_some() {
            self.default_value(start, default, at, self.name_of(pattern));
        }
    }

    fn pattern(&mut self, pattern: PatId, at: At) {
        let hir = self.hir;
        match hir[pattern].kind {
            PatKind::Object(all) => {
                for it in all.iter().map(|it| hir[it]) {
                    let at = self.hinted(it.pos, at);
                    self.computed_key(it.key, at);
                    self.binding(it.value, it.default, at);
                }
            }
            PatKind::Array(all) => {
                for it in all.iter().map(|it| hir[it]) {
                    self.binding(it.pat, it.default, at);
                }
            }
            PatKind::Missing | PatKind::Ident(_) => {}
        }
    }

    fn target(&mut self, e: ExprId, at: At) {
        let hir = self.hir;
        match hir[e].kind {
            ExprKind::Array(all) => {
                for it in hir.ids(all) {
                    self.element_of_target(it, at);
                }
            }
            ExprKind::Object(all) => {
                for it in all.iter().map(|it| hir[it]) {
                    let at = self.hinted(it.start, at);
                    self.computed_key(it.key, at);
                    self.element_of_target(it.value, at);
                }
            }
            _ => self.walk(e, at),
        }
    }

    fn element_of_target(&mut self, e: ExprId, at: At) {
        match self.hir[e].kind {
            ExprKind::Assign {
                op: None,
                target,
                value,
            } => {
                let at = self.hinted(self.hir[e].pos, at);
                self.walk_target(target, at);
                self.default_value(self.hir[e].pos, value, at, self.name_of_target(target));
            }
            ExprKind::Spread(it) => self.walk_target(it, at),
            _ => self.walk_target(e, at),
        }
    }

    fn computed_key(&mut self, key: PropKey, at: At) -> Atom {
        if let PropKey::Computed(e) = key {
            self.walk(e, at);
        }
        key.name().unwrap_or(Atom::NONE)
    }

    fn decorators(&mut self, modifiers: Span<ModifierId>, at: At) {
        for it in modifiers.iter() {
            if let ModifierKind::Decorator(e) = self.hir[it].kind {
                self.walk(e, at);
            }
        }
    }

    fn function(
        &mut self,
        known_to: KnownTo,
        id: FnId,
        (start, end): (u32, u32),
        name: Name,
        outside: At,
    ) {
        let hir = self.hir;
        let function = &hir[id];
        let at = self.hinted(function.text_start, outside);
        let (body, count) = match function.body {
            FnBody::None => return,
            FnBody::Block(list) if function.kind == FnKind::StaticBlock => {
                return self.walk_statements(list, at);
            }
            FnBody::Block(list) => {
                let Ok(found) = hir.body_starts.binary_search_by_key(&id, |it| it.0) else {
                    return;
                };
                let brace = hir.body_starts[found].1;
                self.walk_statements(list, self.hinted(brace, at));
                ((brace, end), self.entered(list, end - 1))
            }
            FnBody::Expr(e) => {
                let (order, count) = (KnownTo::Istanbul.order(self.start(e)), self.evaluated(e));
                self.add_statement(order, self.range(e), count, at);
                self.walk(e, at);
                (self.range(e), count)
            }
        };
        for id in function.params.iter() {
            let it = &hir[id];
            self.decorators(hir.param_modifiers(id), at);
            self.binding(it.pat, it.default, self.hinted(it.pos, at));
        }
        let Some(&Reporting { atoms, .. }) = self.reporting.as_ref() else {
            return;
        };
        let (name, declaration) = match function.kind {
            FnKind::Decl | FnKind::Expr if function.name.is_some() => {
                let end = token_end(
                    self.text,
                    function.name_pos as usize,
                    LanguageVariant::Standard,
                ) as u32;
                (
                    atoms.bytes(function.name).to_vec(),
                    (function.name_pos, end),
                )
            }
            kind => (
                spell(kind, name, atoms),
                (function.text_start, function.text_start + 1),
            ),
        };
        let whole = (function.text_start, end);
        let at = self.on_line(declaration, whole, self.on_line(whole, whole, at));
        if let Some(report) = self.report_for(at) {
            report.functions.push(Function {
                order: known_to.order(start),
                name,
                declaration,
                body: Counted {
                    start: body.0,
                    end: body.1,
                    count,
                },
            });
        }
    }

    fn class(&mut self, id: ClassId, at: At, name: Atom) {
        let hir = self.hir;
        let class = &hir[id];
        let at = self.hinted(class.text_start, at);
        let owner = if class.name.is_some() {
            class.name
        } else {
            name
        };
        self.decorators(class.modifiers, at);
        self.walk(class.extends, at);
        for it in class.members.iter().map(|it| &hir[it]) {
            let is_signature = it.func.is_some() && !has_body(&hir[it.func]);
            if is_signature || it.flags.intersects(Flags::AMBIENT | Flags::ABSTRACT) {
                continue;
            }
            let at = self.hinted(it.start, at);
            self.decorators(it.modifiers, at);
            let name = self.computed_key(it.key, at);
            let name = Name { owner, name };
            let known_to = match it.func.is_some() {
                true if matches!(it.key, PropKey::Private(_)) => KnownTo::Bun,
                false if it.flags.contains(Flags::ACCESSOR) => KnownTo::Bun,
                _ => KnownTo::Istanbul,
            };
            if it.func.is_some() {
                self.function(known_to, it.func, (it.start, it.loc.end), name, at);
            } else if it.init.is_some() {
                let count = self.evaluated(it.init);
                self.add_statement(known_to.order(it.start), self.range(it.init), count, at);
                self.walk_named(it.init, at, name);
            }
        }
    }

    fn properties(&mut self, all: Span<PropId>, at: At, owner: Atom) {
        let hir = self.hir;
        for it in all.iter().map(|it| &hir[it]) {
            let at = self.hinted(it.start, at);
            match (it.kind, it.value.some().map(|it| hir[it].kind)) {
                (
                    PropKind::Method | PropKind::Getter | PropKind::Setter,
                    Some(ExprKind::Fn(id)),
                ) => {
                    let name = self.computed_key(it.key, at);
                    let range = (it.start, hir[it.value].end);
                    self.function(KnownTo::Istanbul, id, range, Name { owner, name }, at);
                }
                _ => {
                    let name = self.computed_key(it.key, at);
                    self.walk_named(it.value, at, Name { owner, name });
                }
            }
        }
    }

    fn logical(&mut self, e: ExprId, at: At) {
        let mut branch = self.branch(BranchKind::BinaryExpr, self.range(e), at);
        let count = self.reached(self.start(e));
        self.first_operands.extend(self.places.pop());
        self.operands.push((e, count, at));
        while let Some((it, count, at)) = self.operands.pop() {
            let Some((left, right)) = self.as_logical(it) else {
                add_arm(&mut branch, self.range(it), count, at);
                self.walk(it, at);
                continue;
            };
            let operands = [(right, self.evaluated(right)), (left, count)]
                .map(|(it, count)| (it, count, at.ignored_if(self.is_hinted(it))));
            self.operands.extend(operands);
        }
        self.add(branch);
    }

    fn as_logical(&self, e: ExprId) -> Option<(ExprId, ExprId)> {
        match self.hir[e].kind {
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                left,
                right,
            } => Some((left, right)),
            _ => None,
        }
    }

    fn conditional(&mut self, e: ExprId, test: ExprId, arms: [ExprId; 2], at: At) {
        let mut branch = self.branch(BranchKind::CondExpr, self.range(e), at);
        for it in arms {
            let at = at.ignored_if(self.is_hinted(it));
            add_arm(&mut branch, self.range(it), self.evaluated(it), at);
            self.walk(it, at);
        }
        self.add(branch);
        self.walk(test, at);
    }

    fn assignment(&mut self, e: ExprId, op: Option<BinOp>, target: ExprId, value: ExprId, at: At) {
        self.walk_target(target, at);
        if let Some(BinOp::And | BinOp::Or | BinOp::Nullish) = op {
            let (count, at) = (self.evaluated(value), at.ignored_if(self.is_hinted(value)));
            let ranges = [self.range(e), self.range(value)];
            self.add_only_arm(BranchKind::LogicalAssignment, ranges, count, at);
        }
        self.walk_named(value, at, self.name_of_target(target));
    }

    fn expression(&mut self, e: ExprId, at: At, name: Name) {
        let hir = self.hir;
        let at = at.ignored_if(self.is_hinted(e));
        match hir[e].kind {
            ExprKind::Binary { .. } if self.as_logical(e).is_some() => self.logical(e, at),
            ExprKind::Binary { left, right, .. }
            | ExprKind::Index {
                obj: left,
                index: right,
                ..
            } => {
                self.walk(left, at);
                self.walk(right, at);
            }
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                self.conditional(e, test, [branches.yes, branches.no], at);
            }
            ExprKind::Assign { op, target, value } => self.assignment(e, op, target, value, at),
            ExprKind::Call(it) | ExprKind::New(it) | ExprKind::TaggedTemplate(it) => {
                self.walk(hir[it].callee, at);
                self.walk_all(hir[it].args, at);
            }
            ExprKind::Fn(it) => self.function(KnownTo::Istanbul, it, self.range(e), name, at),
            ExprKind::Class(it) => self.class(it, at, name.name),
            _ if let Some(operand) = hir.type_assertion_operand(e) => {
                self.walk_named(operand, at, name);
            }
            ExprKind::Object(all) => self.properties(all, at, name.name),
            ExprKind::Jsx(it) => {
                self.properties(hir[it].attrs, at, Atom::NONE);
                self.walk_all(hir[it].children, at);
            }
            ExprKind::Array(all)
            | ExprKind::Template { exprs: all }
            | ExprKind::ImportCall { args: all, .. } => self.walk_all(all, at),
            ExprKind::Dot { obj: it, .. }
            | ExprKind::Unary { operand: it, .. }
            | ExprKind::Spread(it)
            | ExprKind::Await(it)
            | ExprKind::Yield { value: it, .. } => self.walk(it, at),
            _ => {}
        }
    }
}

fn kept_statements(hir: &FileBuilder, list: IdList<StmtId>) -> impl Iterator<Item = StmtId> {
    (hir.ids(list))
        .filter(|&s| !matches!(hir[s].kind, StmtKind::Empty) && !hir.is_erased_statement(s))
}

/// The transpiler makes an object of the `a` of such a `namespace a.b`. TypeScript does not.
fn has_only_types(hir: &FileBuilder, namespace: StmtId) -> bool {
    let mut pending = vec![namespace];
    while let Some(StmtKind::Module(it)) = pending.last().map(|&s| hir[s].kind) {
        pending.pop();
        let kept = (hir.ids(hir[it].body)).filter(|&s| hir.is_kept_in_namespace(s));
        pending.extend(kept.filter(|_| !hir[it].is_erased));
    }
    pending.is_empty()
}

fn add_arm(branch: &mut Option<Branch>, (start, end): (u32, u32), count: u64, at: At) {
    if let Some(branch) = branch.as_mut().filter(|_| !at.is_ignored) {
        branch.arms.push(Counted { start, end, count });
    }
}

fn spell(kind: FnKind, Name { owner, name }: Name, atoms: &dyn Intern) -> Vec<u8> {
    let prefix: &[u8] = match kind {
        _ if name.is_none() => return Vec::new(),
        FnKind::Getter => b"get ",
        FnKind::Setter => b"set ",
        _ => b"",
    };
    let dot: &[u8] = if owner.is_some() { b"." } else { b"" };
    let spelled = [prefix, atoms.bytes(owner), dot, atoms.bytes(name)].concat();
    let ends_field_of_lcov =
        |it: &char| it.is_control() || matches!(it, ',' | '\u{2028}' | '\u{2029}');
    let characters = strings::wtf8_codepoints(&spelled)
        .map(|it| char::from_u32(it.1).filter(|it| !ends_field_of_lcov(it)));
    String::from_iter(characters.map(|it| it.unwrap_or('_'))).into_bytes()
}
