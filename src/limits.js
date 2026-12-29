// Compares a result with `maxScore` and `failOn`, for the command line and the Node API.

import { severityOf } from './report.js';

export const SEVERITY_RANK = { low: 1, medium: 2, high: 3 };

// The worst finding in the run, or null when nothing was flagged.
function worstSeverity(findings) {
  let worst = null;
  for (const finding of findings) {
    if (finding.level === 'warn') continue;
    const level = severityOf(finding);
    if (worst === null || SEVERITY_RANK[level] > SEVERITY_RANK[worst]) {
      worst = level;
    }
  }
  return worst;
}

export function checkLimits(result, { maxScore, failOn }) {
  const worst = worstSeverity(result.findings);
  const failOnHit = failOn !== null && worst !== null && SEVERITY_RANK[worst] >= SEVERITY_RANK[failOn];
  const scoreLimitHit = maxScore !== null && result.score > maxScore;
  return { worst, failOnHit, scoreLimitHit, passed: !scoreLimitHit && !failOnHit };
}
