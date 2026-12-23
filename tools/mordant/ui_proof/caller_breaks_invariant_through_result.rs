#[mordant::invariant(self.at < 10)]
pub struct Small {
    at: u8,
}
pub fn run(all: &mut std::collections::HashMap<u32, Small>) {
    if let Some(it) = all.get_mut(&1) { //~ not supported by `prove`: `core::option::Option<&mut caller_breaks_invariant_through_result::Small>`, because it contains a `&mut`, a type that refers to itself through `&`, or an array that is too large
        it.at = 10;
    }
}
