import {stripVTControlCharacters} from 'node:util';
export function retrySafePagesArtifact(workflow) {
  const block=action=>workflow.match(new RegExp(`uses:\\s*actions/${action}@[^\\n]+\\n([\\s\\S]*?)(?=\\n\\s{6}-\\s|$)`,'u'))?.[1] || '';
  const upload=block('upload-artifact').match(/^\s+name:\s*(.+)$/mu)?.[1]?.trim();
  const deployed=block('deploy-pages').match(/^\s+artifact_name:\s*(.+)$/mu)?.[1]?.trim();
  return Boolean(upload && upload===deployed && /\$\{\{\s*github\.run_id\s*\}\}/u.test(upload) && /\$\{\{\s*github\.run_attempt\s*\}\}/u.test(upload));
}

function visibleUploadedArtifact(run, logs, artifacts) {
  const name=`github-pages-${run.id}-${run.run_attempt}`;
  const uploaded=logs.split(/\r?\n/u).find(line=>line.includes(`Artifact ${name} has been successfully uploaded!`));
  const id=uploaded?.match(/\bArtifact ID(?: is)? (\d+)\b/u)?.[1];
  const matches=Array.isArray(artifacts?.artifacts) ? artifacts.artifacts.filter(artifact=>artifact.name===name) : [];
  if(!id || matches.length!==1)return null;
  const artifact=matches[0];
  return String(artifact.id)===id && artifact.expired===false && artifact.size_in_bytes>0
    && (!artifact.workflow_run || (artifact.workflow_run.id===run.id && artifact.workflow_run.head_sha===run.head_sha))
    ? artifact : null;
}

function uploadedArtifactAvailable(run, logs, errors, artifacts) {
  const name=`github-pages-${run.id}-${run.run_attempt}`;
  const missing=`No artifacts named "${name}" were found for this workflow run. Ensure artifacts are uploaded with actions/upload-artifact@v4 or later.`;
  const metadata='Fetching artifact metadata failed. Is githubstatus.com reporting issues with API requests, Pages, or Actions? Please re-run the deployment at a later time.';
  if(!errors.some(error=>error===missing || error===`Error: ${missing}`)
    || errors.some(error=>![missing,`Error: ${missing}`,metadata].includes(error)))return null;
  return visibleUploadedArtifact(run, logs, artifacts);
}

