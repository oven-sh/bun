//! Formulas. They are hash-consed, and simplified on construction.
use crate::big::Big;
use crate::budget::spend;
use crate::evaluate::Definition;
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct Term(pub u32);

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub enum Sort {
    Bool,
    Int,
    List(u32),
    Data(u32),
    /// Uninterpreted.
    Opaque(u32),
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Op {
    Bool(bool),
    Int(Big),
    /// A free constant.
    Unknown(u32),
    /// A variable of a quantifier, or a parameter of a definition.
    Bound(u32),
    Apply(u32),
    Not,
    And,
    Or,
    Ite,
    Eq,
    Lt,
    Le,
    Add,
    Mul,
    Div,
    Mod,
    Build(u32),
    Part(u32, u32),
    Is(u32),
    Discriminant,
    Length,
    At,
    Empty,
    Push,
    Slice,
    Update,
    Join,
    Repeat,
    Items,
    SameItems,
    Height,
    /// The arguments are the body, then the bound variables.
    Forall,
    Trigger,
}

#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Node {
    pub op: Op,
    pub args: Vec<Term>,
    pub sort: Sort,
}

#[derive(Hash)]
pub struct ListSort {
    pub item: Sort,
    /// The least and the greatest item, if the items are machine integers.
    pub range: Option<(Big, Big)>,
}

#[derive(Hash)]
pub struct DataSort {
    pub cases: Vec<Case>,
}

#[derive(Hash)]
pub struct Case {
    pub name: String,
    pub discriminant: Big,
    pub parts: Vec<(String, Sort)>,
}

#[derive(Hash)]
pub struct Symbol {
    pub name: String,
    pub params: Vec<Sort>,
    pub result: Sort,
    pub axioms: Vec<Term>,
    /// It has no definition, so the solver may choose its results.
    pub is_free: bool,
}

#[derive(Default)]
pub struct Terms {
    nodes: Vec<Node>,
    /// For each term, one more than the highest number of an unknown in it.
    newest: Vec<u32>,
    /// For each term, whether a bound variable is free in it.
    open: Vec<bool>,
    made: HashMap<Node, Term>,
    /// Caches `part` and `is`, so that branches shared by if-then-else terms are visited once.
    taken: HashMap<(Op, Term), Term>,
    pub lists: Vec<ListSort>,
    pub data: Vec<DataSort>,
    pub symbols: Vec<Symbol>,
    /// Each one repeats the axioms of its symbol, so they aren't hashed.
    pub definitions: HashMap<u32, Definition>,
    pub unknowns: Vec<String>,
    bound: u32,
}

impl std::hash::Hash for Terms {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        let Terms {
            nodes,
            lists,
            data,
            symbols,
            newest: _,
            open: _,
            made: _,
            definitions: _,
            unknowns: _,
            bound: _,
            taken: _,
        } = self;
        (nodes, lists, data, symbols).hash(state);
    }
}

pub const TRUE: Term = Term(0);
pub const FALSE: Term = Term(1);

impl Terms {
    pub fn new() -> Terms {
        let mut terms = Terms::default();
        terms.raw(Op::Bool(true), vec![], Sort::Bool);
        terms.raw(Op::Bool(false), vec![], Sort::Bool);
        terms
    }

    pub fn node(&self, term: Term) -> &Node {
        spend(1);
        &self.nodes[term.0 as usize]
    }

    pub fn op(&self, term: Term) -> Op {
        self.node(term).op
    }

    pub fn arg(&self, term: Term, at: usize) -> Term {
        self.node(term).args[at]
    }

    pub fn sort(&self, term: Term) -> Sort {
        self.node(term).sort
    }

    pub fn is_older_than(&self, term: Term, unknowns: usize) -> bool {
        self.newest[term.0 as usize] as usize <= unknowns
    }

    /// Whether a bound variable is free in it.
    pub fn is_open(&self, term: Term) -> bool {
        self.open[term.0 as usize]
    }

