import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'

type DropdownSearchConfig<T> = {
  placeholder: string
  filter: (query: string) => readonly T[]
  noMatchesLabel: string
}

type DropdownProps<T> = {
  label: string
  items: readonly T[]
  selectedItem: T
  getItemKey: (item: T) => string
  renderTriggerValue: (item: T) => ReactNode
  renderItem: (item: T) => ReactNode
  onSelect: (item: T) => void
  disabled?: boolean
  search?: DropdownSearchConfig<T>
  panelWidthClass?: string
}

export const Dropdown = <T,>({
  label,
  items,
  selectedItem,
  getItemKey,
  renderTriggerValue,
  renderItem,
  onSelect,
  disabled = false,
  search,
  panelWidthClass = 'w-60',
}: DropdownProps<T>): ReactElement => {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightIndex, setHighlightIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)

  const visibleItems: readonly T[] = search !== undefined && query !== '' ? search.filter(query) : items

  // Resets on open and close only: a setState per parent render loops under a streamed reply (React #185)
  const close = useCallback((): void => {
    setIsOpen(false)
    setQuery('')
  }, [])

  const open = (): void => {
    const selectedIndex = items.findIndex((item) => getItemKey(item) === getItemKey(selectedItem))
    const usesSearch = search !== undefined
    setHighlightIndex(usesSearch || selectedIndex === -1 ? 0 : selectedIndex)
    setIsOpen(true)
  }

  const focusOnMount = useCallback((element: HTMLInputElement | null): void => {
    element?.focus()
  }, [])

  useEffect(() => {
    if (!isOpen) {
      return
    }
    const handleClickOutside = (event: MouseEvent): void => {
      const container = containerRef.current
      if (container === null) {
        return
      }
      const target = event.target
      if (target instanceof Node && container.contains(target)) {
        return
      }
      close()
    }
    window.addEventListener('mousedown', handleClickOutside)
    return () => {
      window.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen, close])

  const handleSelect = useCallback(
    (item: T): void => {
      onSelect(item)
      close()
    },
    [onSelect, close],
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!isOpen) {
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlightIndex((prev) => Math.min(prev + 1, visibleItems.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlightIndex((prev) => Math.max(prev - 1, 0))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const target = visibleItems[highlightIndex]
      if (target !== undefined) {
        handleSelect(target)
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  const selectedKey = getItemKey(selectedItem)

  return (
    <div ref={containerRef} className="relative min-w-0 text-xs">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) {
            return
          }
          if (isOpen) {
            close()
            return
          }
          open()
        }}
        onKeyDown={search === undefined ? handleKeyDown : undefined}
        className="flex max-w-full items-center gap-1 rounded max-lg:min-h-11 max-lg:px-3 border border-slate-200 bg-white px-2 py-1 text-slate-700 transition hover:border-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="max-lg:sr-only mt-[2px] text-[10px] font-medium uppercase tracking-wide text-slate-400">
          {label}
        </span>
        <span className="font-medium max-lg:truncate max-lg:text-sm">{renderTriggerValue(selectedItem)}</span>
        <span className="text-slate-400">▾</span>
      </button>
      {isOpen ? (
        <div
          className={`absolute right-0 z-10 mt-1 max-lg:fixed max-lg:inset-x-3 max-lg:top-16 max-lg:w-auto ${panelWidthClass} rounded-md border border-slate-200 bg-white shadow-lg`}
        >
          {search !== undefined ? (
            <div className="border-b border-slate-100 p-2">
              <input
                ref={focusOnMount}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setHighlightIndex(0)
                }}
                onKeyDown={handleKeyDown}
                placeholder={search.placeholder}
                className="w-full rounded border border-slate-200 px-2 py-1 text-xs max-lg:text-base text-slate-700 placeholder-slate-400 focus:border-sky-600 focus:outline-none"
              />
            </div>
          ) : null}
          <ul className="max-h-60 max-lg:max-h-[min(22rem,calc(100dvh-11rem))] overflow-y-auto py-1">
            {visibleItems.length === 0 ? (
              <li className="px-3 py-2 text-slate-400">{search?.noMatchesLabel ?? ''}</li>
            ) : (
              visibleItems.map((item, index) => {
                const isHighlighted = index === highlightIndex
                const isSelected = getItemKey(item) === selectedKey
                return (
                  <li key={getItemKey(item)}>
                    <button
                      type="button"
                      onClick={() => handleSelect(item)}
                      onMouseEnter={() => setHighlightIndex(index)}
                      className={`flex w-full items-center justify-between px-3 py-1.5 text-left max-lg:min-h-11 max-lg:text-sm ${
                        isHighlighted ? 'bg-sky-50 text-sky-700' : 'text-slate-700'
                      }`}
                    >
                      <span className="flex-1">{renderItem(item)}</span>
                      {isSelected ? <span className="text-xs text-sky-600">✓</span> : null}
                    </button>
                  </li>
                )
              })
            )}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
