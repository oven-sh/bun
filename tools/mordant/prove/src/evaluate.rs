//! Evaluates terms without unknowns. Each result also follows from the axioms that the solver gets.
use crate::big::Big;
use crate::bits::bits_of;
use crate::obligations::{GoalKind, Obligations};
use crate::refusal::Failure;
use crate::sorts::range;
use crate::term::{FALSE, Op, Sort, TRUE, Term, Terms};
use std::collections::HashMap;
use std::rc::Rc;

/// The limit for all goals of a function.
const MAX_STEPS: u64 = 5_000_000;
const MAX_CALL_DEPTH: u32 = 5_000;
const MAX_ITEMS: usize = 1 << 20;

/// How to evaluate a symbol.
pub enum Definition {
    /// Equal to the body if the premise holds.
    Body {
        params: Vec<Term>,
        premise: Term,
        body: Term,
    },
    /// On two integers of this width and signedness.
    BitAnd(u32, bool),
    /// The list of the values of the body. The first two parameters are 0 and the length.
    FromFn {
        params: Vec<Term>,
        index: Term,
        body: Term,
    },
}

/// Decides the goals that can be evaluated, and returns how many are true. It recurses over terms
/// and definitions, so it needs the large stack of a worker thread.
pub fn decide(obligations: &mut Obligations) -> usize {
    let mut evaluator = Evaluator::new(&obligations.terms);
    let mut proved = 0;
    for goal in &mut obligations.goals {
        if goal.kind != GoalKind::Required || [TRUE, FALSE].contains(&goal.claim) {
            continue;
        }
        let Some(holds) = evaluator.truth(goal.claim) else {
            continue;
        };
        goal.claim = obligations.terms.bool(holds);
        proved += usize::from(holds);
        if let Some(index) = evaluator.failing_index.take().filter(|_| !holds) {
            goal.failure = Failure::AtIndex(Box::new(goal.failure.clone()), index);
        }
    }
    proved
}

#[derive(Clone, PartialEq)]
enum Value {
    Bool(bool),
    Int(Big),
    Data(u32, Rc<[Value]>),
    List(Items),
}

#[derive(Clone)]
struct Items {
    all: Rc<[Value]>,
    from: usize,
    to: usize,
}

impl Items {
    fn get(&self) -> &[Value] {
        &self.all[self.from..self.to]
    }
}

impl PartialEq for Items {
    fn eq(&self, other: &Items) -> bool {
        self.get() == other.get()
    }
}

impl Value {
    fn of_items(all: Vec<Value>) -> Value {
        Value::List(Items {
            from: 0,
            to: all.len(),
            all: all.into(),
        })
    }

    fn bool(self) -> Option<bool> {
        if let Value::Bool(it) = self {
            Some(it)
        } else {
            None
        }
    }

    fn int(self) -> Option<Big> {
        if let Value::Int(it) = self {
            Some(it)
        } else {
            None
        }
    }

    fn list(self) -> Option<Items> {
        if let Value::List(it) = self {
            Some(it)
        } else {
            None
        }
    }

    fn index(self) -> Option<usize> {
        usize::try_from(self.int()?.unsigned()?).ok()
    }
}

type Known = HashMap<Term, Option<Value>>;

pub struct Evaluator<'a> {
    terms: &'a Terms,
    /// Values of terms without bound variables.
    closed: Known,
    /// Results of calls with integer arguments.
    results: HashMap<(u32, Vec<Big>), Value>,
    /// The index at which the last false `forall` fails.
    failing_index: Option<i128>,
    steps_left: u64,
    depth: u32,
}

