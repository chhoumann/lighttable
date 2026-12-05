const number = new Intl.NumberFormat("en")

/** A count and its noun, singular for one: "1 file", "3 files", "1,204 files". The shell and the CLI write every count through it. */
export function countOf(count: number, noun: string, plural = `${noun}s`): string {
  return `${number.format(count)} ${count === 1 ? noun : plural}`
}
