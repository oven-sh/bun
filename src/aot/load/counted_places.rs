//! `bun test --aot --coverage` counts at the places at which `bun test --coverage` counts.

use bun_ast::coverage::{AddCounters, Event};
use bun_code_coverage::{Compiling, PlacesInFile, add_counters};
use bun_sema::fold::{TreeNode, push_children};
use bun_sema::hir::{
    BinOp, CaseId, ExprFlags, ExprId, ExprKind, File, Flags, FnBody, FnId, PatKind, StmtId,
    StmtKind, rare, start_inside_parentheses, start_of,
};
use smallvec::SmallVec;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(crate) enum CountedNode {
    File,
    Statement(StmtId),
    /// An `if` that has no `else` does not run it.
    Skipped(StmtId),
    Case(CaseId),
    Body(FnId),
    Expression(ExprId),
}

pub(crate) struct CountedFile {
    pub description: Vec<u8>,
    pub counters: Vec<(CountedNode, u32)>,
}

impl CountedFile {
    /// `hir` is as it was parsed. What changes it keeps the ids.
    pub(crate) fn new(mut file: Compiling<'_>, hir: &mut File<'_>) -> CountedFile {
        let mut finder = Finder {
            hir,
            places: &file.places,
            is_found: vec![false; file.places.counters() as usize],
            found: Vec::new(),
        };
        finder.run();
        let mut counters = finder.found;
        // The report says that it is not measured.
        if counters.len() != file.places.counters() as usize {
            counters.clear();
            file.places = PlacesInFile::default();
        }
        mark_holders(hir, &counters);
        counters.push((CountedNode::File, file.places.counters()));
        CountedFile {
            description: file.describe(),
            counters,
        }
    }

    /// For the tree that the React Compiler gets.
    pub(crate) fn add_counters(&self) -> Option<AddCounters> {
        (self.counters.len() > 1).then_some(add_counters)
    }

    /// To what the React Compiler has written.
    pub(crate) fn move_counters(&mut self, counters: &[(CountedNode, u32)], hir: &mut File<'_>) {
        // Compiled code does not check it.
        assert!((counters.iter()).all(|it| (it.1 as usize) < self.counters.len()));
        self.counters.retain(|it| match it.0 {
            CountedNode::Body(function) => !hir[function].flags.contains(Flags::REPLACED_BODY),
            _ => true,
        });
        self.counters.extend(counters);
        mark_holders(hir, counters);
    }
}

fn mark_holders(hir: &mut File<'_>, counters: &[(CountedNode, u32)]) {
    hir.rare_syntax |= rare::COUNTED;
    let mut has_counter = vec![false; hir.exprs.len()];
    for it in counters {
        if let CountedNode::Expression(e) = it.0 {
            has_counter[e.idx()] = true;
        }
    }
    let mut parts = Vec::new();
    for e in (0..hir.exprs.len() as u32).map(ExprId) {
        push_children(hir, TreeNode::Expr(e), &mut parts);
        if (parts.drain(..)).any(|it| matches!(it, TreeNode::Expr(it) if has_counter[it.idx()])) {
            hir.expr_flags[e.idx()] |= ExprFlags::HOLDS_COUNTER;
            has_counter[e.idx()] = true;
        }
    }
}

struct Finder<'a, 's> {
    hir: &'a File<'s>,
    places: &'a PlacesInFile,
    is_found: Vec<bool>,
    found: Vec<(CountedNode, u32)>,
}

impl Finder<'_, '_> {
    /// The counter belongs to the outermost code that has one there.
    fn run(&mut self) {
        let hir = self.hir;
        let mut work = Vec::from_iter(hir.ids(hir.body).map(TreeNode::Stmt));
        while let Some(node) = work.pop() {
            let first_part = work.len();
            push_children(hir, node, &mut work);
            match node {
                TreeNode::Stmt(s) => {
                    self.statement(s);
                    if let StmtKind::For { init: head, .. }
                    | StmtKind::ForIn { left: head, .. }
                    | StmtKind::ForOf { left: head, .. } = hir[s].kind
                        && head.is_some()
                    {
                        let head_of_loop = work.swap_remove(first_part);
                        push_children(hir, head_of_loop, &mut work);
                        self.initializers(head);
                    }
                }
                TreeNode::Expr(e) => self.expression(e),
                TreeNode::Function(function) => {
                    self.values(hir[function].params.iter().map(|it| hir[it].default));
                }
                TreeNode::Class(class) => {
                    for member in hir[class].members.iter().map(|it| &hir[it]) {
                        self.values([member.init]);
                        self.body(member.func, member.loc.end);
                    }
                }
                TreeNode::Pattern(pattern) => match hir[pattern].kind {
                    PatKind::Object(all) => self.values(all.iter().map(|it| hir[it].default)),
                    PatKind::Array(all) => self.values(all.iter().map(|it| hir[it].default)),
                    PatKind::Missing | PatKind::Ident(_) => {}
                },
            }
        }
    }

