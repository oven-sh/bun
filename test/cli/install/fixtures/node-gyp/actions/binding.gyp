{'targets': [
     {'target_name': 'gen', 'type': 'executable', 'sources': ['gen.c']},
     {'target_name': 'a', 'sources': ['a.c', 'asm.S', 'asm2.s'], 'dependencies': ['gen', 'sub/s.gyp:header'],
      'actions': [
        {'action_name': 'shared', 'inputs': ['<(PRODUCT_DIR)/gen'], 'outputs': ['<(SHARED_INTERMEDIATE_DIR)/g1.c'], 'action': ['<@(_inputs)', '<@(_outputs)'], 'process_outputs_as_sources': 1},
        {'action_name': 'own', 'inputs': [], 'outputs': ['<(INTERMEDIATE_DIR)/g2.c'], 'action': ['sh', '-c', 'echo "int g2;" > <(INTERMEDIATE_DIR)/g2.c'], 'process_outputs_as_sources': '1'},
        {'action_name': 'relative', 'inputs': [], 'outputs': ['build/rel/out.txt'], 'action': ['touch', 'build/rel/out.txt']},
      ]},
     {'target_name': 'after', 'type': 'none', 'dependencies': ['a'],
      'copies': [{'destination': '<(PRODUCT_DIR)/copied', 'files': ['data/one.txt', 'data/dir/', 'with space.txt', '<(PRODUCT_DIR)/a.node']}, {'destination': 'build/lib', 'files': ['<(PRODUCT_DIR)/a.node']},
                 {'destination': '<(module_root_dir)/build/abs/', 'files': ['data/one.txt']}],
      'actions': [{'action_name': 'empty', 'inputs': ['<(PRODUCT_DIR)/a.node'], 'outputs': [''], 'action': ['touch', '<(PRODUCT_DIR)/ran']}]},
   ]}