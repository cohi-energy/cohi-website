// PostHog Analytics Tracking
// Provides cross-subdomain tracking between cohi.energy and app.cohi.energy.

// Save the native method before the SDK installs history-change pageviews.
// Temporary Ads linker URLs are not visitor navigation.
var cohiReplaceMeasurementURL = window.history?.replaceState?.bind(window.history);

// Load PostHog script asynchronously and queue the methods this static site uses.
!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey getNextSurveyStep identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);

// Only the production site loads PostHog. The free plan has a single project,
// so a local or preview build would otherwise write into production data; set
// POSTHOG_DEV_ENABLED = true in a local config.js to opt in.
var COHI_POSTHOG_HOSTS = ['cohi.energy', 'www.cohi.energy'];
var INTERNAL_ANALYTICS_COOKIE = 'internal_analytics_device_v1';
var cohiPostHogStarted = false;

function hasCookie(name) {
    return String(document.cookie || '')
        .split(';')
        .map(function (cookie) { return cookie.trim(); })
        .indexOf(name + '=1') !== -1;
}

function hasInternalAnalyticsCookie() {
    return hasCookie(INTERNAL_ANALYTICS_COOKIE);
}

// Shared, functional first-party cookie set by app.cohi.energy/privacy.
function cohiTrackingBlocked() {
    try {
        return hasCookie('cohi_tracking_opt_out') || cohiBrowserSendsPrivacySignal() ||
            (typeof navigator !== 'undefined' && navigator.cookieEnabled === false);
    } catch { return true; }
}

function cohiBrowserSendsPrivacySignal() {
    if (typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true) {
        return true;
    }
    var dnt = [
        typeof navigator !== 'undefined' ? navigator.doNotTrack : null,
        typeof window !== 'undefined' ? window.doNotTrack : null
    ];
    return dnt.indexOf('1') !== -1 || dnt.indexOf('yes') !== -1;
}

// PostHog rebuilds the first visit from its shared cookie on each host.
// The app's outgoing filter does not rewrite that cookie. Only public landing
// pages and plain campaign tags are safe to repeat here (docs/analytics/).
var COHI_LANDING_PATHS = [
    '/', '/index.html', '/benchmarking', '/benchmarking.html',
    '/ca-benchmarking', '/ca-benchmarking.html', '/benchmarking/',
    '/energy-benchmarking', '/energy-benchmarking.html',
    '/benchmarking/compare', '/benchmarking/compare.html',
    '/benchmarking/ab-802', '/benchmarking/ab-802.html',
    '/benchmarking/guide', '/benchmarking/guide.html',
    '/california-ab-802-benchmarking', '/california-ab-802-benchmarking.html'
];

function isPlainCampaignTag(name, value) {
    return /^utm_(source|medium|campaign|content|term)$/.test(name) &&
        typeof value === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(value);
}

function publicLandingUrl(value) {
    try {
        var url = new URL(value);
        if (url.protocol !== 'https:' || !COHI_POSTHOG_HOSTS.includes(url.host) ||
            !COHI_LANDING_PATHS.includes(url.pathname)) {
            return null;
        }
        var clean = new URL(url.pathname, url.origin);
        url.searchParams.forEach(function (tag, name) {
            if (isPlainCampaignTag(name, tag)) {
                clean.searchParams.append(name, tag);
            }
        });
        return clean.href;
    } catch {
        return null;
    }
}

// The SDK also expands the original URL into individual $initial_* fields.
// Keep the same campaign values in both forms, even if the URL was omitted.
function safeInitialValue(name, value) {
    if (typeof value !== 'string') return null;
    if (name === 'current_url') return publicLandingUrl(value);
    if (name === 'pathname') return COHI_LANDING_PATHS.includes(value) ? value : null;
    if ((name === 'referrer' || name === 'referring_domain') && value === '$direct') return value;
    if (name === 'host' || name === 'referring_domain') {
        return /^[a-z0-9.-]+$/i.test(value) ? value : null;
    }
    return isPlainCampaignTag(name, value) ? value : null;
}

