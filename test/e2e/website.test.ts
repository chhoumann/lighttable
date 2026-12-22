import assert from "node:assert/strict"
import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, Tab, waitFor } from "../../src/cli/cdp.ts"
import { ROOT, tempDir } from "../helpers.ts"
import { stop } from "./map-browser.ts"

test("the built website shows the packaged version and opens the demo hub and PR 42", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website")
  const chrome = startChrome(profile)
  t.after(() => stop(chrome))
  for (const flag of ["--use-mock-keychain", "--mute-audio", "--password-store=basic"]) {
    assert.ok(chrome.spawnargs.includes(flag), `disposable Chrome missing ${flag}`)
  }
  const [port, endpoint] = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n"), { what: "Chrome DevTools" })
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${endpoint}`)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)
  // The tab disposes the browser context it made before the hooks above close CDP and Chrome.
  try {
    const { version } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"))
    for (const mobile of [false, true]) {
      const id = mobile ? "mobile" : "desktop"
      await tab.configure({ id, mobile, width: mobile ? 390 : 1440, height: mobile ? 844 : 900, scheme: mobile ? "dark" : "light" })
      tab.loaded = false
      await tab.send("Page.navigate", { url: base })
      await waitFor(async () => tab.loaded, { what: "landing page" })
      await tab.evaluate(async () => {
        await document.fonts.ready
        await Promise.all([...document.images].map((image) => {
          image.loading = "eager"
          return image.decode()
        }))
      })
      if (process.env.LIGHTTABLE_QA_OUT) {
        mkdirSync(process.env.LIGHTTABLE_QA_OUT, { recursive: true })
        await tab.screenshot(path.join(process.env.LIGHTTABLE_QA_OUT, `website-${id}.png`), { fullPage: true })
      }
      assert.equal(await tab.evaluate(() => document.querySelector(".version")?.textContent), `v${version}`)
      assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} landing page overflows`)
      const [hub, review] = await tab.evaluate(() => ["a.nav-link", "a[data-tab-link]"].map((selector) => document.querySelector<HTMLAnchorElement>(selector)!.href))
      assert.equal(hub, `${base}demo/`)
      assert.equal(review, `${hub}#/r/acme-ledger-pr42/`)
      await tab.load(hub)
      assert.ok(await tab.evaluate(() => Boolean(document.querySelector("[data-review-hub]"))))
      await tab.load(review)
      assert.ok(await tab.evaluate(() => Boolean(document.querySelector('[data-question="signing-key-default"]') && document.querySelector('[data-decision="mirror-entry"]'))))
      assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])
    }
  } finally {
    await tab.close()
  }
})

