import { useState } from 'react'
import { propertyPrefillFromDeal, matchingProperties, prefillForExistingProperty } from '../../lib/dealConvert'
import ConvertTargetModal from '../ConvertTargetModal'
import { fetchDealCostLines } from '../../lib/api'
import { canUseInvestorFeatures } from '../../lib/tierGating'
import { DealsPage } from './lazyViews'

// Deals view: investor-tier gate around DealsPage. Moved verbatim from
// App.jsx; every value it reads is passed in explicitly.
export function DealsView({
  user, companies, properties, showToast, activeFlags, companySubs, isPlatformAdmin,
  setDashboardDeals, convertRefreshKey, setEditProp, setConvertSourceDealId, setConvertSourceDeal,
  setShowAddProp, setProperties,
}) {
  // A converted deal whose address is already a property: the person picks
  // that property to update, or creates a new one anyway.
  const [choice, setChoice] = useState(null) // { deal, prefill, matches, toast }

  function openForm(deal, prefill, toast) {
    setEditProp(prefill)
    // Remember which deal this came from. Once the property is saved the
    // deal's attachments are carried across and the deal moves to Trash.
    setConvertSourceDealId(deal.id)
    setConvertSourceDeal(deal)
    setShowAddProp(true)
    showToast(...toast)
  }

  return (
    <div className="fade">
      {choice && (
        <ConvertTargetModal deal={choice.deal} matches={choice.matches} companies={companies}
          onCancel={() => setChoice(null)}
          onCreate={() => { const c = choice; setChoice(null); openForm(c.deal, c.prefill, c.toast) }}
          onUpdate={property => {
            const c = choice; setChoice(null)
            openForm(c.deal, { ...prefillForExistingProperty(property, c.prefill), _from_deal: true },
              ['Existing property updated with the deal figures: review and save', c.toast[1]])
          }}/>
      )}
      <DealsPage user={user} companies={companies} properties={properties} showToast={showToast} activeFlags={activeFlags}
        canUseInvestor={canUseInvestorFeatures({ subs: companySubs, companies, isPlatformAdmin })}
        onDealsChange={setDashboardDeals}
        convertRefreshKey={convertRefreshKey}
        onRefurbProjectCreated={project => {
          // A refurb project created from a deal: add it to its property so
          // Refurbs and the cashflow see it without a reload.
          if (!setProperties || !project?.property_id) return
          const { property: _p, linkedDeals: _l, ...row } = project
          setProperties(prev => prev.map(p => p.id === row.property_id
            ? { ...p, refurb_projects: [...(p.refurb_projects || []).filter(x => x.id !== row.id), row] }
            : p))
        }}
        onConvertToProperty={async (deal)=>{
          // Pre-fill the property from the deal (lib/dealConvert). Approved
          // completion costs (e.g. from the solicitor's completion
          // statement) win over the deal's estimates. If the cost lines
          // cannot be read, fall back to the estimates and say so.
          let lines = []
          let linesFailed = false
          try { lines = deal.id ? await fetchDealCostLines(deal.id) : [] } catch { linesFailed = true }
          // A VAT-registered company reclaims the VAT on its purchase costs,
          // so it is left out of the property's costs (companies.vat_registered).
          const company = (companies || []).find(c => c.id === deal.company_id)
          const { prefill, fromStatement } = propertyPrefillFromDeal(deal, lines, { vatRecoverable: company?.vat_registered === true })
          const toast = [linesFailed ? 'Could not read the completion costs: pre-filled from the deal estimates. Check the figures.'
            : fromStatement ? 'Pre-filled from the approved completion costs: review and save'
            : 'Deal data pre-filled — review and save', linesFailed ? 'error' : undefined]
          // Never a silent duplicate: an address already in the portfolio
          // asks whether to update that property instead.
          const matches = matchingProperties(deal, properties)
          if (matches.length) setChoice({ deal, prefill, matches, toast })
          else openForm(deal, prefill, toast)
        }}/>
    </div>
  )
}
