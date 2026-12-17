//! The value of a constant, as far as it is small and has no parameters.

use std::hash::{DefaultHasher, Hasher};

use mordant_world::ir::{self, Value};
use rustc_abi::Size;
use rustc_data_structures::fx::FxHashMap;
use rustc_hir::Node;
use rustc_hir::TyKind::Array;
use rustc_hir::def::DefKind;
use rustc_middle::mir::interpret::{AllocId, Allocation, GlobalAlloc, Scalar, alloc_range};
use rustc_middle::mir::visit::Visitor;
use rustc_middle::mir::{self, Body, ConstOperand, ConstValue};
use rustc_middle::ty::{self, EarlyBinder, GenericArgs, Instance, Ty, TypeVisitableExt, TypingEnv};
use rustc_span::def_id::DefId;
use rustc_span::{Span, sym};

use super::items::Recorder;

const MAX_BYTES: usize = 64;
const MAX_ITEMS: usize = 32;
const MAX_DEPTH: usize = 4;
const MAX_NESTED_CONSTANTS: usize = 32;

fn is_about_target(predicate: &str) -> bool {
    let unquoted = predicate.split('"').step_by(2);
    let mut words = unquoted.flat_map(|it| it.split(|c: char| !c.is_alphanumeric() && c != '_'));
    !predicate.contains('$') && words.all(|it| it.is_empty() || is_word_about_target(it))
}

pub(super) fn is_word_about_target(word: &str) -> bool {
    ["all", "any", "not", "unix", "windows", "true", "false"].contains(&word)
        || word.starts_with("target_") && word != "target_feature"
}

/// The constants of a body.
struct Constants<'tcx>(Vec<ConstOperand<'tcx>>);

impl<'tcx> Visitor<'tcx> for Constants<'tcx> {
    fn visit_const_operand(&mut self, constant: &ConstOperand<'tcx>, _: mir::Location) {
        self.0.push(*constant);
    }
}

impl<'tcx> Recorder<'tcx> {
    /// `promoted` has the value of each of the body's borrowed constants.
    pub(super) fn constant(&mut self, c: &ConstOperand<'tcx>, promoted: &[Value]) -> ir::Const {
        let (tcx, ty) = (self.tcx, c.const_.ty());
        let (mut item, mut args) = (None, Box::default());
        let value = match c.const_ {
            mir::Const::Val(..) if ty.is_bool() && self.is_build_option(c.span) => Value::Unknown,
            mir::Const::Val(value, _) => self.value(value, ty, 0),
            mir::Const::Ty(_, value) => match value.kind() {
                ty::ConstKind::Param(param) => Value::Param(self.sym(param.name.as_str())),
                ty::ConstKind::Value(tree) => self.value(tcx.valtree_to_const_val(tree), ty, 0),
                _ => Value::Unknown,
            },
            mir::Const::Unevaluated(named, _) => match named.promoted {
                Some(index) => (promoted.get(index.as_usize()).cloned()).unwrap_or(Value::Unknown),
                None => {
                    item = Some(self.def(named.def));
                    args = self.args(named.args);
                    let env = TypingEnv::fully_monomorphized();
                    let is_sound = match self.always_compiled {
                        true => !named.args.has_non_region_param(),
                        false => named.args.non_erasable_generics().next().is_none(),
                    };
                    let item = (named.def, named.args);
                    let varies =
                        |this: &mut Self| ty.is_scalar() && this.follows_build_option(item, 0);
                    let evaluated = (is_sound && self.is_small(ty) && !varies(self))
                        .then(|| tcx.const_eval_resolve(env, named, c.span).ok());
                    match evaluated.flatten() {
                        Some(value) => self.value(value, ty, 0),
                        None => Value::Unknown,
                    }
                }
            },
        };
        ir::Const {
            ty: self.ty(ty),
            item,
            args,
            value,
        }
    }

