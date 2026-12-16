import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACTIONS } from '../src/api/admin.js';

// The admin page repeats an action automatically after a fresh sign-in ONLY if it is a read. Everything else needs a second deliberate press.
const src = readFileSync(new URL('../../admin/admin.js', import.meta.url), 'utf8');
const literal = /const READS = (\/.*\/);/.exec(src)?.[1];
const READS = literal ? new Function('return ' + literal)() : null;

test('the read list is found in the admin page', () => assert.ok(READS instanceof RegExp));

test('no action that changes money, stock, prices, orders, access or records is ever repeated automatically', () => {
  const change = /(save|set|create|delete|publish|end|adjust|restock|fulfil|cancel|retry|add|revoke|note|done|status|review|price|decide|send|approve|advance|payment|confirm|class|void|spend|resolve|rollback|request|verify|zero|refer|paid|photos|retire|draft|attribute|tracking|map)$/;
  for (const name of Object.keys(ACTIONS)) {
    const read = READS.test(name);
    if (change.test(name.split('.').pop()) && !/\.(list|get)$/.test(name)) assert.ok(!read, `${name} must not be treated as a read`);
  }
  for (const sensitive of ['stock.restock', 'stock.adjust', 'refunds.resolve', 'orders.cancel', 'orders.fulfil', 'payouts.create', 'payouts.paid', 'roles.set', 'prices.publish', 'work.payment', 'stock.lowlevel', 'tests.contact.set']) {
    assert.ok(ACTIONS[sensitive], sensitive + ' exists');
    assert.ok(!READS.test(sensitive), sensitive + ' is never auto-repeated');
  }
});

test('plain reads are repeated so a screen can reload after re-sign-in', () => {
  for (const name of ['overview', 'orders.list', 'orders.get', 'products.list', 'ops.reconciliation', 'ops.exceptions', 'tests.reconciliation', 'profit.report']) assert.ok(READS.test(name), name);
});
