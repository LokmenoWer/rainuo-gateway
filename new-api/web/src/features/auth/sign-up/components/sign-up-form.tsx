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
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Gift,
  Headphones,
  Loader2,
  ShieldCheck,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { PasswordInput } from '@/components/password-input'
import { Turnstile } from '@/components/turnstile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  register,
  validateInviteCode,
  wechatLoginByCode,
} from '@/features/auth/api'
import { LegalConsent } from '@/features/auth/components/legal-consent'
import { OAuthProviders } from '@/features/auth/components/oauth-providers'
import { registerFormSchema } from '@/features/auth/constants'
import { useAuthRedirect } from '@/features/auth/hooks/use-auth-redirect'
import { useEmailVerification } from '@/features/auth/hooks/use-email-verification'
import { useTurnstile } from '@/features/auth/hooks/use-turnstile'
import {
  getAffiliateCode,
  saveAffiliateCode,
} from '@/features/auth/lib/storage'
import type {
  InviteBrandingDTO,
  InviteValidationResponse,
} from '@/features/auth/types'
import { useDebounce } from '@/hooks/use-debounce'
import { useStatus } from '@/hooks/use-status'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

function getBrandMonogram(brandName: string): string {
  const parts = brandName
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0)
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 1)}${parts[1].slice(0, 1)}`.toUpperCase()
  }
  return brandName.trim().slice(0, 2).toUpperCase()
}

function isHttpsLogoUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > 512 || /[\r\n\t "'<>]/.test(trimmed)) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.length > 0 &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

function EnterpriseCoBrandedCard({ branding }: { branding: InviteBrandingDTO }) {
  const { t } = useTranslation()
  const [logoLoadFailed, setLogoLoadFailed] = useState(false)
  const logoUrl = branding.logo_url?.trim() || ''
  const showLogoImage = isHttpsLogoUrl(logoUrl) && !logoLoadFailed
  const monogram = getBrandMonogram(branding.brand_name)

  useEffect(() => {
    setLogoLoadFailed(false)
  }, [logoUrl])

  return (
    <div
      data-testid='enterprise-partner-card'
      className='border-border bg-card relative overflow-hidden rounded-[2px] border p-3.5 shadow-[3px_3px_0_0_rgba(11,11,10,0.08)] dark:shadow-[3px_3px_0_0_rgba(255,215,0,0.12)]'
    >
      <div className='bg-[var(--lyber-accent,#ffd700)] absolute inset-y-0 left-0 w-1' />
      <div className='flex items-start gap-3 pl-1.5'>
        {showLogoImage ? (
          <img
            src={logoUrl}
            alt={branding.brand_name}
            referrerPolicy='no-referrer'
            onError={() => setLogoLoadFailed(true)}
            className='border-border size-11 shrink-0 rounded-[2px] border bg-white object-contain p-1'
          />
        ) : (
          <div
            aria-hidden='true'
            className='flex size-11 shrink-0 items-center justify-center rounded-[2px] border border-[#0b0b0a]/20 bg-[#0b0b0a] font-mono text-sm font-bold tracking-[0.06em] text-[#ffd700] uppercase dark:bg-[#ffd700] dark:text-[#0b0b0a]'
          >
            {monogram || <Building2 className='size-5' />}
          </div>
        )}

        <div className='min-w-0 flex-1 space-y-1.5'>
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='font-display truncate text-sm font-bold tracking-[-0.02em]'>
              {branding.brand_name}
            </span>
            {branding.verified ? (
              <span className='inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-[#0b0b0a] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.06em] text-[#ffd700] uppercase dark:bg-[#ffd700] dark:text-[#0b0b0a]'>
                <BadgeCheck className='size-3' aria-hidden='true' />
                {t('Verified Enterprise Partner')}
              </span>
            ) : null}
          </div>

          {branding.welcome_text ? (
            <p className='text-muted-foreground text-xs leading-relaxed'>
              {branding.welcome_text}
            </p>
          ) : null}

          {branding.support_contact ? (
            <div className='text-muted-foreground flex items-center gap-1.5 font-mono text-[11px]'>
              <Headphones className='size-3 shrink-0' aria-hidden='true' />
              <span className='truncate'>
                {t('Partner Support: {{contact}}', {
                  contact: branding.support_contact,
                })}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function getInitialInviteCode(): string {
  if (typeof window === 'undefined') return ''
  const affFromQuery = new URLSearchParams(window.location.search)
    .get('aff')
    ?.trim()
  if (affFromQuery) return affFromQuery
  return getAffiliateCode().trim()
}

export function SignUpForm({
  className,
  ...props
}: React.HTMLAttributes<HTMLFormElement>) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)
  const [verificationCode, setVerificationCode] = useState('')
  const [inviteCode, setInviteCode] = useState<string>(getInitialInviteCode)
  const [inviteValidation, setInviteValidation] =
    useState<InviteValidationResponse | null>(null)
  const [isValidatingInvite, setIsValidatingInvite] = useState(false)
  const [agreedToLegal, setAgreedToLegal] = useState(false)
  const [wechatCode, setWeChatCode] = useState('')
  const [isWeChatDialogOpen, setIsWeChatDialogOpen] = useState(false)
  const [isWeChatSubmitting, setIsWeChatSubmitting] = useState(false)
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0)
  const legalConsentErrorMessage = t('Please agree to the legal terms first')

  const { status } = useStatus()
  const {
    isTurnstileEnabled,
    turnstileSiteKey,
    turnstileToken,
    setTurnstileToken,
    validateTurnstile,
  } = useTurnstile()
  const { redirectToLogin, handleLoginResult } = useAuthRedirect()
  const {
    isSending: isSendingCode,
    secondsLeft,
    isActive,
    sendCode,
  } = useEmailVerification({
    turnstileToken,
    validateTurnstile,
  })

  const form = useForm<z.infer<typeof registerFormSchema>>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      username: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  })

  const emailValue = form.watch('email')
  const emailVerificationRequired = !!status?.email_verification
  const hasUserAgreement = Boolean(status?.user_agreement_enabled)
  const hasPrivacyPolicy = Boolean(status?.privacy_policy_enabled)
  const requiresLegalConsent = hasUserAgreement || hasPrivacyPolicy
  const oauthRegisterEnabled =
    status?.oauth_register_enabled ??
    status?.data?.oauth_register_enabled ??
    true
  const affiliateEnabled =
    status?.affiliate_enabled ?? status?.data?.affiliate_enabled ?? true
  const inviteOnlyRegister = Boolean(
    status?.invite_only_register ?? status?.data?.invite_only_register
  )
  const trimmedInviteCode = inviteCode.trim()
  const debouncedInviteCode = useDebounce(trimmedInviteCode, 350)
  const showInviteCodeField =
    affiliateEnabled || inviteOnlyRegister || trimmedInviteCode.length > 0
  const hasWeChatLogin = Boolean(status?.wechat_login)
  const turnstileReady = !isTurnstileEnabled || Boolean(turnstileToken)

  const wechatQrCodeUrl = useMemo(() => {
    return (
      status?.wechat_qrcode ||
      status?.wechat_qr_code ||
      status?.wechat_qrcode_image_url ||
      status?.wechat_qr_code_image_url ||
      status?.wechat_account_qrcode_image_url ||
      status?.WeChatAccountQRCodeImageURL ||
      status?.data?.wechat_qrcode ||
      status?.data?.WeChatAccountQRCodeImageURL ||
      ''
    )
  }, [status])

  useEffect(() => {
    if (requiresLegalConsent) {
      setAgreedToLegal(false)
    } else {
      setAgreedToLegal(true)
    }
  }, [requiresLegalConsent])

  useEffect(() => {
    saveAffiliateCode(trimmedInviteCode)
  }, [trimmedInviteCode])

  useEffect(() => {
    if (!debouncedInviteCode) {
      setInviteValidation(null)
      setIsValidatingInvite(false)
      return
    }

    const controller = new AbortController()
    let active = true
    setIsValidatingInvite(true)

    const validate = async () => {
      try {
        const res = await validateInviteCode(
          debouncedInviteCode,
          controller.signal
        )
        if (!active) return
        if (res?.success && res.data) {
          setInviteValidation(res.data)
        } else {
          setInviteValidation({
            valid: false,
            code: debouncedInviteCode,
            code_type: '',
            inviter_display_name: '',
            grant_agent_tier: 0,
            invitee_bonus_quota: 0,
            invite_only_register: inviteOnlyRegister,
            reason:
              res?.message || 'Invitation code is invalid or unavailable',
          })
        }
      } catch {
        if (!active || controller.signal.aborted) return
        setInviteValidation(null)
      } finally {
        if (active) {
          setIsValidatingInvite(false)
        }
      }
    }

    void validate()

    return () => {
      active = false
      controller.abort()
    }
  }, [debouncedInviteCode, inviteOnlyRegister])

  const effectiveInviteValidation =
    inviteValidation && inviteValidation.code === trimmedInviteCode
      ? inviteValidation
      : null

  async function onSubmit(data: z.infer<typeof registerFormSchema>) {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }

    if (inviteOnlyRegister && !trimmedInviteCode) {
      toast.error(t('Please enter an invitation code'))
      return
    }

    if (
      trimmedInviteCode &&
      effectiveInviteValidation &&
      !effectiveInviteValidation.valid
    ) {
      toast.error(
        t(
          effectiveInviteValidation.reason ||
            'Invitation code is invalid or unavailable'
        )
      )
      return
    }

    // Validate email verification if required
    if (emailVerificationRequired) {
      if (!data.email) {
        toast.error(t('Please enter your email'))
        return
      }
      if (!verificationCode) {
        toast.error(t('Please enter the verification code'))
        return
      }
    }

    if (!validateTurnstile()) return

    setIsLoading(true)
    try {
      const res = await register({
        username: data.username,
        password: data.password,
        email: data.email || undefined,
        verification_code: verificationCode || undefined,
        aff_code: trimmedInviteCode || undefined,
        turnstile: turnstileToken,
      })

      if (res?.success) {
        toast.success(t('Account created! Please sign in'))
        redirectToLogin()
      } else {
        handleServerError(createServerError(res, t('Failed to create account')))
      }
    } catch (error) {
      handleServerError(
        AuthOperationError.from(error, t('Failed to create account'))
      )
    } finally {
      setIsLoading(false)
    }
  }

  async function handleSendVerificationCode() {
    if (await sendCode(emailValue || '')) {
      setTurnstileToken('')
      setTurnstileWidgetKey((current) => current + 1)
    }
  }

  const handleOpenWeChatDialog = () => {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }

    setIsWeChatDialogOpen(true)
  }

  const handleWeChatDialogChange = (open: boolean) => {
    setIsWeChatDialogOpen(open)
    if (!open) {
      setWeChatCode('')
      setIsWeChatSubmitting(false)
    }
  }

  async function handleWeChatLogin() {
    if (!wechatCode.trim()) {
      toast.error(t('Please enter the verification code'))
      return
    }

    setIsWeChatSubmitting(true)
    try {
      const res = await wechatLoginByCode(
        wechatCode,
        trimmedInviteCode || undefined
      )
      if (res?.success) {
        handleWeChatDialogChange(false)
        if (await handleLoginResult(res.data)) {
          toast.success(t('Signed in via WeChat'))
        }
      } else {
        handleServerError(createServerError(res, t('Login failed')))
      }
    } catch (error: unknown) {
      handleServerError(
        new AuthOperationError(t('Login failed'), undefined, { cause: error })
      )
    } finally {
      setIsWeChatSubmitting(false)
    }
  }

  let verificationCodeAction: ReactNode = t('Send code')
  if (isActive) {
    verificationCodeAction = t('Resend ({{seconds}}s)', {
      seconds: secondsLeft,
    })
  } else if (isSendingCode) {
    verificationCodeAction = <Loader2 className='h-4 w-4 animate-spin' />
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn('grid gap-4', className)}
        {...props}
      >
        {!isValidatingInvite &&
        effectiveInviteValidation?.valid &&
        effectiveInviteValidation.branding ? (
          <EnterpriseCoBrandedCard
            branding={effectiveInviteValidation.branding}
          />
        ) : null}

        {/* Username Field */}
        <FormField
          control={form.control}
          name='username'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Username')}</FormLabel>
              <FormControl>
                <Input placeholder={t('Enter your username')} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Password Field */}
        <FormField
          control={form.control}
          name='password'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Password')}</FormLabel>
              <FormControl>
                <PasswordInput
                  placeholder={t('Enter password (8–128 characters)')}
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Confirm Password Field */}
        <FormField
          control={form.control}
          name='confirmPassword'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Confirm password')}</FormLabel>
              <FormControl>
                <PasswordInput placeholder={t('Confirm password')} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Email Verification Section */}
        {emailVerificationRequired && (
          <>
            {/* Email Field */}
            <FormField
              control={form.control}
              name='email'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Email (required for verification)')}
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('name@example.com')}
                      type='email'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Verification Code Field */}
            <div className='flex items-end gap-2'>
              <div className='flex-1'>
                <Input
                  placeholder={t('Verification code')}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value)}
                />
              </div>
              <Button
                variant='outline'
                type='button'
                disabled={
                  isLoading ||
                  isSendingCode ||
                  isActive ||
                  !emailValue ||
                  !turnstileReady
                }
                onClick={handleSendVerificationCode}
              >
                {verificationCodeAction}
              </Button>
            </div>
          </>
        )}

        {/* Invitation Code Field */}
        {showInviteCodeField && (
          <div className='grid gap-2'>
            <div className='flex items-center justify-between gap-2'>
              <Label htmlFor='sign-up-invite-code'>
                {t('Invitation code')}
              </Label>
              <span className='text-muted-foreground font-mono text-[11px] tracking-[0.06em] uppercase'>
                {inviteOnlyRegister ? t('Required') : t('Optional')}
              </span>
            </div>
            <Input
              id='sign-up-invite-code'
              value={inviteCode}
              onChange={(event) => setInviteCode(event.target.value)}
              placeholder={t('Enter invitation code')}
              autoComplete='off'
              required={inviteOnlyRegister}
              aria-invalid={
                effectiveInviteValidation != null &&
                !effectiveInviteValidation.valid
              }
              className='rounded-[2px] font-mono text-sm'
            />
            <div aria-live='polite' className='min-h-4'>
              {isValidatingInvite && trimmedInviteCode ? (
                <div className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                  <Loader2
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                  <span>{t('Checking invitation code...')}</span>
                </div>
              ) : null}

              {!isValidatingInvite && effectiveInviteValidation?.valid ? (
                <div className='border-border bg-muted/40 flex flex-wrap items-center gap-1.5 rounded-[2px] border px-2.5 py-2 text-xs'>
                  <span className='text-success inline-flex items-center gap-1 font-medium'>
                    <CheckCircle2
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                    {t('Invited by {{name}}', {
                      name: effectiveInviteValidation.inviter_display_name,
                    })}
                  </span>
                  {effectiveInviteValidation.code_type === 'sub_agent_invite' &&
                  effectiveInviteValidation.grant_agent_tier > 0 ? (
                    <Badge
                      variant='default'
                      className='rounded-[2px] bg-[#0b0b0a] font-mono text-[10px] tracking-[0.06em] text-[#ffd700] uppercase dark:bg-[#ffd700] dark:text-[#0b0b0a]'
                    >
                      <ShieldCheck className='size-3' aria-hidden='true' />
                      {t('Grants Tier {{tier}} Agent', {
                        tier: effectiveInviteValidation.grant_agent_tier,
                      })}
                    </Badge>
                  ) : null}
                  {effectiveInviteValidation.invitee_bonus_quota > 0 ? (
                    <Badge
                      variant='secondary'
                      className='rounded-[2px] font-mono text-[10px] tabular-nums'
                    >
                      <Gift className='size-3' aria-hidden='true' />
                      {t('Bonus {{quota}}', {
                        quota: formatQuota(
                          effectiveInviteValidation.invitee_bonus_quota
                        ),
                      })}
                    </Badge>
                  ) : null}
                </div>
              ) : null}

              {!isValidatingInvite &&
              effectiveInviteValidation &&
              !effectiveInviteValidation.valid ? (
                <div className='border-destructive/30 bg-destructive/10 text-destructive flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1.5 text-xs'>
                  <AlertCircle
                    className='size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span>
                    {t(
                      effectiveInviteValidation.reason ||
                        'Invitation code is invalid or unavailable'
                    )}
                  </span>
                </div>
              ) : null}

              {!trimmedInviteCode && inviteOnlyRegister ? (
                <p className='text-muted-foreground text-xs'>
                  {t('An invitation code is required to register.')}
                </p>
              ) : null}
            </div>
          </div>
        )}

        {/* Turnstile */}
        {isTurnstileEnabled && (
          <div className='mt-2'>
            <Turnstile
              key={turnstileWidgetKey}
              siteKey={turnstileSiteKey}
              onVerify={setTurnstileToken}
            />
          </div>
        )}

        <LegalConsent
          status={status}
          checked={agreedToLegal}
          onCheckedChange={setAgreedToLegal}
          className='mt-1'
        />

        {/* Submit Button */}
        <Button
          type='submit'
          className='mt-2 w-full justify-center gap-2'
          disabled={
            isLoading ||
            (requiresLegalConsent && !agreedToLegal) ||
            !turnstileReady
          }
        >
          {isLoading ? <Loader2 className='h-4 w-4 animate-spin' /> : null}
          {t('Create account')}
        </Button>

        {oauthRegisterEnabled && (
          <OAuthProviders
            status={status}
            disabled={isLoading || (requiresLegalConsent && !agreedToLegal)}
            onWeChatLogin={hasWeChatLogin ? handleOpenWeChatDialog : undefined}
            isWeChatLoading={isWeChatSubmitting}
            className='pt-2'
          />
        )}
      </form>

      {hasWeChatLogin && (
        <Dialog
          open={isWeChatDialogOpen}
          onOpenChange={handleWeChatDialogChange}
          title={t('WeChat sign in')}
          description={t(
            'Scan the QR code to follow the official account and reply with “验证码” to receive your verification code.'
          )}
          contentClassName='max-w-sm'
          headerClassName='text-left'
          contentHeight='auto'
          bodyClassName='space-y-4'
          footer={
            <>
              <Button
                type='button'
                variant='outline'
                onClick={() => handleWeChatDialogChange(false)}
                disabled={isWeChatSubmitting}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='button'
                onClick={handleWeChatLogin}
                disabled={
                  isWeChatSubmitting ||
                  !wechatCode.trim() ||
                  (requiresLegalConsent && !agreedToLegal)
                }
                className='gap-2'
              >
                {isWeChatSubmitting ? (
                  <Loader2 className='h-4 w-4 animate-spin' />
                ) : null}
                {t('Confirm')}
              </Button>
            </>
          }
        >
          {wechatQrCodeUrl ? (
            <div className='flex justify-center'>
              <img
                src={wechatQrCodeUrl}
                alt={t('WeChat login QR code')}
                className='h-40 w-40 rounded-md border object-contain'
              />
            </div>
          ) : (
            <p className='text-muted-foreground text-sm'>
              {t('QR code is not configured. Please contact support.')}
            </p>
          )}
          <div className='grid gap-2'>
            <Label htmlFor='wechat-code'>{t('Verification code')}</Label>
            <Input
              id='wechat-code'
              placeholder={t('Enter the verification code')}
              value={wechatCode}
              onChange={(event) => setWeChatCode(event.target.value)}
              autoComplete='one-time-code'
            />
          </div>
        </Dialog>
      )}
    </Form>
  )
}
