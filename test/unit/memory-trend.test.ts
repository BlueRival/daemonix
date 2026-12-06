import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { addReading, project, type Reading } from '../../src/memory-trend';

// Readings 2 seconds apart, the first at 0 ms, with these heap sizes.
function every2s(...bytes: readonly number[]): readonly Reading[] {
  return bytes.reduce<readonly Reading[]>(
    (readings, size, index) =>
      addReading(readings, { atMs: index * 2000, bytes: size }),
    [],
  );
}

describe('the projection of a heap', () => {
  it('waits for 5 readings, 10 seconds of them, before it projects', () => {
    assert.equal(project(every2s(10, 10, 10, 10)), undefined);
    assert.equal(project(every2s(10, 10, 10, 10, 10)), 10);
  });

  it('extends a steady growth 10 seconds past the last reading', () => {
    // 1 byte per second: the last reading is 108 at 8 s, so 118 at 18 s.
    assert.equal(project(every2s(100, 102, 104, 106, 108)), 118);
  });

  it('follows a heap that shrinks', () => {
    assert.equal(project(every2s(200, 190, 180, 170, 160)), 110);
  });

  it('is not pulled up by one high reading just before the garbage is collected', () => {
    const projected = project(every2s(100, 100, 100, 100, 100, 160, 100));

    assert.ok(projected !== undefined && projected < 120, String(projected));
  });

  it('uses the readings of the last 30 seconds only', () => {
    // A heap that was large and is now steady at 100: once the old readings fall out of
    // the 30 seconds, the line is flat.
    const early = [500, 500, 500, 500, 500];
    const steady = Array.from({ length: 16 }, () => 100);

    assert.equal(project(every2s(...early, ...steady)), 100);
  });

  it('keeps a reading that is exactly 30 seconds older than the newest', () => {
    const readings = every2s(...Array.from({ length: 16 }, () => 1));

    assert.equal(readings.length, 16);
    assert.equal(readings[0]?.atMs, 0);
  });

  it('projects a flat line when every reading has the same time', () => {
    const readings = Array.from({ length: 5 }, (_, index) => ({
      atMs: 0,
      bytes: 100 + index,
    }));

    assert.equal(project(readings), 102);
  });
});
