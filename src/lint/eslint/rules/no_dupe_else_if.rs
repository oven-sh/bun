use bun_lint::prelude::*;
use rustc_hash::{FxHashMap, FxHasher};
use smallvec::SmallVec;
use std::hash::{Hash, Hasher};

/// Disallow duplicate conditions in if-else-if chains.
pub struct NoDupeElseIf;

const UNEXPECTED: &Message = &Message::new(
    "unexpected",
    "This branch can never execute. Its condition is a duplicate or covered by previous conditions in the if-else-if chain.",
);

type Operands<'a> = SmallVec<[Expr<'a>; 4]>;
/// The operands of `||`, each split by `&&`.
type OrOperands<'a> = SmallVec<[Operands<'a>; 2]>;

/// ESLint's `splitByLogicalOperator`.
fn split(operator: BinOp, e: Expr<'_>) -> Operands<'_> {
    let mut operands = Operands::new();
    let mut pending: SmallVec<[Expr<'_>; 8]> = SmallVec::new();
    pending.push(e);
    while let Some(e) = pending.pop() {
        match e.as_binary() {
            Some((op, left, right)) if op == operator => pending.extend([right, left]),
            _ => operands.push(e),
        }
    }
    operands
}

/// ESLint's `splitByOr(e).map(splitByAnd)`.
fn split_by_or_and(e: Expr<'_>) -> OrOperands<'_> {
    split(BinOp::Or, e).into_iter().map(|it| split(BinOp::And, it)).collect()
}

/// True if `a` and `b` could consist of the same tokens, in which case they parse to the same shape.
pub(super) fn can_have_equal_tokens<'a>(a: Expr<'a>, b: Expr<'a>) -> bool {
    let mut pending: SmallVec<[(Expr<'a>, Expr<'a>); 8]> = SmallVec::new();
    pending.push((a, b));
    while let Some((a, b)) = pending.pop() {
        if a.tag() != b.tag()
            || a.as_ident() != b.as_ident()
            || a.as_string() != b.as_string()
            || a.as_number().map(f64::to_bits) != b.as_number().map(f64::to_bits)
            || a.member_name().map(Ident::name) != b.member_name().map(Ident::name)
            || a.binary_op() != b.binary_op()
            || a.unary_op() != b.unary_op()
            || matches!(a.tag(), ExprTag::Regex | ExprTag::Decimal) && a.text() != b.text()
        {
            return false;
        }
        if let (Some(a), Some(b)) = (a.as_call_like(), b.as_call_like()) {
            if a.args().len() != b.args().len() {
                return false;
            }
            pending.push((a.callee(), b.callee()));
            pending.extend(a.args().iter().zip(b.args()));
        }
        pending.extend(a.object().zip(b.object()));
        pending.extend(a.index().zip(b.index()));
        pending.extend(a.operand().zip(b.operand()));
        pending.extend(a.right().zip(b.right()));
        pending.extend(a.left().zip(b.left()));
    }
    true
}

/// In a boolean context, `||` and `&&` are commutative.
fn equal<'a>(a: Expr<'a>, b: Expr<'a>) -> bool {
    if a.tag() != b.tag() || !bun_core::StackCheck::init().is_safe_to_recurse() {
        return false;
    }
    if let Some((op @ (BinOp::Or | BinOp::And), left, right)) = a.as_binary()
        && let Some((other_op, other_left, other_right)) = b.as_binary()
        && op == other_op
    {
        return equal(left, other_left) && equal(right, other_right)
            || equal(left, other_right) && equal(right, other_left);
    }
    can_have_equal_tokens(a, b) && ast_utils::equal_tokens(a.file(), a, b)
}

fn is_subset<'a>(a: &[Expr<'a>], b: &[Expr<'a>]) -> bool {
    a.iter().all(|a| b.iter().any(|b| equal(*a, *b)))
}

