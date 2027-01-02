// Run in the existing frontend image. No external network, contacts or analytics.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('./serve.cjs');

const server = createServer();
const session = '11223344-77ab-4777-9222-888899990000';
const visitor = '12349999-77ab-4777-9222-888899990000';
const policy = 'website-entry-2026-12';

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({args: ['--no-sandbox']});
    const page = await browser.newPage({reducedMotion: 'reduce'});
    const requests = [], leaks = [], errors = [];
    let enabled = true;
    page.setDefaultTimeout(3500);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (/example\.test|demo street|sample ave/i.test(m.text())) leaks.push('console');
    });
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (/example\.test|demo(?:%20|\+)street|sample(?:%20|\+)ave/i.test(url.href)) leaks.push('url');
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/config.js') return route.fulfill({contentType: 'text/javascript', body:
        'const POSTHOG_DEV_ENABLED = true, POSTHOG_API_KEY = "phc_mock", APP_BASE_URL = location.origin;'});
      // The shared navigation checks sign-in on every page.
      if (url.pathname === '/api/auth/me') {
        assert.equal(req.method(), 'GET');
        assert.equal(req.postData(), null);
        return route.fulfill({status:401});
      }
      if (url.pathname === '/api/benchmarking/suggest') {
        assert.equal(req.method(), 'POST');
        assert.deepEqual(Object.keys(req.postDataJSON()).sort(), ['address', 'purpose']);
        return route.fulfill({json:{addresses:[]}});
      }
      if (url.pathname === '/api/benchmarking/lookup') {
        assert.deepEqual(req.postDataJSON(), {address:'1212 Demo'});
        return route.fulfill({json:{outcome:'matched',address:'1212 Demo Street',apn:'9998/012',year:2025,status:'Complied'}});
      }
      if (url.pathname === '/api/website-interest/policy') {
        return route.fulfill({json: enabled ? {policy} : {policy:null}});
      }
      if (url.pathname === '/api/website-interest') {
        assert.equal(req.method(), 'POST');
        assert.equal(url.search, '');
        assert.equal(req.headers().referer, undefined);
        requests.push(req.postDataJSON());
        return route.fulfill({status:204});
      }
      if (url.pathname.startsWith('/api/')) {
        leaks.push('unexpected API call ' + url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(({session,visitor}) => {
      window.phCalls = [];
      window.currentSession = session;
      window.posthog = {
        __SV:1, init(key, config){ window.beforeSend=config.before_send; window.phLoaded=()=>config.loaded(this); }, register(){}, unregister(){},
        get_session_id:()=>window.currentSession,
        get_distinct_id:()=>visitor, has_opted_out_capturing:()=>!!window.noAnalytics,
        capture:(...args)=>window.phCalls.push(args), identify:()=>window.phCalls.push('identify'),
        setPersonProperties:()=>window.phCalls.push('setPersonProperties')
      };
      if (location.search==='?delayed') {
        const check=window.posthog.has_opted_out_capturing;
        window.posthog.has_opted_out_capturing=()=>undefined;
        window.finishLoading=()=>{window.posthog.has_opted_out_capturing=check;window.phLoaded();};
      }
    }, {session,visitor});
    const field = id => page.locator('#'+id);
    async function open(path) {
      await page.goto(origin + path, { waitUntil:'networkidle' });
      assert.equal(await page.locator('.website-interest').count(), 0);
      assert.ok(await page.locator('a.footer-legal[href="https://app.cohi.energy/privacy"]').count());
    }
    const settle = () => page.waitForTimeout(800);
    async function entered(id, value) {
      const count = requests.length;
      // A request event fires before the mock receives it. Wait for the completed handoff.
      const done = page.waitForResponse(r => r.url() === origin+'/api/website-interest');
      await field(id).fill(value);
      await done;
      assert.equal(requests.length,count+1);
      const record = requests.at(-1);
      assert.equal(record.policy,policy);
      assert.equal('consented' in record,false);
      assert.equal('days' in record,false);
      assert.equal(record.posthog_session_id,session);
      assert.equal(record.posthog_distinct_id,visitor);
      return record;
    }
    await open('/?delayed');
    await field('email').fill('prior@example.test');
    await field('building_address').fill('101 Demo Street');
    await settle();
    assert.deepEqual(requests,[]);
    const policyReady = page.waitForResponse(r => r.url().endsWith('/api/website-interest/policy'));
    await page.evaluate(()=>window.finishLoading());
    await policyReady;
    await page.waitForLoadState('networkidle');
    const email = await entered('email','current@example.test');
    assert.equal(email.email,'current@example.test');
    assert.equal(email.source,'contact');
    assert.equal(email.building_address,undefined);
    assert.equal((await entered('building_address','135 Demo Street, San Francisco, CA 94199')).building_address,'135 Demo Street');
    await field('email').fill('invalid@partial');
    await field('building_address').fill('111 Demo');
    await field('message').fill('A private note about 700 Demo Street');
    await settle();
    assert.equal(requests.length,2);
    await field('email').fill('cancelled@example.test');
    await page.evaluate(()=>{window.noAnalytics=true;});
    await settle();
    assert.equal(requests.length,2,'opting out cancels pending input');
    await open('/benchmarking');
    const view = await page.evaluate(() => {
      const url = 'https://cohi.energy/benchmarking?gclid=synthetic_click_234#quote';
      const payload = {$current_url:url, $referrer:'https://example.test/notes?gclid=secret',
        $initial_current_url:url, gclid:'synthetic_click_234', $initial_gclid:'synthetic_click_234'};
      return window.beforeSend({event:'$pageview', properties:{...payload, $set:{...payload}}, $set_once:{...payload}});
    });
    assert.doesNotMatch(JSON.stringify(view), /synthetic_click|secret|#quote/);
    assert.equal(view.properties.$current_url,'https://cohi.energy/benchmarking');
    await field('sf-address').fill('0001/002');
    await settle();
    assert.equal(requests.length,2);
    const sf = await entered('sf-address','1201 Demo Street');
    assert.equal(sf.source,'sf_lookup');
    assert.equal(sf.building_address,'1201 Demo Street');
    const resolved = page.waitForResponse(r => r.url() === origin+'/api/website-interest');
    await field('sf-address').fill('1212 Demo');
    await field('sf-address').press('Enter');
    await resolved;
    assert.equal(requests.at(-1).building_address,'1212 Demo Street');
    assert.doesNotMatch(JSON.stringify(requests),/9998\/012/);
    await page.locator('.site-header .nav-cta').click();
    assert.equal((await entered('email','quote@example.test')).source,'sf_quote');
    await open('/ca-benchmarking');
    await page.locator('.sf-ab-start').first().click();
    const beforeNotes = requests.length;
    await field('message').evaluate(el => {
      el.value='712 Private Street';
      el.dispatchEvent(new Event('input', {bubbles:true}));
    });
    await settle();
    assert.equal(requests.length, beforeNotes, 'A street in optional notes is not a building field');
    const state = await entered('building_address','310 Sample Ave');
    assert.equal(state.source,'ca_quote');
    assert.equal(state.building_address,'310 Sample Ave');
    assert.equal((await entered('email','state@example.test')).source,'ca_quote');
    await page.setViewportSize({width:390,height:844});
    await open('/energy-benchmarking');
    assert.equal((await entered('eg-address','401 Demo Street')).source,'energy_lookup');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    // SF suggestion controls commit .value without a native input event.
    await field('eg-address').evaluate(input => {
      const choices=document.createElement('ul');
      choices.id='eg-suggestions';
      choices.setAttribute('role','listbox');
      input.setAttribute('aria-controls',choices.id);
      const option=document.createElement('li');
      option.setAttribute('role','option');
      option.textContent='405 Demo Street';
      choices.append(option);
      input.after(choices);
      option.addEventListener('click',()=>{ input.value=option.textContent; choices.remove(); });
    });
    const selected = page.waitForResponse(r => r.url() === origin+'/api/website-interest');
    await page.getByRole('option',{name:'405 Demo Street'}).click();
    await selected;
    assert.equal(requests.at(-1).building_address,'405 Demo Street');
    const before = requests.length;
    await field('eg-address').fill('410 Demo Street');
    await page.evaluate(()=>{window.noAnalytics=true;});
    await settle();
    assert.equal(requests.length,before);
    await page.evaluate(()=>{window.noAnalytics=false;});
    await field('eg-address').fill('420 Demo Street');
    await page.evaluate(()=>{window.currentSession=crypto.randomUUID();});
    await settle();
    assert.equal(requests.length,before,'pending input never transfers to a different session');
    await page.evaluate(()=>{window.posthog.has_opted_out_capturing=()=>{throw new Error('blocked');};});
    await field('eg-address').fill('430 Demo Street');
    await settle();
    assert.equal(requests.length,before,'unknown opt-out status fails closed');
    assert.doesNotMatch(JSON.stringify(requests),/private|personal|notes|prior@|cancelled@|invalid@|0001\/002/);
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,window.phCalls])),/example\.test|demo street|sample ave|identify|setPersonProperties/i);
    await open('/');
    await field('email').fill('withdrawn@example.test');
    await page.evaluate(()=>{
      document.cookie='cohi_tracking_opt_out=1; Path=/';
      window.dispatchEvent(new Event('focus'));
    });
    await settle();
    await open('/');
    await field('building_address').fill('440 Demo Street');
    await settle();
    assert.equal(requests.length,before,'policy withdrawal blocks a pending entry and survives a reload');
    await page.evaluate(()=>{document.cookie='cohi_tracking_opt_out=; Path=/; Max-Age=0';});
    enabled=false;
    await open('/');
    await field('email').fill('disabled@example.test');
    await settle();
    enabled=true;
    // Each navigation gets one signal, so GPC is exercised without DNT.
    await page.addInitScript(() => {
      const key=new URLSearchParams(location.search).get('signal');
      if (key) Object.defineProperty(navigator,key,{value:key==='doNotTrack'?'1':true});
    });
    for (const key of ['doNotTrack','globalPrivacyControl']) {
      await open('/?signal='+key);
      await field('email').fill('blocked@example.test');
      await settle();
    }
    assert.equal(requests.length,before);
    assert.deepEqual(errors,[]);
    assert.deepEqual(leaks,[]);
    console.log('PASS website interest, 5 forms, pre-submit, unverified events, privacy signals and mobile');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
