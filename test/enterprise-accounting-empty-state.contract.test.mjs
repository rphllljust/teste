import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('journal posting stays disabled with fewer than two active accounts and explains the blocker', async () => {
  const source = await readFile(new URL('../app/AccountingWorkspace.tsx', import.meta.url), 'utf8');

  assert.match(source, /const activeAccountCount=accounts\.filter\(a=>a\.active===1\)\.length/);
  assert.match(source, /const journalPostingBlocked=activeAccountCount<2/);
  assert.match(source, /disabled=\{journalPostingBlocked\}/);
  assert.match(source, /aria-describedby=\{journalPostingBlocked\?'journal-posting-blocker':undefined\}/);
  assert.match(source, /id="journal-posting-blocker" role="status"/);
  assert.match(source, /Cadastre e ative pelo menos duas contas antes de lançar partidas de débito e crédito/);
});
