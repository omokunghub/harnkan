import { expect, test } from 'vitest'
import { allocate, applyRates, balances, splitLine, checkReceipt, convertNet, detectSplit, inOne, lockNet, memberNet, shortName, owedBetween, simplify, splitExact, splitWeights, UNCLAIMED, type Bill } from './money'

const sh = (...ms: string[]) => ms.map((member_id) => ({ member_id, weight: 1 }))
const bill = (p: Partial<Bill>): Bill => ({
  currency: 'THB', paid_by: 'a', service_charge: 0, vat: 0, vat_included: false, discount: 0, grand_total: 0, bill_items: [], ...p,
})
const byMember = (b: Bill) => Object.fromEntries(allocate(b).map((p) => [p.member_id, p]))

// 1,000 → +SC 10% → +VAT 7% = 1,177; a: 400, b: 300, shared a/b/c: 300
const thai = bill({
  service_charge: 100, vat: 77, grand_total: 1177,
  bill_items: [
    { line_total: 400, item_shares: sh('a') },
    { line_total: 300, item_shares: sh('b') },
    { line_total: 300, item_shares: sh('a', 'b', 'c') },
  ],
})

test('thai SC then VAT, shared item', () => {
  const p = byMember(thai)
  expect(p.a.total).toBe(58850) // 500/1000 * 1177
  expect(p.b.total).toBe(47080)
  expect(p.c.total).toBe(11770)
  expect(p.a).toMatchObject({ net: 50000, sc: 5000, vat: 3850 })
  expect(checkReceipt(thai, 1000)).toEqual([])
})

test('rounding always sums to grand total', () => {
  const parts = splitExact(10000, new Map([['a', 1], ['b', 1], ['c', 1]]))
  expect([...parts.values()].sort()).toEqual([3333, 3333, 3334])
  const odd = bill({ grand_total: 100, bill_items: [{ line_total: 100, item_shares: sh('a', 'b', 'c') }] })
  expect(allocate(odd).reduce((s, p) => s + p.total, 0)).toBe(10000)
})

test('VAT included in prices is not added again', () => {
  const p = byMember(bill({ vat: 7, vat_included: true, grand_total: 107, bill_items: [{ line_total: 107, item_shares: sh('a') }] }))
  expect(p.a).toMatchObject({ total: 10700, net: 10000, vat: 700 })
})

test('discount and weights', () => {
  const b = bill({ discount: 100, grand_total: 900, bill_items: [{ line_total: 1000, item_shares: [{ member_id: 'a', weight: 3 }, { member_id: 'b', weight: 1 }] }] })
  const p = byMember(b)
  expect(p.a).toMatchObject({ total: 67500, discount: 7500, net: 75000 })
  expect(p.b.total).toBe(22500)
})

test('JPY has no decimals', () => {
  const b = bill({ currency: 'JPY', grand_total: 1000, bill_items: [{ line_total: 1000, item_shares: sh('a', 'b', 'c') }] })
  expect(allocate(b).map((p) => p.total).sort()).toEqual([333, 333, 334])
})

test('unclaimed items stay with the payer', () => {
  const b = bill({ paid_by: 'a', grand_total: 200, bill_items: [{ line_total: 100, item_shares: sh('b') }, { line_total: 100, item_shares: [] }] })
  expect(byMember(b)[UNCLAIMED].total).toBe(10000)
  const net = balances([b], []).get('THB')!
  expect(Object.fromEntries(net)).toEqual({ a: 10000, b: -10000 })
})

test('balances per currency, settlements, simplify', () => {
  const b1 = bill({ paid_by: 'a', grand_total: 300, bill_items: [{ line_total: 300, item_shares: sh('a', 'b', 'c') }] })
  const b2 = bill({ paid_by: 'b', grand_total: 300, bill_items: [{ line_total: 300, item_shares: sh('a', 'b', 'c') }] })
  const jp = bill({ currency: 'JPY', paid_by: 'c', grand_total: 900, bill_items: [{ line_total: 900, item_shares: sh('a', 'b', 'c') }] })
  const all = balances([b1, b2, jp], [{ currency: 'THB', from_member: 'c', to_member: 'a', amount: 50 }])
  const thb = all.get('THB')!
  // each paid 300 split 3 ways → a +100, b +100, c −200; c already paid a 50
  expect(Object.fromEntries(thb)).toEqual({ a: 5000, b: 10000, c: -15000 })
  expect(simplify(thb)).toEqual([{ from: 'c', to: 'b', amount: 10000 }, { from: 'c', to: 'a', amount: 5000 }])
  expect(Object.fromEntries(all.get('JPY')!)).toEqual({ c: 600, a: -300, b: -300 })
})

test('VAT-included receipt may print subtotal before VAT (Black Canyon)', () => {
  const b = bill({ vat: 6.87, vat_included: true, grand_total: 105, bill_items: [{ line_total: 105, item_shares: [] }] })
  expect(checkReceipt(b, 98.13)).toEqual([]) // 105 − 6.87
  expect(checkReceipt(b, 105)).toEqual([])
  expect(checkReceipt(b, 90)).toHaveLength(1)
})