    fn raw(&mut self, op: Op, args: Vec<Term>, sort: Sort) -> Term {
        spend(20 + args.len() as u64);
        let node = Node { op, args, sort };
        if let Some(&term) = self.made.get(&node) {
            return term;
        }
        // For its memory.
        spend(500);
        let term = Term(self.nodes.len() as u32);
        let own = if let Op::Unknown(number) = op {
            number + 1
        } else {
            0
        };
        let newest = node
            .args
            .iter()
            .map(|it| self.newest[it.0 as usize])
            .fold(own, u32::max);
        let open = match op {
            Op::Bound(_) => true,
            Op::Forall => self.has_free(node.args[0], &node.args[1..], &mut HashMap::new()),
            _ => node.args.iter().any(|&it| self.is_open(it)),
        };
        self.newest.push(newest);
        self.open.push(open);
        self.nodes.push(node.clone());
        self.made.insert(node, term);
        term
    }

    /// Whether a bound variable other than `but` is free in it.
    fn has_free(&self, term: Term, but: &[Term], seen: &mut HashMap<Term, bool>) -> bool {
        if !self.is_open(term) {
            return false;
        }
        if let Some(&known) = seen.get(&term) {
            return known;
        }
        let node = self.node(term);
        let found = match node.op {
            Op::Bound(_) => !but.contains(&term),
            Op::Forall => {
                let all: Vec<Term> = but.iter().chain(&node.args[1..]).copied().collect();
                self.has_free(node.args[0], &all, &mut HashMap::new())
            }
            _ => node.args.iter().any(|&it| self.has_free(it, but, seen)),
        };
        seen.insert(term, found);
        found
    }

    pub fn mentions(&self, term: Term, bound: Term) -> bool {
        fn walk(terms: &Terms, term: Term, bound: Term, seen: &mut HashMap<Term, bool>) -> bool {
            if term == bound || !terms.is_open(term) {
                return term == bound;
            }
            if let Some(&known) = seen.get(&term) {
                return known;
            }
            let found = terms
                .node(term)
                .args
                .iter()
                .any(|&it| walk(terms, it, bound, seen));
            seen.insert(term, found);
            found
        }
        walk(self, term, bound, &mut HashMap::new())
    }

    pub fn unknown(&mut self, name: &str, sort: Sort) -> Term {
        self.unknowns.push(name.to_string());
        self.raw(Op::Unknown(self.unknowns.len() as u32 - 1), vec![], sort)
    }

    pub fn bound(&mut self, sort: Sort) -> Term {
        self.bound += 1;
        self.raw(Op::Bound(self.bound), vec![], sort)
    }

    /// A placeholder variable numbered by position, so that bodies that differ only in names are
    /// one term.
    pub fn placeholder(&mut self, place: u32, sort: Sort) -> Term {
        self.raw(Op::Bound(u32::MAX - place), vec![], sort)
    }

    pub fn symbol(&mut self, name: &str, params: Vec<Sort>, result: Sort) -> u32 {
        self.symbols.push(Symbol {
            name: name.to_string(),
            params,
            result,
            axioms: vec![],
            is_free: false,
        });
        self.symbols.len() as u32 - 1
    }

    pub fn apply(&mut self, symbol: u32, args: Vec<Term>) -> Term {
        let sort = self.symbols[symbol as usize].result;
        self.raw(Op::Apply(symbol), args, sort)
    }

    pub fn bool(&self, value: bool) -> Term {
        if value { TRUE } else { FALSE }
    }

    pub fn big(&mut self, value: Big) -> Term {
        self.raw(Op::Int(value), vec![], Sort::Int)
    }

    pub fn int(&mut self, value: i128) -> Term {
        self.big(value.into())
    }

    pub fn constant(&self, term: Term) -> Option<Big> {
        if let Op::Int(value) = self.op(term) {
            Some(value)
        } else {
            None
        }
    }

    pub fn not(&mut self, term: Term) -> Term {
        match self.op(term) {
            Op::Bool(value) => self.bool(!value),
            Op::Not => self.arg(term, 0),
            Op::Lt => self.le(self.arg(term, 1), self.arg(term, 0)),
            Op::Le => self.lt(self.arg(term, 1), self.arg(term, 0)),
            _ => self.raw(Op::Not, vec![term], Sort::Bool),
        }
    }

    fn and_or(&mut self, op: Op, parts: &[Term]) -> Term {
        let (neutral, deciding) = if op == Op::And {
            (TRUE, FALSE)
        } else {
            (FALSE, TRUE)
        };
        let mut kept: Vec<Term> = vec![];
        for &part in parts {
            let inner = if self.op(part) == op {
                self.node(part).args.clone()
            } else {
                vec![part]
            };
            for it in inner {
                spend(kept.len() as u64);
                let opposite = self.not(it);
                if it == deciding || kept.contains(&opposite) {
                    return deciding;
                }
                if it != neutral && !kept.contains(&it) {
                    kept.push(it);
                }
            }
        }
        match kept[..] {
            [] => neutral,
            [one] => one,
            _ => self.raw(op, kept, Sort::Bool),
        }
    }

