import test from 'node:test';import assert from 'node:assert/strict';
import {recoverFailedPages,retrySafePagesArtifact} from '../pages-recovery.mjs';
import fs from 'node:fs';
const sha='a'.repeat(40),repository='owner/repo';
const run={id:10,workflow_id:7,path:'.github/workflows/github-pages.yml',head_repository:{full_name:repository},head_branch:'main',event:'push',head_sha:sha,status:'completed',conclusion:'failure',run_attempt:1};
const workflow=fs.readFileSync(new URL('../../../.github/workflows/github-pages.yml',import.meta.url),'utf8');
const failure={workflow,jobs:[{conclusion:'failure',steps:[{name:'Build',conclusion:'success'},{name:'Deploy to GitHub Pages',conclusion:'failure'}]}],logs:'Current status: syncing_files\n##[error]Timeout reached, aborting!\n##[error]Timeout reached, aborting!'};
function check({runs=[run],attempts={},result=failure,writeError=false,sourceEquivalent,dispatch,sourceSha=sha}={}){const receipts=[],writes=[];const output=recoverFailedPages({runs,attempts,sourceSha,workflowId:7,repository,sourceEquivalent,dispatch:dispatch && (source=>{assert.equal(receipts.at(-1).status,'unknown');return dispatch(source);}),readFailure:()=>result,record:r=>receipts.push(r),rerun:r=>{assert.equal(receipts.at(-1).status,'unknown');writes.push(r.id);if(writeError)throw Error('connection_lost');}});return {output,receipts,writes};}
test('observed Pages syncing timeout persists intent and reruns only the failed job',()=>{const r=check();assert.equal(r.output.status,'rerun_requested');assert.deepEqual(r.writes,[10]);assert.deepEqual(r.receipts.map(r=>r.status),['unknown','submitted']);});
test('running and successful deployments never receive a retry',()=>{for(const patch of [{status:'in_progress',conclusion:null},{conclusion:'success'}])assert.equal(check({runs:[{...run,...patch}]}).writes.length,0);});
test('workflow, repository, branch, event and exact source are bound before recovery',()=>{for(const patch of [{workflow_id:8},{path:'other.yml'},{head_repository:{full_name:'fork/repo'}},{head_branch:'other'},{event:'workflow_run'},{head_sha:'b'.repeat(40)}])assert.equal(check({runs:[{...run,...patch}]}).output.status,'not_needed');const dispatch={...run,event:'workflow_dispatch',head_sha:'b'.repeat(40),display_title:`Deploy Frontstage to GitHub Pages ${sha}`};assert.equal(check({runs:[dispatch]}).output.status,'rerun_requested');});
test('a newer active or successful deployment prevents replay of an old failure',()=>{for(const patch of [{status:'in_progress',conclusion:null},{conclusion:'success'}])assert.equal(check({runs:[run,{...run,id:11,...patch}]}).writes.length,0);});
test('unknown, permission, data/build and mixed failures stop instead of spinning or rerunning',()=>{for(const result of [{...failure,workflow:'legacy artifact'}, {...failure,logs:'##[error]Forbidden'}, {...failure,logs:failure.logs+'\n##[error]Fact quality failed'}, {...failure,jobs:[{conclusion:'failure',steps:[{name:'Build',conclusion:'failure'}]}]}, {...failure,logs:''}]){const r=check({result});assert.equal(r.output.status,'blocked');assert.equal(r.writes.length,0);}assert.equal(check({runs:[{...run,conclusion:'cancelled'}]}).output.status,'blocked');});
test('retries stop at three GitHub attempts or two recorded source recovery requests',()=>{for(const data of [{runs:[{...run,run_attempt:3}]},{attempts:{one:{source_sha:sha},two:{source_sha:sha}}}]){const r=check(data);assert.equal(r.output.reason,'retry_limit');assert.equal(r.writes.length,0);}});
test('unknown/submitted mutations are retained and never repeated for an unchanged API attempt',()=>{const first=check({writeError:true});assert.equal(first.output.reason,'rerun_outcome_unconfirmed');assert.equal(first.receipts.at(-1).status,'unknown');for(const status of ['unknown','submitted']){const r=check({attempts:{'10:1':{source_sha:sha,status}}});assert.equal(r.output.reason,'rerun_outcome_unconfirmed');assert.equal(r.writes.length,0);}const observed=check({attempts:{'10:1':first.receipts[0]},runs:[{...run,run_attempt:2,status:'queued',conclusion:null}]});assert.equal(observed.output.status,'waiting');assert.equal(observed.writes.length,0);});

