//! Minifies expressions whose operands have been visited.

use crate::p::P;
use crate::scan::scan_side_effects::SideEffects;
use bun_ast::expr::PrimitiveType;
use bun_ast::known_value::to_int32;
use bun_ast::simplify::{
    HelperContext as _, inline_spreads_of_array_literals, mangle_object_spread,
};
use bun_ast::{E, Expr, ExprData, G, Loc, flags};
use bun_core::strings;

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// "null?.a" => "void 0". The rest of the chain then has "void 0" for a target, and goes the same way.
    #[inline(never)]
    pub(crate) fn fold_optional_chain(&mut self, target: Expr) -> Option<Expr> {
        SideEffects::to_null_or_undefined(self, &target.data).filter(|known| known.value)?;
        let undefined = Expr::init(E::Undefined {}, target.loc);
        Some(
            SideEffects::simplify_unused_expr(self, target)
                .map_or(undefined, |effects| effects.join_with_comma(undefined)),
        )
    }

    #[inline(never)]
    pub(crate) fn mangle_call(&mut self, loc: Loc, call: &mut E::Call) -> Option<Expr> {
        // "eval(...[a])" is an indirect eval in V8
        if call.kind != E::CallKind::DirectEval
            && let Some(args) = inline_spreads_of_array_literals(&call.args)
        {
            call.args = args;
        }
        if call.optional_chain.is_some() {
            return self.fold_optional_chain(call.target);
        }

        match call.target.data {
            ExprData::EDot(dot)
                if dot.optional_chain.is_none() && !call.kind.drops_this_of(&call.target) =>
            {
                self.fold_method_call(loc, dot.target, dot.name.slice(), &call.args)
            }
            _ => None,
        }
    }

    /// "const a = 'b'.toString(); require(a)" is a way to keep "b" out of a bundle.
    /// "enum E { A = (1).toString() }" has a reverse mapping, and "enum E { A = '1' }" has none.
    pub(crate) fn must_stay_a_call(&self, result: Expr) -> bool {
        let is_in_enum =
            (self.current_scope.ts_namespace.as_ref()).is_some_and(|it| it.is_enum_scope);
        (self.options.bundle || is_in_enum) && result.known_primitive() == PrimitiveType::String
    }

    /// A variable that holds a constant is inlined: into a path, or for a macro even if it changes.
    pub(crate) fn may_uncover_constants(&self) -> bool {
        !self.options.bundle && self.macro_call_count == 0
    }

    fn name_of_global(&self, expr: Expr) -> Option<&'a [u8]> {
        let id = expr.data.e_identifier()?;
        (self.is_unbound(id.ref_) && !id.must_keep_due_to_with_stmt())
            .then(|| self.load_name_from_ref(id.ref_))
    }

    fn fold_method_call(&self, loc: Loc, target: Expr, name: &[u8], args: &[Expr]) -> Option<Expr> {
        let ascii =
            |text: &[u8]| Expr::init(E::String::init(self.arena.alloc_slice_copy(text)), loc);
        let int_arg_or = |default: i32| match args {
            [] => Some(default),
            [arg] => as_int32(arg.unwrap_inlined().data.e_number()?.value()),
            _ => None,
        };

        match (target.data, name) {
            (ExprData::EString(string), b"charCodeAt") => {
                let index = usize::try_from(int_arg_or(0)?).unwrap_or(usize::MAX);
                let string = string.flattened(self.arena);
                let code = if string.is_utf16() {
                    string.slice16().get(index).map(|&code| f64::from(code))
                } else if strings::is_all_ascii(string.slice8()) {
                    string.slice8().get(index).map(|&code| f64::from(code))
                } else {
                    return None;
                };
                Some(Expr::init(E::Number::new(code.unwrap_or(f64::NAN)), loc))
            }

            (ExprData::EIdentifier(_), b"fromCharCode")
                if self.name_of_global(target)? == b"String" =>
            {
                let codes = args
                    .iter()
                    .map(|arg| Some(to_int32(arg.data.to_number()?) as u16))
                    .collect::<Option<Vec<u16>>>()?;
                Some(if codes.iter().all(|&code| code < 0x80) {
                    ascii(&codes.iter().map(|&code| code as u8).collect::<Vec<u8>>())
                } else {
                    Expr::init(
                        E::String::init_utf16(self.arena.alloc_slice_copy(&codes)),
                        loc,
                    )
                })
            }

            (ExprData::ENumber(number), b"toString") => {
                let radix = u32::try_from(int_arg_or(10)?)
                    .ok()
                    .filter(|radix| (2..=36).contains(radix))?;
                if !number.value().is_finite() {
                    return target.to_string_expr_without_side_effects(self.arena);
                }
                let int = as_int32(number.value())?;
                let mut text = Vec::new();
                for rest in core::iter::successors(Some(int.unsigned_abs()), |&rest| {
                    (rest >= radix).then_some(rest / radix)
                }) {
                    text.push(char::from_digit(rest % radix, radix)? as u8);
                }
                text.extend((int < 0).then_some(b'-'));
                text.reverse();
                Some(ascii(&text))
            }

            // "/a/ig" turns into "/a/gi"
            (ExprData::ERegExp(regexp), b"toString")
                if args.is_empty()
                    && regexp.flags().is_sorted()
                    && strings::is_all_ascii(&regexp.value) =>
            {
                Some(ascii(&regexp.value))
            }

            (ExprData::EString(_) | ExprData::EBoolean(_), b"toString") if args.is_empty() => {
                target.to_string_expr_without_side_effects(self.arena)
            }

            _ => None,
        }
    }

    /// "{ a: 1, b: 2 }.a" => "1"
    #[inline(never)]
    pub(crate) fn fold_property_of_object_literal(
        &mut self,
        loc: Loc,
        object: &E::Object,
        name: &[u8],
    ) -> Option<Expr> {
        let is_only_property = object.properties.len() == 1;
        if !is_only_property && !self.may_uncover_constants() {
            return None;
        }
        let mut found = None;
        let mut has_null_prototype = false;
        for property in object.properties.iter() {
            let (key, value) = (property.key?.data.e_string()?, property.value?);
            let is_shorthand = property.flags.contains(flags::Property::WasShorthand);
            // "new ({ a() {} }.a)" must throw
            if property.flags.contains(flags::Property::IsComputed)
                || property.flags.contains(flags::Property::IsMethod)
                || (!self.should_mangle() && (is_shorthand || !is_only_property))
                || (!is_only_property && !self.can_skip_evaluating(&value))
            {
                return None;
            }

            if key.eql_comptime(b"__proto__") {
                if is_shorthand {
                    return None;
                }
                has_null_prototype = matches!(value.data, ExprData::ENull(_));
            } else if key.eql_bytes(name) {
                found = Some(value);
            }
        }

        match found {
            Some(value) => (value.can_be_inlined_from_property_access()
                // "{ [name]: class {} }[name]" gives a name that survives minifying
                && !value.is_anonymous_named())
            .then_some(value),
            None => (has_null_prototype && self.should_mangle() && self.may_uncover_constants())
                .then(|| Expr::init(E::Undefined {}, loc)),
        }
    }

    /// "a['123']" => "a[123]"
    #[inline(never)]
    pub(crate) fn mangle_index(&self, index: &mut E::Index) {
        if !index.is_import_property_use
            // "[() => {}][0]" is folded, which can name the function
            && !matches!(index.target.data, ExprData::EArray(_))
            && let Some(int) = self.equivalent_int_of_string(index.index)
        {
            index.index.data = ExprData::ENumber(E::Number::new(int.into()));
        }
    }

    /// The integer that prints as this string.
    fn equivalent_int_of_string(&self, expr: Expr) -> Option<i32> {
        let string = expr
            .unwrap_inlined()
            .data
            .e_string()
            .filter(|string| string.is_utf8())?;
        match string.flattened(self.arena).slice8() {
            text @ ([b'0'] | [b'1'..=b'9', ..] | [b'-', b'1'..=b'9', ..]) => {
                core::str::from_utf8(text).ok()?.parse().ok()
            }
            _ => None,
        }
    }

    /// "{ ['a']: 1, '2': 3 }" => "{ a: 1, 2: 3 }". The `special` names mean something else without the brackets.
    fn mangle_property_key(&self, property: &mut G::Property, special: &[&'static [u8]]) {
        let Some(key) = &mut property.key else { return };
        key.data = match (
            self.equivalent_int_of_string(*key),
            key.unwrap_inlined().data,
        ) {
            (Some(int @ 0..), _) => ExprData::ENumber(E::Number::new(int.into())),
            _ if !property.flags.contains(flags::Property::IsComputed) => return,
            (_, number @ ExprData::ENumber(_)) => number,
            (_, ExprData::EString(mut string)) => {
                string.resolve_rope_if_needed(self.arena);
                // V8 and JavaScriptCore take "#constructor" in quotes for a private name
                if special.iter().any(|name| string.eql_comptime(name))
                    || string.eql_comptime(b"#constructor")
                {
                    return;
                }
                ExprData::EString(string)
            }
            _ => return,
        };
        property.flags.remove(flags::Property::IsComputed);
    }

    #[inline(never)]
    pub(crate) fn mangle_object(&self, object: &mut E::Object, inlines_spreads: bool) {
        // The properties of a macro's result are looked up by their string keys
        if object.was_originally_macro {
            return;
        }
        for property in object.properties.iter_mut() {
            self.mangle_property_key(property, &[b"__proto__"]);
        }
        if inlines_spreads {
            object.properties = mangle_object_spread(&object.properties);
        }
    }

    #[inline(never)]
    pub(crate) fn mangle_class(&self, class: &mut G::Class) {
        // Lowering hands the keys to the decorators, and assigns fields only if no key is computed
        if class.decorators != G::ClassDecorators::None
            || (TYPESCRIPT && !self.options.use_define_for_class_fields)
        {
            return;
        }

        let properties = class.properties.slice_mut();
        let mut end = 0;
        for i in 0..properties.len() {
            let mut property = properties[i];
            if property
                .class_static_block
                .is_some_and(|block| block.stmts.is_empty())
            {
                continue;
            }
            let has = |flag| property.flags.contains(flag);
            let special: &[&[u8]] = match (
                has(flags::Property::IsStatic),
                has(flags::Property::IsMethod),
            ) {
                (false, _) => &[b"constructor"],
                (true, true) => &[b"prototype"],
                (true, false) => &[b"constructor", b"prototype"],
            };
            self.mangle_property_key(&mut property, special);
            properties[end] = property;
            end += 1;
        }
        class.properties.truncate(end);
    }
}

fn as_int32(number: f64) -> Option<i32> {
    Some(number as i32).filter(|&int| f64::from(int) == number)
}
