use super::module_items::ModuleItems;
use super::writer::{NodeShape, TreeWriter, UnsupportedNode, Written};
use crate::load::counted_places::CountedNode;
use bun_ast::op::{Level, TABLE};
use bun_ast::{E, Expr, ExprData, ExprTag, G, Loc, LocRef, OpCode, OptionalChain, Ref, flags};
use bun_core::identifier::is_identifier;
use bun_core::strings::{contains_char, index_of_char_usize};
use bun_react_compiler::SymbolOrigin;
use bun_sema::atom::{Atom, known, number_to_string};
use bun_sema::hir::{
    BinOp, Branches, Call, CallId, Chain, ExprFlags, ExprId, ExprKind, Flags, FnBody, FnId, FnKind,
    Func, IdList, ImportPhase, ListAt, NameKind, Param, ParamId, PatKind, Prop, PropKey, PropKind,
    Span, TemplatePart, TextRange, TypeNodeId, UnOp, rare,
};
use std::borrow::Cow;

type Range = (u32, u32);

enum Operator {
    Unary(UnOp),
    Binary(BinOp),
    Assignment(Option<BinOp>),
}

impl TreeWriter<'_, '_> {
    pub(super) fn write_expression(&mut self, expression: &Expr) -> Written<ExprId> {
        if !self.stack.is_safe_to_recurse() {
            return Err(UnsupportedNode("nesting"));
        }
        let loc = expression.loc;
        let range = self.range_of(loc);
        let kind = match &expression.data {
            ExprData::EIdentifier(E::Identifier { ref_ })
            | ExprData::EImportIdentifier(E::ImportIdentifier { ref_ })
            | ExprData::ECommonjsExportIdentifier(E::CommonJSExportIdentifier { ref_ }) => {
                return Ok(self.write_identifier(*ref_, loc));
            }
            ExprData::EUndefined(_) => {
                let operand = self.write_number_literal(0.0, range);
                let op = UnOp::Void;
                ExprKind::Unary { op, operand }
            }
            ExprData::ENull(_) => ExprKind::Null,
            ExprData::EBoolean(boolean) | ExprData::EBranchBoolean(boolean) => {
                match boolean.value {
                    true => ExprKind::True,
                    false => ExprKind::False,
                }
            }
            ExprData::EThis(_) => ExprKind::This,
            ExprData::ESuper(_) => ExprKind::Super,
            ExprData::EMissing(_) => ExprKind::Missing,
            ExprData::ENumber(number) => {
                return Ok(self.write_number_literal(number.value(), range));
            }
            ExprData::EBigInt(big_int) => {
                ExprKind::BigInt(self.atoms.intern(big_int.value.slice()))
            }
            ExprData::EString(text) => ExprKind::String(self.atoms.intern(&text.wtf8())),
            ExprData::ERegExp(regexp) => {
                let pattern = self.atoms.intern(regexp.pattern());
                let flags = self.atoms.intern(regexp.flags());
                ExprKind::Regex { pattern, flags }
            }
            ExprData::ETemplate(template) => return self.write_template(template, loc),
            ExprData::EArray(array) => ExprKind::Array(self.write_expression_list(&array.items)?),
            ExprData::EObject(object) => {
                let mut properties = Vec::with_capacity(object.properties.len());
                for property in object.properties.iter() {
                    properties.push(self.write_object_literal_property(property)?);
                }
                ExprKind::Object(self.file.add_props(&properties))
            }
            ExprData::ESpread(spread) => {
                ExprKind::Spread(self.write_operand(&spread.value, Level::Comma)?)
            }
            ExprData::EDot(dot) => return self.write_dot(dot, loc),
            ExprData::EIndex(access) => {
                let (obj, chain) = self.write_chain_base(&access.target, access.optional_chain)?;
                let index = self.write_expression(&access.index)?;
                let range = self.range_of_shape(loc, NodeShape::Member);
                return Ok(self.add_expression_at(ExprKind::Index { obj, index, chain }, range));
            }
            ExprData::ECall(_) if self.is_call_of_raw_template(expression) => {
                return Ok(self.write_member_of_global(known::globalThis, b"Object", range));
            }
            ExprData::ECall(call) => {
                let base = self.write_callee(&call.target, call.kind, call.optional_chain)?;
                let close = (call.close_paren_loc, call.can_be_unwrapped_if_unused);
                let shape = match call.was_jsx_element {
                    true => NodeShape::Other,
                    false => NodeShape::Call,
                };
                let (record, range) =
                    self.write_call_record(base, &call.args, close, (loc, shape))?;
                let written = self.add_expression_at(ExprKind::Call(record), range);
                if base.1 == Chain::Start {
                    self.file.add_flags(written, ExprFlags::OPTIONAL_CHAIN_LINK);
                }
                return Ok(written);
            }
            ExprData::ENew(new) => {
                let base = (self.write_operand(&new.target, Level::New)?, Chain::No);
                let close = (new.close_parens_loc, new.can_be_unwrapped_if_unused);
                let at = (loc, NodeShape::New);
                let (record, range) = self.write_call_record(base, &new.args, close, at)?;
                return Ok(self.add_expression_at(ExprKind::New(record), range));
            }
            ExprData::EUnary(unary) => self.write_unary(unary)?,
            ExprData::EBinary(binary) => self.write_binary(binary)?,
            ExprData::EIf(conditional) => {
                let test = self.write_operand(&conditional.test, Level::Conditional)?;
                let yes = self.write_counted(&conditional.yes, Level::Yield)?;
                let no = self.write_counted(&conditional.no, Level::Yield)?;
                let branches = self.file.store_branches(Branches { yes, no });
                ExprKind::Cond { test, branches }
            }
            ExprData::EAwait(awaited) => {
                ExprKind::Await(self.write_operand(&awaited.value, Level::Prefix.sub(1))?)
            }
            ExprData::EYield(yielded) => {
                let value = match &yielded.value {
                    Some(value) => self.write_operand(value, Level::Yield)?,
                    None => ExprId::NONE,
                };
                let star = yielded.is_star;
                ExprKind::Yield { value, star }
            }
            ExprData::EFunction(function) => {
                let id = self.write_function_expression(&function.func, FnKind::Expr, loc)?;
                let range = self.range_of_shape(loc, NodeShape::Function);
                return Ok(self.add_expression_at(ExprKind::Fn(id), range));
            }
            ExprData::EArrow(arrow) => {
                let mut set = flags::FUNCTION_NONE;
                if arrow.has_rest_arg {
                    set |= flags::Function::HasRestArg;
                }
                if arrow.is_async {
                    set |= flags::Function::IsAsync;
                }
                let parameters = (arrow.args.slice(), set);
                let id = self.add_function(FnKind::Arrow, None, parameters, &arrow.body, loc)?;
                let range = self.range_of_shape(loc, NodeShape::Function);
                return Ok(self.add_expression_at(ExprKind::Fn(id), range));
            }
            ExprData::EImport(import) => {
                let specifier = match import.is_import_record_null() {
                    true => self.write_operand(&import.expr, Level::Comma)?,
                    false => self.write_import_path(import.import_record_index, range)?,
                };
                let args = match matches!(import.options.data, ExprData::EMissing(_)) {
                    true => self.file.list(&[specifier]),
                    false => {
                        let options = self.write_operand(&import.options, Level::Comma)?;
                        self.file.list(&[specifier, options])
                    }
                };
                ExprKind::ImportCall {
                    args,
                    phase: ImportPhase::Evaluation,
                }
            }
            ExprData::EImportMeta(_) => {
                self.file.rare_syntax |= rare::IMPORT_META;
                ExprKind::ImportMeta
            }
            ExprData::ENewTarget(_) => {
                self.file.rare_syntax |= rare::NEW_TARGET;
                ExprKind::NewTarget(self.atoms.intern(b"target"))
            }
            ExprData::EImportMetaMain(main) => {
                self.file.rare_syntax |= rare::IMPORT_META;
                let meta = self.add_expression_at(ExprKind::ImportMeta, range);
                let operand = self.write_member(meta, b"main", range);
                match main.inverted {
                    true => ExprKind::Unary {
                        op: UnOp::Not,
                        operand,
                    },
                    false => return Ok(operand),
                }
            }
            ExprData::ERequireCallTarget => ExprKind::Ident(known::require),
            ExprData::ERequireResolveCallTarget => {
                return Ok(self.write_member_of_global(known::require, b"resolve", range));
            }
            ExprData::ERequireMain => {
                return Ok(self.write_member_of_global(known::require, b"main", range));
            }
            ExprData::ESpecial(E::Special::Count(counter)) => {
                let written = self.write_number_literal(0.0, range);
                (self.counters).push((CountedNode::Expression(written), *counter));
                return Ok(written);
            }
            ExprData::ESpecial(E::Special::ModuleExports) => {
                return Ok(self.write_member_of_global(known::module, b"exports", range));
            }
            ExprData::ERequireString(required) => {
                let callee = self.add_expression_at(ExprKind::Ident(known::require), range);
                return self.write_call_with_import_path(
                    callee,
                    required.import_record_index,
                    range,
                );
            }
            ExprData::ERequireResolveString(resolved) => {
                let callee = self.write_member_of_global(known::require, b"resolve", range);
                return self.write_call_with_import_path(
                    callee,
                    resolved.import_record_index,
                    range,
                );
            }
            _ => return Err(unsupported(expression.data.tag())),
        };
        Ok(self.add_expression_at(kind, range))
    }

