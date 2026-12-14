// Mortgage product tracker API: mortgage_products and its unit links,
// history, documents, plus the hand-kept index rates.
//
// A trigger in the database copies each product's figures onto its linked
// properties (mortgage_amount etc.), so after a write the caller should
// refresh those properties (fetchPropertiesByIds) to keep the rest of the app
// in step. Deletes are soft on products and documents; history is
// append-only. A write that touches zero rows throws, so a missing RLS grant
// can never look like success.
//
// Export names must stay unique across src/lib/api (index.js uses export *).
import { supabase } from '../supabase'
import { uid } from './_shared'
import { validateUpload } from './documents'

const PRODUCT_SELECT = '*, mortgage_product_properties(property_id, apportionment_pct), mortgage_product_history(*), mortgage_product_documents(*)'
const PRODUCT_FIELDS = ['company_id', 'lender', 'account_number', 'status', 'original_advance', 'fees_added_to_loan',
  'fees_added_detail', 'fees_paid_upfront', 'broker_name', 'broker_fee', 'current_balance', 'balance_as_of',
  'repayment_type', 'rate_type', 'initial_rate', 'fixed_until', 'reversion_basis', 'reversion_index',
  'reversion_margin', 'erc_schedule', 'term_start', 'term_end', 'monthly_payment', 'unconfirmed_fields', 'source', 'notes']
const NOT_NULL_DEFAULTS = { fees_added_to_loan: 0, fees_paid_upfront: 0, broker_fee: 0, erc_schedule: [], unconfirmed_fields: [] }

const cleanProduct = fields => Object.fromEntries(PRODUCT_FIELDS.filter(k => k in fields).map(k => {
  const v = fields[k] === '' || fields[k] === undefined ? null : fields[k]
  return [k, v === null && k in NOT_NULL_DEFAULTS ? NOT_NULL_DEFAULTS[k] : v]
}))

const tidy = p => p && ({
  ...p,
  mortgage_product_documents: (p.mortgage_product_documents || []).filter(d => !d.deleted_at),
  mortgage_product_history: (p.mortgage_product_history || []).slice().sort((a, b) => String(b.ended_on || b.created_at).localeCompare(String(a.ended_on || a.created_at))),
})

export async function fetchMortgageProducts() {
  const { data, error } = await supabase.from('mortgage_products').select(PRODUCT_SELECT)
    .is('deleted_at', null).order('fixed_until', { ascending: true, nullsFirst: false })
  if (error) throw error
  return (data || []).map(tidy)
}

export async function fetchMortgageProduct(id) {
  const { data, error } = await supabase.from('mortgage_products').select(PRODUCT_SELECT).eq('id', id).single()
  if (error) throw error
  return tidy(data)
}

// links: [{ property_id, apportionment_pct? }]
export async function createMortgageProduct(fields, links = []) {
  const { data, error } = await supabase.from('mortgage_products')
    .insert({ ...cleanProduct(fields), user_id: await uid() }).select('id').single()
  if (error) throw error
  if (links.length) await setMortgageProductUnits(data.id, links)
  return fetchMortgageProduct(data.id)
}

export async function updateMortgageProduct(id, fields) {
  const { data, error } = await supabase.from('mortgage_products').update(cleanProduct(fields)).eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Mortgage not found or no permission to edit it')
  return fetchMortgageProduct(id)
}

export async function deleteMortgageProduct(id) {
  const { data, error } = await supabase.from('mortgage_products')
    .update({ deleted_at: new Date().toISOString(), deleted_by: await uid() }).eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Mortgage not found or no permission to delete it')
  return true
}

// Replace the set of units a loan covers. Adds and updates go first so the
// write-through never sees a loan with no units mid-way.
export async function setMortgageProductUnits(productId, links) {
  const wanted = new Map(links.map(l => [l.property_id, l.apportionment_pct === '' || l.apportionment_pct == null ? null : Number(l.apportionment_pct)]))
  const { data: current, error: e1 } = await supabase.from('mortgage_product_properties').select('property_id').eq('product_id', productId)
  if (e1) throw e1
  if (wanted.size) {
    const rows = [...wanted].map(([property_id, apportionment_pct]) => ({ product_id: productId, property_id, apportionment_pct }))
    const { error } = await supabase.from('mortgage_product_properties').upsert(rows, { onConflict: 'product_id,property_id' })
    if (error) throw error
  }
  const gone = (current || []).map(r => r.property_id).filter(id => !wanted.has(id))
  if (gone.length) {
    const { error } = await supabase.from('mortgage_product_properties').delete().eq('product_id', productId).in('property_id', gone)
    if (error) throw error
  }
  return true
}

