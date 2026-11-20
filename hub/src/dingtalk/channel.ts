import { createHmac } from 'node:crypto'
import { isObject, type SessionEndReason } from '@hapi/protocol'
import { getFirstPendingRequest, isInputRequestTool } from '../notifications/inputRequest'
import type { NotificationChannel } from '../notifications/notificationTypes'
import { getAgentName, getSessionName } from '../notifications/sessionInfo'
import type { Session } from '../sync/syncEngine'
import { DEFAULT_NAMESPACE } from '../utils/accessToken'

export class InvalidDingTalkWebhookError extends Error {
    constructor() {
        super('DingTalk webhook must be an HTTPS URL for oapi.dingtalk.com/robot/send with an access_token')
    }
}

export class DingTalkChannel implements NotificationChannel {
    private readonly webhook: URL
    private readonly publicOrigin: string

    constructor(
        webhookUrl: string,
        publicUrl: string,
        private readonly signingSecret: string | null = null,
        private readonly namespace: string = DEFAULT_NAMESPACE
    ) {
        const webhook = URL.parse(webhookUrl)
        if (
            !webhook
            || webhook.origin !== 'https://oapi.dingtalk.com'
            || webhook.pathname !== '/robot/send'
            || webhook.username
            || webhook.password
            || !webhook.searchParams.get('access_token')?.trim()
        ) {
            throw new InvalidDingTalkWebhookError()
        }
        const origin = URL.parse(publicUrl)
        if (origin?.protocol !== 'http:' && origin?.protocol !== 'https:') {
            throw new Error('DingTalk session links require a valid HTTP or HTTPS HAPI_PUBLIC_URL')
        }
        this.webhook = webhook
        this.publicOrigin = origin.origin
    }

    async sendReady(session: Session): Promise<void> {
        if (!session.active || session.namespace !== this.namespace || getFirstPendingRequest(session)) {
            return
        }
        await this.send(session, '结果待查看', '请打开会话查看本轮结果。')
    }

    async sendPermissionRequest(session: Session): Promise<void> {
        if (!session.active || session.namespace !== this.namespace) {
            return
        }
        const requests = Object.values(session.agentState?.requests ?? {})
        if (requests.length === 0) {
            return
        }

        const needsInput = requests.some((request) => isInputRequestTool(request.tool))
        if (!needsInput) {
            await this.send(session, '会话需要审批', '请打开会话处理权限请求。')
        } else if (requests.every((request) => isInputRequestTool(request.tool))) {
            await this.send(session, '会话需要输入', '请打开会话回答问题以继续。')
        } else {
            await this.send(session, '会话需要你处理', '请打开会话审批并补充输入。')
        }
    }

    async sendSessionCompletion(session: Session, reason: SessionEndReason): Promise<void> {
        if (session.namespace !== this.namespace || reason !== 'completed') {
            return
        }
        await this.send(session, '会话已完成', '请打开会话查看结果。')
    }

    private async send(session: Session, title: string, message: string): Promise<void> {
        const url = new URL(this.webhook)
        if (this.signingSecret) {
            const timestamp = String(Date.now())
            const signature = createHmac('sha256', this.signingSecret)
                .update(`${timestamp}\n${this.signingSecret}`)
                .digest('base64')
            url.searchParams.set('timestamp', timestamp)
            url.searchParams.set('sign', signature)
        }

        const name = Array.from(getSessionName(session).replace(/\s+/gu, ' ').trim()).slice(0, 80).join('')
        const sessionUrl = new URL(`/sessions/${encodeURIComponent(session.id)}`, this.publicOrigin)
        const signal = AbortSignal.timeout(5_000)
        const response = await fetch(url, {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                msgtype: 'link',
                link: {
                    title: `HAPI ${title}`,
                    text: `${getAgentName(session)} · ${name}\n${message}`,
                    picUrl: '',
                    messageUrl: sessionUrl.href
                }
            })
        }).catch(() => {
            throw new Error(signal.aborted ? 'DingTalk webhook request timed out' : 'DingTalk webhook request failed')
        })

        if (!response.ok) {
            throw new Error(`DingTalk webhook returned HTTP ${response.status}`)
        }
        const result: unknown = await response.json().catch(() => null)
        const code = isObject(result) ? result.errcode : undefined
        const numericCode = typeof code === 'string' && /^-?\d{1,10}$/.test(code) ? Number(code) : code
        if (typeof numericCode !== 'number' || !Number.isSafeInteger(numericCode)) {
            throw new Error('DingTalk webhook returned an invalid response')
        }
        if (numericCode !== 0) {
            throw new Error(`DingTalk rejected the message (errcode ${numericCode})`)
        }
    }
}