    /// Whether `cfg!` wrote this, about something that another build of the target may change.
    fn is_build_option(&self, span: Span) -> bool {
        let tcx = self.tcx;
        let expansion = span.ctxt().outer_expn_data();
        if expansion.macro_def_id.map(|it| tcx.item_name(it)) != Some(sym::cfg) {
            return false;
        }
        // What a `debug_assert!` says holds in every build.
        let around = expansion.call_site.ctxt().outer_expn_data().macro_def_id;
        if around.is_some_and(|it| tcx.item_name(it).as_str().starts_with("debug_assert")) {
            return false;
        }
        let text = tcx.sess.source_map().span_to_snippet(expansion.call_site);
        !text.is_ok_and(|it| is_about_target(it.split_once('!').map_or("", |it| it.1)))
    }

    /// Whether the value of the constant or the `const fn` can come from such a `cfg!`.
    fn follows_build_option(&mut self, mut item: (DefId, GenericArgs<'tcx>), depth: usize) -> bool {
        let tcx = self.tcx;
        if matches!(
            tcx.crate_name(item.0.krate),
            sym::core | sym::alloc | sym::std
        ) {
            return false;
        }
        if item.1.has_non_region_param() || depth > MAX_NESTED_CONSTANTS {
            return true;
        }
        if tcx.trait_of_assoc(item.0).is_some() {
            let env = TypingEnv::fully_monomorphized();
            let args = ty::Unnormalized::new_wip(item.1);
            let resolved = (tcx.try_normalize_erasing_regions(env, args).ok())
                .and_then(|args| Instance::try_resolve(tcx, env, item.0, args).ok());
            match resolved.flatten() {
                Some(it) if tcx.defaultness(it.def_id()).has_value() => {
                    item = (it.def_id(), it.args);
                }
                _ => return true,
            }
        }
        if let Some(&known) = self.build_options.get(&item) {
            return known;
        }
        self.build_options.insert(item, false);
        let (id, args) = item;
        let follows = if let Some((_, ty)) = tcx.trivial_const(id) {
            ty.is_bool() && self.literal_is_build_option(id)
        } else {
            let mut constants = Constants(Vec::new());
            constants.visit_body(tcx.mir_for_ctfe(id));
            constants.0.iter().any(|it| {
                let (id, inner) = match (it.const_, *it.ty().kind()) {
                    (mir::Const::Unevaluated(named, _), _) if named.promoted.is_none() => {
                        (named.def, named.args)
                    }
                    (_, ty::FnDef(id, inner)) if tcx.is_const_fn(id) => {
                        (id, tcx.instantiate_bound_regions_with_erased(inner))
                    }
                    _ => return self.is_build_option(it.span),
                };
                let inner = EarlyBinder::bind(tcx, inner).instantiate(tcx, args);
                self.follows_build_option((id, inner.skip_norm_wip()), depth + 1)
            })
        };
        self.build_options.insert(item, follows);
        follows
    }

    /// For a `bool` constant without MIR.
    fn literal_is_build_option(&self, id: DefId) -> bool {
        let tcx = self.tcx;
        let text = match tcx.def_kind(id) {
            DefKind::AnonConst => (tcx.sess.source_map().span_to_snippet(tcx.def_span(id)))
                .map(|it| format!("={}", it.trim_matches(['{', '}']))),
            _ => tcx.sess.source_map().span_to_next_source(tcx.def_span(id)),
        };
        let text = text.unwrap_or_default();
        let value = text
            .split(';')
            .next()
            .and_then(|it| it.trim().strip_prefix('='));
        !value.is_some_and(|it| is_about_target(it.trim().trim_start_matches("cfg!")))
    }

    /// The bodies that give such a constant as the argument for a `const` parameter. Only their
    /// calls take it for unknown: in a type, it is what this build makes it.
    pub(super) fn find_varying_arguments(&mut self) {
        let tcx = self.tcx;
        for local in tcx.hir_body_owners() {
            let id = local.to_def_id();
            let mut around = tcx.hir_parent_iter(tcx.local_def_id_to_hir_id(local));
            if tcx.def_kind(id) == DefKind::AnonConst
                && tcx.anon_const_kind(id) == ty::AnonConstKind::MCG
                && tcx.type_of(id).skip_binder().is_scalar()
                && !matches!(around.nth(1), Some((_, Node::Ty(it))) if matches!(it.kind, Array(..)))
                && self.follows_build_option((id, GenericArgs::empty()), 0)
            {
                self.vary_arguments.insert(tcx.parent(id));
            }
        }
    }

    /// The compiler keeps no MIR for a constant that is only a literal.
    pub(super) fn literal_body(&mut self, id: DefId, value: ConstValue, ty: Ty<'tcx>) -> ir::Body {
        let ty = self.tcx.erase_and_anonymize_regions(ty);
        let literal = ir::Const {
            ty: self.ty(ty),
            item: None,
            args: Box::default(),
            value: match ty.is_bool() && self.literal_is_build_option(id) {
                true => Value::Unknown,
                false => self.value(value, ty, 0),
            },
        };
        let (ty, span) = (literal.ty, ir::Span::default());
        let value = ir::Rvalue::Use(ir::Operand::Const(Box::new(literal)));
        let kind = ir::StmtKind::Assign(ir::Place::local(ir::RETURN), value);
        ir::Body {
            arg_count: 0,
            locals: Box::new([ir::LocalDecl {
                ty,
                name: None,
                span,
            }]),
            captures: Box::default(),
            blocks: Box::new([ir::BlockData {
                stmts: Box::new([ir::Stmt { span, kind }]),
                term: ir::Term::Return,
                span,
            }]),
            promoted: Box::default(),
        }
    }

    fn size_of(&self, ty: Ty<'tcx>) -> Option<Size> {
        if ty.has_non_region_param() || ty.has_aliases() {
            return None;
        }
        let input = TypingEnv::fully_monomorphized().as_query_input(ty);
        let layout = self.tcx.layout_of(input).ok()?;
        layout.is_sized().then_some(layout.size)
    }

    fn is_small(&self, ty: Ty<'tcx>) -> bool {
        let fits = |size: Size| size.bytes() <= MAX_BYTES as u64;
        !ty.is_unit() && !ty.is_never() && self.size_of(ty).is_some_and(fits)
    }

    fn value(&mut self, value: ConstValue, ty: Ty<'tcx>, depth: usize) -> Value {
        let tcx = self.tcx;
        match (value, ty.kind()) {
            (_, &ty::FnDef(id, _)) => Value::Fn(self.def(id)),
            (_, &ty::Pat(base, _)) => self.value(value, base, depth),
            (ConstValue::Slice { alloc_id, meta }, &ty::Ref(_, to, _)) => {
                self.slice(alloc_id, Size::ZERO, meta, to)
            }
            (ConstValue::Indirect { alloc_id, offset }, &ty::Ref(_, to, _))
                if to.is_slice() || self.is_text(to) =>
            {
                let size = tcx.data_layout.pointer_size();
                let len = self.read(alloc_id, offset + size, tcx.types.usize);
                match (
                    self.read(alloc_id, offset, Ty::new_imm_ptr(tcx, tcx.types.u8)),
                    len,
                ) {
                    (Some(Scalar::Ptr(pointer, _)), Some(Scalar::Int(len))) => {
                        let (provenance, offset) = pointer.prov_and_relative_offset();
                        self.slice(provenance.alloc_id(), offset, len.to_target_usize(tcx), to)
                    }
                    _ => Value::Unknown,
                }
            }
            (ConstValue::Scalar(Scalar::Ptr(pointer, _)), _) if !ty.is_adt() => {
                let (provenance, offset) = pointer.prov_and_relative_offset();
                self.pointee(provenance.alloc_id(), offset, ty, depth)
            }
            (_, ty::Adt(..) | ty::Tuple(_) | ty::Array(..)) => self.parts(value, ty, depth),
            (ConstValue::Scalar(Scalar::Int(int)), _) => Value::Int(int.to_bits_unchecked()),
            (ConstValue::Indirect { alloc_id, offset }, _) if ty.is_scalar() || ty.is_ref() => {
                match self.read(alloc_id, offset, ty) {
                    Some(scalar) => self.value(ConstValue::Scalar(scalar), ty, depth),
                    None => Value::Unknown,
                }
            }
            _ => Value::Unknown,
        }
    }

    fn memory(&self, alloc_id: AllocId) -> Option<&'tcx Allocation> {
        match self.tcx.global_alloc(alloc_id) {
            GlobalAlloc::Memory(memory) => Some(memory.inner()),
            _ => None,
        }
    }

