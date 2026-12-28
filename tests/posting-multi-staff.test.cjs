"use strict";
const assert = require("node:assert/strict");
const {staffIdsOf,validateStaffSelection,effectiveStaffIds,reassignLead} = require("../posting-staff-selection.js");
const active=[{id:"S0001",active:true},{id:"S0002",active:true},{id:"S0003",active:false}];
const tests=[
 ["legacy single",()=>assert.deepEqual(effectiveStaffIds({staffId:"S0001"}),["S0001"])],
 ["multiple",()=>assert.deepEqual(staffIdsOf({staffId:"S0001",staffIds:["S0001","S0002"]}),["S0001","S0002"])],
 ["active",()=>assert.equal(validateStaffSelection({staffId:"S0001",staffIds:["S0001","S0002"]},active).length,2)],
 ["inactive",()=>assert.throws(()=>validateStaffSelection({staffId:"S0001",staffIds:["S0001","S0003"]},active),/INACTIVE/)],
 ["duplicate",()=>assert.throws(()=>staffIdsOf({staffId:"S0001",staffIds:["S0001","S0001"]}),/INVALID/)],
 ["primary first",()=>assert.throws(()=>staffIdsOf({staffId:"S0001",staffIds:["S0002","S0001"]}),/INVALID/)],
 ["empty",()=>assert.throws(()=>staffIdsOf({staffId:"S0001",staffIds:[]}),/INVALID/)],
 ["invalid id",()=>assert.throws(()=>staffIdsOf({staffId:"S0001",staffIds:["S0001","!"]}),/INVALID/)],
 ["missing master",()=>assert.throws(()=>validateStaffSelection({staffId:"S0001"},null),/MASTER/)],
 ["unchanged legacy",()=>{const r={staffId:"S0001"};effectiveStaffIds(r);assert.deepEqual(r,{staffId:"S0001"});}],
 ["lead switching keeps checked + old lead",()=>assert.deepEqual(reassignLead("S0001","S0002",["S0003"]),["S0002","S0003","S0001"])],
 ["lead switching skips stale unchecked collaborator",()=>assert.deepEqual(reassignLead("S0001","S0002",[]),["S0002","S0001"])],
 ["lead switching deduplicates",()=>assert.deepEqual(reassignLead("S0001","S0002",["S0001"]),["S0002","S0001"])]
];
for(const [name,fn] of tests){fn();console.log("PASS",name)}
console.log("RESULT",tests.length+"/"+tests.length);
