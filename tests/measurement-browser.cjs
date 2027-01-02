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
// Render the actual signed-out policy in the existing frontend image. Only
// the auth provider and network are fixtures. A host-only JS cookie must fail
// the open-tab check before the server can extend the preference lifetime.
async function policyBundle() {
    const result=await require('esbuild').build({
        bundle:true,write:false,jsx:'automatic',platform:'browser',loader:{'.svg':'dataurl'},
        define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
        stdin:{loader:'tsx',resolveDir:path.resolve(root,'../packages/web'),contents:
            'import {createRoot} from "react-dom/client"; import {MemoryRouter} from "react-router-dom";'+
            'import {PrivacyPolicy} from "./src/pages/PrivacyPolicy";'+
            'createRoot(document.body).render(<MemoryRouter><PrivacyPolicy/></MemoryRouter>);'},
        plugins:[{name:'signed-out',setup(build){
            build.onResolve({filter:/^\.\.\/auth$/},()=>({path:'auth',namespace:'fixture'}));
            build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:
                'export function useAuth(){return {loading:false,isAuthenticated:false}}'}));
        }}]
    });
    return result.outputFiles[0].text;
}
async function exercise(browser,width,first,mode) {
    const ctx = await browser.newContext({viewport:{width,height:844},offline:true, reducedMotion:'reduce'});
    const posts=[], errors=[], stages=[], loaders=[];
    const retry = mode==='saved-receipt' || mode==='missing-receipt' || mode==='changed-receipt';
    const changed = mode==='changed-receipt' || mode==='changed-save';
    const correlations=[];
    let preferenceRequest;
    const bundle=['withdraw','policy-exit'].includes(mode) ? await policyBundle() : null;
    try {
        await ctx.addInitScript(mode=>{
            window.cohiBenchmarkingEnabled=mode!=='before-api';
            window.cohiAdsEnabled=true;
            window.posthog={
                __SV:1,init(_key,config){
                    // Model the history-change pageview hook installed by the SDK.
                    if(mode!=='direct' || config.capture_pageview!=='history_change') return;
                    window.pageviews=[];
                    const original=history.replaceState.bind(history);
                    history.replaceState=(...args)=>{
                        const before=location.pathname+location.search;
                        original(...args);
                        if(before!==location.pathname+location.search) window.pageviews.push(location.href);
                    };
                }, capture(){},register(){},unregister(){},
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
            if (u.hostname==='www.googletagmanager.com' && u.pathname==='/gtag/js') {
                loaders.push({id:u.search,ref:req.headers().referer,posts:posts.length});
                return route.fulfill({contentType:'text/javascript',body:'/* Intercepted */'});
            }
            if (/googleadservices|doubleclick|google-analytics|googletagmanager/.test(u.hostname)) errors.push('Google');
            if (u.origin!==api) return route.abort();
            if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
            if (bundle && u.pathname==='/privacy') return route.fulfill({
                contentType:'text/html',body:'<!doctype html><body><script src="/policy.js"></script></body>'});
            if (bundle && u.pathname==='/policy.js') return route.fulfill({contentType:'text/javascript',body:bundle});
            if (bundle && u.pathname==='/api/analytics/opt-out') {
                preferenceRequest=route;
                return; // Inspect both domains before allowing the Set-Cookie response.
            }
            if (u.pathname==='/api/contact/ads-eligibility') {
                if (req.headers().referer || req.headers().cookie || u.search || req.method()!=='GET')
                    errors.push('Unexpected eligibility data');
                return route.fulfill({headers,json:{eligible:mode!=='no-ads'}});
            }
            if (u.pathname==='/api/contact/submissions') {
                const data=req.postDataJSON();
                posts.push(data);
                if(req.headers().referer) errors.push('Unexpected HTTP referrer');
                if(retry && posts.length===1) return route.abort('failed');
                if(mode==='missing-receipt' && data.receipt_only) {
                    return route.fulfill({status:409,headers,json:{detail:'receipt_not_found'}});
                }
                if(changed) {
                    // Hold this response while a history restoration changes the current click.
                    await page.evaluate(()=>{
                        const key='cohi.benchmarking.visit';
                        const visit=JSON.parse(sessionStorage.getItem(key));
                        visit.click={gclid:'a_different_click_token'};
                        sessionStorage.setItem(key,JSON.stringify(visit));
                        dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
                    });
                    // Wait for the changed visit's fresh eligibility decision.
                    await page.waitForFunction(()=>cohiMeasurement.fields().ad_click_id?.gclid==='a_different_click_token');
                }
                return route.fulfill({headers,json:{received:true,submission_id:id,ads_eligible:!!data.ad_click_id}});
            }
            if (u.pathname==='/api/analytics/lead-correlation') correlations.push(req.postDataJSON());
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
        const query='?'+new URLSearchParams({...tags,gclid:click,extra:'PrivateMarker'});
        if(mode==='opted-out') await ctx.addCookies([{name:'cohi_tracking_opt_out',value:'1',
            domain:'.cohi.energy',path:'/',secure:true}]);
        await page.goto(site+first+query+(mode==='direct'?'#benchmarking-contact':''));
        const $=sel=>page.locator(sel);
        const eligible=[sf,ab].includes(first) && !['gpc','opted-out','pending','before-api','no-ads'].includes(mode);
        const approved=eligible && mode!=='withdraw';
        assert.equal(await $('#benchmarking-ads-consent').count(),0);
        assert.equal(await $('footer a[href="https://app.cohi.energy/privacy"]').count(),1);
        if(eligible) await page.waitForFunction(()=>window.cohiMeasurement.fields().ad_click_id);
        else assert.equal(await page.evaluate(token=>JSON.stringify(sessionStorage).includes(token),click),false);
        if (mode==='policy-exit') {
            const attempt=await page.evaluate(async()=>{
                const id=await cohiMeasurement.attempt({source:'test'});
                cohiMeasurement.setPending(id,true);
                return id;
            });
            assert.ok(attempt);
            await $('footer a[href="https://app.cohi.energy/privacy"]').click();
            await page.waitForURL(api+'/privacy');
            const posted=page.waitForRequest(api+'/api/analytics/opt-out');
            await page.getByRole('button',{name:/opt out of analytics/i}).press('Enter');
            await posted;
            await page.getByRole('status').filter({hasText:/opted out/i}).waitFor();
            await preferenceRequest.fulfill({status:204});
            // Inspect the original origin before it runs any cleanup or SDK code.
            await page.route(site+'/inspect',r=>r.fulfill({contentType:'text/html',body:'<title>Inspection</title>'}));
            await page.goto(site+'/inspect');
            const stored=await page.evaluate(()=>({...sessionStorage}));
            assert.ok(!JSON.stringify(stored).includes(click),'same-tab withdrawal must not strand the click');
            assert.equal(JSON.parse(stored['cohi.benchmarking.retry.sf']).id,attempt);
            assert.equal(loaders.length,0);
            return;
        }
        let dest=first;
        if(mode==='hop'){
            await $('.nav-cta').first().click();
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
        if (mode==='withdraw') {
            assert.ok(await page.evaluate(()=>cohiAnalyticsAllowed()));
            const policy=await ctx.newPage();
            policy.setDefaultTimeout(4500);
            await policy.goto(await $('footer a[href="https://app.cohi.energy/privacy"]').getAttribute('href'));
            const pending=policy.waitForRequest(api+'/api/analytics/opt-out');
            await policy.getByRole('button',{name:/opt out of analytics/i}).press('Enter');
            await policy.getByRole('status').filter({hasText:/opted out/i}).waitFor();
            const req=await pending;
            assert.equal(req.method(),'POST');
            assert.equal(req.postData(),null);
            assert.equal(req.headers().origin,api);
            await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
            await page.waitForFunction(token=>!JSON.stringify(sessionStorage).includes(token),click);
            assert.equal(await page.evaluate(()=>cohiAnalyticsAllowed()),false);
            const pref=(await ctx.cookies(site)).find(c=>c.name==='cohi_tracking_opt_out');
            assert.ok(pref?.secure && pref.domain==='.cohi.energy' && pref.path==='/' && pref.value==='1');
            await preferenceRequest.fulfill({status:204,headers:{'Set-Cookie':
                'cohi_tracking_opt_out=1; Path=/; Domain=cohi.energy; Secure; SameSite=Lax; Max-Age=31536000'}});
            await policy.close();
        } else if(approved) {
            await page.waitForFunction(()=>window.cohiMeasurement.fields().ad_click_id);
        }
        if(await $('#building_address').isVisible()) await $('#building_address').fill('100 Test St, San Francisco, CA');
        // Direct quotes include the details field. A known lookup hides it.
        if (await $('#message').isVisible() && !await $('#message').inputValue()) {
            await $('#message').fill('One multifamily property');
        }
        await $('#name').fill('Test Manager');
        await $('#email').fill('manager@example.com');
        await page.evaluate(()=>{window.cohiTurnstile=async()=>'';});
        assert.deepEqual(loaders,[]);
        assert.equal(await page.evaluate(()=>window.dataLayer),undefined);
        const send=$('#contact-form button[type=submit]');
        const loading=approved && !changed && page.waitForRequest(r=>r.url().startsWith('https://www.googletagmanager.com/gtag/js?'));
        const viewsBefore=await page.evaluate(()=>window.pageviews?.length);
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
        assert.equal(await page.evaluate(()=>window.dataLayer),undefined);
        const destination=loading && (await loading).frame();
        if(destination) {
            assert.equal(await destination.evaluate(()=>window.origin),'null');
            await destination.waitForFunction(()=>window.dataLayer?.some(x=>x[1]==='conversion'),null,{polling:20});
        }
        const layer=destination ? await destination.evaluate(()=>Array.from(window.dataLayer,x=>Array.from(x))) : [];
        const conversions=layer.filter(a=>a[0]==='event'&&a[1]==='conversion');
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
        if(['gpc','pending','before-api','withdraw','opted-out'].includes(mode)){
            assert.equal(payload.landing_path,undefined);
            if(mode!=='withdraw') assert.deepEqual(stages,[]);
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
        if(changed) {
            assert.equal(posts.at(-1).ad_click_id.gclid,click);
            assert.equal(await page.evaluate(()=>cohiMeasurement.fields().ad_click_id.gclid),'a_different_click_token');
            assert.deepEqual(loaders,[]);
            assert.deepEqual(layer,[]);
        } else if(!approved) {
            if(mode==='withdraw') {
                await page.reload();
                assert.equal(await page.evaluate(()=>cohiAnalyticsAllowed()),false);
                assert.equal(await page.evaluate(()=>cohiMeasurement.fields().ad_click_id),undefined);
            }
            assert.equal(payload.ad_click_id,undefined);
            assert.deepEqual(loaders,[]);
            assert.deepEqual(layer,[]);
        } else {
            assert.equal(payload.ads_basis,'ca_opt_out_v1');
            assert.equal(payload.ads_consent,undefined);
            assert.doesNotMatch(JSON.stringify(layer),/granted/);
            assert.equal(payload.ad_click_id.gclid,click);
            assert.equal(conversions.length,1);
            assert.equal(conversions[0][2].transaction_id,id);
            assert.equal(conversions[0][2].send_to,'AW-18612184606/Gg7BCL2i18QdEJ7M_apF');
            assert.deepEqual(loaders,[{id:'?id=AW-18612184606',ref:undefined,posts:posts.length}]);
            assert.doesNotMatch(JSON.stringify(layer),/PrivateMarker|manager@|Test St|utm_|benchmarking-contact|user_data":\{/);
            assert.equal(layer.find(x=>x[0]==='consent')[2].ad_personalization,'denied');
            const settings=layer.find(x=>x[0]==='set')[1];
            assert.equal(settings.restricted_data_processing,true);
            assert.equal(settings.allow_ad_personalization_signals,false);
            assert.equal(settings.allow_enhanced_conversions,false);
            assert.equal(settings.url_passthrough,false);
            assert.equal(settings.page_referrer,site+'/');
            assert.ok(settings.page_location.endsWith('?gclid='+click));
            if(mode==='direct') {
                assert.deepEqual(correlations[0].utm,tags);
                // A subsequent saved inquiry in this tab sees the cleaned URL.
                await page.evaluate(()=>createLeadCorrelation('second@example.test'));
                assert.deepEqual(correlations[1].utm,tags);
                assert.equal(await page.evaluate(()=>pageviews.length),viewsBefore,'no synthetic linker pageviews');
                await page.evaluate(()=>history.replaceState(null,'',location.pathname+'?view=next'));
                assert.equal(await page.evaluate(()=>pageviews.length),viewsBefore+1);
                await page.evaluate(()=>history.replaceState(null,'',location.pathname));
            }
            await page.waitForURL(site+dest);
            assert.equal(await page.evaluate(token=>JSON.stringify(sessionStorage).includes(token),click),false);
        }
    } catch(error) {
        console.error('Measurement fixture',width,first,mode);
        throw error;
    } finally { await ctx.close(); }
}
(async()=>{
    const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    try {
        await exercise(browser,390,sf,'policy-exit');
        await exercise(browser,390,sf,'pending');
        await exercise(browser,390,sf,'saved-receipt');
        await exercise(browser,1366,ab,'missing-receipt');
        await exercise(browser,1366,sf,'changed-save');
        await exercise(browser,390,ab,'changed-receipt');
        await exercise(browser,390,sf,'withdraw');
        for(const width of [390,1366]){
            await exercise(browser,width,sf+'/guide','guide');
            for(const [first,mode] of [[sf,'direct'],[ab,'direct'],[sf,'hop'],[ab,'hop'],[sf,'lookup'],
                [cmp,'comparison'],[sf,'gpc'],[ab,'opted-out'],[ab,'no-ads'],[sf,'before-api']]) await exercise(browser,width,first,mode);
        }
        console.log('PASS 29 intercepted paths including opt-out, withdrawal, changed clicks, receipt recovery, delayed privacy checks, direct, lookup, guide, comparison, both directions and API release order');
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
