use super::*;
use crate::atom::Interner;
use crate::util::SharedSort;

/// The functions on the way to what needs a fact. Of a long way, the two at each end.
fn print_path(path: &[Box<[u8]>]) -> Vec<u8> {
    match path {
        [first, second, _, .., before_last, last] => {
            [&**first, second, b"...", before_last, last].join(&b" > "[..])
        }
        _ => path.join(&b" > "[..]),
    }
}

/// What a value that may be a promise leads to.
#[optimize(size)]
fn promise_of(value: &Value) -> Promise {
    match &value.promise {
        Some(promise) => (**promise).clone(),
        None => Promise {
            value: value.clone(),
            ..Promise::default()
        },
    }
}

fn either(one: Option<u64>, two: Option<u64>) -> Option<u64> {
    match (one, two) {
        (Some(one), Some(two)) => Some(one | two),
        _ => one.or(two),
    }
}

/// The promise that a callback's outcome makes.
#[optimize(size)]
fn settled(outcome: Outcome) -> Promise {
    let mut promise = promise_of(&outcome.result);
    let thrown = outcome.thrown.map(|it| it.whole().origins);
    promise.rejects = either(promise.rejects, thrown);
    add_facts(&mut promise.gives, &outcome.gives);
    promise
}

fn add_facts(all: &mut Vec<Box<[u8]>>, more: &[Box<[u8]>]) {
    all.extend(more.iter().cloned());
    all.shared_sort_unstable();
    all.dedup();
}

/// What a callback of a promise's method gets.
fn received(method: &[u8], index: usize, receiver: &Value) -> Option<Value> {
    let promise = receiver.promise.as_ref()?;
    match (method, index) {
        (b"then", 0) => Some(promise.value.clone()),
        (b"then", 1) | (b"catch", 0) => Some(Value::of(promise.rejects.unwrap_or_default())),
        _ => None,
    }
}

/// The elements of a longer spread aren't followed.
const MAX_ELEMENTS: usize = 32;

const CALL_AT_ONCE: &[&[u8]] = &[
    b"every",
    b"filter",
    b"find",
    b"findIndex",
    b"findLast",
    b"findLastIndex",
    b"flatMap",
    b"forEach",
    b"from",
    b"map",
    b"reduce",
    b"reduceRight",
    b"replace",
    b"replaceAll",
    b"some",
    b"sort",
    b"toSorted",
];

/// What a call does with its arguments.
struct Passed {
    argument: ExprId,
    value: Value,
    /// The parameter that takes it.
    param: Option<usize>,
    /// Its place among the arguments, or the first that it can have.
    at: usize,
    is_at_least: bool,
    /// The place where the rest parameter that takes it begins.
    rest_from: Option<usize>,
    /// What a function that is written here returns and throws.
    outcome: Option<Outcome>,
}

impl Passed {
    /// What `source` stands for in it. `None`: another argument of a rest parameter.
    #[optimize(size)]
    fn part(&self, source: Source, atoms: &Interner<'_>) -> Option<Value> {
        let Some(from) = self.rest_from else {
            return Some(source.part_of(&self.value));
        };
        let mut path = source.path();
        if let Some(step) = path.next().filter(|it| is_name(*it)) {
            let place: usize = std::str::from_utf8(atoms.bytes(step)).ok()?.parse().ok()?;
            let own = self.at.checked_sub(from)?;
            if place != own && !(self.is_at_least && place > own) {
                return None;
            }
        }
        Some(path.fold(self.value.clone(), |value, step| value.after(step)))
    }
}

