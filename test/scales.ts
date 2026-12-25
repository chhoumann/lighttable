import assert from "node:assert/strict"

/** With 10x input, 30x CPU is roughly halfway between linear (10x) and quadratic (100x) on a log scale. */
export function scales<Input>(name: string, run: (input: Input) => unknown, small: Input, large: Input) {
  const limit = 30
  // Thread CPU excludes time waiting on other jobs. Batch fast scans over at
  // least five 1 ms ticks on Linux to keep the rounding error below one fifth.
  function cost(input: Input) {
    const start = process.threadCpuUsage()
    let calls = 0
    let cpu = 0
    do {
      run(input)
      calls++
      const { user, system } = process.threadCpuUsage(start)
      cpu = user + system
    } while (cpu < 5000)
    return cpu / calls
  }

  function growth() {
    const one = cost(small)
    return cost(large) / one
  }

  // The median tolerates one compilation or GC spike. Two passing pairs already settle it.
  const first = growth()
  const second = growth()
  if (first < limit && second < limit) return
  const median = [first, second, growth()].sort((a, b) => a - b)[1]!
  assert.ok(median < limit, `${name}: 10x input cost ${median.toFixed(1)}x CPU`)
}