    pub(super) fn write_function_expression(
        &mut self,
        function: &G::Fn,
        kind: FnKind,
        loc: Loc,
    ) -> Written<FnId> {
        let parameters = (function.args.slice(), function.flags);
        self.add_function(kind, function.name, parameters, &function.body, loc)
    }

    fn add_expression_at(&mut self, kind: ExprKind, (pos, end): Range) -> ExprId {
        self.file.expr(kind, pos, end)
    }

    fn write_operand(&mut self, operand: &Expr, outer: Level) -> Written<ExprId> {
        let written = self.write_expression(operand)?;
        if outer.gte(precedence(operand)) {
            self.parenthesize(written);
        }
        Ok(written)
    }

    /// For where a file as it is written can have a counter. Anywhere else it is the `0` of `(0, value)`.
    pub(super) fn write_counted(&mut self, operand: &Expr, outer: Level) -> Written<ExprId> {
        let written = self.write_operand(&operand.without_counters(), outer)?;
        let mut operand = *operand;
        while let Some(counted) = operand.as_counted() {
            let counter = counted.left.as_count();
            (self.counters).extend(counter.map(|it| (CountedNode::Expression(written), it)));
            operand = counted.right;
        }
        Ok(written)
    }

    fn parenthesize(&mut self, expression: ExprId) {
        let written = self.file[expression];
        self.file
            .parens
            .push((expression, written.pos, written.end));
        self.file.add_flags(expression, ExprFlags::PARENTHESIZED);
    }

