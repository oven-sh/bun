//! Each random term is built twice, as written and simplified. Where the first has a value, the
//! second has the same.
use super::*;
use crate::evaluate::{Definition, Evaluator};
use crate::obligations::{Fact, Goal, GoalKind, Obligations};
use crate::refusal::Failure;
use crate::{Options, Why};

#[derive(Clone, PartialEq, Debug)]
enum Value {
    Bool(bool),
    Int(i128),
    List(Vec<Value>),
    Data(u32, Vec<Value>),
}

struct Rng(u64);

impl Rng {
    fn below(&mut self, count: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 33) as usize % count
    }

    fn wide(&mut self) -> i128 {
        let bits = (0..4).fold(0i128, |all, _| all << 31 ^ self.below(1 << 31) as i128);
        [
            bits >> self.below(124),
            -(bits >> self.below(124)),
            i128::MAX,
            i128::MIN,
            0,
            -1,
        ][self.below(9) % 6]
    }
}

const LIST: Sort = Sort::List(0);
/// The data sorts: one variant, three variants of which two have fields, two variants without
/// fields.
const SORTS: [Sort; 6] = [
    Sort::Bool,
    Sort::Int,
    LIST,
    Sort::Data(0),
    Sort::Data(1),
    Sort::Data(2),
];

fn with_sorts() -> Terms {
    let mut terms = Terms::new();
    terms.lists.push(ListSort {
        item: Sort::Int,
        range: Some(((-9).into(), 9.into())),
    });
    let case = |tag: i128, parts: &[Sort]| Case {
        name: String::new(),
        discriminant: tag.into(),
        parts: parts.iter().map(|&it| (String::new(), it)).collect(),
    };
    let all = [
        vec![case(0, &[Sort::Int, Sort::Bool])],
        vec![
            case(2, &[]),
            case(0, &[Sort::Int]),
            case(-1, &[LIST, Sort::Data(0)]),
        ],
        vec![case(1, &[]), case(0, &[])],
    ];
    terms.data.extend(all.map(|cases| DataSort { cases }));
    terms
}

fn value(terms: &Terms, rng: &mut Rng, sort: Sort) -> Value {
    match sort {
        Sort::Bool => Value::Bool(rng.below(2) == 0),
        Sort::List(_) => Value::List(
            (0..rng.below(3))
                .map(|_| value(terms, rng, Sort::Int))
                .collect(),
        ),
        Sort::Data(data) => {
            let cases = &terms.data[data as usize].cases;
            let case = rng.below(cases.len());
            Value::Data(
                case as u32,
                cases[case]
                    .parts
                    .iter()
                    .map(|it| value(terms, rng, it.1))
                    .collect(),
            )
        }
        _ => Value::Int(rng.below(6) as i128 - 2),
    }
}

