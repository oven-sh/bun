//! The places that an unsupported statement uses.

use mordant_prove::ir::{self, Opaque, Statement};
use rustc_middle::mir::visit::{MutatingUseContext, NonMutatingUseContext, PlaceContext, Visitor};
use rustc_middle::mir::{ConstOperand, Location, Place, ProjectionElem};
use rustc_middle::ty::Ty;

use super::Unsupported;
use super::body::BodyLowering;

#[derive(Default)]
pub(super) struct Uses<'tcx> {
    places: Vec<(Place<'tcx>, PlaceContext)>,
    constants: Vec<Ty<'tcx>>,
}

impl<'tcx> Visitor<'tcx> for Uses<'tcx> {
    fn visit_place(&mut self, place: &Place<'tcx>, how: PlaceContext, _: Location) {
        self.places.push((*place, how));
        for step in place.projection {
            if let ProjectionElem::Index(index) = step {
                let how = PlaceContext::NonMutatingUse(NonMutatingUseContext::Copy);
                self.places.push((index.into(), how));
            }
        }
    }

    fn visit_const_operand(&mut self, constant: &ConstOperand<'tcx>, _: Location) {
        self.constants.push(constant.const_.ty());
    }
}

impl<'tcx> BodyLowering<'_, 'tcx> {
    pub(super) fn opaque(
        &mut self,
        why: Unsupported,
        (at, is_call): (ir::SpanId, bool),
        visit: impl FnOnce(&mut Uses<'tcx>),
    ) -> Statement {
        let mut uses = Uses::default();
        visit(&mut uses);
        let mut opaque = Opaque {
            what: self.unsupported_message(why),
            read: Vec::new(),
            changed: Vec::new(),
            assigned: None,
            is_call,
            constants: self.lowering.type_ids(uses.constants.into_iter()),
            at,
        };
        for (place, how) in uses.places {
            let (place, is_whole) = self.longest_prefix(place);
            match how {
                PlaceContext::MutatingUse(MutatingUseContext::Store) if is_whole => {
                    opaque.assigned = Some(place);
                }
                PlaceContext::MutatingUse(_)
                | PlaceContext::NonMutatingUse(NonMutatingUseContext::RawBorrow) => {
                    opaque.changed.push(place);
                }
                PlaceContext::NonMutatingUse(_) => opaque.read.push(place),
                PlaceContext::NonUse(_) => {}
            }
        }
        Statement::Opaque(opaque)
    }

    fn longest_prefix(&mut self, whole: Place<'tcx>) -> (ir::Place, bool) {
        let mut place = whole.as_ref();
        loop {
            match (
                self.place(place.to_place(self.lowering.tcx)),
                place.last_projection(),
            ) {
                (Ok(read), _) => return (read, place == whole.as_ref()),
                (Err(_), Some((base, _))) => place = base,
                (Err(_), None) => unreachable!("a local is always supported"),
            }
        }
    }
}
