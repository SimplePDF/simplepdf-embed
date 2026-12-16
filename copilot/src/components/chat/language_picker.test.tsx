// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LanguagePicker } from './language_picker'

const openPicker = () => {
  const onChange = vi.fn()
  const view = render(<LanguagePicker value="fr" onChange={onChange} />)
  const trigger = view.getByRole('button', { name: /languagePicker\.label/ })
  fireEvent.click(trigger)
  return { view, trigger, onChange, search: view.getByPlaceholderText('languagePicker.search') }
}

describe('the language picker', () => {
  it('opens on a fresh search with its input focused, and clears the search on close', () => {
    const { view, trigger, search } = openPicker()
    expect(document.activeElement).toBe(search)
    fireEvent.change(search, { target: { value: 'ger' } })
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(view.queryByPlaceholderText('languagePicker.search')).toBeNull()
    fireEvent.click(trigger)
    expect(view.getByPlaceholderText('languagePicker.search')).toHaveProperty('value', '')
  })

  it('closes on a click outside and stays open on a click inside', () => {
    const { view, search } = openPicker()
    fireEvent.mouseDown(search)
    expect(view.queryByPlaceholderText('languagePicker.search')).not.toBeNull()
    fireEvent.mouseDown(document.body)
    expect(view.queryByPlaceholderText('languagePicker.search')).toBeNull()
  })

  it('marks the selected language and picks the highlighted match with Enter', () => {
    const { view, search, onChange } = openPicker()
    const selected = view.getByRole('button', { name: /^French/ })
    expect(selected.textContent).toContain('✓')
    fireEvent.change(search, { target: { value: 'ger' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('de')
    expect(view.queryByPlaceholderText('languagePicker.search')).toBeNull()
  })
})
