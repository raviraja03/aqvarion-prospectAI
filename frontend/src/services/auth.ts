import type { User } from '@/types'

// MOCK AUTH — replaced by JWT login against the backend in a later phase.
const KEY = 'prospectai.user'

export const DEMO_CREDENTIALS = { email: 'admin@aqvarion.com', password: 'prospect-demo' }

export const authApi = {
  current(): User | null {
    try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null }
  },
  async login(email: string, password: string): Promise<User> {
    await new Promise((r) => setTimeout(r, 600))
    if (email.toLowerCase() !== DEMO_CREDENTIALS.email || password !== DEMO_CREDENTIALS.password) {
      throw new Error('Invalid email or password')
    }
    const user: User = { id: 'u1', name: 'AQVARION Admin', email: DEMO_CREDENTIALS.email, role: 'admin' }
    localStorage.setItem(KEY, JSON.stringify(user))
    return user
  },
  updateProfile(patch: Pick<User, 'name'>): User {
    const u = { ...(this.current() as User), ...patch }
    localStorage.setItem(KEY, JSON.stringify(u))
    return u
  },
  logout() { localStorage.removeItem(KEY) },
}
