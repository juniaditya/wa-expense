import { APP } from './config.ts'
import { phoneForFonnte } from './phone.ts'

export async function sendFonnteMessage(args: {
  phoneE164: string
  message: string
  inboxId?: string | number | null
}): Promise<unknown> {
  const form = new FormData()
  form.set('target', phoneForFonnte(args.phoneE164))
  form.set('message', args.message)
  form.set('countryCode', '0')

  if (args.inboxId !== null && args.inboxId !== undefined && String(args.inboxId)) {
    form.set('inboxid', String(args.inboxId))
  }

  const response = await fetch(APP.fonnteSendUrl(), {
    method: 'POST',
    headers: {
      Authorization: APP.fonnteToken(),
    },
    body: form,
  })

  const raw = await response.text()
  let body: unknown = raw
  try {
    body = JSON.parse(raw)
  } catch {
    // Keep raw text.
  }

  if (!response.ok) {
    throw new Error(`Fonnte HTTP ${response.status}: ${raw}`)
  }

  if (body && typeof body === 'object' && 'status' in body && (body as { status?: boolean }).status === false) {
    throw new Error(`Fonnte rejected message: ${raw}`)
  }

  return body
}
