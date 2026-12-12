import type { CSSProperties, ReactNode } from 'react'

/**
 * A few exclusive choices side by side, with one slider under the chosen one. The one control for this everywhere:
 * pages of a panel, a sort order, a mode of a form. `className` only places it; the look lives in `.segmented`.
 *
 * `onChange` is also called for the choice that is already made, so a page switch can act on being pressed again.
 */
export function Segmented<T extends string>({ label, value, options, onChange, className, small, disabled }: {
  label: string; value: T; options: readonly { value: T; label: ReactNode; title?: string }[]; onChange: (value: T) => void
  className?: string; small?: boolean; disabled?: boolean
}) {
  const at = Math.max(0, options.findIndex(option => option.value === value))
  return <div className={`segmented${small ? ' is-small' : ''}${className ? ` ${className}` : ''}`} role="group" aria-label={label} style={{ '--count': options.length, '--at': at } as CSSProperties}
    onKeyDown={event => {
      if (disabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      event.preventDefault()
      const next = options[(at + (event.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length]
      onChange(next.value)
      event.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)?.focus()
    }}>
    <i aria-hidden/>
    {options.map(option => <button type="button" key={option.value} data-value={option.value} aria-pressed={option.value === value} title={option.title} disabled={disabled}
      tabIndex={option.value === value ? 0 : -1} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>
}