impl<'a, 'v, 'p, 's> Walk<'a, 'v, 'p, 's> {
    #[optimize(size)]
    pub(super) fn call(&mut self, e: ExprId, call: CallId) -> Value {
        let hir = self.hir();
        let Call {
            callee,
            args,
            chain,
            ..
        } = hir[call];
        let is_optional = chain != Chain::No
            || matches!(hir[callee].kind, ExprKind::Dot { chain, .. } if chain != Chain::No);
        let receiver = match hir[callee].kind {
            ExprKind::Dot { obj, .. } => {
                let value = self.expr(obj);
                self.touch_expr(&value, obj, "a property read");
                value
            }
            _ => {
                let value = self.expr(callee);
                self.touch_expr(&value, callee, "a call");
                Value::default()
            }
        };
        let outer = self.state.condition.clone();
        let ways_out = self.frame.ways_out;
        let mut before = None;
        if is_optional {
            // It decides whether the arguments are evaluated.
            let decides = match hir[callee].kind {
                ExprKind::Dot { .. } => receiver.whole(),
                _ => self.value_of(callee).whole(),
            };
            self.state.condition.join(&decides);
            before = Some(self.state.clone());
        }
        let resolved = self.c.resolved_signature(self.file, e);
        let target = resolved
            .sig
            .and_then(|it| self.c.sig_decl(it))
            .map(|it| (it.0, it.1));
        let first = usize::from(matches!(hir[e].kind, ExprKind::TaggedTemplate(_)));
        let mut passed: SmallVec<[Passed; 4]> = SmallVec::new();
        let mut is_behind_spread = false;
        let mut index = first;
        for argument in hir.ids(args) {
            if matches!(hir[argument].kind, ExprKind::Spread(_)) {
                let value = self.expr(argument);
                self.pass_spread(
                    &mut passed,
                    argument,
                    &value,
                    (index, is_behind_spread),
                    target,
                );
                match self.length_of_spread(argument) {
                    Some(length) => index += length,
                    None => is_behind_spread = true,
                }
                continue;
            }
            let value = match hir[argument].kind {
                ExprKind::Fn(_) => Value::default(),
                _ => self.expr(argument),
            };
            let param = target.and_then(|it| self.param_of_argument(it, index));
            passed.push(Passed {
                argument,
                value,
                outcome: None,
                at: index,
                is_at_least: is_behind_spread,
                rest_from: None,
                param: param.filter(|it| !is_behind_spread || self.is_last_param(target, *it)),
            });
            index += 1;
        }
        if let Some((file, of)) = target
            && let Some(last) = self.c.hir(file)[of].params.len().checked_sub(1)
            && self.param_of_argument((file, of), last + 1) == Some(last)
        {
            for it in passed.iter_mut().filter(|it| it.param == Some(last)) {
                it.rest_from = Some(last);
            }
        }
        let mut arguments = receiver.whole();
        passed
            .iter()
            .for_each(|it| arguments.join(&it.value.whole()));
        let is_called = self.calls_at_once(callee, target);
        let mut returned = Value::default();
        let method = match hir[callee].kind {
            ExprKind::Dot { name, .. } if target.is_some_and(|it| self.is_library(it)) => {
                self.c.files().atoms.bytes(name)
            }
            _ => b"",
        };
        for (index, it) in passed.iter_mut().enumerate() {
            let place = target.and_then(|target| self.place_of_param(target, it.param?));
            if let ExprKind::Fn(function) = hir[it.argument].kind {
                let how = Use {
                    expected: place.and_then(|it| self.function_type(it)),
                    passed: received(method, index, &receiver).unwrap_or_else(|| arguments.clone()),
                    is_called,
                };
                let outcome = self.closure(function, &how);
                returned.join(&outcome.result.whole());
                it.outcome = Some(outcome);
            }
            if let Some(place) = place {
                match hir[it.argument].kind {
                    ExprKind::Spread(_) => {
                        let at = self.range(it.argument);
                        self.check_value(&it.value, None, place, at, places::MAX_DEPTH);
                    }
                    _ => self.check_against(it.argument, place),
                }
            }
            let is_callback =
                it.outcome.is_none() && (is_called || matches!(method, b"then" | b"catch"));
            if is_callback && self.is_function(it) {
                let received =
                    received(method, index, &receiver).unwrap_or_else(|| receiver.property(None));
                self.check_received(it.argument, &[received], is_called);
            }
        }
        arguments.join(&returned);
        let value = match target {
            Some(target) => self.apply(e, callee, target, &passed, &arguments),
            None => {
                for it in &passed {
                    self.touch_expr(&it.value, it.argument, "a call");
                }
                arguments
            }
        };
        if matches!(hir[e].kind, ExprKind::New(_)) {
            self.run_fields(callee);
        }
        self.add_to_receiver(method, callee, &passed);
        self.note_exception();
        if resolved.ret == TypeId::NEVER {
            self.leave();
        }
        let mut state = std::mem::take(&mut self.state);
        self.learn_endorsed(&mut state, e, call, true);
        self.state = state;
        if let Some(before) = before {
            self.join_branches(&outer, ways_out, before);
        }
        self.library_method(method, callee, &receiver, &passed)
            .unwrap_or(value)
    }

    /// The number of elements, if the type says it.
    fn length_of_spread(&mut self, argument: ExprId) -> Option<usize> {
        let ExprKind::Spread(inner) = self.hir()[argument].kind else {
            return None;
        };
        let ty = self.c.type_of_expr(self.file, inner);
        match self.c.data(ty) {
            TypeData::Tuple { flags, .. }
                if !(flags.iter())
                    .any(|it| it.intersects(ElemFlags::REST | ElemFlags::VARIADIC)) =>
            {
                Some(flags.len())
            }
            _ => None,
        }
    }

