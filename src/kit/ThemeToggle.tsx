import { Toggle } from "@ui-sdk/react/toggle"
import { Moon, Sun } from "lucide-react"
import { useTheme } from "./behaviors/useTheme"

export function ThemeToggle() {
  const [theme, setTheme] = useTheme()
  return (
    <Toggle
      className="lt-button"
      data-variant="ghost"
      data-icon-only=""
      pressed={theme === "dark"}
      onPressedChange={(dark) => setTheme(dark ? "dark" : "light")}
      aria-label="Dark theme"
      data-theme-toggle=""
    >
      {theme === "dark" ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
    </Toggle>
  )
}
