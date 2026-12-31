//! `noUncheckedSpreads` and `noAnyFromConditionalTypes`, two options that TypeScript doesn't have. Each reports code that
//! TypeScript accepts although a value can have a type that the code rules out.

use super::sink::Arg;
use super::*;
use crate::bind::Decl;
use crate::hir::{ExprKind, ExprTag, Keyword, PropKind, TypeNodeKind};

impl<'p, 's> Checker<'p, 's> {
    pub(super) fn check_holes(&mut self, file: FileId) {
        let options = self.module_options(file);
        if options.no_unchecked_spreads {
            self.check_spreads_into_index_signatures(file);
        }
        if options.no_any_from_conditional_types {
            self.check_conditional_types_that_are_any(file);
        }
    }

    /// `{ a: 1, ...record }` has no index signature, so TypeScript doesn't compare the values of `record` with the index
    /// signature of the type that's expected.
    fn check_spreads_into_index_signatures(&mut self, file: FileId) {
        let hir = self.hir(file);
        for &e in self.exprs_by_kind(file).of(ExprTag::Object) {
            let ExprKind::Object(props) = hir[e].kind else {
                continue;
            };
            if !props.iter().any(|p| hir[p].kind == PropKind::Spread) {
                continue;
            }
            // With an index signature of its own TypeScript compares it.
            let own = self.type_of_expr(file, e);
            if self.index_type_of_type(own, TypeId::STRING).is_some() {
                continue;
            }
            let expected = self.apparent_type_of_contextual_type(file, e, ContextFlags::empty());
            let Some(expected) =
                expected.and_then(|ty| self.index_type_of_type(ty, TypeId::STRING))
            else {
                continue;
            };
            for p in props.iter().filter(|&p| hir[p].kind == PropKind::Spread) {
                let spread = self.type_of_expr(file, hir[p].value);
                let spread = self.remove_definitely_falsy(spread);
                let Some(value) = self.index_type_of_type(spread, TypeId::STRING) else {
                    continue;
                };
                let parts = match self.data(value) {
                    TypeData::Union(parts) => parts.to_vec(),
                    _ => vec![value],
                };
                let wrong = parts
                    .into_iter()
                    .find(|&it| !self.is_assignable(it, expected));
                if let Some(wrong) = wrong {
                    let args = [Arg::Type(wrong), Arg::Type(expected)];
                    self.error(file, hir[p].value, 100809, &args);
                }
            }
        }
    }

    fn check_conditional_types_that_are_any(&mut self, file: FileId) {
        let hir = self.hir(file);
        for index in 0..hir.types.len() {
            let node = TypeNodeId(index as u32);
            let TypeNodeKind::Ref { name, args } = hir[node].kind else {
                continue;
            };
            if args.is_empty() || self.bound(file).is_unchecked_type(index) {
                continue;
            }
            let scope = self.bound(file).type_scope[index];
            let Some(alias) = self.resolve_type_reference_name(file, scope, name, true) else {
                continue;
            };
            let declarations = self.files().decls_of(alias);
            let is_conditional = declarations.iter().any(|&(of, declaration)| {
                let hir = self.hir(of);
                matches!(declaration, Decl::Alias(alias)
                    if matches!(hir[hir[alias].ty].kind, TypeNodeKind::Cond { no, .. }
                        if matches!(hir[no].kind, TypeNodeKind::Keyword(Keyword::Any))))
            });
            if !is_conditional || self.type_from_node(file, node) != TypeId::ANY {
                continue;
            }
            let mut args = hir.ids(args);
            if !args.any(|arg| {
                let ty = self.type_from_node(file, arg);
                self.is_made_from_any(ty, 3)
            }) {
                self.error(file, node, 100810, &[]);
            }
        }
    }

    /// `any`, or a type with a part that is.
    fn is_made_from_any(&mut self, ty: TypeId, depth: u32) -> bool {
        if self.is_any(ty) {
            return true;
        }
        if depth == 0 {
            return false;
        }
        if let TypeData::Union(parts) | TypeData::Intersection(parts) = self.data(ty) {
            return parts.iter().any(|&it| self.is_made_from_any(it, depth - 1));
        }
        if matches!(self.data(ty), TypeData::Ref { .. } | TypeData::Tuple { .. }) {
            let mut args = self.type_arguments(ty).iter();
            if args.any(|&it| self.is_made_from_any(it, depth - 1)) {
                return true;
            }
        }
        if [TypeId::STRING, TypeId::NUMBER].into_iter().any(|key| {
            let element = self.index_type_of_type(ty, key);
            element.is_some_and(|it| self.is_made_from_any(it, depth - 1))
        }) {
            return true;
        }
        let Some(members) = self.structured_members(ty) else {
            return false;
        };
        let signatures = [members.call_signatures(), members.construct_signatures()].concat();
        for signature in signatures {
            let returned = self.sig_return(signature);
            let params = self.sig_params(signature);
            if self.is_made_from_any(returned, depth - 1)
                || (params.iter()).any(|it| self.is_made_from_any(it.ty, depth - 1))
            {
                return true;
            }
        }
        // Those of a built-in type are the same whatever the type is made from.
        let properties = match self.is_plain_object_type(ty) {
            true => self.properties_of_type(ty),
            false => &[],
        };
        properties.iter().any(|it| {
            let ty = self.type_of_prop(it, MapperId::IDENTITY);
            self.is_made_from_any(ty, depth - 1)
        })
    }
}