    /// `f(...value)` passes an element to each parameter from there on.
    #[optimize(size)]
    fn pass_spread(
        &mut self,
        passed: &mut SmallVec<[Passed; 4]>,
        argument: ExprId,
        value: &Value,
        (index, is_behind_spread): (usize, bool),
        target: Option<(FileId, FnId)>,
    ) {
        let count = target.map_or(0, |(file, of)| self.c.hir(file)[of].params.len());
        let length = self.length_of_spread(argument);
        let last = count.saturating_sub(1);
        // The elements behind the last parameter are told apart if it's known how many there are.
        let elements = length.unwrap_or_else(|| count.saturating_sub(index).max(1));
        for element in 0..elements.min(MAX_ELEMENTS) {
            let at = index + element;
            let param = target.and_then(|it| self.param_of_argument(it, at));
            let is_rest = length.is_none() && at >= last;
            let value = match is_behind_spread || is_rest {
                true => value.property(None),
                false => value.property(Some(self.c.name_of_element(element))),
            };
            passed.push(Passed {
                argument,
                value,
                outcome: None,
                at,
                is_at_least: is_behind_spread || is_rest,
                rest_from: None,
                param: param.filter(|it| !is_behind_spread || *it == last),
            });
        }
    }

    /// Compares what a function gets with what its parameters take.
    #[optimize(size)]
    fn check_received(&mut self, function: ExprId, received: &[Value], is_called: bool) {
        if !is_called && received.iter().all(Value::is_unknown) {
            return;
        }
        let ty = self.c.type_of_expr(self.file, function);
        let signature = self.c.only_call_signature(ty);
        let Some((file, of, _)) = signature.and_then(|it| self.c.sig_decl(it)) else {
            return;
        };
        let at = self.range(function);
        let summary = self.summary_of(Subject::Function(file, of));
        if is_called {
            let name = self.name_of_function((file, of), function);
            for (fact, through) in &summary.needs {
                let mut path = vec![name.clone()];
                path.extend(through.iter().cloned());
                self.need(at, fact, path);
            }
            for decision in &summary.decisions {
                let mut condition = self.state.condition.clone();
                for source in &decision.sources {
                    if let Some(value) = received.get(source.param as usize) {
                        condition.join(&source.part_of(value).whole());
                    }
                }
                self.decide(at, &name, decision, &condition);
            }
            if let Some(thrown) = &summary.thrown {
                self.throw(&thrown.with_passed(&|_| Value::default()), at);
            }
        }
        for (index, value) in received.iter().enumerate() {
            if index < self.c.hir(file)[of].params.len()
                && let Some(place) = self.place_of_param((file, of), index)
            {
                self.check_value(value, None, place, at, places::MAX_DEPTH);
            }
            for sink in summary
                .sinks
                .iter()
                .filter(|it| it.source.param as usize == index)
            {
                let part = sink.source.part_of(value);
                self.require(&part.whole(), at, sink.least, &sink.name);
            }
        }
    }

    /// `list.push(value)` and the like.
    #[optimize(size)]
    fn add_to_receiver(&mut self, method: &[u8], callee: ExprId, passed: &[Passed]) {
        let added = match method {
            b"push" | b"unshift" | b"add" => passed,
            b"fill" => passed.get(..1).unwrap_or_default(),
            b"set" if passed.len() == 2 => &passed[1..],
            b"splice" => passed.get(2..).unwrap_or_default(),
            b"reverse" | b"sort" | b"shift" | b"copyWithin" => &[],
            _ => return,
        };
        let moves = matches!(
            method,
            b"unshift" | b"splice" | b"reverse" | b"sort" | b"shift" | b"copyWithin"
        );
        let ExprKind::Dot { obj, .. } = self.hir()[callee].kind else {
            return;
        };
        let place = self.place_of_target(obj);
        let element = place.and_then(|it| self.c.property_place(it, None));
        let mut known = self.value_of(obj);
        let mut has_origin = moves && !known.known_properties().is_empty();
        if moves {
            known.mix_elements();
        }
        for it in added {
            if let Some(element) = element {
                self.check_against(it.argument, element);
            }
            has_origin |= !it.value.is_unknown();
            known.add_element(&it.value);
        }
        if has_origin
            && element.is_none_or(|it| !self.c.holds_origin(it))
            && let Some(reference) = self.reference_of(obj)
        {
            let mut state = std::mem::take(&mut self.state);
            self.assign_in(&mut state, reference, known);
            self.state = state;
        }
    }

