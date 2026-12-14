use super::*;

/// The elements of a longer list aren't told apart.
pub(super) const MAX_PLACES: usize = 8;

impl<'a, 'v, 'p, 's> Walk<'a, 'v, 'p, 's> {
    /// Evaluates `e` and returns where its value can come from.
    #[optimize(size)]
    pub(super) fn expr(&mut self, e: ExprId) -> Value {
        if e.is_none() || self.c.is_stack_low() {
            return Value::default();
        }
        let value = self.compute(e);
        if !value.is_unknown() {
            self.values.insert(e, value.clone());
        } else {
            self.values.remove(&e);
        }
        value
    }

    /// The type of the props of a component.
    #[optimize(size)]
    fn place_of_props(&mut self, tag: ExprId) -> Option<Place> {
        let ty = self.c.type_of_expr(self.file, tag.some()?);
        let signature = self.c.only_call_signature(ty)?;
        let (file, function, _) = self.c.sig_decl(signature)?;
        let hir = self.c.hir(file);
        let param = hir[function].params.iter().next()?;
        hir[param].ty.some().map(|ty| (file, ty))
    }

    fn literal(&self) -> Value {
        Value::of(self.analysis.vocabulary.most_trusted())
    }

    /// The value of an operator, which is made from all of what its operands hold.
    fn mixed(&self, values: &[&Value]) -> Value {
        let mut all = Value::default();
        values.iter().for_each(|it| all.join(&it.whole()));
        all
    }

    fn operator(&mut self, op: BinOp, (left, left_value): (ExprId, Value), right: ExprId) -> Value {
        let right_value = self.expr(right);
        if op == BinOp::Comma {
            return right_value;
        }
        // A comparison with `null` converts nothing.
        let compares_only = match op {
            BinOp::EqEqEq | BinOp::NotEqEq => true,
            BinOp::EqEq | BinOp::NotEq => [left, right].iter().any(|&it| {
                let ty = self.c.type_of_expr(self.file, it);
                self.c.flags(ty) & tf::NULLABLE != 0
            }),
            _ => false,
        };
        if !compares_only {
            let what = match op {
                BinOp::Instanceof => "'instanceof'",
                _ => "an operator",
            };
            self.touch_expr(&left_value, left, what);
            self.touch_expr(&right_value, right, what);
        }
        self.mixed(&[&left_value, &right_value])
    }

