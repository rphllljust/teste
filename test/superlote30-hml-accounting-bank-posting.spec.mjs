import { test, expect } from 'playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const base = 'https://cisne-erp-hml-homologation.up.railway.app';
const sha = process.env.CISNE_HML_APP_SHA || '';
const dir = process.env.CISNE_HML_EVIDENCE_DIR || './evidence';
const uid = () => randomUUID(), day = () => new Date().toISOString().slice(0, 10);
const evidence = [];
const note = (step, proof) => evidence.push({ step, proof, sha, environment: 'homologation', at: new Date().toISOString() });
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.afterAll(async () => {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2));
});
const http = (ctx, path, payload) => ctx.request.post(base + path, { data: payload, headers: { Origin: base }, timeout: 35000 });
async function get(ctx, path, status = 200) {
  const r = await ctx.request.get(base + path, { timeout: 30000 });
  expect(r.status(), path).toBe(status);
  return status === 200 ? r.json() : null;
}
async function post(ctx, path, payload, status = 201) {
  const r = await http(ctx, path, payload);
  expect(r.status(), path + ': ' + (await r.text()).slice(0, 180)).toBe(status);
  return r.json();
}
async function login(ctx, owner) {
  const status = await get(ctx, '/api/health/ready');
  expect(status.ready).toBe(true);
  expect(status.deploymentSha).toBe(sha);
  const auth = await get(ctx, '/api/auth/staging-login');
  const pass = process.env['CISNE_HML_OWNER_' + owner + '_PASSPHRASE'] || process.env.CISNE_HML_LOGIN_PASSPHRASE || '';
  expect(pass.length).toBeGreaterThanOrEqual(auth.authMode === 'individual' ? 32 : 24);
  const payload = ['individual', 'named_shared'].includes(auth.authMode)
    ? { login: process.env['CISNE_HML_OWNER_' + owner + '_LOGIN'] || (owner === 'A' ? 'abrahim' : 'rafael'), passphrase: pass }
    : { passphrase: pass };
  const response = await http(ctx, '/api/auth/staging-login', payload);
  expect(response.status()).toBe(200);
  expect((await response.json()).authenticated).toBe(true);
}
async function journalRows(ctx, refs) {
  const found = new Map();
  for (let page = 1; page <= 40 && found.size < refs.length; page++) {
    const result = await get(ctx, '/api/accounting/journals?page=' + page);
    for (const item of result.items) if (refs.includes(item.sourceReference)) found.set(item.sourceReference, item);
    if (!result.pageInfo.hasMore) break;
  }
  expect(found.size, 'Expected origin-linked journals in real PostgreSQL').toBe(refs.length);
  for (const ref of refs) {
    const j = found.get(ref);
    expect(j.status).toBe('posted');
    expect(BigInt(j.debitScaled)).toBeGreaterThan(0n);
    expect(j.debitScaled).toBe(j.creditScaled);
  }
  return found;
}
async function ensureGl(ctx, owner) {
  let accounts = (await get(ctx, '/api/accounting/accounts')).items;
  const lookup = id => accounts.find(a => a.id === id && Boolean(a.active));
  async function account(code, type) {
    const existing = accounts.find(a => a.code === code);
    if (existing) { expect(existing.type).toBe(type); expect(Boolean(existing.active)).toBe(true); return existing.id; }
    const id = uid();
    const created = await post(ctx, '/api/accounting/accounts', {
      id, code, name: 'HML S30 REGRAS CONTABEIS ' + code, type, active: true
    });
    expect(created.resource.account.type).toBe(type);
    accounts = (await get(ctx, '/api/accounting/accounts')).items;
    return id;
  }
  let accrual = (await get(ctx, '/api/accounting/posting-rules?sourceType=payable_accrual')).rule;
  let payment = (await get(ctx, '/api/accounting/posting-rules?sourceType=payable_payment')).rule;
  // Intentionally disabled financial policies are not overridden by a test.
  for (const rule of [accrual, payment]) {
    if (rule && !Boolean(rule.active)) throw new Error('NO_GO:HML_ACCOUNTING_POLICY_INTENTIONALLY_INACTIVE owner=' + owner);
  }
  const liabilityId = accrual ? accrual.creditAccountId : payment ? payment.debitAccountId : await account('HML-S30-AP-LIAB', 'liability');
  const expenseId = accrual ? accrual.debitAccountId : await account('HML-S30-AP-EXP', 'expense');
  const cashId = payment ? payment.creditAccountId : await account('HML-S30-AP-CASH', 'asset');
  expect(lookup(liabilityId)?.type).toBe('liability');
  expect(lookup(expenseId)?.type).toBe('expense');
  expect(lookup(cashId)?.type).toBe('asset');
  if (accrual) {
    expect(accrual.debitAccountId).toBe(expenseId);
    expect(accrual.creditAccountId).toBe(liabilityId);
  } else {
    await post(ctx, '/api/accounting/posting-rules', {
      sourceType: 'payable_accrual', commandKey: uid(), expectedVersion: 0,
      debitAccountId: expenseId, creditAccountId: liabilityId, active: true
    });
  }
  if (payment) {
    expect(payment.debitAccountId).toBe(liabilityId);
    expect(payment.creditAccountId).toBe(cashId);
  } else {
    await post(ctx, '/api/accounting/posting-rules', {
      sourceType: 'payable_payment', commandKey: uid(), expectedVersion: 0,
      debitAccountId: liabilityId, creditAccountId: cashId, active: true
    });
  }
  accrual = (await get(ctx, '/api/accounting/posting-rules?sourceType=payable_accrual')).rule;
  payment = (await get(ctx, '/api/accounting/posting-rules?sourceType=payable_payment')).rule;
  expect(Boolean(accrual.active && payment.active)).toBe(true);
  expect(accrual.creditAccountId).toBe(payment.debitAccountId);
  note('GL-POLICIES-' + owner, {
    twoNativeRulesActive: true, sameLiabilityAccount: true, hasExpenseLiabilityCash: true,
    noPreexistingRuleOverwritten: true
  });
  return { liabilityId, expenseId, cashId };
}

