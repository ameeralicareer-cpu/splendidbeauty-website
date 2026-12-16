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
