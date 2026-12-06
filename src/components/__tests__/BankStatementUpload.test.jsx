import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import BankStatementUpload from '../BankStatementUpload'

const fetchStatementAccounts = vi.fn()
const uploadBankStatement = vi.fn()
const deleteStatementAccount = vi.fn()
vi.mock('../../lib/api', () => ({
  fetchStatementAccounts: (...a) => fetchStatementAccounts(...a),
  uploadBankStatement: (...a) => uploadBankStatement(...a),
  deleteStatementAccount: (...a) => deleteStatementAccount(...a),
}))

const wrap = ui => render(<ThemeProvider>{ui}</ThemeProvider>)
const fileOf = (text, name = 'statement.csv') => {
  const f = new File([text], name, { type: 'text/csv' })
  f.text = async () => text  // jsdom's File has no text()
  return f
}
const choose = (file) => fireEvent.change(screen.getByLabelText('Choose a bank statement file'), { target: { files: [file] } })

const STARLING = 'Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP)\n' +
  '01/12/2026,J Smith,FLAT 3 RENT,FASTER PAYMENT,650.00,1650.00\n' +
  '02/12/2026,British Gas,GAS,DIRECT DEBIT,-42.10,1607.90\n'

beforeEach(() => {
  fetchStatementAccounts.mockReset().mockResolvedValue([])
  uploadBankStatement.mockReset().mockResolvedValue({ account_id: 'a1', received: 2, inserted: 2, skipped: 0 })
})

describe('BankStatementUpload', () => {
  it('shows what was read and saves nothing until Add is pressed', async () => {
    const onDone = vi.fn()
    wrap(<BankStatementUpload onDone={onDone} onCancel={() => {}}/>)
    choose(fileOf(STARLING))
    expect(await screen.findByText('statement.csv')).toBeTruthy()
    expect(screen.getByText(/In £650.00/)).toBeTruthy()
    expect(screen.getByText(/Out £42.10/)).toBeTruthy()
    expect(uploadBankStatement).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'ExH rent account' } })
    fireEvent.click(screen.getByText('Add 2 transactions'))
    await waitFor(() => expect(uploadBankStatement).toHaveBeenCalledTimes(1))
    const arg = uploadBankStatement.mock.calls[0][0]
    expect(arg.accountId).toBeNull()
    expect(arg.account.name).toBe('ExH rent account')
    expect(arg.rows.map(r => r.amount)).toEqual([650, -42.1])
    expect(await screen.findByText('Added 2 transactions')).toBeTruthy()
    expect(onDone).toHaveBeenCalled()
  })

  it('needs an account name for a new account', async () => {
    wrap(<BankStatementUpload onCancel={() => {}}/>)
    choose(fileOf(STARLING))
    fireEvent.click(await screen.findByText('Add 2 transactions'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(uploadBankStatement).not.toHaveBeenCalled()
  })

  it('picks the existing account when the file names it', async () => {
    fetchStatementAccounts.mockResolvedValue([{ id: 'acc-lloyds', display_name: 'Vale rent', account_number_last4: '5678', sort_code: '309626' }])
    wrap(<BankStatementUpload onCancel={() => {}}/>)
    await waitFor(() => expect(fetchStatementAccounts).toHaveBeenCalled())
    choose(fileOf('Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance\n' +
      '06/12/2026,FPI,30-96-26,12345678,B TENANT RENT,,725.00,2000.00\n', 'lloyds.csv'))
    fireEvent.click(await screen.findByText('Add 1 transaction'))
    await waitFor(() => expect(uploadBankStatement).toHaveBeenCalled())
    expect(uploadBankStatement.mock.calls[0][0].accountId).toBe('acc-lloyds')
  })

  it('offers a column mapper for a layout it does not know', async () => {
    wrap(<BankStatementUpload onCancel={() => {}}/>)
    choose(fileOf('When,What,How much\n16/12/2026,Rent,450\n'))
    expect(await screen.findByText(/didn't recognise this layout/)).toBeTruthy()
    fireEvent.change(document.getElementById('stmt-map-date'), { target: { value: '0' } })
    fireEvent.change(document.getElementById('stmt-map-amount'), { target: { value: '2' } })
    expect(await screen.findByText('Add 1 transaction')).toBeTruthy()
  })

  it('shows the server error and keeps the preview', async () => {
    uploadBankStatement.mockRejectedValue(new Error('Statement upload is not switched on yet'))
    wrap(<BankStatementUpload onCancel={() => {}}/>)
    choose(fileOf(STARLING))
    fireEvent.change(await screen.findByLabelText('Account name'), { target: { value: 'X' } })
    fireEvent.click(screen.getByText('Add 2 transactions'))
    expect(await screen.findByText('Statement upload is not switched on yet')).toBeTruthy()
    expect(screen.getByText('Add 2 transactions')).toBeTruthy()
  })

  it('removes an uploaded account after confirming, and shows a refusal', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fetchStatementAccounts.mockResolvedValue([{ id: 'a1', display_name: 'Old upload', account_number_last4: null, sort_code: null }])
    deleteStatementAccount.mockReset().mockRejectedValueOnce(new Error('1 line is matched to rent. Unmatch it in Bank Inbox first.')).mockResolvedValueOnce()
    const onDone = vi.fn()
    wrap(<BankStatementUpload onDone={onDone} onCancel={() => {}}/>)
    fireEvent.click(await screen.findByText('Uploaded accounts (1)'))
    fireEvent.click(screen.getByText('Remove'))
    expect(await screen.findByText(/matched to rent/)).toBeTruthy()
    fireEvent.click(screen.getByText('Remove'))
    await waitFor(() => expect(screen.queryByText('Old upload')).toBeNull())
    expect(deleteStatementAccount).toHaveBeenCalledWith('a1')
    expect(onDone).toHaveBeenCalledWith({ removed: 'a1' })
  })
})
