import { createClient, type Session } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { toast } from './Toast'
import { stackLayout } from './Crop'

export const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)

export type Member = { id: string; user_id: string | null; guest_name: string | null; removed_at?: string | null; profiles: { display_name: string; promptpay: string | null; avatar_url: string | null; payment_qr_path?: string | null } | null }
export const MEMBER_COLS = 'id, user_id, guest_name, removed_at, profiles(display_name, promptpay, avatar_url, payment_qr_path)'
export const active = (ms: Member[]) => ms.filter((m) => !m.removed_at)
export const memberName = (m?: Member) => (m ? (m.guest_name ?? m.profiles?.display_name ?? '?') : '?')

export const BILL_COLS = '*, bill_items(*, item_shares(*)), bill_payers(*)'

// undefined = still loading, null = signed out
export function useSession() {
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  return session
}

// Private bucket → short-lived URL for <img>/<a>.
export function useSignedUrl(path?: string | null, bucket = 'receipts') {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (path) sb.storage.from(bucket).createSignedUrl(path, 3600).then((r) => setUrl(r.data?.signedUrl))
    else setUrl(undefined)
  }, [path, bucket])
  return url
}

// LINE etc. via the OS share sheet; desktop falls back to clipboard.
export async function share(title: string, url: string) {
  if (navigator.share) await navigator.share({ title, url }).catch(() => {})
  else await navigator.clipboard.writeText(url).then(() => toast('คัดลอกลิงก์แล้ว'))
}

// Shrink to ~1600px JPEG: smaller upload, fewer Gemini tokens, ~250KB in storage.
export async function shrink(file: File, max = 1600): Promise<Blob> {
  const img = await createImageBitmap(file)
  const s = Math.min(1, max / Math.max(img.width, img.height))
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * s), height: Math.round(img.height * s) })
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.8))
}

// One image for the AI and for line crops, whether the receipt took one photo or several.
export async function stitch(files: File[]): Promise<Blob> {
  if (files.length === 1) return shrink(files[0])
  const imgs = await Promise.all(files.map((f) => createImageBitmap(f)))
  const { width, heights } = stackLayout(imgs.map((i) => [i.width, i.height]))
  const c = Object.assign(document.createElement('canvas'), { width, height: heights.reduce((a, b) => a + b, 0) })
  const ctx = c.getContext('2d')!
  let y = 0
  imgs.forEach((img, i) => { ctx.drawImage(img, 0, y, width, heights[i]); y += heights[i] })
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.85))
}

// Throw on Supabase errors so callers can't silently ignore them.
// Storage upload that a retry may repeat: the same file already being there (same id, same path) is fine.
export function uploaded(r: { error: { message: string } | null }) {
  if (r.error && !/exists|duplicate/i.test(r.error.message)) throw new Error(r.error.message)
}
export function must<T>(r: { data: T; error: { message: string } | null }) {
  if (r.error) throw new Error(r.error.message)
  return r.data as NonNullable<T>
}

// Default currency for a new bill: the one you used last (any trip), else the trip's, else THB.
export async function defaultCurrency(userId: string, groupId: string) {
  const [{ data: last }, { data: g }] = await Promise.all([
    sb.from('bills').select('currency').eq('created_by', userId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('groups').select('currency').eq('id', groupId).single(),
  ])
  return (last?.currency ?? g?.currency ?? 'THB') as string
}
export const CURRENCIES = ['THB', 'JPY', 'KRW', 'CNY', 'TWD', 'HKD', 'SGD', 'MYR', 'VND', 'USD', 'EUR', 'GBP', 'AUD']

// Daily FX rates into `to` (1 unit of X = rates[X] `to`), from the ECB via frankfurter.dev. Cached per day in the browser.
type Rates = { date: string; rates: Record<string, number> }
const ratesKey = (to: string) => `fx:${to}:${new Date().toLocaleDateString('sv')}`
function cachedRates(to: string): Rates | undefined {
  try { return JSON.parse(localStorage.getItem(ratesKey(to)) ?? 'null') ?? undefined } catch { return undefined } // private mode
}
export async function fetchRates(to: string): Promise<Rates> {
  const hit = cachedRates(to)
  if (hit) return hit
  const d = await (await fetch(`https://api.frankfurter.dev/v1/latest?base=${to}`)).json()
  // API gives 1 `to` = d.rates[X] X; flip it
  const v = { date: d.date, rates: Object.fromEntries(Object.entries(d.rates as Record<string, number>).map(([c, x]) => [c, 1 / x])) }
  try { localStorage.setItem(ratesKey(to), JSON.stringify(v)) } catch { /* ignore */ }
  return v
}
export function useRates(to: string) {
  const [r, setR] = useState<Rates & { to: string }>()
  useEffect(() => { fetchRates(to).then((v) => setR({ ...v, to })).catch(() => setR(undefined)) }, [to])
  return r?.to === to ? r : cachedRates(to) // never hand back another currency's rates while switching
}

export function useIsAdmin() {
  const [admin, setAdmin] = useState(false)
  useEffect(() => { sb.from('app_admins').select('user_id').then((r) => setAdmin(!!r.data?.length)) }, [])
  return admin
}

// Admin tools in group pages only show while the admin has switched "admin mode" on (per device, in account settings).
export const ADMIN_MODE = 'admin-mode'
export const adminModeOn = () => { try { return localStorage.getItem(ADMIN_MODE) === '1' } catch { return false } }
export const useAdminMode = () => useIsAdmin() && adminModeOn()
