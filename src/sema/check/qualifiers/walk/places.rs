use super::*;

/// How deep the parts of one value are compared with those of a type.
pub(super) const MAX_DEPTH: u32 = 8;

impl<'a, 'v, 'p, 's> Walk<'a, 'v, 'p, 's> {
    // ───────────────────────────── names ─────────────────────────────

    #[optimize(size)]
    pub(super) fn name(&mut self, e: ExprId, name: Atom) -> Value {
        let Some(found) = self.c.symbol_of_identifier(self.file, e, name) else {
            return Value::default();
        };
        let AliasTarget::Symbol(symbol) = self.c.resolve_symbol(found) else {
            return Value::default();
        };
        self.check_existence(e, name, symbol);
        self.value_of_symbol(found, symbol)
    }

    /// `symbol`: what `found` is an alias of, or itself.
    fn value_of_symbol(&mut self, found: Sym, symbol: Sym) -> Value {
        let Some(variable) = self.state.get(found) else {
            return self.unchanged_value(found, symbol);
        };
        let mut value = variable.value;
        if variable.or_unchanged {
            value.join(&self.unchanged_value(found, symbol));
        }
        value
    }

    #[optimize(size)]
    fn unchanged_value(&mut self, variable: Sym, resolved: Sym) -> Value {
        if resolved.id.is_none() {
            return Value::default();
        }
        match self.constants.get(&variable) {
            Some(value) => value.clone(),
            None => self.summary_of(Subject::Variable(resolved)).result.clone(),
        }
    }

    /// Stands for `this`.
    pub(super) fn this(&self) -> Sym {
        Sym {
            file: self.file,
            id: SymbolId::NONE,
        }
    }

    /// `a.b.c` or `this.b.c`
    #[optimize(size)]
    pub(super) fn reference_of(&mut self, e: ExprId) -> Option<Reference> {
        let mut path = Vec::new();
        let mut at = e;
        loop {
            match self.hir()[at].kind {
                ExprKind::Dot { obj, name, .. } => {
                    path.push(name);
                    at = obj;
                }
                ExprKind::Index { obj, index, .. } => {
                    path.push(self.name_of_index(index)?);
                    at = obj;
                }
                ExprKind::NonNull(inner) => at = inner,
                ExprKind::This => {
                    path.reverse();
                    return Some((self.this(), path));
                }
                ExprKind::Ident(name) => {
                    path.reverse();
                    let symbol = self.c.symbol_of_identifier(self.file, at, name)?;
                    return Some((symbol, path));
                }
                _ => return None,
            }
        }
    }

    /// `a["name"]` and `a[0]`
    #[optimize(size)]
    pub(super) fn name_of_index(&self, index: ExprId) -> Option<Atom> {
        let hir = self.hir();
        match hir[index].kind {
            ExprKind::String(name) => Some(name),
            ExprKind::Number(number) => {
                let text = crate::atom::number_to_string(*hir.numbers.get(number as usize)?);
                Some(self.c.files().atoms.intern(&text))
            }
            _ => None,
        }
    }

    /// Reports a use of a variable that is `T when C` where `C` isn't known to hold.
    #[optimize(size)]
    fn check_existence(&mut self, e: ExprId, name: Atom, symbol: Sym) {
        let declarations = self.c.files().decls_of(symbol);
        for &(file, declaration) in declarations.iter() {
            let Decl::Var(pat) = declaration else {
                continue;
            };
            let hir = self.c.hir(file);
            let PatParent::Var(decl) = self.c.bound(file).pat_parent[pat.idx()] else {
                continue;
            };
            let Some(when) = qualifier_of(hir, hir[decl].ty, QualifierKind::When) else {
                continue;
            };
            let condition = operand_text(hir, &when);
            if !self.state.has_fact(&existence(&condition)) {
                let name = self.text(name);
                let args = [Arg::Bytes(&name), Arg::Bytes(&condition)];
                self.report(self.range(e), 100805, &args);
            }
        }
    }