    /// `new C()` runs the initializers of the fields, also in a class without a constructor.
    #[optimize(size)]
    fn run_fields(&mut self, callee: ExprId) {
        let at = self.range(callee);
        let (mut file, mut callee) = (self.file, callee);
        // A longer chain is rare, and one that ends in itself is an error.
        for _ in 0..8 {
            let Some(class) = self.class_named_by(file, callee) else {
                return;
            };
            let hir = self.c.hir(class.0);
            let has_constructor = hir[class.1]
                .members
                .iter()
                .any(|it| hir[it].kind == MemberKind::Constructor);
            if !has_constructor {
                let summary = self.summary_of(Subject::Fields(class.0, class.1));
                let name: Box<[u8]> = self.c.files().atoms.bytes(hir[class.1].name).into();
                for (fact, through) in &summary.needs {
                    let mut path = vec![name.clone()];
                    path.extend(through.iter().cloned());
                    self.need(at, fact, path);
                }
                for fact in &summary.gives {
                    self.state.add_fact(fact);
                }
                if let Some(thrown) = &summary.thrown {
                    self.throw(thrown, at);
                }
            }
            if hir[class.1].extends.is_none() {
                return;
            }
            (file, callee) = (class.0, hir[class.1].extends);
        }
    }

    fn class_named_by(&mut self, file: FileId, e: ExprId) -> Option<(FileId, ClassId)> {
        let ExprKind::Ident(name) = self.c.hir(file)[e].kind else {
            return None;
        };
        let found = self.c.symbol_of_identifier(file, e, name)?;
        let symbol = self.c.resolve_symbol(found).symbol()?;
        let declarations = self.c.files().decls_of(symbol);
        declarations.iter().find_map(|&(file, it)| match it {
            Decl::Class(class) => Some((file, class)),
            _ => None,
        })
    }

    /// The methods whose types say nothing about rejections and facts.
    #[optimize(size)]
    fn library_method(
        &mut self,
        method: &[u8],
        callee: ExprId,
        receiver: &Value,
        passed: &[Passed],
    ) -> Option<Value> {
        let ExprKind::Dot { obj, .. } = self.hir()[callee].kind else {
            return None;
        };
        let object = match self.hir()[obj].kind {
            ExprKind::Ident(name) => self.c.files().atoms.bytes(name),
            _ => b"",
        };
        let function = |w: &Self, index: usize| passed.get(index).filter(|it| w.is_function(it));
        match method {
            b"keys" | b"getOwnPropertyNames" | b"entries" => {
                let (names, values) = match object {
                    b"Object" => {
                        let of = &passed.first()?.value;
                        (of.names(), of.property(None))
                    }
                    _ => {
                        let ty = self.c.type_of_expr(self.file, obj);
                        if !self.c.is_array_or_tuple(ty) {
                            return None;
                        }
                        (Value::default(), receiver.property(None))
                    }
                };
                let element = match method {
                    b"entries" => {
                        let places = [names, values].into_iter().enumerate();
                        let places = places.map(|(at, it)| (self.c.name_of_element(at), it));
                        Value::of_parts(places.collect(), Value::default())
                    }
                    _ => names,
                };
                Some(Value::of_parts(Vec::new(), element))
            }
            b"filter" | b"find" => {
                let ty = self.c.type_of_expr(self.file, function(self, 0)?.argument);
                let signature = self.c.only_call_signature(ty)?;
                let (file, of, _) = self.c.sig_decl(signature)?;
                let ret = self.c.hir(file)[of].ret.some()?;
                let TypeNodeKind::Predicate { ty, .. } = self.c.hir(file)[ret].kind else {
                    return None;
                };
                let place = (file, ty.some()?);
                let (origin, _) = self.c.accepted_origin(self.analysis.vocabulary, place)?;
                Some(match method {
                    b"filter" => Value::of_parts(Vec::new(), Value::of(origin)),
                    _ => Value::of(origin),
                })
            }
            b"map" => {
                let result = self.outcome(function(self, 0)?, &receiver.property(None));
                Some(Value::of_parts(Vec::new(), result.result))
            }
            b"then" | b"catch" | b"finally" => {
                let promise = promise_of(receiver);
                let (on_value, on_error) = match method {
                    b"then" => (function(self, 0), function(self, 1)),
                    b"catch" => (None, function(self, 0)),
                    _ => (None, None),
                };
                let mut after = match on_value {
                    Some(it) => {
                        let outcome = self.outcome(it, &promise.value);
                        let mut after = settled(outcome);
                        add_facts(&mut after.gives, &promise.gives);
                        after
                    }
                    None => Promise {
                        rejects: None,
                        ..promise.clone()
                    },
                };
                let on_error = match on_error {
                    Some(it) => {
                        let thrown = Value::of(promise.rejects.unwrap_or_default());
                        let on_error = settled(self.outcome(it, &thrown));
                        after.value.join_path(&on_error.value);
                        after.gives.clear();
                        on_error.rejects
                    }
                    None => promise.rejects,
                };
                after.rejects = either(after.rejects, on_error);
                if method == b"finally"
                    && let Some(it) = function(self, 0)
                {
                    let last = settled(self.outcome(it, &Value::default()));
                    after.rejects = either(after.rejects, last.rejects);
                    add_facts(&mut after.gives, &last.gives);
                }
                Some(Value::of_promise(after))
            }
            b"all" | b"allSettled" | b"race" | b"any" if object == b"Promise" => {
                self.combined(method, passed.first()?)
            }
            _ => None,
        }
    }

