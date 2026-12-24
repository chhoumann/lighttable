import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { before, test } from "node:test"
import { preview } from "vite"
import { startChrome, stopProcess } from "../../src/cli/chrome.ts"
import { Cdp, Tab, waitFor } from "../../src/cli/cdp.ts"
import { ROOT, run, tempDir } from "../helpers.ts"

before(() => {
  const built = run(process.execPath, [path.join(ROOT, "website", "build.mjs")])
  assert.equal(built.code, 0, built.output)
})

test("the built website shows the packaged version and opens its live review, its map and the demo", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website")
  const chrome = startChrome(profile)
  t.after(() => stopProcess(chrome))
  for (const flag of ["--use-mock-keychain", "--mute-audio", "--password-store=basic"]) {
    assert.ok(chrome.spawnargs.includes(flag), `disposable Chrome missing ${flag}`)
  }
  const cdp = await Cdp.connectToProfile(profile)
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
        // Beside the fixture sweep's folder, which qa.test.ts empties and may be filling right now.
        const out = `${process.env.LIGHTTABLE_QA_OUT}-website`
        mkdirSync(out, { recursive: true })
        await tab.screenshot(path.join(out, `${id}.png`), { fullPage: true })
      }
      assert.equal(await tab.evaluate(() => document.querySelector(".version")?.textContent), `v${version}`)
      assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} landing page overflows`)
      const [review, map, demo] = await tab.evaluate(() => ["a.button", '.nav-links a[href$="map/"]', 'main a[href$="demo/"]'].map((selector) => document.querySelector<HTMLAnchorElement>(selector)!.href))
      assert.deepEqual([review, map, demo], [`${base}review/`, `${base}map/`, `${base}demo/`])
      await tab.load(review!)
      assert.ok(await tab.evaluate(() => Boolean(document.querySelector('[data-decision="hide-implied"]') && document.querySelector('[data-question="large-maps"]'))))
      await tab.load(map!)
      // The published map is of the commit: no branch, no dirty worktree.
      assert.deepEqual(await tab.evaluate(() => [document.querySelector(".lt-rail-repo")?.textContent, document.querySelector(".rm-branch, .rm-dirty")]), ["lighttable", null])
      await tab.load(demo!)
      assert.ok(await tab.evaluate(() => Boolean(document.querySelector("[data-review-hub]"))))
      await tab.load(`${demo}#/r/acme-ledger-pr42/`)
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
  t.after(() => stopProcess(chrome))
  const cdp = await Cdp.connectToProfile(profile)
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

  /** Steps through all six mobile views in one theme: each shows its own real capture, and the stage never changes height. */
  const stepThrough = async (vp: { width: number; height: number; scheme: "light" | "dark" }) => {
    const expectedTabs = ["map", "brief", "codepath", "nodediff", "decisions", "proof"]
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
      assert.equal(state.stepCount, `${i + 1} of 6`)
      assert.equal(
        state.demoLink,
        expected === "map" ? "./map/" : expected === "nodediff" ? "./review/#/architecture" : "./review/",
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
  }

  try {
    // The narrowest phone is where a row overflows or a control shrinks first.
    const vp = { width: 375, height: 812, scheme: "light" as const }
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
    assert.equal(layout.shotClass?.split(" ")[0], `shot-${vp.scheme}`, `${vp.width}x${vp.height} should show ${vp.scheme} picture`)
    assert.match(layout.shotSrc, new RegExp(`map-mobile-${vp.scheme}\\.webp$`), `${vp.width}x${vp.height} should load real mobile capture`)
    assert.equal(layout.shotComplete, true, `${vp.width}x${vp.height} mobile shot should finish loading`)
    assert.equal(layout.shotNaturalWidth, 780, `${vp.width}x${vp.height} mobile shot naturalWidth should be 780`)
    assert.equal(layout.shotNaturalHeight, 1200, `${vp.width}x${vp.height} mobile shot naturalHeight should be 1200`)
    assert.equal(layout.tabsAboveStage, true, `${vp.width}x${vp.height} should place interactive tabs above the showcase frame`)
    assert.ok(layout.tabsTop < vp.height, `${vp.width}x${vp.height} tabs should appear above the fold (${layout.tabsTop} >= ${vp.height})`)
    assert.deepEqual(layout.undersizedControls, [], `${vp.width}x${vp.height} mobile controls below 44x44px tap target`)

    // Manual theme toggle switches the mobile hero capture between light and dark shots cleanly.
    const toggledScheme = "dark"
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
    assert.match(toggled.src, new RegExp(`map-mobile-${toggledScheme}\\.webp$`), "theme toggle should swap mobile shot")
    assert.equal(toggled.naturalWidth, 780, "toggled mobile shot should be loaded")
    await tab.click("[data-theme-toggle]")

    await stepThrough(vp)
    assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])

    // On a phone the before and the after are both there, whole and one over the other.
    await load(390, 844, true, "dark")
    assert.deepEqual(
      await tab.evaluate(() => {
        const shown = [...document.querySelectorAll<HTMLImageElement>(".sides img")].filter((image) => image.getClientRects().length)
        const [before, after] = shown.map((image) => image.getBoundingClientRect()) as [DOMRect, DOMRect]
        return [shown.map((image) => /close-(\w+)@2x(\.dark)?\.png$/.exec(image.currentSrc)?.slice(1).join("")), before.bottom < after.top, before.width === after.width && after.right <= innerWidth]
      }),
      [["before.dark", "after.dark"], true, true],
    )
    await stepThrough({ width: 390, height: 844, scheme: "dark" })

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
        tabsAboveStage: tabsRect.bottom <= stageRect.top && tabsRect.bottom <= innerHeight,
        stageWidth: Math.round(stageRect.width),
        desktopImgVisible: getComputedStyle(desktopImg.closest("picture")!).display !== "none" && desktopImg.naturalWidth === 2720,
        desktopSrc: desktopImg.currentSrc,
        stepperDisplay: getComputedStyle(stepper).display,
      }
    })
    assert.equal(desktop.overflow, false, "desktop 1440x900 overflows horizontally")
    assert.equal(desktop.tabsAboveStage, true, "the desktop tabs should sit over the frame, on the first screen")
    assert.ok(desktop.stageWidth >= 960, `desktop contact sheet width shrank (${desktop.stageWidth}px)`)
    assert.equal(desktop.desktopImgVisible, true, "desktop 1440x900 should render full 2720px lighttable screenshot")
    assert.match(desktop.desktopSrc, /map-light\.webp$/, "desktop 1440x900 should load desktop screenshot")
    assert.equal(desktop.stepperDisplay, "none", "desktop 1440x900 should hide mobile stepper")
    await tab.click('[data-tab="brief"]')
    await tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    assert.equal(
      await tab.evaluate(() => document.querySelector<HTMLElement>("[data-panel][data-active]")?.dataset.panel),
      "brief",
      "desktop tab click should activate the brief's panel",
    )
    assert.deepEqual(Object.values(tab.takeProblems()).flat(), [])
  } finally {
    await tab.close()
  }
})

