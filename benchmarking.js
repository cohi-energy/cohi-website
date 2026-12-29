// All three pages use the homepage's navigation.js and script.js, including
// its accessible menu, validation, contact POST and conversion handling.
(() => {
    'use strict';

    const find = selector => document.querySelector(selector);
    const header = find('.site-header');
    function syncHeader() {
        header.classList.toggle('is-solid', window.scrollY >= header.offsetHeight);
    }
    new ResizeObserver(() => {
        document.documentElement.style.setProperty('--header-height', header.offsetHeight + 'px');
        syncHeader();
    }).observe(header);
    window.addEventListener('scroll', syncHeader, { passive: true });
    window.addEventListener('pageshow', syncHeader);
    syncHeader();

    const art = find('.sf-visual');
    if (art) {
        // Both boundaries are midnight in San Francisco (Pacific Standard Time).
        const start = Date.parse('2026-12-01T00:00:00-08:00');
        const end = Date.parse('2027-01-01T00:00:00-08:00');
        let timer;
        function season() {
            clearTimeout(timer);
            const now = Date.now();
            art.classList.toggle('is-winter', now >= start && now < end);
            if (now < end) timer = setTimeout(season, Math.min((now < start ? start : end) - now, 86400000));
        }
        window.addEventListener('pageshow', season);
        document.addEventListener('visibilitychange', season);
        season();
    }

    function connectSuggestions(input, purpose) {
        const list = document.getElementById(input.getAttribute('aria-controls'));
        if (!list) return () => {};
        const announcement = document.createElement('div');
        announcement.className = 'visually-hidden';
        announcement.setAttribute('role', 'status');
        list.after(announcement);
        let timer, pending;
        let active = -1;
        function close() {
            clearTimeout(timer);
            pending?.abort();
            pending = null;
            active = -1;
            list.hidden = true;
            list.replaceChildren();
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
            announcement.textContent = '';
        }
        function choose(option) {
            input.value = option.textContent;
            close();
            input.focus({ preventScroll: true });
        }
        async function suggest(address) {
            const request = new AbortController();
            pending = request;
            const timeout = setTimeout(() => request.abort(), 5000);
            try {
                const response = await fetch(resolveAppOrigin() + '/api/benchmarking/suggest', {
                    method: 'POST',
                    signal: request.signal,
                    cache: 'no-store',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ address, purpose }),
                });
                if (!response.ok) return;
                const { addresses } = await response.json();
                if (pending !== request || input.value.trim() !== address || document.activeElement !== input) return;
                if (!Array.isArray(addresses)) return;
                for (const value of addresses.slice(0, 5)) {
                    if (typeof value !== 'string' || !value || value.length > input.maxLength) continue;
                    const option = document.createElement('li');
                    option.id = list.id + '-' + list.childElementCount;
                    option.setAttribute('role', 'option');
                    option.setAttribute('aria-selected', 'false');
                    option.textContent = value;
                    option.addEventListener('mousedown', event => event.preventDefault());
                    option.addEventListener('click', () => choose(option));
                    list.append(option);
                }
                if (!list.childElementCount) return;
                list.hidden = false;
                input.setAttribute('aria-expanded', 'true');
                announcement.textContent = 'Address suggestions available. Use the arrow keys to select.';
            } catch {
                // Suggestions are optional. The visitor can always submit a typed address.
            } finally {
                clearTimeout(timeout);
                if (pending === request) pending = null;
            }
        }
        input.addEventListener('input', event => {
            close();
            const address = input.value.trim();
            if (!event.isComposing && /^[1-9]\d*[a-z½]?\s+[a-z0-9]/i.test(address)) {
                timer = setTimeout(() => suggest(address), 250);
            }
        });
        input.addEventListener('keydown', event => {
            if (event.isComposing) return;
            if (event.key === 'Escape') return close();
            if (list.hidden) return;
            if (event.key === 'Enter' && active >= 0) {
                event.preventDefault();
                return choose(list.children[active]);
            }
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const count = list.childElementCount;
            const down = event.key === 'ArrowDown';
            active = active === -1 ? (down ? 0 : count - 1) : (active + (down ? 1 : -1) + count) % count;
            for (const option of list.children) {
                option.setAttribute('aria-selected', String(option === list.children[active]));
            }
            const option = list.children[active];
            input.setAttribute('aria-activedescendant', option.id);
            option.scrollIntoView({ block: 'nearest' });
        });
        input.addEventListener('blur', close);
        window.addEventListener('pagehide', close);
        return close;
    }

    // A previous answer must never be attached to an edited building. Abort
    // and check identity too, since a pending response can win an abort race.
    function connectSearch(form, input, endpoint, clear, progress, display) {
        const button = form.querySelector('button[type="submit"]');
        let current;
        function invalidate() {
            current?.abort();
            current = null;
            button.disabled = false;
            clear();
        }
        input.addEventListener('input', invalidate);
        const closeSuggestions = connectSuggestions(input, endpoint);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (button.disabled) return;
            closeSuggestions();
            invalidate();
            const address = input.value.trim();
            if (!address) {
                input.focus();
                progress('Enter a building address.');
                return;
            }
            const request = new AbortController();
            current = request;
            button.disabled = true;
            progress('Checking SF Environment records…');
            const timeout = setTimeout(() => request.abort(), 15000);
            let data;
            try {
                const response = await fetch(resolveAppOrigin() + '/api/benchmarking/' + endpoint, {
                    method: 'POST',
                    signal: request.signal,
                    cache: 'no-store',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ address }),
                });
                if (response.ok) data = await response.json();
                else if (response.status === 429) data = { outcome: 'limited' };
                else if (response.status === 422) data = { outcome: 'invalid' };
            } catch {
                // A timeout is an outage, never an empty result.
            } finally {
                clearTimeout(timeout);
            }
            if (current !== request) return;
            current = null;
            button.disabled = false;
            progress('');
            if (input.value.trim() === address) display(data || { outcome: 'unavailable' }, address);
        });
        form.hidden = false;
        return () => {
            closeSuggestions();
            invalidate();
        };
    }

    // One-use, same-tab handoff. Never put a parcel, address or form field in
    // an anchor, URL, analytics event or persistent local storage.
    function save(key, data) {
        try {
            sessionStorage.setItem(key, JSON.stringify({ expires: Date.now() + 1800000, data }));
        } catch { /* Private browsing can disable storage. Links still work. */ }
    }
    function take(key) {
        try {
            const value = sessionStorage.getItem(key);
            sessionStorage.removeItem(key);
            const entry = JSON.parse(value);
            if (entry && entry.expires > Date.now()) return entry.data;
        } catch { /* Ignore missing or malformed drafts. */ }
        return null;
    }
    const handoff = 'cohi.comparison';
    if (find('.sf-guide')) {
        window.cohiComparison = {
            connectSearch,
            transfer: address => save(handoff, { address }),
        };
        return;
    }

    const form = find('#contact-form');
    const send = find('.sf-send');
    const receipt = find('#form-message');
    const search = find('.sf-search');
    const panel = find('.sf-message');
    const result = find('.sf-result');
    const request = find('.sf-request');
    const service = find('.sf-select');
    const details = find('.sf-extra');
    const message = find('#message');
    const primary = find('#building_address');
    const notes = find('.sf-notes');
    const draftKey = 'cohi.draft.' + form.dataset.contactSource;
    const draft = take(draftKey);
    // A cached Back resumes this live form without running initialization.
    // Consume its obsolete comparison snapshot without changing the fields.
    window.addEventListener('pageshow', event => {
        if (event.persisted) take(draftKey);
    });
    const fromGuide = search && take(handoff);
    // Keep lookup context separate from editable text across comparison trips.
    // The same prefill check applies before and after restoring the draft.
    let building = draft?.building;
    let opener;
    let cancelSearch;
    let selected = draft?.service || 0;
    if (draft) {
        for (const id of ['name', 'email', 'phone', 'message', 'building_address']) find('#' + id).value = draft[id] || '';
        notes.value = draft.notes || '';
    }
    if (!message.value.trim() && fromGuide?.address) message.value = fromGuide.address;

    // Mirror the street spellings in pge.territory_addresses.canonicalize_address
    // for SF quote context only. The API verifies the complete edited address.
    const directions = {
        NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W',
        NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW',
    };
    const suffixes = {
        STREET: 'ST', AVENUE: 'AVE', BOULEVARD: 'BLVD', ROAD: 'RD', DRIVE: 'DR',
        LANE: 'LN', COURT: 'CT', CIRCLE: 'CIR', PLACE: 'PL', TERRACE: 'TER',
        PARKWAY: 'PKWY', HIGHWAY: 'HWY', TRAIL: 'TRL', SQUARE: 'SQ', EXPRESSWAY: 'EXPY',
    };
    const directionCodes = new Set(Object.values(directions));
    const suffixCodes = new Set(Object.values(suffixes));
    const isDirection = word => directionCodes.has(directions[word] || word);
    const isSuffix = word => suffixCodes.has(suffixes[word] || word);

    function streetKey(words) {
        // A direction can be the name itself, as in "100 West St".
        const first = /^\d+\/\d+$/.test(words[1]) ? 2 : 1;
        const last = words.length - 1;
        const trailing = last >= first + 2 && isDirection(words[last]) && isSuffix(words[last - 1]);
        const suffix = trailing ? last - 1 : last;
        if (suffix > first && isSuffix(words[suffix])) {
            words[suffix] = suffixes[words[suffix]] || words[suffix];
            if (trailing) words[last] = directions[words[last]] || words[last];
            if (words.slice(first + 1, suffix).some(word => !isDirection(word))) {
                words[first] = directions[words[first]] || words[first];
            }
        }
        return words.join(' ');
    }

    function selectedRecord() {
        if (!building?.prefill) return null;
        const format = value => value.toUpperCase().replace(/½/g, ' 1/2').normalize('NFKC')
            .replace(/⁄/g, '/').replace(/’/g, "'").replace(/\./g, '').trim().split(/[,\s]+/);
        const street = format(building.address);
        const edited = format(primary.value);
        if (streetKey(edited.slice(0, street.length)) !== streetKey(street)) return null;
        const suffix = edited.slice(street.length).join(' ');
        // Strip secondary tokens only after the full selected street. Keep the
        // locality itself intact, including when a floor and suite occur together.
        const locality = suffix
            .replace(/(?:^| )(?:FL [0-9]{1,3}|[0-9]+(?:ST|ND|RD|TH) (?:FL|FLOOR))(?= |$)/g, '')
            .replace(/(?:^| )(?:(?:APT|APARTMENT|SUITE|STE|UNIT|ROOM|RM|FLOOR|BLDG|BUILDING|SPC|SPACE|LOT) #?|#) *[A-Z0-9-]+(?= |$)/g, '')
            .trim();
        return /^SAN FRANCISCO (?:CA|CALIFORNIA)(?: [0-9]{5}(?:-[0-9]{4})?)?(?: USA)?$/.test(locality)
            ? building : null;
    }

    // Only an explicit portfolio switch turns the selection into editable
    // list text. Two lots can share the same street address.
    function portfolioText() {
        const text = message.value.trim();
        const record = selectedRecord();
        if (!building.prefill) {
            return ['Original lookup: ' + building.address, text].filter(Boolean).join('\n');
        }
        const address = record?.address || primary.value.trim();
        if (!address) return text;
        const apn = record?.apn;
        const lines = text ? text.split(/\r?\n/) : [];
        let bare = -1;
        for (const [index, line] of lines.entries()) {
            const [street, parcel] = line.trim().split(/ · APN /i);
            if (apn && parcel) {
                if (parcel.toUpperCase() === apn.toUpperCase()) return text;
            } else if (street.toLowerCase() === address.toLowerCase()) {
                if (!apn) return text;
                bare = index;
            }
        }
        const identity = apn ? address + ' · APN ' + apn : address;
        if (bare < 0) lines.unshift(identity);
        else lines[bare] = identity;
        return lines.join('\n');
    }

    // Preserve a draft during an intentional trip to the comparison page.
    find('.sf-comparison').addEventListener('click', event => {
        if (send.disabled) return event.preventDefault();
        const typed = [find('#name'), find('#email'), find('#phone'), primary, message, notes].some(field => field.value.trim());
        const openBuildingQuote = building && !form.hidden && !receipt.classList.contains('success');
        if (typed || openBuildingQuote) save(draftKey, {
            name: find('#name').value, email: find('#email').value, phone: find('#phone').value,
            building_address: primary.value, building, message: message.value, notes: notes.value, service: service.selectedIndex,
        });
    });
    function setService(index) {
        service.selectedIndex = index;
        selected = service.selectedIndex;
        find('.sf-kind').textContent = service.value;
        find('.sf-title').textContent = service.value === 'Check my building' || service.value === 'Check state coverage'
            ? 'Where should we send our findings?' : 'Where should we send your quote?';
        service.hidden = true;
        find('.sf-switch').setAttribute('aria-expanded', 'false');
    }

    function clearReceipt() {
        receipt.textContent = '';
        receipt.className = 'form-message';
    }
    function openQuote(index, trigger) {
        if (send.disabled) return;
        const portfolio = index === service.length - 1;
        if (portfolio && building) message.value = portfolioText();
        if (search && (!building || portfolio)) cancelSearch();
        clearReceipt();
        if (trigger) opener = trigger;
        panel.hidden = form.hidden = false;
        find('.sf-list').hidden = Boolean(building) && !message.value.trim();
        setService(index);
        request?.setAttribute('aria-expanded', 'true');
        const field = primary.value ? find('#name') : primary;
        field.focus({ preventScroll: true });
        (building && panel.offsetHeight < innerHeight - header.offsetHeight - 15 ? panel : form)
            .scrollIntoView({ block: 'start' });
    }

    find('.sf-close').addEventListener('click', () => {
        form.hidden = true;
        panel.hidden = !building || result.hidden;
        request?.setAttribute('aria-expanded', 'false');
        const focusTarget = opener?.getClientRects().length ? opener : find('.nav-cta');
        focusTarget.focus();
        if (location.hash === '#benchmarking-contact') history.replaceState(null, '', location.pathname + location.search);
    });
    find('.sf-switch').addEventListener('click', event => {
        service.hidden = !service.hidden;
        event.currentTarget.setAttribute('aria-expanded', String(!service.hidden));
        if (!service.hidden) service.focus();
    });
    service.addEventListener('change', () => {
        if (building && service.selectedIndex === service.length - 1) return openQuote(service.selectedIndex);
        clearReceipt();
        setService(service.selectedIndex);
        find('.sf-switch').focus();
    });
    // The shared sender sets disabled after validation and clears it in finally.
    // Keep the same building and draft until its response is accounted for.
    const controls = [...panel.querySelectorAll('input, textarea, select, button:not(.sf-send)'),
        ...(search ? search.elements : [])];
    new MutationObserver(() => {
        for (const control of controls) control.disabled = send.disabled;
        form.setAttribute('aria-busy', String(send.disabled));
    }).observe(send, { attributes: true, attributeFilter: ['disabled'] });

    form.addEventListener('submit', event => {
        if (send.disabled) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
        if (find('#phone').value) details.open = true;
    }, true);
    // script.js registers first and cancels native submission synchronously.
    // If it fails to load, keep personal details on the page and offer email.
    form.addEventListener('submit', event => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        receipt.className = 'form-message error';
        receipt.textContent = 'This form is unavailable. Please email contact@cohi.energy.';
    });
    // script.js builds FormData before validation. Keep the editable list
    // separate from the message sent to Cohi, including on failed attempts.
    form.addEventListener('formdata', event => {
        const description = message.value.trim();
        if (!building && !description) return; // Direct and portfolio requests require details.
        const address = primary.value.trim();
        const lines = [service.value + ' requested for ' + address + '.'];
        if (description) lines.push(description);
        const record = selectedRecord();
        if (record?.apn) lines.push('APN ' + record.apn);
        if (record?.alias) lines.push('Entered address: ' + record.alias);
        if (record?.status) lines.push('City record only: ' + record.year + ' · ' + record.status);
        if (building && !building.prefill) lines.push('Original lookup: ' + building.address);
        if (fromGuide) lines.push('Referred from the SF energy comparison.');
        if (notes.value.trim()) lines.push(notes.value.trim());
        event.formData.set('message', lines.join('\n'));
    });
    form.addEventListener('reset', () => {
        take(draftKey);
        details.open = false;
        queueMicrotask(() => setService(building?.action || 0));
    });

    if (search) {
        const input = find('#sf-address');
        const warning = find('#sf-warning');
        const statuses = {
            'Complied': [3, 'Plan the next filing', 'The city shows this year as complete. We can help with the next filing.'],
            'Exempt': [null, '', 'The city shows an exemption for this reporting year. State coverage depends on separate rules.'],
            'Upcoming': [3, 'Plan the next filing', 'This requirement is upcoming. We can prepare the next report.'],
            'Violation - Did Not Report': [0, 'Request a filing quote', 'The city has no report on file. We can handle the filing and any corrections.'],
            'Violation - Insufficient Data': [4, 'Get help correcting my filing', 'The city needs more information. We can check the report and submit corrections.'],
        };
        const limits = {
            not_found: 'We couldn’t match this address or APN. Check the address on your notice or ask us to check.',
            ambiguous: 'Several buildings may match. Try the APN or ask us to check the record.',
            stale: 'The available city record is out of date. We can verify the filing with the city.',
            missing_data: 'We found the building but couldn’t confirm a current filing status.',
            limited: 'Too many checks. Wait a minute and try again.',
            invalid: 'Check your address or parcel number and try again.',
            unavailable: 'The city lookup is temporarily unavailable. We can check the record for you.',
        };
        function clear() {
            clearReceipt();
            building = null;
            selected = 0;
            panel.hidden = result.hidden = form.hidden = true;
            if (warning.parentNode !== search) search.append(warning);
            search.hidden = false;
            find('.sf-progress').textContent = '';
            request.setAttribute('aria-expanded', 'false');
        }
        function show(data, query) {
            const confirmed = data.outcome === 'matched' && data.address && data.year && Object.hasOwn(statuses, data.status);
            const unlisted = data.outcome === 'not_listed' && data.address && Number.isInteger(data.year) && data.source_date;
            const explanation = unlisted
                ? 'We matched this SF address but found no ' + data.year + ' EBO record for it. You may not need to benchmark under SF rules. This does not confirm an exemption.'
                : limits[data.outcome] || limits.unavailable;
            const [action, label, text] = confirmed ? statuses[data.status] :
                [5, 'Ask Cohi to check', explanation];
            const official = confirmed || data.outcome === 'missing_data';
            const address = (official || unlisted) && data.address || query;
            const normalize = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
            const alias = official && ![address, data.apn || ''].some(value => normalize(query) === normalize(value)) ? query : '';
            // Only a returned SF record supplies a street. A query might be
            // a parcel number. Never copy the last result into a new quote.
            primary.value = (official || unlisted) && data.address ? data.address + ', San Francisco, CA' : '';
            building = { address, prefill: primary.value, action, alias, confirmed, apn: official && data.apn,
                year: data.year, status: confirmed ? data.status : null };
            selected = action ?? 0;
            search.hidden = true;
            result.hidden = panel.hidden = false;
            find('.sf-building').textContent = address;
            find('.sf-alias').textContent = alias ? 'You entered ' + alias + '. SF Environment lists this parcel under the address above.' : '';
            find('.sf-meta').textContent = [
                building.apn && 'APN ' + building.apn, official && 'SF Environment',
                unlisted && data.year && data.year + ' EBO directory',
                data.source_date && 'Updated ' + data.source_date,
            ].filter(Boolean).join(' · ');
            find('.sf-status').hidden = !confirmed;
            find('.sf-status strong').textContent = confirmed ? data.year + ' · ' + data.status : '';
            find('.sf-offer').textContent = text;
            find('.sf-miss').hidden = Boolean(confirmed || unlisted);
            result.append(warning);
            request.hidden = action === null;
            request.textContent = label;
            result.focus();
        }
        cancelSearch = connectSearch(search, input, 'lookup', clear,
            text => { find('.sf-progress').textContent = text; }, show);
        find('.sf-change').addEventListener('click', () => {
            cancelSearch();
            primary.value = '';
            input.focus();
            input.select();
        });
        find('.sf-retry').addEventListener('click', () => {
            cancelSearch();
            search.requestSubmit();
        });
        request.addEventListener('click', () => openQuote(building.action, request));
    }

    document.querySelectorAll('a[href="#benchmarking-contact"]').forEach(link => {
        link.addEventListener('click', event => {
            event.preventDefault();
            const type = link.dataset.service;
            if (type === 'portfolio') {
                openQuote(service.length - 1, link);
            } else {
                openQuote(type && type !== 'current' ? Number(type) : selected, link);
            }
        });
    });
    function followHash() {
        if (location.hash === '#benchmarking-contact') openQuote(selected);
    }
    window.addEventListener('hashchange', followHash);
    followHash();
    find('#quote-by-email').hidden = true;
})();
