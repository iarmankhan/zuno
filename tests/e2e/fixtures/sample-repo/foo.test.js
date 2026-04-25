import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { add } from './foo.js';

test('add(2, 3) === 5', () => {
  assert.equal(add(2, 3), 5);
});
