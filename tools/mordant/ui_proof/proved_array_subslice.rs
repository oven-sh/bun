// A subslice pattern on an array.

#[mordant::ensures(result[0] == all[1] && result[1] == all[2])]
pub fn middle(all: [u8; 4]) -> [u8; 2] {
    let [_, middle @ .., _] = all;
    middle
}
//~ note: `proved_array_subslice`: proved 1 function(s), and checked 0 caller(s)
