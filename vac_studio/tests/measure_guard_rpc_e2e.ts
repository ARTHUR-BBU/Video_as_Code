/**
 * Video-as-Code Studio - Live WebSocket RPC -> AST Guard -> Emitter Full-Chain Integration Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | Eve M1.2 Audit Note #1 & #3 Closure (TC-INT-01)
 *
 * SPECIFICATION (TC-INT-01 验收条款):
 * 1. 禁止绕过 Guard 直调 Emitter：全部变更必须经由真实 VacStudioDaemon WebSocket JSON-RPC 2.0 路由;
 * 2. 非法参数显式拒绝：传 newDurationInFrames=0 必须返回 JSON-RPC -32602，磁盘 SHA-256 零变动;
 * 3. 动态节点全链路拦截：传 Scene02_Dynamic 必须返回 OPAQUE_USER_CODE_LOCKED，磁盘 SHA-256 零变动;
 * 4. 托管节点全链路落盘：传 Scene01 -> 285 必须返回 MUTATION_COMMITTED，独立 git diff 严格 +1/-1 且仅改动 Scene01.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { VacStudioDaemon } from '../server/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface GuardRpcE2ESummary {
  testCaseId: 'TC-INT-01';
  standard: 'ISO/IEC/IEEE 29148:2018 (M1.2 Audit Note #1 & #3 Full-Chain Guard Integration)';
  evaluatedAt: string;
  metrics: {
    invalidParamRejectedWith32602: boolean;
    invalidParamDiskShaUnchanged: boolean;
    opaqueSceneBlockedOverWs: boolean;
    opaqueSceneDiskShaUnchanged: boolean;
    managedSceneCommittedOverWs: boolean;
    managedDiffStrictSingleLine: boolean;
    managedDiffTargetedScene01Only: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

function sha256File(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p, 'utf-8')).digest('hex');
}

function rpcRawCall(ws: WebSocket, rawPayload: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('RPC timeout for raw payload')), 5000);
    const onMessage = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(raw.toString());
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(parsed);
      } catch {}
    };
    ws.on('message', onMessage);
    ws.send(rawPayload);
  });
}

function rpcCall(ws: WebSocket, id: number, method: string, params: Record<string, any>): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method} (id=${id})`)), 5000);
    const onMessage = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(raw.toString());
        if (parsed.id === id) {
          clearTimeout(timer);
          ws.off('message', onMessage);
          resolve(parsed);
        }
      } catch {}
    };
    ws.on('message', onMessage);
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}

export async function runGuardRpcE2EBenchmark(): Promise<GuardRpcE2ESummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M2 GATE: LIVE WS JSON-RPC -> GUARD -> EMITTER FULL-CHAIN INTEGRATION (TC-INT-01)');
  console.log('Criteria: Invalid(0)->-32602 | Dynamic->LOCKED (0-write) | Managed->+1/-1 on Scene01');
  console.log('='.repeat(80));

  const fixturesDir = path.resolve(__dirname, 'fixtures');
  const templatePath = path.join(fixturesDir, 'ast_sample_act1.tsx');
  const stagingPath = path.join(fixturesDir, 'ast_sample_act1.rpc_e2e_staged.tsx');

  fs.copyFileSync(templatePath, stagingPath);
  const initialSha = sha256File(stagingPath);

  const daemon = new VacStudioDaemon();
  let ws: WebSocket | null = null;

  let invalidParamRejectedWith32602 = false;
  let invalidParamDiskShaUnchanged = false;
  let opaqueSceneBlockedOverWs = false;
  let opaqueSceneDiskShaUnchanged = false;
  let managedSceneCommittedOverWs = false;
  let managedDiffStrictSingleLine = false;
  let managedDiffTargetedScene01Only = false;
  let failureReason: string | undefined;

  try {
    await daemon.start({ startPort: 9730, endPort: 9740, host: '127.0.0.1' });
    ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/rpc`);
    await new Promise<void>((resolve, reject) => {
      ws!.once('open', () => resolve());
      ws!.once('error', reject);
    });

    // 1. Invalid parameter rejections (0, boolean true, negative -5 -> -32602; null payload -> -32600)
    const r1 = await rpcCall(ws, 101, 'timeline.mutateSceneDuration', {
      targetFile: stagingPath,
      sceneId: 'Scene01',
      newDurationInFrames: 0
    });
    const r1Bool = await rpcCall(ws, 104, 'timeline.mutateSceneDuration', {
      targetFile: stagingPath,
      sceneId: 'Scene01',
      newDurationInFrames: true
    });
    const r1UnknownTpl = await rpcCall(ws, 105, 'templates.dryRun', {
      templateId: 'nonexistent-template-id-999'
    });
    const r1Neg = await rpcCall(ws, 106, 'timeline.mutateSceneDuration', {
      targetFile: stagingPath,
      sceneId: 'Scene01',
      newDurationInFrames: -5
    });
    const r1Null = await rpcRawCall(ws, 'null');
    invalidParamRejectedWith32602 =
      r1?.error?.code === -32602 &&
      r1Bool?.error?.code === -32602 &&
      r1Neg?.error?.code === -32602 &&
      r1Null?.error?.code === -32600 &&
      typeof r1UnknownTpl?.error?.code === 'number';
    invalidParamDiskShaUnchanged = sha256File(stagingPath) === initialSha;

    // 2. Opaque dynamic expression rejection over live WS
    const r2 = await rpcCall(ws, 102, 'timeline.mutateSceneDuration', {
      targetFile: stagingPath,
      sceneId: 'Scene02_Dynamic',
      newDurationInFrames: 450
    });
    opaqueSceneBlockedOverWs =
      r2?.result?.blocked === true && r2?.result?.status === 'OPAQUE_USER_CODE_LOCKED';
    opaqueSceneDiskShaUnchanged = sha256File(stagingPath) === initialSha;

    // 3. Managed scene mutation over live WS -> independent git diff check
    const r3 = await rpcCall(ws, 103, 'timeline.mutateSceneDuration', {
      targetFile: stagingPath,
      sceneId: 'Scene01',
      newDurationInFrames: 285
    });
    managedSceneCommittedOverWs =
      r3?.result?.success === true && r3?.result?.status === 'MUTATION_COMMITTED';

    let added = 0;
    let deleted = 0;
    let rawDiff = '';
    try {
      const numstat = execSync(`git diff --no-index --numstat "${templatePath}" "${stagingPath}"`, {
        encoding: 'utf-8'
      }).trim();
      const parts = numstat.split('\t');
      added = parseInt(parts[0], 10) || 0;
      deleted = parseInt(parts[1], 10) || 0;
    } catch (e: any) {
      const parts = (e.stdout ?? '').trim().split('\t');
      added = parseInt(parts[0], 10) || 0;
      deleted = parseInt(parts[1], 10) || 0;
    }
    try {
      rawDiff = execSync(`git diff --no-index -U0 "${templatePath}" "${stagingPath}"`, {
        encoding: 'utf-8'
      }).trim();
    } catch (e: any) {
      rawDiff = (e.stdout ?? '').trim();
    }

    const stagedText = fs.readFileSync(stagingPath, 'utf-8');
    managedDiffStrictSingleLine = added === 1 && deleted === 1;
    managedDiffTargetedScene01Only =
      rawDiff.includes('name="Scene01"') &&
      rawDiff.includes('durationInFrames={270}') &&
      rawDiff.includes('durationInFrames={285}') &&
      stagedText.includes('durationInFrames={calcDynamicDuration(props)} name="Scene02_Dynamic"');
  } catch (err: any) {
    failureReason = `WS RPC E2E runtime error: ${err.message}`;
  } finally {
    if (ws) {
      try { ws.close(); } catch {}
    }
    try {
      await Promise.resolve(daemon.stop());
    } catch {}
    if (fs.existsSync(stagingPath)) {
      try { fs.unlinkSync(stagingPath); } catch {}
    }
  }

  const passed =
    !failureReason &&
    invalidParamRejectedWith32602 &&
    invalidParamDiskShaUnchanged &&
    opaqueSceneBlockedOverWs &&
    opaqueSceneDiskShaUnchanged &&
    managedSceneCommittedOverWs &&
    managedDiffStrictSingleLine &&
    managedDiffTargetedScene01Only;

  const summary: GuardRpcE2ESummary = {
    testCaseId: 'TC-INT-01',
    standard: 'ISO/IEC/IEEE 29148:2018 (M1.2 Audit Note #1 & #3 Full-Chain Guard Integration)',
    evaluatedAt: new Date().toISOString(),
    metrics: {
      invalidParamRejectedWith32602,
      invalidParamDiskShaUnchanged,
      opaqueSceneBlockedOverWs,
      opaqueSceneDiskShaUnchanged,
      managedSceneCommittedOverWs,
      managedDiffStrictSingleLine,
      managedDiffTargetedScene01Only
    },
    verdict: passed ? 'PASSED' : 'FAILED',
    failureReason
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm2_gate'),
    path.resolve(__dirname, 'm2_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'guard_rpc_e2e_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');
  }

  console.log(`\n[TC-INT-01 METRICS]`);
  console.log(`  -> Invalid(0) -> -32602  : ${invalidParamRejectedWith32602 ? 'PASS' : 'FAIL'} (SHA unchanged: ${invalidParamDiskShaUnchanged})`);
  console.log(`  -> Dynamic -> LOCKED     : ${opaqueSceneBlockedOverWs ? 'PASS' : 'FAIL'} (SHA unchanged: ${opaqueSceneDiskShaUnchanged})`);
  console.log(`  -> Managed -> COMMITTED  : ${managedSceneCommittedOverWs ? 'PASS' : 'FAIL'} (+1/-1 Scene01 only: ${managedDiffStrictSingleLine && managedDiffTargetedScene01Only})`);
  console.log(`\nTC-INT-01 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runGuardRpcE2EBenchmark()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-INT-01-FATAL]', err);
      process.exit(1);
    });
}
