import React, { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface SelectMenuOption<T extends string> {
  value: T
  label: string
  description?: string
  badge?: string
}

interface SelectMenuProps<T extends string> {
  prefix?: string
  value: T
  options: Array<SelectMenuOption<T>>
  onChange: (value: T) => void
  align?: 'left' | 'right'
  icon?: React.ReactNode
}

export function SelectMenu<T extends string>({
  prefix,
  value,
  options,
  onChange,
  align = 'right',
  icon
}: SelectMenuProps<T>): React.ReactElement {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const activeOption = options.find((o) => o.value === value) || options[0]

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`h-7 px-2.5 rounded-md border text-xs flex items-center gap-1.5 transition ${
          open
            ? 'border-sky-400 bg-slate-800 text-white'
            : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 hover:text-white'
        }`}
      >
        {icon}
        {prefix && <span className="text-slate-400">{prefix}:</span>}
        <span className="font-medium text-white">{activeOption?.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-50 min-w-[230px] rounded-xl border border-slate-700 bg-[#101826] shadow-2xl p-1.5 space-y-0.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg transition flex items-start gap-2 ${
                  isSelected
                    ? 'bg-sky-500/15 text-white border border-sky-500/35'
                    : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
                }`}
              >
                <span className="w-4 h-4 mt-0.5 shrink-0 flex items-center justify-center">
                  {isSelected && <Check className="w-3.5 h-3.5 text-sky-400" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs ${isSelected ? 'font-semibold text-sky-200' : 'font-medium text-slate-200'}`}>
                      {opt.label}
                    </span>
                    {opt.badge && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {opt.description && (
                    <div className="text-[11px] text-slate-400 leading-snug mt-0.5">{opt.description}</div>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
