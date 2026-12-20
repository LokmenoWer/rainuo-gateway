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
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export const DEFAULT_OPENAI_CYBER_MESSAGE =
  'This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request. To get authorized for security work, join the Trusted Access for Cyber program: https://chatgpt.com/cyber.'
export const DEFAULT_CLAUDE_CYBER_MESSAGE =
  "This request triggered restrictions on violative cyber content and was blocked under Anthropic's Usage Policy (https://www.anthropic.com/legal/aup). Start a new session to continue."
export const DEFAULT_GEMINI_CYBER_MESSAGE =
  'Request blocked: this conversation was flagged for potential cybersecurity risk under our safety policies. Please start a new conversation or rephrase your request.'

function buildProtocolPreviews(messages: {
  openai: string
  claude: string
  gemini: string
}) {
  const openAIMessage = messages.openai.trim() || DEFAULT_OPENAI_CYBER_MESSAGE
  const claudeMessage = messages.claude.trim() || DEFAULT_CLAUDE_CYBER_MESSAGE
  const geminiMessage = messages.gemini.trim() || DEFAULT_GEMINI_CYBER_MESSAGE

  const openAIChatJson = JSON.stringify(
    {
      error: {
        message: openAIMessage,
        type: 'invalid_request_error',
        param: null,
        code: 'cyber_policy',
      },
    },
    null,
    2
  )

  const createdEvent = JSON.stringify({
    type: 'response.created',
    sequence_number: 0,
    response: {
      id: 'resp_0000000000000000',
      object: 'response',
      status: 'in_progress',
      error: null,
    },
  })

  const failedEvent = JSON.stringify({
    type: 'response.failed',
    sequence_number: 1,
    response: {
      id: 'resp_0000000000000000',
      object: 'response',
      status: 'failed',
      error: {
        code: 'cyber_policy',
        message: openAIMessage,
      },
    },
  })

  const openAIResponsesSSE = `event: response.created\ndata: ${createdEvent}\n\nevent: response.failed\ndata: ${failedEvent}`

  const claudeJson = JSON.stringify(
    {
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message: claudeMessage,
      },
    },
    null,
    2
  )

  const geminiJson = JSON.stringify(
    {
      error: {
        code: 400,
        message: geminiMessage,
        status: 'INVALID_ARGUMENT',
      },
    },
    null,
    2
  )

  return {
    openAIChatJson,
    openAIResponsesSSE,
    claudeJson,
    geminiJson,
  }
}

type PreviewBlockProps = {
  value: string
  label: string
}

function PreviewBlock(props: PreviewBlockProps) {
  return (
    <div className='relative'>
      <CopyButton
        value={props.value}
        size='icon'
        variant='ghost'
        className='absolute top-2 right-2 size-7'
      />
      <pre
        role='region'
        aria-label={props.label}
        className='bg-muted/50 overflow-x-auto rounded-md border p-3 pr-11 font-mono text-xs break-words whitespace-pre-wrap'
      >
        <code>{props.value}</code>
      </pre>
    </div>
  )
}

type CyberAbusePreviewCardProps = {
  openaiMessage: string
  claudeMessage: string
  geminiMessage: string
}

export function CyberAbusePreviewCard(props: CyberAbusePreviewCardProps) {
  const { t } = useTranslation()
  const previewHeadingId = useId()

  const previews = useMemo(
    () =>
      buildProtocolPreviews({
        openai: props.openaiMessage,
        claude: props.claudeMessage,
        gemini: props.geminiMessage,
      }),
    [props.openaiMessage, props.claudeMessage, props.geminiMessage]
  )

  return (
    <div
      role='group'
      aria-labelledby={previewHeadingId}
      className='space-y-3 border-t pt-4'
    >
      <div className='space-y-1'>
        <h4 id={previewHeadingId} className='text-sm font-medium'>
          {t('Live Protocol Payload Preview')}
        </h4>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Read-only preview of the exact response sent to clients when a conversation is blocked (no gateway watermark).'
          )}
        </p>
      </div>

      <Tabs defaultValue='openai-chat'>
        <TabsList className='w-full flex-wrap justify-start'>
          <TabsTrigger value='openai-chat'>{t('OpenAI Chat JSON')}</TabsTrigger>
          <TabsTrigger value='openai-responses-sse'>
            {t('OpenAI Responses SSE')}
          </TabsTrigger>
          <TabsTrigger value='claude-json'>
            {t('Anthropic Claude JSON')}
          </TabsTrigger>
          <TabsTrigger value='gemini-json'>
            {t('Google Gemini JSON')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value='openai-chat' className='mt-2'>
          <PreviewBlock
            value={previews.openAIChatJson}
            label={t('OpenAI Chat JSON')}
          />
        </TabsContent>
        <TabsContent value='openai-responses-sse' className='mt-2'>
          <PreviewBlock
            value={previews.openAIResponsesSSE}
            label={t('OpenAI Responses SSE')}
          />
        </TabsContent>
        <TabsContent value='claude-json' className='mt-2'>
          <PreviewBlock
            value={previews.claudeJson}
            label={t('Anthropic Claude JSON')}
          />
        </TabsContent>
        <TabsContent value='gemini-json' className='mt-2'>
          <PreviewBlock
            value={previews.geminiJson}
            label={t('Google Gemini JSON')}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
