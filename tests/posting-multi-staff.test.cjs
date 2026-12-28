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

// Exercise the existing screen functions with isolated, in-memory controls.
// No Firebase connection, app bootstrap, or production writes are involved.
const fs = require("node:fs");
const vm = require("node:vm");
require("../posting-record-model.js");
function screenHarness() {
  const elements = new Map();
  const alerts = [];
  function control(id, value = "") {
    const el = {value, disabled:false, checked:false, children:[], textContent:"",
      classList:{toggle(){},add(){},remove(){}}, addEventListener(){}};
    Object.defineProperty(el,"innerHTML",{
      get(){return this.html || "";},
      set(html){this.html=html;this.children=[...html.matchAll(/<input\b([^>]*)>/g)].map(([,attrs])=>({
        value:attrs.match(/value="([^"]*)"/)?.[1] || "",checked:/\bchecked\b/.test(attrs),disabled:false
      }));}
    });
    elements.set(id,el);return el;
  }
  const document = {
    getElementById:id=>elements.get(id) || null,
    querySelector:s=>s.startsWith("#") ? elements.get(s.slice(1)) || null : null,
    querySelectorAll(s){const [id]=s.split(" ");const items=elements.get(id.slice(1))?.children || [];
      return s.endsWith(":checked") ? items.filter(x=>x.checked) : items;},
    addEventListener(){}
  };
  const window = {
    SeedStudioPostingStaffSelection:require("../posting-staff-selection.js"),
    SeedStudioPostingRecordModel:globalThis.SeedStudioPostingRecordModel,
    SeedStudioPostingFlyerUi:{makeFlyerUi(){return {getFlyerChanges(){return {};}};}}
  };
  const context = vm.createContext({window,document,console,alert:m=>alerts.push(m),navigator:{onLine:true}});
  const source = fs.readFileSync(require.resolve("../app.js"),"utf8");
  const instrumented=source.replace(/\}\)\(\);\s*$/,
    "window.screen={state,master,dataRepository,renderHistory,historyLogChanges,renderStaffCollaborators,selectActivityType,syncHistoryEditDraft,historyEditChanges,changeStaffLead};})();");
  assert.notEqual(source,instrumented,"screen test hook must be installed");
  vm.runInContext(instrumented,context);
  return {screen:window.screen,window,control,elements,alerts};
}
const plain=value=>JSON.parse(JSON.stringify(value));
async function screenTests() {
  const h=screenHarness();const {screen:s,control}=h;
  s.master.staff=[{id:"A",name:"職員A",active:true},{id:"B",name:"職員B",active:true},{id:"C",name:"職員C",active:true}];
  const list=control("historyList");control("historyEmpty");
  s.dataRepository.loadActive=()=>[
    {id:"old",postingDate:"2026-12-01",staffId:"A",quantity:10,participants:[]},
    {id:"team",postingDate:"2026-12-02",staffId:"B",staffIds:["B","C"],quantity:20,participants:[]}
  ];
  s.renderHistory();
  assert.match(list.innerHTML,/職員B・職員C/);
  assert.match(list.innerHTML,/職員A/);
  assert.equal((list.innerHTML.match(/class="history-item /g)||[]).length,2);
  console.log("PASS history lists every selected staff without duplicate activities");
  const log={before:{staffId:"A"},after:{staffId:"A",staffIds:["A","C"]}};
  const changes=plain(s.historyLogChanges(log));
  assert.deepEqual(changes,[{key:"staffIds",label:"参加職員",before:"職員A",after:"職員A・職員C"}]);
  assert.equal(Object.hasOwn(log.before,"staffIds"),false);
  assert.deepEqual(plain(s.historyLogChanges({before:{staffId:"A",quantity:10},after:{staffId:"A",staffIds:["A"],quantity:20}})).map(x=>x.key),["quantity"]);
  console.log("PASS collaborator-only edits visible and legacy logs unchanged");
  const lead=control("staffSelect","A");const box=control("postingStaffCollaborators");
  control("activityTypeSelect","staffOnly");control("staffIdentityStatus");
  s.state.draft={staffId:"A",staffIds:["A","B"],participantIds:[]};
  s.state.authState.user={uid:"actor"};
  h.window.SeedStudioFirestore={getPostingRegistrationAccess:async()=>({uid:"actor",staffId:"B",delegated:false})};
  s.renderStaffCollaborators();
  await s.selectActivityType();
  assert.equal(lead.value,"B");
  assert.deepEqual(plain(s.state.draft.staffIds),["B"]);
  assert.equal(box.children.some(x=>x.value==="B"),false);
  assert.equal(box.children.find(x=>x.value==="A").checked,false);
  console.log("PASS self activity switch keeps controls aligned with authenticated lead");
  const area={type:"Polygon",coordinates:[[1,1],[2,1],[1,2]]};
  const original={postingDate:"2026-12-01",staffId:"A",staffIds:["A","C","B"],flyerId:"F1",quantity:10,participants:[],area};
  s.state.editDraft={...original,original,staffIds:[...original.staffIds],participantIds:[],participantSteps:{},flyerIds:["F1"]};
  s.state.editMapPoints=area.coordinates;
  control("historyEditPostingDate",original.postingDate);control("historyEditStaff","A");control("historyEditQuantity","10");
  control("historyStaffCollaborators").children=[{value:"B",checked:true},{value:"C",checked:true}];
  s.syncHistoryEditDraft();
  assert.deepEqual(plain(s.state.editDraft.staffIds),["A","C","B"]);
  assert.deepEqual(plain(s.historyEditChanges()),{});
  console.log("PASS unchanged edit retains member order and creates no false changes");
  const ids=Array.from({length:8},(_,i)=>"S"+i);
  assert.equal(staffIdsOf({staffId:ids[0],staffIds:ids}).length,8);
  assert.throws(()=>staffIdsOf({staffId:ids[0],staffIds:[...ids,"S8"]}),/INVALID/);
  const full={staffId:ids[0],staffIds:ids};lead.value="S8";
  box.children=ids.slice(1).map(value=>({value,checked:true}));
  s.changeStaffLead(full,lead,"#postingStaffCollaborators",()=>{throw Error("must not render rejected change");});
  assert.equal(full.staffId,"S0");assert.deepEqual(full.staffIds,ids);assert.equal(lead.value,"S0");
  assert.equal(h.alerts.length,1);
  console.log("PASS eight-member limit rejects overflow without corrupting draft");
  console.log("SCREEN_RESULT 5/5");
}
screenTests().catch(error=>{console.error(error);process.exitCode=1;});
