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
  const tabsWrap = document.querySelector("[data-tabs-wrap]")
  const tabs = [...tablist.querySelectorAll('[role="tab"]')]
  const indicator = tablist.querySelector(".tab-indicator")
  const link = document.querySelector("[data-tab-link]")
  const prevButton = document.querySelector("[data-step-prev]")
  const nextButton = document.querySelector("[data-step-next]")
  const stepCount = document.querySelector("[data-step-count]")
  const panels = [...document.querySelectorAll("[data-panel]")]
  const captions = [...document.querySelectorAll("[data-caption]")]
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  let selected = tabs[0]

  const place = () => {
    const cs = getComputedStyle(selected)
    const padLeft = parseFloat(cs.paddingLeft)
    const padRight = parseFloat(cs.paddingRight)
    indicator.style.setProperty("--x", `${selected.offsetLeft + padLeft}px`)
    indicator.style.setProperty("--w", String(selected.offsetWidth - padLeft - padRight))
  }

  const syncScrollFade = () => {
    if (!tabsWrap) return
    const atStart = tablist.scrollLeft <= 4
    const atEnd = tablist.scrollWidth - tablist.clientWidth - tablist.scrollLeft <= 4
    tabsWrap.toggleAttribute("data-scroll-left", !atStart)
    tabsWrap.toggleAttribute("data-scroll-end", atEnd)
  }

  const centerTab = (tab) => {
    if (tablist.scrollWidth <= tablist.clientWidth) return
    const target = Math.max(0, tab.offsetLeft - (tablist.clientWidth - tab.offsetWidth) / 2)
    tablist.scrollTo({ left: target, behavior: reducedMotion.matches ? "auto" : "smooth" })
  }

  // Pages stack in one grid cell. The other pages stay hidden, so their lazy images load only once a
  // reader shows interest in the sheet; a switch then waits for its image, so the frame never goes blank.
  const revealPanels = () => {
    for (const panel of panels) panel.hidden = false
  }

  const select = async (tab, focus) => {
    selected = tab
    const id = tab.dataset.tab
    const index = tabs.indexOf(tab)
    for (const other of tabs) {
      other.setAttribute("aria-selected", String(other === tab))
      other.tabIndex = other === tab ? 0 : -1
    }
    link.href = tab.dataset.href
    if (stepCount) stepCount.textContent = `${index + 1} of ${tabs.length}`
    if (focus) tab.focus()
    place()
    centerTab(tab)
    revealPanels()
    const panel = panels.find((candidate) => candidate.dataset.panel === id)
    const shot = [...panel.querySelectorAll("img")].find((img) => getComputedStyle(img.closest("picture") ?? img).display !== "none")
    if (shot) await shot.decode().catch(() => {})
    if (selected !== tab) return
    for (const other of panels) other.toggleAttribute("data-active", other === panel)
    for (const caption of captions) caption.toggleAttribute("data-active", caption.dataset.caption === id)
  }

  const stepBy = (delta) => {
    const index = tabs.indexOf(selected)
    select(tabs[(index + delta + tabs.length) % tabs.length], false)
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

  tablist.addEventListener("scroll", syncScrollFade, { passive: true })
  prevButton?.addEventListener("click", () => stepBy(-1))
  nextButton?.addEventListener("click", () => stepBy(1))

  place()
  syncScrollFade()
  indicator.getBoundingClientRect()
  tablist.dataset.ready = ""

  const observer = new ResizeObserver(() => {
    place()
    syncScrollFade()
  })
  observer.observe(tablist)
  for (const tab of tabs) observer.observe(tab)

  const sheet = tablist.closest(".sheet")
  sheet.addEventListener("pointerenter", revealPanels, { once: true })
  sheet.addEventListener("focusin", revealPanels, { once: true })
}

/** The loupe follows the pointer over the map, or the arrow keys when it has focus, and stays where it was left. */
function setupLoupe() {
  const stage = document.querySelector("[data-loupe-stage]")
  if (!stage) return
  const ring = stage.querySelector("[data-loupe-ring]")
  const at = { x: parseFloat(getComputedStyle(stage).getPropertyValue("--at-x")), y: parseFloat(getComputedStyle(stage).getPropertyValue("--at-y")) }
  const clamp = (value) => Math.min(100, Math.max(0, value))
  const place = (x, y) => {
    at.x = clamp(x)
    at.y = clamp(y)
    stage.style.setProperty("--at-x", `${at.x}%`)
    stage.style.setProperty("--at-y", `${at.y}%`)
    ring.setAttribute("aria-valuenow", String(Math.round(at.x)))
  }
  const follow = (event) => {
    const box = stage.getBoundingClientRect()
    place(((event.clientX - box.left) / box.width) * 100, ((event.clientY - box.top) / box.height) * 100)
  }
  stage.addEventListener("pointermove", follow)
  stage.addEventListener("pointerdown", follow)
  ring.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[event.key]
    if (!step) return
    event.preventDefault()
    place(at.x + step[0], at.y + step[1])
  })
}

/**
 * The mark in halftone at the foot of the page, whole. Dots sit on one grid
 * and grow with their depth. Inside the mark they are large enough to close
 * its edges from the top down, and smaller again where the loupe lies over the
 * sheet and lets the light through.
 */
function setupField() {
  const canvas = document.querySelector("[data-field]")
  if (!canvas) return
  const context = canvas.getContext("2d")
  const GRID = 9
  const draw = () => {
    const { clientWidth: width, clientHeight: height } = canvas
    const scale = window.devicePixelRatio || 1
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    context.scale(scale, scale)
    context.fillStyle = getComputedStyle(canvas).color
    // The mark's 16 units stand on the page's left line with a unit of room at the foot.
    const unit = height / 16
    const left = document.querySelector(".footer-row").getBoundingClientRect().left - unit
    const inMark = (x, y) => {
      const u = (x - left) / unit
      const v = y / unit
      const sheet = u >= 1 && u <= 9 && v >= 1 && v <= 13
      const loupe = (u - 10) ** 2 + (v - 10) ** 2 <= 25
      return sheet && loupe ? 0.52 : sheet || loupe ? 1 : 0
    }
    context.beginPath()
    for (let y = GRID / 2; y < height; y += GRID) {
      const depth = y / height
      for (let x = (width / 2) % GRID; x < width; x += GRID) {
        const mark = inMark(x, y)
        const radius = mark ? mark * (1.5 + 2.7 * depth ** 0.7) : 1.2 * depth ** 1.8
        if (radius < 0.12) continue
        context.moveTo(x + radius, y)
        context.arc(x, y, radius, 0, 2 * Math.PI)
      }
    }
    context.fill()
  }
  new ResizeObserver(draw).observe(canvas)
  new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ["data-theme"] })
  darkQuery.addEventListener("change", draw)
}

setupThemeToggle()
setupCopyButtons()
setupSheet()
setupLoupe()
setupField()