/// `None` where the operator is unspecified for these arguments.
fn meaning(terms: &Terms, term: Term, given: &[Value]) -> Option<Value> {
    use Value::{Bool, Data, Int, List};
    let node = terms.node(term);
    let args: Vec<Option<Value>> = node
        .args
        .iter()
        .map(|&it| meaning(terms, it, given))
        .collect();
    match (node.op, &args[..]) {
        (Op::Ite, [Some(test), then, otherwise]) => {
            return if *test == Bool(true) { then } else { otherwise }.clone();
        }
        (Op::And | Op::Or, _) if args.contains(&Some(Bool(node.op == Op::Or))) => {
            return Some(Bool(node.op == Op::Or));
        }
        _ => {}
    }
    let args: Vec<Value> = args.into_iter().collect::<Option<_>>()?;
    if node.sort == LIST
        && node.op != Op::Slice
        && args.iter().any(|it| matches!(it, Int(it) if it.abs() > 9))
    {
        return None;
    }
    let place = |it: &i128| usize::try_from(*it).ok();
    Some(match (node.op, &args[..]) {
        (Op::Bool(it), _) => Bool(it),
        (Op::Int(it), _) => Int(it.small()?),
        (Op::Unknown(it), _) => given[it as usize].clone(),
        (Op::Not, [Bool(it)]) => Bool(!it),
        (Op::And | Op::Or, _) => Bool(node.op == Op::And),
        (Op::Eq | Op::SameItems, [one, other]) => Bool(one == other),
        (Op::Lt, [Int(one), Int(other)]) => Bool(one < other),
        (Op::Le, [Int(one), Int(other)]) => Bool(one <= other),
        (Op::Add, _) => Int(args.iter().try_fold(0i128, |sum, it| {
            if let Int(it) = it {
                sum.checked_add(*it)
            } else {
                None
            }
        })?),
        (Op::Mul, [Int(one), Int(other)]) => Int(one.checked_mul(*other)?),
        (Op::Div, [Int(one), Int(by)]) => Int(one.checked_div_euclid(*by)?),
        (Op::Mod, [Int(one), Int(by)]) => Int(one.checked_rem_euclid(*by)?),
        (Op::Build(case), _) => Data(case, args),
        (Op::Part(case, at), [Data(built, parts)]) if case == *built => parts[at as usize].clone(),
        (Op::Is(case), [Data(built, _)]) => Bool(case == *built),
        (Op::Discriminant, [Data(built, _)]) => Int(terms.cases(node.args[0])[*built as usize]
            .discriminant
            .small()?),
        (Op::Length, [List(all)]) => Int(all.len() as i128),
        (Op::At, [List(all), Int(at)]) => all.get(place(at)?)?.clone(),
        (Op::Empty | Op::Items, _) => List(args),
        (Op::Push, [List(all), item]) => List([all, std::slice::from_ref(item)].concat()),
        (Op::Slice, [List(all), Int(from), Int(to)]) => {
            List(all.get(place(from)?..place(to)?)?.to_vec())
        }
        (Op::Update, [List(all), Int(at), item]) => List(
            [
                all.get(..place(at)?)?,
                std::slice::from_ref(item),
                all.get(place(at)? + 1..)?,
            ]
            .concat(),
        ),
        (Op::Join, [List(one), List(other)]) => List([&one[..], other].concat()),
        (Op::Repeat, [item, Int(count)]) => List(vec![item.clone(); place(count)?]),
        _ => return None,
    })
}

/// A random term, as written and simplified.
fn random(
    terms: &mut Terms,
    rng: &mut Rng,
    unknowns: &[Term],
    sort: Sort,
    depth: u32,
) -> (Term, Term) {
    let (int, data) = (Sort::Int, SORTS[3 + rng.below(3)]);
    let any = SORTS[rng.below(6)];
    let cases = |terms: &Terms, of: Sort| {
        if let Sort::Data(it) = of {
            terms.data[it as usize].cases.len()
        } else {
            0
        }
    };
    let case = rng.below(cases(terms, data)) as u32;
    let mut steps = vec![(Op::Ite, vec![Sort::Bool, sort, sort])];
    for (of, it) in terms.data.iter().enumerate() {
        for (case, at) in it.cases.iter().enumerate().flat_map(|(case, it)| {
            (0..it.parts.len())
                .filter(|&at| it.parts[at].1 == sort)
                .map(move |at| (case, at))
        }) {
            steps.push((
                Op::Part(case as u32, at as u32),
                vec![Sort::Data(of as u32)],
            ));
        }
    }
    match sort {
        Sort::Bool => {
            steps.extend([Op::And, Op::Or].map(|it| (it, vec![sort; 2 + rng.below(2)])));
            steps.extend([Op::Lt, Op::Le, Op::Eq].map(|it| (it, vec![int, int])));
            steps.extend([
                (Op::Not, vec![sort]),
                (Op::Eq, vec![any, any]),
                (Op::SameItems, vec![any, any]),
                (Op::Is(case), vec![data]),
            ]);
        }
        Sort::List(_) => {
            steps.extend([
                (Op::Push, vec![sort, int]),
                (Op::Slice, vec![sort, int, int]),
                (Op::Update, vec![sort, int, int]),
            ]);
            steps.extend([
                (Op::Join, vec![sort, sort]),
                (Op::Repeat, vec![int, int]),
                (Op::Items, vec![int; rng.below(3)]),
            ]);
        }
        Sort::Data(it) => {
            let case = rng.below(cases(terms, sort));
            steps.push((
                Op::Build(case as u32),
                terms.data[it as usize].cases[case]
                    .parts
                    .iter()
                    .map(|it| it.1)
                    .collect(),
            ));
        }
        _ => {
            steps.extend(
                [Op::Add, Op::Add, Op::Mul, Op::Mul, Op::Div, Op::Mod]
                    .map(|it| (it, vec![int, int])),
            );
            steps.extend([
                (Op::Discriminant, vec![data]),
                (Op::Length, vec![LIST]),
                (Op::At, vec![LIST, int]),
            ]);
        }
    }
    if depth == 0 || rng.below(6) == 0 {
        let of_sort: Vec<Term> = unknowns
            .iter()
            .copied()
            .filter(|&it| terms.sort(it) == sort)
            .collect();
        let leaf = match (sort, rng.below(3)) {
            (Sort::Int, 0) => terms.int(rng.below(6) as i128 - 2),
            (Sort::Bool, 0) => terms.bool(rng.below(2) == 0),
            _ => of_sort[rng.below(of_sort.len())],
        };
        return (leaf, leaf);
    }
    let (op, sorts) = steps.swap_remove(rng.below(steps.len()));
    let (written, args): (Vec<Term>, Vec<Term>) = sorts
        .into_iter()
        .map(|it| random(terms, rng, unknowns, it, depth - 1))
        .unzip();
    let op = if op == Op::Items && args.is_empty() {
        Op::Empty
    } else {
        op
    };
    let is_lists = args.first().is_some_and(|&it| terms.sort(it) == LIST);
    let written = terms.raw(
        if op == Op::SameItems && !is_lists {
            Op::Eq
        } else {
            op
        },
        written,
        sort,
    );
    let simple = match op {
        Op::Push => terms.push(args[0], args[1]),
        Op::Slice => terms.slice(args[0], args[1], args[2]),
        Op::Join => terms.join(args[0], args[1]),
        Op::Items => terms.items(sort, args),
        Op::SameItems => terms.same(args[0], args[1]),
        Op::Eq if rng.below(2) == 0 => terms.eq_in_branches(args[0], args[1]),
        _ => terms.rebuilt(written, args),
    };
    (written, simple)
}