test("the loupe follows the pointer and the arrow keys over two captures of one size, and its lens shows the lower one", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const profile = tempDir("website-loupe")
  const chrome = startChrome(profile)
  t.after(() => stopProcess(chrome))
  const cdp = await Cdp.connectToProfile(profile)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)
  try {
    await tab.configure({ id: "loupe", mobile: false, width: 1440, height: 900, scheme: "dark" })
    await tab.send("Page.navigate", { url: site.resolvedUrls!.local[0]! })
    await waitFor(async () => tab.loaded, { what: "landing page" })
    const shots = await tab.evaluate(async () => {
      const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((picture) => getComputedStyle(picture).display !== "none")!.querySelector("img")!
      const images = [visible(".loupe-base"), visible(".loupe-under")]
      for (const image of images) image.loading = "eager"
      await Promise.all(images.map((image) => image.decode()))
      document.querySelector("[data-loupe-stage]")!.scrollIntoView({ block: "center" })
      return images.map((image) => [image.currentSrc.split("/").pop(), image.naturalWidth, image.naturalHeight])
    })
    assert.deepEqual(shots.map(([name]) => name), ["map-dark.webp", "map-all-dark.webp"])
    assert.deepEqual(shots[0]!.slice(1), shots[1]!.slice(1), "the two captures differ in size, so the lens would show the wrong place")
    // The ring's center and the lens's hole, in px from the stage's corner.
    const lens = () =>
      tab.evaluate(() => {
        const stage = document.querySelector("[data-loupe-stage]")!.getBoundingClientRect()
        const ring = document.querySelector("[data-loupe-ring]")!.getBoundingClientRect()
        const [, x, y] = getComputedStyle(document.querySelector("[data-loupe-lens]")!).clipPath.match(/at ([\d.]+)% ([\d.]+)%/)!.map(Number)
        return { left: stage.left, top: stage.top, ring: [ring.left + ring.width / 2 - stage.left, ring.top + ring.height / 2 - stage.top].map(Math.round), hole: [(x! / 100) * stage.width, (y! / 100) * stage.height].map(Math.round) }
      })
    const { left, top } = await lens()
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: left + 300, y: top + 200 })
    const moved = await lens()
    assert.deepEqual([moved.ring, moved.hole], [[300, 200], [300, 200]])
    await tab.evaluate(() => document.querySelector<HTMLElement>("[data-loupe-ring]")!.focus({ preventScroll: true }))
    await tab.key("ArrowRight", "ArrowRight", 39)
    const stepped = await lens()
    assert.ok(stepped.ring[0]! > 300 && stepped.ring[1] === 200, JSON.stringify(stepped))
    assert.deepEqual(stepped.ring, stepped.hole)
  } finally {
    await tab.close()
  }
})