    fn write_expression_list(&mut self, items: &[Expr]) -> Written<IdList<ExprId>> {
        let mut written = Vec::with_capacity(items.len());
        for item in items {
            written.push(self.write_operand(item, Level::Comma)?);
        }
        Ok(self.file.list(&written))
    }

    fn write_identifier(&mut self, reference: Ref, loc: Loc) -> ExprId {
        let origin = self.origin_of(reference);
        if let Some(key) = ModuleItems::key_of_sentinel(self.atoms, origin) {
            return self.write_sentinel(reference, loc, key);
        }
        let SymbolOrigin::NamespaceMember(namespace) = origin else {
            return self.identifier(reference, loc);
        };
        let object = self.identifier(namespace, loc);
        let name = self.name_of(reference);
        let (pos, end) = self.range_of_shape(loc, NodeShape::Member);
        let kind = self.file.dot((object, Chain::No), (name, pos), end);
        self.file.expr(kind, pos, end)
    }

    fn write_sentinel(&mut self, reference: Ref, loc: Loc, key: Atom) -> ExprId {
        let target = self.identifier(reference, loc);
        let range = (self.file[target].pos, self.file[target].end);
        let constructor = self.write_member_of_global(known::globalThis, b"Symbol", range);
        let callee = self.write_member(constructor, b"for", range);
        let key = self.add_expression_at(ExprKind::String(key), range);
        let args = self.file.list(&[key]);
        let call = self.file.add_call(Call {
            callee,
            args,
            type_args: ListAt::EMPTY,
            close_pos: range.1,
            chain: Chain::No,
            is_pure: false,
        });
        let value = self.add_expression_at(ExprKind::Call(call), range);
        let op = Some(BinOp::Nullish);
        let filled = self.add_expression_at(ExprKind::Assign { op, target, value }, range);
        self.parenthesize(filled);
        filled
    }

    fn write_member(&mut self, object: ExprId, name: &[u8], (pos, end): Range) -> ExprId {
        let name = self.atoms.intern(name);
        let kind = self.file.dot((object, Chain::No), (name, pos), end);
        self.file.expr(kind, pos, end)
    }

    fn write_member_of_global(&mut self, global: Atom, name: &[u8], range: Range) -> ExprId {
        let object = self.add_expression_at(ExprKind::Ident(global), range);
        self.write_member(object, name, range)
    }

    fn write_import_path(&mut self, import_record_index: u32, range: Range) -> Written<ExprId> {
        let Some(path) = (self.function.import_paths).get(import_record_index as usize) else {
            return Err(UnsupportedNode("import record"));
        };
        let path = self.atoms.intern(path);
        Ok(self.add_expression_at(ExprKind::String(path), range))
    }

    fn write_call_with_import_path(
        &mut self,
        callee: ExprId,
        import_record_index: u32,
        range: Range,
    ) -> Written<ExprId> {
        let path = self.write_import_path(import_record_index, range)?;
        let args = self.file.list(&[path]);
        let call = self.file.add_call(Call {
            callee,
            args,
            type_args: ListAt::EMPTY,
            close_pos: range.1.saturating_sub(1).max(range.0),
            chain: Chain::No,
            is_pure: false,
        });
        Ok(self.add_expression_at(ExprKind::Call(call), range))
    }

