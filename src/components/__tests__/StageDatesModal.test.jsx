import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../lib/ThemeContext'
import StageDatesModal from '../StageDatesModal'
import { stageDatesToAsk } from '../../lib/dealStageDates'

const wrap = ui => render(<ThemeProvider>{ui}</ThemeProvider>)

describe('StageDatesModal', () => {
  it('saves an earlier date, and blocks a future one or completion before exchange', () => {
    const onSave = vi.fn()
    wrap(<StageDatesModal title="Move to Completed" asks={stageDatesToAsk('ready_to_exchange', 'completed')} today="2026-12-07"
      initial={{ exchanged_date: '2026-12-07', actual_completion_date: '2026-12-07' }} insuranceReminder onCancel={() => {}} onSave={onSave}/>)
    expect(screen.getByTestId('insurance-reminder')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Completed on'), { target: { value: '2026-12-08' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('That date is in the future')
    fireEvent.change(screen.getByLabelText('Exchanged on'), { target: { value: '2026-12-04' } })
    fireEvent.change(screen.getByLabelText('Completed on'), { target: { value: '2026-12-03' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Completion cannot be before exchange')
    fireEvent.change(screen.getByLabelText('Completed on'), { target: { value: '2026-12-04' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ exchanged_date: '2026-12-04', actual_completion_date: '2026-12-04' })
  })

  it('has no insurance reminder for a completion-only move', () => {
    wrap(<StageDatesModal title="Move to Completed" asks={stageDatesToAsk('exchanged', 'completed')} today="2026-12-07"
      initial={{ actual_completion_date: '2026-12-07' }} onCancel={() => {}} onSave={() => {}}/>)
    expect(screen.queryByTestId('insurance-reminder')).toBeNull()
    expect(screen.queryByLabelText('Exchanged on')).toBeNull()
  })
})
