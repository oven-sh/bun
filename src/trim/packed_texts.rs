//! An executable of packages/bun-static may run a built-in module from its text, but most never do, so they have the texts compressed. The package sets `BUN_STATIC_RUNS_TEXTS` for the others.
//! The record of such a module has no length, like that of a removed text. Its offset leads to the length of the text, that of a zstd frame, and the frame.

use core::ops::Range;

use bun_exe_format::cut_model::{Contents, RemovableBytes};
use bun_exe_format::image::AddressRange;
use bun_removable_features::{Feature, RuntimeRequirement};
use bun_sort::SortByNumber;

use crate::apply::{
    MODULE_COUNT_OFFSET, MODULE_DATA_OFFSET, MODULE_RECORD_BYTES, MODULE_RECORDS_OFFSET,
    TEXT_LENGTH_IN_RECORD, TEXT_OFFSET_IN_RECORD,
};
use crate::model::TrimPlan;
use crate::table::read_u32;

pub(crate) fn is_wanted(plan: &TrimPlan) -> bool {
    let asked = RuntimeRequirement::Feature(Feature::StaticTier);
    // What builds executables reads the section itself.
    !plan.keeps_table
        && plan.removed().contains(Feature::AotCompiler)
        && (plan.decision.requirements.iter()).any(|it| it.requirement == asked)
        && bun_core::getenv_z(bun_core::zstr!("BUN_STATIC_RUNS_TEXTS")).is_none()
}

struct Text {
    record: usize,
    range: Range<usize>,
}

/// Rewrites the section of the built-in modules, which is at `address`. Returns the bytes that it no longer needs.
pub(crate) fn pack(section: &mut [u8], address: u64) -> Vec<RemovableBytes> {
    let field = |at: usize| read_u32(section, at) as usize;
    let data = field(MODULE_DATA_OFFSET);
    let mut texts: Vec<Text> = (0..field(MODULE_COUNT_OFFSET))
        .map(|module| {
            let record = field(MODULE_RECORDS_OFFSET) + module * MODULE_RECORD_BYTES;
            let start = data + field(record + TEXT_OFFSET_IN_RECORD);
            let range = start..start + field(record + TEXT_LENGTH_IN_RECORD);
            Text { record, range }
        })
        .filter(|text| !text.range.is_empty())
        .collect();
    texts.sort_by_number(|text| text.range.start as u64);
    // A zero may follow each text.
    (texts.chunk_by(|left, right| right.range.start <= left.range.end + 1))
        .filter_map(|adjacent| pack_adjacent(section, data, adjacent))
        .map(|rest| RemovableBytes {
            range: AddressRange {
                start: address + rest.start as u64,
                end: address + rest.end as u64,
            },
            contents: Contents::Data,
            can_be_cut: true,
            can_be_filled: false,
        })
        .collect()
}

fn pack_adjacent(section: &mut [u8], data: usize, texts: &[Text]) -> Option<Range<usize>> {
    let room = texts.first()?.range.start..texts.last()?.range.end;
    let (mut packed, mut offsets) = (Vec::new(), Vec::new());
    for text in texts {
        let mut frame = Vec::new();
        let bytes = &section[text.range.clone()];
        bun_zstd::compress_append(&mut frame, bytes, bun_zstd::DEFAULT_LEVEL).ok()?;
        offsets.push((room.start + packed.len() - data) as u32);
        packed.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        packed.extend_from_slice(&(frame.len() as u32).to_le_bytes());
        packed.extend_from_slice(&frame);
    }
    if packed.len() >= room.len() {
        return None;
    }
    section[room.start..][..packed.len()].copy_from_slice(&packed);
    for (text, offset) in texts.iter().zip(offsets) {
        section[text.record + TEXT_OFFSET_IN_RECORD..][..4].copy_from_slice(&offset.to_le_bytes());
        section[text.record + TEXT_LENGTH_IN_RECORD..][..4].fill(0);
    }
    Some(room.start + packed.len()..room.end)
}
