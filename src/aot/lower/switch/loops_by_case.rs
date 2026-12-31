use bun_sema::bind::{Parent, SymbolId};
use bun_sema::fold::{FoldedValue, TreeNode, push_children};
use bun_sema::hir::{BinOp, Branches, ExprId, ExprKind, PatKind, StmtId, StmtKind};

use super::dispatch::{CaseKey, classify_constant};
use super::{CaseTest, Subject, find_constant};
use crate::ir::BlockId;
use crate::lower::{FunctionLowering, scope};

/// What the innermost loop that is lowered once for each case knows of its variable.
pub(in crate::lower) struct KnownCase {
    variable: SymbolId,
    keys: Vec<CaseKey>,
    /// `None` where the variable holds none of the keys.
    key: Option<CaseKey>,
}

#[derive(Copy, Clone)]
struct Comparison {
    variable: SymbolId,
    constant: ExprId,
    folded: FoldedValue,
    key: CaseKey,
    is_negated: bool,
}

fn is_loop(kind: StmtKind) -> bool {
    matches!(
        kind,
        StmtKind::For { .. }
            | StmtKind::ForIn { .. }
            | StmtKind::ForOf {
                is_await: false,
                ..
            }
            | StmtKind::While { .. }
            | StmtKind::DoWhile { .. }
    )
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn find_key(&mut self, test: ExprId) -> Option<(FoldedValue, CaseKey)> {
        let folded = find_constant(self.file, test);
        let FoldedValue::Constant(constant) = folded else {
            return None;
        };
        match classify_constant(constant) {
            CaseKey::Other(_) => None,
            key => Some((folded, key)),
        }
    }

    /// Scope analysis has not seen a dead arm, so no copy of the loop may take it.
    fn has_dead_arm(&self, test: ExprId) -> bool {
        let (hir, decisions) = (self.file.hir, self.file.decisions());
        match self.file.bound.parent_of_expr(test) {
            Parent::Stmt(parent) if let StmtKind::If { yes, no, .. } = hir[parent].kind => {
                decisions.is_dead_stmt(yes) || (no.is_some() && decisions.is_dead_stmt(no))
            }
            Parent::Expr(parent) if let ExprKind::Cond { branches, .. } = hir[parent].kind => {
                let Branches { yes, no } = hir.branches(branches);
                decisions.is_dead_expr(yes) || decisions.is_dead_expr(no)
            }
            _ => false,
        }
    }

    fn read_comparison(&mut self, expression: ExprId) -> Option<Comparison> {
        let ExprKind::Binary { op, left, right } = self.file.hir[expression].kind else {
            return None;
        };
        if !matches!(op, BinOp::EqEqEq | BinOp::NotEqEq) || self.has_dead_arm(expression) {
            return None;
        }
        for (tested, constant) in [(left, right), (right, left)] {
            let Some(variable) = scope::find_tested_local(self, tested) else {
                continue;
            };
            let Some((folded, key)) = self.find_key(constant) else {
                continue;
            };
            return Some(Comparison {
                variable,
                constant,
                folded,
                key,
                is_negated: op == BinOp::NotEqEq,
            });
        }
        None
    }

    /// The comparisons of a `switch` of a variable with constants.
    fn read_switch(&mut self, statement: StmtId) -> Option<Vec<Comparison>> {
        let hir = self.file.hir;
        let StmtKind::Switch { expr, cases } = hir[statement].kind else {
            return None;
        };
        let variable = scope::find_tested_local(self, expr)?;
        let mut comparisons = Vec::with_capacity(cases.len());
        for case in cases.iter() {
            let Some(test) = hir[case].test.some() else {
                continue;
            };
            let (folded, key) = self.find_key(test)?;
            comparisons.push(Comparison {
                variable,
                constant: test,
                folded,
                key,
                is_negated: false,
            });
        }
        Some(comparisons)
    }

    /// The variable whose cases an innermost loop over elements tells apart, and a comparison with each constant.
    fn find_cases_of_loop(&mut self, statement: StmtId) -> Option<Vec<Comparison>> {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let mut pending = Vec::new();
        push_children(hir, TreeNode::Stmt(statement), &mut pending);
        let mut comparisons = Vec::new();
        let mut declared = Vec::new();
        // Not by their places: a loop that the React Compiler has written has no range.
        let mut stored = Vec::new();
        let mut accesses_element = false;
        while let Some(node) = pending.pop() {
            match node {
                TreeNode::Function(_) | TreeNode::Class(_) => return None,
                TreeNode::Pattern(pattern) => {
                    if matches!(hir[pattern].kind, PatKind::Ident(_)) {
                        declared.extend(bound.static_initialized_symbol(pattern));
                    }
                }
                TreeNode::Expr(expression) => match hir[expression].kind {
                    ExprKind::Await(_)
                    | ExprKind::Yield { .. }
                    | ExprKind::TaggedTemplate(_)
                    | ExprKind::Regex { .. }
                    | ExprKind::ImportCall { .. } => return None,
                    ExprKind::Ident(_) if bound.is_store_target(expression) => {
                        stored.push(expression);
                    }
                    ExprKind::Index { index, .. } => {
                        accesses_element |=
                            !matches!(hir[index].kind, ExprKind::Number(_) | ExprKind::String(_));
                    }
                    ExprKind::Binary { .. } => {
                        comparisons.extend(self.read_comparison(expression));
                    }
                    _ => {}
                },
                TreeNode::Stmt(inner) => match hir[inner].kind {
                    StmtKind::Try { .. } | StmtKind::With { .. } | StmtKind::ForOf { .. } => {
                        return None;
                    }
                    kind if is_loop(kind) => return None,
                    StmtKind::Switch { .. } => {
                        if let Some(found) = self.read_switch(inner) {
                            comparisons.extend(found);
                        }
                    }
                    _ => {}
                },
            }
            push_children(hir, node, &mut pending);
        }
        accesses_element |= matches!(hir[statement].kind, StmtKind::ForOf { .. });
        if !accesses_element {
            return None;
        }
        let mut variables: Vec<SymbolId> = Vec::new();
        for comparison in &comparisons {
            if !variables.contains(&comparison.variable) {
                variables.push(comparison.variable);
            }
        }
        for variable in variables {
            let stores = bound.stores_to(variable);
            let find = |it| stores.binary_search_by_key(it, |store| store.target);
            if declared.contains(&variable) || stored.iter().any(|it| find(it).is_ok()) {
                continue;
            }
            let mut cases: Vec<Comparison> = Vec::new();
            for comparison in &comparisons {
                if comparison.variable == variable
                    && !cases.iter().any(|case| case.key == comparison.key)
                {
                    cases.push(*comparison);
                }
            }
            if cases.len() >= 2 && self.is_worth_a_loop_for_each_case(statement, &cases) {
                return Some(cases);
            }
        }
        None
    }

    fn holds_call(&self, mut pending: Vec<TreeNode>) -> bool {
        let hir = self.file.hir;
        while let Some(node) = pending.pop() {
            if let TreeNode::Expr(expression) = node
                && matches!(hir[expression].kind, ExprKind::Call(_) | ExprKind::New(_))
            {
                return true;
            }
            push_children(hir, node, &mut pending);
        }
        false
    }

    /// Whether the code that several cases take calls and allocates nothing, and some cases call nothing either. A loop
    /// whose every case calls gains nothing.
    fn is_worth_a_loop_for_each_case(&mut self, statement: StmtId, cases: &[Comparison]) -> bool {
        let hir = self.file.hir;
        let variable = cases[0].variable;
        let mut children = Vec::new();
        let mut cases_without_calls = 0;
        // Each node, and how many of the cases do not come to it.
        let mut pending = vec![(TreeNode::Stmt(statement), 0)];
        while let Some((node, excluded)) = pending.pop() {
            if excluded >= cases.len() {
                continue;
            }
            match node {
                TreeNode::Expr(expression) => match hir[expression].kind {
                    ExprKind::Call(_)
                    | ExprKind::New(_)
                    | ExprKind::Array(_)
                    | ExprKind::Object(_)
                    | ExprKind::Template { .. }
                    | ExprKind::Jsx(_) => return false,
                    ExprKind::Cond { test, branches } => {
                        let comparison = self.read_comparison(test);
                        if let Some(it) = comparison.filter(|it| it.variable == variable) {
                            let Branches { yes, no } = hir.branches(branches);
                            let (own, shared) = if it.is_negated { (no, yes) } else { (yes, no) };
                            let calls = self.holds_call(vec![TreeNode::Expr(own)]);
                            cases_without_calls += usize::from(!calls);
                            pending.push((TreeNode::Expr(shared), excluded + 1));
                            continue;
                        }
                    }
                    _ => {}
                },
                TreeNode::Stmt(inner) => match hir[inner].kind {
                    StmtKind::If { test, yes, no } => {
                        let comparison = self.read_comparison(test);
                        if let Some(it) = comparison.filter(|it| it.variable == variable) {
                            let (own, shared) = if it.is_negated { (no, yes) } else { (yes, no) };
                            if own.is_some() {
                                let calls = self.holds_call(vec![TreeNode::Stmt(own)]);
                                cases_without_calls += usize::from(!calls);
                            }
                            if shared.is_some() {
                                pending.push((TreeNode::Stmt(shared), excluded + 1));
                            }
                            continue;
                        }
                    }
                    StmtKind::Switch { expr, cases }
                        if scope::find_tested_local(self, expr) == Some(variable)
                            && self.read_switch(inner).is_some() =>
                    {
                        for case in cases.iter().map(|case| hir[case]) {
                            let body: Vec<TreeNode> =
                                hir.ids(case.body).map(TreeNode::Stmt).collect();
                            let is_own = case.test.is_some() && !body.is_empty();
                            cases_without_calls += usize::from(is_own && !self.holds_call(body));
                        }
                        continue;
                    }
                    _ => {}
                },
                TreeNode::Function(_) | TreeNode::Class(_) | TreeNode::Pattern(_) => {}
            }
            push_children(hir, node, &mut children);
            pending.extend(children.drain(..).map(|child| (child, excluded)));
        }
        cases_without_calls >= 2
    }

    /// Lowers a loop once for each constant that its turns compare a variable with, if the loop never stores into the
    /// variable.
    pub(in crate::lower) fn try_lower_loop_by_case(&mut self, statement: StmtId) -> bool {
        if !is_loop(self.file.hir[statement].kind)
            || self.known_case.is_some()
            || self.file.counts_executions()
            || self.builder.is_unreachable()
        {
            return false;
        }
        let Some(cases) = self.find_cases_of_loop(statement) else {
            return false;
        };
        let variable = cases[0].variable;
        let mut tests = Vec::with_capacity(cases.len());
        for case in &cases {
            tests.push(CaseTest {
                expression: case.constant,
                constant: case.folded,
                read_off: None,
                target: self.create_block(),
            });
        }
        let otherwise = self.create_block();
        let subject = Subject {
            value: self.read_local(variable),
            local: None,
            field: None,
        };
        self.emit_dispatch(subject, &tests, otherwise);
        let after = self.create_block();
        let mut starts: Vec<(BlockId, Option<CaseKey>)> = Vec::with_capacity(cases.len() + 1);
        starts.extend((tests.iter().zip(&cases)).map(|(test, case)| (test.target, Some(case.key))));
        starts.push((otherwise, None));
        for (block, key) in starts {
            self.continue_in(block);
            self.known_case = Some(KnownCase {
                variable,
                keys: cases.iter().map(|case| case.key).collect(),
                key,
            });
            self.lower_statement(statement);
            self.jump(after);
        }
        self.known_case = None;
        self.continue_in(after);
        true
    }

    /// The answer of a test whose variable is known, inside a loop that is lowered once for each case.
    pub(in crate::lower) fn find_answer_of_case(&mut self, test: ExprId) -> Option<bool> {
        self.known_case.as_ref()?;
        let comparison = self.read_comparison(test)?;
        let known = self.known_case.as_ref()?;
        if comparison.variable != known.variable || !known.keys.contains(&comparison.key) {
            return None;
        }
        Some((known.key == Some(comparison.key)) != comparison.is_negated)
    }

    pub(super) fn find_target_of_case(
        &mut self,
        subject: ExprId,
        tests: &[CaseTest],
        default_target: BlockId,
    ) -> Option<BlockId> {
        self.known_case.as_ref()?;
        let variable = scope::find_tested_local(self, subject)?;
        let known = self.known_case.as_ref()?;
        if variable != known.variable {
            return None;
        }
        let mut found = None;
        for test in tests {
            let FoldedValue::Constant(constant) = test.constant else {
                return None;
            };
            let key = classify_constant(constant);
            if test.read_off.is_some() || !known.keys.contains(&key) {
                return None;
            }
            if found.is_none() && known.key == Some(key) {
                found = Some(test.target);
            }
        }
        Some(found.unwrap_or(default_target))
    }
}
