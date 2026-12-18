use crate::cut_choice::choose_cuts;
use crate::image::{AddressRange, ExecutableFormat};

/// What a range of the executable holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Contents {
    Data,
    Code,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct RemovableBytes {
    pub range: AddressRange,
    pub contents: Contents,
    pub can_be_cut: bool,
    pub can_be_filled: bool,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Fill {
    pub range: AddressRange,
    pub contents: Contents,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug, strum::IntoStaticStr)]
pub enum NoCutReason {
    HeadersUnreadable,
    HeaderRoomExhausted,
    SectionHeadersMissing,
    SegmentsNotCongruent,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum CutCapacity {
    Cuts(usize),
    NoCuts(NoCutReason),
}

impl CutCapacity {
    pub(crate) fn from_free_slots(free_slots: usize) -> CutCapacity {
        match free_slots {
            0 => CutCapacity::NoCuts(NoCutReason::HeaderRoomExhausted),
            _ => CutCapacity::Cuts(free_slots),
        }
    }
}

/// A table in which a cut takes more than one slot, and fewer where it touches the end of a piece or what is cut already.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct SlotCosts {
    pub free_slots: usize,
    pub slots_for_a_cut: usize,
    /// For each of `cuttable_spans`: what every cut in it saves.
    pub saved_in_span: Vec<usize>,
    /// For each of `cuttable_spans`: what a cut saves that begins where the span begins, and one that ends where it ends.
    pub saved_at_ends: Vec<[usize; 2]>,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct CutModel {
    pub format: ExecutableFormat,
    pub alignment: u64,
    pub capacity: CutCapacity,
    pub cuttable_spans: Vec<AddressRange>,
    /// What is left of each stays one piece: a cut inside it reaches its end.
    pub spans_cut_only_at_end: Vec<AddressRange>,
    /// `None`: every cut takes one of `capacity`.
    pub slot_costs: Option<SlotCosts>,
}

impl CutModel {
    pub(crate) fn without_cuts(
        format: ExecutableFormat,
        alignment: u64,
        reason: NoCutReason,
    ) -> CutModel {
        CutModel {
            format,
            alignment,
            capacity: CutCapacity::NoCuts(reason),
            cuttable_spans: Vec::new(),
            spans_cut_only_at_end: Vec::new(),
            slot_costs: None,
        }
    }

    /// Leaves that many slots free.
    pub(crate) fn keep_slots(mut self, count: usize) -> CutModel {
        let CutCapacity::Cuts(max_cuts) = self.capacity else {
            return self;
        };
        if count == 0 {
            return self;
        }
        self.capacity = match &mut self.slot_costs {
            Some(costs) => {
                costs.free_slots = costs.free_slots.saturating_sub(count);
                CutCapacity::Cuts(costs.free_slots / costs.slots_for_a_cut)
            }
            None => CutCapacity::from_free_slots(max_cuts.saturating_sub(count)),
        };
        self
    }

    pub fn max_cuts(&self) -> usize {
        match self.capacity {
            CutCapacity::Cuts(count) => count,
            CutCapacity::NoCuts(_) => 0,
        }
    }

    pub(crate) fn free_slots(&self) -> isize {
        let free_slots = match &self.slot_costs {
            Some(costs) => costs.free_slots,
            None => self.max_cuts(),
        };
        free_slots as isize
    }

    /// Below zero: the cut gives slots back.
    pub(crate) fn slots_for(&self, cut: AddressRange) -> isize {
        let Some(costs) = &self.slot_costs else {
            return 1;
        };
        let span = self
            .cuttable_spans
            .iter()
            .position(|span| span.contains(cut));
        let [at_start, at_end] = span.map_or([0, 0], |span| costs.saved_at_ends[span]);
        let saved = span.map_or(0, |index| {
            let span = self.cuttable_spans[index];
            costs.saved_in_span[index]
                + usize::from(cut.start == span.start) * at_start
                + usize::from(cut.end == span.end) * at_end
        });
        costs.slots_for_a_cut as isize - saved as isize
    }

    pub fn choose(&self, removable: &[RemovableBytes]) -> CutPlan {
        choose_cuts(self, removable)
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum UncutReason {
    NoCuts(NoCutReason),
    BudgetSpent,
}

impl UncutReason {
    pub fn name(self) -> &'static str {
        match self {
            UncutReason::NoCuts(reason) => reason.into(),
            UncutReason::BudgetSpent => "BudgetSpent",
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Uncut {
    pub reason: UncutReason,
    pub bytes: u64,
}

#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct CutPlan {
    pub cuts: Vec<AddressRange>,
    pub fills: Vec<Fill>,
    pub uncut: Option<Uncut>,
}

impl CutPlan {
    pub fn cut_bytes(&self) -> u64 {
        self.cuts.iter().map(|cut| cut.len()).sum()
    }

    pub fn filled_bytes(&self) -> u64 {
        self.fills.iter().map(|fill| fill.range.len()).sum()
    }
}
