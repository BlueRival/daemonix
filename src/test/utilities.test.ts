import {
  hasOwn,
  isAsync,
  noop,
  random,
  shallowMerge,
  wait,
} from '../utilities';
import chai from 'chai';

describe('utilities', () => {
  describe('noop', () => {
    it('should not return anything', () => {
      chai.assert.strictEqual(noop(), undefined);
    });
  });

  describe('isAsync', () => {
    it('will detect async function via Symbol.toStringTag property', () => {
      async function testAsyncFunction() {}

      // Explicitly setting Symbol.toStringTag to mimic native behavior
      Object.defineProperty(testAsyncFunction, Symbol.toStringTag, {
        value: 'AsyncFunction',
      });

      chai.assert.strictEqual(
        isAsync(testAsyncFunction),
        true,
        'should detect AsyncFunction via Symbol.toStringTag',
      );
    });

    it('will detect async function via constructor name', () => {
      function AsyncFunction() {}

      async function testAsyncFunction() {}

      Object.setPrototypeOf(testAsyncFunction, AsyncFunction.prototype);

      chai.assert.strictEqual(
        isAsync(testAsyncFunction),
        true,
        'should detect AsyncFunction via constructor name',
      );
    });

    it('will detect an async function', () => {
      chai.assert.strictEqual(
        isAsync(async (prop: string) => {
          return prop.length;
        }),
        true,
        'should detect async function',
      );
    });

    it('will detect a normal function', () => {
      chai.assert.strictEqual(
        isAsync(function () {}),
        false,
        'should detect normal function',
      );
    });

    it('will detect a function with __awaiter in its string representation', () => {
      const fn = new Function('return function __awaiter(){}')();
      chai.assert.strictEqual(isAsync(fn), true);
    });

    it('will detect a function with /* async */ in its string representation', () => {
      function testFunc() {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const comment = '/* async */';
      }

      chai.assert.strictEqual(isAsync(testFunc), true);
    });

    it('will detect a function that starts with "async" in its name', () => {
      function asyncTestFunc() {}

      chai.assert.strictEqual(isAsync(asyncTestFunc), true);
    });

    [null, true, false, {}, [], 5, -1, 0, 1, 0 / 0].forEach(val => {
      it(`will detect ${val} as a non-function value`, () => {
        chai.assert.strictEqual(isAsync(val), false, `should detect ${val}`);
      });
    });
  });

  describe('hasOwn', () => {
    it('should return true if object has own property', () => {
      chai.assert.strictEqual(hasOwn({ a: 1 }, 'a'), true);
    });

    it('should return false if object does not have own property', () => {
      chai.assert.strictEqual(hasOwn({ a: 1 }, 'b'), false);
    });
  });

  describe('shallowMerge', () => {
    it('should merge objects', () => {
      const obj1 = { a: 1 };
      const obj2 = { b: 2 };
      const result = shallowMerge(obj1, obj2);

      // Now modify the original objects
      obj1.a = 10;
      obj2.b = 20;

      chai.assert.deepStrictEqual(
        result,
        {
          a: 1,
          b: 2,
        },
        'resultant object should be a combination of the originals even if the originals are modified after merge',
      );
    });
  });

  describe('random', () => {
    const testScenarios = [
      { min: -5, max: -5 },
      { min: -5, max: -1 },
      { min: -5, max: 0 },
      { min: -5, max: 5 },
      { min: 0, max: 0 },
      { min: 0, max: 5 },
      { min: 1, max: 5 },
      { min: 5, max: 5 },
    ];

    testScenarios.forEach(({ min, max }, index) => {
      it(`should return 5000 random numbers within range for scenario ${index + 1}: [${min}, ${max}]`, () => {
        for (let i = 0; i < 5000; i++) {
          const randomNumber = random(min, max);
          chai.assert.isTrue(
            randomNumber >= min,
            `Random number ${randomNumber} should be >= ${min}`,
          );
          chai.assert.isTrue(
            randomNumber <= max,
            `Random number ${randomNumber} should be <= ${max}`,
          );
        }
      });
    });
  });

  describe('wait', () => {
    [0, 1, 5, 10, 15, 200, 500, 1000].forEach(time => {
      const min = time;
      const max = time + 15; // there is overhead in the promise setup and resolution

      it(`should wait for at least ${min}ms but no more than ${max}ms for input ${time}ms`, async () => {
        const startTime = Date.now();
        await wait(time); // Wait for 1 second
        const endTime = Date.now();
        const duration = endTime - startTime;
        chai.assert.isTrue(duration >= min, `${duration} was less than ${min}`);
        chai.assert.isTrue(duration <= max, `${duration} exceeded ${max}`);
      });
    });
  });
});
