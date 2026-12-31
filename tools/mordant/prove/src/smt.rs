//! Prints formulas as SMT-LIB.
use crate::big::Big;
use crate::term::{Op, Sort, Term, Terms};
use crate::triggers;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

/// The items of a longer list literal are only sent for goals that fail without them.
const MAX_EAGER_ITEMS: usize = 300;
/// The items of a longer list literal are never sent.
const MAX_ITEMS: usize = 5_000;

pub struct Printer {
    pub terms: Terms,
    /// Declarations, definitions and axioms that each solver process gets when it starts.
    pub preamble: String,
    /// Axioms that slow the solver down. Sent only when retrying a goal or searching for an input.
    pub slow_axioms: String,
    /// The axioms of the function symbols.
    pub definitions: String,
    /// Axioms that let the solver unfold a recursive definition any number of times.
    pub unfolding: String,
    /// A product of two non-constant terms, or a division by a non-constant term, occurs.
    pub is_nonlinear: bool,
    names: HashMap<Term, String>,
    placeholders: HashMap<Term, String>,
    declared: HashSet<String>,
    queued_axioms: Vec<Term>,
}

pub fn sort_name(sort: Sort) -> String {
    match sort {
        Sort::Bool => "Bool".into(),
        Sort::Int => "Int".into(),
        Sort::List(it) => format!("L{it}"),
        Sort::Data(it) => format!("D{it}"),
        Sort::Opaque(it) => format!("O{it}"),
    }
}

pub fn number(value: Big) -> String {
    if value.is_negative() {
        format!("(- {})", value.digits())
    } else {
        value.digits()
    }
}

fn plain(name: &str) -> String {
    name.chars()
        .take(40)
        .map(|it| if it.is_ascii_alphanumeric() { it } else { '_' })
        .collect()
}

impl Printer {
    pub fn new(terms: Terms) -> Printer {
        let (names, placeholders, declared) = Default::default();
        let mut text = Printer {
            terms,
            preamble: String::new(),
            slow_axioms: String::new(),
            definitions: String::new(),
            unfolding: String::new(),
            is_nonlinear: false,
            names,
            placeholders,
            declared,
            queued_axioms: vec![],
        };
        text.declare_sorts();
        text
    }

    fn is_new(&mut self, key: String) -> bool {
        self.declared.insert(key)
    }

    fn sort(&mut self, sort: Sort) -> String {
        let name = sort_name(sort);
        if matches!(sort, Sort::Opaque(_)) && self.is_new(name.clone()) {
            writeln!(self.preamble, "(declare-sort {name} 0)").unwrap();
        }
        name
    }

    fn declare_sorts(&mut self) {
        for list in 0..self.terms.lists.len() {
            writeln!(self.preamble, "(declare-sort L{list} 0)").unwrap();
        }
        let (mut declarations, mut bodies) = (String::new(), String::new());
        for data in 0..self.terms.data.len() {
            write!(declarations, "(D{data} 0)").unwrap();
            bodies.push('(');
            for case in 0..self.terms.data[data].cases.len() {
                write!(bodies, "(c{data}_{case}").unwrap();
                for at in 0..self.terms.data[data].cases[case].parts.len() {
                    let sort = self.sort(self.terms.data[data].cases[case].parts[at].1);
                    write!(bodies, " (p{data}_{case}_{at} {sort})").unwrap();
                }
                bodies.push(')');
            }
            bodies.push_str(")\n");
        }
        if !declarations.is_empty() {
            writeln!(
                self.preamble,
                "(declare-datatypes ({declarations}) ({bodies}))"
            )
            .unwrap();
        }
    }

    /// Defines a closed term and all that it depends on.
    pub fn define(&mut self, term: Term) {
        self.show(term, &HashMap::new(), false);
        while let Some(axiom) = self.queued_axioms.pop() {
            if let Some(reversed) = triggers::reversed(&mut self.terms, axiom) {
                let reversed = self.show(reversed, &HashMap::new(), false);
                writeln!(self.unfolding, "(assert {reversed})").unwrap();
            }
            let axiom = self.show(axiom, &HashMap::new(), false);
            writeln!(self.definitions, "(assert {axiom})").unwrap();
        }
    }

    pub fn name(&self, defined: Term) -> &str {
        &self.names[&defined]
    }