    fn write_number_literal(&mut self, value: f64, range: Range) -> ExprId {
        let magnitude = self.file.number(value.abs());
        let operand = self.add_expression_at(ExprKind::Number(magnitude), range);
        if !is_negative(value) {
            return operand;
        }
        let op = UnOp::Minus;
        self.add_expression_at(ExprKind::Unary { op, operand }, range)
    }

    fn is_call_of_raw_template(&self, expression: &Expr) -> bool {
        let ExprData::ECall(call) = &expression.data else {
            return false;
        };
        match &call.target.data {
            ExprData::EIdentifier(E::Identifier { ref_ })
            | ExprData::EImportIdentifier(E::ImportIdentifier { ref_ }) => {
                self.origin_of(*ref_) == SymbolOrigin::RawTemplate
            }
            _ => false,
        }
    }

    fn write_template(&mut self, template: &E::Template, loc: Loc) -> Written<ExprId> {
        let tag = match &template.tag {
            Some(tag) => Some(self.write_callee(&tag.expr, tag.kind, None)?.0),
            None => None,
        };
        let is_raw = matches!(&template.tag, Some(tag) if self.is_call_of_raw_template(&tag.expr));
        let range = match tag {
            Some(_) if !is_raw => self.range_of_shape(loc, NodeShape::Call),
            Some(_) | None => self.range_of(loc),
        };
        let head = self.write_template_text(&template.head, tag.is_some())?;
        let mut texts = vec![head];
        let mut substitutions = Vec::with_capacity(template.parts().len());
        for part in template.parts() {
            substitutions.push(self.write_expression(&part.value)?);
            texts.push(self.write_template_text(&part.tail, tag.is_some())?);
        }
        if tag.is_none() && substitutions.is_empty() {
            let literal = self.add_expression_at(ExprKind::String(head), range);
            self.file.add_flags(literal, ExprFlags::TEMPLATE_LITERAL);
            return Ok(literal);
        }
        let args = self.file.list(&substitutions);
        self.file.list(&texts);
        let first_part = self.file.template_parts.len() as u32;
        let parts = texts.iter().map(|&text| TemplatePart {
            cooked: Some(text),
            raw: text,
        });
        self.file.template_parts.extend(parts);
        let kind = match texts[..] {
            [text] => ExprKind::String(text),
            _ => ExprKind::Template { exprs: args },
        };
        let literal = self.add_expression_at(kind, range);
        if substitutions.is_empty() {
            self.file.add_flags(literal, ExprFlags::TEMPLATE_LITERAL);
        }
        self.file.template_part_starts.push((literal, first_part));
        let Some(callee) = tag else {
            return Ok(literal);
        };
        let call = self.file.add_call(Call {
            callee,
            args,
            type_args: self.type_arguments_of_call(range),
            close_pos: u32::MAX,
            chain: Chain::No,
            is_pure: false,
        });
        self.file.tagged_templates.push((call, literal));
        Ok(self.add_expression_at(ExprKind::TaggedTemplate(call), range))
    }

    fn write_template_text(
        &self,
        contents: &E::TemplateContents,
        is_tagged: bool,
    ) -> Written<Atom> {
        match contents {
            E::TemplateContents::Cooked(text) if !is_tagged => Ok(self.atoms.intern(&text.wtf8())),
            E::TemplateContents::Raw(raw) if !contains_char(raw.slice(), b'\\') => {
                Ok(self.atoms.intern(&normalize_line_terminators(raw.slice())))
            }
            E::TemplateContents::Cooked(_) | E::TemplateContents::Raw(_) => {
                Err(unsupported(ExprTag::ETemplate))
            }
        }
    }

    fn write_object_literal_property(&mut self, property: &G::Property) -> Written<Prop> {
        let method_kinds = match property.kind {
            G::PropertyKind::Spread => return self.write_spread_property(property),
            G::PropertyKind::Normal if property.flags.contains(flags::Property::IsMethod) => {
                Some((PropKind::Method, FnKind::Method))
            }
            G::PropertyKind::Normal => None,
            G::PropertyKind::Get => Some((PropKind::Getter, FnKind::Getter)),
            G::PropertyKind::Set => Some((PropKind::Setter, FnKind::Setter)),
            _ => {
                return Err(UnsupportedNode(property.kind.into()));
            }
        };
        let (Some(key), Some(value)) = (&property.key, &property.value) else {
            return Err(unsupported(ExprTag::EObject));
        };
        let key_range = self.range_of(key.loc);
        let pos = key_range.0;
        let (key, name_kind) = self.write_property_key(key, property.flags)?;
        let (kind, value) = match method_kinds {
            Some((kind, function_kind)) => (
                kind,
                self.write_method(value, function_kind, (key, key_range))?,
            ),
            None => {
                let value = self.write_property_value(value, property.initializer.as_ref())?;
                (PropKind::Init, value)
            }
        };
        Ok(Prop {
            kind,
            key,
            name_kind,
            value,
            pos,
            start: pos,
            end: self.file[value].end,
            postfix_token: 0,
        })
    }

