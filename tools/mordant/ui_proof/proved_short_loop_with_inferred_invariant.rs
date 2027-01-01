#[mordant::invariant(self.cells.view().all(|c| 32 <= *c && *c < 127))]
pub struct Screen {
    cells: [u8; 32],
}
impl Screen {
    #[mordant::ensures(result >= 32)]
    pub fn first(&self) -> u8 {
        self.cells[0]
    }
    pub fn blank_digits(&mut self) {
        for c in self.cells.iter_mut() {
            if c.is_ascii_digit() {
                *c = b'#'
            }
        }
    }
}
//~ note: `proved_short_loop_with_inferred_invariant`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: the built-in model of mordant_model::for_longer
//~ assumed: the built-in model of mordant_model::iter_mut_new
//~ assumed: the built-in model of mordant_model::iter_mut_next
