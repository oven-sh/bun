use std::sync::Arc;

use mordant_prove::ir::{Const, Kind, Operand};
use rustc_abi::{FieldIdx, Size};
use rustc_const_eval::const_eval::{CompileTimeMachine, mk_eval_cx_for_const_val};
use rustc_const_eval::interpret::{Immediate, InterpCx, OpTy, Projectable};
use rustc_middle::middle::codegen_fn_attrs::{CodegenFnAttrFlags, CodegenFnAttrs};
use rustc_middle::mir::ConstOperand;
use rustc_middle::mir::interpret::{GlobalAlloc, Scalar};
use rustc_middle::ty::{self, Ty};

use super::{Lowering, env, origin};

type Memory<'tcx> = InterpCx<'tcx, CompileTimeMachine<'tcx>>;

const MAX_ITEMS: u64 = 70_000;
const MAX_BYTES: u64 = 200_000;
/// A static can refer to itself.
const MAX_LEVELS: usize = 24;

/// Whether the linker, or a tool that edits the binary, can find the static.
fn may_be_patched(it: &CodegenFnAttrs) -> bool {
    let used = CodegenFnAttrFlags::USED_COMPILER | CodegenFnAttrFlags::USED_LINKER;
    it.contains_extern_indicator()
        || it.linkage.is_some()
        || it.link_section.is_some()
        || it.flags.intersects(used)
}

impl<'tcx> Lowering<'tcx> {
    pub(super) fn constant(&mut self, constant: &ConstOperand<'tcx>) -> Operand {
        let (tcx, of) = (self.tcx, constant.const_.ty());
        let value = constant.const_.eval(tcx, env(), constant.span).ok();
        let value = value.and_then(|value| {
            let (memory, at) = mk_eval_cx_for_const_val(tcx.at(constant.span), env(), value, of)?;
            self.value(&memory, &at, 0)
        });
        Operand::Const(value.unwrap_or(Const::Unsupported), self.type_id(of))
    }

    fn value(&mut self, memory: &Memory<'tcx>, at: &OpTy<'tcx>, level: usize) -> Option<Const> {
        super::super::visit_type();
        let of = match *at.layout.ty.kind() {
            ty::Pat(base, _) => base,
            _ => at.layout.ty,
        };
        if level > MAX_LEVELS || self.check_fields_visible(of).is_err() {
            return None;
        }
        let scalar = || memory.read_scalar(at).discard_err();
        let bits = || scalar()?.to_bits(at.layout.size).discard_err();
        Some(match *of.kind() {
            ty::Bool => Const::Bool(scalar()?.to_bool().discard_err()?),
            ty::Int(_) | ty::Uint(_) | ty::Char => Const::Int(self.number(bits()?, of)),
            ty::Float(_) => Const::FloatBits(bits()?),
            ty::FnDef(..) => {
                let id = self.type_id(of);
                match self.types[id].as_ref()?.kind {
                    Kind::FnDef(function) => Const::Fn(function),
                    _ => return None,
                }
            }
            ty::Tuple(parts) if parts.is_empty() => Const::Zst,
            ty::Adt(adt, _) if origin::invariants(self.tcx, adt.did()).next().is_some() => {
                return None;
            }
            ty::Adt(adt, _) if adt.is_enum() => {
                let variant = memory.read_discriminant(at).discard_err()?;
                let inside = memory.project_downcast(at, variant).discard_err()?;
                Const::Aggregate {
                    variant: variant.as_usize(),
                    parts: self.fields(memory, &inside, level)?,
                }
            }
            ty::Adt(adt, _) if adt.is_union() => return None,
            ty::Adt(..) | ty::Tuple(_) | ty::Closure(..) => Const::Aggregate {
                variant: 0,
                parts: self.fields(memory, at, level)?,
            },
            ty::Array(..) | ty::Slice(_) => self.shared(at, |lowering| {
                let len = at.len(memory).discard_err()?;
                let items = (0..Some(len).filter(|&it| it <= MAX_ITEMS)?).map(|index| {
                    let item = memory.project_index(at, index).discard_err()?;
                    lowering.value(memory, &item, level + 1)
                });
                Some(Const::Aggregate {
                    variant: 0,
                    parts: items.collect::<Option<_>>()?,
                })
            })?,
            ty::Ref(_, to, how) if how.is_not() => self.behind(memory, at, to, level)?,
            _ => return None,
        })
    }

    /// Lowers the value at an address only once.
    fn shared(
        &mut self,
        at: &OpTy<'tcx>,
        lower: impl FnOnce(&mut Self) -> Option<Const>,
    ) -> Option<Const> {
        let place = at.as_mplace_or_imm().left();
        let Some((Some(within), offset)) = place.map(|it| it.ptr().into_raw_parts()) else {
            return lower(self);
        };
        let key = (within.alloc_id(), offset, at.layout.ty, at.meta());
        if !self.shared.contains_key(&key) {
            let value = lower(self)?;
            self.shared.entry(key).or_insert_with(|| Arc::new(value));
        }
        Some(Const::Shared(self.shared[&key].clone()))
    }

    fn fields(
        &mut self,
        memory: &Memory<'tcx>,
        at: &OpTy<'tcx>,
        level: usize,
    ) -> Option<Vec<Const>> {
        let each = (0..at.layout.fields.count()).map(|index| {
            let field = memory.project_field(at, FieldIdx::from_usize(index));
            self.value(memory, &field.discard_err()?, level + 1)
        });
        each.collect()
    }

    /// The value behind a shared reference, if it is immutable.
    fn behind(
        &mut self,
        memory: &Memory<'tcx>,
        at: &OpTy<'tcx>,
        to: Ty<'tcx>,
        level: usize,
    ) -> Option<Const> {
        let tcx = self.tcx;
        let (Immediate::Scalar(address) | Immediate::ScalarPair(address, _)) =
            *memory.read_immediate(at).discard_err()?
        else {
            return None;
        };
        if let Scalar::Ptr(address, _) = address {
            match tcx.global_alloc(address.provenance.alloc_id()) {
                GlobalAlloc::Static(it)
                    if !tcx.is_foreign_item(it)
                        && !tcx.is_mutable_static(it)
                        && !may_be_patched(tcx.codegen_fn_attrs(it)) => {}
                GlobalAlloc::Memory(_) => {}
                _ => return None,
            }
        }
        if !to.is_freeze(tcx, env()) || matches!(to.kind(), ty::Dynamic(..) | ty::Foreign(_)) {
            return None;
        }
        let place = memory.deref_pointer(at).discard_err()?;
        let is_bytes = match *to.kind() {
            ty::Slice(item) | ty::Array(item, _) => item == tcx.types.u8,
            _ => to.is_str(),
        };
        let value = self.shared(&place.clone().into(), |lowering| {
            if !is_bytes {
                return lowering.value(memory, &place.into(), level + 1);
            }
            let len = place.len(memory).discard_err()?;
            let size = Size::from_bytes(Some(len).filter(|&it| it <= MAX_BYTES)?);
            let bytes = memory.read_bytes_ptr_strip_provenance(place.ptr(), size);
            Some(Const::Bytes(bytes.discard_err()?.to_vec()))
        });
        Some(Const::Ref(Box::new(value?)))
    }
}