    #[optimize(size)]
    fn compute(&mut self, e: ExprId) -> Value {
        let hir = self.hir();
        match hir[e].kind {
            ExprKind::String(_)
            | ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Null
            | ExprKind::Regex { .. } => self.literal(),
            ExprKind::Ident(name) => self.name(e, name),
            ExprKind::This => {
                let known = self.state.get(self.this());
                known.map_or_else(Value::default, |it| it.value)
            }
            ExprKind::Template { exprs } => {
                let mut all = self.literal();
                for part in hir.ids(exprs) {
                    let value = self.expr(part);
                    self.touch_expr(&value, part, "a conversion to a string");
                    all.join(&value.whole());
                }
                all
            }
            ExprKind::Array(list) => {
                let has_places = hir.ids(list).count() <= MAX_PLACES
                    && !hir
                        .ids(list)
                        .any(|it| matches!(hir[it].kind, ExprKind::Spread(_)));
                let (mut named, mut elements) = (Vec::new(), Value::default());
                for (index, element) in hir.ids(list).enumerate() {
                    let value = self.expr(element);
                    match hir[element].kind {
                        _ if has_places => named.push((self.c.name_of_element(index), value)),
                        ExprKind::Spread(_) => elements.join(&value.property(None)),
                        _ => elements.join(&value),
                    }
                }
                Value::of_parts(named, elements)
            }
            ExprKind::Object(props) => {
                let (mut named, mut rest) = (Vec::new(), Value::default());
                let mut spread = Value::default();
                let mut spreads: SmallVec<[(ExprId, Value); 2]> = SmallVec::new();
                let mut folded = Value::default();
                for prop in props.iter() {
                    let hir::Prop {
                        kind, key, value, ..
                    } = hir[prop];
                    if let PropKey::Computed(key) = key {
                        let value = self.expr(key);
                        self.touch_expr(&value, key, "a property name");
                    }
                    let part = self.optional_expr(value);
                    match key.name() {
                        _ if kind == PropKind::Spread => {
                            self.touch_expr(&part, value, "a spread");
                            // It replaces what is written before it, unless it can lack the property.
                            for (name, before) in &mut named {
                                let before: &mut Value = before;
                                let given = self.property_of(value, &part, *name);
                                match self.always_spreads(value, *name) {
                                    true => *before = given,
                                    false => before.join(&given),
                                }
                            }
                            for (name, mut given) in part.known_properties() {
                                if named.iter().any(|it| it.0 == name) {
                                    continue;
                                }
                                let mut is_set = self.always_spreads(value, name);
                                for (earlier, part) in spreads.iter().rev() {
                                    if is_set {
                                        break;
                                    }
                                    given.join(&self.property_of(*earlier, part, name));
                                    is_set = self.always_spreads(*earlier, name);
                                }
                                if !is_set {
                                    given.join(&rest);
                                }
                                named.push((name, given));
                            }
                            rest.join(&part.unnamed_parts());
                            spread.join(&part.without_parts());
                            folded.join(&part.folded_parts());
                            spreads.push((value, part));
                        }
                        Some(name) => named.push((name, part)),
                        None => rest.join(&part),
                    }
                }
                let mut object = Value::of_parts(named, rest);
                object.join(&folded);
                object.origins |= spread.origins;
                join_sources(&mut object.sources, &spread.sources);
                object
            }
            ExprKind::Fn(function) => {
                self.closure(function, &Use::default());
                Value::default()
            }
            ExprKind::Class(class) => {
                self.class(class);
                Value::default()
            }
            ExprKind::Dot { obj, name, .. } => {
                let value = self.expr(obj);
                self.touch_expr(&value, obj, "a property read");
                self.property_of(obj, &value, name)
            }
            ExprKind::Index { obj, index, .. } => {
                let value = self.expr(obj);
                self.touch_expr(&value, obj, "a property read");
                let mut element = match self.name_of_index(index) {
                    Some(name) => self.property_of(obj, &value, name),
                    None => value.property(None),
                };
                let name = self.expr(index);
                self.touch_expr(&name, index, "a property name");
                element.join(&name.whole());
                element
            }
            ExprKind::Call(call) | ExprKind::New(call) | ExprKind::TaggedTemplate(call) => {
                self.call(e, call)
            }
            ExprKind::Unary { op, operand } => {
                let value = self.expr(operand);
                if !matches!(op, UnOp::Not | UnOp::Typeof | UnOp::Void) {
                    self.touch_expr(&value, operand, "an operator");
                }
                value.whole()
            }
            ExprKind::Binary {
                op: op @ (BinOp::And | BinOp::Or),
                left,
                right,
            } => {
                let outer = self.state.condition.clone();
                let ways_out = self.frame.ways_out;
                let (when_true, when_false) = self.branch(left);
                let (into, past) = match op {
                    BinOp::And => (when_true, when_false),
                    _ => (when_false, when_true),
                };
                self.state = into;
                let mut value = self.expr(right);
                self.join_branches(&outer, ways_out, past);
                value.join_path(&self.value_of(left));
                value
            }
            ExprKind::Binary {
                op: BinOp::Nullish,
                left,
                right,
            } => {
                let outer = self.state.condition.clone();
                let ways_out = self.frame.ways_out;
                let mut value = self.expr(left);
                self.state.condition.join(&value.whole());
                let past = self.state.clone();
                value.join_path(&self.expr(right));
                self.join_branches(&outer, ways_out, past);
                value
            }
            ExprKind::Binary { .. } => {
                // A chain of operators can be too long to recurse into.
                let (mut first, mut chain) = (e, Vec::new());
                while let ExprKind::Binary { op, left, right } = hir[first].kind
                    && !matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish)
                {
                    chain.push((first, op, left, right));
                    first = left;
                }
                let mut value = self.expr(first);
                for (e, op, left, right) in chain.into_iter().rev() {
                    value = self.operator(op, (left, value), right);
                    self.values.insert(e, value.clone());
                }
                value
            }
            ExprKind::Assign { op, target, value } => {
                let is_logical = matches!(op, Some(BinOp::And | BinOp::Or | BinOp::Nullish));
                let known = match op {
                    Some(_) => self.expr(target),
                    None => Value::default(),
                };
                let outer = self.state.condition.clone();
                let ways_out = self.frame.ways_out;
                if is_logical {
                    self.state.condition.join(&known.whole());
                }
                let before = is_logical.then(|| self.state.clone());
                let mut assigned = self.expr(value);
                if let Some(before) = before {
                    self.join_branches(&outer, ways_out, before);
                } else if op.is_some() {
                    self.touch_expr(&assigned, value, "an operator");
                    self.touch_expr(&known, target, "an operator");
                }
                assigned.join(&known);
                if let Some(place) = self.place_of_target(target) {
                    self.check_against(value, place);
                }
                match op {
                    Some(_) => self.assign_known(target, &assigned),
                    None => self.assign(target, &assigned),
                }
                assigned
            }
            ExprKind::Cond { test, branches } => {
                let Branches { yes, no } = hir.branches(branches);
                let outer = self.state.condition.clone();
                let ways_out = self.frame.ways_out;
                let (when_true, when_false) = self.branch(test);
                self.state = when_true;
                let mut value = self.expr(yes);
                let after_yes = std::mem::replace(&mut self.state, when_false);
                value.join_path(&self.expr(no));
                self.join_branches(&outer, ways_out, after_yes);
                value
            }
            ExprKind::Spread(inner) => {
                let value = self.expr(inner);
                self.touch_expr(&value, inner, "a spread");
                value
            }
            ExprKind::Await(inner) => {
                let value = self.expr(inner);
                self.touch_expr(&value, inner, "'await'");
                if let Some(promise) = &value.promise {
                    for fact in &promise.gives {
                        self.state.add_fact(fact);
                    }
                    if let Some(rejects) = promise.rejects {
                        self.throw(&Value::of(rejects), self.range(e));
                    }
                }
                value.awaited()
            }
            ExprKind::Yield { value, star } => {
                let mut yielded = self.optional_expr(value);
                if star {
                    self.touch_expr(&yielded, value, "iteration");
                    yielded = yielded.property(None);
                } else if self.frame.is_async && value.is_some() {
                    self.touch_expr(&yielded, value, "'yield' in an async function");
                }
                if self.frame.is_async {
                    yielded = yielded.awaited();
                }
                if let Some(of) = self.frame.ret
                    && let Some(place) = self.c.property_place(of, None)
                    && value.is_some()
                {
                    match star {
                        true => {
                            let at = self.range(value);
                            self.check_value(&yielded, None, place, at, places::MAX_DEPTH);
                        }
                        false => self.check_against(value, place),
                    }
                }
                self.frame.result.get_or_insert_default().join(&yielded);
                Value::default()
            }
            ExprKind::As { expr, ty } | ExprKind::Satisfies { expr, ty } => {
                let value = self.expr(expr);
                let place = (self.file, ty);
                self.check_against(expr, place);
                match self.declared_value(place) {
                    Some(declared) => value.declared_as(declared),
                    None => value,
                }
            }
            ExprKind::AsConst(inner)
            | ExprKind::NonNull(inner)
            | ExprKind::Instantiation { expr: inner, .. } => self.expr(inner),
            ExprKind::Jsx(jsx) => {
                let mut all = Value::default();
                let props = self.place_of_props(hir[jsx].tag);
                for attribute in hir[jsx].attrs.iter() {
                    let hir::Prop {
                        key, value, kind, ..
                    } = hir[attribute];
                    all.join(&self.optional_expr(value).whole());
                    if let Some(props) = props
                        && kind != PropKind::Spread
                        && value.is_some()
                        && let Some(place) = self.c.property_place(props, key.name())
                    {
                        self.check_against(value, place);
                    }
                }
                for child in hir.ids(hir[jsx].children) {
                    all.join(&self.expr(child).whole());
                }
                Value::of_parts(Vec::new(), all)
            }
            ExprKind::ImportCall { args, .. } => {
                hir.ids(args).for_each(|argument| {
                    self.expr(argument);
                });
                Value::default()
            }
            _ => Value::default(),
        }
    }
}
