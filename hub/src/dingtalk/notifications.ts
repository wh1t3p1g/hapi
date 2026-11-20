import type { SessionEndReason } from '@hapi/protocol'
import type { DingTalkSettingsResponse, UpdateDingTalkSettingsRequest } from '@hapi/protocol/apiTypes'
import { updateSettings } from '../config/settings'
import type { NotificationChannel } from '../notifications/notificationTypes'
import type { Session } from '../sync/syncEngine'
import { DEFAULT_NAMESPACE } from '../utils/accessToken'
import { DingTalkChannel, InvalidDingTalkWebhookError } from './channel'

type DingTalkValues = {
    webhookUrl?: string | null
    signingSecret?: string | null
    namespace?: string | null
}

type EnvironmentLocks = DingTalkSettingsResponse['locked']
type DingTalkState = { channel: DingTalkChannel | null; status: DingTalkSettingsResponse }

const SETTING_KEYS = {
    webhookUrl: 'dingtalkWebhookUrl',
    signingSecret: 'dingtalkWebhookSecret',
    namespace: 'dingtalkNamespace'
} as const
const fields = ['webhookUrl', 'signingSecret', 'namespace'] as const

export class DingTalkSettingsLockedError extends Error {
    constructor() {
        super('DingTalk fields set by the hub environment are read-only')
    }
}

export class DingTalkNotifications implements NotificationChannel {
    private readonly locked: EnvironmentLocks
    private state: DingTalkState

    constructor(
        private readonly options: { settingsFile: string; publicUrl: string },
        private readonly initial: DingTalkValues & { locked?: EnvironmentLocks } = {}
    ) {
        this.locked = initial.locked ?? { webhookUrl: false, signingSecret: false, namespace: false }
        this.state = this.createState(initial, true)
    }

    getStatus(): DingTalkSettingsResponse {
        return this.state.status
    }

    async update(patch: UpdateDingTalkSettingsRequest): Promise<DingTalkSettingsResponse> {
        return await updateSettings(this.options.settingsFile, (current) => {
            const settings = { ...current }
            const effective: DingTalkValues = {}
            for (const field of fields) {
                const value = patch[field]
                const key = SETTING_KEYS[field]
                if (this.locked[field]) {
                    if (value !== undefined) throw new DingTalkSettingsLockedError()
                    effective[field] = this.initial[field]
                    continue
                }
                if (value === null) {
                    delete settings[key]
                } else if (value !== undefined) {
                    settings[key] = value
                }
                effective[field] = settings[key]
            }
            const next = this.createState(effective)
            return {
                settings,
                result: next.status,
                afterCommit: () => { this.state = next }
            }
        })
    }

    async sendReady(session: Session): Promise<void> {
        await this.state.channel?.sendReady(session)
    }

    async sendPermissionRequest(session: Session): Promise<void> {
        await this.state.channel?.sendPermissionRequest(session)
    }

    async sendSessionCompletion(session: Session, reason: SessionEndReason): Promise<void> {
        await this.state.channel?.sendSessionCompletion(session, reason)
    }

    private createState(values: DingTalkValues, allowInvalid = false): DingTalkState {
        const webhookUrl = typeof values.webhookUrl === 'string' ? values.webhookUrl.trim() : ''
        const signingSecret = typeof values.signingSecret === 'string' ? values.signingSecret.trim() || null : null
        const namespace = (typeof values.namespace === 'string' && values.namespace.trim()) || DEFAULT_NAMESPACE
        let channel: DingTalkChannel | null = null
        if (webhookUrl) {
            try {
                channel = new DingTalkChannel(webhookUrl, this.options.publicUrl, signingSecret, namespace)
            } catch (error) {
                if (!allowInvalid) throw error
                const reason = error instanceof InvalidDingTalkWebhookError ? error.message : 'invalid configuration'
                console.warn(`[Hub] DingTalk notifications: disabled (${reason})`)
            }
        }
        return {
            channel,
            status: {
                enabled: channel !== null,
                webhookConfigured: Boolean(webhookUrl),
                signingSecretConfigured: signingSecret !== null,
                namespace,
                locked: this.locked
            }
        }
    }
}