    /// `Promise.all(list)` and the others.
    #[optimize(size)]
    fn combined(&self, method: &[u8], list: &Passed) -> Option<Value> {
        let hir = self.hir();
        let written: Option<Vec<Value>> = match hir[list.argument].kind {
            ExprKind::Array(list) => {
                let mut elements = hir.ids(list);
                let has_spread = elements.any(|it| matches!(hir[it].kind, ExprKind::Spread(_)));
                (!has_spread).then(|| hir.ids(list).map(|it| self.value_of(it)).collect())
            }
            _ => None,
        };
        let is_written = written.is_some();
        let elements = written.unwrap_or_else(|| vec![list.value.property(None)]);
        let mut all = Promise::default();
        let (mut named, mut joined) = (Vec::new(), Value::default());
        for (index, element) in elements.iter().enumerate() {
            let mut promise = promise_of(element);
            if method == b"allSettled" {
                let atoms = self.c.files().atoms;
                let reason = Value::of(promise.rejects.take().unwrap_or_default());
                let settled = [
                    (atoms.intern(b"value"), promise.value),
                    (atoms.intern(b"reason"), reason),
                ];
                promise.value = Value::of_parts(settled.into(), Value::default());
            }
            named.push((self.c.name_of_element(index), promise.value.clone()));
            joined.join(&promise.value);
            all.rejects = either(all.rejects, promise.rejects);
            // Each is awaited, so the facts of all of them hold.
            if is_written && method == b"all" {
                all.gives.extend(promise.gives);
            }
        }
        all.gives.shared_sort_unstable();
        all.gives.dedup();
        all.value = match method {
            b"race" | b"any" => joined,
            b"all" | b"allSettled" if is_written => Value::of_parts(named, Value::default()),
            _ => Value::of_parts(Vec::new(), joined),
        };
        Some(Value::of_promise(all))
    }

    /// What a function that is passed returns and throws. `received`: its first argument.
    #[optimize(size)]
    fn outcome(&mut self, function: &Passed, received: &Value) -> Outcome {
        if let Some(known) = &function.outcome {
            return known.clone();
        }
        let ty = self.c.type_of_expr(self.file, function.argument);
        let signature = self.c.only_call_signature(ty);
        let Some((file, of, _)) = signature.and_then(|it| self.c.sig_decl(it)) else {
            return Outcome {
                result: received.clone(),
                ..Outcome::default()
            };
        };
        let summary = self.summary_of(Subject::Function(file, of));
        let from = |source: Source| match source.param {
            0 => source.part_of(received),
            _ => Value::default(),
        };
        let mut result = summary.result.with_passed(&from);
        if summary.passes_on_arguments {
            result.join(received);
        }
        Outcome {
            result,
            thrown: summary.thrown.as_ref().map(|it| it.with_passed(&from)),
            gives: summary.gives.clone(),
        }
    }

    fn is_function(&self, passed: &Passed) -> bool {
        let hir = self.hir();
        !matches!(
            hir[passed.argument].kind,
            ExprKind::Null | ExprKind::Ident(known::undefined)
        )
    }

    fn is_library(&self, (file, _): (FileId, FnId)) -> bool {
        self.c.files().module(file).is_lib()
    }

    /// The methods of the standard library that call the function they're given before they return.
    fn calls_at_once(&self, callee: ExprId, target: Option<(FileId, FnId)>) -> bool {
        let ExprKind::Dot { name, .. } = self.hir()[callee].kind else {
            return false;
        };
        target.is_some_and(|it| self.is_library(it))
            && CALL_AT_ONCE.contains(&self.c.files().atoms.bytes(name))
    }

    fn param_of_argument(&self, (file, function): (FileId, FnId), index: usize) -> Option<usize> {
        let hir = self.c.hir(file);
        let params = hir[function].params;
        let last = params.len().checked_sub(1)?;
        let is_rest = hir[params.at(last)].flags.contains(Flags::REST);
        match is_rest {
            true => Some(index.min(last)),
            false => (index <= last).then_some(index),
        }
    }

    fn is_last_param(&self, target: Option<(FileId, FnId)>, index: usize) -> bool {
        target.is_some_and(|(file, function)| index + 1 == self.c.hir(file)[function].params.len())
    }

