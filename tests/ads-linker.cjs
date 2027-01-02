// Use the saved Google script with a fresh offline profile per scenario.
// No live Google destination, paid click, user data or production submission.
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { join } = require('node:path');

const site = 'https://cohi.energy';
const script = readFileSync(join(__dirname,'../benchmarking-measurement.js'),'utf8');
const loader = readFileSync(process.argv[2]);
const click = 'SyntheticClickToken000000000000000';
const receipt = 'c8c17b47-5b55-480a-a577-72e6223ac68b';
const key = '_gcl_ls';
const prior = JSON.stringify({schema:'gcl',version:1,other:'unrelated'});

async function check(browser, previous, mode) {
    const ctx = await browser.newContext({offline:true});
    try {
        const page = await ctx.newPage();
        page.setDefaultTimeout(5000);
        let loads=0;
        const hits=[];
        const requests=[];
        const delayed=['allow','withdraw','expire'].includes(mode);
        const cancelled=mode==='withdraw' || mode==='expire';
        const eligible=mode!=='denied';
        await ctx.route('**/*',route=>{
            const req=route.request(), url = new URL(req.url());
            if (url.origin===site && req.isNavigationRequest()) {
                return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Cohi fixture</title>'});
            }
            if (url.href==='https://app.cohi.energy/api/contact/ads-eligibility') {
                return route.fulfill({headers:{'Access-Control-Allow-Origin':site},json:{eligible:true}});
            }
            if (url.href==='https://www.googletagmanager.com/gtag/js?id=AW-18612184606') {
                loads++;
                return route.fulfill({contentType:'text/javascript',body:loader});
            }
            hits.push(url);
            requests.push(JSON.stringify([url.href,req.postData(),req.headers()]));
            return route.abort();
        });
        // Observe the actual hook before Cohi's load handler. For the delayed
        // cases Google's own consent timer holds the receipt inside the SDK.
        // This stricter test setting redacts the click. A normal control below
        // requires both the original click and the receipt.
        if (mode==='abrupt') await page.addInitScript(()=>{
            window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),true);
        });
        await page.addInitScript(({delayed,receipt})=>{
            document.addEventListener('load',e=>{
                if (!e.target.src?.startsWith('https://www.googletagmanager.com/gtag/js?')) return;
                const layer=window.dataLayer;
                window.hooked=!!window.google_tag_manager && layer.push!==Array.prototype.push;
                if (!window.hooked) return;
                if (delayed) window.gtag('consent','default',{ad_user_data:'denied',wait_for_update:1500});
                let dispatching=false;
                const fetch=window.fetch, push=layer.push;
                window.fetch=function(...args) {
                    if (String(args[0]).includes(receipt) && dispatching) window.synchronous=true;
                    return fetch.apply(this,args);
                };
                layer.push=function(...args) {
                    const conversion=args[0]?.[1]==='conversion';
                    if (conversion) dispatching=true;
                    try { return push.apply(this,args); }
                    finally {
                        if (conversion) {
                            dispatching=false;
                            window.accepted=args[0][2].transaction_id;
                        }
                    }
                };
            },true);
        },{delayed,receipt});
        const url=site+'/benchmarking';
        await page.goto(url+'?utm_source=google&utm_medium=cpc&utm_campaign=sf_ebo_jan_2027'+
            '&utm_term=kwd-123&utm_content=123-456&gclid='+click);
        await page.evaluate(({key,previous})=>{
            window.cohiBenchmarkingEnabled=window.cohiAdsEnabled=true;
            window.cohiAnalyticsAllowed=()=>true;
            window.cohiTrackingBlocked=window.cohiBrowserSendsPrivacySignal=window.hasInternalAnalyticsCookie=()=>false;
            window.posthog={has_opted_out_capturing:()=>false};
            if (previous) localStorage.setItem(key,previous);
        },{key,previous});
        await page.addScriptTag({content:script});
        await page.waitForFunction(()=>!!cohiMeasurement.fields().ad_click_id);
        assert.equal(loads,0);
        const started=eligible && page.waitForRequest(r=>r.url().startsWith('https://www.googletagmanager.com/gtag/js?'));
        await page.evaluate(({receipt,eligible})=>{
            cohiMeasurement.complete({received:true,submission_id:receipt,ads_eligible:eligible},
                cohiMeasurement.fields().ad_click_id);
        },{receipt,eligible});
        const inspect=async p=>assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),previous);
        if (eligible) {
            const target=(await started).frame();
            await target.waitForFunction(id=>window.accepted===id,receipt,{polling:20});
            assert.ok(await target.evaluate(()=>window.hooked),'real consumer must accept the receipt');
            if (delayed) {
                assert.deepEqual(hits,[],'the SDK is holding this delivery');
                if (cancelled) await page.evaluate(mode=>{
                    if(mode==='withdraw') {
                        window.cohiTrackingBlocked=()=>true;
                        window.dispatchEvent(new Event('cohi-consent-change'));
                    } else {
                        const later=Date.now()+31*60000;
                        Date.now=()=>later;
                        cohiMeasurement.fields();
                    }
                },mode);
            } else {
                assert.ok(await target.evaluate(()=>window.synchronous),'normal primary fetch starts during the real push');
            }
            if (mode==='abrupt') {
                // A destination attempts a late write. Close immediately, with
                // no cooperation from Cohi's timers or pagehide handlers.
                const denied=await target.evaluate(({key,click})=>new Promise(resolve=>setTimeout(()=>{
                    try { localStorage.setItem(key,click); resolve(false); }
                    catch (e) { resolve(e.name==='SecurityError'); }
                },0)),{key,click});
                await page.close();
                const reopen=await ctx.newPage();
                await reopen.goto(url);
                await inspect(reopen);
                assert.ok(denied,'the tag must have no persistent storage access');
            }
        }
        if (!page.isClosed()) {
            await inspect(page);
            await page.waitForTimeout(2200);
            if (cancelled) {
                assert.ok(!requests.some(s=>s.includes(click)||s.includes(receipt)),
                    'even the receipt must stay unsent after the installed consumer is revoked');
            }
            await inspect(page);
            await page.close();
            const next=await ctx.newPage();
            await next.goto(url);
            await inspect(next);
        }
        assert.equal(loads,Number(eligible));
        const deliveries=hits.filter(url=>url.pathname.includes('/pagead/conversion/') &&
            url.searchParams.get('oid')===receipt && url.searchParams.get('label')==='Gg7BCL2i18QdEJ7M_apF' &&
            url.searchParams.get('rdp')==='1' && url.searchParams.get('npa')==='1');
        assert.equal(deliveries.length,Number(eligible && !cancelled));
        if (eligible && !delayed) assert.ok(deliveries[0].href.includes(click));
        assert.ok(!(await ctx.cookies()).some(c=>c.name.startsWith('cohiad_')));
        console.log('PASS',mode,'prior key',!!previous,'primary conversions',deliveries.length);
    } finally { await ctx.close(); }
}

(async()=>{
    console.log('Intercepted loader SHA-256',createHash('sha256').update(loader).digest('hex'));
    const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    try {
        for (const mode of ['abrupt','withdraw','expire','allow','direct','denied']) {
            for (const previous of mode==='abrupt'||mode==='direct' ? [null,prior] : [prior]) {
                try { await check(browser,previous,mode); }
                catch(error) { console.error('FAIL',mode,!!previous,error); process.exitCode=1; }
            }
        }
    } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