    fn write_spread_property(&mut self, property: &G::Property) -> Written<Prop> {
        let Some(value) = &property.value else {
            return Err(unsupported(ExprTag::EObject));
        };
        let value = self.write_operand(value, Level::Comma)?;
        let written = self.file[value];
        Ok(Prop {
            kind: PropKind::Spread,
            key: PropKey::None,
            name_kind: NameKind::Identifier,
            value,
            pos: written.pos,
            start: written.pos,
            end: written.end,
            postfix_token: 0,
        })
    }

    pub(super) fn write_property_key(
        &mut self,
        key: &Expr,
        property_flags: flags::PropertySet,
    ) -> Written<(PropKey, NameKind)> {
        let is_computed = property_flags.contains(flags::Property::IsComputed);
        let was_shorthand = property_flags.contains(flags::Property::WasShorthand);
        if let ExprData::EString(text) = &key.data {
            let name_kind = match is_computed || was_shorthand {
                true => NameKind::ComputedString,
                false => NameKind::StringLiteral,
            };
            return Ok((PropKey::Name(self.atoms.intern(&text.wtf8())), name_kind));
        }
        if let ExprData::ENumber(number) = &key.data
            && !is_negative(number.value())
        {
            let name_kind = match is_computed {
                true => NameKind::ComputedNumber,
                false => NameKind::NumericLiteral,
            };
            let name = self.atoms.intern(&number_to_string(number.value()));
            return Ok((PropKey::Name(name), name_kind));
        }
        if !is_computed {
            return Err(unsupported(key.data.tag()));
        }
        let key = self.write_operand(key, Level::Comma)?;
        Ok((PropKey::Computed(key), NameKind::Identifier))
    }

    fn write_property_value(
        &mut self,
        value: &Expr,
        initializer: Option<&Expr>,
    ) -> Written<ExprId> {
        let target = self.write_operand(value, Level::Comma)?;
        let Some(initializer) = initializer else {
            return Ok(target);
        };
        let value = self.write_operand(initializer, Level::Comma)?;
        let range = (self.file[target].pos, self.file[value].end);
        let op = None;
        Ok(self.add_expression_at(ExprKind::Assign { op, target, value }, range))
    }

    fn write_method(
        &mut self,
        value: &Expr,
        kind: FnKind,
        (key, key_range): (PropKey, Range),
    ) -> Written<ExprId> {
        let ExprData::EFunction(function) = &value.data else {
            return Err(unsupported(value.data.tag()));
        };
        let id = self.write_function_expression(&function.func, kind, value.loc)?;
        self.file[id].anchor = key_range.1;
        if let Some(name) = key.name() {
            self.file[id].name = name;
            self.file[id].name_pos = key_range.0;
        }
        let range = self.range_of_shape(value.loc, NodeShape::Function);
        Ok(self.add_expression_at(ExprKind::Fn(id), range))
    }

