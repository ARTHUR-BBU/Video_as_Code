/**
 * Video-as-Code Studio - M4 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real Headless Chrome + Daemon WS E2E Gate
 *
 * Executes all 6 M4 E2E flows via `measure_m4_studio_e2e.ts`, writes SHA-identical
 * summary JSON to both `vac_studio/tests/m4_gate/m4_gate_summary.json` and
 * `tests/m4_gate/m4_gate_summary.json`, and exits 0 ONLY on full pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runM4StudioE2ESuite,
  type M4StudioE2ESummary
} from './measure_m4_studio_e2e.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M4GateMasterSummary {
  acceptanceGate: 'M4_STUDIO_E2E_INTEGRATION';
  standard: 'ISO/IEC/IEEE 29148:2018 (M4 Real Headless Chrome + Daemon WS)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  criteria: {
    m4StudioE2E: M4StudioE2ESummary;
  };
  overallVerdict: 'M4_GATE_PASSED' | 'M4_GATE_FAILED';
}

export async function runM4GateMasterSuite(): Promise<M4GateMasterSummary> {
  const tStart = performance.now();

  console.log('\n' + '='.repeat(84));
  console.log('VIDEO-AS-CODE STUDIO: M4 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | 6 Real-Browser + Daemon WS E2E Flows');
  console.log('='.repeat(84));

  const e2eSummary = await runM4StudioE2ESuite();
  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const passed = e2eSummary.verdict === 'PASSED';

  const masterSummary: M4GateMasterSummary = {
    acceptanceGate: 'M4_STUDIO_E2E_INTEGRATION',
    standard: 'ISO/IEC/IEEE 29148:2018 (M4 Real Headless Chrome + Daemon WS)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    criteria: {
      m4StudioE2E: e2eSummary
    },
    overallVerdict: passed ? 'M4_GATE_PASSED' : 'M4_GATE_FAILED'
  };

  const serialized = JSON.stringify(masterSummary, null, 2) + '\n';
  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm4_gate'),
    path.resolve(__dirname, 'm4_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'm4_gate_summary.json'), serialized, 'utf-8');
  }

  console.log('\n' + '='.repeat(84));
  console.log('M4 ACCEPTANCE GATE MASTER SUMMARY:');
  console.log('------------------------------------------------------------------------------------');
  console.log(
    `Flows Passed : ${e2eSummary.passedFlows}/${e2eSummary.totalFlows} | Uncaught Errors: ${e2eSummary.uncaughtPageErrors.length} | Console Errors: ${e2eSummary.consoleErrors.length}`
  );
  if (e2eSummary.failureReason) {
    console.log(`Failure Info : ${e2eSummary.failureReason}`);
  }
  console.log('------------------------------------------------------------------------------------');
  console.log(`OVERALL GATE VERDICT: ${masterSummary.overallVerdict}`);
  console.log(`Total Verification Time: ${totalDuration}s`);
  console.log('='.repeat(84) + '\n');

  return masterSummary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runM4GateMasterSuite()
    .then((summary) => {
      if (summary.overallVerdict !== 'M4_GATE_PASSED') {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[M4-SUITE-FATAL]', err);
      process.exit(1);
    });
}
