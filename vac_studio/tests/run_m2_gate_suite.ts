/**
 * Video-as-Code Studio - M2 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Dual-Stream Diff Heatmap, 287-Template Armory & Guard RPC E2E
 * PRD v2.1.2 §2.4, §6 RSK-08, §8.4 (TC-DIFF-01, TC-TPL-01) & M1.2 Audit Note #1/#3 (TC-INT-01)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runDiffHeatmapBenchmark, DiffHeatmapSummary } from './measure_diff_heatmap.js';
import { runTemplateArmoryBenchmark, TemplateArmorySummary } from './measure_template_armory.js';
import { runGuardRpcE2EBenchmark, GuardRpcE2ESummary } from './measure_guard_rpc_e2e.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M2GateMasterSummary {
  acceptanceGate: 'M2_DIFF_HEATMAP_TEMPLATE_ARMORY_AND_GUARD_E2E';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §2.4, §8.4 & M1.2 Note #1/#3)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  mode: 'SKELETON_AUDIT' | 'GATE_EVALUATION';
  skeletonArmed: boolean;
  criteria: {
    c1_diffHeatmap: DiffHeatmapSummary;
    c2_templateArmory: TemplateArmorySummary;
    c3_guardRpcE2E: GuardRpcE2ESummary;
  };
  overallVerdict: 'M2_GATE_PASSED' | 'M2_GATE_FAILED';
}

export async function runM2GateMasterSuite(): Promise<M2GateMasterSummary> {
  const tStart = performance.now();
  const isSkeletonAuditMode = process.argv.includes('--skeleton-audit');

  console.log('\n' + '='.repeat(80));
  console.log('VIDEO-AS-CODE STUDIO: M2 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | Diff Heatmap, 287-Template Armory & Guard E2E');
  console.log(`Execution Mode: ${isSkeletonAuditMode ? 'SKELETON_AUDIT_VERIFICATION' : 'FULL_GATE_EVALUATION'}`);
  console.log('='.repeat(80));

  const c1 = await runDiffHeatmapBenchmark();
  const c2 = await runTemplateArmoryBenchmark();
  const c3 = await runGuardRpcE2EBenchmark();

  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const allPassed = c1.verdict === 'PASSED' && c2.verdict === 'PASSED' && c3.verdict === 'PASSED';

  const skeletonArmed =
    c1.testCaseId === 'TC-DIFF-01' &&
    c2.testCaseId === 'TC-TPL-01' &&
    c3.testCaseId === 'TC-INT-01' &&
    c1.metrics !== undefined &&
    c2.metrics !== undefined &&
    c3.metrics !== undefined;

  const masterSummary: M2GateMasterSummary = {
    acceptanceGate: 'M2_DIFF_HEATMAP_TEMPLATE_ARMORY_AND_GUARD_E2E',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §2.4, §8.4 & M1.2 Note #1/#3)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    mode: isSkeletonAuditMode ? 'SKELETON_AUDIT' : 'GATE_EVALUATION',
    skeletonArmed,
    criteria: {
      c1_diffHeatmap: c1,
      c2_templateArmory: c2,
      c3_guardRpcE2E: c3
    },
    overallVerdict: allPassed ? 'M2_GATE_PASSED' : 'M2_GATE_FAILED'
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm2_gate'),
    path.resolve(__dirname, 'm2_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'm2_gate_summary.json'), JSON.stringify(masterSummary, null, 2), 'utf-8');
  }

  console.log('\n' + '='.repeat(80));
  console.log('M2 ACCEPTANCE GATE MASTER SUMMARY:');
  console.log('--------------------------------------------------------------------------------');
  console.log(`C1 (TC-DIFF-01 Pixel Diff & Heatmap) : ${c1.verdict} ${c1.failureReason ? `(${c1.failureReason})` : ''}`);
  console.log(`C2 (TC-TPL-01 287-Template Armory)   : ${c2.verdict} ${c2.failureReason ? `(${c2.failureReason})` : ''}`);
  console.log(`C3 (TC-INT-01 Live WS Guard E2E)     : ${c3.verdict} ${c3.failureReason ? `(${c3.failureReason})` : ''}`);
  console.log('--------------------------------------------------------------------------------');
  console.log(`OVERALL GATE VERDICT: ${masterSummary.overallVerdict}`);
  console.log(`Total Verification Time: ${totalDuration}s`);
  console.log('='.repeat(80) + '\n');

  if (isSkeletonAuditMode) {
    if (skeletonArmed) {
      console.log('[SKELETON-AUDIT-VERIFIED] All 3 M2 harnesses, fixtures, and independent assertions are armed!');
    } else {
      console.error('[SKELETON-AUDIT-FAILED] One or more M2 harnesses failed to arm!');
    }
  }

  return masterSummary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const isSkeletonAuditMode = process.argv.includes('--skeleton-audit');
  runM2GateMasterSuite()
    .then((summary) => {
      if (isSkeletonAuditMode) {
        process.exit(summary.skeletonArmed ? 0 : 1);
      } else if (summary.overallVerdict !== 'M2_GATE_PASSED') {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[M2-SUITE-FATAL]', err);
      process.exit(1);
    });
}