function scrubInitialProperties(properties) {
    if (!properties) return;
    Object.keys(properties).forEach(function (key) {
        if (!key.startsWith('$initial_')) return;
        var safe = safeInitialValue(key.slice('$initial_'.length), properties[key]);
        if (safe === null) delete properties[key];
        else properties[key] = safe;
    });
}

// The website ships separately. Keep this policy aligned with the app's
// analytics/posthog.ts. Formats and limits are in docs/analytics/link-tagging.md.
var CLICK_TOKEN = /^(?![_-]+$)[A-Za-z0-9_-]{16,256}$/;
var CLICK_UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
var AD_CLICK_IDS = {
    gclid: CLICK_TOKEN, dclid: CLICK_TOKEN, gbraid: CLICK_TOKEN, wbraid: CLICK_TOKEN,
    fbclid: CLICK_TOKEN, ttclid: CLICK_TOKEN, epik: CLICK_TOKEN, qclid: CLICK_TOKEN,
    twclid: /^[A-Za-z0-9]{5,32}$/,
    msclkid: /^[a-f0-9]{32}$/i,
    li_fat_id: CLICK_UUID, sccid: CLICK_UUID,
    rdt_cid: /^[0-9]{13}\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
};
var landingPageSeen = false;

// The SDK masks the ID before before_send. Read only the landing query,
// never a referrer, cookie, nested return URL or later history navigation.
function landingClickIds(event) {
    var initial = {};
    if (event.event !== '$pageview' || landingPageSeen) return initial;
    landingPageSeen = true;
    var query = new URLSearchParams(location.search);
    Object.keys(AD_CLICK_IDS).forEach(function (name) {
        if (!event.properties || event.properties[name] !== '<masked>') return;
        var values = query.getAll(name);
        if (name === 'sccid') values = values.concat(query.getAll('ScCid'), query.getAll('SsCid'));
        if (values.length !== 1 || !AD_CLICK_IDS[name].test(values[0])) return;
        event.properties[name] = values[0];
        var key = '$initial_' + name;
        if (event.$set_once && event.$set_once[key] === '<masked>') initial[key] = values[0];
    });
    return initial;
}

// A paid click belongs only in the dedicated eligible request field.
function scrubBenchmarkingProperties(properties) {
    if (!properties) return;
    for (const key of Object.keys(properties)) {
        const name = key.replace(/^\$initial_/, '').replace(/^\$/, '');
        if (Object.hasOwn(AD_CLICK_IDS, name.toLowerCase())) {
            delete properties[key];
        } else if (name === 'current_url' || name === 'referrer') {
            if (properties[key] === '$direct') continue;
            try {
                const url = new URL(properties[key]);
                if (url.protocol !== 'https:' || url.username || url.password) throw Error();
                if (name === 'referrer') properties[key] = url.origin + '/';
                else if (COHI_POSTHOG_HOSTS.includes(url.host) && COHI_LANDING_PATHS.includes(url.pathname)) {
                    properties[key] = url.origin + url.pathname;
                } else delete properties[key];
            } catch { delete properties[key]; }
        }
    }
}

function scrubInitialVisit(event) {
    if (cohiTrackingBlocked()) return null;
    if (!event) return event;
    var benchmarking = /benchmarking/.test(location.pathname);
    var initial = benchmarking ? {} : landingClickIds(event);
    var properties = event.properties;
    [properties, event.$set, event.$set_once, properties && properties.$set, properties && properties.$set_once]
        .forEach(function (bag) {
            scrubInitialProperties(bag);
            if (benchmarking) scrubBenchmarkingProperties(bag);
        });
    if (event.$set_once) Object.assign(event.$set_once, initial);
    return event;
}

