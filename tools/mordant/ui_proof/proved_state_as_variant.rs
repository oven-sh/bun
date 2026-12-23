// The `unreachable!` is proved unreachable.

pub enum Link {
    Up { socket: u32 },
    Down,
}

#[mordant::requires(matches!(link, Link::Up { .. }))]
#[mordant::ensures(matches!(link, Link::Down))]
fn take_socket(link: &mut Link) -> u32 {
    let Link::Up { socket } = core::mem::replace(link, Link::Down) else {
        unreachable!()
    };
    socket
}

pub fn close(link: &mut Link) -> Option<u32> {
    match link {
        Link::Up { .. } => Some(take_socket(link)),
        Link::Down => None,
    }
}
//~ note: `proved_state_as_variant`: proved 1 function(s), and checked 1 caller(s)
