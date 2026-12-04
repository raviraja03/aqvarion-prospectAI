import bcrypt from 'bcryptjs'
import { User } from '../models'

/** Idempotent: creates the initial admin from env if no user with that email exists. */
export async function seedAdmin(email?: string, password?: string): Promise<'created' | 'exists' | 'skipped'> {
  if (!email || !password) return 'skipped'
  const existing = await User.findOne({ where: { email: email.toLowerCase() } })
  if (existing) return 'exists'
  await User.create({
    email: email.toLowerCase(),
    passwordHash: await bcrypt.hash(password, 12),
    name: 'AQVARION Admin',
    role: 'admin',
  })
  return 'created'
}