    pub fn all(&mut self, parts: &[Term]) -> Term {
        self.and_or(Op::And, parts)
    }

    pub fn any(&mut self, parts: &[Term]) -> Term {
        self.and_or(Op::Or, parts)
    }

    pub fn and(&mut self, one: Term, other: Term) -> Term {
        self.all(&[one, other])
    }

    pub fn or(&mut self, one: Term, other: Term) -> Term {
        self.any(&[one, other])
    }

    pub fn implies(&mut self, premise: Term, claim: Term) -> Term {
        let not = self.not(premise);
        self.or(not, claim)
    }

    pub fn ite(&mut self, test: Term, then: Term, otherwise: Term) -> Term {
        if test == TRUE || then == otherwise {
            return then;
        }
        if test == FALSE {
            return otherwise;
        }
        if self.op(test) == Op::Not {
            return self.ite(self.arg(test, 0), otherwise, then);
        }
        let sort = self.sort(then);
        assert!(
            sort == self.sort(otherwise),
            "the branches have different sorts"
        );
        if sort == Sort::Bool && (then.0 < 2 || otherwise.0 < 2) {
            let not = self.not(test);
            return match (then, otherwise) {
                (TRUE, _) => self.or(test, otherwise),
                (FALSE, _) => self.and(not, otherwise),
                (_, TRUE) => self.or(not, then),
                _ => self.and(test, then),
            };
        }
        if let (Op::Build(one), Op::Build(other)) = (self.op(then), self.op(otherwise))
            && one == other
        {
            let pairs = self.pairs(then, otherwise);
            let parts = pairs
                .into_iter()
                .map(|(a, b)| self.ite(test, a, b))
                .collect();
            return self.raw(Op::Build(one), parts, sort);
        }
        if self.op(then) == Op::Ite && self.arg(then, 0) == test {
            return self.ite(test, self.arg(then, 1), otherwise);
        }
        if self.op(otherwise) == Op::Ite && self.arg(otherwise, 0) == test {
            return self.ite(test, then, self.arg(otherwise, 2));
        }
        // Moves the summands that both branches share out of the if-then-else, so that a counter
        // incremented under many conditions stays one flat sum.
        let mut shared = self.summed(then);
        let others = self.summed(otherwise);
        shared.retain(|it| others.contains(it) && self.constant(*it).is_none());
        if sort == Sort::Int && shared.iter().any(|&it| self.op(it) == Op::Ite) {
            let zero = self.int(0);
            let shared = shared.into_iter().fold(zero, |sum, it| self.add(sum, it));
            let (then, otherwise) = (self.sub(then, shared), self.sub(otherwise, shared));
            let chosen = self.ite(test, then, otherwise);
            return self.add(shared, chosen);
        }
        self.raw(Op::Ite, vec![test, then, otherwise], sort)
    }

    fn summed(&self, term: Term) -> Vec<Term> {
        if self.op(term) == Op::Add {
            self.node(term).args.clone()
        } else {
            vec![term]
        }
    }

    /// Lower and upper bounds of a sum of if-then-else terms over constants.
    fn span(&self, term: Term, depth: u32) -> Option<(Big, Big)> {
        let args = &self.node(term).args;
        match self.op(term) {
            Op::Int(value) => Some((value, value)),
            Op::At => match self.sort(args[0]) {
                Sort::List(list) => self.lists[list as usize].range,
                _ => None,
            },
            Op::Ite if depth > 0 => {
                let (one, other) = (
                    self.span(args[1], depth - 1)?,
                    self.span(args[2], depth - 1)?,
                );
                Some((one.0.min(other.0), one.1.max(other.1)))
            }
            Op::Add if depth > 0 => args.iter().try_fold((Big::ZERO, Big::ZERO), |sum, &it| {
                let (least, most) = self.span(it, depth - 1)?;
                Some((sum.0.plus(least)?, sum.1.plus(most)?))
            }),
            _ => None,
        }
    }

    fn pairs(&self, one: Term, other: Term) -> Vec<(Term, Term)> {
        self.node(one)
            .args
            .iter()
            .copied()
            .zip(self.node(other).args.iter().copied())
            .collect()
    }