    fn read(&self, alloc_id: AllocId, offset: Size, ty: Ty<'tcx>) -> Option<Scalar> {
        let (memory, size) = (self.memory(alloc_id)?, self.size_of(ty)?);
        let is_wide = ty.is_any_ptr() && size != self.tcx.data_layout.pointer_size();
        if is_wide || offset + size > memory.size() {
            return None;
        }
        let range = alloc_range(offset, size);
        memory.read_scalar(&self.tcx, range, ty.is_any_ptr()).ok()
    }

    fn slice(&self, alloc_id: AllocId, offset: Size, len: u64, of: Ty<'tcx>) -> Value {
        if self.is_text(of) {
            self.text(alloc_id, offset, len)
        } else if len == 0 {
            Value::Ref(Box::new(Value::List(Box::default())))
        } else {
            Value::Unknown
        }
    }

    fn text(&self, alloc_id: AllocId, offset: Size, len: u64) -> Value {
        let range = offset.bytes_usize()..offset.bytes_usize().saturating_add(len as usize);
        match self.memory(alloc_id) {
            Some(memory) if range.end <= memory.len() => {
                let bytes = memory.inspect_with_uninit_and_ptr_outside_interpreter(range);
                let mut hasher = DefaultHasher::new();
                hasher.write(bytes);
                Value::Bytes(
                    bytes[..MAX_BYTES.min(bytes.len())].into(),
                    len,
                    hasher.finish(),
                )
            }
            _ => Value::Unknown,
        }
    }

