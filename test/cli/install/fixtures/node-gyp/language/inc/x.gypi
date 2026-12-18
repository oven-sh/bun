{
    'variables': {'from_include%': 'inc', 'list': ['L1', 'L 2'], 'some_dir': 'sub/'},
    'target_defaults': {'include_dirs': ['here', '../up/', '/abs', '<(DEPTH)/depth'], 'defines': ['INCLUDED', 'SECOND'], 'my_file': 'f.txt', 'cflags_c': ['-DREPLACED'], 'ldflags': ['-Wl,-z,relro']},
  }