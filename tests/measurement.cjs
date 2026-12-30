// Isolated browser globals. No real browser profile, submit, network or conversion.
const { webcrypto } = require('node:crypto');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../benchmarking-measurement.js'),'utf8');
const site = 'https://cohi.energy';
const id = webcrypto.randomUUID(), visitor = webcrypto.randomUUID(), session = webcrypto.randomUUID();
const entries = new Map(), conversions = [], stages = [];
const quote = {source:'website_contact_form_benchmarking', name:'Test Manager', email:'visitor@example.test',
  phone:'', message:'Any updates?', building_address:'100 Example Street'};
const saved = {received:true, submission_id:id, ads_eligible:true};
const utm = '?utm_source=google&utm_medium=cpc&utm_campaign=sf_ebo_jan_2027&utm_content=123-456&utm_term=kwd-123';
const tag = '&gclid=synthetic_test_234';
const storage = {
  getItem:k=>entries.get(k) || null, setItem:(k,v)=>entries.set(k,v), removeItem:k=>entries.delete(k)
};
let now = Date.now();
function open(path, overrides={}) {
  const location = new URL(site + path);
  const context = {
    crypto:webcrypto, URL, URLSearchParams, TextEncoder, AbortSignal, location,
    sessionStorage:storage, document:{referrer:''}, performance:{getEntriesByType:()=>[{type:'navigate'}]},
    Date:{now:()=>now}, innerWidth:390, addEventListener(){}, navigator:{},
    cohiAnalyticsAllowed:()=>true, cohiBrowserSendsPrivacySignal:()=>false, hasInternalAnalyticsCookie:()=>false,
    posthog:{has_opted_out_capturing:()=>false}, getPostHogDistinctId:()=>visitor, getPostHogSessionId:()=>session,
    resolveAppOrigin:()=> 'https://app.cohi.energy', fetch:async (url,args)=>stages.push(JSON.parse(args.body)),
    gtag:(...args)=>conversions.push(JSON.parse(JSON.stringify(args))),
    cohiBenchmarkingEnabled:true, cohiAdsEnabled:true, cohiAdsConsent:true, ...overrides
  };
  context.window = context;
  vm.runInNewContext(source, context);
  return context;
}
(async()=>{
  const follow = {document:{referrer:site+'/benchmarking'}};
  const path = '/benchmarking'+utm+tag;
  const callbacks = {};
  open(path);
  const waiting = open('/benchmarking/ab-802', {
    ...follow, posthog:{has_opted_out_capturing:()=>undefined},
    addEventListener(name, callback){ callbacks[name]=callback; }
  });
  assert.equal(waiting.cohiMeasurement.fields().landing_path,undefined);
  waiting.posthog.has_opted_out_capturing=()=>false;
  callbacks['cohi-analytics-ready']?.();
  assert.equal(waiting.cohiMeasurement.fields().landing_path,'/benchmarking');
  const launch = open(path);
  const first = launch.cohiMeasurement;
  assert.equal(first.fields().landing_path,'/benchmarking');
  assert.equal(first.fields().ad_click_id.gclid,'synthetic_test_234');
  first.stage('lookup_started','address','sent');
  first.stage('lookup_started','address','sent');
  first.stage('unknown','address','sent');
  first.stage('quote_opened','direct',quote.email);
  const reload = open(path,{performance:{getEntriesByType:()=>[{type:'reload'}]}});
  reload.cohiMeasurement.stage('lookup_started','address','sent');
  assert.equal(stages.length,1);
  assert.deepEqual(Object.keys(stages[0]).sort(),['device','outcome','page','path','posthog_distinct_id','posthog_session_id','stage']);
  const guide = open('/benchmarking/guide',follow);
  assert.equal(guide.cohiMeasurement.fields().landing_path,'/benchmarking');
  const history = {performance:{getEntriesByType:()=>[{type:'back_forward'}]}};
  const back = open(path,history).cohiMeasurement;
  back.stage('lookup_started','address','sent');
  assert.equal(stages.length,1,'Back to a tagged landing must not repeat a lookup');
  assert.equal(back.fields().ad_click_id.gclid,'synthetic_test_234');
  const second = open('/benchmarking/ab-802.html#benchmarking-contact',follow).cohiMeasurement;
  assert.equal(second.fields().landing_path,'/benchmarking');
  assert.equal(Object.keys(second.fields().utm).length,5);
  const key = await second.attempt(quote);
  assert.equal(second.isPending(key),false);
  second.setPending(key,true);
  const retry = open('/benchmarking/ab-802',{...follow,performance:{getEntriesByType:()=>[{type:'reload'}]}}).cohiMeasurement;
  assert.equal(await retry.attempt(quote),key);
  assert.equal(retry.isPending(key),true);
  assert.notEqual(await retry.attempt({...quote,message:'Other'}),key);
  assert.equal(retry.isPending(key),false);
  assert.doesNotMatch(JSON.stringify([...entries]),/Test Manager|Example Street|@example|updates/);
  for (const outcome of [{}, {...saved,received:false}, {...saved,submission_id:null},
    // An ineligible save is its own confirmed transaction, never upgraded by a retry.
    {...saved,submission_id:'invalid'}, {...saved,submission_id:webcrypto.randomUUID(),ads_eligible:false}]) retry.complete(outcome);
  assert.equal(conversions.length,0);
  retry.complete(saved);
  retry.complete(saved);
  assert.deepEqual(conversions,[['event','conversion',{send_to:'AW-18612184606/Gg7BCL2i18QdEJ7M_apF',transaction_id:id}]]);
  for(const key of ['gclid','gbraid','wbraid']) {
    const paid=open('/ca-benchmarking'+utm+'&'+key+'=synthetic_test_234');
    assert.equal(paid.cohiMeasurement.fields().ad_click_id[key],'synthetic_test_234');
    assert.equal(open('/benchmarking',follow).cohiMeasurement.fields().landing_path,'/ca-benchmarking');
  }
  for(const ending of [tag+tag,tag+'&gbraid=synthetic_test_234','&wbraid=no!']) {
    assert.equal(open('/benchmarking'+utm+ending).cohiMeasurement.fields().ad_click_id,undefined);
  }
  for (const opts of [{cohiAdsEnabled:false},{cohiAdsConsent:false},{cohiBenchmarkingEnabled:false},
    {cohiBrowserSendsPrivacySignal:()=>true},{hasInternalAnalyticsCookie:()=>true},
    {cohiAnalyticsAllowed:()=>false},{posthog:{has_opted_out_capturing:()=>true}}]) {
    const blocked = open(path,opts).cohiMeasurement;
    assert.equal(blocked.fields().ad_click_id,undefined);
    blocked.complete({...saved,submission_id:webcrypto.randomUUID()});
  }
  const changed = open(path);
  changed.cohiAdsConsent=false;
  assert.equal(changed.cohiMeasurement.fields().ad_click_id,undefined);
  changed.cohiAdsConsent=true;
  assert.equal(changed.cohiMeasurement.fields().ad_click_id,undefined);
  assert.equal(open(path,history).cohiMeasurement.fields().ad_click_id,undefined,'Back must not restore a revoked click');
  const handlers = {};
  const cached = open(path,{addEventListener(name,fn){handlers[name]=fn;}}).cohiMeasurement;
  assert.ok(cached.fields().ad_click_id);
  handlers.pagehide();
  const away = open('/benchmarking/ab-802', follow);
  away.cohiAdsConsent=false;
  away.cohiMeasurement.fields();
  handlers.pageshow?.({persisted:true});
  assert.equal(cached.fields().ad_click_id,undefined,'restoring a cached page must respect a later withdrawal');
  assert.equal(cached.fields().landing_path,'/benchmarking');
  changed.cohiMeasurement.complete({...saved,submission_id:webcrypto.randomUUID()});
  assert.equal(conversions.length,1);
  open(path);
  now+=31*60*1000;
  const expired = open(path,history).cohiMeasurement.fields();
  assert.equal(expired.ad_click_id,undefined,'History must not recreate an expired click');
  assert.equal(expired.utm.utm_campaign,undefined);
  assert.equal(open('/benchmarking/compare',follow).cohiMeasurement.fields().utm.utm_campaign,undefined);
  const fresh = open('/benchmarking/ab-802?utm_source=board',follow).cohiMeasurement;
  assert.equal(fresh.fields().utm.utm_source,'board');
  assert.equal(fresh.fields().landing_path,'/benchmarking/ab-802');
  open(path);
  assert.equal(open('/benchmarking/guide').cohiMeasurement.fields().ad_click_id,undefined);
  const blocked = open('/benchmarking',{sessionStorage:{getItem(){throw Error();},setItem(){throw Error();}}});
  assert.equal(await blocked.cohiMeasurement.attempt(quote),await blocked.cohiMeasurement.attempt(quote));
  assert.equal(open('/energy-benchmarking?utm_term=hoa+help').cohiMeasurement.fields().utm.utm_term,'hoa help');
  console.log('PASS cross-page attribution, privacy, no input in stages, expiry, same-tab retries and intercepted conversions');
})().catch(e=>{console.error(e);process.exitCode=1;});
