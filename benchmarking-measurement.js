// Switches have no production defaults. Turn these on only after verifying
// the API release. Ads additionally require a current server eligibility decision.
(() => {
    'use strict';
    const pages = new Map([
        ['/benchmarking', 'sf'], ['/benchmarking/', 'sf'], ['/sf/benchmarking/', 'sf'],
        ['/ca-benchmarking', 'ab'], ['/california-ab-802-benchmarking', 'ab'], ['/benchmarking/ab-802', 'ab'],
        ['/energy-benchmarking', 'compare'], ['/benchmarking/compare', 'compare'],
        ['/benchmarking/guide', 'guide']
    ]);
    const here = location.pathname.replace(/\.html$/, '');
    const page = pages.get(here);
    const visitKey = 'cohi.benchmarking.visit';
    const maxAge = 30 * 60 * 1000;
    function dropStoredClick() {
        const current = load(visitKey);
        if (current) {
            delete current.click;
            delete current.ads_basis;
        }
        save(visitKey,current);
    }
    if (!page) {
        // Leaving the benchmarking journey ends attribution. No SDK, timer
        // or later page visit is needed. Leave functional form retries alone.
        dropStoredClick();
        window.addEventListener('pageshow',dropStoredClick);
        return;
    }

    const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const retryKey = 'cohi.benchmarking.retry.' + page;
    // Anchor fresh visits to the document, even if the SDK loads much later.
    const arrived = Math.floor(window.performance?.timeOrigin || Date.now());
    const tags = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
    const clickNames = ['gclid', 'gbraid', 'wbraid'];
    const services = ['/benchmarking','/benchmarking/ab-802'];
    const basis = 'ca_opt_out_v1';
    let checking;

    function load(key) {
        try {
            const saved = JSON.parse(sessionStorage.getItem(key));
            const age = Date.now() - saved?.time;
            if (age >= 0 && age < maxAge) return saved;
        } catch { /* Blocked or stale storage. */ }
        return null;
    }
    function save(key, value) {
        try {
            if (value) sessionStorage.setItem(key, JSON.stringify(value));
            else sessionStorage.removeItem(key);
        } catch { /* Keep forms usable with in-memory retries. */ }
    }
    function permitted() {
        try {
            return window.cohiBenchmarkingEnabled === true && cohiAnalyticsAllowed() === true &&
                !cohiTrackingBlocked() && !cohiBrowserSendsPrivacySignal() && !hasInternalAnalyticsCookie() &&
                posthog.has_opted_out_capturing?.() === false;
        } catch { return false; }
    }
    function pilot(landing,utm) {
        return window.cohiAdsEnabled === true && location.protocol === 'https:' &&
            ['cohi.energy','www.cohi.energy'].includes(location.host) && services.includes(landing) &&
            utm.utm_source === 'google' && utm.utm_medium === 'cpc' &&
            utm.utm_campaign === 'sf_ebo_jan_2027' && /^\d+-\d+$/.test(utm.utm_content) &&
            /^kwd-\d+$/.test(utm.utm_term);
    }
    function revisiting() {
        try { return ['reload','back_forward'].includes(performance.getEntriesByType('navigation')[0]?.type); }
        catch { return false; }
    }
    function fromBenchmarkingPage() {
        try {
            const previous = new URL(document.referrer);
            return previous.origin === location.origin && pages.has(previous.pathname.replace(/\.html$/, ''));
        } catch { return false; }
    }
    function cleanTags(data) {
        const result = {};
        for (const key of tags) {
            const values = data.getAll(key);
            if (values.length === 1 && /^[a-z0-9][a-z0-9._ -]{0,99}$/i.test(values[0])) result[key] = values[0];
        }
        return result;
    }
    function click(data) {
        const ids = clickNames.flatMap(key => data.getAll(key).map(value => [key,value]));
        if (ids.length !== 1 || !/^(?![_-]+$)[a-z0-9_-]{16,256}$/i.test(ids[0][1])) return undefined;
        return Object.fromEntries(ids);
    }
    function initialVisit() {
        if (!permitted()) return null;
        // Reload and history traversal are not new ad clicks. Never rebuild a
        // withdrawn or expired identifier from a tagged URL in browser history.
        const returning = revisiting();
        const data = new URLSearchParams(returning ? '' : location.search);
        const previous = (returning || fromBenchmarkingPage()) && load(visitKey);
        if (previous && pages.has(previous.landing) &&
            ![...tags,...clickNames].some(key => data.has(key))) {
            return resumeVisit(previous);
        }
        if (Date.now() < arrived || Date.now() - arrived >= maxAge) return null;
        const utm = cleanTags(data);
        const fresh = {time: arrived, landing: here, utm, stages: []};
        if (!returning && pilot(here,utm) && click(data)) checkEligibility(fresh);
        return fresh;
    }

    // Recheck the current connection even when restoring a cached page.
    // A previous positive response never enables measurement on its own.
    function resumeVisit(previous) {
        const stored = previous.ads_basis === basis && previous.click &&
            click(new URLSearchParams(previous.click));
        delete previous.click;
        delete previous.ads_basis;
        if (stored && permitted() && pilot(previous.landing,previous.utm || {})) {
            checkEligibility(previous,stored);
        }
        return previous;
    }

    // Do not send or store the click while waiting. This endpoint sees no
    // page URL, campaign fields, credentials, address or user identifiers.
    async function checkEligibility(candidate,stored) {
        checking = candidate;
        try {
            const response = await fetch('https://app.cohi.energy/api/contact/ads-eligibility',{
                credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer',
                redirect:'error', signal:AbortSignal.timeout(5000)
            });
            if (!response.ok || (await response.json()).eligible !== true) return;
            if (checking !== candidate || visit !== candidate) return;
            fields(); // Recheck opt-outs, switches and expiry after the asynchronous decision.
            if (checking !== candidate) return;
            const data = new URLSearchParams(location.search);
            const id = stored || click(data);
            if (!id || (!stored && (here !== visit.landing || !pilot(here,cleanTags(data))))) return;
            visit.click = id;
            visit.ads_basis = basis;
            fields();
        } catch { /* Any uncertainty leaves the quote functional and unmeasured. */ }
        finally { if (checking === candidate) checking = null; }
    }

    function waitingForSdk() {
        try {
            return window.cohiBenchmarkingEnabled === true && !cohiTrackingBlocked() &&
                !hasInternalAnalyticsCookie() && posthog.has_opted_out_capturing?.() === undefined;
        } catch { return false; }
    }
    // Withhold all measurement while the SDK reads the stored preference.
    let visit = waitingForSdk() ? undefined : initialVisit();
    let retry = load(retryKey);
    const completed = new Set();
    let expiryScheduledFor;
    let sender;
    let departed = false;
    function withdraw() {
        checking = null;
        if (visit) {
            delete visit.click;
            delete visit.ads_basis;
        }
        revokeSender();
    }
    function fields() {
        if (departed) return {};
        if (visit === undefined && waitingForSdk()) return {};
        if (!permitted() || !visit || Date.now() - visit.time >= maxAge || Date.now() < visit.time) {
            withdraw();
            visit = null;
            save(visitKey, null);
            return {};
        }
        const utm = cleanTags(new URLSearchParams(visit.utm));
        if (!pilot(visit.landing,utm) || (visit.click && visit.ads_basis !== basis)) withdraw();
        const approved = visit.click && click(new URLSearchParams(visit.click));
        if ((checking || approved) && expiryScheduledFor !== visit) {
            // A still-open tab may have no more events. A restored page
            // must not let its earlier timer overwrite a newer visit.
            const current = visit;
            expiryScheduledFor = current;
            setTimeout(() => {
                if (visit === current) fields();
            }, current.time + maxAge - Date.now());
        }
        save(visitKey, visit);
        return {landing_path:visit.landing, utm, ...(approved ? {ads_basis:basis, ad_click_id:approved} : {})};
    }
    if (visit === undefined) {
        // A stalled SDK must not extend a previous visit's lifetime. Check
        // the stored timestamp again so an old callback cannot wipe a new visit.
        const prior = load(visitKey);
        if (!prior || (prior.click && window.cohiAdsEnabled !== true)) save(visitKey,null);
        else setTimeout(() => {
            if (visit === undefined && !load(visitKey)) save(visitKey,null);
        }, prior.time + maxAge - Date.now());
        window.addEventListener('cohi-analytics-ready', () => {
            if (visit !== undefined) return;
            visit = initialVisit();
            fields();
        }, {once:true});
    } else {
        fields();
    }
    window.addEventListener('cohi-consent-change', () => {
        // Cancel even if the SDK has not finished loading.
        if (visit === undefined) visit = null;
        withdraw();
        fields();
    });
    // Only carry attribution into a confirmed journey navigation. The app
    // policy and other origins cannot clear this tab's marketing storage.
    // Without a known destination, keep basic analytics and retries only.
    let handoff;
    window.navigation?.addEventListener('navigate',event => {
        handoff = null;
        if (!event.isTrusted || event.destination.sameDocument || event.downloadRequest != null) return;
        const next = new URL(event.destination.url);
        if (next.origin === location.origin && pages.has(next.pathname.replace(/\.html$/, ''))) {
            handoff = event.signal;
        }
    });
    window.addEventListener('pagehide', () => {
        revokeSender();
        checking = null;
        fields();
        if (!handoff || handoff.aborted) dropStoredClick();
        departed = true;
        handoff = null;
        visit = null;
    });
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        departed = false;
        // A cached page can predate changes to consent or stages in this tab.
        const current = load(visitKey);
        checking = null;
        visit = current && pages.has(current.landing) ? resumeVisit(current) : null;
        fields();
    });

    async function attempt(form) {
        // This functional key is independent of tracking. The digest never
        // leaves this tab or appears in a URL, request, event or server log.
        if (window.cohiBenchmarkingEnabled !== true) return undefined;
        const values = ['source','name','email','phone','building_address','message'].map(key => form[key] || '');
        const bytes = new TextEncoder().encode(JSON.stringify(values));
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.');
        if (retry?.digest !== digest || !uuid.test(retry.id) || Date.now() - retry.time >= maxAge) {
            retry = {digest, time:Date.now(), id:crypto.randomUUID()};
            save(retryKey, retry);
        }
        return retry.id;
    }
    // A challenge failure alone is not an unanswered POST. Only check for
    // receipts of matching requests actually sent by this tab.
    function isPending(id) {
        return Boolean(id && retry?.id === id && retry.pending === true);
    }
    function setPending(id, pending) {
        if (!id || retry?.id !== id) return;
        retry.pending = pending;
        save(retryKey, retry);
    }
    // This function runs only in a scripts-only sandbox. It has no access
    // to the host document, marketing cookies or persistent linker storage.
    function destination() {
        if (window.origin !== 'null' || window === parent) return;
        // Opaque origins throw on cookie access. Report cookies as disabled
        // to the tag instead, without touching the parent or changing storage.
        Object.defineProperty(document,'cookie',{get:()=>'',set:()=>{}});
        const tag = 'AW-18612184606';
        window.dataLayer = [];
        window.gtag = function() { window.dataLayer.push(arguments); };
        window.gtag('consent','default',{ad_personalization:'denied',analytics_storage:'denied'});
        const script = document.createElement('script');
        script.referrerPolicy = 'no-referrer';
        script.src = 'https://www.googletagmanager.com/gtag/js?id=' + tag;
        script.onload = () => {
            const channel = new MessageChannel();
            channel.port1.onmessage = ({data}) => {
                channel.port1.close();
                if (Date.now() < data.start || Date.now() >= data.until) return;
                window.gtag('set',data.settings);
                window.gtag('js',new Date());
                window.gtag('config',tag,{send_page_view:false});
                window.gtag('event','conversion',{
                    send_to:tag+'/Gg7BCL2i18QdEJ7M_apF', transaction_id:data.id
                });
            };
            // Only the ready signal travels by window message. Both identifiers
            // travel on a private port bound to this specific document.
            parent.postMessage('cohi-ads-ready','*',[channel.port2]);
        };
        document.head.append(script);
    }
    function revokeSender() {
        const job = sender;
        if (!job) return;
        sender = null;
        if (job.ready) window.removeEventListener('message',job.ready);
        if (job.watch) clearInterval(job.watch);
        // Destroy the consumer and its pending timers, including destination
        // work it already took from the queue. Sent requests cannot be recalled.
        job.frame.remove();
    }
    function sendConversion(id, approved) {
        if (sender || window.gtag || window.dataLayer) return;
        const frame = document.createElement('iframe');
        if (!('sandbox' in frame) || !('srcdoc' in frame)) return;
        const clean = location.origin + here;
        const replaceURL = window.cohiReplaceMeasurementURL || history.replaceState.bind(history);
        replaceURL(history.state,'',clean);
        const job = sender = {frame};
        job.ready = event => {
            if (sender !== job || event.source !== frame.contentWindow || event.origin !== 'null' ||
                event.data !== 'cohi-ads-ready' || event.ports.length !== 1) return;
            window.removeEventListener('message',job.ready);
            if (!fields().landing_path || sender !== job || location.origin + location.pathname !== clean ||
                location.search) return revokeSender();
            const port = event.ports[0];
            port.postMessage({
                id, start:visit.time, until:visit.time + maxAge,
                settings:{
                    restricted_data_processing:true, allow_google_signals:false,
                    allow_ad_personalization_signals:false, allow_enhanced_conversions:false,
                    ads_data_redaction:true, send_page_view:false, url_passthrough:false,
                    page_location:clean + '?' + new URLSearchParams(approved),
                    page_referrer:location.origin+'/'
                }
            });
            port.close();
            job.ready = null;
        };
        window.addEventListener('message',job.ready);
        // Recheck even where cross-tab preference cookie events are unavailable.
        if (window.setInterval) job.watch = setInterval(() => {
            if (sender === job && (!permitted() || window.cohiAdsEnabled !== true)) withdraw();
        },1000);
        frame.hidden = true;
        frame.title = 'Ad measurement';
        frame.setAttribute('sandbox','allow-scripts');
        frame.referrerPolicy = 'no-referrer';
        // Static source only. No receipt, click, host URL or form data in HTML.
        frame.srcdoc = '<!doctype html><meta name="referrer" content="no-referrer"><script>(' +
            destination.toString() + ')()</script>';
        document.body.append(frame);
    }
    function complete(reply, sentClick) {
        const id = reply?.submission_id;
        if (reply?.received !== true || typeof id !== 'string' || !uuid.test(id) || completed.has(id)) return;
        completed.add(id);
        retry = null;
        save(retryKey,null);
        const info = fields();
        if (reply.ads_eligible !== true || !info.ad_click_id || !services.includes(here) ||
            JSON.stringify(info.ad_click_id) !== JSON.stringify(sentClick)) return;
        delete visit.click;
        delete visit.ads_basis;
        save(visitKey,visit);
        sendConversion(id,info.ad_click_id);
    }

    // Server-only allowlist keeps automatic browser URL and profile properties
    // out of these events. Never buffer for later replay.
    const outcomes = {
        lookup_started:['sent'], building_matched:['matched'], status_displayed:['current'], quote_opened:['ready'],
        lookup_outcome:['ambiguous','not_found','missing_data','not_listed','stale','limited','invalid','unavailable','timeout']
    };
    function stage(name,path,outcome) {
        try {
            if (!fields().landing_path || !Object.hasOwn(outcomes,name) || !outcomes[name].includes(outcome) ||
                !['address','direct','comparison','manual'].includes(path)) return;
            const posthog_distinct_id = getPostHogDistinctId();
            const posthog_session_id = getPostHogSessionId();
            if (!uuid.test(posthog_distinct_id) || !uuid.test(posthog_session_id)) return;
            const key = [name,page,path,outcome].join('.');
            if (visit.stages.includes(key)) return;
            visit.stages.push(key);
            save(visitKey,visit);
            const base = resolveAppOrigin();
            if (base !== 'https://app.cohi.energy' && !(base === location.origin && ['127.0.0.1','localhost'].includes(location.hostname))) return;
            fetch(base + '/api/website-interest/stage',{
                method:'POST', headers:{'Content-Type':'application/json'}, credentials:'omit',
                cache:'no-store', referrerPolicy:'no-referrer', redirect:'error', signal:AbortSignal.timeout(5000),
                body:JSON.stringify({posthog_session_id,posthog_distinct_id,stage:name,page,path,outcome,
                    device:innerWidth < 768 ? 'mobile' : 'desktop'})
            }).catch(()=>{});
        } catch { /* A measurement failure must not affect lookup or quote. */ }
    }
    window.cohiMeasurement = {fields,attempt,isPending,setPending,complete,stage};
})();
