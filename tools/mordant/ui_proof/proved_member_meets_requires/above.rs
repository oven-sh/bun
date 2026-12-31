pub fn tested(n: u32) -> u32 {
    if n > 0 { below::half(n) } else { 0 }
}
//~ note: `proved_member_meets_requires_above`: proved 0 function(s), and checked 1 caller(s)