    /// Each branch of the nested `ite`s is a constant or a constructor call.
    fn has_constant_leaves(&self, term: Term, depth: u32) -> bool {
        match self.op(term) {
            Op::Int(_) | Op::Build(_) => true,
            Op::Ite => {
                depth > 0
                    && self.has_constant_leaves(self.arg(term, 1), depth - 1)
                    && self.has_constant_leaves(self.arg(term, 2), depth - 1)
            }
            _ => false,
        }
    }

    fn through(&mut self, choice: Term, mut step: impl FnMut(&mut Terms, Term) -> Term) -> Term {
        let then = step(self, self.arg(choice, 1));
        let otherwise = step(self, self.arg(choice, 2));
        self.ite(self.arg(choice, 0), then, otherwise)
    }

    pub fn eq(&mut self, one: Term, other: Term) -> Term {
        if one == other {
            return TRUE;
        }
        assert!(
            self.sort(one) == self.sort(other),
            "the operands have different sorts"
        );
        match (self.op(one), self.op(other)) {
            (Op::Int(_), Op::Int(_)) => FALSE,
            (Op::Bool(true), _) => other,
            (Op::Bool(false), _) => self.not(other),
            (Op::Build(a), Op::Build(b)) if a != b => FALSE,
            (Op::Build(_), Op::Build(_)) => {
                let pairs = self.pairs(one, other);
                let parts: Vec<Term> = pairs.into_iter().map(|(a, b)| self.eq(a, b)).collect();
                self.all(&parts)
            }
            (Op::Int(value), Op::Discriminant) => {
                let of = self.arg(other, 0);
                match self
                    .cases(of)
                    .iter()
                    .position(|it| it.discriminant == value)
                {
                    Some(case) => self.is(case as u32, of),
                    None => FALSE,
                }
            }
            (Op::Int(_), Op::Ite) if self.has_constant_leaves(other, 20) => {
                self.through(other, |terms, it| terms.eq(one, it))
            }
            (Op::Build(case), _) if self.node(one).args.is_empty() => self.is(case, other),
            (Op::Int(_) | Op::Build(_), _) => self.raw(Op::Eq, vec![other, one], Sort::Bool),
            (_, Op::Int(_) | Op::Bool(_) | Op::Build(_)) => self.eq(other, one),
            (Op::Discriminant, Op::Discriminant)
                if self.has_no_parts(self.arg(one, 0))
                    && self.sort(self.arg(one, 0)) == self.sort(self.arg(other, 0)) =>
            {
                self.eq(self.arg(one, 0), self.arg(other, 0))
            }
            _ => self.raw(Op::Eq, vec![one.min(other), one.max(other)], Sort::Bool),
        }
    }

    fn compare(&mut self, op: Op, one: Term, other: Term) -> Term {
        if let (Some(a), Some(b)) = (self.span(one, 10), self.span(other, 10)) {
            if a.1 < b.0 || op == Op::Le && a.1 == b.0 {
                return TRUE;
            }
            if b.1 < a.0 {
                return FALSE;
            }
        }
        match (self.constant(one), self.constant(other)) {
            (Some(a), Some(b)) => self.bool(if op == Op::Lt { a < b } else { a <= b }),
            _ if one == other => self.bool(op == Op::Le),
            (Some(_), None) if self.has_constant_leaves(other, 6) => {
                self.through(other, |terms, it| terms.compare(op, one, it))
            }
            (None, Some(_)) if self.has_constant_leaves(one, 6) => {
                self.through(one, |terms, it| terms.compare(op, it, other))
            }
            _ => self.raw(op, vec![one, other], Sort::Bool),
        }
    }

    pub fn lt(&mut self, one: Term, other: Term) -> Term {
        self.compare(Op::Lt, one, other)
    }

    pub fn le(&mut self, one: Term, other: Term) -> Term {
        self.compare(Op::Le, one, other)
    }

    pub fn within(&mut self, least: Big, term: Term, most: Big) -> Term {
        let (least, most) = (self.big(least), self.big(most));
        let (low, high) = (self.le(least, term), self.le(term, most));
        self.and(low, high)
    }

    /// The constant factor and the rest.
    fn scaled(&self, term: Term) -> (Big, Term) {
        if self.op(term) == Op::Mul
            && let Some(factor) = self.constant(self.arg(term, 0))
        {
            return (factor, self.arg(term, 1));
        }
        (1.into(), term)
    }

