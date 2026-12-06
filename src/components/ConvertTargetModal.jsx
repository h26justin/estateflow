// Shown when converting a deal whose address matches a property already in
// the portfolio (lib/dealConvert matchingProperties): update that property
// with the deal's figures, or create a new one anyway. Updating is the
// default; creating would leave two records for one address.
import { Modal, Button } from './ui'
import { useTheme } from '../lib/ThemeContext'
import { MONO, SANS, FS } from '../lib/styles'
import { gbp } from '../lib/dealFinance'

export default function ConvertTargetModal({ deal, matches, companies = [], onUpdate, onCreate, onCancel }) {
  const { T } = useTheme()
  const coName = id => companies.find(c => c.id === id)?.name || 'No company'
  return (
    <Modal onClose={onCancel} title="This property is already in your portfolio"
      description={deal?.name || deal?.address || undefined}
      footer={<>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="secondary" size="sm" onClick={onCreate}>Create a new property anyway</Button>
      </>}>
      <div style={{display:'grid', gap:12}}>
        <div style={{fontFamily:SANS, fontSize:FS.sm, color:T.muted, lineHeight:1.5}}>
          Update it with this deal’s purchase figures and completion date. Its tenancy, rent and other details are kept, and the deal’s photos and documents are carried across before the deal moves to Trash.
        </div>
        {matches.map(p => (
          <div key={p.id} style={{display:'flex', gap:12, alignItems:'center', flexWrap:'wrap', border:`1px solid ${T.border}`, borderRadius:6, padding:'10px 12px', background:T.bg}}>
            <div style={{flex:1, minWidth:200}}>
              <div style={{fontFamily:SANS, fontSize:FS.base, fontWeight:700, color:T.text}}>{p.name || p.address}</div>
              <div style={{fontFamily:MONO, fontSize:FS.xs, color:T.muted, marginTop:2}}>
                {coName(p.company_id)} · {p.status || 'no status'} · bought {Number(p.purchase_price) > 0 ? gbp(Number(p.purchase_price)) : '£–'}
              </div>
            </div>
            <Button variant="primary" size="sm" onClick={() => onUpdate(p)}>Update this property</Button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