test('"++" preset and mismatch warning', () => {
  expect(applyRates(1000, 10, 7, false, 'THB')).toEqual({ service_charge: 100, vat: 77, grand_total: 1177 })
  expect(applyRates(1070, 0, 7, true, 'THB')).toEqual({ service_charge: 0, vat: 70, grand_total: 1070 })
  expect(checkReceipt({ ...thai, grand_total: 1300 }, 900)).toHaveLength(2)
})

test('manual split modes all land on exact totals', () => {
  const total = (mode: Parameters<typeof splitWeights>[0], values: Record<string, number>) => {
    const { weights, error } = splitWeights(mode, 500, values, 'THB')
    expect(error).toBe('')
    const b = bill({ grand_total: 500, bill_items: [{ line_total: 500, item_shares: Object.entries(weights).map(([member_id, weight]) => ({ member_id, weight })) }] })
    expect(detectSplit(500, weights, 'THB').mode).toBe(mode)
    return Object.fromEntries(allocate(b).map((p) => [p.member_id, p.total]))
  }
  expect(total('equal', { a: 1, b: 1, c: 0 })).toEqual({ a: 25000, b: 25000 })
  expect(total('exact', { a: 120.5, b: 379.5 })).toEqual({ a: 12050, b: 37950 })
  expect(total('percent', { a: 60, b: 40 })).toEqual({ a: 30000, b: 20000 })
  expect(total('shares', { a: 3, b: 2 })).toEqual({ a: 30000, b: 20000 })
  expect(splitWeights('exact', 500, { a: 100 }, 'THB').error).toMatch('ขาด')
  expect(splitWeights('percent', 500, { a: 50 }, 'THB').error).toMatch('100%')
  expect(splitWeights('equal', 500, { a: 0 }, 'THB').error).toBeTruthy()
})

test('several payers: credits follow what each actually paid', () => {
  const b = bill({ paid_by: 'a', grand_total: 300, bill_payers: [{ member_id: 'a', amount: 200 }, { member_id: 'b', amount: 100 }],
    bill_items: [{ line_total: 300, item_shares: sh('a', 'b', 'c') }] })
  expect(Object.fromEntries(balances([b], []).get('THB')!)).toEqual({ a: 10000, b: 0, c: -10000 })
})

test('¥2,700 bill, one paid ¥2,600 and one ¥100: the ¥100 payer owes ¥100 less than someone who paid nothing', () => {
  const b = bill({ currency: 'JPY', paid_by: 'a', grand_total: 2700, bill_payers: [{ member_id: 'a', amount: 2600 }, { member_id: 'b', amount: 100 }],
    bill_items: [{ line_total: 2700, item_shares: sh('a', 'b', 'c') }] })
  expect(Object.fromEntries(balances([b], []).get('JPY')!)).toEqual({ a: 1700, b: -800, c: -900 })
})

test('convert balances to one currency (estimate)', () => {
  const jp = bill({ currency: 'JPY', paid_by: 'a', grand_total: 1000, bill_items: [{ line_total: 1000, item_shares: sh('a', 'b') }] })
  const th = bill({ paid_by: 'b', grand_total: 100, bill_items: [{ line_total: 100, item_shares: sh('a', 'b') }] })
  const all = balances([jp, th], [])
  // a: +500 JPY, −50 THB ; at 0.2 THB/JPY → +100 − 50 = +50 THB
  expect(Object.fromEntries(convertNet(all, 'THB', { JPY: 0.2 }))).toEqual({ a: 5000, b: -5000 })
  expect(Object.fromEntries(convertNet(all, 'JPY', { THB: 5 }))).toEqual({ a: 250, b: -250 })
})

test('crop boxes from the AI are cleaned up', async () => {
  const { cleanBox } = await import('./Crop')
  expect(cleanBox([100, 20, 140, 980])).toEqual([92, 12, 148, 988]) // padded
  expect(cleanBox([140, 980, 100, 20], 0)).toEqual([100, 20, 140, 980]) // reordered
  expect(cleanBox([-50, 0, 2000, 1000], 0)).toEqual([0, 0, 1000, 1000]) // clamped
  expect(cleanBox([100, 100, 101, 900], 0)).toBeNull() // too thin
  expect(cleanBox('nope')).toBeNull()
  expect(cleanBox([1, 2, 3])).toBeNull()
})

test('long receipt photos stack at one width and shrink together when too tall', async () => {
  const { stackLayout } = await import('./Crop')
  expect(stackLayout([[3000, 4000], [1500, 2000]])).toEqual({ width: 1200, heights: [1600, 1600] })
  const tall = stackLayout([[1200, 4000], [1200, 4000]]) // 8000 > 6000 → ×0.75
  expect(tall).toEqual({ width: 900, heights: [3000, 3000] })
})

test('same dish ×3: one person had 2, another had 1', () => {
  const b = bill({ grand_total: 300, bill_items: [{ line_total: 300, item_shares: [{ member_id: 'a', weight: 2 }, { member_id: 'b', weight: 1 }] }] })
  const p = byMember(b)
  expect([p.a.total, p.b.total]).toEqual([20000, 10000])
})