    /// The value of a variable that the code being walked doesn't declare.
    pub(super) fn value_of_variable(&mut self, symbol: Sym) -> Value {
        let declarations = self.c.files().decls_of(symbol);
        let mut all = Value::default();
        for &(file, declaration) in declarations.iter() {
            if let Decl::Var(pat) | Decl::Param(pat) = declaration {
                let declared = Walk::new(self.c, self.analysis, file, false).declared(symbol, pat);
                all.join(&declared);
            }
        }
        all
    }

    /// `pat` binds `symbol`, in the file being walked.
    #[optimize(size)]
    fn declared(&mut self, symbol: Sym, pat: PatId) -> Value {
        let hir = self.hir();
        let parents = &self.c.bound(self.file).pat_parent;
        let mut root = pat;
        loop {
            match parents[root.idx()] {
                PatParent::Prop(outer, _) | PatParent::Elem(outer, _) => root = outer,
                PatParent::Var(decl) => {
                    self.var_decl(decl);
                    break;
                }
                PatParent::Param(param) => {
                    self.param(param, Value::default(), None);
                    break;
                }
                PatParent::None => return Value::default(),
            }
        }
        let place = match parents[root.idx()] {
            PatParent::Var(decl) if root == pat => hir[decl].ty,
            PatParent::Param(param) if root == pat => hir[param].ty,
            _ => TypeNodeId::NONE,
        };
        let mut value = match self.state.get(symbol) {
            Some(variable) => variable.value,
            None => self.constants.get(&symbol).cloned().unwrap_or_default(),
        };
        if place.is_some() && self.declared_value((self.file, place)).is_some() {
            return value;
        }
        // Any function can have assigned to it.
        value.join(&self.assigned(symbol, false));
        value
    }

    /// What is assigned to `symbol`, in the file being walked.
    #[optimize(size)]
    pub(super) fn assigned(&mut self, symbol: Sym, only_elsewhere: bool) -> Value {
        let (hir, bound) = (self.hir(), self.c.bound(self.file));
        let mut all = Value::default();
        for &(_, target) in bound.assignments_to(symbol.id) {
            let parent = bound.parent_of_expr(target);
            if only_elsewhere
                && self.c.declaration_container(self.file, symbol.id)
                    == Some(self.c.get_control_flow_container(self.file, parent))
            {
                continue;
            }
            if let Parent::Expr(parent) = parent
                && let ExprKind::Assign {
                    target: assigned,
                    value: from,
                    ..
                } = hir[parent].kind
                && assigned == target
            {
                all.join(&self.expr(from));
            }
        }
        all
    }

    pub(super) fn assigned_elsewhere(&mut self, symbol: Sym) -> Value {
        let summary = self.summary_of(Subject::AssignedElsewhere(symbol));
        summary.result.clone()
    }

    /// The property `name` of `obj`, whose value is `value`.
    #[optimize(size)]
    pub(super) fn property_of(&mut self, obj: ExprId, value: &Value, name: Atom) -> Value {
        if value.knows_property(name) {
            return value.property(Some(name));
        }
        let place = self.place_of_property(obj, name);
        if let Some(declared) = place.and_then(|it| self.declared_value(it)) {
            return declared;
        }
        match self.exported_variable(obj, name) {
            Some(symbol) => self.summary_of(Subject::Variable(symbol)).result.clone(),
            None => value.property(Some(name)),
        }
    }

    /// Whether a spread of `obj` always sets the property.
    #[optimize(size)]
    pub(super) fn always_spreads(&mut self, obj: ExprId, name: Atom) -> bool {
        let ty = self.c.type_of_expr(self.file, obj);
        let ty = self.c.apparent_type(ty);
        let one = [ty];
        let types = match self.c.data(ty) {
            TypeData::Union(types) => types,
            _ => &one[..],
        };
        types.iter().all(|&ty| {
            let property = self.c.get_property_of_type(ty, name);
            property.is_some_and(|(it, _)| {
                !it.flags.contains(PropFlags::OPTIONAL) && self.c.is_spreadable_property(it)
            })
        })
    }

