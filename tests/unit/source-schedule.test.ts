import { runSourceSchedule, sourceJobsForDate } from '../../src/jobs/source-schedule.cli';

describe('official source cron', () => {
  it('runs the historical source on Sundays in India', () => {
    expect(sourceJobsForDate(new Date('2027-01-03T00:40:00Z')).map(job => job.name))
      .toContain('historical calendar');
    expect(sourceJobsForDate(new Date('2027-01-04T00:40:00Z')).map(job => job.name))
      .not.toContain('historical calendar');
  });

  it('tries every independent source and fails the run when one fails', async () => {
    const next = jest.fn().mockResolvedValue(undefined);
    await expect(runSourceSchedule(new Date('2027-01-04T00:40:00Z'), [
      { name: 'bulletin', run: async () => { throw new Error('unavailable'); } },
      { name: 'economics', run: next },
    ])).rejects.toThrow('Source jobs failed: bulletin');
    expect(next).toHaveBeenCalledTimes(1);
  });
});