test('shortName only shortens long names', () => {
  expect(shortName('brotheroam')).toBe('brotheroam')
  expect(shortName('Krai Tan')).toBe('Krai Tan')
  expect(shortName('Teerawat Thamrongdullapark')).toBe('Teerawat T.')
  expect(shortName('สมชาย เจริญรุ่งเรืองกิจ')).toBe('สมชาย จ.')
  expect(shortName('Anna Maria van der Berg')).toBe('Anna B.')
  expect(shortName('Abcdefghijklmnopqrstuvwxyz')).toBe('Abcdefghijklm…')
})

test('a trip paid back in another currency counts as clear', () => {
  const bal = new Map([['THB', new Map([['a', -53359]])], ['JPY', new Map([['a', 2518]])]])
  const one = inOne(bal, 'THB', { JPY: 0.211910 })
  expect(memberNet(bal, one, 'THB', 'a')).toEqual([])
  expect(memberNet(bal, inOne(bal, 'THB'), 'THB', 'a')).toEqual([['THB', -53359], ['JPY', 2518]]) // no rates: per currency
  expect(inOne(new Map([['THB', new Map([['a', 5]])]]), 'THB')?.get('a')).toBe(5) // one currency needs no rates
})

test('owedBetween: who owes whom, per bill', () => {
  const b1 = bill({ paid_by: 'a', grand_total: 300, bill_items: [{ line_total: 300, item_shares: sh('a', 'b', 'c') }] })
  const b2 = bill({ paid_by: 'b', grand_total: 200, bill_items: [{ line_total: 100, item_shares: sh('c') }, { line_total: 100, item_shares: [] }] })
  const st = [{ currency: 'THB', from_member: 'c', to_member: 'a', amount: 50 }]
  const bal = balances([b1, b2], st).get('THB')!
  for (const m of ['a', 'b', 'c']) expect(owedBetween([b1, b2], st, m).reduce((x, l) => x + l.amount, 0)).toBe(bal.get(m))
  // c ate 100 in b1 (a paid) and 100 in b2 (b paid; b's unclaimed 100 is b's own), then paid a back 50
  expect(owedBetween([b1, b2], st, 'c')).toEqual([
    { other: 'a', i: 0, kind: 'bill', cur: 'THB', amount: -10000 },
    { other: 'b', i: 1, kind: 'bill', cur: 'THB', amount: -10000 },
    { other: 'a', i: 0, kind: 'settle', cur: 'THB', amount: 5000 },
  ])
  // two payers: b's share goes to a and c by what they paid (200 : 100)
  const mp = bill({ paid_by: 'a', grand_total: 300, bill_payers: [{ member_id: 'a', amount: 200 }, { member_id: 'c', amount: 100 }],
    bill_items: [{ line_total: 300, item_shares: sh('b') }] })
  expect(owedBetween([mp], [], 'b')).toEqual([
    { other: 'a', i: 0, kind: 'bill', cur: 'THB', amount: -20000 },
    { other: 'c', i: 0, kind: 'bill', cur: 'THB', amount: -10000 },
  ])
})

test('split one line of identical dishes into one line per dish, summing exactly', () => {
  expect(splitLine(1000, 2, 'JPY')).toEqual([500, 500])
  expect(splitLine(1001, 3, 'JPY')).toEqual([334, 334, 333])
  expect(splitLine(100, 3, 'THB')).toEqual([33.34, 33.33, 33.33])
  expect(splitLine(100, 3, 'THB').reduce((a, b) => a + b, 0)).toBeCloseTo(100)
})

test('lockNet: one currency at hand-entered rates, sums to zero, settling in it clears exactly', () => {
  const lock = { settle_currency: 'THB', settle_rates: { JPY: 0.2117 } }
  // Teerawat-style: overpaid in baht to cover a yen debt
  const bal = new Map([
    ['THB', new Map([['t', 106535], ['k', -106535]])],
    ['JPY', new Map([['t', -5057], ['a', 3000], ['k', 2057]])],
  ])
  const one = lockNet(bal, lock)!
  expect(one.get('t')).toBe(-522) // ฿1,065.35 − ¥5,057 × 0.2117 (= ฿1,070.5669) = −฿5.2169
  expect([...one.values()].reduce((a, b) => a + b, 0)).toBe(0)
  expect(one.get('a')).toBe(63510)
  expect(one.get('k')).toBe(-62988) // −62988.31 got the leftover satang (biggest fraction)
  // after paying exactly what the locked view says, that member is at zero
  bal.get('THB')!.set('t', 106535 - one.get('t')!)
  bal.get('THB')!.set('k', -106535 + one.get('t')!)
  expect(lockNet(bal, lock)!.get('t')).toBe(0)
  expect(lockNet(new Map([['USD', new Map([['t', 1]])]]), lock)).toBeNull() // no rate for a currency in use
  expect(lockNet(bal, { settle_currency: null, settle_rates: null })).toBeNull()
})
