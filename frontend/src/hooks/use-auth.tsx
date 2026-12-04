import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { User } from '@/types'
import { authApi } from '@/services/auth'
import { AUTH_EXPIRED_EVENT } from '@/services/api'

interface AuthCtx {
  user: User | null
  login: (email: string, password: string) => Promise<void>
  logout: () => void
  updateName: (name: string) => void
}
const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => authApi.current())
  useEffect(() => {
    const onExpired = () => { authApi.logout(); setUser(null) }
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired)
  }, [])
  const login = useCallback(async (email: string, password: string) => setUser(await authApi.login(email, password)), [])
  const logout = useCallback(() => { authApi.logout(); setUser(null) }, [])
  const updateName = useCallback((name: string) => setUser(authApi.updateProfile({ name })), [])
  const value = useMemo(() => ({ user, login, logout, updateName }), [user, login, logout, updateName])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth must be used inside AuthProvider')
  return c
}