    fn show(&mut self, term: Term, shared: &HashMap<Term, String>, in_trigger: bool) -> String {
        if let Some(name) = shared.get(&term) {
            return name.clone();
        }
        if self.terms.is_open(term) {
            return self.compound(term, shared, in_trigger);
        }
        let name = match self.names.get(&term) {
            Some(name) => name.clone(),
            None => {
                let mut text = self.compound(term, &HashMap::new(), false);
                if !self.terms.node(term).args.is_empty() && text.starts_with('(') {
                    let sort = self.sort(self.terms.sort(term));
                    writeln!(self.preamble, "(define-fun t{} () {sort} {text})", term.0).unwrap();
                    text = format!("t{}", term.0);
                }
                self.names.insert(term, text.clone());
                text
            }
        };
        if !in_trigger || self.terms.node(term).args.is_empty() {
            return name;
        }
        // A trigger may not contain boolean operators or `ite`, so a fresh constant replaces a
        // closed compound term.
        if !self.placeholders.contains_key(&term) {
            let sort = self.sort(self.terms.sort(term));
            writeln!(
                self.preamble,
                "(declare-const s{0} {sort})\n(assert (= s{0} {name}))",
                term.0
            )
            .unwrap();
            self.placeholders.insert(term, format!("s{}", term.0));
        }
        self.placeholders[&term].clone()
    }

    fn compound(&mut self, term: Term, shared: &HashMap<Term, String>, in_trigger: bool) -> String {
        let node = self.terms.node(term).clone();
        let first = node.args.first().map(|&it| self.terms.sort(it));
        let data = |sort: Option<Sort>| {
            if let Some(Sort::Data(it)) = sort {
                it
            } else {
                unreachable!("not a datatype")
            }
        };
        let head = match node.op {
            Op::Bool(value) => return value.to_string(),
            Op::Int(value) => return number(value),
            Op::Bound(_) => return format!("b{}", term.0),
            Op::Unknown(it) => {
                let name = format!("u{it}_{}", plain(&self.terms.unknowns[it as usize]));
                let sort = self.sort(node.sort);
                writeln!(self.preamble, "(declare-const {name} {sort})").unwrap();
                return name;
            }
            Op::Forall => return self.quantifier(term, shared),
            Op::Trigger => return self.show(node.args[0], shared, in_trigger),
            Op::Items
                if !self.terms.is_open(term)
                    && (node.args.len() > 16
                        || node
                            .args
                            .iter()
                            .all(|&it| self.terms.constant(it).is_some())) =>
            {
                return self.table(term);
            }
            Op::Apply(symbol) => self.symbol(symbol),
            Op::Not => "not".into(),
            Op::And => "and".into(),
            Op::Or => "or".into(),
            Op::Ite => "ite".into(),
            Op::Eq => "=".into(),
            Op::Lt => "<".into(),
            Op::Le => "<=".into(),
            Op::Add => "+".into(),
            Op::Mul | Op::Div | Op::Mod => {
                let fixed = node.args[usize::from(node.op != Op::Mul)];
                self.is_nonlinear |= self.terms.constant(fixed).is_none();
                match node.op {
                    Op::Mul => "*".into(),
                    Op::Div => "div".into(),
                    _ => "mod".into(),
                }
            }
            Op::Build(case) => format!("c{}_{case}", data(Some(node.sort))),
            Op::Part(case, at) => format!("p{}_{case}_{at}", data(first)),
            Op::Is(case) => format!("(_ is c{}_{case})", data(first)),
            Op::Discriminant => self.discriminant(data(first)),
            Op::Height => self.height(first.unwrap()),
            Op::Length | Op::At | Op::SameItems => self.list_operation(node.op, first.unwrap(), 0),
            Op::Empty | Op::Push | Op::Slice | Op::Update | Op::Join | Op::Repeat | Op::Items => {
                self.list_operation(node.op, node.sort, node.args.len())
            }
        };
        if node.args.is_empty() {
            return head;
        }
        let args: Vec<String> = node
            .args
            .iter()
            .map(|&it| self.show(it, shared, in_trigger))
            .collect();
        format!("({head} {})", args.join(" "))
    }