    /// Sums are flat and sorted, with the constant last.
    pub fn add(&mut self, one: Term, other: Term) -> Term {
        let mut constant = Big::ZERO;
        let mut parts: Vec<(Term, Big)> = vec![];
        for side in [one, other] {
            let inner = if self.op(side) == Op::Add {
                self.node(side).args.clone()
            } else {
                vec![side]
            };
            for it in inner {
                spend(parts.len() as u64);
                let (factor, rest) = self.scaled(it);
                let (sum, more) = match (
                    self.constant(it),
                    parts.iter().position(|part| part.0 == rest),
                ) {
                    (Some(value), _) => (&mut constant, value),
                    (None, Some(at)) => (&mut parts[at].1, factor),
                    (None, None) => {
                        parts.push((rest, factor));
                        continue;
                    }
                };
                match sum.plus(more) {
                    Some(total) => *sum = total,
                    None => return self.raw(Op::Add, vec![one, other], Sort::Int),
                }
            }
        }
        parts.sort();
        let mut args = vec![];
        for (rest, factor) in parts.into_iter().filter(|it| it.1 != Big::ZERO) {
            let factor = self.big(factor);
            args.push(self.mul(factor, rest));
        }
        if constant != Big::ZERO || args.is_empty() {
            args.push(self.big(constant));
        }
        if let [one] = args[..] {
            one
        } else {
            self.raw(Op::Add, args, Sort::Int)
        }
    }

    pub fn add_int(&mut self, term: Term, more: i128) -> Term {
        let more = self.int(more);
        self.add(term, more)
    }

    pub fn neg(&mut self, term: Term) -> Term {
        let minus = self.int(-1);
        self.mul(minus, term)
    }

    pub fn sub(&mut self, one: Term, other: Term) -> Term {
        let other = self.neg(other);
        self.add(one, other)
    }

    pub fn mul(&mut self, one: Term, other: Term) -> Term {
        let Some(factor) = self.constant(one) else {
            return match self.constant(other) {
                Some(_) => self.mul(other, one),
                None => self.raw(Op::Mul, vec![one.min(other), one.max(other)], Sort::Int),
            };
        };
        if factor == Big::ZERO || factor == 1.into() {
            return if factor == Big::ZERO { one } else { other };
        }
        if self.op(other) == Op::Add {
            let parts = self.node(other).args.clone();
            let zero = self.int(0);
            return parts.into_iter().fold(zero, |sum, it| {
                let it = self.mul(one, it);
                self.add(sum, it)
            });
        }
        let (inner, rest) = match self.constant(other) {
            Some(value) => (value, self.int(1)),
            None => self.scaled(other),
        };
        match factor.times(inner) {
            Some(product) if self.constant(other).is_some() => self.big(product),
            Some(product) if product == 1.into() => rest,
            Some(product) => {
                let product = self.big(product);
                self.raw(Op::Mul, vec![product, rest], Sort::Int)
            }
            None => self.raw(Op::Mul, vec![one, other], Sort::Int),
        }
    }

    fn division(&mut self, op: Op, one: Term, by: Term) -> Term {
        if let (Some(a), Some(b)) = (self.constant(one), self.constant(by))
            && let Some((whole, rest)) = a.divided(b)
        {
            return self.big(if op == Op::Div { whole } else { rest });
        }
        if self.constant(by) == Some(1.into()) {
            return if op == Op::Div { one } else { self.int(0) };
        }
        self.raw(op, vec![one, by], Sort::Int)
    }

    pub fn div(&mut self, one: Term, by: Term) -> Term {
        self.division(Op::Div, one, by)
    }

    pub fn modulo(&mut self, one: Term, by: Term) -> Term {
        self.division(Op::Mod, one, by)
    }

    pub fn cases(&self, term: Term) -> &[Case] {
        let Sort::Data(data) = self.sort(term) else {
            unreachable!("not a datatype")
        };
        &self.data[data as usize].cases
    }

    fn has_no_parts(&self, term: Term) -> bool {
        self.cases(term).iter().all(|it| it.parts.is_empty())
    }