    fn write_chain_base(
        &mut self,
        base: &Expr,
        link: Option<OptionalChain>,
    ) -> Written<(ExprId, Chain)> {
        let written = self.write_operand(base, Level::Postfix)?;
        let base_chain = match self.file[written].kind {
            ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. } => chain,
            ExprKind::Call(call) => self.file[call].chain,
            _ => Chain::No,
        };
        let chain = match (link, base_chain) {
            (Some(OptionalChain::Start), _) => Chain::Start,
            (Some(OptionalChain::Continuation), Chain::Start | Chain::Continue) => Chain::Continue,
            (Some(OptionalChain::Continuation) | None, Chain::No) => Chain::No,
            (None, Chain::Start | Chain::Continue) => {
                self.parenthesize(written);
                Chain::No
            }
        };
        Ok((written, chain))
    }

    fn write_callee(
        &mut self,
        callee: &Expr,
        kind: E::CallKind,
        link: Option<OptionalChain>,
    ) -> Written<(ExprId, Chain)> {
        let (right, chain) = self.write_chain_base(callee, link)?;
        if !kind.drops_this_of(callee) {
            return Ok((right, chain));
        }
        let range = (self.file[right].pos, self.file[right].end);
        let left = self.write_number_literal(0.0, (range.0, range.0));
        let op = BinOp::Comma;
        let value = self.add_expression_at(ExprKind::Binary { op, left, right }, range);
        self.parenthesize(value);
        Ok((value, chain))
    }

    fn write_dot(&mut self, dot: &E::Dot, loc: Loc) -> Written<ExprId> {
        let (obj, chain) = self.write_chain_base(&dot.target, dot.optional_chain)?;
        let (pos, end) = self.range_of_shape(loc, NodeShape::Member);
        let name = self.atoms.intern(dot.name.slice());
        let name_start = end.saturating_sub(dot.name.slice().len() as u32).max(pos);
        let name_range = (name_start, end);
        if !is_identifier(dot.name.slice()) {
            let index = self.add_expression_at(ExprKind::String(name), name_range);
            return Ok(self
                .file
                .expr(ExprKind::Index { obj, index, chain }, pos, end));
        }
        let kind = self.file.dot((obj, chain), (name, name_range.0), end);
        Ok(self.file.expr(kind, pos, end))
    }

    fn write_call_record(
        &mut self,
        (callee, chain): (ExprId, Chain),
        arguments: &[Expr],
        (close, unwrap): (Loc, E::CallUnwrap),
        (loc, shape): (Loc, NodeShape),
    ) -> Written<(CallId, Range)> {
        let args = self.write_expression_list(arguments)?;
        let (pos, end) = self.range_of_shape(loc, shape);
        let close_pos = match close.is_empty() {
            true => end.saturating_sub(1).max(pos),
            false => self.range_of(close).0,
        };
        let call = self.file.add_call(Call {
            callee,
            args,
            type_args: self.type_arguments_of_call((pos, end)),
            close_pos,
            chain,
            is_pure: match unwrap {
                E::CallUnwrap::Never => false,
                E::CallUnwrap::IfUnused | E::CallUnwrap::IfUnusedAndToStringSafe => true,
            },
        });
        Ok((call, (pos, end)))
    }

    fn write_unary(&mut self, unary: &E::Unary) -> Written<ExprKind> {
        let Operator::Unary(op) = operator_of(unary.op) else {
            return Err(unsupported(ExprTag::EUnary));
        };
        let delete_flag = E::UnaryFlags::WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS;
        if op == UnOp::Delete && !unary.flags.contains(delete_flag) {
            return Err(unsupported(ExprTag::EUnary));
        }
        let level = TABLE.get_ptr_const(unary.op).level;
        let mut operand = self.write_operand(&unary.value, level.sub(1))?;
        let typeof_flag = E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER;
        if let ExprData::EIdentifier(name) = &unary.value.data
            && unary.op == OpCode::UnTypeof
            && !unary.flags.contains(typeof_flag)
            && self.origin_of(name.ref_) == SymbolOrigin::Source
        {
            let range = (self.file[operand].pos, self.file[operand].end);
            let left = self.write_number_literal(0.0, range);
            let (op, right) = (BinOp::Comma, operand);
            operand = self.add_expression_at(ExprKind::Binary { op, left, right }, range);
            self.parenthesize(operand);
        }
        match op {
            UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec => {
                self.record_assignment_target(operand);
            }
            UnOp::Delete if matches!(self.file[operand].kind, ExprKind::Ident(_)) => {
                self.file.rare_syntax |= rare::DELETES_A_NAME;
            }
            UnOp::Delete
            | UnOp::Plus
            | UnOp::Minus
            | UnOp::BitNot
            | UnOp::Not
            | UnOp::Typeof
            | UnOp::Void => {}
        }
        Ok(ExprKind::Unary { op, operand })
    }

    fn write_binary(&mut self, binary: &E::Binary) -> Written<ExprKind> {
        let (left_level, right_level) = operand_levels(binary);
        let first = binary.left.without_counters().data.e_binary();
        let left = match is_logical(binary.op) && !first.is_some_and(|it| is_logical(it.op)) {
            true => self.write_counted(&binary.left, left_level)?,
            false => self.write_operand(&binary.left, left_level)?,
        };
        let right = match is_logical(binary.op) {
            true => self.write_counted(&binary.right, right_level)?,
            false => self.write_operand(&binary.right, right_level)?,
        };
        match operator_of(binary.op) {
            Operator::Binary(op) => Ok(ExprKind::Binary { op, left, right }),
            Operator::Assignment(op) => {
                self.record_assignment_target(left);
                let (target, value) = (left, right);
                Ok(ExprKind::Assign { op, target, value })
            }
            Operator::Unary(_) => Err(unsupported(ExprTag::EBinary)),
        }
    }

    fn record_assignment_target(&mut self, target: ExprId) {
        let is_plain_target = matches!(
            self.file[target].kind,
            ExprKind::Ident(_)
                | ExprKind::Dot {
                    chain: Chain::No,
                    ..
                }
                | ExprKind::Index {
                    chain: Chain::No,
                    ..
                }
        );
        if !is_plain_target {
            self.file.rare_syntax |= rare::ODD_TARGET;
        }
    }

    pub(super) fn write_this_parameter(
        &mut self,
        kind: FnKind,
        first_expression: usize,
        position: u32,
    ) -> ParamId {
        if self.file.is_js() || !matches!(kind, FnKind::Decl | FnKind::Expr) {
            return ParamId::NONE;
        }
        let mut written = self.file.exprs[first_expression..].iter();
        if !written.any(|it| matches!(it.kind, ExprKind::This)) {
            return ParamId::NONE;
        }
        let pat = self
            .file
            .pat(PatKind::Ident(known::this), position, position);
        let ty = self.any_type(position);
        self.file.add_param(Param {
            pat,
            ty,
            default: ExprId::NONE,
            flags: Flags::empty(),
            pos: position,
            loc: TextRange {
                pos: position,
                end: position,
            },
        })
    }

    fn add_function(
        &mut self,
        kind: FnKind,
        name: Option<LocRef>,
        (parameters, set): (&[G::Arg], flags::FunctionSet),
        body: &G::FnBody,
        loc: Loc,
    ) -> Written<FnId> {
        let first_expression = self.file.exprs.len();
        let params = self.write_parameters(parameters, set, Span::EMPTY)?;
        let block = self.write_statement_list(body.stmts.slice())?;
        let start = self.range_of(loc).0;
        let (name, name_pos) = match name {
            Some(name) => (self.name_of(name.ref_), self.range_of(name.loc).0),
            None => (Atom::NONE, start),
        };
        let this_param = self.write_this_parameter(kind, first_expression, start);
        let id = self.file.add_fn(Func {
            kind,
            flags: function_flags(set),
            name,
            name_pos,
            type_params: Span::EMPTY,
            params,
            this_param,
            ret: TypeNodeId::NONE,
            body: FnBody::Block(block),
            anchor: start,
            start,
            text_start: start,
            strictness: self.function.strictness,
        });
        let body_start = self.range_of(body.loc).0;
        self.file.body_starts.push((id, body_start));
        Ok(id)
    }
}

