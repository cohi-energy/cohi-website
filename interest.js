// Public form analytics only. No contact creation or profile writes.
// The server also checks the policy version and account preferences.
document.addEventListener('DOMContentLoaded', () => {
    'use strict';
    const policy = 'website-entry-2026-12';
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    const sent = new Set();
    const pending = new Set();
    let endpoint;

    function visit() {
        try {
            if (hasInternalAnalyticsCookie() || !cohiAnalyticsAllowed() || posthog.has_opted_out_capturing?.() !== false) return '';
            const session = getPostHogSessionId();
            const visitor = getPostHogDistinctId();
            return uuid.test(session) && uuid.test(visitor) ? session + ':' + visitor : '';
        } catch {
            return '';
        }
    }

    // Only extract a standalone street line. Discard units, city, postal code
    // and all free text. A parcel number or an unfinished street isn't an address.
    const street = /^([1-9][0-9]{0,5}[a-z]?(?:[-/][0-9]{1,6})?(?: 1\/2)? (?:[\p{L}\d.'’-]+ ){1,8}(?:street|st|avenue|ave|av|road|rd|drive|dr|court|ct|boulevard|blvd|lane|ln|way|terrace|ter|place|pl|circle|cir|parkway|pkwy|highway|hwy|plaza|plz|alley|aly|square|sq|trail|trl|walk|loop|row|path|broadway))\.?(?:,? (?:apt\.? |unit |suite |ste\.? |#)[\w-]+)?(?:, [\p{L}.' -]+(?:, [a-z]{2}(?: \d{5}(?:-\d{4})?)?)?(?:, USA)?)?$/iu;
    function address(line) {
        if (line.length > 500) return '';
        const match = street.exec(line.trim().replace(/[ \t]+/g, ' '));
        return match ? match[1] : '';
    }

    async function send(scope, source, field, value) {
        if (!scope || !value || scope !== visit()) return;
        const token = [scope, source, field, value.toLowerCase()].join('|');
        if (sent.has(token)) return;
        sent.add(token);
        const [posthog_session_id, posthog_distinct_id] = scope.split(':');
        const controller = new AbortController();
        pending.add(controller);
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
            await fetch(endpoint, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
                signal: controller.signal,
                body: JSON.stringify({policy, posthog_session_id, posthog_distinct_id, source, [field]:value}),
            });
        } catch {
            // Best effort only. Never persist, log or queue a draft for retry.
        } finally {
            clearTimeout(timer);
            pending.delete(controller);
        }
    }

    function watch(input, source) {
        if (!input) return;
        let scope = '';
        let timer;
        const blocked = () => !scope || scope !== visit() ||
            input.form?.querySelector('#reference_code, #company_website')?.value;

        function capture() {
            if (blocked()) return;
            const value = input.value.trim();
            if (input.type === 'email') {
                if (value.length <= 254 && input.validity.valid && !value.includes('..') &&
                    !value.startsWith('.') && !value.includes('.@') && /\.[a-z]{2,}$/i.test(value)) {
                    send(scope, source, 'email', value);
                }
            } else {
                for (const line of value.split(/\r?\n/)) {
                    const streetLine = address(line);
                    if (streetLine) send(scope, source, 'building_address', streetLine);
                }
            }
        }
        function clear() {
            clearTimeout(timer);
            scope = '';
        }
        function edit(event) {
            clear();
            if (!event.isTrusted || event.isComposing) return;
            scope = visit();
            if (scope) timer = setTimeout(capture, 600);
        }
        input.addEventListener('input', edit);
        // A blur can fire "change" for text typed before the SDK knew
        // this browser's preference. Never treat a blur as a new entry.
        input.form.addEventListener('reset', clear);
        window.addEventListener('pagehide', clear);
        window.addEventListener('cohi-consent-change', clear);
        if (input.id !== 'building_address' && !source.endsWith('_lookup')) return;
        input.addEventListener('cohi-address-resolved', event => {
            if (blocked() || !/^[1-9]\d*[a-z]?\s+[a-z0-9]/i.test(input.value.trim())) return;
            if (!address(input.value) && typeof event.detail === 'string') {
                send(scope, source, 'building_address', address(event.detail));
            }
        });
        // Autocomplete can set .value directly. Read the choice after the
        // listbox commits it, never the typed prefix or the whole option.
        input.form.addEventListener('click', event => {
            const list = input.getAttribute('aria-controls');
            if (list && event.composedPath().some(node => node.id === list)) edit(event);
        });
        input.form.addEventListener('keydown', event => {
            if (event.target === input && event.key === 'Enter' && event.defaultPrevented) edit(event);
        });
    }

    async function start() {
        // No tracking until the SDK has loaded its saved opt-out state.
        if (posthog.has_opted_out_capturing?.() === undefined) {
            window.addEventListener('cohi-analytics-ready', init, {once:true});
            return;
        }
        if (!visit()) return;
        const origin = resolveAppOrigin();
        const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
        if (origin !== 'https://app.cohi.energy' && !(local && origin === location.origin)) return;
        endpoint = origin + '/api/website-interest';
        const response = await fetch(endpoint + '/policy', {
            cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok || (await response.json()).policy !== policy || !visit()) return;
        const lookup = document.querySelector('#sf-address, #eg-address');
        const contact = document.getElementById('contact-form');
        if (lookup) watch(lookup, lookup.id === 'sf-address' ? 'sf_lookup' : 'energy_lookup');
        if (contact) {
            const source = contact.classList.contains('sf-form') ? (lookup ? 'sf_quote' : 'ca_quote') : 'contact';
            watch(contact.querySelector('#email'), source);
            watch(contact.querySelector('#building_address'), source);
        }
        function stop() {
            sent.clear();
            for (const controller of pending) controller.abort();
            pending.clear();
        }
        window.addEventListener('pagehide', stop);
        window.addEventListener('cohi-consent-change', stop);
    }

    function init() {
        start().catch(() => { /* Unavailable analytics never block a lookup or contact. */ });
    }
    init();
});