    /// The variable that `obj.name` is, if `obj` is a namespace.
    #[optimize(size)]
    fn exported_variable(&mut self, obj: ExprId, name: Atom) -> Option<Sym> {
        let ExprKind::Ident(of) = self.hir()[obj].kind else {
            return None;
        };
        let found = self.c.symbol_of_identifier(self.file, obj, of)?;
        let is_variable = |it: &(FileId, Decl)| matches!(it.1, Decl::Var(_) | Decl::Param(_));
        if self.c.files().decls_of(found).iter().any(is_variable) {
            return None;
        }
        let ty = self.c.type_of_expr(self.file, obj);
        let (property, _) = self.c.get_property_of_type(ty, name)?;
        let PropSource::Symbol(symbol) = property.source else {
            return None;
        };
        let declarations = self.c.files().decls_of(symbol);
        declarations.iter().any(is_variable).then_some(symbol)
    }

    fn place_of_property(&mut self, obj: ExprId, name: Atom) -> Option<Place> {
        let ty = self.c.type_of_expr(self.file, obj);
        self.place_of_property_of_type(ty, name)
    }

    #[optimize(size)]
    pub(super) fn place_of_property_of_type(&mut self, ty: TypeId, name: Atom) -> Option<Place> {
        let (property, _) = self.c.get_property_of_type(ty, name)?;
        let PropSource::Symbol(symbol) = property.source else {
            return None;
        };
        let declarations = self.c.declarations_of_property(symbol);
        declarations.iter().find_map(|&(file, declaration)| {
            let hir = self.c.hir(file);
            let ty = match declaration {
                Decl::Member(member) => return self.c.type_of_member((file, member)),
                Decl::ParameterProperty(param) => hir[param].ty,
                Decl::Var(pat) => match self.c.bound(file).pat_parent[pat.idx()] {
                    PatParent::Var(decl) => hir[decl].ty,
                    _ => return None,
                },
                _ => return None,
            };
            ty.some().map(|ty| (file, ty))
        })
    }

    #[optimize(size)]
    pub(super) fn place_of_target(&mut self, target: ExprId) -> Option<Place> {
        match self.hir()[target].kind {
            ExprKind::Dot { obj, name, .. } => self.place_of_part(obj, Some(name)),
            ExprKind::Index { obj, index, .. } => {
                let name = self.name_of_index(index);
                self.place_of_part(obj, name)
            }
            ExprKind::Ident(name) => {
                let symbol = self.c.symbol_of_identifier(self.file, target, name)?;
                let (file, pat) = match self.c.files().decls_of(symbol).first()? {
                    &(file, Decl::Var(pat) | Decl::Param(pat)) => (file, pat),
                    _ => return None,
                };
                let ty = match self.c.bound(file).pat_parent[pat.idx()] {
                    PatParent::Var(decl) => self.c.hir(file)[decl].ty,
                    PatParent::Param(param) => self.c.hir(file)[param].ty,
                    _ => return None,
                };
                ty.some().map(|ty| (file, ty))
            }
            _ => None,
        }
    }

    fn place_of_part(&mut self, obj: ExprId, name: Option<Atom>) -> Option<Place> {
        let own = name.and_then(|name| self.place_of_property(obj, name));
        own.or_else(|| {
            let of = self.place_of_target(obj)?;
            self.c.property_place(of, name)
        })
    }

    /// A part of `[a, b.c] = value`
    fn assign_part(&mut self, target: ExprId, value: &Value) {
        if let Some(place) = self.place_of_target(target) {
            self.check_value(value, None, place, self.range(target), MAX_DEPTH);
        }
        self.assign(target, value);
    }