    fn find(&mut self, node: CountedNode, place: u32, event: Event) {
        if let Some(counter) = self.places.counter_at(place, event)
            && !std::mem::replace(&mut self.is_found[counter as usize], true)
        {
            self.found.push((node, counter));
        }
    }

    fn reached(&mut self, node: CountedNode, place: u32) {
        self.find(node, place, Event::Reached);
    }

    fn values(&mut self, all: impl IntoIterator<Item = ExprId>) {
        for e in all.into_iter().filter(|it| it.is_some()) {
            self.reached(CountedNode::Expression(e), start_of(self.hir, e));
        }
    }

    fn initializers(&mut self, s: StmtId) {
        let hir = self.hir;
        if let StmtKind::Var(all) = hir[s].kind {
            self.values(all.iter().map(|it| hir[it].init));
        }
    }

    fn body(&mut self, function: FnId, end: u32) {
        match function.some().map(|it| self.hir[it].body) {
            Some(FnBody::Block(_)) => self.reached(CountedNode::Body(function), end - 1),
            Some(FnBody::Expr(e)) => self.values([e]),
            Some(FnBody::None) | None => {}
        }
    }

    fn statement(&mut self, s: StmtId) {
        let hir = self.hir;
        let (start, end) = (hir[s].start, hir[s].loc.end);
        self.reached(CountedNode::Statement(s), start);
        match hir[s].kind {
            StmtKind::Var(_) => self.initializers(s),
            StmtKind::Fn(function) => self.body(function, end),
            StmtKind::Block(_) => self.reached(CountedNode::Statement(s), end - 1),
            StmtKind::If { yes, .. } => self.find(CountedNode::Skipped(yes), start, Event::Skipped),
            StmtKind::Switch { cases, .. } => {
                let ends = (cases.iter().skip(1).map(|it| hir[it].pos)).chain([end - 1]);
                for (case, end) in cases.iter().zip(ends) {
                    self.reached(CountedNode::Case(case), end);
                }
            }
            StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } => {
                if let StmtKind::Expr(target) = hir[left].kind {
                    self.defaults_in(target);
                }
            }
            _ => {}
        }
    }

    fn expression(&mut self, e: ExprId) {
        let hir = self.hir;
        match hir[e].kind {
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                right,
                ..
            } => {
                self.reached(CountedNode::Expression(e), start_inside_parentheses(hir, e));
                self.values([right]);
            }
            ExprKind::Cond { branches, .. } => {
                self.values([hir.branches(branches).yes, hir.branches(branches).no]);
            }
            ExprKind::Assign { op, target, value } => match op {
                Some(BinOp::And | BinOp::Or | BinOp::Nullish) => self.values([value]),
                Some(_) => {}
                None => self.defaults_in(target),
            },
            ExprKind::Fn(function) => self.body(function, hir[e].end),
            _ => {}
        }
    }

    fn defaults_in(&mut self, target: ExprId) {
        let hir = self.hir;
        let mut elements: SmallVec<[ExprId; 4]> = SmallVec::from_slice(&[target]);
        while let Some(it) = elements.pop() {
            match hir[hir.skip_type_assertions(it)].kind {
                ExprKind::Array(all) => elements.extend(hir.ids(all)),
                ExprKind::Object(all) => elements.extend(all.iter().map(|it| hir[it].value)),
                ExprKind::Spread(rest) => elements.push(rest),
                ExprKind::Assign { value, .. } => self.values([value]),
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use bun_ast::Loader;
    use bun_sema::atom::Interner;
    use bun_sema::session::Session;
    use bun_sema_parser::{CompileParseOptions, JsDocComments, parse_for_compile};

    use super::*;

    fn counters(placed_in: &[u8], compiled: &[u8]) -> Vec<u32> {
        let session = Session::new();
        let options = CompileParseOptions {
            path: b"/a.js",
            script_kind: None,
            experimental_decorators: false,
            every_file_is_a_module: false,
            jsdoc: JsDocComments::Ignored,
            accepts_legacy_octal: false,
            ignores_pure_comments: false,
        };
        let atoms = Interner::new_in(&session);
        let mut hir = parse_for_compile(session.arena(), &options, compiled, &atoms);
        let file = Compiling::new(options.path, (Loader::Js, Default::default()), placed_in);
        let counted = CountedFile::new(file, &mut hir);
        let mut counters = Vec::from_iter(counted.counters.iter().map(|it| it.1));
        counters.sort_unstable();
        counters
    }

    #[test]
    fn a_file_has_all_of_its_counters_or_none() {
        assert_eq!(counters(b"a; b;", b"a; b;"), [0, 1, 2]);
        assert_eq!(counters(b"a; b;", b"a+ b;"), [0]);
    }
}
