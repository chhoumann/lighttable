const THEME_KEY = "lighttable:theme"

const INSTALL_COMMANDS = {
  npm: "npm i @chhoumann/lighttable",
  skill: "npx skills add chhoumann/lighttable --skill lighttable",
}

function currentTheme() {
  const explicit = document.documentElement.dataset.theme
  if (explicit === "light" || explicit === "dark") return explicit
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {}
  const btn = document.querySelector("[data-theme-toggle]")
  if (btn) {
    btn.setAttribute("aria-pressed", String(theme === "dark"))
    btn.setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme")
  }
}

function setupThemeToggle() {
  const btn = document.querySelector("[data-theme-toggle]")
  if (!btn) return
  const initial = currentTheme()
  btn.setAttribute("aria-pressed", String(initial === "dark"))
  btn.setAttribute("aria-label", initial === "dark" ? "Switch to light theme" : "Switch to dark theme")
  btn.addEventListener("click", () => {
    applyTheme(currentTheme() === "dark" ? "light" : "dark")
  })
}

function setupInstallBar() {
  const tabs = [...document.querySelectorAll("[data-install-tab]")]
  const cmdEl = document.querySelector("[data-install-command]")
  const copyBtn = document.querySelector("[data-copy-install]")
  const copyLabel = copyBtn?.querySelector("[data-copy-label]")
  if (!tabs.length || !cmdEl || !copyBtn) return

  let active = "npm"
  let timer = 0

  const select = (key) => {
    active = key
    for (const tab of tabs) {
      const selected = tab.dataset.installTab === key
      tab.setAttribute("aria-selected", String(selected))
      tab.tabIndex = selected ? 0 : -1
    }
    cmdEl.textContent = INSTALL_COMMANDS[key] || INSTALL_COMMANDS.npm
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => select(tab.dataset.installTab || "npm"))
  }

  copyBtn.addEventListener("click", async () => {
    const text = INSTALL_COMMANDS[active] || INSTALL_COMMANDS.npm
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const input = document.createElement("textarea")
      input.value = text
      input.setAttribute("readonly", "")
      input.style.position = "fixed"
      input.style.opacity = "0"
      document.body.appendChild(input)
      input.select()
      document.execCommand("copy")
      input.remove()
    }
    copyBtn.dataset.copied = "true"
    if (copyLabel) copyLabel.textContent = "Copied"
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      delete copyBtn.dataset.copied
      if (copyLabel) copyLabel.textContent = "Copy"
    }, 1800)
  })
}

function setupShowcase() {
  const tablist = document.querySelector("[data-showcase-tabs]")
  if (!tablist) return
  const tabs = [...tablist.querySelectorAll('[role="tab"]')]
  const panels = [...document.querySelectorAll("[data-showcase-panel]")]
  const openLink = document.querySelector("[data-showcase-open]")

  const activate = (id, moveFocus = false) => {
    for (const tab of tabs) {
      const selected = tab.dataset.showcaseTab === id
      tab.setAttribute("aria-selected", String(selected))
      tab.tabIndex = selected ? 0 : -1
      if (selected && moveFocus) tab.focus()
      if (selected && openLink && tab.dataset.demoHref) {
        openLink.setAttribute("href", tab.dataset.demoHref)
      }
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.showcasePanel !== id
    }
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => activate(tab.dataset.showcaseTab || "brief"))
    tab.addEventListener("keydown", (event) => {
      const index = tabs.indexOf(tab)
      if (index === -1) return
      let next = -1
      if (event.key === "ArrowRight") next = (index + 1) % tabs.length
      else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length
      else if (event.key === "Home") next = 0
      else if (event.key === "End") next = tabs.length - 1
      if (next === -1) return
      event.preventDefault()
      activate(tabs[next].dataset.showcaseTab || "brief", true)
    })
  }
}

setupThemeToggle()
setupInstallBar()
setupShowcase()
