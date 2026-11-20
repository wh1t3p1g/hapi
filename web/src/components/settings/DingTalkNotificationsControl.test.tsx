import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { DingTalkSettingsResponse } from '@hapi/protocol/apiTypes'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { I18nProvider } from '@/lib/i18n-context'
import { DingTalkNotificationsControl } from './DingTalkNotificationsControl'

const api = vi.hoisted(() => ({ getDingTalkSettings: vi.fn(), updateDingTalkSettings: vi.fn() }))
vi.mock('@/lib/app-context', () => ({ useAppContext: () => ({ api, baseUrl: 'https://hapi.example.com' }) }))

const initial: DingTalkSettingsResponse = {
    enabled: false,
    webhookConfigured: false,
    signingSecretConfigured: false,
    namespace: 'default',
    locked: { webhookUrl: false, signingSecret: false, namespace: false }
}

function renderControl() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><I18nProvider><DingTalkNotificationsControl /></I18nProvider></QueryClientProvider>)
}

describe('DingTalk notification settings', () => {
    beforeEach(() => {
        api.getDingTalkSettings.mockReset().mockResolvedValue(initial)
        api.updateDingTalkSettings.mockReset()
    })

    it('saves masked credentials, clears the draft, and displays the active status', async () => {
        api.updateDingTalkSettings.mockResolvedValue({ ...initial, enabled: true, webhookConfigured: true, signingSecretConfigured: true })
        renderControl()
        const webhook = await screen.findByLabelText('Webhook URL')
        const secret = screen.getByLabelText('Signing secret')
        expect(webhook).toHaveAttribute('type', 'password')
        expect(secret).toHaveAttribute('type', 'password')
        fireEvent.change(webhook, { target: { value: 'https://oapi.dingtalk.com/robot/send?access_token=test' } })
        fireEvent.change(secret, { target: { value: 'SEC-test' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(api.updateDingTalkSettings).toHaveBeenCalledWith({
            webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=test', signingSecret: 'SEC-test'
        }))
        expect(await screen.findByText('Saved. Changes are active.')).toBeInTheDocument()
        expect(screen.getByLabelText('Webhook URL')).toHaveValue('')
        expect(screen.getByLabelText('Signing secret')).toHaveValue('')
        expect(screen.getByRole('button', { name: 'Remove webhook' })).toBeEnabled()
    })

    it('shows environment-controlled fields as read-only and can clear an editable signing secret', async () => {
        const active = {
            ...initial, enabled: true, webhookConfigured: true, signingSecretConfigured: true,
            locked: { webhookUrl: true, signingSecret: false, namespace: true }
        }
        api.getDingTalkSettings.mockResolvedValue(active)
        api.updateDingTalkSettings.mockResolvedValue({ ...active, signingSecretConfigured: false })
        renderControl()
        expect(await screen.findByLabelText('Webhook URL')).toBeDisabled()
        expect(screen.getByLabelText('Namespace')).toBeDisabled()
        expect(screen.queryByRole('button', { name: 'Remove webhook' })).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('checkbox', { name: 'Remove saved signing secret' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(api.updateDingTalkSettings).toHaveBeenCalledWith({ signingSecret: null }))
    })

    it('explains invalid webhooks without echoing the submitted value', async () => {
        api.updateDingTalkSettings.mockRejectedValue(new ApiError('private details', 400, 'dingtalk_invalid_webhook'))
        renderControl()
        fireEvent.change(await screen.findByLabelText('Webhook URL'), { target: { value: 'https://invalid.example/private' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid DingTalk group robot webhook URL.')
        expect(screen.queryByText('private details')).not.toBeInTheDocument()
    })
})
