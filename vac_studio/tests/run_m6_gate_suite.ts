/**
 * Video-as-Code Studio - M6 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real Workspace, Bidirectional Code Editor & AI Director Copilot
 *
 * Executes all 6 M6 E2E flows via `measure_m6_workspace_e2e.ts`, writes SHA-identical
 * summary JSON to both `vac_studio/tests/m6_gate/m6_gate_summary.json` and
 * `tests/m6_gate/m6_gate_summary.json`, and exits 0 ONLY on full pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runM6WorkspaceE2ESuite,
  type M6WorkspaceE2ESummary
} from './measure_m6_workspace_e2e.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M6GateMasterSummary {
  acceptanceGate: 'M6_REAL_WORKSPACE_CODE_EDITOR_AND_AI_DIRECTOR';
  standard: 'ISO/IEC/IEEE 29148:2018 (M6 Real Headless Chrome CDP + Real Disk Workspace + Daemon WS)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  criteria: {
    m6WorkspaceE2E: M6WorkspaceE2ESummary;
  };
  overallVerdict: 'M6_GATE_PASSED' | 'M6_GATE_FAILED';
}

export async function runM6GateMasterSuite(): Promise<M6GateMasterSummary> {
  const tStart = performance.now();

  console.log('\n' + '='.repeat(84));
  console.log('VIDEO-AS-CODE STUDIO: M6 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | Real Workspace, Code Editor & AI Director');
  console.log('='.repeat(84));

  const e2eSummary = await runM6WorkspaceE2ESuite();
  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const passed = e2eSummary.verdict === 'PASSED';

  const masterSummary: M6GateMasterSummary = {
    acceptanceGate: 'M6_REAL_WORKSPACE_CODE_EDITOR_AND_AI_DIRECTOR',
    standard: 'ISO/IEC/IEEE 29148:2018 (M6 Real Headless Chrome CDP + Real Disk Workspace + Daemon WS)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    criteria: {
      m6WorkspaceE2E: e2eSummary
    },
    overallVerdict: passed ? 'M6_GATE_PASSED' : 'M6_GATE_FAILED'
  };

  const serialized = JSON.stringify(masterSummary, null, 2) + '\n';
  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm6_gate'),
    path.resolve(__dirname, 'm6_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'm6_gate_summary.json'), serialized, 'utf-8');
  }

  console.log('\n' + '='.repeat(84));
  console.log('M6 ACCEPTANCE GATE MASTER SUMMARY:');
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
  runM6GateMasterSuite()
    .then((summary) => {
      if (summary.overallVerdict !== 'M6_GATE_PASSED') {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[M6-SUITE-FATAL]', err);
      process.exit(1);
    });
}