test('Pages upload and deployment select the same artifact unique to both run and attempt',()=>{
 const workflow=fs.readFileSync(new URL('../../../.github/workflows/github-pages.yml',import.meta.url),'utf8');
 assert.equal(retrySafePagesArtifact(workflow),true);
 for(const broken of [workflow.replaceAll('${{ github.run_attempt }}','1'),workflow.replaceAll('${{ github.run_id }}','1'),workflow.replace('artifact_name: github-pages-','artifact_name: different-')])assert.equal(retrySafePagesArtifact(broken),false);
});


const artifactName='github-pages-10-1',artifactId=91;
const lookupFailure={
 ...failure,
 jobs:[{conclusion:'failure',steps:[{name:'Build',conclusion:'success'},{name:'Upload Frontstage artifact',conclusion:'success'},{name:'Deploy to GitHub Pages',conclusion:'failure'}]}],
 logs:'Artifact '+artifactName+' has been successfully uploaded! Final size is 123 bytes. Artifact ID is '+artifactId+'\n##[error]Fetching artifact metadata failed. Is githubstatus.com reporting issues with API requests, Pages, or Actions? Please re-run the deployment at a later time.\n##[error]Error: No artifacts named "'+artifactName+'" were found for this workflow run. Ensure artifacts are uploaded with actions/upload-artifact@v4 or later.',
 artifacts:{artifacts:[{id:artifactId,name:artifactName,expired:false,size_in_bytes:123,workflow_run:{id:run.id,head_sha:run.head_sha}}]},
};
test('a successful upload with an independently visible exact artifact can recover a deployment lookup failure',()=>{
 const r=check({result:lookupFailure});assert.equal(r.output.status,'rerun_requested');assert.deepEqual(r.writes,[10]);assert.equal(r.receipts[0].artifact_id,artifactId);assert.equal(r.receipts[0].artifact_name,artifactName);assert.equal(r.receipts[0].failure_kind,'uploaded_artifact_lookup_unavailable');
});
test('lookup recovery rejects missing, ambiguous, stale, expired or empty artifacts',()=>{
 const valid=lookupFailure.artifacts.artifacts[0];
 for(const artifacts of [undefined,{artifacts:[]},{artifacts:[valid,valid]},...[
  {id:92},{name:'github-pages-10-2'},{expired:true},{size_in_bytes:0},{workflow_run:{id:11,head_sha:sha}},{workflow_run:{id:10,head_sha:'b'.repeat(40)}}
 ].map(patch=>({artifacts:[{...valid,...patch}]}))]){
  const r=check({result:{...lookupFailure,artifacts}});assert.equal(r.output.status,'blocked');assert.equal(r.writes.length,0);
 }
});
test('an artifact alone cannot waive upload, build or mixed-error failures',()=>{
 for(const result of [
  {...lookupFailure,jobs:failure.jobs},
  {...lookupFailure,jobs:[{conclusion:'failure',steps:[{name:'Upload Frontstage artifact',conclusion:'failure'},{name:'Deploy to GitHub Pages',conclusion:'failure'}]}]},
  {...lookupFailure,logs:lookupFailure.logs+'\n##[error]Forbidden'},
  {...lookupFailure,logs:lookupFailure.logs+'\n##[error]Fact quality failed'},
  {...lookupFailure,logs:lookupFailure.logs.replace('Artifact ID is 91','Artifact ID is 92')},
 ]){const r=check({result});assert.equal(r.output.status,'blocked');assert.equal(r.writes.length,0);}
});
test('artifact lookup recovery obeys the same attempt limits and unknown-write protection',()=>{
 for(const data of [{runs:[{...run,run_attempt:3}]},{attempts:{one:{source_sha:sha},two:{source_sha:sha}}},{attempts:{'10:1':{source_sha:sha,status:'unknown'}}}]){
  const r=check({...data,result:lookupFailure});assert.equal(r.output.status,'blocked');assert.equal(r.writes.length,0);
 }
 const lost=check({result:lookupFailure,writeError:true});assert.equal(lost.output.reason,'rerun_outcome_unconfirmed');assert.equal(lost.receipts.at(-1).status,'unknown');
});

