/**
 * Video-as-Code Studio - M5 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Apple × Antigravity Shell & Bilingual EN/中文 E2E Gate
 *
 * Executes all 6 M5 E2E flows via `measure_m5_shell_e2e.ts`, writes SHA-identical
 * summary JSON to both `vac_studio/tests/m5_gate/m5_gate_summary.json` and
 * `tests/m5_gate/m5_gate_summary.json`, and exits 0 ONLY on full pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runM5ShellE2ESuite,
  type M5ShellE2ESummary
} from './measure_m5_shell_e2e.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M5GateMasterSummary {
  acceptanceGate: 'M5_APPLE_ANTIGRAVITY_SHELL_AND_I18N';
  standard: 'ISO/IEC/IEEE 29148:2018 (M5 Real Headless Chrome CDP + Daemon WS)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  criteria: {
    m5ShellE2E: M5ShellE2ESummary;
  };
  overallVerdict: 'M5_GATE_PASSED' | 'M5_GATE_FAILED';
}

export async function runM5GateMasterSuite(): Promise<M5GateMasterSummary> {
  const tStart = performance.now();

  console.log('\n' + '='.repeat(84));
  console.log('VIDEO-AS-CODE STUDIO: M5 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | Apple x Antigravity Shell & Bilingual EN/ZH');
  console.log('='.repeat(84));

  const e2eSummary = await runM5ShellE2ESuite();
  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const passed = e2eSummary.verdict === 'PASSED';

  const masterSummary: M5GateMasterSummary = {
    acceptanceGate: 'M5_APPLE_ANTIGRAVITY_SHELL_AND_I18N',
    standard: 'ISO/IEC/IEEE 29148:2018 (M5 Real Headless Chrome CDP + Daemon WS)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    criteria: {
      m5ShellE2E: e2eSummary
    },
    overallVerdict: passed ? 'M5_GATE_PASSED' : 'M5_GATE_FAILED'
  };

  const serialized = JSON.stringify(masterSummary, null, 2) + '\n';
  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm5_gate'),
    path.resolve(__dirname, 'm5_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'm5_gate_summary.json'), serialized, 'utf-8');
  }

  console.log('\n' + '='.repeat(84));
  console.log('M5 ACCEPTANCE GATE MASTER SUMMARY:');
  console.log('------------------------------------------------------------------------------------');
  console.log(
    `Flows Passed : ${e2eSummary.passedFlows}/${e2eSummary.totalFlows} | Uncaught Errors: ${e2eSummary.uncaughtPageErrors.length} | Console Errors: ${e2eSummary.consoleErrors.length}`
  );
  console.log(
    `Screenshots  : ZH=${e2eSummary.screenshots.zhBytes}B | EN=${e2eSummary.screenshots.enBytes}B`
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
  runM5GateMasterSuite()
    .then((summary) => {
      if (summary.overallVerdict !== 'M5_GATE_PASSED') {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[M5-SUITE-FATAL]', err);
      process.exit(1);
    });
}
