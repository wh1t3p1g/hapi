import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { UpdateDingTalkSettingsRequest } from '@hapi/protocol/apiTypes'
import { useState } from 'react'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { useAppContext } from '@/lib/app-context'
import { queryKeys } from '@/lib/query-keys'
import { useTranslation } from '@/lib/use-translation'

const inputClass = 'block w-full rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] px-3 py-2 text-sm disabled:opacity-50'
const labelClass = 'grid gap-1 text-sm text-[var(--app-fg)]'
const hintClass = 'text-xs text-[var(--app-hint)]'

export function DingTalkNotificationsControl() {
    const { api, baseUrl } = useAppContext()
    const { t } = useTranslation()
    const queryClient = useQueryClient()
    const queryKey = queryKeys.dingtalkSettings(baseUrl)
    const query = useQuery({
        queryKey,
        queryFn: ({ signal }) => api?.getDingTalkSettings(signal) ?? Promise.reject(new Error('API unavailable')),
        enabled: Boolean(api),
        retry: false
    })
    const status = query.data
    const [webhookUrl, setWebhookUrl] = useState('')
    const [signingSecret, setSigningSecret] = useState('')
    const [namespaceDraft, setNamespaceDraft] = useState<string | null>(null)
    const [removeSecret, setRemoveSecret] = useState(false)
    const [saving, setSaving] = useState(false)
    const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null)

    const patch: UpdateDingTalkSettingsRequest = {}
    const namespace = namespaceDraft ?? status?.namespace ?? ''
    if (status) {
        if (!status.locked.webhookUrl && webhookUrl.trim()) patch.webhookUrl = webhookUrl.trim()
        if (!status.locked.signingSecret) {
            if (removeSecret) patch.signingSecret = null
            else if (signingSecret.trim()) patch.signingSecret = signingSecret.trim()
        }
        if (!status.locked.namespace && namespace.trim() && namespace.trim() !== status.namespace) {
            patch.namespace = namespace.trim()
        }
    }

    async function save(updates: UpdateDingTalkSettingsRequest) {
        if (!api || saving) return
        setSaving(true)
        setFeedback(null)
        try {
            const next = await api.updateDingTalkSettings(updates)
            await queryClient.cancelQueries({ queryKey, exact: true })
            queryClient.setQueryData(queryKey, next)
            setWebhookUrl('')
            setSigningSecret('')
            setNamespaceDraft(null)
            setRemoveSecret(false)
            setFeedback({ text: t('settings.dingtalk.saved') })
        } catch (error) {
            const code = error instanceof ApiError ? error.code : undefined
            setFeedback({
                text: code === 'dingtalk_invalid_webhook'
                    ? t('settings.dingtalk.invalidWebhook')
                    : code === 'dingtalk_settings_locked'
                        ? t('settings.dingtalk.envLocked')
                        : t('dialog.error.default'),
                error: true
            })
        } finally {
            setSaving(false)
        }
    }

    if (!api) return null

    return (
        <form className="space-y-3 px-3 py-3" onSubmit={(event) => {
            event.preventDefault()
            if (Object.keys(patch).length > 0) void save(patch)
        }}>
            <div>
                <h3 className="text-sm font-medium">{t('settings.dingtalk.title')}</h3>
                <p className={hintClass}>{t('settings.dingtalk.description')}</p>
            </div>
            {query.isError ? (
                <div className="flex flex-wrap items-center gap-2">
                    <p role="alert" className={hintClass}>{t('settings.dingtalk.loadFailed')}</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => { void query.refetch() }}>
                        {t('button.retry')}
                    </Button>
                </div>
            ) : null}
            {query.isPending ? <p role="status" className={hintClass}>{t('loading')}</p> : null}
            {status ? (
                <fieldset disabled={saving} className="space-y-3">
                    {status.webhookConfigured && !status.enabled ? (
                        <p role="alert" className={hintClass}>{t('settings.dingtalk.invalidConfig')}</p>
                    ) : null}
                    <label className={labelClass}>
                        <span>{t('settings.dingtalk.webhook')}</span>
                        <input
                            className={inputClass}
                            type="password"
                            autoComplete="off"
                            maxLength={4096}
                            placeholder={status.webhookConfigured ? t('settings.dingtalk.configured') : undefined}
                            value={webhookUrl}
                            disabled={status.locked.webhookUrl}
                            onChange={(event) => setWebhookUrl(event.target.value)}
                        />
                    </label>
                    {status.locked.webhookUrl ? <p className={hintClass}>{t('settings.dingtalk.envLocked')}</p> : null}
                    <label className={labelClass}>
                        <span>{t('settings.dingtalk.secret')}</span>
                        <input
                            className={inputClass}
                            type="password"
                            autoComplete="new-password"
                            maxLength={1024}
                            placeholder={t(status.signingSecretConfigured ? 'settings.dingtalk.configured' : 'settings.dingtalk.optional')}
                            value={signingSecret}
                            disabled={status.locked.signingSecret || removeSecret}
                            onChange={(event) => setSigningSecret(event.target.value)}
                        />
                    </label>
                    {status.locked.signingSecret ? <p className={hintClass}>{t('settings.dingtalk.envLocked')}</p> : null}
                    {status.signingSecretConfigured && !status.locked.signingSecret ? (
                        <label className="flex items-center gap-2 text-xs">
                            <input type="checkbox" checked={removeSecret} onChange={(event) => setRemoveSecret(event.target.checked)} />
                            {t('settings.dingtalk.removeSecret')}
                        </label>
                    ) : null}
                    <label className={labelClass}>
                        <span>{t('settings.dingtalk.namespace')}</span>
                        <input
                            className={inputClass}
                            type="text"
                            maxLength={256}
                            required
                            value={namespace}
                            disabled={status.locked.namespace}
                            onChange={(event) => setNamespaceDraft(event.target.value)}
                        />
                    </label>
                    {status.locked.namespace ? <p className={hintClass}>{t('settings.dingtalk.envLocked')}</p> : null}
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" size="sm" disabled={!namespace.trim() || Object.keys(patch).length === 0}>
                            {t('button.save')}
                        </Button>
                        {status.webhookConfigured && !status.locked.webhookUrl ? (
                            <Button type="button" variant="outline" size="sm" onClick={() => { void save({ webhookUrl: null }) }}>
                                {t('settings.dingtalk.removeWebhook')}
                            </Button>
                        ) : null}
                    </div>
                </fieldset>
            ) : null}
            {feedback ? <p className={hintClass} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p> : null}
        </form>
    )
}