    fn place_of_param(&mut self, (file, function): (FileId, FnId), index: usize) -> Option<Place> {
        let hir = self.c.hir(file);
        let param = hir[function].params.at(index);
        let place = (file, hir[param].ty.some()?);
        match hir[param].flags.contains(Flags::REST) {
            true => self.c.property_place(place, None),
            false => Some(place),
        }
    }

    /// The function type that `place` is, or stands for.
    fn function_type(&mut self, place: Place) -> Option<(FileId, FnId)> {
        let (file, ty) = self.c.resolved_place(place);
        match self.c.hir(file)[ty.some()?].kind {
            TypeNodeKind::Fn(of) => Some((file, of)),
            _ => None,
        }
    }

    /// Compares what a function does with the function type at its place. One that is written there has been walked with
    /// that type.
    #[optimize(size)]
    pub(super) fn check_function(&mut self, e: ExprId, place: Place) {
        if matches!(self.hir()[e].kind, ExprKind::Fn(_)) {
            return;
        }
        let Some((file, of)) = self.function_type(place) else {
            return;
        };
        let params: Vec<TypeNodeId> = {
            let hir = self.c.hir(file);
            hir[of].params.iter().map(|it| hir[it].ty).collect()
        };
        let received: Vec<Value> = params
            .into_iter()
            .map(|ty| self.declared_value((file, ty)).unwrap_or_default())
            .collect();
        self.check_received(e, &received, false);
        let ret = self.c.hir(file)[of].ret;
        let throws_never = self.c.says_never(file, ret);
        let is_checked = throws_never || self.c.holds_origin((file, ret));
        if !is_checked {
            return;
        }
        let ty = self.c.type_of_expr(self.file, e);
        let signature = self.c.only_call_signature(ty);
        let Some((file_of, function, _)) = signature.and_then(|it| self.c.sig_decl(it)) else {
            return;
        };
        let summary = self.summary_of(Subject::Function(file_of, function));
        let rejects = |it: &Value| it.promise.as_ref().is_some_and(|it| it.rejects.is_some());
        if throws_never && (summary.thrown.is_some() || rejects(&summary.result)) {
            self.report(self.range(e), 100804, &[]);
        }
        let result = summary.result.with_passed(&|_| Value::default());
        self.check_value(&result, None, (file, ret), self.range(e), places::MAX_DEPTH);
    }

    /// Applies what a function does to a call of it. Returns the result.
    #[optimize(size)]
    fn apply(
        &mut self,
        e: ExprId,
        callee: ExprId,
        target: (FileId, FnId),
        passed: &[Passed],
        arguments: &Value,
    ) -> Value {
        let summary = self.summary_of(Subject::Function(target.0, target.1));
        let atoms = &self.c.files().atoms;
        let from = |source: Source| {
            let mut all = Value::default();
            for it in passed
                .iter()
                .filter(|it| it.param == Some(source.param as usize))
            {
                if let Some(part) = it.part(source, atoms) {
                    all.join(&part);
                }
            }
            all
        };
        for it in passed {
            let at = self.range(it.argument);
            let Some(param) = it.param else {
                continue;
            };
            let own = |source: &&Source| source.param as usize == param;
            if summary.passes_on_arguments {
                let place = self.place_of_param(target, param);
                if place.and_then(|it| self.declared_value(it)).is_none() {
                    self.touch_expr(&it.value, it.argument, "a call that converts it");
                }
            }
            for source in summary.touched.iter().filter(own) {
                let Some(part) = it.part(*source, atoms) else {
                    continue;
                };
                match source.path().next() {
                    Some(_) => self.touch(&part, at, "a call that converts it"),
                    None => self.touch_expr(&it.value, it.argument, "a call that converts it"),
                }
            }
            for sink in summary.sinks.iter().filter(|it| own(&&it.source)) {
                let mut path = sink.source.path();
                let part = match path.next() {
                    // Its type can say what the value doesn't.
                    Some(name) if it.rest_from.is_none() && is_name(name) => {
                        let first = self.property_of(it.argument, &it.value, name);
                        Some(path.fold(first, |value, step| value.after(step)))
                    }
                    _ => it.part(sink.source, atoms),
                };
                if let Some(part) = part {
                    self.require(&part.whole(), at, sink.least, &sink.name);
                }
            }
        }
        let name = self.name_of_function(target, callee);
        for (fact, through) in &summary.needs {
            let mut path = vec![name.clone()];
            path.extend(through.iter().cloned());
            self.need(self.range(callee), fact, path);
        }
        for fact in &summary.gives {
            self.state.add_fact(fact);
        }
        for decision in &summary.decisions {
            let mut condition = self.state.condition.clone();
            for &source in &decision.sources {
                condition.join(&from(source).whole());
            }
            self.decide(self.range(e), &name, decision, &condition);
        }
        if let Some(thrown) = &summary.thrown {
            self.throw(&thrown.with_passed(&from), self.range(e));
        }
        let mut result = summary.result.with_passed(&from);
        if summary.passes_on_arguments {
            result.join(arguments);
        }
        result
    }

