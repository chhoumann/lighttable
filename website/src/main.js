const root = document.documentElement
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)")

function currentTheme() {
  const explicit = root.dataset.theme
  if (explicit === "light" || explicit === "dark") return explicit
  return darkQuery.matches ? "dark" : "light"
}

function setupThemeToggle() {
  const button = document.querySelector("[data-theme-toggle]")
  const label = () => {
    button.setAttribute("aria-label", currentTheme() === "dark" ? "Switch to light theme" : "Switch to dark theme")
  }
  label()
  darkQuery.addEventListener("change", label)
  button.addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark"
    root.dataset.theme = next
    try {
      localStorage.setItem("lighttable:theme", next)
    } catch {}
    label()
  })
}

function setupCopyButtons() {
  const status = document.querySelector("[data-status]")
  for (const button of document.querySelectorAll("[data-copy]")) {
    let timer = 0
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy)
      } catch {
        status.textContent = "Copy failed"
        return
      }
      button.dataset.copied = ""
      status.textContent = "Copied to clipboard"
      clearTimeout(timer)
      timer = setTimeout(() => {
        delete button.dataset.copied
        status.textContent = ""
      }, 1600)
    })
  }
}

function setupSheet() {
  const tablist = document.querySelector("[data-tabs]")
  const tabs = [...tablist.querySelectorAll('[role="tab"]')]
  const indicator = tablist.querySelector(".tab-indicator")
  const link = document.querySelector("[data-tab-link]")
  const panels = [...document.querySelectorAll("[data-panel]")]
  const captions = [...document.querySelectorAll("[data-caption]")]
  let selected = tabs[0]

  const place = () => {
    const pad = parseFloat(getComputedStyle(selected).paddingLeft)
    indicator.style.setProperty("--x", `${selected.offsetLeft + pad}px`)
    indicator.style.setProperty("--w", String(selected.offsetWidth - 2 * pad))
  }

  // Pages stack in one grid cell. The other pages stay hidden, so their lazy images load only once a
  // reader shows interest in the sheet; a switch then waits for its image, so the frame never goes blank.
  const revealPanels = () => {
    for (const panel of panels) panel.hidden = false
  }

  const select = async (tab, focus) => {
    selected = tab
    const id = tab.dataset.tab
    for (const other of tabs) {
      other.setAttribute("aria-selected", String(other === tab))
      other.tabIndex = other === tab ? 0 : -1
    }
    link.href = tab.dataset.href
    if (focus) tab.focus()
    place()
    revealPanels()
    const panel = panels.find((candidate) => candidate.dataset.panel === id)
    const shot = [...panel.querySelectorAll("img")].find((img) => getComputedStyle(img.closest("picture") ?? img).display !== "none")
    await shot.decode().catch(() => {})
    if (selected !== tab) return
    for (const other of panels) other.toggleAttribute("data-active", other === panel)
    for (const caption of captions) caption.toggleAttribute("data-active", caption.dataset.caption === id)
  }

  tablist.addEventListener("click", (event) => {
    const tab = event.target.closest('[role="tab"]')
    if (tab) select(tab, false)
  })

  tablist.addEventListener("keydown", (event) => {
    const index = tabs.indexOf(document.activeElement)
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (index === -1 || next === undefined) return
    event.preventDefault()
    select(tabs[(next + tabs.length) % tabs.length], true)
  })

  place()
  indicator.getBoundingClientRect()
  tablist.dataset.ready = ""

  const observer = new ResizeObserver(place)
  observer.observe(tablist)
  for (const tab of tabs) observer.observe(tab)

  const sheet = tablist.closest(".sheet")
  sheet.addEventListener("pointerenter", revealPanels, { once: true })
  sheet.addEventListener("focusin", revealPanels, { once: true })
}

setupThemeToggle()
setupCopyButtons()
setupSheet()
