/*
  One argument parser for every command. A command declares its positionals
  and flags; the parser rejects anything else, so a typo fails instead of
  being ignored.
*/

export interface FlagSpec {
  name: string
  /** The placeholder shown in usage, e.g. "<slug>". A flag without one is a switch. */
  value?: string
  help: string
  /** May be given more than once; read every value with `all`. */
  repeat?: boolean
}

export interface ParsedArgs {
  positionals: string[]
  /** Everything after `--`, for a command that takes one. */
  rest: string[]
  /** A flag's value, or undefined when it was not given. */
  get(name: string): string | undefined
  /** Every value of a repeatable flag, in the order given. */
  all(name: string): string[]
  has(name: string): boolean
}

export interface Command {
  name: string
  /** One line for the command list. */
  summary: string
  /** More for the command's own --help. */
  details?: string
  /** An optional positional may only follow required ones; a command reads its own default. */
  positionals: { name: string; help: string; optional?: boolean }[]
  flags: FlagSpec[]
  /** What follows `--`, e.g. a command to run. A command without it rejects `--`; the command checks whether it needs one. */
  rest?: { name: string; help: string }
  run(args: ParsedArgs): Promise<number>
}

/** A mistake in how the command was called. The CLI prints it with a pointer to --help and exits 2. */
export class UsageError extends Error {}

export function parseArgs(command: Command, argv: string[]): ParsedArgs {
  const values = new Map<string, (string | true)[]>()
  const positionals: string[] = []
  let rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === "--") {
      if (!command.rest) throw new UsageError(`lighttable ${command.name} takes nothing after --.`)
      rest = argv.slice(i + 1)
      break
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg)
      continue
    }
    const eq = arg.indexOf("=")
    const name = arg.slice(2, eq === -1 ? undefined : eq)
    const spec = command.flags.find((flag) => flag.name === name)
    if (!spec) throw new UsageError(`Unknown flag --${name} for lighttable ${command.name}.`)
    if (values.has(name) && !spec.repeat) throw new UsageError(`--${name} is given twice.`)
    const given = values.get(name) ?? []
    values.set(name, given)
    if (!spec.value) {
      if (eq !== -1) throw new UsageError(`--${name} takes no value.`)
      given.push(true)
      continue
    }
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1)
    if (value === undefined || value === "" || (eq === -1 && value.startsWith("--"))) throw new UsageError(`--${name} needs a value: --${name} ${spec.value}.`)
    given.push(value)
  }
  if (positionals.length > command.positionals.length) {
    throw new UsageError(`Unexpected argument "${positionals[command.positionals.length]}" for lighttable ${command.name}.`)
  }
  const missing = command.positionals[positionals.length]
  if (missing && !missing.optional) throw new UsageError(`lighttable ${command.name} needs <${missing.name}>.`)
  const strings = (name: string) => (values.get(name) ?? []).filter((value): value is string => typeof value === "string")
  return {
    positionals,
    rest,
    get: (name) => strings(name)[0],
    all: strings,
    has: (name) => values.has(name),
  }
}

/** A --port value: a whole number a TCP socket can bind. */
export function portArg(args: ParsedArgs): number | undefined {
  const value = args.get("port")
  if (value === undefined) return undefined
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError(`--port must be a whole number from 1 to 65535, not "${value}".`)
  return port
}

export function usage(command: Command): string {
  const positionals = command.positionals.map((positional) => (positional.optional ? ` [<${positional.name}>]` : ` <${positional.name}>`)).join("")
  const flags = command.flags.map((flag) => ` [--${flag.name}${flag.value ? ` ${flag.value}` : ""}]${flag.repeat ? "..." : ""}`).join("") + (command.rest ? ` -- <${command.rest.name}...>` : "")
  const width = Math.max(
    0,
    ...command.positionals.map((p) => p.name.length + 2),
    ...command.flags.map((f) => f.name.length + 3 + (f.value ? f.value.length + 1 : 0)),
    command.rest ? command.rest.name.length + 5 : 0,
  )
  const rows = [
    ...command.positionals.map((positional) => `  ${`<${positional.name}>`.padEnd(width)}  ${positional.help}`),
    ...command.flags.map((flag) => `  ${`--${flag.name}${flag.value ? ` ${flag.value}` : ""}`.padEnd(width)}  ${flag.help}`),
    ...(command.rest ? [`  ${`<${command.rest.name}...>`.padEnd(width)}  ${command.rest.help}`] : []),
  ]
  return [`Usage: lighttable ${command.name}${positionals}${flags}`, "", command.summary, ...(command.details ? [command.details] : []), ...(rows.length ? ["", ...rows] : [])].join("\n")
}
