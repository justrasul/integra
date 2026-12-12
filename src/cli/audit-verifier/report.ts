import type { VerifyReport } from './types';

// Plain-text report for the auditor's terminal. The web app renders its own translated view from
// the report data; this text is a command-line tool's output, in English.

export function formatReport(report: VerifyReport): string {
  const failed = (prefix: string) => report.problems.some((p) => p.code.startsWith(prefix));
  const status = (prefix: string) => (failed(prefix) ? 'FAILED' : 'ok');
  const lines = [
    `TEMA audit log verification, ${report.verifiedAt}`,
    `  decision chains  ${status('chain.')}  ${report.chains.chains} chains, ${report.chains.entries} entries`,
    `  read batches     ${status('reads.')}  ${report.reads.batches} batches, ${report.reads.sealedEvents} events sealed, ${report.reads.pendingEvents} not yet sealed`,
    `  anchors          ${status('anchor.')}  ${report.anchors.anchors} checkpoints${
      report.anchors.latest
        ? `, latest #${report.anchors.latest.id} ${report.anchors.latest.createdAt ?? '?'} ${report.anchors.latest.shortCode}`
        : ''
    }`,
  ];
  if (report.witness) {
    lines.push(`  witness files    ${status('witness.')}  ${report.witness.files} in ${report.witness.dir}`);
  } else {
    lines.push('  witness files    not checked (no --witness-dir)');
  }
  lines.push('');
  if (report.ok) {
    lines.push('RESULT: VERIFIED');
  } else {
    lines.push(`RESULT: FAILED, ${report.problemCount} problem(s)`);
    for (const p of report.problems) lines.push(`  [${p.code}] ${p.message}`);
    if (report.problemCount > report.problems.length) {
      lines.push(`  ... ${report.problemCount - report.problems.length} more not listed`);
    }
  }
  return lines.join('\n');
}
