"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"

export type ComboboxOption = { value: string; label: string }

type ComboboxProps = {
  options: ComboboxOption[]
  value: string
  onSelect: (value: string) => void
  placeholder?: string
  emptyText?: string
  className?: string
  /** Extra classes for the text box itself (e.g. to make it look like a sheet cell). */
  inputClassName?: string
  /** Style for the text box (e.g. a dropdown-arrow background). */
  inputStyle?: React.CSSProperties
  /** Open the list in place under the box, pushing content below it down,
   *  instead of floating over the page. Used inside the Bulk Add sheet. */
  inline?: boolean
  /** Let people add a value that isn't in the list: typing something new shows
   *  an "Add “…”" choice, which calls onSelect with the typed text. */
  creatable?: boolean
  /** Float the list beside the box (to its right) instead of under it. */
  placement?: "below" | "right"
}

function Combobox({
  options,
  value,
  onSelect,
  placeholder = "Search...",
  emptyText = "No results found.",
  className,
  inputClassName,
  inputStyle,
  inline = false,
  creatable = false,
  placement = "below",
}: ComboboxProps) {
  // A created value isn't in options; show it as typed.
  const selectedLabel = options.find((o) => o.value === value)?.label ?? (creatable ? value : "")
  const [query, setQuery] = React.useState(selectedLabel)
  const [open, setOpen] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLUListElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [listPos, setListPos] = React.useState<React.CSSProperties | null>(null)
  const listId = React.useId()

  // Keep the box in sync when the selection changes from outside.
  React.useEffect(() => {
    setQuery(selectedLabel)
  }, [selectedLabel])

  // When the box still shows the selected label, list everything instead of
  // filtering down to that one item.
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || query === selectedLabel) return options
    const matches = options.filter((o) => o.label.toLowerCase().includes(q))
    if (creatable && !options.some((o) => o.label.toLowerCase() === q)) {
      return [...matches, { value: query.trim(), label: `Add “${query.trim()}”` }]
    }
    return matches
  }, [options, query, selectedLabel, creatable])

  // Close and restore the selected label when clicking outside.
  React.useEffect(() => {
    if (!open) return
    function handlePointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false)
        setQuery(selectedLabel)
      }
    }
    document.addEventListener("pointerdown", handlePointerDown)
    return () => document.removeEventListener("pointerdown", handlePointerDown)
  }, [open, selectedLabel])

  // Position the list with `fixed` under the box, so it isn't clipped when the
  // combobox sits inside a scrolling container (like the sheet-style table).
  React.useLayoutEffect(() => {
    if (!open || inline) return
    function place() {
      const input = inputRef.current
      const r = input?.getBoundingClientRect()
      if (!input || !r) return
      // Inside a transformed parent (e.g. a centered dialog) `fixed` is measured
      // from that parent, not the window, so subtract its offset.
      let originTop = 0
      let originLeft = 0
      for (let el = input.parentElement; el; el = el.parentElement) {
        const cs = getComputedStyle(el)
        if (cs.transform !== "none" || cs.filter !== "none" || cs.perspective !== "none" || /paint|layout|strict|content/.test(cs.contain)) {
          const o = el.getBoundingClientRect()
          originTop = o.top + el.clientTop
          originLeft = o.left + el.clientLeft
          break
        }
      }
      const listMax = 256 // matches max-h-64
      if (placement === "right") {
        const width = Math.max(r.width, 220)
        // To the right of the box, top-aligned; nudged up if it would run off the bottom,
        // and flipped to the left side if there's no room on the right.
        const fitsRight = r.right + 6 + width <= window.innerWidth - 8
        const left = fitsRight ? r.right + 6 : Math.max(8, r.left - 6 - width)
        const top = Math.max(8, Math.min(r.top, window.innerHeight - listMax - 8))
        setListPos({ top: top - originTop, left: left - originLeft, minWidth: width, maxWidth: Math.max(width, 420) })
        return
      }
      const spaceBelow = window.innerHeight - r.bottom
      const openUp = spaceBelow < listMax + 8 && r.top > spaceBelow
      const width = Math.max(r.width, 220)
      // Keep the list on screen horizontally.
      const left = Math.max(8, Math.min(r.left, window.innerWidth - Math.min(width, 420) - 8))
      setListPos({
        top: (openUp ? r.top - 4 : r.bottom + 4) - originTop,
        left: left - originLeft,
        minWidth: width,
        maxWidth: Math.max(width, 420),
        transform: openUp ? "translateY(-100%)" : undefined,
      })
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
    }
  }, [open, inline, placement])

  // Inline mode: when the list opens, scroll the surrounding sheet so all of it shows.
  React.useEffect(() => {
    if (open && inline) listRef.current?.scrollIntoView({ block: "nearest" })
  }, [open, inline])

  // Keep the highlighted option scrolled into view.
  React.useEffect(() => {
    if (!open) return
    const el = listRef.current?.children[activeIndex] as HTMLElement | undefined
    el?.scrollIntoView({ block: "nearest" })
  }, [activeIndex, open])

  function openList() {
    setOpen(true)
    const idx = filtered.findIndex((o) => o.value === value)
    setActiveIndex(idx >= 0 ? idx : 0)
  }

  function choose(option: ComboboxOption) {
    setQuery(options.some((o) => o.value === option.value) ? option.label : option.value)
    setOpen(false)
    onSelect(option.value)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      if (!open) return openList()
      setActiveIndex((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      if (!open) return openList()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === "Enter") {
      if (open && filtered[activeIndex]) {
        e.preventDefault()
        choose(filtered[activeIndex])
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault()
        setOpen(false)
        setQuery(selectedLabel)
      }
    }
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <Input
        ref={inputRef}
        className={inputClassName}
        style={inputStyle}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        placeholder={placeholder}
        value={query}
        onClick={() => { if (!open) openList() }}
        onFocus={() => { if (!open) openList() }}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          setActiveIndex(0)
        }}
        onKeyDown={handleKeyDown}
      />
      {open && (inline || listPos) && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          style={inline ? undefined : listPos ?? undefined}
          className={cn(
            "max-h-64 overflow-y-auto bg-popover p-1 text-sm text-popover-foreground",
            inline ? "max-h-56 border-t" : "fixed z-50 w-max rounded-md border shadow-md"
          )}
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">{emptyText}</li>
          ) : (
            filtered.map((o, i) => (
              <li
                key={o.value}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o.value === value}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
                onMouseEnter={() => setActiveIndex(i)}
                className={cn(
                  "cursor-pointer rounded-sm px-3 py-2",
                  inline ? "whitespace-normal break-words py-1.5" : "truncate",
                  i === activeIndex && "bg-accent text-accent-foreground",
                  o.value === value && "font-medium"
                )}
              >
                {o.label}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}

export { Combobox }