    fn symbol(&mut self, symbol: u32) -> String {
        let name = format!(
            "f{symbol}_{}",
            plain(&self.terms.symbols[symbol as usize].name)
        );
        if self.is_new(name.clone()) {
            let params = self.terms.symbols[symbol as usize].params.clone();
            let params: Vec<String> = params.into_iter().map(|it| self.sort(it)).collect();
            let result = self.sort(self.terms.symbols[symbol as usize].result);
            writeln!(
                self.preamble,
                "(declare-fun {name} ({}) {result})",
                params.join(" ")
            )
            .unwrap();
            self.queued_axioms
                .extend(&self.terms.symbols[symbol as usize].axioms);
        }
        name
    }

    fn quantifier(&mut self, term: Term, shared: &HashMap<Term, String>) -> String {
        let mut shared = shared.clone();
        shared.retain(|&it, _| {
            !self.terms.node(term).args[1..]
                .iter()
                .any(|&own| self.terms.mentions(it, own))
        });
        let shared = &shared;
        let (body, bound, triggers) = triggers::chosen(&mut self.terms, term);
        let mut head = String::new();
        for it in bound {
            let sort = self.sort(self.terms.sort(it));
            write!(head, "(b{} {sort})", it.0).unwrap();
        }
        let (mut inner, mut lets, mut closing) = (shared.clone(), String::new(), String::new());
        for it in self.repeated(body, shared) {
            let text = self.show(it, &inner, false);
            write!(lets, "(let ((x{} {text})) ", it.0).unwrap();
            closing.push(')');
            inner.insert(it, format!("x{}", it.0));
        }
        let body = format!("{lets}{}{closing}", self.show(body, &inner, false));
        if triggers.is_empty() {
            return format!("(forall ({head}) {body})");
        }
        let mut patterns = String::new();
        for parts in triggers {
            let parts: Vec<String> = parts
                .into_iter()
                .map(|it| self.show(it, &HashMap::new(), true))
                .collect();
            write!(patterns, " :pattern ({})", parts.join(" ")).unwrap();
        }
        format!("(forall ({head}) (! {body}{patterns} :qid q{}))", term.0)
    }

    /// The open terms that occur more than once outside inner quantifiers, subterms first.
    fn repeated(&self, body: Term, shared: &HashMap<Term, String>) -> Vec<Term> {
        fn walk(
            terms: &Terms,
            term: Term,
            shared: &HashMap<Term, String>,
            seen: &mut HashMap<Term, u32>,
            order: &mut Vec<Term>,
        ) {
            if !terms.is_open(term)
                || terms.node(term).args.is_empty()
                || shared.contains_key(&term)
            {
                return;
            }
            let count = seen.entry(term).or_insert(0);
            *count += 1;
            if *count == 1 {
                if terms.op(term) != Op::Forall {
                    terms
                        .node(term)
                        .args
                        .iter()
                        .for_each(|&it| walk(terms, it, shared, seen, order));
                }
                order.push(term);
            }
        }
        let (mut seen, mut order) = Default::default();
        walk(&self.terms, body, shared, &mut seen, &mut order);
        order.retain(|it| seen[it] > 1);
        order
    }

    fn discriminant(&mut self, data: u32) -> String {
        let name = format!("tag{data}");
        if self.is_new(name.clone()) {
            let cases = &self.terms.data[data as usize].cases;
            let mut body = number(cases[cases.len() - 1].discriminant);
            for (at, case) in cases.iter().enumerate().rev().skip(1) {
                body = format!(
                    "(ite ((_ is c{data}_{at}) v) {} {body})",
                    number(case.discriminant)
                );
            }
            writeln!(
                self.preamble,
                "(define-fun {name} ((v D{data})) Int {body})"
            )
            .unwrap();
        }
        name
    }