    pub fn build(&mut self, sort: Sort, case: u32, parts: Vec<Term>) -> Term {
        if let Some(&first) = parts.first()
            && self.op(first) == Op::Part(case, 0)
        {
            let whole = self.arg(first, 0);
            let is_part = |(at, &it): (usize, &Term)| {
                self.op(it) == Op::Part(case, at as u32) && self.arg(it, 0) == whole
            };
            if self.sort(whole) == sort
                && self.cases(whole).len() == 1
                && parts.iter().enumerate().all(is_part)
            {
                return whole;
            }
        }
        self.raw(Op::Build(case), parts, sort)
    }

    /// Whether each branch builds the value from parts.
    pub fn is_built(&self, term: Term) -> bool {
        match self.op(term) {
            Op::Ite => self.is_built(self.arg(term, 1)) && self.is_built(self.arg(term, 2)),
            op => matches!(op, Op::Build(_)),
        }
    }

    /// A field is read only where its variant is known, so a branch that builds another variant is
    /// dropped.
    pub fn part(&mut self, whole: Term, case: u32, at: u32) -> Term {
        if let Some(&known) = self.taken.get(&(Op::Part(case, at), whole)) {
            return known;
        }
        let found = self.new_part(whole, case, at);
        self.taken.insert((Op::Part(case, at), whole), found);
        found
    }

    fn new_part(&mut self, whole: Term, case: u32, at: u32) -> Term {
        match self.op(whole) {
            Op::Build(built) if built == case => self.arg(whole, at as usize),
            Op::Ite => {
                let (then, otherwise) = (self.arg(whole, 1), self.arg(whole, 2));
                if self.is(case, then) == FALSE {
                    self.part(otherwise, case, at)
                } else if self.is(case, otherwise) == FALSE {
                    self.part(then, case, at)
                } else {
                    self.through(whole, |terms, it| terms.part(it, case, at))
                }
            }
            _ => {
                let sort = self.cases(whole)[case as usize].parts[at as usize].1;
                self.raw(Op::Part(case, at), vec![whole], sort)
            }
        }
    }

    pub fn existing_part(&self, whole: Term, case: u32, at: u32) -> Option<Term> {
        let (op, args) = (Op::Part(case, at), vec![whole]);
        let sort = self.cases(whole)[case as usize].parts[at as usize].1;
        self.made.get(&Node { op, args, sort }).copied()
    }

    pub fn is(&mut self, case: u32, term: Term) -> Term {
        if let Some(&known) = self.taken.get(&(Op::Is(case), term)) {
            return known;
        }
        let found = self.new_is(case, term);
        self.taken.insert((Op::Is(case), term), found);
        found
    }

    fn new_is(&mut self, case: u32, term: Term) -> Term {
        match self.op(term) {
            _ if self.cases(term).len() == 1 => TRUE,
            Op::Build(built) => self.bool(built == case),
            Op::Ite => self.through(term, |terms, it| terms.is(case, it)),
            _ if self.cases(term).len() == 2 && case == 1 => {
                let first = self.raw(Op::Is(0), vec![term], Sort::Bool);
                self.not(first)
            }
            _ => self.raw(Op::Is(case), vec![term], Sort::Bool),
        }
    }

    pub fn discriminant(&mut self, term: Term) -> Term {
        match self.op(term) {
            Op::Build(case) => self.big(self.cases(term)[case as usize].discriminant),
            _ => self.raw(Op::Discriminant, vec![term], Sort::Int),
        }
    }

    /// The condition of a switch's default arm. If only one enum variant remains, it tests for that
    /// variant.
    pub fn only_case(&mut self, value: Term, tests: &[Term]) -> Term {
        if self.op(value) == Op::Discriminant {
            let of = self.arg(value, 0);
            let cases: Vec<Term> = (0..self.cases(of).len() as u32)
                .map(|case| self.is(case, of))
                .collect();
            let left: Vec<Term> = cases
                .into_iter()
                .filter(|&it| !tests.contains(&self.not(it)))
                .collect();
            if left.len() < 2 {
                return self.any(&left);
            }
        }
        self.all(tests)
    }

    pub fn item_sort(&self, list: Sort) -> Sort {
        let Sort::List(list) = list else {
            unreachable!("not a list")
        };
        self.lists[list as usize].item
    }

    pub fn length(&mut self, list: Term) -> Term {
        match self.op(list) {
            Op::Empty => self.int(0),
            Op::Items => self.int(self.node(list).args.len() as i128),
            Op::Update => self.length(self.arg(list, 0)),
            _ => self.raw(Op::Length, vec![list], Sort::Int),
        }
    }

