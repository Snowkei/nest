import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Loader2, X } from 'lucide-react'
import { cn } from '../lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft'
type Size = 'sm' | 'md' | 'lg' | 'icon'

const variants: Record<Variant, string> = {
  primary:
    'bg-accent text-white hover:bg-accent/90 shadow-soft disabled:bg-accent/50 dark:text-[#0e1512] font-medium',
  secondary: 'border border-line bg-surface text-ink hover:bg-ink/[0.03] dark:hover:bg-white/[0.04]',
  ghost: 'text-muted hover:text-ink hover:bg-ink/[0.05] dark:hover:bg-white/[0.06]',
  danger: 'bg-red-600/90 text-white hover:bg-red-600',
  soft: 'bg-accent-soft text-accent hover:bg-accent-soft/70',
}

const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] rounded-lg gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-11 px-5 text-[15px] rounded-xl gap-2',
  icon: 'h-9 w-9 rounded-xl justify-center',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      {...props}
      className={cn(
        'pressable inline-flex select-none items-center justify-center whitespace-nowrap font-medium disabled:pointer-events-none disabled:opacity-60',
        variants[variant],
        sizes[size],
        className,
      )}
    >
      {children}
    </button>
  )
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...props}
      aria-label={label}
      title={label}
      className={cn(
        'pressable inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-ink/[0.06] hover:text-ink dark:hover:bg-white/[0.08]',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn('field', className)} />
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn('field h-auto min-h-[76px] resize-y py-2.5 leading-relaxed', className)} />
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select {...props} className={cn('field appearance-none pr-9', className)}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
    </div>
  )
}

export function Field({ label, hint, children, className }: { label?: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      {label && <span className="label">{label}</span>}
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted/80">{hint}</span>}
    </label>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition',
        checked ? 'bg-accent' : 'bg-ink/15 dark:bg-white/20',
      )}
    >
      <span
        className={cn(
          'inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition',
          checked ? 'translate-x-[19px]' : 'translate-x-[4px]',
        )}
        style={{ height: 18, width: 18 }}
      />
    </button>
  )
}

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode
  tone?: 'neutral' | 'green' | 'amber' | 'red' | 'blue' | 'violet'
  className?: string
}) {
  const tones = {
    neutral: 'bg-ink/[0.06] text-muted dark:bg-white/10',
    green: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    amber: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
    red: 'bg-red-500/10 text-red-600 dark:text-red-300',
    blue: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
    violet: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T
  options: { value: T; label: ReactNode; icon?: ReactNode }[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div className={cn('inline-flex items-center gap-0.5 rounded-xl border border-line bg-surface p-0.5', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-[9px] px-2.5 text-[12px] font-medium transition',
            value === option.value ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink',
          )}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin text-muted', className)} />
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      {icon && (
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface text-muted">
          {icon}
        </div>
      )}
      <p className="font-display text-lg text-ink">{title}</p>
      {description && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-xl',
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: string
}) {
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="absolute inset-0 animate-fade-in bg-ink/35 backdrop-blur-[2px] dark:bg-black/60" onClick={onClose} />
      <div
        className={cn(
          'relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-lift animate-rise sm:rounded-3xl',
          width,
        )}
      >
        {(title || description) && (
          <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-5 sm:px-6">
            <div>
              <h2 id={titleId} className="font-display text-[19px] leading-tight text-ink">
                {title}
              </h2>
              {description && <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{description}</p>}
            </div>
            <IconButton label="关闭" onClick={onClose}>
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-paper/50 px-5 py-3.5 sm:px-6">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Menu({
  trigger,
  children,
  align = 'end',
  className,
}: {
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean }) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'start' | 'end'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="relative" ref={ref}>
      {trigger({ onClick: () => setOpen((value) => !value), 'aria-expanded': open })}
      {open && (
        <div
          className={cn(
            'absolute z-40 mt-1.5 min-w-[180px] overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-lift animate-rise',
            align === 'end' ? 'right-0' : 'left-0',
            className,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

export function MenuList({
  onClose,
  className,
  children,
}: {
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return (
    <div
      ref={ref}
      className={cn(
        'absolute z-40 min-w-[180px] overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-lift animate-rise',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function MenuItem({
  children,
  onClick,
  danger,
  icon,
  disabled,
}: {
  children: ReactNode
  onClick?: () => void
  danger?: boolean
  icon?: ReactNode
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition disabled:opacity-50',
        danger ? 'text-red-600 hover:bg-red-500/10' : 'text-ink hover:bg-ink/[0.05] dark:hover:bg-white/[0.06]',
      )}
    >
      {icon && <span className="text-muted">{icon}</span>}
      <span className="flex-1">{children}</span>
    </button>
  )
}

export function CheckRow({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange?: (next: boolean) => void
  children: ReactNode
}) {
  return (
    <div
      role={onChange ? 'checkbox' : undefined}
      aria-checked={onChange ? checked : undefined}
      tabIndex={onChange ? 0 : undefined}
      onClick={onChange ? () => onChange(!checked) : undefined}
      onKeyDown={
        onChange
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onChange(!checked)
              }
            }
          : undefined
      }
      className={cn('flex items-center gap-2 text-[13px] text-ink', onChange && 'cursor-pointer select-none')}
    >
      <span
        className={cn(
          'flex h-4 w-4 items-center justify-center rounded border',
          checked ? 'border-accent bg-accent text-white' : 'border-line bg-surface',
        )}
      >
        {checked && <Check className="h-3 w-3" />}
      </span>
      {children}
    </div>
  )
}

export const ToastContext = createContext<(message: string, tone?: 'ok' | 'error') => void>(() => undefined)
export const useToast = () => useContext(ToastContext)

interface ToastItem {
  id: number
  message: string
  tone: 'ok' | 'error'
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const counter = useRef(0)

  const push = (message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = ++counter.current
    setItems((prev) => [...prev.slice(-3), { id, message, tone }])
    setTimeout(() => setItems((prev) => prev.filter((item) => item.id !== id)), 3200)
  }

  return (
    <ToastContext.Provider value={push}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4">
          {items.map((item) => (
            <div
              key={item.id}
              className={cn(
                'pointer-events-auto flex max-w-[92vw] items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] shadow-lift backdrop-blur',
                item.tone === 'error'
                  ? 'border-red-500/30 bg-red-50/95 text-red-700 dark:bg-red-950/80 dark:text-red-300'
                  : 'border-line bg-surface/95 text-ink',
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', item.tone === 'error' ? 'bg-red-500' : 'bg-accent')} />
              {item.message}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}
