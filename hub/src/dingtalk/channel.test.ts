import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { Session } from '../sync/syncEngine'
import { DingTalkChannel } from './channel'

const WEBHOOK = 'https://oapi.dingtalk.com/robot/send?access_token=test-token'
const PUBLIC_URL = 'https://hapi.example.com'
const originalFetch = globalThis.fetch

function mockWebhook(response: () => Promise<Response> = async () => Response.json({ errcode: 0 })) {
    const fetchMock = mock((_url: URL, _init: RequestInit) => response())
    globalThis.fetch = fetchMock as unknown as typeof fetch
    return fetchMock
}

function createSession(overrides: Partial<Session> = {}): Session {
    return {
        id: 'session-1',
        namespace: 'default',
        seq: 1,
        createdAt: 0,
        updatedAt: 0,
        active: true,
        activeAt: 0,
        metadata: { path: '/workspace/project', host: 'host', name: 'Review build', flavor: 'codex' },
        metadataVersion: 0,
        agentState: null,
        agentStateVersion: 0,
        thinking: false,
        thinkingAt: 0,
        model: null,
        modelReasoningEffort: null,
        effort: null,
        serviceTier: null,
        ...overrides
    }
}

describe('DingTalkChannel', () => {
    afterEach(() => {
        globalThis.fetch = originalFetch
        mock.restore()
    })

    it('sends a clickable review reminder without exposing a prompt-derived title', async () => {
        const fetchMock = mockWebhook()
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)

        await channel.sendReady(createSession({
            id: 'a1b2c3d4-0528-45af-8017-3239a39d9be4',
            metadata: { path: '/workspace/project', host: 'host', name: 'Private initial prompt', flavor: 'codex' }
        }))

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [[url, init]] = fetchMock.mock.calls
        expect(url.href).toBe(WEBHOOK)
        expect(init.method).toBe('POST')
        expect(init.redirect).toBe('error')
        expect(init.signal).toBeInstanceOf(AbortSignal)
        expect(init.headers).toEqual({ 'content-type': 'application/json' })
        expect(JSON.parse(String(init.body))).toEqual({
            msgtype: 'link',
            link: {
                title: 'HAPI 结果待查看',
                text: 'Codex · 会话 a1b2c3d4\n请打开会话查看本轮结果。',
                picUrl: '',
                messageUrl: `${PUBLIC_URL}/sessions/a1b2c3d4-0528-45af-8017-3239a39d9be4`
            }
        })
    })

    it.each([
        ['Edit', 'HAPI 会话需要审批'],
        ['AskUserQuestion', 'HAPI 会话需要输入'],
        ['functions.request_user_input', 'HAPI 会话需要输入'],
        ['CursorAskQuestion', 'HAPI 会话需要输入']
    ])('distinguishes %s without sharing request arguments', async (tool, title) => {
        const fetchMock = mockWebhook()
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)
        const session = createSession({
            agentState: {
                requests: { request: { tool, arguments: { secret: 'do-not-share' }, createdAt: 0 } }
            }
        })

        await channel.sendReady(session)
        await channel.sendPermissionRequest(session)

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [[, init]] = fetchMock.mock.calls
        expect(JSON.parse(String(init.body)).link.title).toBe(title)
        expect(String(init.body)).not.toContain('do-not-share')
    })

    it('shows both required actions when approval and input are pending', async () => {
        const fetchMock = mockWebhook()
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)

        await channel.sendPermissionRequest(createSession({
            agentState: {
                requests: {
                    approval: { tool: 'Edit', arguments: {}, createdAt: 0 },
                    question: { tool: 'request_user_input', arguments: {}, createdAt: 1 }
                }
            }
        }))

        const [[, init]] = fetchMock.mock.calls
        expect(JSON.parse(String(init.body)).link.text).toContain('审批并补充输入')
    })

    it('sends only successful session completion events, including after deactivation', async () => {
        const fetchMock = mockWebhook()
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)
        const session = createSession({ active: false })

        await channel.sendSessionCompletion(session, 'error')
        await channel.sendReady(session)
        await channel.sendSessionCompletion(session, 'completed')

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [[, init]] = fetchMock.mock.calls
        expect(JSON.parse(String(init.body)).link.title).toBe('HAPI 会话已完成')
    })

    it('sends only sessions in the configured namespace', async () => {
        const fetchMock = mockWebhook()
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL, null, 'team')
        const other = createSession({
            agentState: { requests: { edit: { tool: 'Edit', arguments: {}, createdAt: 0 } } }
        })

        await channel.sendReady(createSession())
        await channel.sendPermissionRequest(other)
        await channel.sendSessionCompletion(other, 'completed')
        await channel.sendPermissionRequest(createSession({ namespace: 'team' }))
        expect(fetchMock).not.toHaveBeenCalled()

        await channel.sendReady(createSession({ namespace: 'team' }))
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('signs the webhook request with a millisecond timestamp', async () => {
        const fetchMock = mockWebhook()
        spyOn(Date, 'now').mockReturnValue(1700000000000)
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL, 'SEC-test')

        await channel.sendReady(createSession())

        const [[url]] = fetchMock.mock.calls
        expect(url.searchParams.get('access_token')).toBe('test-token')
        expect(url.searchParams.get('timestamp')).toBe('1700000000000')
        expect(url.searchParams.get('sign')).toBe('Sf/ft2shUSqoR1REF+DS39IoTlwQRyDPwfM8S94ODOc=')
    })

    it.each([
        ['https://example.com/robot/send?access_token=test-token'],
        ['http://oapi.dingtalk.com/robot/send?access_token=test-token'],
        ['https://oapi.dingtalk.com/robot/send'],
        ['test-token']
    ])('rejects an invalid webhook without echoing its value', (url) => {
        expect(() => new DingTalkChannel(url, PUBLIC_URL)).toThrow(
            /^DingTalk webhook must be an HTTPS URL for oapi\.dingtalk\.com\/robot\/send with an access_token$/
        )
    })

    it('reports API errors without including the response message or access token', async () => {
        mockWebhook(async () => Response.json({ errcode: 310000, errmsg: WEBHOOK }))
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)

        await expect(channel.sendReady(createSession())).rejects.toThrow(/^DingTalk rejected the message \(errcode 310000\)$/)
    })

    it('reports HTTP errors without including the response body', async () => {
        mockWebhook(async () => new Response(WEBHOOK, { status: 503 }))
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)

        await expect(channel.sendReady(createSession())).rejects.toThrow(/^DingTalk webhook returned HTTP 503$/)
    })

    it('reports a failed fetch without including its URL', async () => {
        mockWebhook(async () => { throw new Error(WEBHOOK) })
        const channel = new DingTalkChannel(WEBHOOK, PUBLIC_URL)

        await expect(channel.sendReady(createSession())).rejects.toThrow(/^DingTalk webhook request failed$/)
    })
})
