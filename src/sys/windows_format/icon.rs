//! The directory of an `.ico` file, and the `RT_GROUP_ICON` for it. Derived from rcedit (`windows/rescle.rs`).

use core::mem::offset_of;

use bun_core::bytes_of;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(crate) struct Header {
    reserved: u16,
    kind: u16,
    pub(crate) count: u16,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(crate) struct Entry {
    width: u8,
    height: u8,
    color_count: u8,
    reserved: u8,
    planes: u16,
    bit_count: u16,
    pub(crate) bytes_in_res: u32,
    pub(crate) image_offset: u32,
}

bun_core::impl_pod!(Header, Entry);

impl Header {
    pub(crate) fn is_icon(self) -> bool {
        self.reserved == 0 && self.kind == 1
    }
}

/// The ids of the images, which are `RT_ICON` resources.
pub(crate) fn image_ids() -> impl Iterator<Item = u16> {
    1..=u16::MAX
}

/// The same directory, with the id of each image in place of its offset.
pub(crate) fn encode_group(header: Header, entries: &[Entry]) -> Vec<u8> {
    let mut group = bytes_of(&header).to_vec();
    for (entry, id) in entries.iter().zip(image_ids()) {
        group.extend_from_slice(&bytes_of(entry)[..offset_of!(Entry, image_offset)]);
        group.extend_from_slice(bytes_of(&id));
    }
    group
}

#[cfg(test)]
mod tests {
    use bun_core::{read_prefix, vec_from_bytes};

    use super::*;

    #[test]
    fn only_type_1_is_an_icon() {
        let is_icon = |bytes: [u8; 6]| read_prefix::<Header>(&bytes).unwrap().is_icon();
        assert!(is_icon([0, 0, 1, 0, 0, 0]));
        assert!(!is_icon([0, 0, 2, 0, 1, 0]));
        assert!(!is_icon([0, 0, 1, 1, 1, 0]));
        assert!(!is_icon([0, 1, 1, 0, 1, 0]));
    }

    #[test]
    fn a_group_has_every_field_but_the_offset() {
        let header = read_prefix(&[0, 0, 1, 0, 2, 0]).unwrap();
        let entries = vec_from_bytes(&(1..=32).collect::<Vec<u8>>()).unwrap();
        let expected = [
            &[0, 0, 1, 0, 2, 0][..],
            &[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 0],
            &[17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 2, 0],
        ];
        assert_eq!(encode_group(header, &entries), expected.concat());
    }
}