// Retry only observed deployment faults; data/build gates stay blocking.
export function recoverFailedPages({runs,sourceSha,workflowId,repository,attempts={},sourceEquivalent,readFailure,rerun,dispatch,record}) {
  if(!/^[a-f0-9]{40}$/u.test(sourceSha) || !Number.isSafeInteger(workflowId))throw Error('invalid_pages_recovery_identity');
  const deploymentSource = run => run.event==='push' ? run.head_sha
    : run.event==='workflow_dispatch' && typeof run.display_title==='string'
      ? run.display_title.match(/^Deploy Frontstage to GitHub Pages ([a-f0-9]{40})$/u)?.[1] : null;
  const equivalent = (base,head) => /^[a-f0-9]{40}$/u.test(base || '') && /^[a-f0-9]{40}$/u.test(head || '')
    && (base===head || sourceEquivalent?.(base,head)===true);
  const matchesSource = run => {
    const candidate=deploymentSource(run);
    if(candidate===sourceSha)return true;
    // Backend-only main advancement requires proven ancestry and unchanged
    // deployed inputs. The artifact keeps its original source and retry budget.
    return equivalent(candidate,sourceSha) && equivalent(run.head_sha,sourceSha);
  };
  const candidates=runs.filter(run=>run.workflow_id===workflowId && run.path==='.github/workflows/github-pages.yml'
    && run.head_repository?.full_name===repository && run.head_branch==='main' && matchesSource(run))
    .sort((a,b)=>b.id-a.id);
  const run=candidates[0];
  if(!run || run.conclusion==='success')return {status:'not_needed'};
  if(run.status!=='completed')return {status:'waiting',run_id:run.id};
  const blocked=reason=>({status:'blocked',reason,run_id:run.id});
  if(!Number.isSafeInteger(run.id)||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<1)return blocked('invalid_run_identity');
  if(run.conclusion!=='failure')return blocked('deployment_not_successful');
  const artifactSource=deploymentSource(run);
  const key=`${run.id}:${run.run_attempt}`;
  if(attempts[key])return blocked('rerun_outcome_unconfirmed');
  if(run.run_attempt>=3 || Object.values(attempts).filter(a=>equivalent(a.source_sha,sourceSha)).length>=2)return blocked('retry_limit');
  const {jobs,logs:rawLogs,workflow,artifacts}=readFailure(run);
  const logs=stripVTControlCharacters(rawLogs);
  if(!retrySafePagesArtifact(workflow || ''))return blocked('workflow_not_retry_safe');
  const failed=jobs.filter(job=>job.conclusion==='failure');
  const deployOnly=failed.length>0 && failed.every(job=>{
    const failures=(job.steps||[]).filter(step=>step.conclusion==='failure');
    return failures.length===1 && failures[0].name==='Deploy to GitHub Pages';
  });
  const errors=[...rawLogs.matchAll(/##\[error\]([^\r\n]+)/gu)].map(m=>stripVTControlCharacters(m[1]).trim());
  const syncingTimeout=logs.includes('Current status: syncing_files') && errors.length>0
    && errors.every(error=>error==='Timeout reached, aborting!');
  const uploaded=failed.every(job=>(job.steps||[]).some(step=>step.name==='Upload Frontstage artifact' && step.conclusion==='success'));
  const artifact=uploaded ? uploadedArtifactAvailable(run,logs,errors,artifacts) : null;
  const previous=attempts[`${run.id}:${run.run_attempt-1}`];
  const statuses=logs.split(/\r?\n/u).filter(line=>line.includes('Current status:'))
    .map(line=>line.split('Current status:')[1].trim());
  const blankArtifact=uploaded ? visibleUploadedArtifact(run,logs,artifacts) : null;
  // Reusing a commit whose Pages record became blank after syncing timed out
  // can repeat the same server-side state. A newer main is usable only when
  // its Pages inputs have already been proven identical by the caller.
  const freshSource=Boolean(dispatch && run.head_sha!==sourceSha && equivalent(run.head_sha,sourceSha)
    && previous?.run_id===run.id && previous.prior_attempt===run.run_attempt-1
    && previous.source_sha===artifactSource && previous.status==='submitted'
    && previous.failure_kind==='syncing_files_timeout'
    && statuses.length>1 && statuses.every(status=>status==='')
    && logs.includes(`Created deployment for ${run.head_sha}, ID: ${run.head_sha}`)
    && errors.length>0 && errors.every(error=>error==='Timeout reached, aborting!')
    && blankArtifact?.workflow_run?.id===run.id && blankArtifact.workflow_run.head_sha===run.head_sha);
  if(!deployOnly || (!syncingTimeout && !artifact && !freshSource))return blocked('unrecognized_deployment_failure');
  // Persist intent before the write. A lost response never permits replay of
  // this run/attempt; later API observations can show the queued/new attempt.
  let receipt={key,run_id:run.id,prior_attempt:run.run_attempt,source_sha:artifactSource,...(artifactSource!==sourceSha?{accepted_source_sha:sourceSha,source_equivalence:'pages_inputs'}:{}),status:'unknown',requested_at:new Date().toISOString(),
    failure_kind:freshSource?'empty_status_after_sync_timeout':artifact?'uploaded_artifact_lookup_unavailable':'syncing_files_timeout',
    ...(freshSource?{action:'workflow_dispatch',requested_source_sha:sourceSha,artifact_id:blankArtifact.id,artifact_name:blankArtifact.name}:{}),
    ...(artifact?{artifact_id:artifact.id,artifact_name:artifact.name}:{})};
  record(receipt);
  try {if(freshSource)dispatch(sourceSha);else rerun(run);receipt={...receipt,status:'submitted'};record(receipt);return {status:'rerun_requested',run_id:run.id};}
  catch(error){record({...receipt,error:error.message});return blocked('rerun_outcome_unconfirmed');}
}
