import { useIsMobile } from '../../lib/useWindowSize'
import { FS, SANS, MONO } from '../../lib/styles'
import { normaliseCompanySelection, toggleCompanySelection } from '../../lib/companyFilter'

// The one company filter used on every page: "All companies" plus one chip
// per company, multi-select. `value` is an array of the selected company ids;
// an empty array means all companies. Tapping a company adds it to or removes
// it from the selection; "All companies" clears it. Ticking every chip is the
// same as all, so `onChange` reports [] for that too.
//
// The chips never wrap. They sit on one row that scrolls sideways when there
// are more than fit (many companies, or a phone), so the filter is always one
// row tall. Below 640px each chip is at least 44px high for touch.
//
// Renders nothing when there is only one company to choose from.
//
// `extraOptions` adds page-specific choices after the companies (Deals'
// "Unassigned"): [{ id, label }]. They are members of the same selection and
// toggle like a company. `counts` optionally shows a number per chip:
// { all: 12, [companyId]: 3 }.
export const PHONE_BREAKPOINT = 640

export default function CompanyFilter({ companies = [], value = [], onChange, T, label = 'Company', extraOptions = [], counts = null, style }) {
  const phone = useIsMobile(PHONE_BREAKPOINT)
  if (!companies || companies.length < 2) return null

  const extraIds = extraOptions.map(o => o.id)
  const selected = normaliseCompanySelection(value, companies, extraIds)
  const options = [
    { id: 'all', text: 'All companies', full: 'All companies' },
    ...companies.map(c => ({ id: c.id, text: c.abbr || c.name, full: c.name || c.abbr, color: c.color || T.gold })),
    ...extraOptions.map(o => ({ id: o.id, text: o.label, full: o.label })),
  ]

  return (
    <div role="group" aria-label={label} data-company-filter={phone ? 'phone' : 'wide'}
      style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, maxWidth: '100%', ...style }}>
      <span aria-hidden="true" style={{ fontFamily: MONO, fontSize: FS.xs, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.1em', flexShrink: 0 }}>{label}</span>
      <div style={{ display: 'flex', flexWrap: 'nowrap', gap: 6, alignItems: 'center', overflowX: 'auto', minWidth: 0, flex: '1 1 auto',
        WebkitOverflowScrolling: 'touch', scrollbarWidth: 'thin', padding: '3px 3px' }}>
        {options.map(o => {
          const sel = o.id === 'all' ? selected.length === 0 : selected.includes(o.id)
          const n = counts ? counts[o.id] : null
          return (
            <button key={o.id === '' ? '__none' : o.id} type="button" aria-pressed={sel} aria-label={n > 0 ? `${o.full} (${n})` : o.full} title={o.full}
              onClick={() => onChange?.(toggleCompanySelection(selected, o.id, companies, extraIds))}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 7, flexShrink: 0, whiteSpace: 'nowrap',
                fontFamily: SANS, fontSize: FS.sm, fontWeight: sel ? 700 : 400, lineHeight: 1.2,
                minHeight: phone ? 44 : 30, padding: phone ? '0 14px' : '0 12px', borderRadius: 6, cursor: 'pointer',
                border: `1px solid ${sel ? T.gold : T.border}`,
                background: sel ? T.gold + '22' : 'transparent',
                color: sel ? T.text : T.muted,
              }}>
              {o.color && <span aria-hidden="true" style={{ width: 3, height: 14, borderRadius: 2, background: o.color, flexShrink: 0 }} />}
              {o.text}{n > 0 ? ` (${n})` : ''}
            </button>
          )
        })}
      </div>
    </div>
  )
}