    /// A call of `called` that `condition` decides about.
    #[optimize(size)]
    fn decide(&mut self, at: (u32, u32), called: &[u8], decision: &Decision, condition: &Value) {
        let Decision {
            function, least, ..
        } = decision;
        let function: &[u8] = match function.is_empty() {
            true => called,
            false => function,
        };
        let decisions = &mut self.summary.decisions;
        let mut known = decisions.iter_mut();
        match known.find(|it| it.least == *least && *it.function == *function) {
            Some(known) => join_sources(&mut known.sources, &condition.sources),
            None => decisions.push(Decision {
                function: function.into(),
                least: *least,
                sources: condition.sources.clone(),
            }),
        }
        let vocabulary = self.analysis.vocabulary;
        if !vocabulary.is_trusted(condition.origins, *least) {
            let by = vocabulary.print(condition.origins);
            let least = vocabulary.print(*least);
            let args = [Arg::Bytes(function), Arg::Bytes(&by), Arg::Bytes(&least)];
            self.report(at, 100801, &args);
        }
    }

    #[optimize(size)]
    fn need(&mut self, at: (u32, u32), fact: &[u8], path: Vec<Box<[u8]>>) {
        if self.state.has_fact(fact) {
            return;
        }
        if self.is_top_level {
            return self.report_need(at, fact, &path);
        }
        // The shortest path, so that it doesn't depend on which function was asked about first.
        match self.summary.needs.iter_mut().find(|it| *it.0 == *fact) {
            Some(known) if (known.1.len(), &known.1) > (path.len(), &path) => known.1 = path,
            Some(_) => {}
            None => self.summary.needs.push((fact.into(), path)),
        }
    }

    #[optimize(size)]
    pub(super) fn report_need(&mut self, at: (u32, u32), fact: &[u8], path: &[Box<[u8]>]) {
        let name = path.first().map_or(&b""[..], |it| it);
        let through = print_path(path);
        self.report(
            at,
            100803,
            &[Arg::Bytes(name), Arg::Bytes(fact), Arg::Bytes(&through)],
        );
    }

    #[optimize(size)]
    fn name_of_function(&self, (file, function): (FileId, FnId), callee: ExprId) -> Box<[u8]> {
        let name = self.c.hir(file)[function].name;
        let atoms = self.c.files().atoms;
        match (name.is_none(), self.hir()[callee].kind) {
            (false, _) => atoms.bytes(name).into(),
            (true, ExprKind::Ident(name) | ExprKind::Dot { name, .. }) => atoms.bytes(name).into(),
            _ => b"function"[..].into(),
        }
    }

    /// What its annotations say, and for the rest what its body does.
    #[optimize(size)]
    pub(super) fn summary_of(&mut self, key: Subject) -> Rc<Summary> {
        if let Some(known) = self.analysis.known.summaries.get(&key) {
            return Rc::clone(known);
        }
        let summaries = &mut self.analysis.summaries;
        if let Some(at) = summaries.stack.iter().position(|it| *it == key) {
            summaries.lowest = summaries.lowest.min(at);
            return summaries
                .assumed
                .get(&key)
                .map_or_else(Rc::default, |it| Rc::clone(&it.0));
        }
        if summaries.done.contains(&key)
            && let Some((assumed, lowest)) = summaries.assumed.get(&key)
        {
            summaries.lowest = summaries.lowest.min(*lowest);
            return Rc::clone(assumed);
        }
        let at = summaries.stack.len();
        summaries.stack.push(key);
        let outer = std::mem::replace(&mut summaries.lowest, usize::MAX);
        let outer_has_changed = std::mem::replace(&mut summaries.has_changed, false);
        let mut passes = 0;
        let summary = loop {
            let summary = Rc::new(match key {
                Subject::Function(file, function) => self.summarize(file, function),
                Subject::Variable(symbol) => Summary {
                    result: self.value_of_variable(symbol),
                    ..Summary::default()
                },
                Subject::Fields(file, class) => {
                    Walk::new(self.c, self.analysis, file, false).initializers(class)
                }
                Subject::AssignedElsewhere(symbol) => Summary {
                    result: Walk::new(self.c, self.analysis, symbol.file, false)
                        .assigned(symbol, true),
                    ..Summary::default()
                },
            });
            let summaries = &mut self.analysis.summaries;
            let lowest = summaries.lowest;
            passes += 1;
            if lowest == usize::MAX {
                break summary;
            }
            let known = summaries.assumed.get(&key);
            summaries.has_changed |= known.is_none_or(|it| it.0 != summary);
            let entry = (Rc::clone(&summary), lowest);
            summaries.assumed.insert(key, entry);
            if lowest < at {
                // It's part of a cycle that began further out, and so is what depends on it.
                for entry in summaries.assumed.values_mut().filter(|it| it.1 >= at) {
                    entry.1 = lowest;
                }
                summaries.done.insert(key);
                break summary;
            }
            if !summaries.has_changed || passes == MAX_PASSES {
                break summary;
            }
            let Summaries { done, assumed, .. } = summaries;
            done.retain(|it| assumed.get(it).is_some_and(|it| it.1 < at));
            summaries.has_changed = false;
            summaries.lowest = usize::MAX;
        };
        let summaries = &mut self.analysis.summaries;
        summaries.stack.pop();
        if summaries.lowest < at {
            summaries.has_changed |= outer_has_changed;
            summaries.lowest = summaries.lowest.min(outer);
            return summary;
        }
        // Nothing further out has a part in it, so what was assumed of the others holds too.
        let assumed = std::mem::take(&mut summaries.assumed);
        for (of, entry) in assumed {
            match entry.1 >= at {
                true => {
                    self.analysis.known.summaries.insert(of, entry.0);
                }
                false => {
                    summaries.assumed.insert(of, entry);
                }
            }
        }
        summaries.has_changed = outer_has_changed;
        summaries.lowest = outer;
        (self.analysis.known.summaries).insert(key, Rc::clone(&summary));
        summary
    }

