mod type_ranges;

pub use type_ranges::{
    PackedTypeRanges, ReplacedText, TypeRanges, find_type_ranges, find_type_ranges_beside,
    find_type_ranges_beside_what_is_laid, is_part_of_name, keep_only_comments_beside_types_and,
};
