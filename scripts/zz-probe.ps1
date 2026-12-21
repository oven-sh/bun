git --version
$env:NUMBER_OF_PROCESSORS
$n = 0
foreach ($workers in 1, 0, 8, 16, 1, 0) {
  $n++
  $env:GIT_CONFIG_VALUE_0 = "$workers"
  $took = Measure-Command { git worktree add --detach "C:\probe-$n" HEAD 2>&1 | Out-Null }
  "workers ${workers}: $([math]::Round($took.TotalSeconds, 1)) s"
}
exit 1