    /// The function with a body that an overload belongs to.
    #[optimize(size)]
    fn implementation_of(&self, file: FileId, function: FnId) -> Option<(FileId, FnId)> {
        let files = self.c.files();
        let id = files
            .bound(file)
            .symbol_of_function(files.hir(file), function)
            .some()?;
        let declarations = files.decls_of(files.sym(file, id));
        declarations.iter().find_map(|&(file, declaration)| {
            let hir = files.hir(file);
            let function = match declaration {
                Decl::Fn(function) => function,
                Decl::Member(member) => hir[member].func.some()?,
                _ => return None,
            };
            has_body(&hir[function]).then_some((file, function))
        })
    }

    #[optimize(size)]
    fn summarize(&mut self, file: FileId, function: FnId) -> Summary {
        let hir = self.c.hir(file);
        let func = hir[function];
        let body = match func.body {
            FnBody::None => self.implementation_of(file, function),
            _ => Some((file, function)),
        };
        let mut summary = match body {
            None => Summary {
                passes_on_arguments: true,
                ..Summary::default()
            },
            Some((file, function)) => {
                Walk::new(self.c, self.analysis, file, false).function(function)
            }
        };
        let Some(ret) = func.ret.some() else {
            return summary;
        };
        let place = (file, ret);
        let vocabulary = self.analysis.vocabulary;
        if let Some(declared) = self.declared_value(place) {
            let body = summary.result.clone();
            summary.result = body.clone().declared_as(declared);
            summary.passes_on_arguments = false;
            if let Some(body) = &body.promise {
                body.gives
                    .iter()
                    .for_each(|fact| summary.result.give_later(fact));
                if self.c.rejection_place(place).is_none()
                    && let Some(promise) = &mut summary.result.promise
                {
                    Rc::make_mut(promise).rejects = body.rejects;
                }
            }
        }
        let (file_of, returned) = self.c.resolved_place(place);
        if matches!(
            self.c.hir(file_of)[returned].kind,
            TypeNodeKind::Keyword(Keyword::Void)
        ) && let Some(least) = self.c.written_origin(vocabulary, (file_of, returned))
        {
            // Before those of the body: of the errors at one call, the first is reported.
            let own = Decision {
                function: self.c.files().atoms.bytes(func.name).into(),
                least,
                sources: Sources::new(),
            };
            summary.decisions.insert(0, own);
        }
        let is_promise = self.c.promised_place(place).is_some();
        for it in qualifiers_of(hir, ret) {
            match it.kind {
                QualifierKind::Throws if is_never(hir, it.operand_ty) => summary.thrown = None,
                QualifierKind::Throws => {
                    let thrown = self.declared_value((file, it.operand_ty));
                    summary.thrown = Some(thrown.unwrap_or_default());
                }
                QualifierKind::Needs => {
                    let fact = operand_text(hir, it);
                    summary.needs.retain(|it| it.0 != fact);
                    summary.needs.push((fact, Vec::new()));
                }
                QualifierKind::Gives if is_promise => {
                    summary.result.give_later(&operand_text(hir, it));
                }
                QualifierKind::Gives => summary.gives.push(operand_text(hir, it)),
                QualifierKind::By
                | QualifierKind::When
                | QualifierKind::Rejects
                | QualifierKind::That
                | QualifierKind::Refines => {}
            }
        }
        summary
    }
}