    /// Whether the item is known to be in the list's item range. Reading back a number outside it
    /// gives an unspecified value.
    fn can_contain(&self, list: Term, item: Term) -> bool {
        let Sort::List(sort) = self.sort(list) else {
            unreachable!("not a list")
        };
        self.lists[sort as usize]
            .range
            .is_none_or(|(least, most)| match self.constant(item) {
                Some(value) => least <= value && value <= most,
                None => self.op(item) == Op::At && self.sort(self.arg(item, 0)) == self.sort(list),
            })
    }

    pub fn at(&mut self, list: Term, place: Term) -> Term {
        if self.op(list) == Op::Items
            && let Some(&item) = self
                .constant(place)
                .and_then(Big::unsigned)
                .and_then(|at| self.node(list).args.get(usize::try_from(at).ok()?))
            && self.can_contain(list, item)
        {
            return item;
        }
        let sort = self.item_sort(self.sort(list));
        self.raw(Op::At, vec![list, place], sort)
    }

    pub fn empty(&mut self, sort: Sort) -> Term {
        self.raw(Op::Empty, vec![], sort)
    }

    pub fn items(&mut self, sort: Sort, items: Vec<Term>) -> Term {
        if items.is_empty() {
            self.empty(sort)
        } else {
            self.raw(Op::Items, items, sort)
        }
    }

    pub fn push(&mut self, list: Term, item: Term) -> Term {
        if matches!(self.op(list), Op::Empty | Op::Items) {
            return self.items(
                self.sort(list),
                [&self.node(list).args[..], &[item]].concat(),
            );
        }
        self.raw(Op::Push, vec![list, item], self.sort(list))
    }

    pub fn slice(&mut self, list: Term, from: Term, to: Term) -> Term {
        if self.constant(from) == Some(Big::ZERO) && to == self.length(list) {
            return list;
        }
        self.raw(Op::Slice, vec![list, from, to], self.sort(list))
    }

    pub fn update(&mut self, list: Term, place: Term, item: Term) -> Term {
        self.raw(Op::Update, vec![list, place, item], self.sort(list))
    }

    pub fn join(&mut self, one: Term, other: Term) -> Term {
        match (self.op(one), self.op(other)) {
            (Op::Empty, _) => other,
            (_, Op::Empty) => one,
            _ => self.raw(Op::Join, vec![one, other], self.sort(one)),
        }
    }

    pub fn repeat(&mut self, sort: Sort, item: Term, count: Term) -> Term {
        self.raw(Op::Repeat, vec![item, count], sort)
    }

    /// Equality, in the form that makes the solver compare lists item by item.
    pub fn same(&mut self, one: Term, other: Term) -> Term {
        let is_short = |terms: &Terms, it| {
            let items = &terms.node(it).args;
            matches!(terms.op(it), Op::Items | Op::Empty)
                && items.len() <= 16
                && items.iter().all(|&item| terms.can_contain(it, item))
        };
        match (self.sort(one), self.op(one), self.op(other)) {
            _ if one == other => TRUE,
            (Sort::List(_), ..) if is_short(self, other) => {
                let (length, count) = (self.length(one), self.length(other));
                let mut parts = vec![self.eq(length, count)];
                for (at, item) in self.node(other).args.clone().into_iter().enumerate() {
                    let at = self.int(at as i128);
                    let found = self.at(one, at);
                    parts.push(self.same(found, item));
                }
                self.all(&parts)
            }
            (Sort::List(_), ..) if is_short(self, one) => self.same(other, one),
            (Sort::List(_), ..) => self.raw(
                Op::SameItems,
                vec![one.min(other), one.max(other)],
                Sort::Bool,
            ),
            (_, Op::Build(a), Op::Build(b)) if a == b => {
                let pairs = self.pairs(one, other);
                let parts: Vec<Term> = pairs.into_iter().map(|(a, b)| self.same(a, b)).collect();
                self.all(&parts)
            }
            _ => self.eq(one, other),
        }
    }

