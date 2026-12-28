"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const core=require("../posting-p03-core.js");
require("../posting-record-model.js");
const model=globalThis.SeedStudioPostingRecordModel;
const base={id:"P-1",postingDate:"2026-12-28",staffId:"S0001",flyerId:"F0001",quantity:300,participants:[{participantId:"U0001",steps:100}],area:{type:"Polygon",coordinates:[]},createdAt:"2026-12-28T00:00:00.000Z"};
test("legacy staffId is interpreted as singleton without mutation",()=>{
 const before=JSON.stringify(base);assert.deepEqual(model.getStaffIds(base),["S0001"]);assert.deepEqual(core.assertStaffIds(base),["S0001"]);assert.equal(JSON.stringify(base),before);
});
test("multiple staff does not multiply activity quantity",()=>{
 const x={...base,staffIds:["S0001","S0002","S0008"]};
 core.assertActivity(x);model.assertActivity(x);
 const stats=model.aggregateFlyerStats([x]);assert.equal(stats.activityCount,1);assert.equal(stats.activityQuantity,300);assert.equal(stats.totalFlyerQuantity,300);assert.deepEqual(stats.byFlyer,{F0001:300});
});
test("staffOnly multiple staff accepted in pure model",()=>{
 const x={...base,staffIds:["S0001","S0002"],activityType:"staffOnly",staffSteps:null,participants:[]};
 core.assertActivity(x);model.assertActivity(x);
});
test("duplicate and leader order rejected",()=>{
 for(const ids of [["S0001","S0001"],["S0002","S0001"],[]]){assert.throws(()=>core.assertActivity({...base,staffIds:ids}),/INVALID_POSTING_STAFF_IDS/);assert.throws(()=>model.assertActivity({...base,staffIds:ids}),/INVALID_POSTING_STAFF_IDS/)}
});
test("audit snapshots preserve legacy field absence and copy explicit staffIds",()=>{
 assert.equal(Object.hasOwn(core.auditSnapshot(base),"staffIds"),false);
 assert.deepEqual(core.auditSnapshot({...base,staffIds:["S0001","S0002"]}).staffIds,["S0001","S0002"]);
 const explicit={...base,staffIds:["S0001"]};
 const snapshot=core.auditSnapshot(explicit);snapshot.staffIds.push("S0002");
 assert.deepEqual(explicit.staffIds,["S0001"]);
});
test("retry comparison sees staff membership changes",()=>{
 const a={...base,createdByUid:"actor",staffIds:["S0001","S0002"]};
 const b={...a,staffIds:["S0001","S0003"]};
 assert.equal(core.isSameCreate(a,a,"actor"),true);
 assert.equal(core.isSameCreate(a,b,"actor"),false);
});
