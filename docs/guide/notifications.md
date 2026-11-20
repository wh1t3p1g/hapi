---
description: "Get notified when HAPI sessions need input, request permission, fail or complete, via native push, Web Push, Telegram, ServerChan, DingTalk or voice."
---

# Notifications

Get notified when sessions need input, request permissions, fail, or complete via native app notifications, Telegram, Server酱 (ServerChan), DingTalk, Web Push, or voice.

Web Push needs no provider configuration: [install the PWA](./pwa.md) and allow notifications. The channels below are optional.

## Native app notifications

See [Native apps](./native-apps.md) for install, pairing and platform requirements.

For the App Store and Google Play apps, pair an updated hub and allow notifications.
No Firebase project or Apple developer account is needed. Notification content
is end-to-end encrypted through the official push relay, which also works when
you access the hub through Tailscale or your own HTTPS setup. Android requires
Google Play services and FCM connectivity.

Private app builds need matching Firebase/APNs credentials. An Android build
without Firebase configuration has no FCM push. For a self-signed iOS build,
the signing account, bundle ID and APNs environment must match the provider
configuration; the official relay cannot deliver to an arbitrary self-build.
See the [native push contract](../api/native-companion-contract.md) for settings
and delivery details. This push relay is independent of the `--relay` network
tunnel.

## Telegram Setup

Enable Telegram notifications and Mini App access:

1. Message [@BotFather](https://t.me/BotFather) and create a bot
2. Set the bot token and public URL
3. Start the hub and bind your account

```bash
export TELEGRAM_BOT_TOKEN="your-bot-token"
export HAPI_PUBLIC_URL="https://your-public-url"

hapi hub
```

Then message your bot with `/start`, open the app, and bind using
`CLI_API_TOKEN:<namespace>` (for example, `your-token:default`).

Related environment variables:

- `TELEGRAM_NOTIFICATION` - Enable/disable Telegram notifications (default: `true`)

**Troubleshooting:**

- If binding fails, verify `HAPI_PUBLIC_URL` is accessible from the internet
- Telegram Mini App requires HTTPS (not HTTP)

## ServerChan (Server酱) Setup

Server酱 pushes notifications to WeChat and other channels. The hub sends ServerChan messages when a session is ready for input, requests a permission, or a session completes.

1. Get a SendKey from [ServerChan Turbo](https://sct.ftqq.com/), [ServerChan³](https://sc3.ft07.com/), or [ServerChan Max](https://doc.max.ft07.com/) (`SCT...`, `sctp...`, and `scx-...` SendKeys are routed automatically)
2. Set the SendKey and start the hub:

```bash
export SERVERCHAN_SENDKEY="your-sendkey"
export HAPI_PUBLIC_URL="https://your-public-url"

hapi hub
```

Messages include a link back to the session, built from `HAPI_PUBLIC_URL`.

Related environment variables:

- `SERVERCHAN_NOTIFICATION` - Enable/disable ServerChan notifications (default: `true`)
- `SERVERCHAN_BACKGROUND_ONLY` - Only send ServerChan notifications when the namespace has no visible HAPI connection (default: `false`)

When `SERVERCHAN_BACKGROUND_ONLY=true`, a visible HAPI connection suppresses ServerChan for the entire namespace. Hidden, disconnected, or closed HAPI pages do not count as visible, so ServerChan can act as a background fallback. This is namespace-wide and does not select a particular device.

These values can also be set in `settings.json` (`serverChanSendKey`, `serverChanNotification`, `serverChanBackgroundOnly`).

## DingTalk Setup

The hub can send notifications directly to a DingTalk group when a session needs approval, asks a structured question, finishes an agent turn, or reports successful session completion. Each message includes the agent name, a short session ID, and a link to HAPI, where you can approve, reply, or review the result. Delivery is independent of Web Push and browser notification permissions.

Use an existing DingTalk group robot webhook for `https://oapi.dingtalk.com/robot/send`. DingTalk limits creation of new custom webhook robots. See the [DingTalk developer guide](https://open-dingtalk.github.io/developerpedia/docs/learn/bot/webhook/overview/) for availability.

In the HAPI web app, sign in as the hub owner and open **Settings → General → Notifications → DingTalk group notifications**. Paste the webhook URL, enter the signing secret if required by the robot, and choose the session namespace (`default` unless you use another one). Changes take effect on save. The hub shows whether each credential is configured and keeps the saved values on the server. Fields set by environment variables are read-only in the web app.

You can also configure the integration in the hub service environment.

```bash
export DINGTALK_WEBHOOK_URL='https://oapi.dingtalk.com/robot/send?access_token=your-token'
export HAPI_PUBLIC_URL='https://hapi.example.com'
# Set this when the robot requires signing.
export DINGTALK_WEBHOOK_SECRET='SEC...'

hapi hub
```

Set `HAPI_PUBLIC_URL` to the HAPI web app origin reachable from the device receiving the notification. In relay mode, use the web app origin and connect it to your hub on that device before opening notification links. The relay hub endpoint serves the API and does not serve session pages. If the robot uses keyword filtering, use `HAPI` as a keyword. Check the hub log for HTTP status or DingTalk error codes if messages fail to arrive.

Notifications go to the configured group for one HAPI namespace. The webhook URL and signing secret are credentials. HAPI saves environment values on first use, as described in the [configuration reference](./configuration.md#notifications). Use **Remove webhook** in the web app to stop delivery. If the webhook is set by the service environment, unset `DINGTALK_WEBHOOK_URL` and restart the hub before removing the saved webhook in Settings.

## Voice assistant setup

Enable voice control:

1. Get an API key from [elevenlabs.io](https://elevenlabs.io/app/settings/api-keys)
2. Set the environment variable:

```bash
export ELEVENLABS_API_KEY="your-api-key"
hapi hub --relay
```

See [Voice Assistant](./voice-assistant.md) for usage details.
