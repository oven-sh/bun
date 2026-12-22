use bstr::BStr;

use bun_core::Global;
use bun_paths::Path;
use bun_sys::{self as sys, Dir};

use bun_install::package_manager_real::{Subcommand, global_link_dir_path, options::LogLevel};

use super::link_command;
use crate::command::ContextData;

pub(crate) struct UnlinkCommand;

impl UnlinkCommand {
    pub(crate) fn exec(ctx: &mut ContextData) -> crate::Result<()> {
        let (manager, _) = link_command::init_for_link(&mut *ctx, Subcommand::Unlink)?;

        if manager.options.positionals.len() != 1 {
            if manager.options.log_level != LogLevel::Silent {
                bun_core::pretty_errorln!(
                    "<r><red>error:<r> bun unlink doesn't take a package name yet"
                );
                bun_core::note!("Run bun unlink in the linked package's own folder");
            }
            Global::crash();
        }

        let (lockfile, package) = link_command::load_package_for_link(manager, "unlinking")?;
        let name = lockfile.str(&package.name);

        let link_path = Path::resolve(&[global_link_dir_path(manager), name]);
        if !sys::lstat(&link_path).is_ok_and(|stat| sys::S::ISLNK(stat.st_mode as _)) {
            bun_core::prettyln!(
                "<r><green>success:<r> package \"{}\" is not globally linked, so there's nothing to do.",
                BStr::new(name),
            );
            Global::exit(0);
        }

        link_command::exit_if_dry_run(manager, "unlink", name);

        let node_modules: Dir = link_command::open_global_node_modules(manager, &mut *ctx)?;

        bun_install::prune::unlink_global_bins(manager, &link_path);
        // The package stays registered, so that the command can run again.
        if manager.removals.any_failed() {
            Global::crash();
        }

        if let Err(e) = node_modules.delete_tree(name) {
            if manager.options.log_level != LogLevel::Silent {
                bun_core::pretty_errorln!(
                    "<r><red>error:<r> failed to remove the package from the global directory: {}",
                    BStr::new(e.name()),
                );
            }
            Global::crash();
        }

        bun_core::prettyln!(
            "<r><green>success:<r> unlinked package \"{}\"",
            BStr::new(name),
        );
        Global::exit(0);
    }
}
