import { groupPendingWork, powerJobId } from '../../src/jobs/power.worker';

describe('durable NASA POWER queue work', () => {
  it('batches days at one coordinate into one range request', () => {
    const jobs = groupPendingWork([
      { latitude: 25.1234, longitude: 85.4321, day: '2026-12-10' },
      { latitude: 25.1234, longitude: 85.4321, day: '2026-12-08' },
      { latitude: 26.1234, longitude: 86.4321, day: '2026-12-09' },
    ]);
    expect(jobs).toEqual([
      { latitude: 25.1234, longitude: 85.4321, startDay: '2026-12-08', endDay: '2026-12-10' },
      { latitude: 26.1234, longitude: 86.4321, startDay: '2026-12-09', endDay: '2026-12-09' },
    ]);
    expect(powerJobId(jobs[0]!)).toBe('25.1234_85.4321_2026-12-08_2026-12-10');
  });
});
