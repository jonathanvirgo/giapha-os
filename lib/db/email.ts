function collectKeys(baseName: string): string[] {
  const keys: string[] = []
  const direct = process.env[baseName]?.trim()
  if (direct) {
    for (const part of direct.split(',')) {
      const k = part.trim()
      if (k) keys.push(k)
    }
  }
  for (let i = 1; i <= 10; i++) {
    const numbered = process.env[`${baseName}_${i}`]?.trim()
    if (numbered) keys.push(numbered)
  }
  return keys
}

export function isEmailConfigured(): boolean {
  return collectKeys('RESEND_API_KEY').length > 0
}

export async function sendSystemEmail(params: {
  to: string[]
  subject: string
  html: string
  text: string
}): Promise<void> {
  const apiKeys = collectKeys('RESEND_API_KEY')
  if (apiKeys.length === 0) {
    throw new Error('RESEND_API_KEY is not configured')
  }

  const from =
    process.env.FROM_EMAIL?.trim() || 'Gia Phả OS <onboarding@resend.dev>'

  let lastError: Error | null = null
  for (const key of apiKeys) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from,
          to: params.to,
          subject: params.subject,
          html: params.html,
          text: params.text
        }),
        signal: AbortSignal.timeout(15_000)
      })
      if (res.ok) return
      const errBody = await res.text().catch(() => '')
      lastError = new Error(`Resend HTTP ${res.status}: ${errBody}`)
      if (res.status !== 429 && res.status < 500) {
        break
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
    }
  }

  throw lastError ?? new Error('Failed to send email')
}