    #[optimize(size)]
    pub(super) fn assign(&mut self, target: ExprId, value: &Value) {
        if let ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } = self.hir()[target].kind {
            let object = self.expr(obj);
            self.touch_expr(&object, obj, "a property write");
        }
        if let ExprKind::Index { index, .. } = self.hir()[target].kind {
            let name = self.expr(index);
            self.touch_expr(&name, index, "a property name");
        }
        self.assign_known(target, value);
    }

    /// The same for a target that has been evaluated.
    #[optimize(size)]
    pub(super) fn assign_known(&mut self, target: ExprId, value: &Value) {
        match self.hir()[target].kind {
            ExprKind::Ident(_) | ExprKind::Dot { .. } => {
                if let Some(reference) = self.reference_of(target) {
                    let mut value = value.clone();
                    if reference.1.is_empty() {
                        value.join(&self.assigned_elsewhere(reference.0));
                    }
                    let mut state = std::mem::take(&mut self.state);
                    self.assign_in(&mut state, reference, value);
                    self.state = state;
                }
            }
            ExprKind::Index { index, .. } if self.name_of_index(index).is_some() => {
                if let Some(reference) = self.reference_of(target) {
                    let mut state = std::mem::take(&mut self.state);
                    self.assign_in(&mut state, reference, value.clone());
                    self.state = state;
                }
            }
            ExprKind::Index { obj, .. } => {
                let mut known = self.value_of(obj);
                if let Some(reference) = self.reference_of(obj) {
                    known.add_element(value);
                    let mut state = std::mem::take(&mut self.state);
                    self.assign_in(&mut state, reference, known);
                    self.state = state;
                }
            }
            ExprKind::Array(list) => {
                for (index, part) in self.hir().ids(list).enumerate() {
                    let part_value = match self.hir()[part].kind {
                        ExprKind::Spread(_) => value.elements(),
                        _ => value.property(Some(self.c.name_of_element(index))),
                    };
                    self.assign_part(part, &part_value);
                }
            }
            ExprKind::Object(props) => {
                for prop in props.iter() {
                    let name = self.hir()[prop].key.name();
                    self.assign_part(self.hir()[prop].value, &value.property(name));
                }
            }
            ExprKind::Spread(inner) | ExprKind::NonNull(inner) => self.assign(inner, value),
            ExprKind::As { expr, .. } | ExprKind::Satisfies { expr, .. } => {
                self.assign(expr, value);
            }
            // A default
            ExprKind::Assign {
                target,
                value: default,
                ..
            } => {
                let mut value = value.clone();
                value.join(&self.expr(default));
                self.assign_part(target, &value);
            }
            _ => {}
        }
    }

    #[optimize(size)]
    pub(super) fn assign_in(&mut self, state: &mut State, (symbol, path): Reference, value: Value) {
        let can_change = symbol.id.is_some()
            && !(self.c.files().bound(symbol.file))
                .assignments_to(symbol.id)
                .is_empty();
        let mut variable = match path.is_empty() {
            true => None,
            false => state.get(symbol),
        }
        .unwrap_or_default();
        if path.is_empty() {
            variable.value = value;
        } else {
            if state.get(symbol).is_none() {
                let target = match symbol.id.is_some() {
                    true => self.c.resolve_symbol(symbol).symbol().unwrap_or(symbol),
                    false => symbol,
                };
                variable.value = self.unchanged_value(symbol, target);
            }
            variable.value.set_property(&path, value);
        }
        variable.can_change = can_change;
        state.set(symbol, variable);
    }

    // ───────────────────────────── places ─────────────────────────────

    /// An operation that runs code of an opaque value.
    pub(super) fn touch(&mut self, value: &Value, at: (u32, u32), what: &str) {
        join_sources(&mut self.summary.touched, &value.sources);
        if self.analysis.vocabulary.is_opaque(value.origins) {
            self.report(at, 100802, &[Arg::Text(what)]);
        }
    }

    /// The same for an expression. A primitive value has no code to run.
    #[optimize(size)]
    pub(super) fn touch_expr(&mut self, value: &Value, e: ExprId, what: &str) {
        if value.origins == 0 && value.sources.is_empty() {
            return;
        }
        let ty = self.c.type_of_expr(self.file, e);
        let is_primitive = |ty| self.c.flags(ty) & tf::PRIMITIVE != 0;
        let has_no_code = match self.c.data(ty) {
            TypeData::Union(parts) => parts.iter().all(|&part| is_primitive(part)),
            _ => is_primitive(ty),
        };
        if !has_no_code {
            self.touch(value, self.range(e), what);
        }
    }

    /// Reports the parts of `e` that come from an origin that `place` doesn't take.
    #[optimize(size)]
    pub(super) fn check_against(&mut self, e: ExprId, place: Place) {
        if e.is_none() || place.1.is_none() {
            return;
        }
        self.check_function(e, place);
        let holds_origin = self.c.holds_origin(place);
        if !holds_origin && !self.c.holds(place, Held::Function) {
            return;
        }
        let hir = self.hir();
        // The parts of a literal are reported where they are.
        match hir[e].kind {
            _ if self
                .c
                .accepted_origin(self.analysis.vocabulary, place)
                .is_some() => {}
            ExprKind::Object(props) if !has_spread(hir, props) => {
                for prop in props.iter() {
                    if let Some(part) = self.c.property_place(place, hir[prop].key.name()) {
                        self.check_against(hir[prop].value, part);
                    }
                }
                return;
            }
            ExprKind::Array(list) if self.c.tuple_places(place).is_some() => {
                let places = self.c.tuple_places(place).unwrap_or_default();
                for (element, part) in hir.ids(list).zip(places) {
                    self.check_against(element, part);
                }
                return;
            }
            ExprKind::Array(list) => {
                if let Some(part) = self.c.property_place(place, None) {
                    for element in hir.ids(list) {
                        match hir[element].kind {
                            ExprKind::Spread(inner) => self.check_against(inner, place),
                            _ => self.check_against(element, part),
                        }
                    }
                }
                return;
            }
            ExprKind::Cond { branches, .. } => {
                let Branches { yes, no } = hir.branches(branches);
                self.check_against(yes, place);
                return self.check_against(no, place);
            }
            _ => {}
        }
        if !holds_origin {
            return;
        }
        let value = self.value_of(e);
        let ty = self.c.type_of_expr(self.file, e);
        self.check_value(&value, Some(ty), place, self.range(e), MAX_DEPTH);
    }

    /// `ty`: the type of the value, which can declare origins that the value says nothing about.
    #[optimize(size)]
    pub(super) fn check_value(
        &mut self,
        value: &Value,
        ty: Option<TypeId>,
        place: Place,
        at: (u32, u32),
        depth: u32,
    ) {
        if depth == 0 || place.1.is_none() || !self.c.holds_origin(place) {
            return;
        }
        if let Some((least, part)) = self.c.accepted_origin(self.analysis.vocabulary, place) {
            let name = self.c.text_before_qualifiers(part);
            return self.require(&value.whole(), at, least, &name);
        }
        if let Some(inner) = self.c.promised_place(place) {
            return self.check_value(&value.awaited(), None, inner, at, depth - 1);
        }
        for (name, part) in self.c.parts_with_origins(place) {
            let Some(name) = name else {
                self.check_value(&value.property(None), None, part, at, depth - 1);
                continue;
            };
            let declared = match ty.filter(|_| !value.knows_property(name)) {
                Some(ty) => match self.place_of_property_of_type(ty, name) {
                    Some(own) => self.declared_value(own),
                    None => None,
                },
                None => None,
            };
            let actual = declared.unwrap_or_else(|| value.property(Some(name)));
            self.check_value(&actual, None, part, at, depth - 1);
        }
    }

    #[optimize(size)]
    pub(super) fn require(&mut self, value: &Value, at: (u32, u32), least: u64, name: &[u8]) {
        for &source in &value.sources {
            let sink = Sink {
                source,
                least,
                name: name.into(),
            };
            if !self.summary.sinks.contains(&sink) {
                self.summary.sinks.push(sink);
            }
        }
        let vocabulary = self.analysis.vocabulary;
        if !vocabulary.is_trusted(value.origins, least) {
            let print = |origins| [name, b" by ", &vocabulary.print(origins)].concat();
            let (actual, expected) = (print(value.origins), print(least));
            self.report(at, 100800, &[Arg::Bytes(&actual), Arg::Bytes(&expected)]);
        }
    }
}

fn has_spread(hir: &File<'_>, props: Span<PropId>) -> bool {
    props.iter().any(|p| hir[p].kind == PropKind::Spread)
}
