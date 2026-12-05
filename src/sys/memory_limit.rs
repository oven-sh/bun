//! How much memory this process may use.

#[cfg(any(target_os = "linux", test))]
use bun_core::strings;

/// Parses one line of `/proc/self/cgroup` into (group, mount point, name of the limit file). That file exists in the
/// group's directory and in every directory above it. A cgroup v2 line looks like `0::/a/b`, a v1 line like
/// `9:memory:/a/b`.
#[cfg(any(target_os = "linux", test))]
fn parse_cgroup_line(line: &[u8]) -> Option<(&[u8], &'static [u8], &'static [u8])> {
    let (_, rest) = strings::split_once_char(line, b':')?;
    let (controllers, group) = strings::split_once_char(rest, b':')?;
    if controllers.is_empty() {
        return Some((group, b"/sys/fs/cgroup", b"memory.max"));
    }
    (controllers
        .split(|&it| it == b',')
        .any(|it| it == b"memory"))
    .then_some((group, b"/sys/fs/cgroup/memory", b"memory.limit_in_bytes"))
}

/// Parses a limit file. `max` means no limit.
pub fn parse(text: &[u8]) -> Option<usize> {
    core::str::from_utf8(text.trim_ascii()).ok()?.parse().ok()
}

/// The lowest memory limit among this process's control groups. That's how a container limits it.
#[cfg(target_os = "linux")]
fn cgroup_memory_limit() -> Option<usize> {
    use crate::{Fd, File};
    let groups = File::read_from(Fd::cwd(), b"/proc/self/cgroup").ok()?;
    let limits = groups
        .split(|&it| it == b'\n')
        .filter_map(parse_cgroup_line)
        .flat_map(|(group, root, file)| {
            let above = core::iter::successors(Some(group), |it| {
                Some(&it[..strings::last_index_of_char(it, b'/')?])
            });
            above.filter_map(move |it| {
                parse(&File::read_from(Fd::cwd(), &[root, it, b"/", file].concat()).ok()?)
            })
        });
    limits.min()
}

#[cfg(not(target_os = "linux"))]
fn cgroup_memory_limit() -> Option<usize> {
    None
}

/// Total memory of the machine or the container.
pub fn of_machine_or_container() -> usize {
    let machine = bun_core::get_total_memory_size();
    cgroup_memory_limit().map_or(machine, |it| it.min(machine))
}

/// The same, or what `ulimit` lets this process reserve if that's less.
pub fn of_process() -> usize {
    let machine = of_machine_or_container();
    resource_limit().map_or(machine, |it| it.min(machine))
}

#[cfg(unix)]
fn resource_limit() -> Option<usize> {
    use crate::posix::{RlimitResource, getrlimit};
    [RlimitResource::AS, RlimitResource::DATA]
        .into_iter()
        .filter_map(|resource| usize::try_from(getrlimit(resource).ok()?.cur).ok())
        .min()
}

#[cfg(not(unix))]
fn resource_limit() -> Option<usize> {
    None
}

#[cfg(test)]
mod tests {
    use super::{parse, parse_cgroup_line};

    #[test]
    fn parses_cgroup_lines() {
        let unified = (
            &b"/a/b.scope"[..],
            &b"/sys/fs/cgroup"[..],
            &b"memory.max"[..],
        );
        assert_eq!(parse_cgroup_line(b"0::/a/b.scope"), Some(unified));
        let own = (
            &b"/docker/1"[..],
            &b"/sys/fs/cgroup/memory"[..],
            &b"memory.limit_in_bytes"[..],
        );
        assert_eq!(parse_cgroup_line(b"9:memory:/docker/1"), Some(own));
        assert_eq!(parse_cgroup_line(b"4:cpu,memory:/docker/1"), Some(own));
        assert_eq!(parse_cgroup_line(b"1:name=systemd:/"), None);
        assert_eq!(parse_cgroup_line(b""), None);
    }

    #[test]
    fn parses_limit_file() {
        assert_eq!(parse(b"629145600\n"), Some(629_145_600));
        assert_eq!(parse(b"max\n"), None);
        assert_eq!(parse(b""), None);
    }
}
