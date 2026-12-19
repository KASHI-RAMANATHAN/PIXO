import React, { useEffect, useRef, useState } from 'react';
import {
  getDefaultProjectsDir,
  openInVscode,
  streamWriteFile,
} from '../desktop/tauriBridge';
import {
  FREE_DAILY_TOKEN_LIMIT,
  canSpendTokens,
  estimateTokens,
  formatTokens,
  loadTokenUsageState,
  recordTokens,
} from '../state/usageStore';
import { runBuildFile, runBuildPlan } from '../utils/aiClient';
import { soundSynth } from '../engine/soundSynth';

const EXAMPLE_IDEAS = [
  'Build a weather app in React',
  'Python scraper script',
  'Habit tracker web app',
];

function joinPath(rootDir, ...parts) {
  const sep = rootDir.includes('\\') && !rootDir.includes('/') ? '\\' : '/';
  const cleanRoot = rootDir.replace(/[\\/]+$/, '');
  const cleanParts = parts
    .map((p) => String(p || '').replace(/^[\\/]+|[\\/]+$/g, ''))
    .filter(Boolean);
  return [cleanRoot, ...cleanParts].join(sep);
}

function splitIntoChunks(text, chunkSize = 160) {
  const chunks = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks.length > 0 ? chunks : [''];
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function CodeBuilder({
  petConfig,
  proState,
  byokState,
  tokenUsage,
  onUpdateTokenUsage,
  onSaveByok,
  onOpenProActivation,
  onStartCoding,
  onUpdateCodingProgress,
  onFinishCoding,
  onStopCoding,
  onActiveFileChange,
  onCopyText,
}) {
  const isUnlimited = Boolean(proState?.active || byokState?.active);
  const remainingTokens = tokenUsage?.remaining ?? FREE_DAILY_TOKEN_LIMIT;
  const cancelledRef = useRef(false);
  const resumeStateRef = useRef(null); // { filesToBuild, fileIndex, targetFolder, completedCount, currentFileChunks, chunkIndex }

  const [baseDir, setBaseDir] = useState('~/Desktop/DeskPet-Projects');
  const [idea, setIdea] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | planning | planned | building | paused | done | error
  const [errorMsg, setErrorMsg] = useState('');
  const [pauseReason, setPauseReason] = useState('');

  const [plan, setPlan] = useState(null); // { projectName, folderSlug, summary, files: [{ path, purpose, estimatedTokens }] }
  const [selectedPaths, setSelectedPaths] = useState({});
  const [activeFile, setActiveFile] = useState('');
  const [fileStatuses, setFileStatuses] = useState({}); // path -> 'pending' | 'writing' | 'paused' | 'done' | 'error'
  const [progressPct, setProgressPct] = useState(0);
  const [tokensUsedThisBuild, setTokensUsedThisBuild] = useState(0);
  const [liveCode, setLiveCode] = useState('');
  const [lastFolder, setLastFolder] = useState('');
  const [vsCodeNotice, setVsCodeNotice] = useState('');

  // Inline quick BYOK refuel option inside pause card
  const [showInlineByok, setShowInlineByok] = useState(false);
  const [inlineByokKey, setInlineByokKey] = useState('');

  useEffect(() => {
    let alive = true;
    void getDefaultProjectsDir().then((dir) => {
      if (alive && dir) setBaseDir(dir);
    });
    return () => {
      alive = false;
      cancelledRef.current = true;
    };
  }, []);

  const handlePlan = async (e, overrideIdea) => {
    if (e) e.preventDefault();
    const targetIdea = String(overrideIdea ?? idea).trim();
    if (targetIdea.length < 3) return;
    if (overrideIdea) setIdea(targetIdea);

    const promptEst = estimateTokens(targetIdea) + 120;
    const latest = loadTokenUsageState();
    onUpdateTokenUsage?.(latest);
    if (!isUnlimited && !canSpendTokens(Math.min(promptEst, 250))) {
      soundSynth.playAlert();
      setPauseReason('plan');
      setPhase('paused');
      return;
    }

    setPauseReason('');
    setErrorMsg('');
    setVsCodeNotice('');
    setLiveCode('');
    setTokensUsedThisBuild(0);
    resumeStateRef.current = null;
    setPhase('planning');
    onStartCoding?.(10);

    try {
      const data = await runBuildPlan({
        idea: targetIdea,
        petName: petConfig.petName,
        vibe: petConfig.vibe,
        byokOverride: byokState?.active ? byokState : null,
      });
      if (!Array.isArray(data?.files) || data.files.length === 0) {
        setPhase('error');
        setErrorMsg('Could not create architecture plan.');
        onStopCoding?.();
        return;
      }

      const planCost = Number(data.planTokens) || estimateTokens(targetIdea + JSON.stringify(data.files));
      if (!isUnlimited) {
        const updated = recordTokens(planCost);
        onUpdateTokenUsage?.(updated);
      }
      setTokensUsedThisBuild(planCost);

      const files = data.files.slice(0, 10).map((f) => ({
        path: String(f.path),
        purpose: String(f.purpose || 'Project file'),
        estimatedTokens: Number(f.estimatedTokens) || 650,
      }));
      const checkedMap = {};
      const statusMap = {};
      files.forEach((f) => {
        checkedMap[f.path] = true;
        statusMap[f.path] = 'pending';
      });
      setPlan({
        projectName: String(data.projectName || 'Starter Project'),
        folderSlug: String(data.folderSlug || 'starter-project'),
        summary: String(data.summary || ''),
        files,
      });
      setSelectedPaths(checkedMap);
      setFileStatuses(statusMap);
      setPhase('planned');
      onStopCoding?.();
      soundSynth.playClick();
    } catch (err) {
      setPhase('error');
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Could not generate the build plan right now.');
      onStopCoding?.();
    }
  };

  const toggleFile = (filePath) => {
    setSelectedPaths((prev) => ({ ...prev, [filePath]: !prev[filePath] }));
  };

  const runBuildLoop = async ({
    filesToBuild,
    startIndex = 0,
    targetFolder,
    completedCount = 0,
    resumeChunks = null,
    resumeChunkIndex = 0,
    resumePreview = '',
    overrideByok = null,
  }) => {
    const unlimitedNow = Boolean(proState?.active || overrideByok?.active || byokState?.active);
    cancelledRef.current = false;
    setErrorMsg('');
    setPauseReason('');
    setPhase('building');
    onStartCoding?.(Math.max(8, progressPct));

    const allPaths = plan ? plan.files.map((f) => f.path) : filesToBuild.map((f) => f.path);
    let doneCount = completedCount;

    for (let fIdx = startIndex; fIdx < filesToBuild.length; fIdx += 1) {
      if (cancelledRef.current) break;
      const file = filesToBuild[fIdx];
      const fullFilePath = joinPath(targetFolder, file.path);

      // Mid-build fuel gate BEFORE generating the next file (skip if resuming mid-file)
      if (!unlimitedNow && !resumeChunks && !canSpendTokens(Math.min(250, file.estimatedTokens))) {
        resumeStateRef.current = {
          filesToBuild,
          fileIndex: fIdx,
          targetFolder,
          completedCount: doneCount,
          currentFileChunks: null,
          chunkIndex: 0,
          previewSoFar: '',
        };
        setFileStatuses((prev) => ({ ...prev, [file.path]: 'paused' }));
        setPauseReason(`Paused before ${file.path} — daily 25k free fuel depleted.`);
        setPhase('paused');
        onStopCoding?.();
        soundSynth.playAlert();
        return;
      }

      setActiveFile(file.path);
      onActiveFileChange?.(fullFilePath);
      setFileStatuses((prev) => ({ ...prev, [file.path]: 'writing' }));

      let chunks = fIdx === startIndex && resumeChunks ? resumeChunks : null;
      let startChunk = fIdx === startIndex && resumeChunks ? resumeChunkIndex : 0;
      let previewSoFar = fIdx === startIndex && resumeChunks ? resumePreview : '';

      if (!chunks) {
        setLiveCode('');
        try {
          const promptCost = estimateTokens(`${idea.trim()} ${file.path} ${file.purpose}`);
          const data = await runBuildFile({
            idea: idea.trim(),
            filePath: file.path,
            purpose: file.purpose,
            allFiles: allPaths,
            petName: petConfig.petName,
            vibe: petConfig.vibe,
            byokOverride: overrideByok || (byokState?.active ? byokState : null),
          });
          if (typeof data?.code !== 'string') {
            setFileStatuses((prev) => ({ ...prev, [file.path]: 'error' }));
            setErrorMsg(`Failed generating ${file.path}.`);
            setPhase('error');
            onStopCoding?.();
            return;
          }
          if (!unlimitedNow) {
            onUpdateTokenUsage?.(recordTokens(promptCost));
          }
          setTokensUsedThisBuild((t) => t + promptCost);
          chunks = splitIntoChunks(data.code, 160);
        } catch (err) {
          setFileStatuses((prev) => ({ ...prev, [file.path]: 'error' }));
          setErrorMsg(err instanceof Error && err.message ? err.message : `Failed generating ${file.path}.`);
          setPhase('error');
          onStopCoding?.();
          return;
        }
      }

      // Stream code chunks sequentially to disk & deduct live tokens
      for (let cIdx = startChunk; cIdx < chunks.length; cIdx += 1) {
        if (cancelledRef.current) break;
        const chunk = chunks[cIdx];
        const chunkTokens = estimateTokens(chunk);

        if (!unlimitedNow && !canSpendTokens(chunkTokens)) {
          resumeStateRef.current = {
            filesToBuild,
            fileIndex: fIdx,
            targetFolder,
            completedCount: doneCount,
            currentFileChunks: chunks,
            chunkIndex: cIdx,
            previewSoFar,
          };
          setFileStatuses((prev) => ({ ...prev, [file.path]: 'paused' }));
          setPauseReason(`Paused mid-file (${file.path}) — 25k free fuel reached.`);
          setPhase('paused');
          onStopCoding?.();
          soundSynth.playAlert();
          return;
        }

        await streamWriteFile(fullFilePath, chunk, cIdx > 0);
        if (!unlimitedNow) {
          onUpdateTokenUsage?.(recordTokens(chunkTokens));
        }
        setTokensUsedThisBuild((t) => t + chunkTokens);
        previewSoFar += chunk;
        setLiveCode(previewSoFar);

        const frac = (fIdx + (cIdx + 1) / chunks.length) / filesToBuild.length;
        const pct = Math.min(98, Math.round(6 + frac * 92));
        setProgressPct(pct);
        onUpdateCodingProgress?.(pct);
        await wait(24);
      }

      // Clear resume payload after finishing the file
      resumeChunks = null;
      startChunk = 0;
      previewSoFar = '';
      setFileStatuses((prev) => ({ ...prev, [file.path]: 'done' }));
      doneCount += 1;
    }

    resumeStateRef.current = null;
    setProgressPct(100);
    setActiveFile('');
    setPhase('done');
    onFinishCoding?.(`Built ${doneCount} file${doneCount === 1 ? '' : 's'} in ${plan?.folderSlug || 'project'}!`);
  };

  const handleBuildInVsCode = async () => {
    if (!plan) return;
    const filesToBuild = plan.files.filter((f) => selectedPaths[f.path]);
    if (filesToBuild.length === 0) {
      setErrorMsg('Select at least one file to build.');
      return;
    }

    if (!isUnlimited && !canSpendTokens(200)) {
      resumeStateRef.current = {
        filesToBuild,
        fileIndex: 0,
        targetFolder: joinPath(baseDir, plan.folderSlug),
        completedCount: 0,
        currentFileChunks: null,
        chunkIndex: 0,
        previewSoFar: '',
      };
      setPauseReason('Out of daily 25k free fuel. Refuel to start streaming.');
      setPhase('paused');
      soundSynth.playAlert();
      return;
    }

    const targetFolder = joinPath(baseDir, plan.folderSlug);
    const firstFullPath = joinPath(targetFolder, filesToBuild[0].path);
    setLastFolder(targetFolder);
    setVsCodeNotice('');
    setProgressPct(6);

    const openRes = await openInVscode(targetFolder, firstFullPath);
    if (openRes.simulated) {
      setVsCodeNotice(`Preview: simulates VS Code in ${targetFolder}`);
    } else if (!openRes.ok) {
      setVsCodeNotice(openRes.error || 'VS Code CLI unavailable — still writing files to disk.');
    }

    await runBuildLoop({
      filesToBuild,
      startIndex: 0,
      targetFolder,
      completedCount: 0,
    });
  };

  const handleResumeBuild = async (overrideByok = null) => {
    const rs = resumeStateRef.current;
    if (!rs) {
      if (plan) {
        await handleBuildInVsCode();
      } else {
        setPhase('idle');
        setPauseReason('');
      }
      return;
    }
    await runBuildLoop({
      filesToBuild: rs.filesToBuild,
      startIndex: rs.fileIndex,
      targetFolder: rs.targetFolder,
      completedCount: rs.completedCount,
      resumeChunks: rs.currentFileChunks,
      resumeChunkIndex: rs.chunkIndex,
      resumePreview: rs.previewSoFar,
      overrideByok,
    });
  };

  const handleSaveInlineByok = async (e) => {
    e.preventDefault();
    const cleaned = inlineByokKey.trim();
    if (!cleaned || !onSaveByok) return;
    const saved = onSaveByok(cleaned);
    setInlineByokKey('');
    setShowInlineByok(false);
    await handleResumeBuild(saved);
  };

  const handleReset = () => {
    cancelledRef.current = true;
    resumeStateRef.current = null;
    setPlan(null);
    setSelectedPaths({});
    setFileStatuses({});
    setActiveFile('');
    setLiveCode('');
    setErrorMsg('');
    setPauseReason('');
    setVsCodeNotice('');
    setTokensUsedThisBuild(0);
    setProgressPct(0);
    setPhase('idle');
    onStopCoding?.();
  };

  const selectedFiles = plan ? plan.files.filter((f) => selectedPaths[f.path]) : [];
  const selectedCount = selectedFiles.length;
  const selectedEstimatedTokens = selectedFiles.reduce((sum, f) => sum + (f.estimatedTokens || 650), 0);

  return (
    <div className="dp-builder">
      {/* Compact header line */}
      <div className="dp-builder-meta">
        <span className="dp-label">VS Code Builder</span>
        <span className={`dp-footer-counter ${isUnlimited ? 'dp-footer-counter--pro' : ''}`}>
          {isUnlimited
            ? (proState?.active ? 'PRO · Unlimited' : 'BYOK · Unlimited')
            : `${formatTokens(remainingTokens)} fuel left`}
        </span>
      </div>

      {/* Idea input + Plan button */}
      <form className="dp-input-row" onSubmit={(e) => void handlePlan(e)}>
        <input
          className="dp-input"
          type="text"
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          placeholder="Build a weather app in React…"
          disabled={phase === 'planning' || phase === 'building'}
        />
        <button
          type="submit"
          className="dp-btn dp-btn--accent dp-btn--sm"
          disabled={idea.trim().length < 3 || phase === 'planning' || phase === 'building'}
        >
          {phase === 'planning' ? '…' : 'Plan'}
        </button>
      </form>

      {/* Quick starter ideas when idle */}
      {phase === 'idle' && (
        <div className="dp-builder-chips">
          {EXAMPLE_IDEAS.map((sample) => (
            <button
              key={sample}
              type="button"
              className="dp-quick-chip"
              onClick={() => void handlePlan(null, sample)}
            >
              {sample}
            </button>
          ))}
        </div>
      )}

      {/* Mid-build Refuel with Pro Pass (or inline BYOK key) card */}
      {phase === 'paused' && (
        <div className="dp-upgrade-card" role="region" aria-label="Refuel with Pro Pass">
          <div className="dp-upgrade-head">
            <span className="dp-upgrade-title">
              {isUnlimited ? 'Fuel unlocked — ready to resume' : 'Refuel with Pro Pass'}
            </span>
          </div>
          <p className="dp-upgrade-copy">
            {isUnlimited
              ? 'Pro / BYOK is now active. Resume streaming right where your build paused.'
              : (pauseReason || 'You reached your 25k daily free fuel limit. Refuel with Pro Pass or paste a BYOK key to resume immediately.')}
          </p>

          {isUnlimited ? (
            <button
              type="button"
              className="dp-btn dp-btn--accent dp-btn--sm dp-btn--full"
              onClick={() => void handleResumeBuild()}
            >
              Resume Build
            </button>
          ) : (
            <>
              <div className="dp-row">
                <button
                  type="button"
                  className="dp-btn dp-btn--accent dp-btn--sm"
                  style={{ flex: 1 }}
                  onClick={onOpenProActivation}
                >
                  Refuel with Pro Pass
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn--sm"
                  onClick={() => setShowInlineByok((v) => !v)}
                >
                  {showInlineByok ? 'Hide Key' : 'BYOK'}
                </button>
              </div>
              {showInlineByok && (
                <form className="dp-key-row" onSubmit={(e) => void handleSaveInlineByok(e)}>
                  <input
                    className="dp-key-input"
                    type="password"
                    value={inlineByokKey}
                    onChange={(e) => setInlineByokKey(e.target.value)}
                    placeholder="Paste Gemini or OpenRouter key…"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="submit"
                    className="dp-btn dp-btn--accent dp-btn--sm"
                    disabled={!inlineByokKey.trim()}
                  >
                    Resume
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      )}

      {/* Error feedback */}
      {errorMsg && (
        <div className="dp-inline-note dp-inline-note--err">{errorMsg}</div>
      )}

      {/* 1. Architecture Plan: 5-10 files + estimated token cost badge */}
      {plan && (
        <div className="dp-plan-card">
          <div className="dp-settings-head">
            <span className="dp-plan-title">{plan.projectName}</span>
            <span className="dp-local-badge">~{formatTokens(selectedEstimatedTokens)} tokens</span>
          </div>
          {plan.summary && (
            <span className="dp-inline-note">{plan.summary}</span>
          )}

          <div className="dp-plan-list dp-plan-list--scroll">
            {plan.files.map((file) => {
              const status = fileStatuses[file.path] || 'pending';
              return (
                <label
                  key={file.path}
                  className={`dp-plan-item ${status === 'writing' ? 'dp-plan-item--writing' : ''} ${status === 'paused' ? 'dp-plan-item--paused' : ''} ${status === 'done' ? 'dp-plan-item--done' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(selectedPaths[file.path])}
                    onChange={() => toggleFile(file.path)}
                    disabled={phase === 'building' || phase === 'paused' || phase === 'done'}
                  />
                  <span className="dp-plan-file-meta">
                    <span className="dp-plan-path">{file.path}</span>
                    <span className="dp-plan-purpose">{file.purpose}</span>
                  </span>
                  <span className="dp-plan-status">
                    {status === 'writing'
                      ? 'TYPING'
                      : status === 'paused'
                        ? 'PAUSED'
                        : status === 'done'
                          ? 'DONE'
                          : status === 'error'
                            ? 'ERR'
                            : `~${formatTokens(file.estimatedTokens)}`}
                  </span>
                </label>
              );
            })}
          </div>

          {/* Live progress bar while streaming code */}
          {(phase === 'building' || phase === 'paused' || phase === 'done') && (
            <div className="dp-build-progress-wrap">
              <div className="dp-build-progress-top">
                <span>
                  {phase === 'building'
                    ? `Streaming ${activeFile || 'files'}…`
                    : phase === 'paused'
                      ? `Paused · ${formatTokens(tokensUsedThisBuild)} used`
                      : `Complete · ${formatTokens(tokensUsedThisBuild)} tokens`}
                </span>
                <span>{progressPct}%</span>
              </div>
              <div className="dp-build-progress-track">
                <div
                  className={`dp-build-progress-fill ${phase === 'paused' ? 'dp-build-progress-fill--paused' : ''}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {vsCodeNotice && (
            <span className="dp-inline-note">{vsCodeNotice}</span>
          )}

          {/* Action buttons */}
          <div className="dp-row">
            {phase === 'planned' && (
              <button
                type="button"
                className="dp-btn dp-btn--accent dp-btn--sm dp-btn--full"
                onClick={() => void handleBuildInVsCode()}
                disabled={selectedCount === 0}
              >
                Build in VS Code ({selectedCount} files)
              </button>
            )}
            {phase === 'done' && (
              <>
                <button
                  type="button"
                  className="dp-btn dp-btn--accent dp-btn--sm"
                  onClick={() => void openInVscode(lastFolder || joinPath(baseDir, plan.folderSlug))}
                >
                  Open VS Code
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn--sm"
                  onClick={handleReset}
                >
                  New Build
                </button>
              </>
            )}
            {(phase === 'planned' || phase === 'paused' || phase === 'error') && (
              <button
                type="button"
                className="dp-btn dp-btn--sm"
                onClick={handleReset}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Live streaming code preview */}
      {liveCode && (
        <div className="dp-live-code-box">
          <div className="dp-settings-head">
            <span className="dp-sublabel">{activeFile || 'Latest file'}</span>
            <button
              type="button"
              className="dp-btn dp-btn--sm"
              onClick={() => onCopyText?.(liveCode)}
            >
              Copy
            </button>
          </div>
          <pre className="dp-code dp-code--stream">{liveCode}</pre>
        </div>
      )}
    </div>
  );
}