#[test]
fn simplification_keeps_the_value() {
    let (mut rng, mut compared) = (Rng(1), 0);
    for round in 0..40_000 {
        let mut terms = with_sorts();
        let unknowns: Vec<Term> = SORTS
            .iter()
            .chain(&SORTS)
            .map(|&it| terms.unknown("u", it))
            .collect();
        let sort = SORTS[rng.below(6)];
        let (written, simple) = random(&mut terms, &mut rng, &unknowns, sort, 1 + round % 5);
        for _ in 0..8 {
            let given: Vec<Value> = unknowns
                .iter()
                .map(|&it| value(&terms, &mut rng, terms.sort(it)))
                .collect();
            let Some(also_verify) = meaning(&terms, written, &given) else {
                continue;
            };
            assert_eq!(
                meaning(&terms, simple, &given),
                Some(also_verify),
                "round {round}"
            );
            compared += 1;
        }
    }
    assert!(compared > 100_000);
}

#[test]
fn big_matches_i128() {
    let mut rng = Rng(2);
    for _ in 0..200_000 {
        let (a, b) = (rng.wide(), rng.wide());
        let (x, y) = (Big::from(a), Big::from(b));
        assert_eq!(
            (x.cmp(&y), x.digits(), x.is_negative()),
            (a.cmp(&b), a.unsigned_abs().to_string(), a < 0)
        );
        let (sum, product) = (x.plus(y).unwrap(), x.times(y).unwrap());
        assert!(
            a.checked_add(b).is_none_or(|it| sum == it.into())
                && a.checked_mul(b).is_none_or(|it| product == it.into())
        );
        assert_eq!(
            (sum.plus(y.negated()), product.plus(product.negated())),
            (Some(x), Some(Big::ZERO))
        );
        let next = b.checked_add(1).map(|it| x.times(it.into()).unwrap());
        assert!(next.is_none_or(|it| product.plus(x) == Some(it)));
        if let Some((whole, rest)) = x.divided(y) {
            assert!(Big::ZERO <= rest && rest < Big::new(false, b.unsigned_abs()));
            assert_eq!(whole.times(y).unwrap().plus(rest), Some(x));
        }
    }
    let most = Big::power_of_two(255);
    assert_eq!(
        most.digits(),
        "57896044618658097711785492504343953926634992332820282019728792003956564819968"
    );
    assert_eq!((most.plus(most), most.times(2.into())), (None, None));
}

