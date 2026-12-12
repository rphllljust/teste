import { test, expect } from 'playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const base = 'https://cisne-erp-hml-homologation.up.railway.app';
const deployedSha = process.env.CISNE_HML_APP_SHA || '';
const evidenceDir = process.env.CISNE_HML_EVIDENCE_DIR || './evidence';
const evidence = [];
const date = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const record = (id, value) => evidence.push({ id, value, deployedSha, environment: 'homologation', at: new Date().toISOString() });
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.afterAll(async () => {
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(join(evidenceDir, 'evidence.json'), JSON.stringify(evidence, null, 2));
});

async function login(ctx, owner) {
  const ready = await ctx.request.get(base + '/api/health/ready', { timeout: 20000 });
  expect(ready.status()).toBe(200);
  const health = await ready.json();
  expect(health.ready).toBe(true);
  expect(health.deploymentSha).toBe(deployedSha);
  const auth = await ctx.request.get(base + '/api/auth/staging-login');
  expect(auth.status()).toBe(200);
  const { authMode } = await auth.json();
  const pass = process.env['CISNE_HML_OWNER_' + owner + '_PASSPHRASE'] || process.env.CISNE_HML_LOGIN_PASSPHRASE || '';
  expect(pass.length).toBeGreaterThanOrEqual(authMode === 'individual' ? 32 : 24);
  const payload = ['individual', 'named_shared'].includes(authMode)
    ? { login: process.env['CISNE_HML_OWNER_' + owner + '_LOGIN'] || (owner === 'A' ? 'abrahim' : 'rafael'), passphrase: pass }
    : { passphrase: pass };
  const signed = await ctx.request.post(base + '/api/auth/staging-login', { headers: { Origin: base }, data: payload });
  expect(signed.status()).toBe(200);
  expect((await signed.json()).authenticated).toBe(true);
}
async function post(ctx, path, data, status) {
  const res = await ctx.request.post(base + path, { headers: { Origin: base }, data, timeout: 40000 });
  expect(res.status(), path + ' HTTP ' + res.status()).toBe(status);
  return res.json();
}
async function get(ctx, path, status = 200) {
  const res = await ctx.request.get(base + path, { timeout: 30000 });
  expect(res.status(), path + ' HTTP ' + res.status()).toBe(status);
  return status === 200 ? res.json() : null;
}

