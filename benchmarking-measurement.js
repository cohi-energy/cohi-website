// Switches have no production defaults. Turn these on only after verifying
// the API release. Ads additionally require a current, affirmative decision.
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
    if (!page) return;

    const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const visitKey = 'cohi.benchmarking.visit';
    const retryKey = 'cohi.benchmarking.retry.' + page;
    const maxAge = 30 * 60 * 1000;
    const tags = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
    const clickNames = ['gclid', 'gbraid', 'wbraid'];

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
                !cohiBrowserSendsPrivacySignal() && !hasInternalAnalyticsCookie() &&
                posthog.has_opted_out_capturing?.() === false;
        } catch { return false; }
    }
    function adsPermitted() {
        return permitted() && window.cohiAdsEnabled === true && window.cohiAdsConsent === true;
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
            return previous;
        }
        return {time: Date.now(), landing: here, utm: cleanTags(data),
            click: adsPermitted() ? click(data) : undefined, stages: []};
    }

    function waitingForSdk() {
        try {
            return window.cohiBenchmarkingEnabled === true && !cohiBrowserSendsPrivacySignal() &&
                !hasInternalAnalyticsCookie() && posthog.has_opted_out_capturing?.() === undefined;
        } catch { return false; }
    }
    // Until the SDK is ready, leave prior state untouched and emit nothing.
    let visit = waitingForSdk() ? undefined : initialVisit();
    let retry = load(retryKey);
    const completed = new Set();
    function fields() {
        if (visit === undefined && waitingForSdk()) return {};
        if (!permitted() || !visit || Date.now() - visit.time >= maxAge || Date.now() < visit.time) {
            visit = null;
            save(visitKey, null);
            return {};
        }
        if (!adsPermitted()) delete visit.click;
        const utm = cleanTags(new URLSearchParams(visit.utm));
        const approved = visit.click && click(new URLSearchParams(visit.click));
        save(visitKey, visit);
        return {landing_path:visit.landing, utm, ...(approved ? {ads_consent:true, ad_click_id:approved} : {})};
    }
    if (visit === undefined) {
        window.addEventListener('cohi-analytics-ready', () => {
            if (visit !== undefined) return;
            visit = initialVisit();
            fields();
        }, {once:true});
    } else {
        fields();
    }
    window.addEventListener('cohi-consent-change', fields);
    window.addEventListener('pagehide', fields);
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        // A cached page can predate changes to consent or stages in this tab.
        const current = load(visitKey);
        visit = current && pages.has(current.landing) ? current : null;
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
    function complete(reply) {
        const id = reply?.submission_id;
        if (reply?.received !== true || typeof id !== 'string' || !uuid.test(id) || completed.has(id)) return;
        completed.add(id);
        retry = null;
        save(retryKey,null);
        const info = fields();
        if (reply.ads_eligible !== true || !info.ad_click_id || !adsPermitted() ||
            info.utm.utm_source !== 'google' || info.utm.utm_medium !== 'cpc' ||
            info.utm.utm_campaign !== 'sf_ebo_jan_2027' || typeof window.gtag !== 'function') return;
        delete visit.click;
        save(visitKey,visit);
        window.gtag('event','conversion',{
            send_to:'AW-18612184606/Gg7BCL2i18QdEJ7M_apF', transaction_id:id
        });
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