    fn height(&mut self, sort: Sort) -> String {
        let of = self.sort(sort);
        let name = format!("height{of}");
        if !self.is_new(name.clone()) {
            return name;
        }
        writeln!(self.preamble, "(declare-fun {name} ({of}) Int)").unwrap();
        self.axiom(
            &format!("(v {of})"),
            &format!("(<= 0 ({name} v))"),
            &[&format!("({name} v)")],
        );
        let has_height = |it: Sort| matches!(it, Sort::List(_) | Sort::Data(_));
        match sort {
            Sort::List(_) if has_height(self.terms.item_sort(sort)) => {
                let (inner, at) = (
                    self.height(self.terms.item_sort(sort)),
                    self.list_operation(Op::At, sort, 0),
                );
                let item = format!("({inner} ({at} l i))");
                let claim = format!("(=> (and (<= 0 i) (< i (len{of} l))) (< {item} ({name} l)))");
                self.axiom(&format!("(l {of}) (i Int)"), &claim, &[&item]);
            }
            Sort::Data(data) => {
                for case in 0..self.terms.data[data as usize].cases.len() {
                    let parts = self.terms.data[data as usize].cases[case].parts.clone();
                    for (at, part) in parts.iter().enumerate().filter(|it| has_height(it.1.1)) {
                        let part = format!("({} (p{data}_{case}_{at} v))", self.height(part.1));
                        let claim = format!("(=> ((_ is c{data}_{case}) v) (< {part} ({name} v)))");
                        self.axiom(&format!("(v {of})"), &claim, &[&part]);
                    }
                }
            }
            _ => {}
        }
        name
    }

    fn axiom(&mut self, bound: &str, claim: &str, triggers: &[&str]) {
        let patterns: String = triggers
            .iter()
            .map(|it| format!(" :pattern ({it})"))
            .collect();
        writeln!(
            self.preamble,
            "(assert (forall ({bound}) (! {claim}{patterns})))"
        )
        .unwrap();
    }

    /// The condition that `item` is in the range of the list's items.
    fn fits(&self, list: Sort, item: &str) -> String {
        let Sort::List(list) = list else {
            unreachable!("not a list")
        };
        match self.terms.lists[list as usize].range {
            Some((least, most)) => format!("(<= {} {item} {})", number(least), number(most)),
            None => "true".into(),
        }
    }

    /// A list literal, as a constant.
    fn table(&mut self, term: Term) -> String {
        fn choice(items: &[String], from: usize) -> String {
            let (low, high) = items.split_at(items.len() / 2);
            match items {
                [one] => one.clone(),
                _ => format!(
                    "(ite (< i {}) {} {})",
                    from + low.len(),
                    choice(low, from),
                    choice(high, from + low.len())
                ),
            }
        }
        let node = self.terms.node(term).clone();
        let (at, of, name) = (
            self.list_operation(Op::At, node.sort, 0),
            sort_name(node.sort),
            format!("k{}", term.0),
        );
        let items: Vec<String> = node
            .args
            .iter()
            .map(|&it| self.show(it, &HashMap::new(), false))
            .collect();
        writeln!(
            self.preamble,
            "(declare-const {name} {of})\n(assert (= (len{of} {name}) {}))",
            items.len()
        )
        .unwrap();
        let item = choice(&items, 0);
        let claim = format!(
            "(let ((x {item})) (=> (and (<= 0 i) (< i {}) {}) (= ({at} {name} i) x)))",
            items.len(),
            self.fits(node.sort, "x")
        );
        let (row, before) = (format!("({at} {name} i)"), self.preamble.len());
        self.axiom("(i Int)", &claim, &[&row]);
        if items.len() <= MAX_EAGER_ITEMS {
            return name;
        }
        let rows = self.preamble.split_off(before);
        if items.len() <= MAX_ITEMS {
            self.slow_axioms += &rows;
        }
        let numbers = node.args.iter().map(|&it| self.terms.constant(it));
        if let Some(numbers) = numbers.collect::<Option<Vec<Big>>>()
            && let (Some(&least), Some(&most)) = (numbers.iter().min(), numbers.iter().max())
        {
            let claim = format!(
                "(=> (and (<= 0 i) (< i {}) {} {}) (<= {} {row} {}))",
                items.len(),
                self.fits(node.sort, &number(least)),
                self.fits(node.sort, &number(most)),
                number(least),
                number(most)
            );
            self.axiom("(i Int)", &claim, &[&row]);
        }
        name
    }

