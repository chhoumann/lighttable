import assert from "node:assert/strict"
import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, Tab, waitFor } from "../../src/cli/cdp.ts"
import { ROOT, tempDir } from "../helpers.ts"

test("the built website shows the packaged version and opens the demo hub and PR 42", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website")
  const chrome = startChrome(profile)
  t.after(() => { chrome.kill() })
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

test("landing page hero showcase renders mobile-native views without compression and preserves desktop layout", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website-hero")
  const chrome = startChrome(profile)
  t.after(() => { chrome.kill() })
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

      const layout = await tab.evaluate(() => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth
        const tabsRect = document.querySelector("[data-tabs]")!.getBoundingClientRect()
        const stageRect = document.querySelector(".frame-stage")!.getBoundingClientRect()
        const activePanel = document.querySelector("[data-panel][data-active]")!
        const desktopPicDisplay = getComputedStyle(activePanel.querySelector("picture.shot-light")!).display
        const mobileDemo = activePanel.querySelector<HTMLElement>(".mobile-demo")
        const mobileRect = mobileDemo?.getBoundingClientRect() ?? null
        const bodyCopy = activePanel.querySelector<HTMLElement>(".md-kv p")
        const bodyFontSize = bodyCopy ? parseFloat(getComputedStyle(bodyCopy).fontSize) : 0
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
          tabsAboveStage: tabsRect.bottom <= stageRect.top + 2,
          tabsTop: Math.round(tabsRect.top),
          stageRect: { x: Math.round(stageRect.x), w: Math.round(stageRect.width), h: Math.round(stageRect.height) },
          desktopPicDisplay,
          mobileVisible: Boolean(mobileDemo && getComputedStyle(mobileDemo).display !== "none" && mobileRect && mobileRect.width > 0),
          bodyFontSize,
          undersizedControls: controls.filter((c) => c.h < 44 || c.w < 44),
        }
      })

      assert.equal(layout.overflow, false, `${vp.width}x${vp.height} overflows horizontally (${layout.scrollWidth} > ${layout.innerWidth})`)
      assert.equal(layout.desktopPicDisplay, "none", `${vp.width}x${vp.height} should hide compressed desktop screenshot picture`)
      assert.equal(layout.mobileVisible, true, `${vp.width}x${vp.height} should render mobile-native showcase card`)
      assert.equal(layout.tabsAboveStage, true, `${vp.width}x${vp.height} should place interactive tabs above the showcase card`)
      assert.ok(layout.tabsTop < vp.height, `${vp.width}x${vp.height} tabs should appear above the fold (${layout.tabsTop} >= ${vp.height})`)
      assert.ok(layout.bodyFontSize >= 13.5, `${vp.width}x${vp.height} mobile showcase copy must be legible (${layout.bodyFontSize}px)`)
      assert.deepEqual(layout.undersizedControls, [], `${vp.width}x${vp.height} mobile controls below 44x44px tap target`)

      // Step through all 6 mobile showcase views via the stepper and verify zero height jump or code clipping.
      const expectedTabs = ["brief", "codepath", "nodediff", "decisions", "proof", "map"]
      const heights = new Set<number>()
      for (let i = 0; i < expectedTabs.length; i++) {
        const expected = expectedTabs[i]!
        const state = await tab.evaluate((tabId) => {
          const activePanel = document.querySelector<HTMLElement>("[data-panel][data-active]")
          const activeCaption = document.querySelector<HTMLElement>("[data-caption][data-active]")
          const activeTab = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          const stepCount = document.querySelector("[data-step-count]")?.textContent?.trim()
          const demoLink = document.querySelector<HTMLAnchorElement>("[data-tab-link]")?.getAttribute("href")
          const stageH = Math.round(document.querySelector(".frame-stage")!.getBoundingClientRect().height)
          const overflowingCode = [...(activePanel?.querySelectorAll(".md-diff, .md-pre") ?? [])]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => `${el.className} (${el.scrollWidth}>${el.clientWidth})`)
          return {
            panel: activePanel?.dataset.panel,
            caption: activeCaption?.dataset.caption,
            tab: activeTab?.dataset.tab,
            stepCount,
            demoLink,
            stageH,
            overflowingCode,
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
        assert.deepEqual(state.overflowingCode, [], `${vp.width}x${vp.height} tab ${expected} clips code horizontally`)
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
      const mobileDemo = activePanel.querySelector<HTMLElement>(".mobile-demo")!
      const stepper = document.querySelector<HTMLElement>(".sheet-stepper")!
      return {
        overflow,
        stageAboveTabs: stageRect.bottom <= tabsRect.top,
        stageWidth: Math.round(stageRect.width),
        desktopImgVisible: getComputedStyle(desktopImg.closest("picture")!).display !== "none" && desktopImg.naturalWidth === 2720,
        mobileDemoDisplay: getComputedStyle(mobileDemo).display,
        stepperDisplay: getComputedStyle(stepper).display,
      }
    })
    assert.equal(desktop.overflow, false, "desktop 1440x900 overflows horizontally")
    assert.equal(desktop.stageAboveTabs, true, "desktop contact sheet frame should sit above tabs")
    assert.ok(desktop.stageWidth >= 960, `desktop contact sheet width shrank (${desktop.stageWidth}px)`)
    assert.equal(desktop.desktopImgVisible, true, "desktop 1440x900 should render full 2720px lighttable screenshot")
    assert.equal(desktop.mobileDemoDisplay, "none", "desktop 1440x900 should hide mobile-native card")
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
