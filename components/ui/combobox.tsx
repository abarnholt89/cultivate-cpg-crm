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
}: ComboboxProps) {
  const selectedLabel = options.find((o) => o.value === value)?.label ?? ""
  const [query, setQuery] = React.useState(selectedLabel)
  const [open, setOpen] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLUListElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [listPos, setListPos] = React.useState<{ top: number; left: number; width: number } | null>(null)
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
    return options.filter((o) => o.label.toLowerCase().includes(q))
  }, [options, query, selectedLabel])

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
    if (!open) return
    function place() {
      const r = inputRef.current?.getBoundingClientRect()
      if (r) setListPos({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 180) })
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
    }
  }, [open])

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
    setQuery(option.label)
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
      {open && listPos && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          style={listPos ?? undefined}
          className="fixed z-50 max-h-64 overflow-y-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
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
                  "cursor-pointer truncate rounded-sm px-3 py-2",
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
