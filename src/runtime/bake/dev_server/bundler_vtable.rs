//! The `DevServerHandle` vtable the bundler calls back through.

use super::*;

// ══════════════════════════════════════════════════════════════════════════
// CYCLEBREAK §Dispatch — DevServerVTable impl (high tier provides static)
// ══════════════════════════════════════════════════════════════════════════

bun_bundler::link_impl_DevServerHandle! {
    Bake for DevServer => |this| {
        barrel_needed_exports() => &raw mut (*this).barrel_needed_exports,
        log_for_resolution_failures(abs_path, graph) => {
            (*this).get_log_for_resolution_failures(abs_path, graph)
        },
        finalize_bundle(bv2, result, had_sent_hmr_event) => {
            // `bv2` borrows the `Transpiler`s stored inline in `DevServer`
            // (stable heap address); the `'static` is a stand-in for the
            // DevServer-self lifetime — see the comment on `CurrentBundle.bv2`.
            super::finalize::finalize_bundle(&mut *this, &mut *bv2.cast(), result, had_sent_hmr_event)
                .map_err(|e| bun_bundler::Error::from(crate::Error::from(e)))
        },
        handle_parse_task_failure(err, graph, abs_path, log, bv2) => {
            (*this).handle_parse_task_failure(&err.into(), graph, abs_path, &*log, &mut *bv2);
            Ok(())
        },
        put_or_overwrite_asset(path, contents, content_hash) => {
            let blob = crate::webcore::blob::Any::from_owned_slice(contents.to_vec());
            (*this).put_or_overwrite_asset(path, blob, content_hash);
            Ok(())
        },
        track_resolution_failure(import_source, specifier, kind, resolved_in, renderer, loader) => {
            (*this).track_resolution_failure(import_source, specifier, kind, resolved_in, renderer, loader);
            Ok(())
        },
        replace_plugin_watch_dependencies(module, graph, is_virtual, files, dirs) => {
            (*this).replace_plugin_watch_dependencies(module, graph, is_virtual, files, dirs);
            Ok(())
        },
        track_plugin_entry_point(module, graph, original_path, is_html) => {
            (*this).track_plugin_entry_point(module, graph, original_path, is_html);
            Ok(())
        },
        is_file_cached(abs_path, side) => {
            (*this).is_file_cached(abs_path, side).map(|e| {
                use bun_bundler::bake_types::CacheKind;
                bun_bundler::bake_types::CacheEntry {
                    kind: match e.kind {
                        FileKind::Unknown => CacheKind::Unknown,
                        FileKind::Js => CacheKind::Js,
                        FileKind::Asset => CacheKind::Asset,
                        FileKind::Css => CacheKind::Css,
                    },
                }
            })
        },
        asset_hash(abs_path) => (*this).graphs.assets.get_hash(abs_path),
        finish_async_bundle(bv2) => {
            let current_bundle = (*this).current_bundle.as_mut().expect("infallible: bundle active");
            let BundleState::Running { start_data, .. } = &mut current_bundle.state else {
                unreachable!("only a running bundle can finish")
            };
            let start_data = core::mem::take(start_data);
            let handle = bun_bundler::dispatch::DevServerHandle::of(this);
            let mut had_sent_hmr_event = false;
            let finalized = (*bv2).finish_from_bake_dev_server(&handle, start_data, &mut had_sent_hmr_event)?;
            super::finalize::finalize_bundle_cleanup(&mut *this, had_sent_hmr_event);
            finalized
        },
        register_barrel_with_deferrals(path) => {
            (*this).barrel_files_with_deferrals.insert(path, ());
            Ok(())
        },
        register_barrel_export(barrel_path, alias) => {
            let needed = (*this).barrel_needed_exports.entry_ref(barrel_path).or_default();
            needed.fetch_put(alias, ());
        },
    }
}

impl DevServer {
    /// Length of `configuration_hash_key`.
    pub(crate) const CONFIGURATION_HASH_KEY_LEN: usize = 16;

    /// Construct the erased handle the bundler stores in `BundleV2.dev_server`.
    #[inline]
    pub(crate) fn bundler_handle(&mut self) -> bun_bundler::dispatch::DevServerHandle {
        // SAFETY: `self` is the single per-process DevServer; outlives all dispatch.
        unsafe { bun_bundler::dispatch::DevServerHandle::of(self) }
    }
}