fn unsupported(tag: ExprTag) -> UnsupportedNode {
    UnsupportedNode(tag.into())
}

fn is_negative(value: f64) -> bool {
    value.is_sign_negative() && !value.is_nan()
}

fn function_flags(set: flags::FunctionSet) -> Flags {
    let mut written = Flags::empty();
    written.set(Flags::ASYNC, set.contains(flags::Function::IsAsync));
    written.set(Flags::GENERATOR, set.contains(flags::Function::IsGenerator));
    written
}

fn precedence(expression: &Expr) -> Level {
    match &expression.data {
        ExprData::EBinary(binary) => TABLE.get_ptr_const(binary.op).level,
        ExprData::EUnary(unary) => TABLE.get_ptr_const(unary.op).level,
        ExprData::EIf(_) => Level::Conditional,
        ExprData::EArrow(_) | ExprData::EYield(_) => Level::Assign,
        ExprData::EAwait(_) | ExprData::EUndefined(_) => Level::Prefix,
        ExprData::ENumber(number) if is_negative(number.value()) => Level::Prefix,
        ExprData::ECall(_) | ExprData::EImport(_) => Level::New,
        ExprData::ENew(_) => Level::Call,
        _ => Level::Member,
    }
}

fn operand_levels(binary: &E::Binary) -> (Level, Level) {
    let level = TABLE.get_ptr_const(binary.op).level;
    let mut left = match OpCode::is_right_associative(binary.op) {
        true => level,
        false => level.sub(1),
    };
    let mut right = match OpCode::is_left_associative(binary.op) {
        true => level,
        false => level.sub(1),
    };
    if binary.op == OpCode::BinNullishCoalescing {
        if is_logical_and_or_or(&binary.left) {
            left = Level::Prefix;
        }
        if is_logical_and_or_or(&binary.right) {
            right = Level::Prefix;
        }
    }
    if binary.op == OpCode::BinPow && precedence(&binary.left).eql(Level::Prefix) {
        left = Level::Call;
    }
    (left, right)
}

fn is_logical_and_or_or(expression: &Expr) -> bool {
    matches!(
        &expression.without_counters().data,
        ExprData::EBinary(binary)
            if matches!(binary.op, OpCode::BinLogicalAnd | OpCode::BinLogicalOr)
    )
}

fn is_logical(code: OpCode) -> bool {
    matches!(
        operator_of(code),
        Operator::Binary(BinOp::And | BinOp::Or | BinOp::Nullish)
    )
}

