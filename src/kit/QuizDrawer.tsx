import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from "@ui-sdk/react/drawer"
import { Check, Copy, Download, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { sectionAnchor } from "./narrative/Walkthrough"
import { RichText } from "./narrative/RichText"
import { buildQuizPrompt } from "./quizPrompt"
import { useReview } from "./ReviewContext"
import "./FeedbackDrawer.css"
import "./QuizDrawer.css"
import { shortSha } from "./code/anchors"

/*
  "Quiz me on this PR": the PR's concept pillars, and a ready-to-paste
  tutor prompt built from them, the tradeoffs and the proven runs.
*/

export function QuizDrawer({ open, onOpenChange, narrow }: { open: boolean; onOpenChange: (open: boolean) => void; narrow: boolean }) {
  const { review, route, navigate } = useReview()
  const [copied, setCopied] = useState(false)
  const prompt = useMemo(() => buildQuizPrompt(review), [review])
  const pillars = review.conceptMap ?? []
  const sections = new Set(review.walkthrough?.map((section) => section.id))
  const headShort = shortSha(review.meta.head)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    await navigator.clipboard.writeText(prompt)
    setCopied(true)
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([prompt], { type: "text/markdown;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `${review.id}-${headShort}-quiz.md`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const toSection = (id: string) => {
    onOpenChange(false)
    if (route.page !== "brief") navigate({ page: "brief" })
    requestAnimationFrame(() => document.getElementById(sectionAnchor(id))?.scrollIntoView({ block: "start" }))
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} side={narrow ? "bottom" : "right"}>
      <DrawerBackdrop className="fbd-backdrop" />
      <DrawerContent className={`fbd qz ${narrow ? "fbd--sheet" : "fbd--right"}`} data-quiz-drawer="">
        <header className="fbd-head">
          <div className="fbd-head-main">
            <DrawerTitle className="fbd-title">Quiz me on this PR</DrawerTitle>
            <p className="fbd-subtitle">Paste into any chat model to be quizzed one question at a time.</p>
          </div>
          <DrawerClose className="lt-button" data-variant="ghost" data-icon-only="" aria-label="Close quiz">
            <X aria-hidden="true" />
          </DrawerClose>
        </header>
        <div className="fbd-toolbar">
          <button type="button" className="lt-button" data-variant="solid" data-quiz-copy="" onClick={copy}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span>{copied ? "Copied prompt" : "Copy tutor prompt"}</span>
          </button>
          <button type="button" className="lt-button" data-quiz-download="" onClick={download}>
            <Download aria-hidden="true" />
            <span>Download .md</span>
          </button>
        </div>
        <div className="fbd-body qz-body">
          <section className="qz-pillars-wrap" aria-label="Concept map">
            <h3 className="fbd-group-heading">Concept map</h3>
            <ol className="qz-pillars">
              {pillars.map((pillar) => (
                <li key={pillar.id} className="qz-pillar" data-quiz-pillar={pillar.id}>
                  <p className="qz-pillar-name">
                    {pillar.sectionId && sections.has(pillar.sectionId) ? (
                      <button type="button" className="lt-link-button" onClick={() => toSection(pillar.sectionId!)} data-quiz-section={pillar.sectionId}>
                        {pillar.name}
                      </button>
                    ) : (
                      pillar.name
                    )}
                  </p>
                  <p className="qz-pillar-summary">
                    <RichText text={pillar.summary} />
                  </p>
                </li>
              ))}
            </ol>
          </section>
          <section className="qz-prompt-wrap" aria-label="Tutor prompt">
            <h3 className="fbd-group-heading">Tutor prompt</h3>
            <pre className="qz-prompt" data-quiz-prompt="" tabIndex={0}>
              {prompt}
            </pre>
          </section>
        </div>
      </DrawerContent>
    </Drawer>
  )
}
