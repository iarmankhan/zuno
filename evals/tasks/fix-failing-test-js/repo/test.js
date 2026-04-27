import { add } from './foo.js';
import assert from 'node:assert/strict';

assert.equal(add(2, 3), 5, 'add(2,3) should equal 5');
assert.equal(add(0, 0), 0, 'add(0,0) should equal 0');
console.log('all tests passed');
