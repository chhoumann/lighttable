/*
  What `lighttable dev` adds to the page it serves, and nothing else loads:
  a reload on every good build, the problem of a bad one, and Agentation
  (agentation.com), which copies a note about any element for an agent.
*/
import { Agentation } from "agentation"
import { createRoot } from "react-dom/client"

const events = new EventSource("/__events")
events.addEventListener("reload", () => location.reload())
events.addEventListener("problem", (event) => {
  const box = document.querySelector("[data-dev-problem]") ?? document.body.appendChild(Object.assign(document.createElement("pre"), { className: "lt-dev-problem" }))
  box.setAttribute("data-dev-problem", "")
  box.textContent = JSON.parse(event.data as string) as string
})

const host = document.body.appendChild(document.createElement("div"))
createRoot(host).render(<Agentation />)
