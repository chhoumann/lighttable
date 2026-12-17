import type { OpenQuestion } from "../types/review"
import { ltAnchor } from "./anchors"
import { RefLinks, RichText } from "./narrative/RichText"
import { ProofChip } from "./proof"
import { questionAnchor } from "./viewRefs"

/** Something the review could not settle, put to the reader: what is true, what to decide, and its proof one click away. */
export function OpenQuestionRow({ question }: { question: OpenQuestion }) {
  return (
    <li id={questionAnchor(question.id)} className="oq" data-question={question.id} data-lt-anchor={ltAnchor.question(question.id)}>
      <p className="oq-title">{question.title}</p>
      <p className="oq-summary">
        <RichText text={question.summary} />
      </p>
      {question.question && (
        <p className="oq-ask">
          <span className="oq-label">For you</span> <RichText text={question.question} />
        </p>
      )}
      {(question.proof || question.see) && (
        <div className="lt-cites">
          {question.proof && <ProofChip proof={question.proof} title={question.title} />}
          {question.see && <RefLinks refs={question.see} label={`Evidence for ${question.title}`} />}
        </div>
      )}
    </li>
  )
}