/// Returns the `if` whose `else` is `statement`.
#[inline]
fn previous_if(statement: Stmt<'_>) -> Option<Stmt<'_>> {
    let parent = statement.parent().as_stmt()?;
    matches!(parent.as_if(), Some((_, _, Some(no))) if no == statement).then_some(parent)
}

/// The same for expressions that are [`equal`].
fn hash(e: Expr<'_>) -> u64 {
    let mut hasher = FxHasher::default();
    let is_commutative = matches!(e.binary_op(), Some(BinOp::Or | BinOp::And));
    let mut pending: SmallVec<[Expr<'_>; 8]> = SmallVec::new();
    pending.push(e);
    while let Some(e) = pending.pop() {
        (e.tag() as u8, e.binary_op().map(|it| it as u8), e.as_number().map(f64::to_bits)).hash(&mut hasher);
        (e.as_ident(), e.as_string(), e.member_name().map(Ident::name)).hash(&mut hasher);
        if e.tag() == ExprTag::Decimal {
            e.text().hash(&mut hasher);
        }
        if is_commutative {
            break;
        }
        if let Some(call) = e.as_call_like() {
            pending.push(call.callee());
            pending.extend(call.args());
        }
        pending.extend([e.object(), e.index(), e.operand(), e.right(), e.left()].into_iter().flatten());
    }
    hasher.finish()
}

/// The tests of a chain so far.
#[derive(Default)]
struct Earlier<'a> {
    /// The operands of each test's `||`, in order.
    operands: SmallVec<[(Expr<'a>, Operands<'a>); 2]>,
    /// Each of `operands` by one of the operands of its `&&`: what it is a subset of has that one too. Empty while they are few.
    by_hash: FxHashMap<u64, SmallVec<[u32; 1]>>,
}

impl<'a> Earlier<'a> {
    fn add(&mut self, test: Expr<'a>) {
        const SHORT_CHAIN: usize = 2;
        let indexed = if self.by_hash.is_empty() { 0 } else { self.operands.len() };
        self.operands.extend(split_by_or_and(test).into_iter().map(|it| (test, it)));
        if self.operands.len() <= SHORT_CHAIN {
            return;
        }
        for (index, (_, operand)) in self.operands.iter().enumerate().skip(indexed) {
            let hashes = operand.iter().map(|&it| hash(it));
            if let Some(rarest) = hashes.min_by_key(|it| self.by_hash.get(it).map_or(0, SmallVec::len)) {
                self.by_hash.entry(rarest).or_default().push(index as u32);
            }
        }
    }

    /// The nearest test from which on the tests cover all of `operands`.
    fn covering(&self, operands: &OrOperands<'a>) -> Option<Expr<'a>> {
        let nearest = |operand: &Operands<'a>| {
            let covers = |index: &u32| is_subset(&self.operands[*index as usize].1, operand);
            if self.by_hash.is_empty() {
                return (0..self.operands.len() as u32).rfind(covers);
            }
            let lists = operand.iter().filter_map(|&it| self.by_hash.get(&hash(it)));
            lists.filter_map(|it| it.iter().copied().rfind(covers)).max()
        };
        let farthest = operands.iter().map(nearest).min()??;
        Some(self.operands[farthest as usize].0)
    }
}

impl NoDupeElseIf {
    /// `first` is not the `else` of an `if`.
    #[inline(never)]
    fn check_chain<'a>(&self, first: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let mut earlier = Earlier::default();
        let mut found: SmallVec<[(Expr<'a>, Expr<'a>); 1]> = SmallVec::new();
        let mut current = first.as_if();
        while let Some((previous_test, _, Some(no))) = current
            && let next @ Some((test, ..)) = no.as_if()
        {
            earlier.add(previous_test);
            current = next;
            let mut list_to_check: SmallVec<[OrOperands<'a>; 4]> = SmallVec::new();
            list_to_check.push(split_by_or_and(test));
            if test.binary_op() == Some(BinOp::And) {
                list_to_check.extend(split(BinOp::And, test).into_iter().map(split_by_or_and));
            }
            let covering = list_to_check.iter().filter_map(|it| earlier.covering(it));
            found.extend(covering.max_by_key(|it| it.span().start).map(|it| (it, test)));
        }
        // Of the reports at one position, the last branch comes first.
        for (earlier_test, test) in found.into_iter().rev() {
            // oxlint reports at the earlier test that covers the last remaining condition.
            cx.report(if cx.language().is_oxlint() { earlier_test } else { test }, UNEXPECTED)
                .labels_with(|labels| labels.push(test, "this branch will never be executed"));
        }
    }
}

impl Rule for NoDupeElseIf {
    const META: Meta = Meta::eslint("no-dupe-else-if", Kind::Problem).recommended();
    const ON: On = On::new().stmts(&[StmtTag::If]);
    no_state!();

    fn new(_: &Options) -> Self {
        NoDupeElseIf
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if let Some((_, _, Some(no))) = statement.as_if()
            && no.tag() == StmtTag::If
            && previous_if(statement).is_none()
        {
            self.check_chain(statement, cx);
        }
    }
}
