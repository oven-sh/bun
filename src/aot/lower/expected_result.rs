use bun_sema::bind::Parent;
use bun_sema::check::aot::{CallTarget, FunctionRef, WrittenType};
use bun_sema::hir::{ExprId, ExprKind, FnBody};

use super::{CheckerTypeId, FileLowering, FunctionLowering};
use crate::builtins::id::{BuiltinClass, BuiltinId, BuiltinName};
use crate::builtins::{builtin_value_of, table};
use crate::ir::generated::{ExpectedResult, ExpectedResultFlags, LimitId};
use crate::ir::{ExpectedResultId, LayoutId, Primitives, TypeId, TypeTable};

impl FileLowering<'_, '_, '_, '_> {
    fn find_expected_result(&mut self, call: ExprId) -> Option<ExpectedResultId> {
        let hir = self.hir;
        let (ExprKind::Call(id) | ExprKind::TaggedTemplate(id)) = hir[call].kind else {
            return None;
        };
        let has_type_arguments = !hir.list_at(hir[id].type_args).is_empty();
        let may_be_query =
            matches!(hir[call].kind, ExprKind::TaggedTemplate(_)) && self.is_checked();
        if !has_type_arguments && !may_be_query {
            return self.find_result_written_over_parse(call);
        }
        let target = self.queries.resolved_call(call).ok()??;
        if !has_type_arguments && !self.answers_query(&target) {
            return None;
        }
        self.find_written_result(call, &target)
    }

    fn find_result_written_over_parse(&mut self, call: ExprId) -> Option<ExpectedResultId> {
        let hir = self.hir;
        let ExprKind::Call(id) = hir[call].kind else {
            return None;
        };
        let callee = self.skip_type_syntax(hir[id].callee);
        if self.builtins.builtin_of_expression(callee) != Some(BuiltinId::JSONParse) {
            let flags =
                ExpectedResultFlags::IS_MADE_BY_PARSER | ExpectedResultFlags::IS_ROWS_OF_QUERY;
            return self
                .parses_body(callee)
                .then(|| self.add_result_written_over_parse(call, flags))
                .flatten();
        }
        let mut arguments = hir.ids(hir[id].args);
        let (Some(text), None) = (arguments.next(), arguments.next()) else {
            return None;
        };
        if matches!(hir[text].kind, ExprKind::Spread(_)) {
            return None;
        }
        self.add_result_written_over_parse(call, ExpectedResultFlags::IS_MADE_BY_PARSER)
    }

    fn parses_body(&mut self, callee: ExprId) -> bool {
        let ExprKind::Dot {
            obj: holder, name, ..
        } = self.hir[callee].kind
        else {
            return false;
        };
        let Some(name) = self.inputs.builtin_names.get(name) else {
            return false;
        };
        if !table::is_name_of_parser(name) {
            return false;
        }
        let Ok(holder) = self.queries.expression_type(holder) else {
            return false;
        };
        let holder = self.map_type_at(holder).ty;
        let classes = self.fragment.types.get(holder).classes;
        !classes.is_empty()
            && classes
                .iter()
                .all(|part| is_body_parser(part.builtin_class, name))
    }

    fn add_result_written_over_parse(
        &mut self,
        call: ExprId,
        flags: ExpectedResultFlags,
    ) -> Option<ExpectedResultId> {
        let ty = self.find_type_written_over(call)?;
        let limit = LimitId::MaxExpectedResultLayouts;
        let layouts = self.collect_reached_layouts(ty, limit, true)?;
        if !self.holds_all_layouts_of(ty, &layouts) {
            return None;
        }
        self.note_what_is_built(ty, limit);
        let expected = ExpectedResult { ty, layouts, flags };
        Some(self.fragment.add_expected_result(expected))
    }

    fn holds_all_layouts_of(&self, ty: TypeId, layouts: &[LayoutId]) -> bool {
        let named = self.fragment.types.get(ty).layouts;
        named
            .iter()
            .all(|layout| layouts.binary_search(layout).is_ok())
    }

    fn find_type_written_over(&mut self, mut value: ExprId) -> Option<TypeId> {
        loop {
            let written = self.queries.contextual_type_of_settled_value(value).ok()?;
            let ty = written.map_or(TypeTable::ANYTHING, |written| self.result_type(written));
            if ty != TypeTable::ANYTHING {
                return Some(ty);
            }
            let Parent::Expr(around) = self.bound.parent_of_expr(value) else {
                return None;
            };
            if !matches!(self.hir[around].kind, ExprKind::As { expr, .. } if expr == value) {
                return None;
            }
            value = around;
        }
    }

