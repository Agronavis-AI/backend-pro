import { monitorAdvisorySources } from './advisory-sources.job';
monitorAdvisorySources().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