impl<'a> Evaluator<'a> {
    pub fn new(terms: &'a Terms) -> Evaluator<'a> {
        Evaluator {
            terms,
            closed: Known::new(),
            results: HashMap::new(),
            failing_index: None,
            steps_left: MAX_STEPS,
            depth: 0,
        }
    }

    pub fn truth(&mut self, term: Term) -> Option<bool> {
        let is_constant = self.terms.is_older_than(term, 0);
        is_constant.then(|| self.value(term, &mut Known::new())?.bool())?
    }

    fn value(&mut self, term: Term, bound: &mut Known) -> Option<Value> {
        let terms = self.terms;
        match terms.op(term) {
            Op::Bool(it) => return Some(Value::Bool(it)),
            Op::Int(it) => return Some(Value::Int(it)),
            _ => {}
        }
        let is_open = terms.is_open(term);
        if let Some(found) = if is_open { &*bound } else { &self.closed }.get(&term) {
            return found.clone();
        }
        self.steps_left = self.steps_left.checked_sub(1)?;
        let found = self.computed(term, bound);
        if is_open { bound } else { &mut self.closed }.insert(term, found.clone());
        found
    }

    fn values(&mut self, all: &[Term], bound: &mut Known) -> Option<Vec<Value>> {
        all.iter().map(|&it| self.value(it, bound)).collect()
    }

    /// The axioms say nothing about an item outside the range of the item type.
    fn list(&mut self, sort: Sort, all: Vec<Value>) -> Option<Value> {
        let Sort::List(sort) = sort else { return None };
        self.steps_left = self.steps_left.checked_sub(all.len() as u64)?;
        let fits = |(least, most)| {
            let mut all = all.iter();
            all.all(|it| matches!(*it, Value::Int(it) if least <= it && it <= most))
        };
        (self.terms.lists[sort as usize].range.is_none_or(fits) && all.len() <= MAX_ITEMS)
            .then(|| Value::of_items(all))
    }

    fn computed(&mut self, term: Term, bound: &mut Known) -> Option<Value> {
        let node = self.terms.node(term);
        let args = &node.args[..];
        match node.op {
            Op::And | Op::Or => {
                let (deciding, mut is_known) = (node.op == Op::Or, true);
                for &it in args {
                    match self.value(it, bound).and_then(Value::bool) {
                        Some(it) if it == deciding => return Some(Value::Bool(deciding)),
                        found => is_known &= found.is_some(),
                    }
                }
                return is_known.then_some(Value::Bool(!deciding));
            }
            Op::Ite => {
                let test = self.value(args[0], bound)?.bool()?;
                return self.value(args[if test { 1 } else { 2 }], bound);
            }
            Op::Forall => return self.for_all(args, bound).map(Value::Bool),
            _ => {}
        }
        let mut values = self.values(args, bound)?;
        let mut next = values.clone().into_iter();
        let mut next = || next.next();
        Some(match node.op {
            Op::Trigger => next()?,
            Op::Apply(symbol) => self.applied(symbol, node.sort, values)?,
            Op::Not => Value::Bool(!next()?.bool()?),
            Op::Eq | Op::SameItems => Value::Bool(values[0] == values[1]),
            Op::Lt => Value::Bool(next()?.int()? < next()?.int()?),
            Op::Le => Value::Bool(next()?.int()? <= next()?.int()?),
            Op::Add => {
                let mut all = values.into_iter();
                Value::Int(all.try_fold(Big::ZERO, |sum, it| sum.plus(it.int()?))?)
            }
            Op::Mul => Value::Int(next()?.int()?.times(next()?.int()?)?),
            Op::Div => Value::Int(next()?.int()?.divided(next()?.int()?)?.0),
            Op::Mod => Value::Int(next()?.int()?.divided(next()?.int()?)?.1),
            Op::Build(case) => Value::Data(case, values.into()),
            Op::Part(..) | Op::Is(_) | Op::Discriminant => {
                let Value::Data(built, parts) = next()? else {
                    return None;
                };
                match node.op {
                    Op::Part(case, at) if case == built => parts[at as usize].clone(),
                    Op::Is(case) => Value::Bool(case == built),
                    Op::Discriminant => {
                        Value::Int(self.terms.cases(args[0])[built as usize].discriminant)
                    }
                    _ => return None,
                }
            }
            Op::Length => Value::Int((next()?.list()?.get().len() as i128).into()),
            Op::At => next()?.list()?.get().get(next()?.index()?)?.clone(),
            Op::Empty | Op::Items => self.list(node.sort, values)?,
            Op::Push => {
                let all = [next()?.list()?.get(), &values[1..]].concat();
                self.list(node.sort, all)?
            }
            Op::Slice => {
                let (list, from, to) = (next()?.list()?, next()?.index()?, next()?.index()?);
                list.get().get(from..to)?;
                Value::List(Items {
                    from: list.from + from,
                    to: list.from + to,
                    all: list.all,
                })
            }
            Op::Update => {
                let mut all = next()?.list()?.get().to_vec();
                *all.get_mut(next()?.index()?)? = values.pop()?;
                self.list(node.sort, all)?
            }
            Op::Join => {
                let all = [next()?.list()?.get(), next()?.list()?.get()].concat();
                self.list(node.sort, all)?
            }
            Op::Repeat => {
                let (item, count) = (next()?, next()?.index()?);
                self.list(
                    node.sort,
                    vec![item; Some(count).filter(|&it| it <= MAX_ITEMS)?],
                )?
            }
            _ => return None,
        })
    }

    fn for_all(&mut self, args: &[Term], bound: &mut Known) -> Option<bool> {
        let &[body, index] = args else { return None };
        let (least, most) = self.terms.quantified_range(body, index)?;
        let from = self.value(least, bound)?.int()?.small()?;
        let to = self.value(most, bound)?.int()?.small()?;
        if to.checked_sub(from)? > self.steps_left.into() {
            return None;
        }
        let terms = self.terms;
        let mut inner = bound.clone();
        inner.retain(|&it, _| matches!(terms.op(it), Op::Bound(_)));
        for at in from..to {
            self.steps_left = self.steps_left.checked_sub(1)?;
            let mut inner = inner.clone();
            inner.insert(index, Some(Value::Int(at.into())));
            if !self.value(body, &mut inner)?.bool()? {
                self.failing_index = Some(at);
                return Some(false);
            }
        }
        Some(true)
    }

    fn applied(&mut self, symbol: u32, result: Sort, args: Vec<Value>) -> Option<Value> {
        let definition = self.terms.definitions.get(&symbol)?;
        let numbers: Option<Vec<Big>> = args.iter().map(|it| it.clone().int()).collect();
        let key = numbers.map(|it| (symbol, it));
        if let Some(known) = key.as_ref().and_then(|it| self.results.get(it)) {
            return Some(known.clone());
        }
        if self.depth == MAX_CALL_DEPTH {
            return None;
        }
        self.depth += 1;
        let found = self.by_definition(definition, result, args);
        self.depth -= 1;
        self.results.extend(key.zip(found.clone()));
        found
    }

    fn by_definition(&mut self, of: &Definition, result: Sort, args: Vec<Value>) -> Option<Value> {
        let given = |params: &[Term]| -> Known {
            let args = args.iter().cloned().map(Some);
            params.iter().copied().zip(args).collect()
        };
        match *of {
            Definition::Body {
                ref params,
                premise,
                body,
            } => {
                let mut bound = given(params);
                let holds = self.value(premise, &mut bound)?.bool()?;
                holds.then(|| self.value(body, &mut bound))?
            }
            Definition::BitAnd(bits, signed) => {
                let of = |at: usize| bits_of(args[at].clone().int()?, (bits, signed));
                let both = Big::new(false, of(0)? & of(1)?);
                let wrapped = both.plus(Big::power_of_two(bits).negated())?;
                Some(Value::Int(if range(bits, signed).1 < both {
                    wrapped
                } else {
                    both
                }))
            }
            Definition::FromFn {
                ref params,
                index,
                body,
            } => {
                let (from, to) = (args[0].clone().index()?, args[1].clone().index()?);
                let mut items = vec![];
                for at in from..Some(to).filter(|&it| it <= MAX_ITEMS)? {
                    self.steps_left = self.steps_left.checked_sub(1)?;
                    let mut bound = given(params);
                    bound.insert(index, Some(Value::Int((at as i128).into())));
                    items.push(self.value(body, &mut bound)?);
                }
                self.list(result, items)
            }
        }
    }
}

impl Terms {
    /// A half-open range outside of which the body is true.
    fn quantified_range(&self, body: Term, index: Term) -> Option<(Term, Term)> {
        let parts = |it: Term, op| match self.op(it) == op {
            true => self.node(it).args.clone(),
            false => vec![it],
        };
        let (mut from, mut to) = (None, None);
        for disjunct in parts(body, Op::Or) {
            let is_negated = self.op(disjunct) == Op::Not;
            let tests = match is_negated {
                true => parts(self.arg(disjunct, 0), Op::And),
                false => vec![disjunct],
            };
            for test in tests {
                let &[one, other] = &self.node(test).args[..] else {
                    continue;
                };
                let is_limit = |it, limit| it == index && !self.mentions(limit, index);
                match (is_negated, self.op(test)) {
                    (true, Op::Le) if is_limit(other, one) => from = from.or(Some(one)),
                    (true, Op::Lt) if is_limit(one, other) => to = to.or(Some(other)),
                    (false, Op::Lt) if is_limit(one, other) => from = from.or(Some(other)),
                    (false, Op::Le) if is_limit(other, one) => to = to.or(Some(one)),
                    _ => {}
                }
            }
        }
        from.zip(to)
    }
}