    /// Equality, pushed into each branch of the nested `ite`s of `other`.
    pub fn eq_in_branches(&mut self, one: Term, other: Term) -> Term {
        fn walk(terms: &mut Terms, one: Term, other: Term, seen: &mut HashMap<Term, Term>) -> Term {
            if let Some(&known) = seen.get(&other) {
                return known;
            }
            let found = match terms.op(other) {
                Op::Ite => terms.through(other, |terms, it| walk(terms, one, it, seen)),
                _ => terms.eq(one, other),
            };
            seen.insert(other, found);
            found
        }
        walk(self, one, other, &mut HashMap::new())
    }

    /// A termination measure: the height of a field is less than that of the value.
    pub fn height(&mut self, term: Term) -> Term {
        self.raw(Op::Height, vec![term], Sort::Int)
    }

    pub fn trigger(&mut self, term: Term) -> Term {
        if self.is_open(term) {
            self.raw(Op::Trigger, vec![term], self.sort(term))
        } else {
            term
        }
    }

    pub fn forall(&mut self, bound: &[Term], body: Term) -> Term {
        let used: Vec<Term> = bound
            .iter()
            .copied()
            .filter(|&it| self.mentions(body, it))
            .collect();
        if used.is_empty() {
            return body;
        }
        self.raw(Op::Forall, [vec![body], used].concat(), Sort::Bool)
    }

    /// The same operator on other arguments.
    pub fn rebuilt(&mut self, term: Term, args: Vec<Term>) -> Term {
        let (op, sort) = (self.op(term), self.sort(term));
        match op {
            Op::Not => self.not(args[0]),
            Op::And | Op::Or => self.and_or(op, &args),
            Op::Ite => self.ite(args[0], args[1], args[2]),
            Op::Eq => self.eq(args[0], args[1]),
            Op::Lt | Op::Le => self.compare(op, args[0], args[1]),
            Op::Add => args[1..].iter().fold(args[0], |sum, &it| self.add(sum, it)),
            Op::Mul => self.mul(args[0], args[1]),
            Op::Div | Op::Mod => self.division(op, args[0], args[1]),
            Op::Build(case) => self.build(sort, case, args),
            Op::Part(case, at) => self.part(args[0], case, at),
            Op::Is(case) => self.is(case, args[0]),
            Op::Discriminant => self.discriminant(args[0]),
            Op::Length => self.length(args[0]),
            Op::At => self.at(args[0], args[1]),
            Op::SameItems => self.same(args[0], args[1]),
            Op::Forall => self.forall(&args[1..], args[0]),
            Op::Trigger => self.trigger(args[0]),
            _ => self.raw(op, args, sort),
        }
    }

    pub fn replaced(&mut self, term: Term, map: &mut HashMap<Term, Term>) -> Term {
        if let Some(&done) = map.get(&term) {
            return done;
        }
        if !self.is_open(term) {
            return term;
        }
        let args = self
            .node(term)
            .args
            .clone()
            .into_iter()
            .map(|it| self.replaced(it, map))
            .collect();
        let done = self.rebuilt(term, args);
        map.insert(term, done);
        done
    }

    /// Replaces the largest subterms that don't depend on `bound` by placeholders. Returns the body
    /// and those subterms.
    pub fn lifted(&mut self, body: Term, bound: Term) -> (Term, Vec<Term>) {
        fn walk(
            terms: &mut Terms,
            term: Term,
            inner: &mut Vec<Term>,
            map: &mut HashMap<Term, Term>,
            filled: &mut Vec<Term>,
        ) -> Term {
            if let Some(&done) = map.get(&term) {
                return done;
            }
            let op = terms.op(term);
            let done = if matches!(op, Op::Int(_) | Op::Bool(_))
                || op == Op::Build(0) && terms.node(term).args.is_empty()
            {
                term
            } else if !inner.iter().any(|&it| terms.mentions(term, it)) {
                filled.push(term);
                terms.placeholder(filled.len() as u32, terms.sort(term))
            } else if let Op::Bound(_) = op {
                term
            } else {
                let args = terms.node(term).args.clone();
                if op == Op::Forall {
                    inner.extend(&args[1..]);
                }
                let args = args
                    .into_iter()
                    .map(|it| walk(terms, it, inner, map, filled))
                    .collect();
                terms.rebuilt(term, args)
            };
            map.insert(term, done);
            done
        }
        let index = self.placeholder(0, Sort::Int);
        let mut filled = vec![];
        let body = walk(
            self,
            body,
            &mut vec![bound],
            &mut HashMap::from([(bound, index)]),
            &mut filled,
        );
        (body, filled)
    }
}

#[cfg(test)]
mod tests;
