import type { User } from '@/types'
import { api, tokenStore } from './api'

const KEY = 'prospectai.user'

export const authApi = {
  current(): User | null {
    if (!tokenStore.get()) return null
    try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null }
  },
  async login(email: string, password: string): Promise<User> {
    const { token, user } = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', json: { email, password } })
    tokenStore.set(token)
    localStorage.setItem(KEY, JSON.stringify(user))
    return user
  },
  /** Display-name changes are local until a profile endpoint exists. */
  updateProfile(patch: Pick<User, 'name'>): User {
    const u = { ...(this.current() as User), ...patch }
    localStorage.setItem(KEY, JSON.stringify(u))
    return u
  },
  logout() {
    tokenStore.clear()
    localStorage.removeItem(KEY)
  },
}
