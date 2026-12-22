/**
 * Video-as-Code Studio - M3 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Earshot 0.4 Psychoacoustic Engine & Industrial Motion Gate HUD
 * PRD v2.1.0 §8.5 (TC-EARSHOT-01) & §8.6 (TC-HUD-01 HB17, TC-HUD-02 HB12, TC-HUD-03 HB18)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runEarshotPsychoacousticSuite,
  type EarshotPsychoacousticSummary,
} from './measure_earshot_psychoacoustic.js';
import {
  runHudMotionGatesSuite,
  type HudMotionGatesSummary,
} from './measure_hud_motion_gates.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M3GateMasterSummary {
  acceptanceGate: 'M3_EARSHOT_PSYCHOACOUSTIC_AND_HUD_MOTION_GATES';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.0 §8.5 & §8.6)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  mode: 'SKELETON_AUDIT' | 'GATE_EVALUATION';
  skeletonArmed: boolean;
  criteria: {
    c1_earshotPsychoacoustic: EarshotPsychoacousticSummary;
    c2_hudMotionGates: HudMotionGatesSummary;
  };
  overallVerdict: 'M3_GATE_PASSED' | 'M3_GATE_FAILED';
}

export async function runM3GateMasterSuite(): Promise<M3GateMasterSummary> {
  const tStart = performance.now();
  const isSkeletonAuditMode = process.argv.includes('--skeleton-audit');

  console.log('\n' + '='.repeat(84));
  console.log('VIDEO-AS-CODE STUDIO: M3 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | Earshot 0.4 (TC-EARSHOT-01) & HUD Gates (TC-HUD-01/02/03)');
  console.log(`Execution Mode: ${isSkeletonAuditMode ? 'SKELETON_AUDIT_VERIFICATION' : 'FULL_GATE_EVALUATION'}`);
  console.log('='.repeat(84));

  const c1 = await runEarshotPsychoacousticSuite();
  const c2 = await runHudMotionGatesSuite();

  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const allPassed = c1.verdict === 'PASSED' && c2.verdict === 'PASSED';

  const skeletonArmed =
    c1.testCaseId === 'TC-EARSHOT-01' &&
    c1.positiveControl !== undefined &&
    c1.negativeControls.length >= 5 &&
    c2.suiteId === 'M3-HUD-MOTION-GATES' &&
    c2.testCases.includes('TC-HUD-01') &&
    c2.testCases.includes('TC-HUD-02') &&
    c2.testCases.includes('TC-HUD-03');

  const masterSummary: M3GateMasterSummary = {
    acceptanceGate: 'M3_EARSHOT_PSYCHOACOUSTIC_AND_HUD_MOTION_GATES',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.0 §8.5 & §8.6)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    mode: isSkeletonAuditMode ? 'SKELETON_AUDIT' : 'GATE_EVALUATION',
    skeletonArmed,
    criteria: {
      c1_earshotPsychoacoustic: c1,
      c2_hudMotionGates: c2,
    },
    overallVerdict: allPassed ? 'M3_GATE_PASSED' : 'M3_GATE_FAILED',
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm3_gate'),
    path.resolve(__dirname, 'm3_gate'),
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'm3_gate_summary.json'),
      JSON.stringify(masterSummary, null, 2),
      'utf-8'
    );
  }

  console.log('\n' + '='.repeat(84));
  console.log('M3 ACCEPTANCE GATE MASTER SUMMARY:');
  console.log('------------------------------------------------------------------------------------');
  console.log(
    `C1 (TC-EARSHOT-01 Psychoacoustic & Notch) : ${c1.verdict} ${c1.failureReason ? `(${c1.failureReason})` : ''}`
  );
  console.log(
    `C2 (TC-HUD-01/02/03 HB17/HB12/HB18 Gates) : ${c2.verdict} (${c2.passedSubCases}/${c2.totalSubCases} sub-cases) ${c2.failureReason ? `(${c2.failureReason})` : ''}`
  );
  console.log('------------------------------------------------------------------------------------');
  console.log(`OVERALL GATE VERDICT: ${masterSummary.overallVerdict}`);
  console.log(`Total Verification Time: ${totalDuration}s`);
  console.log('='.repeat(84) + '\n');

  if (isSkeletonAuditMode) {
    if (skeletonArmed) {
      console.log('[SKELETON-AUDIT-VERIFIED] Both M3 harnesses and independent assertions are armed!');
    } else {
      console.error('[SKELETON-AUDIT-FAILED] One or more M3 harnesses failed to arm!');
    }
  }

  return masterSummary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const isSkeletonAuditMode = process.argv.includes('--skeleton-audit');
  runM3GateMasterSuite()
    .then((summary) => {
      if (isSkeletonAuditMode) {
        process.exit(summary.skeletonArmed ? 0 : 1);
      } else if (summary.overallVerdict !== 'M3_GATE_PASSED') {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[M3-SUITE-FATAL]', err);
      process.exit(1);
    });
}