    fn is_text(&self, ty: Ty<'tcx>) -> bool {
        match *ty.kind() {
            ty::Str => true,
            ty::Slice(item) => item == self.tcx.types.u8,
            ty::Adt(adt, _) => self.tcx.opt_item_name(adt.did()) == Some(sym::CStr),
            _ => false,
        }
    }

    fn pointee(&mut self, alloc_id: AllocId, offset: Size, ty: Ty<'tcx>, depth: usize) -> Value {
        match (self.tcx.global_alloc(alloc_id), ty.kind()) {
            (GlobalAlloc::Static(id), _) => Value::Static(self.def(id)),
            (GlobalAlloc::Function { instance }, _) => Value::Fn(self.def(instance.def_id())),
            (GlobalAlloc::Memory(_), &ty::Ref(_, to, _)) => match *to.kind() {
                ty::Array(item, len) if item == self.tcx.types.u8 => {
                    let len = len.try_to_target_usize(self.tcx).unwrap_or(0);
                    self.text(alloc_id, offset, len)
                }
                _ if self.is_small(to) => {
                    let value = ConstValue::Indirect { alloc_id, offset };
                    Value::Ref(Box::new(self.value(value, to, depth + 1)))
                }
                _ => Value::Unknown,
            },
            _ => Value::Unknown,
        }
    }

    fn parts(&mut self, value: ConstValue, ty: Ty<'tcx>, depth: usize) -> Value {
        if depth >= MAX_DEPTH || ty.is_union() || !(ty.is_unit() || self.is_small(ty)) {
            return Value::Unknown;
        }
        if let ty::Array(_, len) = ty.kind()
            && (len.try_to_target_usize(self.tcx)).is_none_or(|it| it > MAX_ITEMS as u64)
        {
            return Value::Unknown;
        }
        let parts = (self.tcx).try_destructure_mir_constant_for_user_output(value, ty);
        let Some(parts) = parts.filter(|parts| parts.fields.len() <= MAX_ITEMS) else {
            return Value::Unknown;
        };
        let fields = (parts.fields.iter())
            .map(|&(value, ty)| self.value(value, ty, depth + 1))
            .collect();
        match (ty.kind(), parts.variant) {
            (ty::Adt(adt, _), Some(variant)) => {
                Value::Adt(self.def(adt.did()), variant.as_u32(), fields)
            }
            _ => Value::List(fields),
        }
    }

