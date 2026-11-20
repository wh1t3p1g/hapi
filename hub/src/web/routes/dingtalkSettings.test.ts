import { afterEach, describe, expect, it, mock } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { getSettingsFile, readSettingsOrThrow, writeSettings } from '../../config/settings'
import { DingTalkNotifications } from '../../dingtalk/notifications'
import type { Session } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { createDingTalkSettingsRoutes } from './dingtalkSettings'

const WEBHOOK = 'https://oapi.dingtalk.com/robot/send?access_token=private-token'
const SECRET = 'SEC-private'
const PATH = '/api/dingtalk-settings'
const originalFetch = globalThis.fetch
const directories: string[] = []

afterEach(async () => {
    globalThis.fetch = originalFetch
    await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function setup(namespace = 'default', initial?: ConstructorParameters<typeof DingTalkNotifications>[1]) {
    const dir = await mkdtemp(join(tmpdir(), 'hapi-dingtalk-settings-'))
    directories.push(dir)
    const settingsFile = getSettingsFile(dir)
    const notifications = new DingTalkNotifications({
        settingsFile,
        publicUrl: 'https://hapi.example.com'
    }, initial)
    const app = new Hono<WebAppEnv>()
    app.use('*', async (context, next) => {
        context.set('namespace', namespace)
        await next()
    })
    app.route('/api', createDingTalkSettingsRoutes(notifications))
    return {
        app,
        settingsFile,
        notifications,
        patch: (body: object) => app.request(PATH, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    }
}

const session: Session = {
    id: 'session-1',
    namespace: 'team',
    seq: 1,
    createdAt: 0,
    updatedAt: 0,
    active: true,
    activeAt: 0,
    metadata: null,
    metadataVersion: 0,
    agentState: null,
    agentStateVersion: 0,
    thinking: false,
    thinkingAt: 0,
    model: null,
    modelReasoningEffort: null,
    effort: null,
    serviceTier: null
}

describe('DingTalk settings', () => {
    it('restricts status and updates to the hub owner', async () => {
        const { app, patch, settingsFile } = await setup('tenant')
        expect((await app.request(PATH)).status).toBe(403)
        expect((await patch({ webhookUrl: WEBHOOK })).status).toBe(403)
        expect(await readSettingsOrThrow(settingsFile)).toEqual({})
    })

    it('persists credentials without returning them and updates the running channel', async () => {
        const { app, patch, settingsFile, notifications } = await setup()
        await writeSettings(settingsFile, { sessionSummaryInChat: true })
        const fetchMock = mock(async (_url: URL) => Response.json({ errcode: 0 }))
        globalThis.fetch = fetchMock as unknown as typeof fetch

        await notifications.sendReady(session)
        expect(fetchMock).not.toHaveBeenCalled()

        const update = await patch({ webhookUrl: ` ${WEBHOOK} `, signingSecret: SECRET, namespace: 'team' })
        expect(update.status).toBe(200)
        const statusResponse = await app.request(PATH)
        expect(statusResponse.headers.get('cache-control')).toBe('no-store')
        const status = {
            enabled: true,
            webhookConfigured: true,
            signingSecretConfigured: true,
            namespace: 'team',
            locked: { webhookUrl: false, signingSecret: false, namespace: false }
        }
        expect(await update.json()).toEqual(status)
        expect(await statusResponse.json()).toEqual(status)
        expect(await readSettingsOrThrow(settingsFile)).toEqual({
            sessionSummaryInChat: true,
            dingtalkWebhookUrl: WEBHOOK,
            dingtalkWebhookSecret: SECRET,
            dingtalkNamespace: 'team'
        })

        await notifications.sendReady({ ...session, namespace: 'default' })
        await notifications.sendReady(session)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][0].searchParams.has('sign')).toBe(true)

        expect((await patch({ signingSecret: null })).status).toBe(200)
        await notifications.sendReady(session)
        expect(fetchMock.mock.calls[1][0].searchParams.has('sign')).toBe(false)

        expect((await patch({ webhookUrl: null })).status).toBe(200)
        await notifications.sendReady(session)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect((await readSettingsOrThrow(settingsFile)).dingtalkWebhookUrl).toBeUndefined()
    })

    it('retains the active destination when validation fails', async () => {
        const { app, patch, settingsFile, notifications } = await setup()
        expect((await patch({ webhookUrl: WEBHOOK, namespace: 'team' })).status).toBe(200)
        const rejected = await patch({ webhookUrl: 'https://other.example/SECRET', namespace: 'other' })
        expect(rejected.status).toBe(400)
        expect(await rejected.json()).toMatchObject({ code: 'dingtalk_invalid_webhook' })
        expect((await readSettingsOrThrow(settingsFile)).dingtalkWebhookUrl).toBe(WEBHOOK)
        expect(await (await app.request(PATH)).json()).toMatchObject({ enabled: true, namespace: 'team' })

        const fetchMock = mock(async (_url: URL) => Response.json({ errcode: 0 }))
        globalThis.fetch = fetchMock as unknown as typeof fetch
        await notifications.sendReady(session)
        expect(fetchMock.mock.calls[0][0].href).toBe(WEBHOOK)
    })

    it('keeps environment overrides locked while allowing edits to other fields', async () => {
        const { patch, settingsFile } = await setup('default', {
            webhookUrl: WEBHOOK,
            locked: { webhookUrl: true, signingSecret: false, namespace: false }
        })
        const forbidden = await patch({ webhookUrl: null, namespace: 'other' })
        expect(forbidden.status).toBe(409)
        expect(await readSettingsOrThrow(settingsFile)).toEqual({})
        const update = await patch({ signingSecret: SECRET })
        expect(update.status).toBe(200)
        expect(await update.json()).toMatchObject({ enabled: true, signingSecretConfigured: true, locked: { webhookUrl: true } })
        expect(await readSettingsOrThrow(settingsFile)).toEqual({ dingtalkWebhookSecret: SECRET })
    })

    it('merges concurrent partial updates before changing the live channel', async () => {
        const { patch, app, settingsFile } = await setup()
        const replies = await Promise.all([
            patch({ webhookUrl: WEBHOOK }),
            patch({ signingSecret: SECRET, namespace: 'team' })
        ])
        expect(replies.map((reply) => reply.status)).toEqual([200, 200])
        expect(await (await app.request(PATH)).json()).toMatchObject({
            enabled: true, signingSecretConfigured: true, namespace: 'team'
        })
        expect(await readSettingsOrThrow(settingsFile)).toEqual({
            dingtalkWebhookUrl: WEBHOOK, dingtalkWebhookSecret: SECRET, dingtalkNamespace: 'team'
        })
    })
})