    fn find_builtin_of_signature(&self, target: &CallTarget) -> Option<BuiltinId> {
        let types = self.inputs.builtin_types;
        let index = types.value_of_call_signature(self.queries.files(), target.declaration?)?;
        builtin_value_of(index).map(table::canonical_id)
    }

    fn answers_query(&self, target: &CallTarget) -> bool {
        let builtin = self.find_builtin_of_signature(target);
        builtin.is_some_and(table::answers_query)
    }

    fn has_type_arguments(&self, call: ExprId) -> bool {
        let hir = self.hir;
        let (ExprKind::Call(id) | ExprKind::TaggedTemplate(id)) = hir[call].kind else {
            return false;
        };
        !hir.list_at(hir[id].type_args).is_empty()
    }

    fn type_of_rows(&mut self, call: ExprId, query: CheckerTypeId) -> TypeId {
        let settled = match self.queries.awaited_type(query) {
            Ok(settled) => self.result_type(settled),
            Err(_) => TypeTable::ANYTHING,
        };
        // A query without a type argument settles to the `any[]` that its declaration defaults to.
        let says_nothing_of_rows = settled == TypeTable::ANYTHING
            || (settled == TypeTable::ARRAY && !self.has_type_arguments(call));
        if !says_nothing_of_rows {
            return settled;
        }
        match self.queries.contextual_type_of_settled_value(call) {
            Ok(Some(written)) => self.result_type(written),
            Ok(None) | Err(_) => TypeTable::ANYTHING,
        }
    }

    fn result_type(&mut self, ty: CheckerTypeId) -> TypeId {
        let mapped = self.map_type_at(ty);
        if !mapped.is_checked || mapped.ty == TypeTable::ANYTHING {
            return TypeTable::ANYTHING;
        }
        match self.queries.without_nullish(ty) {
            Ok(listed) if listed == ty => self
                .fragment
                .types
                .without_primitives(mapped.ty, Primitives::NULLISH),
            Ok(_) | Err(_) => mapped.ty,
        }
    }

    fn find_written_result(
        &mut self,
        call: ExprId,
        target: &CallTarget,
    ) -> Option<ExpectedResultId> {
        if target
            .declaration
            .is_some_and(|declaration| has_body(self, declaration))
        {
            return None;
        }
        let builtin = self.find_builtin_of_signature(target);
        let answers_query = builtin.is_some_and(table::answers_query);
        let ty = match (answers_query, target.result.written) {
            (true, _) => self.type_of_rows(call, target.result.checked.ok()?),
            (false, WrittenType::Written(written)) => self.result_type(written),
            (false, WrittenType::Unwritten | WrittenType::GaveUp(_)) => return None,
        };
        if ty == TypeTable::ANYTHING {
            return None;
        }
        let limit = LimitId::MaxExpectedResultLayouts;
        let is_made_by_parser = builtin.is_some_and(table::is_parser);
        let layouts = self.collect_reached_layouts(ty, limit, is_made_by_parser)?;
        if !self.holds_all_layouts_of(ty, &layouts) {
            return None;
        }
        let flags = match (answers_query, is_made_by_parser) {
            (true, _) => ExpectedResultFlags::IS_ROWS_OF_QUERY,
            (false, true) => ExpectedResultFlags::IS_MADE_BY_PARSER,
            (false, false) => ExpectedResultFlags::default(),
        };
        let expected = ExpectedResult { ty, layouts, flags };
        if builtin.is_none() {
            return Some(self.fragment.add_described_result(expected));
        }
        if is_made_by_parser {
            self.note_what_is_built(ty, limit);
        }
        Some(self.fragment.add_expected_result(expected))
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(crate) fn find_expected_result(&mut self, call: ExprId) -> Option<ExpectedResultId> {
        self.file.find_expected_result(call)
    }
}

fn is_body_parser(class: BuiltinClass, name: BuiltinName) -> bool {
    let Some(prototype) = table::class_data(class).prototype else {
        return false;
    };
    let table::MemberLookup::Found(method) = table::member(prototype, name) else {
        return false;
    };
    let method = table::canonical_id(method);
    table::is_parser(method) && !table::answers_query(method)
}

fn has_body(file: &FileLowering<'_, '_, '_, '_>, declaration: FunctionRef) -> bool {
    match file.queries.files().hir(declaration.file)[declaration.function].body {
        FnBody::None => false,
        FnBody::Block(_) | FnBody::Expr(_) => true,
    }
}
