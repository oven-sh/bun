#![warn(unused_must_use)]
use super::visit_define::copy_parts;
use crate::p::P;
use crate::parser::options::JSX::{MemberList, Pragma, Runtime};
use crate::parser::{JSXImport, UsedAs, prefill};
use bun_ast::{E, Expr, ExprData as Data, ExprNodeList, G, Loc, LocRef, flags, symbol};

fn is_key(property: &G::Property) -> bool {
    matches!(property.key, Some(Expr { data: Data::EString(name), .. }) if name.eql_comptime(b"key"))
}

/// Where "props" is in "<div {...props} key={key} />"
fn spread_before_key(properties: &[G::Property]) -> Option<Loc> {
    let spread = (properties.iter().rev())
        .skip_while(|property| !is_key(property))
        .find(|property| property.kind == G::PropertyKind::Spread)?;
    Some(spread.value?.loc)
}

/// "{ a }" in "<div {...{ a }} />"
fn only_spread_object(properties: &[G::Property]) -> Option<bun_ast::StoreRef<E::Object>> {
    match properties {
        [only] if only.kind == G::PropertyKind::Spread => only.value?.data.e_object(),
        _ => None,
    }
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    // PERF(port:frame): keep these large, infrequently-taken arms out of the
    // `visit_expr_as` dispatcher frame. Without `inline(never)` LLVM folds the
    // big match arms into the recursive dispatcher, inflating its stack frame to
    // ~968B; deep ASTs then thrash L1d on the spill/reload (the spill into that
    // frame is the #2 hottest bun-native instruction under `bun --bun lint`).
    #[inline(never)]
    pub(super) fn e_jsx_element(p: &mut Self, e: &mut Expr) {
        let Data::EJsxElement(mut element) = e.data else {
            return;
        };

        let is_component = element.tag.is_some_and(|tag| !tag.is_string());
        if let Some(tag) = &mut element.tag {
            p.visit_expr(tag);
        }
        for property in element.properties.slice_mut() {
            if let Some(value) = &mut property.value {
                p.visit_expr(value);
            }
        }
        for child in element.children.slice_mut() {
            p.visit_expr(child);
        }

        if p.options.jsx.preserve {
            p.preserve_jsx_element(e, element.tag.as_mut().filter(|_| is_component));
        } else {
            *e = p.lower_jsx_element(e.loc, &mut element);
        }
    }

    #[cold]
    #[inline(never)]
    fn preserve_jsx_element(&mut self, e: &mut Expr, component: Option<&mut Expr>) {
        // Like tsc, keep the import of the factory for whatever compiles the element
        if TYPESCRIPT && !self.options.bundle {
            self.jsx_classic_member_expression(e.loc, |jsx| &jsx.factory);
            self.jsx_classic_member_expression(e.loc, |jsx| &jsx.fragment);
        }

        // "const A = 'B'; <A />" => "(Tag = 'B', <Tag />)"
        if let Some(tag) = component
            && !self.keep_as_jsx_tag(*tag)
        {
            let loc = tag.loc;
            let ref_ = self.declare_generated_symbol(symbol::Kind::Hoisted, b"Tag");
            self.relocated_top_level_vars.push(LocRef { loc, ref_ });
            self.record_usage(ref_);
            let value = core::mem::replace(tag, Expr::init_identifier(ref_, loc));
            self.keep_as_jsx_tag(*tag);
            *e = Expr::assign(self.arena, *tag, value).join_with_comma(self.arena, *e);
        }
    }

    /// False if a visited tag cannot be written as one, because something was inlined into it.
    fn keep_as_jsx_tag(&mut self, tag: Expr) -> bool {
        let Some(ref_) = tag.root_of_dot_chain() else {
            return false;
        };
        if let Data::EDot(_) = tag.data {
            // The linker must keep "a" in "<a.b />" even if it knows what "a.b" is
            self.record_usage(ref_);
            return true;
        }

        let ref_ = symbol::follow_symbols(&self.symbols, ref_);
        let is_renamed = self.will_use_renamer();
        let Some(symbol) = self.symbols.get_mut(ref_.inner_index() as usize) else {
            return false;
        };
        symbol.set_must_start_with_capital_letter_for_jsx(true);
        (is_renamed && symbol.slot_namespace() == symbol::SlotNamespace::Default)
            || !(symbol.original_name.first()).is_some_and(u8::is_ascii_lowercase)
    }

    #[inline(never)]
    fn lower_jsx_element(&mut self, loc: Loc, element: &mut E::JSXElement) -> Expr {
        let is_automatic = self.options.jsx.runtime == Runtime::Automatic;
        element.children.retain(|child| !child.is_missing());

        // A missing tag is a fragment
        let tag = match element.tag {
            Some(tag) => tag,
            None if is_automatic => self.jsx_import(JSXImport::Fragment, loc),
            None => self.jsx_classic_member_expression(loc, |jsx| &jsx.fragment),
        };

        let (target, args) = if !is_automatic {
            (
                self.jsx_classic_member_expression(loc, |jsx| &jsx.factory),
                self.create_element_args(loc, tag, element),
            )
        } else if let Some(spread_loc) = spread_before_key(&element.properties) {
            if self.warns_about_weird_code()
                && !core::mem::replace(&mut self.has_classic_runtime_warned, true)
            {
                self.log().add_warning(
                    Some(self.source),
                    spread_loc,
                    b"\"key\" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.",
                );
            }
            (
                self.jsx_import(JSXImport::CreateElement, loc),
                self.create_element_args(loc, tag, element),
            )
        } else {
            // TypeScript considers spread children to be static
            let is_static_children = match element.children.slice() {
                [] => false,
                [only] => matches!(only.data, Data::ESpread(_)),
                _ => true,
            };
            (
                self.jsx_import_automatic(loc, is_static_children),
                self.jsx_runtime_args(loc, tag, element, is_static_children),
            )
        };

        let is_pure = !self.options.ignore_dce_annotations && !self.options.jsx.side_effects;
        self.new_expr(
            E::Call {
                target,
                args,
                can_be_unwrapped_if_unused: match is_pure {
                    true => E::CallUnwrap::IfUnused,
                    false => E::CallUnwrap::Never,
                },
                was_jsx_element: true,
                close_paren_loc: element.close_tag_loc,
                ..Default::default()
            },
            loc,
        )
    }

    /// The factory or the fragment of the classic runtime, resolved from the current scope
    pub(crate) fn jsx_classic_member_expression(
        &mut self,
        loc: Loc,
        members: fn(&Pragma) -> &MemberList,
    ) -> Expr {
        let parts = copy_parts(self.arena, members(&self.options.jsx).iter());

        // With a second use, its initializer is not inlined into the pure call and "a.h()" keeps its "this"
        if let [name, ..] = parts
            && let ref_ = self.find_symbol_with_record_usage::<false>(loc, name).r#ref
            && ref_.is_valid()
            && !self.const_values.contains_key(&ref_)
            && self.symbols[ref_.inner_index() as usize].kind != symbol::Kind::Import
        {
            self.record_usage(ref_);
        }
        self.instantiate_define_parts(loc, parts, UsedAs::Value)
    }

    fn jsx_props(&mut self, loc: Loc, mut properties: G::PropertyList) -> Expr {
        if self.should_mangle()
            && properties
                .iter()
                .any(|property| property.kind == G::PropertyKind::Spread)
        {
            properties = bun_ast::simplify::mangle_object_spread(self.arena, &properties);
        }
        self.new_expr(
            E::Object {
                properties,
                ..Default::default()
            },
            loc,
        )
    }

    /// "createElement(type, props, ...children)"
    fn create_element_args(
        &mut self,
        loc: Loc,
        tag: Expr,
        element: &mut E::JSXElement,
    ) -> ExprNodeList {
        let mut args = ExprNodeList::with_capacity_in(2 + element.children.len(), self.arena);
        args.push(self.arena, tag);
        args.push(
            self.arena,
            match element.properties.is_empty() {
                true => self.new_expr(E::Null {}, loc),
                false => self.jsx_props(loc, core::mem::take(&mut element.properties)),
            },
        );
        args.extend_from_slice(self.arena, &element.children);
        args
    }

    /// "jsx(type, props, key)" or "jsxDEV(type, props, key, isStaticChildren, source, self)"
    fn jsx_runtime_args(
        &mut self,
        loc: Loc,
        tag: Expr,
        element: &mut E::JSXElement,
        is_static_children: bool,
    ) -> ExprNodeList {
        let mut properties = core::mem::take(&mut element.properties);
        let mut key = None;
        properties.retain(|property| {
            let is_key = is_key(property);
            if is_key {
                key = property.value;
            }
            !is_key
        });

        // Copied, because another expression can reference the same object (e.g. a macro result)
        let objects = core::iter::successors(only_spread_object(&properties), |object| {
            only_spread_object(&object.properties)
        });
        if let Some(object) = objects.last() {
            let has_children = !element.children.is_empty();
            let capacity = object.properties.len() + usize::from(has_children);
            properties = G::PropertyList::with_capacity_in(capacity, self.arena);
            properties.extend_from_slice(self.arena, &object.properties);
        }

        let children = match is_static_children {
            true => Some(self.new_expr(
                E::Array {
                    is_single_line: element.children.len() < 2,
                    items: core::mem::take(&mut element.children),
                    ..Default::default()
                },
                element.close_tag_loc,
            )),
            false => element.children.first().copied(),
        };
        if children.is_some() {
            properties.push(
                self.arena,
                G::Property {
                    key: Some(self.new_expr(prefill::string::CHILDREN, loc)),
                    value: children,
                    ..Default::default()
                },
            );
        }
        let props = self.jsx_props(loc, properties);

        if !self.options.jsx.development {
            return ExprNodeList::from_iter_in([tag, props].into_iter().chain(key), self.arena);
        }

        let undefined = self.new_expr(E::Undefined {}, loc);
        let is_static_children = self.new_expr(
            E::Boolean {
                value: is_static_children,
            },
            loc,
        );
        // "this" throws before "super()"
        let this = match (element.flags).contains(flags::JSXElement::IsInDerivedClassCtor) {
            true => undefined,
            false => self.new_expr(E::This {}, loc),
        };
        let key = key.unwrap_or(undefined);
        ExprNodeList::from_slice_in(
            &[tag, props, key, is_static_children, undefined, this],
            self.arena,
        )
    }
}