// A remortgage or rate switch on the same loan: the outgoing product goes to
// history, then the new terms replace it on the loan.
export async function switchMortgageProduct(product, newFields, { endedOn, notes } = {}) {
  const { error } = await supabase.from('mortgage_product_history').insert({
    product_id: product.id, user_id: await uid(),
    lender: product.lender, rate_type: product.rate_type, rate: product.initial_rate,
    repayment_type: product.repayment_type, started_on: product.term_start || null,
    ended_on: endedOn || newFields.term_start || null, fixed_until: product.fixed_until || null,
    reversion_basis: product.reversion_basis || null, erc_schedule: product.erc_schedule || [],
    monthly_payment: product.monthly_payment, balance: product.current_balance, notes: notes || null,
  })
  if (error) throw error
  return updateMortgageProduct(product.id, newFields)
}

// ── Documents ──────────────────────────────────────────────────────────────
// Upload into the company's documents (private bucket, signed URLs on demand)
// and link it to the loan. Same storage path layout as other company docs.
export async function uploadMortgageDocument(product, file, { kind = 'other', label, document_date } = {}) {
  validateUpload(file)
  const userId = await uid()
  const ext = file.name.split('.').pop()
  const path = `${userId}/company_documents/${product.company_id}/${Date.now()}.${ext}`
  const { error: upErr } = await supabase.storage.from('property-documents').upload(path, file)
  if (upErr) throw upErr
  const { data: doc, error: docErr } = await supabase.from('company_documents').insert({
    company_id: product.company_id, name: file.name, file_path: path,
    size: file.size, type: file.type, category: 'mortgage', user_id: userId,
  }).select('id').single()
  if (docErr) throw docErr
  const { data, error } = await supabase.from('mortgage_product_documents').insert({
    product_id: product.id, user_id: userId, kind, label: label || file.name,
    document_date: document_date || null, company_document_id: doc.id,
  }).select().single()
  if (error) throw error
  return data
}

export async function addMortgageDocumentLink(productId, { url, kind = 'other', label, document_date }) {
  if (!/^https:\/\//i.test(String(url || '').trim())) throw new Error('Links must start with https://')
  const { data, error } = await supabase.from('mortgage_product_documents').insert({
    product_id: productId, user_id: await uid(), kind, label: label || null,
    document_date: document_date || null, url: url.trim(),
  }).select().single()
  if (error) throw error
  return data
}

export async function removeMortgageDocument(id) {
  const { data, error } = await supabase.from('mortgage_product_documents')
    .update({ deleted_at: new Date().toISOString(), deleted_by: await uid() }).eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Document not found or no permission to remove it')
  return true
}

// ── Index rates ────────────────────────────────────────────────────────────

export async function fetchMortgageRateIndices() {
  const { data, error } = await supabase.from('mortgage_rate_indices').select('*').order('label')
  if (error) throw error
  return data || []
}

// Upsert a company's own index figure (e.g. Paragon SVR at 8.99% today).
export async function saveMortgageRateIndex({ id, company_id, key, label, rate, as_of, notes }) {
  const row = { company_id: company_id || null, key, label, rate, as_of: as_of || undefined, notes: notes || null }
  const q = id
    ? supabase.from('mortgage_rate_indices').update(row).eq('id', id)
    : supabase.from('mortgage_rate_indices').insert({ ...row, user_id: await uid() })
  const { data, error } = await q.select().single()
  if (error) {
    if (error.code === '23505') throw new Error('There is already a rate with that name.')
    throw error
  }
  return data
}

export async function deleteMortgageRateIndex(id) {
  const { data, error } = await supabase.from('mortgage_rate_indices').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Rate not found or no permission to delete it')
  return true
}

// The mortgage columns the write-through keeps in step, for patching the
// in-memory properties after a product write without a full reload.
export async function fetchPropertyMortgageFields(propertyIds) {
  const ids = [...new Set(propertyIds || [])].filter(Boolean)
  if (!ids.length) return []
  const { data, error } = await supabase.from('properties')
    .select('id, mortgage_amount, mortgage_rate, mortgage_type, mortgage_monthly_payment, mortgage_fees, mortgage_product_end_date')
    .in('id', ids)
  if (error) throw error
  return data || []
}

// Apply unitConflicts(): retire loans whose units have all moved to another
// loan, and unlink the moved units from loans that keep others. Run after the
// new loan and its links are saved, so no unit is ever left uncovered.
export async function resolveMortgageUnitConflicts(conflicts = []) {
  for (const c of conflicts) {
    if (c.retire) {
      await deleteMortgageProduct(c.product.id)
    } else {
      const { error } = await supabase.from('mortgage_product_properties').delete()
        .eq('product_id', c.product.id).in('property_id', c.moving)
      if (error) throw error
    }
  }
  return true
}