    fn can_hold_function(&self, ty: Ty<'tcx>, depth: usize) -> bool {
        let inner = |it| depth > MAX_DEPTH || self.can_hold_function(it, depth + 1);
        match *ty.kind() {
            ty::Bool | ty::Char | ty::Int(_) | ty::Uint(_) | ty::Float(_) | ty::Str => false,
            ty::Array(it, _) | ty::Slice(it) | ty::Ref(_, it, _) => inner(it),
            ty::Tuple(items) => items.iter().any(inner),
            ty::Adt(adt, args) => {
                (adt.all_fields()).any(|it| inner(it.ty(self.tcx, args).skip_norm_wip()))
            }
            _ => true,
        }
    }

    /// The value, if it says all that the constant does about the functions in it.
    fn whole_value(&mut self, c: &ConstOperand<'tcx>) -> Option<Value> {
        let constant = self.constant(c, &[]);
        let mut is_whole = match &self.unit.tys[constant.ty.0 as usize].kind {
            ir::TyKind::FnDef(_, args) => args.is_empty(),
            _ => !c.const_.has_non_region_param(),
        };
        if constant.item.is_some() && self.can_hold_function(c.const_.ty(), 0) {
            (constant.value)
                .walk(&mut |it| is_whole &= !matches!(it, Value::Unknown | Value::Fn(_)));
        }
        is_whole.then_some(constant.value)
    }

    /// Whether the cast makes a `dyn` value, or an address of a function pointer.
    fn hides_code(&self, from: Ty<'tcx>, to: Ty<'tcx>) -> bool {
        let is_dyn = |it: ty::GenericArg<'tcx>| it.as_type().is_some_and(Ty::is_trait);
        to.walk().any(is_dyn) || (from.is_fn_ptr() && !to.is_fn_ptr())
    }

    /// The value of a borrowed constant that is only literals and constructors.
    pub(super) fn fold_promoted(&mut self, body: &Body<'tcx>) -> Option<Value> {
        let mut values: FxHashMap<mir::Local, Value> = FxHashMap::default();
        let mut block = mir::START_BLOCK;
        loop {
            let data = &body.basic_blocks[block];
            for stmt in &data.statements {
                let mir::StatementKind::Assign(assign) = &stmt.kind else {
                    continue;
                };
                let operand = |this: &mut Self, it: &mir::Operand<'tcx>| match it {
                    mir::Operand::Constant(c) => this.whole_value(c),
                    _ => values.get(&it.place()?.as_local()?).cloned(),
                };
                let value = match &assign.1 {
                    mir::Rvalue::Cast(_, it, to) if self.hides_code(it.ty(body, self.tcx), *to) => {
                        return None;
                    }
                    mir::Rvalue::Use(it, _)
                    | mir::Rvalue::Cast(mir::CastKind::PointerCoercion(..), it, _) => {
                        operand(self, it)?
                    }
                    mir::Rvalue::Ref(_, _, place) => match place.as_local() {
                        Some(local) => Value::Ref(Box::new(values.get(&local)?.clone())),
                        None => values.get(&place.local_or_deref_local()?)?.clone(),
                    },
                    mir::Rvalue::Aggregate(kind, items) => {
                        let items = items.iter().map(|it| operand(self, it));
                        let items = items.collect::<Option<Box<[Value]>>>()?;
                        match **kind {
                            mir::AggregateKind::Adt(id, variant, _, _, None) => {
                                Value::Adt(self.def(id), variant.as_u32(), items)
                            }
                            mir::AggregateKind::Tuple | mir::AggregateKind::Array(_) => {
                                Value::List(items)
                            }
                            _ => return None,
                        }
                    }
                    mir::Rvalue::BinaryOp(..)
                    | mir::Rvalue::UnaryOp(..)
                    | mir::Rvalue::Cast(..) => Value::Unknown,
                    _ => return None,
                };
                values.insert(assign.0.as_local()?, value);
            }
            match data.terminator().kind {
                mir::TerminatorKind::Goto { target, .. }
                | mir::TerminatorKind::Assert { target, .. } => block = target,
                mir::TerminatorKind::Return => return values.remove(&mir::RETURN_PLACE),
                _ => return None,
            }
        }
    }
}
