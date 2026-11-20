import { UpdateDingTalkSettingsRequestSchema } from '@hapi/protocol/apiTypes'
import { Hono } from 'hono'
import { InvalidDingTalkWebhookError } from '../../dingtalk/channel'
import { DingTalkSettingsLockedError, type DingTalkNotifications } from '../../dingtalk/notifications'
import { DEFAULT_NAMESPACE } from '../../utils/accessToken'
import type { WebAppEnv } from '../middleware/auth'

export function createDingTalkSettingsRoutes(notifications: DingTalkNotifications): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()

    app.use('/dingtalk-settings', async (context, next) => {
        context.header('Cache-Control', 'no-store')
        if (context.get('namespace') !== DEFAULT_NAMESPACE) {
            return context.json({ error: 'DingTalk settings are only available to the hub owner' }, 403)
        }
        return await next()
    })

    app.get('/dingtalk-settings', (context) => context.json(notifications.getStatus()))

    app.patch('/dingtalk-settings', async (context) => {
        const parsed = UpdateDingTalkSettingsRequestSchema.safeParse(await context.req.json().catch(() => null))
        if (!parsed.success) {
            return context.json({ error: 'Invalid DingTalk settings' }, 400)
        }

        try {
            return context.json(await notifications.update(parsed.data))
        } catch (error) {
            if (error instanceof InvalidDingTalkWebhookError) {
                return context.json({ error: error.message, code: 'dingtalk_invalid_webhook' }, 400)
            }
            if (error instanceof DingTalkSettingsLockedError) {
                return context.json({ error: error.message, code: 'dingtalk_settings_locked' }, 409)
            }
            return context.json({ error: 'Could not save DingTalk settings' }, 500)
        }
    })

    return app
}
