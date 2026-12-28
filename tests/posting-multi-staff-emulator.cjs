'use strict';
// Full live-rebased Rules, real application snapshots, and a local demo project only.
const assert = require('node:assert/strict');
const core = require('../posting-p03-core.js');
const project = 'demo-seedstudio-posting-multistaff';
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8189' ||
    process.env.GCLOUD_PROJECT !== project) throw new Error('EMULATOR_ONLY_ENV_GUARD');
const origin = 'http://127.0.0.1:8189';
const documents = `projects/${project}/databases/(default)/documents`;
let passed = 0, operation = 0;

// Emulator mock identities; no production endpoint is reachable from this harness.
function identity(uid) {
  const now = Math.floor(Date.now()/1000);
  const enc = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return enc({alg:'none',typ:'JWT'}) + '.' + enc({
    iss:`https://securetoken.google.com/${project}`,aud:project,user_id:uid,sub:uid,
    email:`${uid}@example.invalid`,auth_time:now,iat:now,exp:now+3600,
    firebase:{sign_in_provider:'custom',identities:{}}
  }) + '.';
}
function field(v) {
  if (v === null) return {nullValue:null};
  if (Array.isArray(v)) return {arrayValue:{values:v.map(field)}};
  if (typeof v === 'object') return {mapValue:{fields:fields(v)}};
  if (typeof v === 'boolean') return {booleanValue:v};
  if (Number.isSafeInteger(v)) return {integerValue:String(v)};
  if (typeof v === 'number') return {doubleValue:v};
  return {stringValue:v};
}
function fields(v) { return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,field(x)])); }
async function request(path, uid, body, method='POST') {
  const headers = {'Content-Type':'application/json'};
  if (uid) headers.Authorization = 'Bearer '+(uid==='owner' ? 'owner' : identity(uid));
  const response = await fetch(origin+path,{method,headers,
    body:body===undefined ? undefined : JSON.stringify(body),signal:AbortSignal.timeout(45000)});
  return {status:response.status,payload:await response.json()};
}
function write(path,data,transforms=[],exists) {
  const result={update:{name:`${documents}/${path}`,fields:fields(data)}};
  if(transforms.length) result.updateTransforms=transforms.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
  if(exists!==undefined) result.currentDocument={exists};
  return result;
}
const commit=(uid,writes)=>request(`/v1/${documents}:commit`,uid,{writes});
async function check(label,promise,allowed) {
  const r=await promise;
  assert.equal(r.status,allowed?200:403,`${label}: ${JSON.stringify(r.payload).slice(0,1000)}`);
  if(!allowed) assert.equal(r.payload.error?.status,'PERMISSION_DENIED',label);
  passed++; console.log('PASS '+label);
}
function record(id,ids,uid='admin-test') {
  return {id,postingDate:'2027-01-05',staffId:'S0001',staffIds:ids,flyerId:'F0001',
    quantity:300,participants:[{participantId:'U0001',steps:100}],
    area:{type:'Polygon',coordinates:[]},createdAt:'2027-01-05T00:00:00.000Z',
    createdByUid:uid,createdByEmail:`${uid}@example.invalid`};
}
const create=(r,uid=r.createdByUid)=>commit(uid,[write(`postingRecords/${r.id}`,r,[],false)]);
function mutation(current,changes,uid='admin-test',action='update',alterLog) {
  const id=`posting-emulator-${++operation}`,version=current.version||1;
  const next={...current,...changes,status:action==='delete'?'deleted':'active',
    version:version+1,operationId:id,updatedByUid:uid,deletedAt:null,
    deletedByUid:action==='delete'?uid:null,
    deleteReason:action==='delete'?'isolated regression':'',deleteComment:''};
  delete next.updatedAt;
  if(action==='delete') delete next.deletedAt;
  const log={action,versionBefore:version,versionAfter:version+1,
    before:core.auditSnapshot(current),after:core.auditSnapshot(next),
    reason:action==='delete'?next.deleteReason:'isolated regression',
    actorUid:uid,actorEmail:`${uid}@example.invalid`,operationId:id};
  if(action==='delete') log.comment='';
  if(alterLog) alterLog(log);
  return {next,run:()=>commit(uid,[
    write(`postingRecords/${current.id}`,next,action==='delete'?['updatedAt','deletedAt']:['updatedAt'],true),
    write(`postingRecords/${current.id}/changeLogs/${id}`,log,['changedAt'],false)])};
}