fn as_term(terms: &mut Terms, value: &Value, sort: Sort) -> Term {
    match (value, sort) {
        (Value::Bool(it), _) => terms.bool(*it),
        (Value::Int(it), _) => terms.int(*it),
        (Value::List(all), _) => {
            let all = all.iter().map(|it| as_term(terms, it, Sort::Int)).collect();
            terms.items(sort, all)
        }
        (Value::Data(case, parts), Sort::Data(data)) => {
            let sorts: Vec<Sort> = terms.data[data as usize].cases[*case as usize]
                .parts
                .iter()
                .map(|it| it.1)
                .collect();
            let parts = parts
                .iter()
                .zip(sorts)
                .map(|(it, sort)| as_term(terms, it, sort))
                .collect();
            terms.build(sort, *case, parts)
        }
        _ => unreachable!("no such value"),
    }
}

#[test]
fn solver_never_proves_a_wrong_value() {
    let solver = std::env::var("MORDANT_Z3").unwrap_or("z3".into()).into();
    let options = Options {
        solver,
        rlimit: 200_000,
        jobs: 1,
        smt_dir: None,
        cache: None,
    };
    let (mut rng, mut right) = (Rng(3), 0);
    for round in 0..60 {
        let (mut terms, mut goals) = (with_sorts(), vec![]);
        let unknowns: Vec<Term> = SORTS
            .iter()
            .chain(&SORTS)
            .map(|&it| terms.unknown("u", it))
            .collect();
        let given: Vec<Value> = unknowns
            .iter()
            .map(|&it| value(&terms, &mut rng, terms.sort(it)))
            .collect();
        let mut fact = |(&it, value)| {
            let value = as_term(&mut terms, value, SORTS[it % 6]);
            Fact {
                path: vec![],
                claim: terms.eq(unknowns[it], value),
                candidate: None,
            }
        };
        let facts: Vec<Fact> = (0..12)
            .collect::<Vec<usize>>()
            .iter()
            .zip(&given)
            .map(&mut fact)
            .collect();
        while goals.len() < 40 {
            let sort = SORTS[rng.below(6)];
            let (written, _) = random(&mut terms, &mut rng, &unknowns, sort, 1 + round % 4);
            let Some(also_verify) = meaning(&terms, written, &given) else {
                continue;
            };
            let also_verify = as_term(&mut terms, &also_verify, sort);
            let holds = terms.raw(
                if sort == LIST { Op::SameItems } else { Op::Eq },
                vec![written, also_verify],
                Sort::Bool,
            );
            let fails = terms.raw(Op::Not, vec![holds], Sort::Bool);
            for claim in [holds, fails] {
                goals.push(Goal {
                    path: vec![],
                    claim,
                    facts: 12,
                    kind: GoalKind::Required,
                    at: goals.len() as u32,
                    clause: None,
                    failure: Failure::Assertion,
                });
            }
        }
        let left = crate::solver::verify(
            Obligations {
                terms,
                facts,
                goals,
                candidates: 0,
                terminations: vec![],
                inputs: vec![],
            },
            "test",
            &options,
        );
        assert!(
            left.iter().all(|it| !matches!(it.why, Why::Solver(_))),
            "{}",
            left[0].why
        );
        assert_eq!(
            left.iter().filter(|it| it.at % 2 == 1).count(),
            20,
            "round {round}"
        );
        right += 40 - left.len();
    }
    assert!(right > 800, "{right}");
}

#[test]
fn solver_never_refutes_an_evaluation() {
    let solver = std::env::var("MORDANT_Z3").unwrap_or("z3".into()).into();
    let options = Options {
        solver,
        rlimit: 200_000,
        jobs: 1,
        smt_dir: None,
        cache: None,
    };
    let (mut rng, mut confirmed) = (Rng(7), 0);
    for round in 0..60 {
        let (mut terms, mut goals) = (with_sorts(), vec![]);
        let mut leaves = vec![];
        for sort in [SORTS, SORTS].concat() {
            let leaf = value(&terms, &mut rng, sort);
            leaves.push(as_term(&mut terms, &leaf, sort));
        }
        while goals.len() < 40 {
            let (written, _) = random(&mut terms, &mut rng, &leaves, Sort::Bool, 2 + round % 4);
            let Some(found) = Evaluator::new(&terms).truth(written) else {
                continue;
            };
            let expected = meaning(&terms, written, &[]);
            assert!(expected.is_none_or(|it| it == Value::Bool(found)));
            let not = terms.raw(Op::Not, vec![written], Sort::Bool);
            for claim in if found {
                [written, not]
            } else {
                [not, written]
            } {
                goals.push(Goal {
                    path: vec![],
                    claim,
                    facts: 0,
                    kind: GoalKind::Required,
                    at: goals.len() as u32,
                    clause: None,
                    failure: Failure::Assertion,
                });
            }
        }
        let obligations = Obligations {
            terms,
            facts: vec![],
            goals,
            candidates: 0,
            terminations: vec![],
            inputs: vec![],
        };
        let left = crate::solver::verify(obligations, "test", &options);
        let wrong = left.iter().filter(|it| it.at % 2 == 1);
        assert_eq!(wrong.count(), 20, "round {round}");
        confirmed += 40 - left.len();
    }
    assert!(confirmed > 1_000, "{confirmed}");
}

