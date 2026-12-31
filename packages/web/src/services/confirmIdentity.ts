// Lets whoever is signed in prove again that it's them, with their password or a code
// sent to their email. Clerk calls this reverification. The server checks it before it
// deletes an account (recentlyVerified in the server's middleware/auth.ts).

export type Method = 'password' | 'email_code'

export interface Methods {
  password: boolean
  /** Where a code can be sent, partly hidden, or null. */
  email: string | null
}

type Session = NonNullable<NonNullable<Window['Clerk']>['session']>
type Verification = Awaited<ReturnType<Session['startVerification']>>

function session(): Session {
  const current = window.Clerk?.session
  if (!current) throw Object.assign(new Error('Not signed in'), { status: 401 })
  return current
}

const emailFactor = (v: Verification) => {
  const all = (v.supportedFirstFactors ?? []).filter((f) => f.strategy === 'email_code')
  return all.find((f) => f.primary) ?? all[0]
}

let emailAddressId = ''

/** Begins, and answers how they can do it. */
export async function startConfirming(): Promise<Methods> {
  const verification = await session().startVerification({ level: 'first_factor' })
  const email = emailFactor(verification)
  emailAddressId = email?.emailAddressId ?? ''
  return {
    password: (verification.supportedFirstFactors ?? []).some((f) => f.strategy === 'password'),
    email: email?.safeIdentifier ?? null,
  }
}

export async function sendCode(): Promise<void> {
  await session().prepareFirstFactorVerification({ strategy: 'email_code', emailAddressId })
}

/** Checks the password or code. Throws if it's wrong; see explainRefusal. */
export async function confirm(method: Method, answer: string): Promise<void> {
  const { status } = await session().attemptFirstFactorVerification(
    method === 'password' ? { strategy: 'password', password: answer } : { strategy: 'email_code', code: answer },
  )
  if (status !== 'complete') throw new Error(`Not confirmed: ${status}`)
}

/** What to tell them after one of these failed. */
export function explainRefusal(e: unknown): string {
  const { status, errors } = (e ?? {}) as { status?: number; errors?: { code: string; longMessage?: string }[] }
  const code = errors?.[0]?.code
  if (code === 'form_password_incorrect') return "That isn't your password."
  if (code === 'form_code_incorrect') return "That isn't the code we sent."
  if (code === 'verification_expired') return 'That code is too old. Send a new one.'
  if (status === 401) return "You're signed out. Sign in again to delete your account."
  if (status === 429) return 'Too many tries. Wait a moment, then try again.'
  return errors?.[0]?.longMessage ?? "Couldn't check it. Try again."
}