    pub fn list_operation(&mut self, op: Op, list: Sort, count: usize) -> String {
        let l = sort_name(list);
        let item = self.sort(self.terms.item_sort(list));
        let (len, at, fits) = (format!("len{l}"), format!("at{l}"), self.fits(list, "x"));
        if self.is_new(len.clone()) {
            writeln!(self.preamble, "(declare-fun {len} ({l}) Int)\n(declare-fun {at} ({l} Int) {item})\n(declare-const empty{l} {l})").unwrap();
            writeln!(self.preamble, "(assert (= ({len} empty{l}) 0))").unwrap();
            self.axiom(
                &format!("(s {l})"),
                &format!("(and (<= 0 ({len} s)) (=> (= ({len} s) 0) (= s empty{l})))"),
                &[&format!("({len} s)")],
            );
            if fits != "true" {
                self.axiom(
                    &format!("(s {l}) (i Int)"),
                    &self.fits(list, &format!("({at} s i)")),
                    &[&format!("({at} s i)")],
                );
            }
        }
        let (name, params) = match op {
            Op::Length => return len,
            Op::At => return at,
            Op::Empty => return format!("empty{l}"),
            Op::Push => ("push".into(), format!("{l} {item}")),
            Op::Slice => ("slice".into(), format!("{l} Int Int")),
            Op::Update => ("update".into(), format!("{l} Int {item}")),
            Op::Join => ("join".into(), format!("{l} {l}")),
            Op::Repeat => ("repeat".into(), format!("{item} Int")),
            Op::Items => (format!("items{count}"), format!("{item} ").repeat(count)),
            Op::SameItems => ("same".into(), format!("{l} {l}")),
            _ => unreachable!("not a list operation"),
        };
        let f = format!("{name}{l}");
        if !self.is_new(f.clone()) {
            return f;
        }
        let result = if op == Op::SameItems { "Bool" } else { &l };
        writeln!(self.preamble, "(declare-fun {f} ({params}) {result})").unwrap();
        let inside = |list: &str| format!("(and (<= 0 i) (< i ({len} {list})))");
        match op {
            Op::Push => {
                let (bound, made) = (format!("(s {l}) (x {item})"), format!("({f} s x)"));
                let last = format!("(=> {fits} (= ({at} {made} ({len} s)) x))");
                self.axiom(
                    &bound,
                    &format!("(and (= ({len} {made}) (+ ({len} s) 1)) {last})"),
                    &[&made],
                );
                let claim = format!("(=> {} (= ({at} {made} i) ({at} s i)))", inside("s"));
                self.axiom(
                    &format!("{bound} (i Int)"),
                    &claim,
                    &[&format!("({at} {made} i)"), &format!("{made} ({at} s i)")],
                );
            }
            Op::Slice => {
                let (bound, made) = (format!("(s {l}) (a Int) (b Int)"), format!("({f} s a b)"));
                let fits = format!("(<= 0 a b ({len} s))");
                let whole = format!("(=> (and (= a 0) (= b ({len} s))) (= {made} s))");
                self.axiom(
                    &bound,
                    &format!("(and (=> {fits} (= ({len} {made}) (- b a))) {whole})"),
                    &[&made],
                );
                let claim = format!(
                    "(=> (and {fits} (<= 0 i) (< i (- b a))) (= ({at} {made} i) ({at} s (+ a i))))"
                );
                self.axiom(
                    &format!("{bound} (i Int)"),
                    &claim,
                    &[&format!("({at} {made} i)")],
                );
                let claim = format!(
                    "(=> (and {fits} (<= a i) (< i b)) (= ({at} {made} (- i a)) ({at} s i)))"
                );
                let before = self.preamble.len();
                self.axiom(
                    &format!("{bound} (i Int)"),
                    &claim,
                    &[&format!("{made} ({at} s i)")],
                );
                self.slow_axioms += &self.preamble.split_off(before);
                let twice = format!("({f} {made} c d)");
                let claim = format!(
                    "(=> (and {fits} (<= 0 c d (- b a))) (= {twice} ({f} s (+ a c) (+ a d))))"
                );
                self.axiom(&format!("{bound} (c Int) (d Int)"), &claim, &[&twice]);
            }
            Op::Update => {
                let (bound, made) = (
                    format!("(s {l}) (a Int) (x {item})"),
                    format!("({f} s a x)"),
                );
                let put =
                    format!("(=> (and (<= 0 a) (< a ({len} s)) {fits}) (= ({at} {made} a) x))");
                self.axiom(
                    &bound,
                    &format!("(and (= ({len} {made}) ({len} s)) {put})"),
                    &[&made],
                );
                let claim = format!(
                    "(=> (and {} (not (= i a))) (= ({at} {made} i) ({at} s i)))",
                    inside("s")
                );
                self.axiom(
                    &format!("{bound} (i Int)"),
                    &claim,
                    &[&format!("({at} {made} i)"), &format!("{made} ({at} s i)")],
                );
            }
            Op::Join => {
                let (bound, made) = (format!("(s {l}) (t {l})"), format!("({f} s t)"));
                let neutral =
                    format!("(=> (= ({len} s) 0) (= {made} t)) (=> (= ({len} t) 0) (= {made} s))");
                self.axiom(
                    &bound,
                    &format!("(and (= ({len} {made}) (+ ({len} s) ({len} t))) {neutral})"),
                    &[&made],
                );
                let found = format!("(ite (< i ({len} s)) ({at} s i) ({at} t (- i ({len} s))))");
                let claim = format!(
                    "(=> (and (<= 0 i) (< i (+ ({len} s) ({len} t)))) (= ({at} {made} i) {found}))"
                );
                self.axiom(
                    &format!("{bound} (i Int)"),
                    &claim,
                    &[&format!("({at} {made} i)")],
                );
            }
            Op::Repeat => {
                let (bound, made) = (format!("(x {item}) (n Int)"), format!("({f} x n)"));
                self.axiom(
                    &bound,
                    &format!("(=> (<= 0 n) (= ({len} {made}) n))"),
                    &[&made],
                );
                let claim = format!("(=> (and (<= 0 i) (< i n) {fits}) (= ({at} {made} i) x))");
                self.axiom(
                    &format!("{bound} (i Int)"),
                    &claim,
                    &[&format!("({at} {made} i)")],
                );
            }
            Op::Items => {
                let bound: String = (0..count).map(|it| format!("(x{it} {item})")).collect();
                let made = format!(
                    "({f}{})",
                    (0..count).map(|it| format!(" x{it}")).collect::<String>()
                );
                let each = |it| {
                    format!(
                        " (=> {} (= ({at} {made} {it}) x{it}))",
                        self.fits(list, &format!("x{it}"))
                    )
                };
                let claim = format!(
                    "(and (= ({len} {made}) {count}){})",
                    (0..count).map(each).collect::<String>()
                );
                self.axiom(&bound, &claim, &[&made]);
            }
            _ => {
                let made = format!("({f} s t)");
                let (one, other) = (format!("({at} s i)"), format!("({at} t i)"));
                let items = format!(
                    "(forall ((i Int)) (! (=> {} (= {one} {other})) :pattern ({one}) :pattern ({other})))",
                    inside("s")
                );
                let claim = format!(
                    "(and (= {made} (= s t)) (=> (and (= ({len} s) ({len} t)) {items}) {made}))"
                );
                self.axiom(&format!("(s {l}) (t {l})"), &claim, &[&made]);
            }
        }
        self.slices_of_changed(list);
        f
    }