test('GL-HML | provision only absent owner-scoped rules; real AP, payment-run, bank match/unmatch and double-entry reversal in two owners', async ({ browser }) => {
  test.setTimeout(8 * 60 * 1000);
  const ctxA = await browser.newContext(), ctxB = await browser.newContext();
  const cases = [];
  try {
    await login(ctxA, 'A'); await login(ctxB, 'B');
    for (const [owner, ctx] of [['A', ctxA], ['B', ctxB]]) {
      const gl = await ensureGl(ctx, owner);
      const payableId = uid(), runId = uid(), lineId = uid(), statementId = uid(), key = uid();
      const amount = owner === 'A' ? '8.50' : '11.50';
      const scaled = owner === 'A' ? '85000' : '115000';
      const tag = payableId.slice(0, 8);
      const payable = await post(ctx, '/api/payables', {
        id: payableId, supplier: 'CISNE HML GL ' + tag,
        sourceReference: 'CISNE-GL-HML-' + tag, description: 'Obrigacao sintetica HML para contabilizacao',
        amount, dueDate: day()
      });
      expect(payable.accounting.status).toBe('auto_posted');
      expect(payable.accounting.journalId).toMatch(/^[0-9a-f-]{36}$/i);
      const batch = { id: runId, reference: 'HML-GL-RUN-' + tag, effectiveDate: day(), items: [{ payableId, amount }] };
      await post(ctx, '/api/finance/payment-runs', batch);
      const executed = await post(ctx, '/api/finance/payment-runs/' + runId + '/commands', { key, action: 'execute', expectedVersion: 1 });
      expect(executed.payments).toHaveLength(1);
      expect(executed.payments[0].accounting.status).toBe('auto_posted');
      const paymentId = executed.payments[0].id;
      const replay = await post(ctx, '/api/finance/payment-runs/' + runId + '/commands', { key, action: 'execute', expectedVersion: 1 }, 200);
      expect(replay.paymentIds).toEqual([paymentId]);
      const references = ['payable:' + payableId, 'payable-payment:' + paymentId];
      const initialJournals = await journalRows(ctx, references);
      expect(initialJournals.get(references[0]).id).toBe(payable.accounting.journalId);
      for (const ref of references) {
        expect(initialJournals.get(ref).debitScaled).toBe(scaled);
        expect(initialJournals.get(ref).creditScaled).toBe(scaled);
      }
      const cashLedger = await get(ctx, '/api/accounting/ledger?accountId=' + gl.cashId + '&from=' + day() + '&to=' + day());
      expect(cashLedger.items.some(x => x.sourceReference === 'payable-payment:' + paymentId)).toBe(true);
      const bank = await post(ctx, '/api/bank/statements', {
        id: statementId, accountReference: 'HML-GL-CASH-' + tag,
        sourceReference: 'HML-GL-STATEMENT-' + tag,
        periodStart: day(), periodEnd: day(), openingBalance: '0', closingBalance: '-' + amount,
        lines: [{ id: lineId, externalKey: 'HML-GL-LINE-' + tag, bookedDate: day(), amount: '-' + amount, description: 'Pagamento sintetico' }]
      });
      expect(bank.id).toBe(statementId);
      const matchedKey = uid();
      const match = { key: matchedKey, statementId, lineId, command: 'match', version: 1, targetType: 'payment', targetId: paymentId };
      await post(ctx, '/api/bank/commands', match);
      const duplicate = await post(ctx, '/api/bank/commands', match, 200);
      expect(duplicate.replayed).toBe(true);
      const matched = await get(ctx, '/api/bank/statements/' + statementId + '?state=all');
      expect(matched.summary).toMatchObject({ total: 1, matched: 1, unmatched: 0 });
      expect(matched.items[0].paymentId).toBe(paymentId);
      await post(ctx, '/api/bank/commands', { key: uid(), statementId, lineId, command: 'unmatch', version: 1, matchId: matchedKey });
      const unmatched = await get(ctx, '/api/bank/statements/' + statementId + '?state=all');
      expect(unmatched.summary).toMatchObject({ total: 1, matched: 0, unmatched: 1 });
      const reversalKey = uid();
      const reverse = { commandKey: reversalKey, effectiveDate: day(), reference: 'CISNE HML GL REVERSE ' + tag };
      const reversal = await post(ctx, '/api/finance/payables/payments/' + paymentId + '/reverse', reverse);
      expect(reversal.ok).toBe(true);
      await post(ctx, '/api/finance/payables/payments/' + paymentId + '/reverse', reverse, 200);
      const remaining = await get(ctx, '/api/payables/' + payableId);
      expect(remaining.projection.facts).toMatchObject({ principalScaled: scaled, paidScaled: '0', outstandingScaled: scaled });
      const journalRef = 'payable-payment-reversal:' + reversalKey;
      const after = await journalRows(ctx, [...references, journalRef]);
      expect(after.get(journalRef).reversalOf).toBe(initialJournals.get(references[1]).id);
      expect(after.get(journalRef).debitScaled).toBe(scaled);
      const period = await get(ctx, '/api/finance/periods/preflight?periodStart=' + day() + '&periodEnd=' + day());
      note('GL-PAYMENT-BANK-REVERSAL-' + owner, {
        payableId, runId, paymentId, statementId,
        nativeAccrualJournal: initialJournals.get(references[0]).id,
        nativePaymentJournal: initialJournals.get(references[1]).id,
        nativeReversalJournal: after.get(journalRef).id,
        amountScaled: scaled, bankMatch: 201, matchReplay: 200, unmatch: 201,
        accountingBalanced: true, reversalBalanced: true, restoredOutstanding: true,
        precloseReadyForOwnerPeriod: period.tier1Readiness?.ready === true,
        precloseBlockers: (period.tier1Readiness?.blockers || []).map(x => x.code),
        disclaimer: 'This does not constitute complete period close or bank network transmission'
      });
      cases.push({ owner, ctx, statementId, payableId, runId, gl });
    }
    for (const row of cases) {
      const foreign = row.owner === 'A' ? ctxB : ctxA;
      await get(foreign, '/api/payables/' + row.payableId, 404);
      await get(foreign, '/api/finance/payment-runs/' + row.runId, 404);
      await get(foreign, '/api/bank/statements/' + row.statementId, 404);
      const otherLedger = await get(foreign, '/api/accounting/ledger?accountId=' + row.gl.cashId);
      expect(otherLedger.items).toHaveLength(0);
    }
    note('GL-OWNER-ISOLATION', { owners: 2, crossOwnerPayable: 404, crossOwnerRun: 404, crossOwnerBankStatement: 404, crossOwnerLedgerRows: 0 });
  } finally {
    await ctxA.close(); await ctxB.close();
  }
});
