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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { AuthLayout } from '../auth-layout'
import { ForgotPasswordForm } from './components/forgot-password-form'

export function ForgotPassword() {
  const { t } = useTranslation()
  return (
    <AuthLayout>
      <div className='w-full space-y-6'>
        <div className='border-border space-y-2 border-b pb-4'>
          <h2 className='font-display text-center text-2xl font-extrabold tracking-[-0.03em] sm:text-left'>
            {t('Forgot password')}
          </h2>
          <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm'>
            <span>
              {t("Don't have an account?")}{' '}
              <Link
                to='/sign-up'
                className='text-foreground font-mono text-xs font-semibold tracking-[0.04em] underline underline-offset-4 hover:text-[var(--rainuo-accent)]'
              >
                {t('Sign up')}
              </Link>
              .
            </span>
            <Link
              to='/sign-in'
              className='text-foreground font-mono text-xs font-semibold tracking-[0.04em] underline underline-offset-4 hover:text-[var(--rainuo-accent)]'
            >
              {t('Back to login')}
            </Link>
          </div>
        </div>

        <ForgotPasswordForm className='space-y-0' />
      </div>
    </AuthLayout>
  )
}
