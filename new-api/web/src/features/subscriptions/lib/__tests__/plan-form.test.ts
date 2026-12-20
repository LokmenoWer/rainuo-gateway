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
import { expect, test } from 'vitest'

import {
  formValuesToPlanPayload,
  PLAN_FORM_DEFAULTS,
  planToFormValues,
} from '../plan-form'

test('preserves a prerequisite when editing a plan and allows clearing it', () => {
  const plan = {
    ...PLAN_FORM_DEFAULTS,
    title: 'Pro',
    id: 2,
    currency: 'USD',
    required_plan_id: 1,
    quota_windows: [],
    billing_ratio_override: null,
  }
  const form = planToFormValues(plan)
  expect(formValuesToPlanPayload(form).plan.required_plan_id).toBe(1)
  expect(
    formValuesToPlanPayload({ ...form, required_plan_id: 0 }).plan
      .required_plan_id
  ).toBe(0)
  expect(
    planToFormValues({ ...plan, required_plan_id: undefined }).required_plan_id
  ).toBe(0)
})
