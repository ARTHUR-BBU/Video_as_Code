/**
 * Video-as-Code Studio - M1.3 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Dual-Stream Scrub-Diff Lock & Background Visibility Guard
 * PRD v2.1.2 §8.2 Use Cases 4 & 5 (TC-SYNC-02, TC-SYNC-03)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runScrubDiffLockBenchmark, ScrubDiffLockSummary } from './measure_scrub_diff_lock.js';
import { runVisibilityThrottleBenchmark, VisibilityThrottleSummary } from './measure_visibility_throttle.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M13GateMasterSummary {
  acceptanceGate: 'M1_3_SCRUB_DIFF_LOCK_AND_VISIBILITY_GUARD';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Cases 4 & 5)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  mode: 'SKELETON_AUDIT' | 'GATE_EVALUATION';
  skeletonArmed: boolean;
  criteria: {
    c1_scrubDiffLock: ScrubDiffLockSummary;
    c2_visibilityThrottle: VisibilityThrottleSummary;
  };
  overallVerdict: 'M1_3_GATE_PASSED' | 'M1_3_GATE_FAILED';
}

export async function runM13GateMasterSuite(): Promise<M13GateMasterSummary> {
  const tStart = performance.now();
  const isSkeletonAuditMode = process.argv.includes('--skeleton-audit');

  console.log('\n' + '='.repeat(80));
  console.log('VIDEO-AS-CODE STUDIO: M1.3 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | Scrub-Diff Frame Lock & Background Visibility Guard');
  console.log(`Execution Mode: ${isSkeletonAuditMode ? 'SKELETON_AUDIT_VERIFICATION' : 'FULL_GATE_EVALUATION'}`);
  console.log('='.repeat(80));

  const c1 = await runScrubDiffLockBenchmark();
  await new Promise((r) => setTimeout(r, 500));
  const c2 = await runVisibilityThrottleBenchmark();

  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const allPassed = c1.verdict === 'PASSED' && c2.verdict === 'PASSED';

  const isC1Armed =
    c1.verdict === 'PASSED' ||
    Boolean(c1.failureReason?.startsWith('SKELETON_AUDIT_MODE:'));
  const isC2Armed =
    c2.verdict === 'PASSED' ||
    Boolean(c2.failureReason?.startsWith('SKELETON_AUDIT_MODE:'));

  const skeletonArmed =
    isC1Armed &&
    isC2Armed &&
    c1.testCaseId === 'TC-SYNC-02' &&
    c2.testCaseId === 'TC-SYNC-03' &&
    c1.readbackChannel === 'CDP_WEBCODECS_MOUSE_DRAG_AND_FFMPEG_NATIVE_ROI_IDENTITY' &&
    c2.driver === 'CHROME_CDP_REAL_WINDOW_VISIBILITY_AND_AUDIO_OUTPUT_TIMESTAMP_RVFC' &&
    c1.metrics?.adjacentFrame449Rejected === true &&
    c1.metrics?.adjacentFrame451Rejected === true &&
    c1.metrics?.solidColorRejected === true &&
    c2.metrics?.freezeF299Rejected === true &&
    c2.metrics?.freezeF301Rejected === true &&
    c2.metrics?.frozenF299PixelsRejected === true &&
    c2.metrics?.frozenF301PixelsRejected === true &&
    c2.metrics?.frozenWrongPixelsRejected === true &&
    c2.metrics?.overshootErrorRejected === true;

  const masterSummary: M13GateMasterSummary = {
    acceptanceGate: 'M1_3_SCRUB_DIFF_LOCK_AND_VISIBILITY_GUARD',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Cases 4 & 5)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    mode: isSkeletonAuditMode ? 'SKELETON_AUDIT' : 'GATE_EVALUATION',
    skeletonArmed,
    criteria: {
      c1_scrubDiffLock: c1,
      c2_visibilityThrottle: c2
    },
    overallVerdict: allPassed ? 'M1_3_GATE_PASSED' : 'M1_3_GATE_FAILED'
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm1_3_gate'),
    path.resolve(__dirname, 'm1_3_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'm1_3_gate_summary.json'), JSON.stringify(masterSummary, null, 2), 'utf-8');
  }

  console.log('\n' + '='.repeat(80));
  console.log('M1.3 ACCEPTANCE GATE MASTER SUMMARY:');
  console.log('--------------------------------------------------------------------------------');
  console.log(`C1 (TC-SYNC-02 Scrub-Diff Frame Lock)    : ${c1.verdict} ${c1.failureReason ? `(${c1.failureReason})` : ''}`);
  console.log(`C2 (TC-SYNC-03 Background Throttle)      : ${c2.verdict} ${c2.failureReason ? `(${c2.failureReason})` : ''}`);
  console.log('--------------------------------------------------------------------------------');
  console.log(`OVERALL GATE VERDICT: ${masterSummary.overallVerdict}`);
  console.log(`Total Verification Time: ${totalDuration}s`);
  console.log('='.repeat(80) + '\n');

  if (isSkeletonAuditMode) {
    if (skeletonArmed) {
      console.log('[SKELETON-AUDIT-VERIFIED] Both M1.3 harnesses and independent assertions are armed!');
    } else {
      console.error('[SKELETON-AUDIT-FAILED] One or more M1.3 harnesses failed to arm!');
    }
  }

  return masterSummary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const isSkeletonAuditMode = process.argv.includes('--skeleton-audit');
  runM13GateMasterSuite()
    .then((summary) => {
      if (isSkeletonAuditMode) {
        process.exit(summary.skeletonArmed ? 0 : 1);
      } else if (summary.overallVerdict !== 'M1_3_GATE_PASSED') {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[M1.3-SUITE-FATAL]', err);
      process.exit(1);
    });
}
