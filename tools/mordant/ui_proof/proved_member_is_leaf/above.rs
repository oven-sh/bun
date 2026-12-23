#[mordant::requires(*n > 0)]
pub fn kept(n: &u8) -> u8 {
    below::scans();
    9 / *n
}
//~ note: `proved_member_is_leaf_above`: proved 1 function(s), and checked 0 caller(s)
//~ assumed: only the libraries and binaries of this workspace call this crate. Tests, examples, build scripts and procedural macros are not checked
//~ assumed: callers ship with the features and `cfg` values of this run
