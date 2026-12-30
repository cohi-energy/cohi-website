// Serve local files under the real origin in an isolated page context. All
// routes, including every POST and Google request, are intercepted locally.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..');
const site = 'https://cohi.energy';
const api = 'https://app.cohi.energy';
const modern = fs.existsSync(path.join(root,'benchmarking/ab-802.html'));
const sf = '/benchmarking', ab = modern ? sf+'/ab-802' : '/ca-benchmarking';
const cmp = modern ? sf+'/compare' : '/energy-benchmarking';
const tags = {utm_source:'google',utm_medium:'cpc',utm_campaign:'sf_ebo_jan_2027',
    utm_content:'123-456',utm_term:'kwd-789'};
const click = 'SyntheticClickToken000000000000000';
const id = 'c8c17b47-5b55-480a-a577-72e6223ac68b';
const headers = {'Access-Control-Allow-Origin':site,'Access-Control-Allow-Headers':'content-type',
    'Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const assetTypes = {'.js':'text/javascript','.html':'text/html','.css':'text/css',
    '.svg':'image/svg+xml','.json':'application/json'};
async function exercise(browser,width,first,mode) {
    const ctx = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block', reducedMotion:'reduce'});
    const posts=[], errors=[], stages=[];
    const retry = mode==='saved-receipt' || mode==='missing-receipt';
    try {
        await ctx.addInitScript(mode=>{
            window.cohiBenchmarkingEnabled=mode!=='before-api';
            window.cohiAdsEnabled=true;
            window.cohiAdsConsent=mode!=='no-ads';
            window.conversions=[];
            window.gtag=(...args)=>window.conversions.push(args);
            window.posthog={
                __SV:1,init(){}, capture(){},register(){},unregister(){},
                has_opted_out_capturing:()=>mode==='pending' ? undefined : false,
                get_session_id:()=> 'f4bfa637-0754-433f-8601-bffaff510286',
                get_distinct_id:()=> '22789704-e03c-4baa-ba53-722e966d6a61'
            };
            if(mode==='gpc') Object.defineProperty(navigator,'globalPrivacyControl',{value:true});
        },mode);
        await ctx.route('**/*',async route=>{
            const req=route.request(), u=new URL(req.url());
            if (u.origin===site && req.method()==='GET') {
                if (u.pathname==='/config.js') return route.fulfill({contentType:'text/javascript',
                    body:'const POSTHOG_API_KEY="phc_fixture";'});
                const file=path.resolve(root,'.'+u.pathname+(path.extname(u.pathname)?'':'.html'));
                if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.abort();
                return route.fulfill({path:file,contentType:assetTypes[path.extname(file)]});
            }
            if (/googleadservices|doubleclick|google-analytics|googletagmanager/.test(u.hostname)) errors.push('Google');
            if (u.origin!==api) return route.abort();
            if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
            if (u.pathname==='/api/contact/submissions') {
                const data=req.postDataJSON();
                posts.push(data);
                if(req.headers().referer) errors.push('Unexpected HTTP referrer');
                if(retry && posts.length===1) return route.abort('failed');
                if(mode==='missing-receipt' && data.receipt_only) {
                    return route.fulfill({status:409,headers,json:{detail:'receipt_not_found'}});
                }
                return route.fulfill({headers,json:{received:true,submission_id:id,ads_eligible:!!data.ad_click_id}});
            }
            if (u.pathname==='/api/website-interest/stage') {
                stages.push(req.postDataJSON());
                return route.fulfill({headers,status:204});
            }
            if(u.pathname==='/api/benchmarking/lookup') return route.fulfill({headers,json:{
                outcome:'matched',address:'100 Test St',apn:'0001/002',year:2025,status:'Complied'
            }});
            if (u.pathname==='/api/website-interest') errors.push('Raw entry');
            if (u.pathname==='/api/auth/me') return route.fulfill({headers,status:401});
            return route.fulfill({headers,json:{policy:null,addresses:[]}});
        });
        const page=await ctx.newPage();
        page.setDefaultTimeout(4200);
        page.on('pageerror', e=>errors.push(e.message));
        const query='?'+new URLSearchParams({...tags,gclid:click});
        await page.goto(site+first+query+(mode==='direct'?'#benchmarking-contact':''));
        const $=sel=>page.locator(sel);
        let dest=first;
        if(mode==='hop'){
            dest=first===ab?sf:ab;
            const link=$('a[href="'+dest+'"],a[href="'+dest.slice(1)+'"]').first();
            await link.evaluate(el=>el.click());
            await page.waitForURL(site+dest);
        }
        if(mode==='lookup'){
            await $('#sf-address').fill('100 Test');
            await $('#sf-address').press('Enter');
            await $('.sf-request').first().click();
        } else if(mode==='comparison'){
            await $(width===390?'.eg-help':'.eg-quote').first().click();
            dest=sf;
        } else if(mode==='guide'){
            await $('.nav-cta').first().click();
            await page.waitForURL(site+sf+'#benchmarking-contact');
            dest=sf;
        } else if(mode!=='direct'){
            await $('.nav-cta').first().click();
        }
        await $('#contact-form').waitFor({state:'visible'});
        if(await $('#building_address').isVisible()) await $('#building_address').fill('100 Test St, San Francisco, CA');
        // Direct quotes include the details field. A known lookup hides it.
        if (await $('#message').isVisible() && !await $('#message').inputValue()) {
            await $('#message').fill('One multifamily property');
        }
        await $('#name').fill('Test Manager');
        await $('#email').fill('manager@example.com');
        await page.evaluate(()=>{window.cohiTurnstile=async()=>'';});
        assert.deepEqual(await page.evaluate(()=>window.conversions),[]);
        const send=$('#contact-form button[type=submit]');
        if(retry){
            // An outage before a fresh request must not send anything.
            await page.evaluate(()=>{
                window.challenges=0;
                window.cohiTurnstile=async()=>{
                    window.challenges++;
                    if(!window.verifierOnline) throw new Error('Verifier offline');
                    return 'fresh-'+window.challenges;
                };
            });
            await send.click();
            await $('#form-message').filter({hasText:/verification/i}).waitFor();
            assert.equal(posts.length,0);
            await page.evaluate(()=>{window.verifierOnline=true;});
            await send.click();
            await $('#form-message').filter({hasText:/could not confirm/i}).waitFor();
            assert.equal(posts.length,1);
            assert.equal(posts[0].turnstile_token,'fresh-2');
            assert.ok(posts[0].attempt_id);
            await page.evaluate(online=>{window.verifierOnline=online;},mode==='missing-receipt');
        }
        await send.click();
        await $('#form-message.success').waitFor().catch(async error=>{
            console.error(width,first,mode,errors,posts.length, await $('#form-message, .field-error:visible').allTextContents());
            throw error;
        });
        const conversions=await page.evaluate(()=>window.conversions);
        assert.deepEqual(errors,[]);
        const payload=posts[0];
        if(retry){
            const missing=mode==='missing-receipt';
            assert.equal(posts.length,missing ? 3 : 2);
            assert.equal(posts[1].receipt_only,true);
            assert.equal(posts[1].turnstile_token,undefined);
            assert.ok(posts.every(p=>p.attempt_id===payload.attempt_id));
            assert.equal(await page.evaluate(()=>window.challenges),missing ? 3 : 2);
            if(missing) assert.equal(posts[2].turnstile_token,'fresh-3');
            assert.equal(posts.filter(p=>!p.receipt_only).length,missing ? 2 : 1);
        } else {
            assert.equal(posts.length,1);
        }
        assert.equal(payload.page_url,site+dest);
        assert.equal(payload.source,dest===ab?'website_contact_form_california_benchmarking':'website_contact_form_benchmarking');
        assert.ok(!JSON.stringify([payload.page_url,payload.referrer,stages]).includes(click));
        assert.doesNotMatch(JSON.stringify(stages),/100 Test|manager@|0001\/002/);
        if(mode==='gpc'||mode==='pending'||mode==='before-api'){
            assert.equal(payload.landing_path,undefined);
            assert.deepEqual(stages,[]);
            if(mode!=='before-api') {
                assert.equal(payload.analytics_allowed,false);
                for(const field of ['utm','referrer','posthog_distinct_id','posthog_session_id'])
                    assert.equal(payload[field],undefined);
            }
        } else {
            assert.equal(payload.landing_path,first);
            assert.deepEqual(payload.utm,tags);
            assert.ok(stages.some(step=>step.stage==='quote_opened'));
            if(mode==='lookup') assert.deepEqual(stages.map(step=>step.stage).sort(),
                ['building_matched','lookup_started','quote_opened','status_displayed']);
        }
        if(['gpc','pending','before-api','no-ads'].includes(mode)) {
            assert.equal(payload.ad_click_id,undefined);
            assert.deepEqual(conversions,[]);
        } else {
            assert.equal(payload.ad_click_id.gclid,click);
            assert.equal(conversions.length,1);
            assert.equal(conversions[0][2].transaction_id,id);
        }
    } catch(error) {
        console.error('Measurement fixture',width,first,mode);
        throw error;
    } finally { await ctx.close(); }
}
(async()=>{
    const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    try {
        await exercise(browser,390,sf,'pending');
        await exercise(browser,390,sf,'saved-receipt');
        await exercise(browser,1366,ab,'missing-receipt');
        for(const width of [390,1366]){
            await exercise(browser,width,sf+'/guide','guide');
            for(const [first,mode] of [[sf,'direct'],[ab,'direct'],[sf,'hop'],[ab,'hop'],[sf,'lookup'],
                [cmp,'comparison'],[sf,'gpc'],[ab,'no-ads'],[sf,'before-api']]) await exercise(browser,width,first,mode);
        }
        console.log('PASS 23 intercepted paths with the guide including receipt recovery, delayed privacy checks, direct, lookup, comparison, both directions and API release order');
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
