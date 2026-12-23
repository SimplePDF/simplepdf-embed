// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LanguagePicker } from './language_picker'

const noop = (): void => {}

describe('the language picker', () => {
  it('opens on a fresh search with its input focused, and clears the search on close', () => {
    const view = render(<LanguagePicker value="en" onChange={noop} />)
    const trigger = view.getByRole('button', { name: /languagePicker\.label/ })
    fireEvent.click(trigger)
    const searchInput = view.getByPlaceholderText('languagePicker.search')
    expect(document.activeElement).toBe(searchInput)
    fireEvent.change(searchInput, { target: { value: 'fra' } })
    fireEvent.keyDown(searchInput, { key: 'Escape' })
    expect(view.queryByPlaceholderText('languagePicker.search')).toBeNull()
    fireEvent.click(trigger)
    expect(view.getByPlaceholderText('languagePicker.search')).toHaveProperty('value', '')
  })
})
