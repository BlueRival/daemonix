import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { describe, it } from 'vitest';
import { ContractError, show } from '../../src/contract';

describe('ContractError', () => {
  it('says that the contract is broken, and then how', () => {
    const error = new ContractError('app.init() returned 42.');

    assert.equal(
      error.message,
      'daemonix contract broken: app.init() returned 42.',
    );
  });

  it('is an Error whose stack trace starts with its own name', () => {
    const error = new ContractError('app.init() returned 42.');

    assert.equal(error instanceof Error, true);
    assert.equal(error.name, 'ContractError');
    assert.equal(
      error.stack?.split('\n')[0],
      'ContractError: daemonix contract broken: app.init() returned 42.',
    );
  });
});

describe('show', () => {
  it.each([
    ['0', "'0'"],
    [0, '0'],
    [false, 'false'],
    [null, 'null'],
    [undefined, 'undefined'],
    [{ code: 'E_DB' }, "{ code: 'E_DB' }"],
  ])('shows %j the way Node.js prints it', (value, printed) => {
    assert.equal(show(value), printed);
  });

  it('says so when printing the value throws', () => {
    const cannotBePrinted = {
      [inspect.custom]: (): string => {
        throw new Error('printing failed');
      },
    };

    assert.equal(show(cannotBePrinted), 'a value that cannot be shown');
  });
});
