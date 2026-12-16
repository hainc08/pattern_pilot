// Icons from the Windows icon font (Segoe Fluent Icons on Windows 11,
// Segoe MDL2 Assets on Windows 10): the same glyphs Windows itself uses.
const GLYPHS = {
  chat: '',
  history: '',
  settings: '',
  help: '',
  send: '',
  stop: '',
  add: '',
  rename: '',
  delete: '',
  refresh: '',
  sync: '',
  signOut: '',
  contact: '',
  document: '',
  close: '',
  check: '',
  warning: '',
  error: '',
  info: '',
  shield: '',
  chevronDown: '',
  chevronRight: '',
  gear: '',
  language: '',
  ruler: '',
  open: ''
} as const

export type IconName = keyof typeof GLYPHS

export default function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <span className={`icon ${className}`} aria-hidden="true">
      {GLYPHS[name]}
    </span>
  )
}

/** PatternPilot mark: a front trouser pattern piece with its grainline. */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 2.5h11.5l1.5 19H13.5L12 11l-1.6 10.5H5z" fill="var(--accent)" opacity="0.18" />
      <path d="M6 2.5h11.5l1.5 19H13.5L12 11l-1.6 10.5H5z" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M9 6v5M8 7l1-1.5L10 7" fill="none" stroke="var(--accent)" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