    /// Axioms: a push or an update outside a slice's range leaves the slice the same, and updating
    /// the last item equals removing it and pushing the new one.
    fn slices_of_changed(&mut self, list: Sort) {
        let (l, item) = (sort_name(list), sort_name(self.terms.item_sort(list)));
        let has = |name: &str| self.declared.contains(&format!("{name}{l}"));
        let (push, update) = (has("slice") && has("push"), has("slice") && has("update"));
        let fits = format!("(<= 0 c d (len{l} s))");
        if push && self.is_new(format!("slice of push{l}")) {
            let made = format!("(slice{l} (push{l} s x) c d)");
            let claim = format!("(=> {fits} (= {made} (slice{l} s c d)))");
            self.axiom(
                &format!("(s {l}) (x {item}) (c Int) (d Int)"),
                &claim,
                &[&made],
            );
        }
        if update && self.is_new(format!("slice of update{l}")) {
            let made = format!("(slice{l} (update{l} s a x) c d)");
            let claim =
                format!("(=> (and {fits} (or (< a c) (<= d a))) (= {made} (slice{l} s c d)))");
            self.axiom(
                &format!("(s {l}) (a Int) (x {item}) (c Int) (d Int)"),
                &claim,
                &[&made],
            );
        }
        if push && update && self.is_new(format!("update of the last{l}")) {
            let made = format!("(update{l} s a x)");
            let test = format!(
                "(and (<= 0 a) (= (+ a 1) (len{l} s)) {})",
                self.fits(list, "x")
            );
            let claim = format!("(=> {test} (= {made} (push{l} (slice{l} s 0 a) x)))");
            self.axiom(&format!("(s {l}) (a Int) (x {item})"), &claim, &[&made]);
        }
    }
}
