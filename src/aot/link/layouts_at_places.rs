use super::numbering::Numbering;
use super::unit::LinkUnit;
use crate::ir::{Id, LayoutId};
use crate::load::ProgramFile;
use bun_sema::util::SharedSort;

/// A layout of the objects that the text at a place of a file stands for.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct LayoutAtPlace {
    pub file: ProgramFile,
    pub at: u32,
    /// The objects are in a list or the like that the text stands for.
    pub is_of_contents: bool,
    pub layout: LayoutId,
}

/// Empty unless the units were lowered for a report that asks for them.
pub(super) fn collect_layouts_at_places(
    units: &[LinkUnit],
    numbering: &Numbering,
) -> Vec<LayoutAtPlace> {
    let mut places = Vec::new();
    for unit in units {
        if unit.layouts_at_places.is_empty() {
            continue;
        }
        let ids = &numbering.tables[unit.tables as usize];
        places.extend(unit.layouts_at_places.iter().filter_map(|place| {
            Some(LayoutAtPlace {
                file: unit.file,
                at: place.at,
                is_of_contents: place.is_of_contents,
                layout: ids.layouts[place.layout.index()]?,
            })
        }));
    }
    places.shared_sort_unstable();
    places.dedup();
    places
}
