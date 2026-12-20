/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useController, useForm } from 'react-hook-form'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'

import { Input } from '@/components/ui/input'

import { positiveIntegerSchema, safeNumberFieldProps } from '../numeric-field'

const schema = z.object({
  limit: positiveIntegerSchema('Enter a positive limit'),
})

type Settings = z.infer<typeof schema>

function LimitForm({ onSave }: { onSave: (settings: Settings) => void }) {
  const form = useForm<Settings>({
    defaultValues: { limit: 7 },
    resolver: zodResolver(schema),
  })
  const { field, fieldState } = useController({
    name: 'limit',
    control: form.control,
  })

  return (
    <form onSubmit={form.handleSubmit((settings) => onSave(settings))}>
      <Input
        type='number'
        aria-label='Limit'
        aria-invalid={fieldState.invalid}
        {...safeNumberFieldProps(field)}
      />
      <button type='submit'>Save</button>
    </form>
  )
}

it('deletes the last digit with one Backspace and saves the replacement as a number', async () => {
  const user = userEvent.setup()
  const save = vi.fn()
  render(<LimitForm onSave={save} />)
  const limit = screen.getByRole('spinbutton', { name: 'Limit' })
  const submit = screen.getByRole('button', { name: 'Save' })

  await user.click(limit)
  await user.keyboard('{End}{Backspace}')
  expect(limit).toHaveDisplayValue('')
  expect(limit).toHaveFocus()

  await user.keyboard('4')
  expect(limit).toHaveValue(4)
  await user.click(submit)
  expect(save).toHaveBeenCalledExactlyOnceWith({ limit: 4 })
})

it('keeps a cleared required limit empty and blocks saving it', async () => {
  const user = userEvent.setup()
  const save = vi.fn()
  render(<LimitForm onSave={save} />)
  const limit = screen.getByRole('spinbutton', { name: 'Limit' })

  await user.click(limit)
  await user.keyboard('{End}{Backspace}')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => expect(limit).toHaveAttribute('aria-invalid', 'true'))
  expect(limit).toHaveDisplayValue('')
  expect(save).not.toHaveBeenCalled()
})
