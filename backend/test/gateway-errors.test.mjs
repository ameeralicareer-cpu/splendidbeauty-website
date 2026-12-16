// Restock refusals must reach the admin as readable codes, not a generic database error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dbError } from '../src/gateway.js';

test('controlled restock refusals are shown to the caller', () => {
  for (const code of ['already_dispatched', 'case_required', 'case_mismatch', 'inspection_required', 'exceeds_quantity_sold', 'not_sold', 'use_restock_workflow', 'order_not_paid']) {
    const e = dbError(code);
    assert.equal(e.status, 409);
    assert.equal(e.message, code);
  }
  assert.equal(dbError('something internal').status, 502);
});

test('a missing or misnamed argument is a bad request, not a server fault', () => {
  const e = dbError('Could not find the function public.admin_list_prices(p_variant) in the schema cache', 404);
  assert.equal(e.status, 400);
  assert.equal(e.code ?? e.message, 'bad_request');
});