test("landing page hero showcase renders real mobile demo captures across themes and preserves desktop layout", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website-hero")
  const chrome = startChrome(profile)
  t.after(() => stop(chrome))
  const [port, endpoint] = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n"), { what: "Chrome DevTools" })
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${endpoint}`)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)

  const load = async (width: number, height: number, mobile: boolean, scheme: "light" | "dark") => {
    await tab.configure({ id: `${width}x${height}-${scheme}`, mobile, width, height, scheme })
    tab.loaded = false
    await tab.send("Page.navigate", { url: base })
    await waitFor(async () => tab.loaded, { what: `landing page ${width}x${height}` })
    await tab.evaluate(async () => {
      try { localStorage.removeItem("lighttable:theme") } catch {}
      delete document.documentElement.dataset.theme
      await document.fonts.ready
      await Promise.all([...document.images].map((image) => {
        image.loading = "eager"
        return image.decode().catch(() => {})
      }))
    })
  }

  try {
    const mobileViewports = [
      { width: 375, height: 812, scheme: "light" as const },
      { width: 390, height: 844, scheme: "dark" as const },
      { width: 430, height: 932, scheme: "light" as const },
    ]

    for (const vp of mobileViewports) {
      await load(vp.width, vp.height, true, vp.scheme)

      const layout = await tab.evaluate((expectedScheme) => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth
        const mockCount = document.querySelectorAll(".mobile-demo, [data-mobile-demo]").length
        const tabsRect = document.querySelector("[data-tabs]")!.getBoundingClientRect()
        const stageRect = document.querySelector(".frame-stage")!.getBoundingClientRect()
        const activePanel = document.querySelector("[data-panel][data-active]")!
        const visiblePic = [...activePanel.querySelectorAll("picture")].find((pic) => getComputedStyle(pic).display !== "none")
        const visibleImg = visiblePic?.querySelector<HTMLImageElement>("img") ?? null
        const controls = [...document.querySelectorAll<HTMLElement>(
          ".nav-link, .brand, .button, .copy, [role='tab'], .step-btn, [data-tab-link], .footer-links a",
        )].map((el) => {
          const r = el.getBoundingClientRect()
          return {
            label: (el.getAttribute("aria-label") || el.textContent || "").trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
          }
        })
        return {
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          overflow,
          mockCount,
          tabsAboveStage: tabsRect.bottom <= stageRect.top + 2,
          tabsTop: Math.round(tabsRect.top),
          stageRect: { x: Math.round(stageRect.x), w: Math.round(stageRect.width), h: Math.round(stageRect.height) },
          shotClass: visiblePic?.className ?? null,
          shotSrc: visibleImg?.currentSrc ?? "",
          shotComplete: Boolean(visibleImg?.complete),
          shotNaturalWidth: visibleImg?.naturalWidth ?? 0,
          shotNaturalHeight: visibleImg?.naturalHeight ?? 0,
          expectedScheme,
          undersizedControls: controls.filter((c) => c.h < 44 || c.w < 44),
        }
      }, vp.scheme)

      assert.equal(layout.overflow, false, `${vp.width}x${vp.height} overflows horizontally (${layout.scrollWidth} > ${layout.innerWidth})`)
      assert.equal(layout.mockCount, 0, `${vp.width}x${vp.height} must not render contrived mobile mock cards`)
      assert.equal(layout.shotClass, `shot-${vp.scheme}`, `${vp.width}x${vp.height} should show ${vp.scheme} picture`)
      assert.match(layout.shotSrc, new RegExp(`brief-mobile-${vp.scheme}\\.webp$`), `${vp.width}x${vp.height} should load real mobile capture`)
      assert.equal(layout.shotComplete, true, `${vp.width}x${vp.height} mobile shot should finish loading`)
      assert.equal(layout.shotNaturalWidth, 780, `${vp.width}x${vp.height} mobile shot naturalWidth should be 780`)
      assert.equal(layout.shotNaturalHeight, 1200, `${vp.width}x${vp.height} mobile shot naturalHeight should be 1200`)
      assert.equal(layout.tabsAboveStage, true, `${vp.width}x${vp.height} should place interactive tabs above the showcase frame`)
      assert.ok(layout.tabsTop < vp.height, `${vp.width}x${vp.height} tabs should appear above the fold (${layout.tabsTop} >= ${vp.height})`)
      assert.deepEqual(layout.undersizedControls, [], `${vp.width}x${vp.height} mobile controls below 44x44px tap target`)

      // Manual theme toggle switches the mobile hero capture between light and dark shots cleanly.
      if (vp.width === 390) {
        const toggledScheme = vp.scheme === "dark" ? "light" : "dark"
        await tab.click("[data-theme-toggle]")
        await tab.evaluate(async () => {
          const active = document.querySelector("[data-panel][data-active]")!
          const img = [...active.querySelectorAll("picture")]
            .find((pic) => getComputedStyle(pic).display !== "none")
            ?.querySelector<HTMLImageElement>("img")
          if (img) {
            img.loading = "eager"
            await img.decode().catch(() => {})
          }
        })
        const toggled = await tab.evaluate(() => {
          const active = document.querySelector("[data-panel][data-active]")!
          const pic = [...active.querySelectorAll("picture")].find((candidate) => getComputedStyle(candidate).display !== "none")
          const img = pic?.querySelector<HTMLImageElement>("img")
          return { theme: document.documentElement.dataset.theme, src: img?.currentSrc ?? "", naturalWidth: img?.naturalWidth ?? 0 }
        })
        assert.equal(toggled.theme, toggledScheme, "theme toggle should update data-theme")
        assert.match(toggled.src, new RegExp(`brief-mobile-${toggledScheme}\\.webp$`), "theme toggle should swap mobile shot")
        assert.equal(toggled.naturalWidth, 780, "toggled mobile shot should be loaded")
        await tab.click("[data-theme-toggle]")
      }

      // Step through all 6 mobile showcase views via the stepper and verify real mobile shots load with zero height jump.
      const expectedTabs = ["brief", "codepath", "nodediff", "decisions", "proof", "map"]
      const heights = new Set<number>()
      for (let i = 0; i < expectedTabs.length; i++) {
        const expected = expectedTabs[i]!
        const state = await tab.evaluate(async (tabId) => {
          const activePanel = document.querySelector<HTMLElement>("[data-panel][data-active]")
          const activeCaption = document.querySelector<HTMLElement>("[data-caption][data-active]")
          const activeTab = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          const stepCount = document.querySelector("[data-step-count]")?.textContent?.trim()
          const demoLink = document.querySelector<HTMLAnchorElement>("[data-tab-link]")?.getAttribute("href")
          const stageH = Math.round(document.querySelector(".frame-stage")!.getBoundingClientRect().height)
          const visiblePic = [...(activePanel?.querySelectorAll("picture") ?? [])].find((pic) => getComputedStyle(pic).display !== "none")
          const img = visiblePic?.querySelector<HTMLImageElement>("img")
          if (img) {
            img.loading = "eager"
            await img.decode().catch(() => {})
          }
          return {
            panel: activePanel?.dataset.panel,
            caption: activeCaption?.dataset.caption,
            tab: activeTab?.dataset.tab,
            stepCount,
            demoLink,
            stageH,
            shotSrc: img?.currentSrc ?? "",
            shotComplete: Boolean(img?.complete),
            shotNaturalWidth: img?.naturalWidth ?? 0,
            expectedId: tabId,
          }
        }, expected)

        assert.equal(state.panel, expected, `${vp.width}x${vp.height} expected active panel ${expected}`)
        assert.equal(state.caption, expected, `${vp.width}x${vp.height} expected active caption ${expected}`)
        assert.equal(state.tab, expected, `${vp.width}x${vp.height} expected selected tab ${expected}`)
        assert.equal(state.stepCount, `0${i + 1} / 06`)
        assert.equal(
          state.demoLink,
          expected === "map" ? "./demo/#/r/acme-ledger-pr57/architecture" : "./demo/#/r/acme-ledger-pr42/",
        )
        assert.match(state.shotSrc, new RegExp(`${expected}-mobile-${vp.scheme}\\.webp$`), `${vp.width}x${vp.height} tab ${expected} should show real mobile shot`)
        assert.equal(state.shotComplete, true, `${vp.width}x${vp.height} tab ${expected} shot should be complete`)
        assert.equal(state.shotNaturalWidth, 780, `${vp.width}x${vp.height} tab ${expected} shot should be 780px wide`)
        heights.add(state.stageH)

        if (i < expectedTabs.length - 1) {
          await tab.click("[data-step-next]")
          await tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
        }
      }
      assert.equal(heights.size, 1, `${vp.width}x${vp.height} showcase stage height jumped across tabs: ${[...heights].join(", ")}`)
      assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])
    }

    // Desktop 1440x900 baseline regression check: desktop screenshot contact sheet remains intact.
    await load(1440, 900, false, "light")
    const desktop = await tab.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth
      const stageRect = document.querySelector(".frame-stage")!.getBoundingClientRect()
      const tabsRect = document.querySelector("[data-tabs]")!.getBoundingClientRect()
      const activePanel = document.querySelector("[data-panel][data-active]")!
      const desktopImg = activePanel.querySelector<HTMLImageElement>("picture.shot-light img")!
      const stepper = document.querySelector<HTMLElement>(".sheet-stepper")!
      return {
        overflow,
        stageAboveTabs: stageRect.bottom <= tabsRect.top,
        stageWidth: Math.round(stageRect.width),
        desktopImgVisible: getComputedStyle(desktopImg.closest("picture")!).display !== "none" && desktopImg.naturalWidth === 2720,
        desktopSrc: desktopImg.currentSrc,
        stepperDisplay: getComputedStyle(stepper).display,
      }
    })
    assert.equal(desktop.overflow, false, "desktop 1440x900 overflows horizontally")
    assert.equal(desktop.stageAboveTabs, true, "desktop contact sheet frame should sit above tabs")
    assert.ok(desktop.stageWidth >= 960, `desktop contact sheet width shrank (${desktop.stageWidth}px)`)
    assert.equal(desktop.desktopImgVisible, true, "desktop 1440x900 should render full 2720px lighttable screenshot")
    assert.match(desktop.desktopSrc, /brief-light\.webp$/, "desktop 1440x900 should load desktop screenshot")
    assert.equal(desktop.stepperDisplay, "none", "desktop 1440x900 should hide mobile stepper")
    await tab.click('[data-tab="map"]')
    await tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    assert.equal(
      await tab.evaluate(() => document.querySelector<HTMLElement>("[data-panel][data-active]")?.dataset.panel),
      "map",
      "desktop tab click should activate map panel",
    )
    assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])
  } finally {
    await tab.close()
  }
})

test("real /demo/ app renders mobile-polished views without overflow and keeps real System Map SVG arrows", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const demoBase = `${site.resolvedUrls!.local[0]!}demo/`
  const profile = tempDir("website-demo-mobile")
  const chrome = startChrome(profile)
  t.after(() => stop(chrome))
  const [port, endpoint] = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n"), { what: "Chrome DevTools" })
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${endpoint}`)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)

  try {
    const viewports = [
      { id: "375x812", width: 375, height: 812, mobile: true, scheme: "light" as const },
      { id: "390x844", width: 390, height: 844, mobile: true, scheme: "dark" as const },
      { id: "430x932", width: 430, height: 932, mobile: true, scheme: "light" as const },
      { id: "1440x900", width: 1440, height: 900, mobile: false, scheme: "light" as const },
    ]

    for (const vp of viewports) {
      await tab.configure(vp)
      // 1. PR #42 Brief, Codepath, NodeDiff, Decisions, Proof
      await tab.load(`${demoBase}#/r/acme-ledger-pr42`)
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${vp.id} PR #42 brief overflows`)

      if (vp.width === 390) {
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]'))), { what: "Pele diagram tx" })
        // Open NodeDiff
        await tab.click('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]')
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-node-diff="tx"]'))), { what: "NodeDiff" })
        assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${vp.id} NodeDiff overflows`)
        // Pick a decision option
        await tab.click('[data-decision-options="inline-webhook"] [data-option-pick="inline-with-fix"]')
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-dock]"))), { what: "FeedbackDock" })
        assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${vp.id} Decisions overflows`)
        // Open Proof evidence sheet
        await tab.click('[data-question="signing-key-default"] [data-proof-chip]')
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source] summary"))), { what: "Proof sheet" })
        assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${vp.id} Proof drawer overflows`)
      }

      // 2. PR #57 System Map: zero overflow, real SVG edges + arrowhead markers visible, legible zoom on mobile
      await tab.load(`${demoBase}#/r/acme-ledger-pr57/architecture`)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector(".lt-canvas [data-canvas-node]"))), { what: "System Map nodes" })
      const mapState = await tab.evaluate(() => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth
        const svg = document.querySelector(".lt-canvas svg.lt-edges")
        const visibleEdges = svg
          ? [...svg.querySelectorAll<SVGPathElement>("path.lt-edge")].filter((p) => {
              const r = p.getBoundingClientRect()
              return (r.width > 0 || r.height > 0) && Boolean(p.getAttribute("marker-end"))
            }).length
          : 0
        const markers = svg ? svg.querySelectorAll("marker").length : 0
        const world = document.querySelector(".lt-canvas-world")
        const zoom = world ? new DOMMatrix(getComputedStyle(world).transform).a : 0
        return { overflow, visibleEdges, markers, zoom }
      })
      assert.equal(mapState.overflow, false, `${vp.id} PR #57 System Map overflows horizontally`)
      assert.ok(mapState.visibleEdges >= 8, `${vp.id} System Map must render real visible SVG arrow edges (got ${mapState.visibleEdges})`)
      assert.ok(mapState.markers >= 4, `${vp.id} System Map must define real SVG arrowhead markers (got ${mapState.markers})`)
      if (vp.mobile) {
        assert.ok(mapState.zoom >= 0.7, `${vp.id} mobile System Map should render at legible zoom >= 0.7 (got ${mapState.zoom})`)
      }
      assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])
    }
  } finally {
    await tab.close()
  }
})