(function initPostHog() {
    var configured = typeof POSTHOG_API_KEY !== 'undefined' && POSTHOG_API_KEY && POSTHOG_API_KEY !== 'phc_xxxxx';
    var devEnabled = typeof POSTHOG_DEV_ENABLED !== 'undefined' && POSTHOG_DEV_ENABLED === true;
    if (!configured || (COHI_POSTHOG_HOSTS.indexOf(location.hostname) === -1 && !devEnabled)) {
        return;
    }
    if (cohiTrackingBlocked()) {
        return;
    }
    var host = typeof POSTHOG_HOST !== 'undefined' ? POSTHOG_HOST : 'https://us.i.posthog.com';

    posthog.init(POSTHOG_API_KEY, {
        api_host: host,
        defaults: '2026-01-30',

        cross_subdomain_cookie: true,
        capture_pageview: 'history_change',
        capture_pageleave: 'if_capture_pageview',
        autocapture: false,
        // Where visitors click, move the pointer and how far they scroll, for page design.
        capture_heatmaps: true,
        respect_dnt: true,
        persistence: 'localStorage+cookie',
        person_profiles: 'always',
        before_send: scrubInitialVisit,
        mask_personal_data_properties: true,
        custom_personal_data_properties: ['email'],
        mask_all_text: true,
        mask_all_element_attributes: true,
        disable_session_recording: true,
        session_recording: { maskAllInputs: true, maskTextSelector: '*' },
        // A browser the app identified keeps that person's id here (the shared
        // cookie): one person per browser, so the visit links to them.
        loaded: function (ph) {
            ph.register({
                environment: COHI_POSTHOG_HOSTS.indexOf(location.hostname) === -1 ? 'development' : 'production'
            });
            // Set by the app's /internal/analytics/mark on .cohi.energy; once
            // /unmark has cleared it, the marker this site stored goes too.
            if (hasInternalAnalyticsCookie()) {
                ph.register({
                    is_internal_traffic: true,
                    internal_source: 'marked_device',
                    internal_marker_version: 1
                });
            } else {
                ph.unregister('is_internal_traffic');
                ph.unregister('internal_source');
                ph.unregister('internal_marker_version');
            }
            // Let the loader replace its queue with the initialized SDK first.
            Promise.resolve().then(() => window.dispatchEvent?.(new Event('cohi-analytics-ready')));
        }
    });
    cohiPostHogStarted = true;
    function stopIfExcluded() {
        if (!cohiPostHogStarted || !cohiTrackingBlocked()) return;
        cohiPostHogStarted = false;
        window.dispatchEvent?.(new Event('cohi-consent-change'));
        try { posthog.opt_out_capturing?.(); } catch { /* The filter still blocks sends. */ }
    }
    window.addEventListener?.('focus',stopIfExcluded);
    window.addEventListener?.('pageshow',stopIfExcluded);
    document.addEventListener?.('visibilitychange',stopIfExcluded);
    window.cookieStore?.addEventListener('change',stopIfExcluded);
})();

// False when PostHog is not running here (Do Not Track or GPC among the
// reasons) or the visitor opted out: then no analytics call leaves the page.
function cohiAnalyticsAllowed() {
    if (!cohiPostHogStarted || cohiTrackingBlocked()) {
        return false;
    }
    try {
        // The loader stub returns undefined until it reads the saved opt-out.
        return posthog.has_opted_out_capturing?.() === false;
    } catch {
        return false;
    }
}

var EMAIL_VALUE_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

function getPostHogDistinctId() {
    try {
        var distinctId = posthog && posthog.get_distinct_id ? posthog.get_distinct_id() : null;
        if (typeof distinctId !== 'string' || EMAIL_VALUE_RE.test(distinctId)) {
            return null;
        }
        return distinctId;
    } catch {
        return null;
    }
}

function getPostHogSessionId() {
    try {
        var sessionId = posthog && posthog.get_session_id ? posthog.get_session_id() : null;
        if (typeof sessionId !== 'string' || EMAIL_VALUE_RE.test(sessionId)) {
            return null;
        }
        return sessionId;
    } catch {
        return null;
    }
}

// Track CTA click events (for when app.cohi.energy links are added)
function trackCTAClick(destination, ctaLocation) {
    if (typeof posthog !== 'undefined' && posthog.capture) {
        try {
            posthog.capture('cta_clicked', {
                destination: destination || 'app.cohi.energy',
                cta_location: ctaLocation || 'unknown'
            });
        } catch (err) {
            console.warn('PostHog CTA tracking error:', err);
        }
    }
}
