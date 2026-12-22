import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  type FinishedCheck,
  GROUP,
  OUTSIDE,
  OUTSIDE_CHECKS,
  type OutsideCheck,
  partsDown,
  readinessWithOutside,
  type StatusPage,
} from '../../.github/scripts/outside-rules.mts';

const SONAR = 'SonarCloud Code Analysis';
const SOCKET = 'Socket Security: Pull Request Alerts';
const REQUIRED = ['Test', 'Version', OUTSIDE_CHECKS];

// This turn began at 18:00, and Test finished at 18:05.
const SINCE = '2026-12-21T18:00:00Z';
const TESTED = '2026-12-21T18:05:00Z';

function check(
  name: string,
  bucket = 'pass',
  completedAt = TESTED,
): FinishedCheck {
  return { name, bucket, startedAt: SINCE, completedAt, link: '' };
}

const INSIDE = [check('Test'), check('Version', 'pass', SINCE)];

function at(time: string, checks: readonly FinishedCheck[], since = SINCE) {
  return readinessWithOutside(REQUIRED, checks, {
    since,
    rerun: false,
    now: Date.parse(`2026-12-21T${time}Z`),
  });
}

function outside(name: string): OutsideCheck {
  const found = OUTSIDE.find(each => each.check === name);
  assert.ok(found !== undefined);
  return found;
}

describe('readinessWithOutside', () => {
  it('is ready when the outside checks passed too', () => {
    assert.deepEqual(at('18:06:00', [...INSIDE, check(SONAR), check(SOCKET)]), {
      state: 'ready',
    });
  });

  it('fails on an outside check that failed, however late it is', () => {
    assert.deepEqual(at('23:00:00', [...INSIDE, check(SONAR, 'fail')]), {
      state: 'failed',
      failed: [SONAR],
    });
  });

  it('waits for an outside check until 15 minutes after the last other check', () => {
    assert.deepEqual(at('18:19:59', [...INSIDE, check(SOCKET)]), {
      state: 'wait',
      waiting: [SONAR],
    });
  });

  it.each([
    ['has not reported', [...INSIDE, check(SOCKET)]],
    [
      'is still pending',
      [...INSIDE, check(SOCKET), check(SONAR, 'pending', '')],
    ],
  ])('calls an outside check late after that when it %s', (_, checks) => {
    assert.deepEqual(at('18:20:00', checks), {
      state: 'late',
      late: [outside(SONAR)],
    });
  });

  it('names every outside check that is late', () => {
    assert.deepEqual(at('18:20:00', INSIDE), {
      state: 'late',
      late: [outside(SONAR), outside(SOCKET)],
    });
  });

  it('waits when a check of our own is missing too, however long it takes', () => {
    assert.deepEqual(at('23:00:00', [check('Version'), check(SOCKET)]), {
      state: 'wait',
      waiting: ['Test', SONAR],
    });
  });

  it('counts the 15 minutes from the start of the turn when the other checks are older', () => {
    const checks = [...INSIDE, check(SOCKET)];

    assert.equal(at('20:14:59', checks, '2026-12-21T20:00:00Z').state, 'wait');
    assert.equal(at('20:15:00', checks, '2026-12-21T20:00:00Z').state, 'late');
  });

  it('never merges on a list that requires nothing but the outside checks', () => {
    const readiness = readinessWithOutside([OUTSIDE_CHECKS], [], {
      since: SINCE,
      rerun: false,
      now: Date.parse('2026-12-21T23:00:00Z'),
    });

    assert.deepEqual(readiness, { state: 'wait', waiting: [SONAR, SOCKET] });
  });

  it('leaves the outside checks alone on a branch that does not require them', () => {
    const readiness = readinessWithOutside(['Test'], [check('Test')], {
      since: SINCE,
      rerun: false,
      now: Date.parse(TESTED),
    });

    assert.deepEqual(readiness, { state: 'ready' });
  });
});

function part(id: string, name: string, status: string, group?: string) {
  return { id, name, status, [GROUP]: group ?? null };
}

// The status page of SonarQube, which lists its cloud in the EU and in the US.
function sonarPage(eu: string, us: string): StatusPage {
  return {
    components: [
      part('1', 'SonarQube Cloud EU', eu),
      part('2', 'SonarQube Cloud US', us),
      part('3', 'Automatic Analysis', eu, '1'),
      part('4', 'Automatic Analysis', us, '2'),
      part('5', 'Billing and Subscription', 'major_outage', '2'),
    ],
  };
}

describe('partsDown', () => {
  it('names the part we use, and how it is, when it does not work', () => {
    assert.deepEqual(
      partsDown(
        outside(SONAR),
        sonarPage('operational', 'degraded_performance'),
      ),
      ['Automatic Analysis: degraded_performance'],
    );
  });

  it('is empty when only parts we do not use are down', () => {
    assert.deepEqual(
      partsDown(outside(SONAR), sonarPage('major_outage', 'operational')),
      [],
    );
  });

  it('is empty when the page does not list the part', () => {
    assert.deepEqual(partsDown(outside(SOCKET), { components: [] }), []);
  });
});
