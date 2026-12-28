'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {doc,setDoc}=require('firebase/firestore');
const project='demo-seedstudio-posting-multistaff';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8189'||process.env.GCLOUD_PROJECT!==project) throw new Error('EMULATOR_ONLY_ENV_GUARD');
function record(id,ids){return {id,postingDate:'2027-01-05',staffId:'S0001',staffIds:ids,flyerId:'F0001',quantity:300,participants:[{participantId:'U0001',steps:100}],area:{type:'Polygon',coordinates:[]},createdAt:'2027-01-05T00:00:00.000Z',createdByUid:'admin-test',createdByEmail:'emulator@example.invalid'};}
(async()=>{const env=await initializeTestEnvironment({projectId:project,firestore:{rules:fs.readFileSync('firestore.rules','utf8'),host:'127.0.0.1',port:8189}});try{await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'staff/admin-test'),{active:true,role:'admin'});});const admin=env.authenticatedContext('admin-test').firestore();const guest=env.unauthenticatedContext().firestore();await assertSucceeds(setDoc(doc(admin,'postingRecords/P-MULTI-1'),record('P-MULTI-1',['S0001','S0002'])));console.log('PASS multi-staff create');await assertFails(setDoc(doc(admin,'postingRecords/P-MULTI-DUP'),record('P-MULTI-DUP',['S0001','S0001'])));console.log('PASS duplicate denied');await assertFails(setDoc(doc(admin,'postingRecords/P-MULTI-LEAD'),record('P-MULTI-LEAD',['S0002','S0001'])));console.log('PASS leader consistency');await assertFails(setDoc(doc(guest,'postingRecords/P-MULTI-GUEST'),record('P-MULTI-GUEST',['S0001','S0002'])));console.log('PASS guest denied');const legacy=record('P-LEGACY',['S0001']);delete legacy.staffIds;await assertSucceeds(setDoc(doc(admin,'postingRecords/P-LEGACY'),legacy));console.log('PASS legacy create');
const staffOnly = {...record('P-STAFF-ONLY',['S0001','S0002']), activityType:'staffOnly',staffSteps:null,participants:[], registrationMode:'delegated'};
await assertSucceeds(setDoc(doc(admin,'postingRecords/P-STAFF-ONLY'),staffOnly));
console.log('PASS staffOnly with zero users and multiple staff');
const multiFlyer = {...record('P-MULTI-FLYER',['S0001','S0002']),flyerIds:['F0001','F0002']};
await assertSucceeds(setDoc(doc(admin,'postingRecords/P-MULTI-FLYER'),multiFlyer));
console.log('PASS multi-flyer with multiple staff');
const invalidStaffOnly={...record('P-INVALID-STAFF-ONLY',['S0001']),activityType:'staffOnly',staffSteps:null};
await assertFails(setDoc(doc(admin,'postingRecords/P-INVALID-STAFF-ONLY'),invalidStaffOnly));
console.log('PASS staffOnly rejects nonempty user participants');
console.log('RESULT 8/8 CANDIDATE-RULES ONLY');}finally{await env.cleanup();}})().catch(e=>{console.error('EMULATOR_CONTRACT_FAIL',e?.code||e?.message);process.exitCode=1});