#[test]
fn definitions_are_evaluated() {
    let mut terms = with_sorts();
    let define = |terms: &mut Terms, count, result, definition| {
        let symbol = terms.symbol("f", vec![Sort::Int; count], result);
        terms.definitions.insert(symbol, definition);
        symbol
    };
    let equals = |terms: &mut Terms, symbol, args: [i128; 2], expected| {
        let args = args.map(|it| terms.int(it)).to_vec();
        let applied = terms.apply(symbol, args);
        let claim = terms.eq(applied, expected);
        Evaluator::new(terms).truth(claim)
    };
    let (signed, unsigned) = (Definition::BitAnd(8, true), Definition::BitAnd(8, false));
    let signed = define(&mut terms, 2, Sort::Int, signed);
    let unsigned = define(&mut terms, 2, Sort::Int, unsigned);
    for (a, b) in (-130..260).flat_map(|a| [(a, -128), (a, -3), (a, 90), (a, 255)]) {
        let expected = terms.int(a & b);
        let fits = [a, b].iter().all(|&it| i8::try_from(it).is_ok());
        let found = equals(&mut terms, signed, [a, b], expected);
        assert_eq!(found, fits.then_some(true));
        let fits = [a, b].iter().all(|&it| u8::try_from(it).is_ok());
        let found = equals(&mut terms, unsigned, [a, b], expected);
        assert_eq!(found, fits.then_some(true));
    }
    let params = vec![terms.bound(Sort::Int), terms.bound(Sort::Int)];
    let (premise, body) = (
        terms.le(params[1], params[0]),
        terms.sub(params[0], params[1]),
    );
    let difference = Definition::Body {
        params: params.clone(),
        premise,
        body,
    };
    let (difference, two) = (define(&mut terms, 2, Sort::Int, difference), terms.int(2));
    assert_eq!(equals(&mut terms, difference, [5, 3], two), Some(true));
    assert_eq!(equals(&mut terms, difference, [5, 4], two), Some(false));
    assert_eq!(equals(&mut terms, difference, [3, 5], two), None);
    let index = terms.bound(Sort::Int);
    let body = terms.mul(index, index);
    let squares = Definition::FromFn {
        params,
        index,
        body,
    };
    let squares = define(&mut terms, 2, LIST, squares);
    let items = [0, 1, 4].map(|it| terms.int(it)).to_vec();
    let items = terms.items(LIST, items);
    assert_eq!(equals(&mut terms, squares, [0, 3], items), Some(true));
    assert_eq!(equals(&mut terms, squares, [0, 2], items), Some(false));
    // A negative length, and an item that is out of range.
    assert_eq!(equals(&mut terms, squares, [0, -1], items), None);
    assert_eq!(equals(&mut terms, squares, [0, 5], items), None);
}

#[test]
fn an_item_out_of_range_is_not_read_back() {
    let mut terms = with_sorts();
    let (item, range) = (Sort::Int, None);
    terms.lists.push(ListSort { item, range });
    let (any, wide) = (terms.unknown("", LIST), terms.unknown("", Sort::List(1)));
    let zero = terms.int(0);
    let unfit = [
        terms.int(10),
        terms.int(-10),
        terms.length(any),
        terms.at(wide, zero),
    ];
    for item in unfit {
        let list = terms.items(LIST, vec![item, zero]);
        let (found, same) = (terms.at(list, zero), terms.same(any, list));
        assert_eq!((terms.op(found), terms.op(same)), (Op::At, Op::SameItems));
    }
}