/** The structural rules listed beside the demo's schema extraction, once its sheet has stopped moving. */
async function extractionRules(tab: Tab) {
  let last: number | null = null
  await waitFor(
    async () => {
      const top = await tab.evaluate(() => document.querySelector('[data-evidence-drawer] [data-projection-evidence="ledger-schema"] [data-projection-toggle]')?.getBoundingClientRect().top ?? null)
      const still = top !== null && top === last
      last = top
      return still
    },
    { what: "the schema extraction at rest" },
  )
  return tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-rule-status]").length)
}

test("real /demo/ app renders mobile-polished views without overflow and keeps real System Map SVG arrows", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const demoBase = `${site.resolvedUrls!.local[0]!}demo/`
  const profile = tempDir("website-demo-mobile")
  const chrome = startChrome(profile)
  t.after(() => stopProcess(chrome))
  const cdp = await Cdp.connectToProfile(profile)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)

  try {
    const viewports = [
      { id: "375x812", width: 375, height: 812, mobile: true, scheme: "light" as const },
      { id: "390x844", width: 390, height: 844, mobile: true, scheme: "dark" as const },
      { id: "1440x900", width: 1440, height: 900, mobile: false, scheme: "light" as const },
    ]

    for (const vp of viewports) {
      await tab.configure(vp)
      // 1. PR #42 Brief, Codepath, NodeDiff, Decisions, Proof
      await tab.load(`${demoBase}#/r/acme-ledger-pr42`)
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${vp.id} PR #42 brief overflows`)

      if (vp.width === 390) {
        // The schema citation opens the extraction with its rule, and its changes capped at the preview's 50 rows.
        await tab.click('[data-ref="projection:ledger-schema"]')
        assert.equal(await extractionRules(tab), 1)
        await tab.click("[data-evidence-drawer] [data-projection-toggle]")
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-change-status]"))), { what: "the extracted change rows" })
        assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length), 50)
        // So does the drawn schema's own source.
        await tab.load(`${demoBase}#/r/acme-ledger-pr42/architecture/database`)
        await tab.click('[data-source-projection="ledger-schema"]')
        assert.equal(await extractionRules(tab), 1)

        await tab.load(`${demoBase}#/r/acme-ledger-pr42`)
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

