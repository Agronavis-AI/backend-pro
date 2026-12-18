import { syncCalendars } from './calendar.job';

const group = process.argv[2];
if (group !== 'historical' && group !== 'bulletin')
  throw new Error('Choose historical or bulletin');
syncCalendars(group).catch(() => {
  process.exitCode = 1;
});
