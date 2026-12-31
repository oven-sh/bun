{'targets': [
     {'target_name': 'm', 'sources': ['m.cc'], 'dependencies': ['deps/d.gyp:liba', 'deps/d.gyp:shared', 'other/o.gyp:*', 'deps/d.gyp:liba', 'deps/d.gyp:unused', 'deps/d.gyp:settings#host'],
      'dependencies!': ['deps/d.gyp:unused'], 'ldflags': ["-Wl,-rpath,'$$ORIGIN/x'"], 'library_dirs': ['ld_m', '/abs'], 'defines': ['DEPTH=>(DEPTH)']},
     {'target_name': 'tool', 'type': 'executable', 'sources': ['main.c'], 'dependencies': ['<(module_root_dir)/deps/d.gyp:settings', 'deps/d.gyp:liba', 'm']},
     {'target_name': 'placed', 'sources': ['deps/b.c', '$(srcdir)/prebuilt.o'], 'dependencies': ['deps/d.gyp:shared', 'deps/d.gyp:group'], 'allow_sharedlib_linksettings_propagation': 0,
      'include_dirs': ['<(PRODUCT_DIR)/inc/'], 'product_dir': '<(PRODUCT_DIR)/sub', 'product_extension': 'bin'},
   ]}