(async()=>{
  const reset=await request(`/emulator/v1/${documents}`,'owner',undefined,'DELETE');
  assert.equal(reset.status,200,'isolated emulator reset');
  const seed=await commit('owner',[
    write('staff/admin-test',{active:true,role:'admin',postingDelegation:{staffOnlyCreate:true}}),
    write('staff/admin-no-delegation',{active:true,role:'admin'}),
    write('staff/self-test',{active:true,role:'support',postingStaffId:'S0001'}),
    write('staff/other-test',{active:true,role:'support',postingStaffId:'S0002'}),
    write('postingStaff/S0001',{staffId:'S0001',active:true,authUid:'self-test'}),
    write('postingStaff/S0002',{staffId:'S0002',active:true,authUid:'other-test'})]);
  assert.equal(seed.status,200,'isolated fixture creation');

  // All eight original create cases retained, with the real live delegation fixture.
  const multi=record('P-MULTI-1',['S0001','S0002']);
  await check('multi-staff create',create(multi),true);
  await check('duplicate denied',create(record('P-MULTI-DUP',['S0001','S0001'])),false);
  await check('leader consistency',create(record('P-MULTI-LEAD',['S0002','S0001'])),false);
  await check('guest denied',create(record('P-MULTI-GUEST',['S0001','S0002']),null),false);
  const legacy=record('P-LEGACY',['S0001']); delete legacy.staffIds;
  await check('legacy create',create(legacy),true);
  const staffOnly={...record('P-STAFF-ONLY',['S0001','S0002']),activityType:'staffOnly',staffSteps:null,participants:[],registrationMode:'delegated'};
  await check('staffOnly delegated multi-staff create',create(staffOnly),true);
  const flyers={...record('P-MULTI-FLYER',['S0001','S0002']),flyerIds:['F0001','F0002']};
  await check('multi-flyer multi-staff create',create(flyers),true);
  const invalid={...record('P-INVALID-STAFF-ONLY',['S0001']),activityType:'staffOnly',staffSteps:null};
  await check('staffOnly nonempty participants denied',create(invalid),false);

  // New field boundaries and preservation of the established live identity policy.
  await check('invalid collaborator ID denied',create(record('P-INVALID-ID',['S0001',{}])),false);
  await check('more than eight staff denied',create(record('P-TOO-MANY',Array.from({length:9},(_,i)=>`S000${i+1}`))),false);
  const eight={...record('P-EIGHT',Array.from({length:8},(_,i)=>`S000${i+1}`)),
    flyerIds:Array.from({length:8},(_,i)=>`F000${i+1}`)};
  await check('eight staff and eight flyers allowed',create(eight),true);
  await check('admin role alone cannot delegate',create({...staffOnly,id:'P-NO-DELEGATION',createdByUid:'admin-no-delegation'}),false);
  const self={...record('P-SELF',['S0001','S0002'],'self-test'),activityType:'staffOnly',staffSteps:30,participants:[]};
  await check('reciprocal self identity create',create(self),true);
  await check('different self identity denied',create({...self,id:'P-IMPOSTOR',createdByUid:'other-test'}),false);

  // Atomic document/changeLog updates use exactly the application's snapshot function.
  assert.equal(Object.hasOwn(core.auditSnapshot(legacy),'staffIds'),false,'legacy snapshot compatibility');
  let change=mutation(legacy,{quantity:301});
  await check('legacy old-client-compatible atomic edit',change.run(),true);
  change=mutation(change.next,{staffIds:['S0001','S0002']});
  await check('legacy record gains collaborators atomically',change.run(),true);
  change=mutation(flyers,{flyerIds:['F0001','F0003']});
  await check('multi-flyer-only edit with collaborators and audit',change.run(),true);
  const flyersAfter=change.next;
  change=mutation(self,{staffSteps:31},'self-test');
  await check('self staffOnly steps-only atomic edit',change.run(),true);
  change=mutation(staffOnly,{staffSteps:11},'other-test');
  await check('nonowner delegated staffOnly edit denied',change.run(),false);
  change=mutation(staffOnly,{staffSteps:11});
  await check('admin delegated staffOnly atomic edit',change.run(),true);
  change=mutation(multi,{quantity:302},'admin-test','update',log=>delete log.after.staffIds);
  await check('audit cannot omit collaborators',change.run(),false);
  const dropped={...multi}; delete dropped.staffIds;
  change=mutation(dropped,{quantity:303});
  await check('old-client collaborator removal denied',change.run(),false);
  change=mutation(flyersAfter,{},'admin-test','delete');
  await check('multi-flyer multi-staff atomic logical delete',change.run(),true);
  change=mutation(multi,{staffIds:['S0001']},'admin-test','delete');
  await check('logical delete cannot change collaborators',change.run(),false);
  change=mutation(eight,{},'admin-test','delete');
  await check('maximum staff and flyer selection atomic logical delete',change.run(),true);
  console.log(`RESULT ${passed}/${passed} LIVE-REBASED RULES INTEGRATION (EMULATOR ONLY)`);
})().catch(e=>{console.error('EMULATOR_CONTRACT_FAIL',e.stack||e);process.exitCode=1;});
