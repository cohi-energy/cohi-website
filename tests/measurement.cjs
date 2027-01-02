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
async function open(path, overrides={}) {
  const location = new URL(site + path);
  const listeners = {};
  const context = {
    crypto:webcrypto, URL, URLSearchParams, TextEncoder, AbortSignal, location,
    localStorage:{getItem:()=>null,removeItem(){},setItem(){}},
    sessionStorage:storage, document:{referrer:''}, performance:{getEntriesByType:()=>[{type:'navigate'}]},
    Date:class extends Date {static now(){return now;}}, innerWidth:390, addEventListener(){}, navigator:{},
    history:{replaceState(_,__,url){location.href=new URL(url,location).href;}}, setTimeout(){},
    cohiTrackingBlocked:()=>false, cohiAnalyticsAllowed:()=>true, cohiBrowserSendsPrivacySignal:()=>false, hasInternalAnalyticsCookie:()=>false,
    posthog:{has_opted_out_capturing:()=>false}, getPostHogDistinctId:()=>visitor, getPostHogSessionId:()=>session,
    resolveAppOrigin:()=> 'https://app.cohi.energy', fetch:async (url,args)=>{
      if (url.endsWith('/api/contact/ads-eligibility')) {
        assert.equal(url,'https://app.cohi.energy/api/contact/ads-eligibility');
        assert.equal(args.referrerPolicy,'no-referrer');
        assert.equal(args.credentials,'omit');
        return {ok:true,json:async()=>({eligible:overrides.eligible!==false})};
      }
      stages.push(JSON.parse(args.body));
    },
    cohiBenchmarkingEnabled:true, cohiAdsEnabled:true, ...overrides
  };
  context.document={...context.document};
  // Model a distinct consumer with a private port. Run its actual static
  // source. The Chromium suite checks real sandbox enforcement and teardown.
  context.removeEventListener=(name,fn)=>{if(listeners[name]===fn) delete listeners[name];};
  context.document.createElement=name=>{
    assert.equal(name,'iframe');
    return {sandbox:'',srcdoc:'',contentWindow:{},setAttribute(k,v){this[k]=v;},
      remove(){context.removed=true;}};
  };
  context.document.body={append(frame){
    assert.equal(frame.sandbox,'allow-scripts');
    assert.equal(frame.referrerPolicy,'no-referrer');
    assert.doesNotMatch(frame.srcdoc,/synthetic_test|@example/);
    let load;
    const child={origin:'null',Date:context.Date,
      document:{head:{append(s){load=s.onload;}},createElement:()=>({})},
      MessageChannel:class {
        port1={close(){}};
        port2={postMessage:data=>this.port1.onmessage({data}),close(){}};
      },
      parent:{postMessage(data,_,ports){
        listeners.message?.({source:{},data,origin:'null',ports});
        assert.equal(child.dataLayer.length,1,'ignore messages from other frames');
        listeners.message?.({source:frame.contentWindow,data,origin:'null',ports});
      }}
    };
    child.window=child;
    vm.runInNewContext(frame.srcdoc.split('<script>')[1].split('</script>')[0],child);
    context.commands=child.dataLayer;
    context.release=()=>{
      if(context.removed) return;
      load();
      conversions.push(...child.dataLayer.filter(args=>args[0]==='event').map(args=>JSON.parse(JSON.stringify([...args]))));
    };
    if(!overrides.hold) context.release();
  }};
  const on=context.addEventListener;
  context.addEventListener=(k,fn)=>{listeners[k]=fn;on(k,fn);};
  context.optOut=()=>{
    context.cohiAnalyticsAllowed=()=>false;
    listeners['cohi-consent-change']?.();
  };
  context.window = context;
  vm.runInNewContext(source, context);
  await new Promise(resolve=>setImmediate(resolve));
  return context;
}
(async()=>{
  const follow = {document:{referrer:site+'/benchmarking'}};
  const path = '/benchmarking'+utm+tag;
  // Arrival predates SDK readiness. Neither eligibility nor the clock can restart.
  for(const delay of [31*60000,30*60000,29*60000]) {
    entries.clear();
    const callbacks={};
    let checks=0;
    const delayed=await open(path,{
      posthog:{has_opted_out_capturing:()=>undefined},
      addEventListener(k,fn){callbacks[k]=fn;},
      fetch:async()=>{checks++; return {ok:true,json:async()=>({eligible:true})};}
    });
    assert.equal(checks,0);
    assert.equal(entries.size,0);
    now+=delay;
    delayed.posthog.has_opted_out_capturing=()=>false;
    callbacks['cohi-analytics-ready']();
    await new Promise(resolve=>setImmediate(resolve));
    if(delay<30*60000) {
      assert.equal(delayed.cohiMeasurement.fields().ad_click_id.gclid,'synthetic_test_234');
      now+=30*60000-delay;
    }
    assert.equal(delayed.cohiMeasurement.fields().ad_click_id,undefined,'SDK delay must consume original lifetime');
    assert.equal(checks,Number(delay<30*60000));
    delayed.cohiMeasurement.complete(saved,{gclid:'synthetic_test_234'});
    assert.equal(delayed.release,undefined);
    assert.doesNotMatch(JSON.stringify([...entries]),/synthetic_test_234/);
  }
  const callbacks = {};
  await open(path);
  const waiting = await open('/benchmarking/ab-802', {
    ...follow, posthog:{has_opted_out_capturing:()=>undefined},
    addEventListener(name, callback){ callbacks[name]=callback; }
  });
  assert.equal(waiting.cohiMeasurement.fields().landing_path,undefined);
  waiting.posthog.has_opted_out_capturing=()=>false;
  callbacks['cohi-analytics-ready']?.();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(waiting.cohiMeasurement.fields().landing_path,'/benchmarking');
  const launch = await open(path);
  const first = launch.cohiMeasurement;
  assert.equal(first.fields().landing_path,'/benchmarking');
  assert.equal(first.fields().ad_click_id.gclid,'synthetic_test_234');
  first.stage('lookup_started','address','sent');
  first.stage('lookup_started','address','sent');
  first.stage('unknown','address','sent');
  first.stage('quote_opened','direct',quote.email);
  const reload = await open(path,{performance:{getEntriesByType:()=>[{type:'reload'}]}});
  reload.cohiMeasurement.stage('lookup_started','address','sent');
  assert.equal(stages.length,1);
  assert.deepEqual(Object.keys(stages[0]).sort(),['device','outcome','page','path','posthog_distinct_id','posthog_session_id','stage']);
  const guide = await open('/benchmarking/guide',follow);
  assert.equal(guide.cohiMeasurement.fields().landing_path,'/benchmarking');
  const history = {performance:{getEntriesByType:()=>[{type:'back_forward'}]}};
  const back = (await open(path,history)).cohiMeasurement;
  back.stage('lookup_started','address','sent');
  assert.equal(stages.length,1,'Back to a tagged landing must not repeat a lookup');
  assert.equal(back.fields().ad_click_id.gclid,'synthetic_test_234');
  const second = (await open('/benchmarking/ab-802.html#benchmarking-contact',follow)).cohiMeasurement;
  assert.equal(second.fields().landing_path,'/benchmarking');
  assert.equal(Object.keys(second.fields().utm).length,5);
  const key = await second.attempt(quote);
  assert.equal(second.isPending(key),false);
  second.setPending(key,true);
  const retry = (await open('/benchmarking/ab-802',{...follow,performance:{getEntriesByType:()=>[{type:'reload'}]}})).cohiMeasurement;
  assert.equal(await retry.attempt(quote),key);
  assert.equal(retry.isPending(key),true);
  assert.notEqual(await retry.attempt({...quote,message:'Other'}),key);
  assert.equal(retry.isPending(key),false);
  assert.doesNotMatch(JSON.stringify([...entries]),/Test Manager|Example Street|@example|updates/);
  for (const outcome of [{}, {...saved,received:false}, {...saved,submission_id:null},
    // An ineligible save is its own confirmed transaction, never upgraded by a retry.
    {...saved,submission_id:'invalid'}, {...saved,submission_id:webcrypto.randomUUID(),ads_eligible:false}]) retry.complete(outcome);
  assert.equal(conversions.length,0);
  const sent = retry.fields().ad_click_id;
  retry.complete({...saved,submission_id:webcrypto.randomUUID()},{gclid:'another_click_token'});
  assert.equal(conversions.length,0,'an eligible save under a different approved click cannot start the loader');
  retry.complete(saved,sent);
  retry.complete(saved,sent);
  assert.deepEqual(conversions,[['event','conversion',{send_to:'AW-18612184606/Gg7BCL2i18QdEJ7M_apF',transaction_id:id}]]);
  for(const key of ['gclid','gbraid','wbraid']) {
    const paid=await open('/benchmarking/ab-802'+utm+'&'+key+'=synthetic_test_234');
    assert.equal(paid.cohiMeasurement.fields().ad_click_id[key],'synthetic_test_234');
    assert.equal((await open('/benchmarking',follow)).cohiMeasurement.fields().landing_path,'/benchmarking/ab-802');
  }
  for(const ending of [tag+tag,tag+'&gbraid=synthetic_test_234','&wbraid=no!']) {
    assert.equal((await open('/benchmarking'+utm+ending)).cohiMeasurement.fields().ad_click_id,undefined);
  }
  let releaseCheck;
  const checking=open(path,{fetch:()=>new Promise(resolve=>{releaseCheck=resolve;})});
  const late=await checking;
  assert.equal(late.cohiMeasurement.fields().ad_click_id,undefined);
  assert.equal(JSON.stringify([...entries]).includes('synthetic_test_234'),false);
  late.optOut();
  releaseCheck({ok:true,json:async()=>({eligible:true})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(late.cohiMeasurement.fields().ad_click_id,undefined);
  const declined=await open(path,{eligible:false,cohiAdsConsent:true});
  assert.equal(declined.cohiMeasurement.fields().ad_click_id,undefined,'a global cannot establish eligibility');
  assert.equal(JSON.stringify([...entries]).includes('synthetic_test_234'),false);
  for(const bad of [path.replace('kwd-123','qa'),path.replace('123-456','test'),path+'&utm_source=google',
    path.replace('/benchmarking','/benchmarking/guide'),path.replace('/benchmarking','/benchmarking/compare')]) {
    assert.equal((await open(bad)).cohiMeasurement.fields().ad_click_id,undefined);
  }
  for (const opts of [{fetch:async()=>{throw Error();}},{fetch:async()=>({ok:false})},{cohiAdsEnabled:false},{eligible:false},{cohiBenchmarkingEnabled:false},
    {cohiBrowserSendsPrivacySignal:()=>true},{hasInternalAnalyticsCookie:()=>true},
    {cohiAnalyticsAllowed:()=>false},{posthog:{has_opted_out_capturing:()=>true}}]) {
    const blocked = (await open(path,opts)).cohiMeasurement;
    assert.equal(blocked.fields().ad_click_id,undefined);
    blocked.complete({...saved,submission_id:webcrypto.randomUUID()});
  }
  await open(path);
  const moved = await open('/benchmarking/ab-802',{...follow,eligible:false});
  assert.equal(moved.cohiMeasurement.fields().ad_click_id,undefined,'cross-page eligibility must be current');
  assert.equal(JSON.stringify([...entries]).includes('synthetic_test_234'),false);
  const changed = await open(path);
  changed.optOut();
  assert.equal(changed.cohiMeasurement.fields().ad_click_id,undefined);
  changed.cohiAnalyticsAllowed=()=>true;
  assert.equal(changed.cohiMeasurement.fields().ad_click_id,undefined);
  assert.equal((await open(path,history)).cohiMeasurement.fields().ad_click_id,undefined,'Back must not restore a revoked click');
  const handlers = {};
  const cached = (await open(path,{addEventListener(name,fn){handlers[name]=fn;}})).cohiMeasurement;
  assert.ok(cached.fields().ad_click_id);
  handlers.pagehide();
  const away = await open('/benchmarking/ab-802', follow);
  away.optOut();
  away.cohiMeasurement.fields();
  handlers.pageshow?.({persisted:true});
  assert.equal(cached.fields().ad_click_id,undefined,'restoring a cached page must respect a later withdrawal');
  assert.equal(cached.fields().landing_path,undefined);
  changed.cohiMeasurement.complete({...saved,submission_id:webcrypto.randomUUID()});
  assert.equal(conversions.length,1);
  // Home, 404 and a stalled SDK must not strand a service click. Functional
  // retries live in a separate key and must survive these transitions.
  for (const target of ['/', '/missing', '/benchmarking/ab-802']) {
    for (const reason of ['withdraw','expire']) {
      const originHandlers={}, targetHandlers={}, tasks=[];
      const source=await open(path,{addEventListener(k,fn){originHandlers[k]=fn;}});
      const attempt=await source.cohiMeasurement.attempt(quote);
      source.cohiMeasurement.setPending(attempt,true);
      assert.equal(source.cohiMeasurement.fields().ad_click_id.gclid,'synthetic_test_234');
      originHandlers.pagehide();
      const next=await open(target,{...follow,posthog:{has_opted_out_capturing:()=>undefined},
        addEventListener(k,fn){targetHandlers[k]=fn;},setTimeout(fn,ms){tasks.push({fn,ms});}});
      if(target==='/benchmarking/ab-802') assert.equal(next.cohiMeasurement.fields().landing_path,undefined);
      if(reason==='expire') {
        now+=31*60*1000;
        for(const task of tasks) task.fn();
      } else {
        next.cohiTrackingBlocked=()=>true;
        targetHandlers['cohi-consent-change']?.();
      }
      assert.doesNotMatch(JSON.stringify([...entries]),/synthetic_test_234/,'storage on '+target+' after '+reason);
      assert.equal(JSON.parse(entries.get('cohi.benchmarking.retry.sf')).id,attempt);
      originHandlers.pageshow({persisted:true});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(source.cohiMeasurement.fields().ad_click_id,undefined,'Back cannot recover the expired click');
    }
  }
  const timers = [];
  const idle = await open(path,{setTimeout(fn,delay){timers.push({fn,delay});}});
  assert.ok(idle.cohiMeasurement.fields().ad_click_id);
  now+=31*60*1000;
  for(const {fn,delay} of timers) if(delay<=30*60*1000) fn();
  assert.equal(JSON.stringify([...entries]).includes('synthetic_test_234'),false,'purge an idle tab at expiry');
  const expired = (await open(path,history)).cohiMeasurement.fields();
  assert.equal(expired.ad_click_id,undefined,'History must not recreate an expired click');
  assert.equal(expired.utm.utm_campaign,undefined);
  assert.equal((await open('/benchmarking/compare',follow)).cohiMeasurement.fields().utm.utm_campaign,undefined);
  const fresh = (await open('/benchmarking/ab-802?utm_source=board',follow)).cohiMeasurement;
  assert.equal(fresh.fields().utm.utm_source,'board');
  assert.equal(fresh.fields().landing_path,'/benchmarking/ab-802');
  await open(path);
  assert.equal((await open('/benchmarking/guide')).cohiMeasurement.fields().ad_click_id,undefined);
  const blocked = await open('/benchmarking',{sessionStorage:{getItem(){throw Error();},setItem(){throw Error();}}});
  assert.equal(await blocked.cohiMeasurement.attempt(quote),await blocked.cohiMeasurement.attempt(quote));
  assert.equal((await open('/energy-benchmarking?utm_term=hoa+help')).cohiMeasurement.fields().utm.utm_term,'hoa help');
  for (const action of ['withdraw','expire','signal','navigate','allow']) {
    const callbacks={}, timers=[];
    const held=await open(path,{hold:true,addEventListener(k,fn){callbacks[k]=fn;},setTimeout(fn,ms){timers.push({fn,ms});}});
    held.cohiMeasurement.complete(saved,held.cohiMeasurement.fields().ad_click_id);
    assert.equal(typeof held.release,'function');
    assert.doesNotMatch(held.location.href,/gclid|synthetic/,'no click in history while loading');
    assert.doesNotMatch(JSON.stringify(held.commands),/conversion|granted|synthetic/);
    held.location.hash='sf-pricing';
    if(action==='withdraw') callbacks['cohi-consent-change']();
    if(action==='expire') now+=31*60*1000;
    if(action==='signal') held.cohiBrowserSendsPrivacySignal=()=>true;
    if(action==='navigate') held.location.href=site+'/other?keep=1';
    const target=held.location.href;
    held.release();
    assert.equal(held.location.href,target);
    assert.equal(held.commands.filter(x=>x[1]==='conversion').length,action==='allow'?1:0);
    if(action==='allow') {
      assert.doesNotMatch(JSON.stringify(held.commands),/granted/);
      callbacks['cohi-consent-change']();
    }
    for(const {fn} of timers) fn();
    assert.equal(held.removed,true,'discard the isolated consumer on '+action);
    assert.equal(held.dataLayer,undefined);
    assert.equal(held.location.href,target);
  }
  console.log('PASS cross-page attribution, privacy, expiry, same-tab retries, delayed consent changes, clean history and isolated conversions');
})().catch(e=>{console.error(e);process.exitCode=1;});