fn operator_of(code: OpCode) -> Operator {
    match code {
        OpCode::UnPos => Operator::Unary(UnOp::Plus),
        OpCode::UnNeg => Operator::Unary(UnOp::Minus),
        OpCode::UnCpl => Operator::Unary(UnOp::BitNot),
        OpCode::UnNot => Operator::Unary(UnOp::Not),
        OpCode::UnVoid => Operator::Unary(UnOp::Void),
        OpCode::UnTypeof => Operator::Unary(UnOp::Typeof),
        OpCode::UnDelete => Operator::Unary(UnOp::Delete),
        OpCode::UnPreDec => Operator::Unary(UnOp::PreDec),
        OpCode::UnPreInc => Operator::Unary(UnOp::PreInc),
        OpCode::UnPostDec => Operator::Unary(UnOp::PostDec),
        OpCode::UnPostInc => Operator::Unary(UnOp::PostInc),
        OpCode::BinAdd => Operator::Binary(BinOp::Add),
        OpCode::BinSub => Operator::Binary(BinOp::Sub),
        OpCode::BinMul => Operator::Binary(BinOp::Mul),
        OpCode::BinDiv => Operator::Binary(BinOp::Div),
        OpCode::BinRem => Operator::Binary(BinOp::Rem),
        OpCode::BinPow => Operator::Binary(BinOp::Pow),
        OpCode::BinLt => Operator::Binary(BinOp::Lt),
        OpCode::BinLe => Operator::Binary(BinOp::Le),
        OpCode::BinGt => Operator::Binary(BinOp::Gt),
        OpCode::BinGe => Operator::Binary(BinOp::Ge),
        OpCode::BinIn => Operator::Binary(BinOp::In),
        OpCode::BinInstanceof => Operator::Binary(BinOp::Instanceof),
        OpCode::BinShl => Operator::Binary(BinOp::Shl),
        OpCode::BinShr => Operator::Binary(BinOp::Shr),
        OpCode::BinUShr => Operator::Binary(BinOp::UShr),
        OpCode::BinLooseEq => Operator::Binary(BinOp::EqEq),
        OpCode::BinLooseNe => Operator::Binary(BinOp::NotEq),
        OpCode::BinStrictEq => Operator::Binary(BinOp::EqEqEq),
        OpCode::BinStrictNe => Operator::Binary(BinOp::NotEqEq),
        OpCode::BinNullishCoalescing => Operator::Binary(BinOp::Nullish),
        OpCode::BinLogicalOr => Operator::Binary(BinOp::Or),
        OpCode::BinLogicalAnd => Operator::Binary(BinOp::And),
        OpCode::BinBitwiseOr => Operator::Binary(BinOp::BitOr),
        OpCode::BinBitwiseAnd => Operator::Binary(BinOp::BitAnd),
        OpCode::BinBitwiseXor => Operator::Binary(BinOp::BitXor),
        OpCode::BinComma => Operator::Binary(BinOp::Comma),
        OpCode::BinAssign => Operator::Assignment(None),
        OpCode::BinAddAssign => Operator::Assignment(Some(BinOp::Add)),
        OpCode::BinSubAssign => Operator::Assignment(Some(BinOp::Sub)),
        OpCode::BinMulAssign => Operator::Assignment(Some(BinOp::Mul)),
        OpCode::BinDivAssign => Operator::Assignment(Some(BinOp::Div)),
        OpCode::BinRemAssign => Operator::Assignment(Some(BinOp::Rem)),
        OpCode::BinPowAssign => Operator::Assignment(Some(BinOp::Pow)),
        OpCode::BinShlAssign => Operator::Assignment(Some(BinOp::Shl)),
        OpCode::BinShrAssign => Operator::Assignment(Some(BinOp::Shr)),
        OpCode::BinUShrAssign => Operator::Assignment(Some(BinOp::UShr)),
        OpCode::BinBitwiseOrAssign => Operator::Assignment(Some(BinOp::BitOr)),
        OpCode::BinBitwiseAndAssign => Operator::Assignment(Some(BinOp::BitAnd)),
        OpCode::BinBitwiseXorAssign => Operator::Assignment(Some(BinOp::BitXor)),
        OpCode::BinNullishCoalescingAssign => Operator::Assignment(Some(BinOp::Nullish)),
        OpCode::BinLogicalOrAssign => Operator::Assignment(Some(BinOp::Or)),
        OpCode::BinLogicalAndAssign => Operator::Assignment(Some(BinOp::And)),
    }
}

fn normalize_line_terminators(raw: &[u8]) -> Cow<'_, [u8]> {
    if !contains_char(raw, b'\r') {
        return Cow::Borrowed(raw);
    }
    let mut text = Vec::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(at) = index_of_char_usize(rest, b'\r') {
        text.extend_from_slice(&rest[..at]);
        text.push(b'\n');
        rest = &rest[at + 1..];
        rest = rest.strip_prefix(b"\n").unwrap_or(rest);
    }
    text.extend_from_slice(rest);
    Cow::Owned(text)
}