const oldSha='b'.repeat(40),unrelatedSha='c'.repeat(40);
const samePages=(base,head)=>base===oldSha && head===sha;
test('backend-only main advancement recovers the original artifact without resetting its source identity',()=>{
 const r=check({runs:[{...run,head_sha:oldSha}],sourceEquivalent:samePages});
 assert.equal(r.output.status,'rerun_requested');
 assert.equal(r.receipts[0].source_sha,oldSha);assert.equal(r.receipts[0].accepted_source_sha,sha);
 assert.deepEqual(r.receipts.map(r=>r.status),['unknown','submitted']);
});
test('equivalent recovery requires proof and retains workflow, repository, branch and event guards',()=>{
 const old={...run,head_sha:oldSha};
 for(const sourceEquivalent of [undefined,()=>false,()=>Promise.resolve(true)])
  assert.equal(check({runs:[old],sourceEquivalent}).writes.length,0);
 for(const patch of [{workflow_id:8},{path:'other.yml'},{head_repository:{full_name:'fork/repo'}},{head_branch:'other'},{event:'workflow_run'}])
  assert.equal(check({runs:[{...old,...patch}],sourceEquivalent:()=>true}).writes.length,0);
});
test('equivalent manual deployments bind both the declared source and workflow head',()=>{
 const dispatch={...run,event:'workflow_dispatch',head_sha:sha,display_title:'Deploy Frontstage to GitHub Pages '+oldSha};
 assert.equal(check({runs:[dispatch],sourceEquivalent:samePages}).output.status,'rerun_requested');
 for(const patch of [{head_sha:unrelatedSha},{display_title:'Deploy an unrelated source'},{display_title:'Deploy Frontstage to GitHub Pages '+unrelatedSha}])
  assert.equal(check({runs:[{...dispatch,...patch}],sourceEquivalent:samePages}).writes.length,0);
});
test('source-equivalent backend commits share recovery capacity and unknown-write protection',()=>{
 const runs=[{...run,head_sha:oldSha}];
 assert.equal(check({runs,sourceEquivalent:samePages,attempts:{one:{source_sha:oldSha},two:{source_sha:sha}}}).output.reason,'retry_limit');
 assert.equal(check({runs,sourceEquivalent:samePages,attempts:{'10:1':{source_sha:oldSha,status:'unknown'}}}).output.reason,'rerun_outcome_unconfirmed');
 assert.equal(check({runs:[{...runs[0],run_attempt:2,status:'queued',conclusion:null}],sourceEquivalent:samePages}).output.status,'waiting');
 assert.equal(check({runs:[{...runs[0],run_attempt:3}],sourceEquivalent:samePages}).output.reason,'retry_limit');
});
test('input equivalence cannot approve data, build, permission or mixed deployment failures',()=>{
 for(const result of [{...failure,logs:'##[error]Forbidden'},{...failure,logs:failure.logs+'\n##[error]Fact quality failed'},{...failure,jobs:[{conclusion:'failure',steps:[{name:'Build',conclusion:'failure'}]}]}])
  assert.equal(check({runs:[{...run,head_sha:oldSha}],sourceEquivalent:samePages,result}).output.status,'blocked');
});
test('terminal color controls are data and cannot hide an additional failure',()=>{
 assert.equal(check({result:{...failure,logs:'\x1b[32m'+failure.logs+'\x1b[0m'}}).output.status,'rerun_requested');
 assert.equal(check({result:{...failure,logs:failure.logs+'\n\x1b[31m##[error]Forbidden\x1b[0m'}}).output.status,'blocked');
});

test('OSC terminal metadata cannot conceal a raw GitHub error annotation',()=>{
 const logs=failure.logs+'\n\x1b]0;##[error]Forbidden\x07';
 assert.equal(check({result:{...failure,logs}}).output.status,'blocked');
});


