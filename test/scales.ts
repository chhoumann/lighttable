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

  // GC runs on this thread too. Take the cheapest of three samples at each
  // size so two pauses on the same size need not dominate a fast scan.
  const baseline = Math.min(cost(small), cost(small), cost(small))
  let growth = Infinity
  // Another large sample can only lower the growth, so one under the limit settles it.
  for (let samples = 0; samples < 3 && growth >= limit; samples++) growth = Math.min(growth, cost(large) / baseline)
  assert.ok(growth < limit, `${name}: 10x input cost ${growth.toFixed(1)}x CPU`)
}
