import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import path from "node:path"

const STOP_MS = 3000

export function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if (process.platform === "win32") return path.join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe")
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((file) => existsSync(file)) ?? "/usr/bin/google-chrome"
}

/** Test profiles must stay silent and independent of the host keychain, even with an empty HOME. */
export function startChrome(profile: string, binary = chromePath()) {
  const chrome = spawn(binary, [
    "--headless=new",
    // Concurrent viewport windows overlap. Keep their compositors painting
    // even when a sibling window completely covers them.
    "--disable-backgrounding-occluded-windows",
    // Nothing here goes back in history, and the cache keeps a renderer process alive for each page a tab has left.
    "--disable-back-forward-cache",
    "--mute-audio",
    "--use-mock-keychain",
    "--password-store=basic",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "--force-color-profile=srgb",
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] })
  // Chrome's startup helpers inherit stderr. Drain it and use EOF to know when they have gone.
  chrome.stderr.resume()
  return chrome
}

/** Wait for exit before removing the profile, even when Chrome needs a hard stop. */
export async function stopProcess(child: ChildProcess | null) {
  // A failed spawn has no pid, and a process that died by signal has no exit code.
  if (!child?.pid) return
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((resolve) => child.once("exit", resolve))
    child.kill("SIGTERM")
    const force = setTimeout(() => child.kill("SIGKILL"), STOP_MS)
    await exited
    clearTimeout(force)
  }
  // A zygote can still create the profile after Chrome exits. A stuck helper
  // can also hold the pipe forever, so close our end after the same grace period.
  const { stderr } = child
  if (stderr && !stderr.closed) {
    const force = setTimeout(() => stderr.destroy(), STOP_MS)
    await once(stderr, "close").finally(() => clearTimeout(force))
  }
}