test("nothing on a page moves after it is drawn: not when a diagram's renderer or a picture arrives late, nor on a reload further down", async (t) => {
  const site = await preview({ configFile: false, root: path.join(ROOT, "website"), preview: { host: "127.0.0.1", port: 0 } })
  t.after(() => site.close())
  const base = site.resolvedUrls!.local[0]!
  const profile = tempDir("website-shift")
  const chrome = startChrome(profile)
  t.after(() => stopProcess(chrome))
  const cdp = await Cdp.connectToProfile(profile)
  t.after(() => cdp.close())
  const tab = await Tab.open(cdp)
  /** Loads a page, or reloads the one that is open, and waits until `shown` is in it. */
  const open = async (url: string | null, shown: string) => {
    // A blank page first, so a page that differs only in its hash loads anew.
    for (const destination of url === null ? [null] : ["about:blank", url]) {
      tab.loaded = false
      await (destination === null ? tab.send("Page.reload") : tab.send("Page.navigate", { url: destination }))
      await waitFor(async () => tab.loaded, { what: "the page" })
    }
    await waitFor(() => tab.evaluate((selector) => Boolean(document.querySelector(selector)), shown), { what: shown })
  }
  /** Every layout shift since the page loaded, once the pictures in view are in and two frames have passed. */
  const shifts = () =>
    tab.evaluate(async () => {
      // A lazy picture out of view never loads, so its decode would never end.
      const inView = [...document.images].filter((image) => {
        const { top, bottom, width } = image.getBoundingClientRect()
        return width > 0 && bottom > 0 && top < innerHeight
      })
      await Promise.all(inView.map((image) => image.decode().catch(() => {})))
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return new Promise<{ value: number; nodes: string[] }[]>((resolve) => {
        const found: { value: number; nodes: string[] }[] = []
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { value: number; sources: { node: Node | null }[] })[]) {
            found.push({ value: entry.value, nodes: entry.sources.map(({ node }) => (node instanceof Element ? `${node.tagName}.${node.className}` : (node?.nodeName ?? "removed"))) })
          }
        }).observe({ type: "layout-shift", buffered: true })
        setTimeout(() => resolve(found), 100)
      })
    })
  try {
    await tab.send("Network.enable")
    // Each file answers late, so whatever a page draws without waiting for it shows as a shift.
    await tab.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: -1, uploadThroughput: -1 })
    await tab.send("Network.setCacheDisabled", { cacheDisabled: true })
    await tab.configure({ id: "desktop", mobile: false, width: 1440, height: 900, scheme: "light" })
    const diagrams = "[data-pele-diagram] .pele-node"
    for (const [page, shown] of [["", ".hero"], ["review/", ".br-shot img"], ["demo/#/r/acme-ledger-pr42/journeys/j-happy/s-succeeded", ".jc-shot img"]] as const) {
      await open(`${base}${page}`, shown)
      assert.deepEqual(await shifts(), [], `/${page} moves while it loads`)
    }
    await open(`${base}demo/#/r/acme-ledger-pr42/`, diagrams)
    // Past the first diagram, so it would push down all that shows if it grew.
    await tab.evaluate(() => scrollTo(0, document.documentElement.scrollHeight * 0.7))
    await tab.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)))
    await open(null, diagrams)
    assert.ok(await tab.evaluate(() => scrollY > 0), "the reload did not restore the scroll position")
    assert.deepEqual(await shifts(), [], "the review moves after a reload further down")
  } finally {
    await tab.close()
  }
})

test("browsers may keep each hashed file a page names, and nothing else", () => {
  const dist = path.join(ROOT, "website", "dist")
  const rules = [...readFileSync(path.join(dist, "_headers"), "utf8").matchAll(/^(\/\S+)\n {2}Cache-Control: (.+)$/gm)]
  const files = rules.map(([, file]) => file!)
  assert.ok(rules.every(([, , value]) => value === "public, max-age=31536000, immutable"))
  // Cloudflare applies a rule to a 404 as well, so one that matches a folder would have browsers keep a missing file.
  assert.deepEqual(files.filter((file) => !/-[\w-]{8}\.(?:js|css|woff2)$/.test(file) || !existsSync(path.join(dist, file))), [])
  for (const page of ["index.html", "404.html", "review/index.html", "map/index.html", "demo/index.html"]) {
    const html = readFileSync(path.join(dist, page), "utf8")
    const named = [...html.matchAll(/(?:href|src)="([^":]+\.(?:js|css|woff2))"/g)].map(([, url]) => new URL(url!, `https://site/${page}`).pathname)
    assert.ok(named.length >= 2, `${page} names no assets`)
    assert.deepEqual(named.filter((file) => !files.includes(file)), [], `${page} names files browsers would ask for again`)
  }
})