const blankRun={...run,head_sha:oldSha,run_attempt:2};
const blankName='github-pages-10-2';
const blankFailure={
 ...failure,
 jobs:lookupFailure.jobs,
 logs:'Artifact '+blankName+' has been successfully uploaded! Final size is 123 bytes. Artifact ID is 91\nCreated deployment for '+oldSha+', ID: '+oldSha+'\nCurrent status: \nCurrent status: \n##[error]Timeout reached, aborting!\n##[error]Timeout reached, aborting!',
 artifacts:{artifacts:[{id:91,name:blankName,expired:false,size_in_bytes:123,workflow_run:{id:10,head_sha:oldSha}}]}
};
const syncAttempt={'10:1':{run_id:10,prior_attempt:1,source_sha:oldSha,status:'submitted',failure_kind:'syncing_files_timeout'}};
test('a blank status after a known syncing timeout dispatches unchanged reviewed Pages inputs at a newer main source',()=>{
 const dispatched=[];
 const r=check({runs:[blankRun],attempts:syncAttempt,sourceEquivalent:samePages,result:blankFailure,dispatch:source=>dispatched.push(source)});
 assert.equal(r.output.status,'rerun_requested');assert.deepEqual(r.writes,[]);assert.deepEqual(dispatched,[sha]);
 assert.deepEqual(r.receipts.map(r=>r.status),['unknown','submitted']);
 assert.equal(r.receipts[0].source_sha,oldSha);assert.equal(r.receipts[0].requested_source_sha,sha);
 assert.equal(r.receipts[0].action,'workflow_dispatch');assert.equal(r.receipts[0].failure_kind,'empty_status_after_sync_timeout');
});
test('empty status alone cannot trigger a fresh deployment without prior fault, a new equivalent source or a bound artifact',()=>{
 const valid=blankFailure.artifacts.artifacts[0];
 for(const patch of [
  {attempts:{}},{attempts:{'10:1':{...syncAttempt['10:1'],status:'unknown'}}},
  {attempts:{'10:1':{...syncAttempt['10:1'],failure_kind:'other'}}},
  {attempts:{'10:1':{...syncAttempt['10:1'],run_id:11}}},
  {attempts:{'10:1':{...syncAttempt['10:1'],source_sha:sha}}},
  {attempts:{'10:1':{...syncAttempt['10:1'],prior_attempt:0}}},
  {sourceEquivalent:()=>false},{sourceSha:oldSha},
  {result:{...blankFailure,artifacts:{artifacts:[]}}},
  ...[{expired:true},{id:92},{workflow_run:null},{workflow_run:{id:10,head_sha:sha}}].map(a=>({result:{...blankFailure,artifacts:{artifacts:[{...valid,...a}]}}})),
  {result:{...blankFailure,logs:blankFailure.logs+'\n##[error]Forbidden'}},
  {result:{...blankFailure,logs:blankFailure.logs+'\nCurrent status: deployment_in_progress'}},
  {result:{...blankFailure,logs:blankFailure.logs.replace('Created deployment for '+oldSha,'Created deployment for '+sha)}},
  {result:{...blankFailure,jobs:failure.jobs}}
 ]) {
  let count=0;const r=check({runs:[blankRun],attempts:syncAttempt,sourceEquivalent:samePages,result:blankFailure,dispatch:()=>count++,...patch});
  assert.equal(count,0);assert.equal(r.writes.length,0);
 }
});
test('fresh equivalent dispatch shares retry limits and preserves intent on an unknown write response',()=>{
 let calls=0;
 const config={runs:[blankRun],attempts:syncAttempt,sourceEquivalent:samePages,result:blankFailure,dispatch:()=>{calls++;throw Error('connection_lost');}};
 const r=check(config);assert.equal(calls,1);assert.equal(r.output.reason,'rerun_outcome_unconfirmed');assert.equal(r.receipts.at(-1).status,'unknown');
 const attempts={...syncAttempt,'10:2':r.receipts.at(-1)};
 assert.equal(check({...config,attempts}).output.reason,'rerun_outcome_unconfirmed');assert.equal(calls,1);
 assert.equal(check({...config,runs:[{...blankRun,id:11}],attempts}).output.reason,'retry_limit');assert.equal(calls,1);
});