test('FIN-HML | two real owners, payable to payment batch, replay, balance, owner isolation and ledger attestation', async ({ browser }) => {
  test.setTimeout(8 * 60 * 1000);
  const a = await browser.newContext(), b = await browser.newContext();
  try {
    await login(a, 'A');
    await login(b, 'B');
    const rows = [];
    for (const [owner, ctx] of [['A', a], ['B', b]]) {
      const payableId = randomUUID(), runId = randomUUID(), key = randomUUID();
      const tag = payableId.slice(0, 8), amount = owner === 'A' ? '7.50' : '12.50';
      const scaled = owner === 'A' ? '75000' : '125000';
      const payableInput = {
        id: payableId, supplier: 'CISNE HML TEST SUPPLIER ' + tag,
        sourceReference: 'HML-S30-AP-' + tag,
        description: 'Obrigacao sintetica, sem transmissao bancaria',
        amount, dueDate: date(20)
      };
      const created = await post(ctx, '/api/payables', payableInput, 201);
      expect(created.id).toBe(payableId);
      expect(created.replayed).toBe(false);
      const duplicate = await post(ctx, '/api/payables', payableInput, 200);
      expect(duplicate.replayed).toBe(true);
      const runInput = {
        id: runId, reference: 'HML-S30-PAY-' + tag,
        effectiveDate: date(0), items: [{ payableId, amount }]
      };
      const prepared = await post(ctx, '/api/finance/payment-runs', runInput, 201);
      expect(prepared).toMatchObject({ id: runId, status: 'prepared', replayed: false });
      const preparedReplay = await post(ctx, '/api/finance/payment-runs', runInput, 200);
      expect(preparedReplay).toMatchObject({ id: runId, replayed: true });
      const prior = await get(ctx, '/api/finance/payment-runs/' + runId);
      expect(prior.run.status).toBe('prepared');
      expect(prior.items).toHaveLength(1);
      const executed = await post(ctx, '/api/finance/payment-runs/' + runId + '/commands',
        { key, action: 'execute', expectedVersion: 1 }, 201);
      expect(executed).toMatchObject({ id: runId, status: 'posted', replayed: false });
      expect(executed.payments).toHaveLength(1);
      const paymentId = executed.payments[0].id;
      const replay = await post(ctx, '/api/finance/payment-runs/' + runId + '/commands',
        { key, action: 'execute', expectedVersion: 1 }, 200);
      expect(replay).toMatchObject({ id: runId, status: 'posted', replayed: true, paymentCount: 1, paymentIds: [paymentId] });
      const terminal = await ctx.request.post(base + '/api/finance/payment-runs/' + runId + '/commands', {
        headers: { Origin: base }, data: { key: randomUUID(), action: 'execute', expectedVersion: 2 }
      });
      expect(terminal.status()).toBe(409);
      const currentRun = await get(ctx, '/api/finance/payment-runs/' + runId);
      expect(currentRun.run.status).toBe('posted');
      expect(currentRun.history.map(x => x.action)).toEqual(['prepared', 'posted']);
      const payable = await get(ctx, '/api/payables/' + payableId);
      expect(payable.projection.facts).toMatchObject({
        principalScaled: scaled, paidScaled: scaled, outstandingScaled: '0'
      });
      expect(payable.projection.state.code).toBe('settled');
      expect(payable.projection.payments).toHaveLength(1);
      const accrualRule = await get(ctx, '/api/accounting/posting-rules?sourceType=payable_accrual');
      const paymentRule = await get(ctx, '/api/accounting/posting-rules?sourceType=payable_payment');
      const glEnabled = Boolean(accrualRule.rule?.active && paymentRule.rule?.active);
      if (glEnabled) {
        expect(created.accounting?.status).toBe('auto_posted');
        for (const accountId of [paymentRule.rule.debitAccountId, paymentRule.rule.creditAccountId]) {
          const ledger = await get(ctx, '/api/accounting/ledger?accountId=' + accountId + '&from=' + date(0) + '&to=' + date(0));
          expect(ledger.items.some(x => x.sourceReference === 'payable-payment:' + paymentId)).toBe(true);
          expect(BigInt(ledger.totals.debitScaled) + BigInt(ledger.totals.creditScaled)).toBeGreaterThan(0n);
        }
      }
      record('FIN-HML-OWNER-' + owner, {
        ownerScope: owner, payableId, runId, paymentId,
        payableCreated: 201, batchPrepared: 201, batchPosted: 201, postedReplay: 200,
        terminalGuard: 409, ledgerStatus: glEnabled ? 'VERIFIED' : 'NOT_ATTESTED_POSTING_RULE_INACTIVE',
        synthetic: true, externalBankTransfer: false
      });
      rows.push({ owner, ctx, payableId, runId, paymentId, glEnabled });
    }
    for (const row of rows) {
      const foreign = row.owner === 'A' ? b : a;
      await get(foreign, '/api/payables/' + row.payableId, 404);
      await get(foreign, '/api/finance/payment-runs/' + row.runId, 404);
      const foreignAttempt = await foreign.request.post(base + '/api/finance/payment-runs/' + row.runId + '/commands', {
        headers: { Origin: base }, data: { key: randomUUID(), action: 'execute', expectedVersion: 1 }
      });
      expect(foreignAttempt.status()).toBe(404);
    }
    record('FIN-HML-CROSS-TENANT-NEGATIVE', { payableRead: 404, runRead: 404, runMutation: 404, independentOwners: 2 });
  } finally {
    await a.close(); await b.close();
  }
});
