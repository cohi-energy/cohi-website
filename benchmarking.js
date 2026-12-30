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

    // Keep campaign parameters and the active form when reselecting this page.
    find('.bm-siblings [aria-current="page"]')?.setAttribute('href', '#main');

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
        let pressing = false;
        let active = -1;
        function close() {
            clearTimeout(timer);
            pending?.abort();
            pending = null;
            pressing = false;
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
        // A touch may move focus on pointerdown, before the option receives
        // its click. Keep the option in the document for the whole press.
        list.addEventListener('pointerdown', () => { pressing = true; });
        const release = () => {
            if (!pressing) return;
            pressing = false;
            setTimeout(() => { if (document.activeElement !== input) close(); }, 0);
        };
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', release);
        input.addEventListener('blur', () => { if (!pressing) close(); });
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
                progress('Enter a full San Francisco street address or parcel number.');
                return;
            }
            const request = new AbortController();
            current = request;
            button.disabled = true;
            progress('Checking SF Environment records…');
            const timeout = setTimeout(() => request.abort(), 15000);
            let data;
            try {
                const pendingResponse = fetch(resolveAppOrigin() + '/api/benchmarking/' + endpoint, {
                    method: 'POST',
                    signal: request.signal,
                    cache: 'no-store',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ address }),
                });
                window.cohiMeasurement?.stage('lookup_started','address','sent');
                const response = await pendingResponse;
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
            if (input.value.trim() !== address) return;
            display(data || { outcome: 'unavailable' }, address);
            if (data?.outcome !== 'matched') {
                const reason = request.signal.aborted ? 'timeout' : data?.outcome || 'unavailable';
                window.cohiMeasurement?.stage('lookup_outcome','address',reason);
            }
            // A short street query can be completed by the city's own match.
            if (data?.outcome === 'matched') {
                const street = data.address || (data.records?.length === 1 && data.records[0]?.address);
                if (street) input.dispatchEvent(new CustomEvent('cohi-address-resolved', { detail: street }));
            }
        });
        form.hidden = false;
        return () => {
            closeSuggestions();
            invalidate();
        };
    }

    // One-use, same-tab handoff. Keep this transfer out of URLs, analytics
    // and persistent storage. Only interest.js handles user-edited street lines.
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
    if (find('.eg-lookup')) {
        window.cohiComparison = {
            connectSearch,
            transfer: record => save(handoff, record),
        };
        return;
    }
    if (!find('#contact-form')) return;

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
    const legacyIds = search
        ? ['annual', 'listing', 'guided', 'next', 'correction', 'check', 'portfolio']
        : ['ab-802', 'coverage', 'portfolio'];
    const defaultService = legacyIds[0];
    const label = id => id === 'guided' ? 'Guided first filing'
        : Array.from(service.options).find(option => option.value === id)?.textContent;
    function restoreService(value) {
        const id = Number.isInteger(value) ? legacyIds[value] : value;
        return label(id) ? id : defaultService;
    }
    const primaryGroup = find('.sf-primary');
    const summary = find('.sf-summary');
    const conflict = find('.sf-conflict');
    const parked = find('.sf-parked');
    const fields = ['name', 'email', 'phone', 'message', 'building_address'];
    const draft = take(draftKey);
    let comparison = search && take(handoff);
    let building;
    let selected = defaultService;
    let opener;
    let cancelSearch;
    let incoming;
    // Old same-tab saves held just one earlier request.
    const earlier = Array.isArray(draft?.earlier) ? draft.earlier : draft?.earlier ? [draft.earlier] : [];
    let restoring = false;

    function sfRecord(address, apn) {
        // Only a returned street can populate the required contact address.
        // An APN, incomplete address or unsuccessful query is never a street.
        const street = address?.trim();
        if (!street || !/^[1-9]\d*[a-z½]?(?:-\d+)?\s+.*[a-z]/i.test(street)) return null;
        return { address: street, prefill: street + ', San Francisco, CA', apn };
    }
    function fromComparison() {
        if (typeof comparison?.address !== 'string') return null;
        // Older comparison pages combined both values in one display string.
        const [address, parcel] = comparison.address.split(' · APN ');
        const record = sfRecord(address, comparison.apn || parcel);
        return record && { ...record, comparison: true };
    }
    function snapshot() {
        const values = Object.fromEntries(fields.map(id => [id, find('#' + id).value]));
        return { ...values, notes: notes.value, service: selected, building, open: !form.hidden };
    }
    function hasDetails() {
        return notes.value.trim() || fields.some(id => id !== 'building_address' && find('#' + id).value.trim());
    }
    function restore(data) {
        for (const id of fields) find('#' + id).value = data[id] || '';
        notes.value = data.notes || '';
        details.open = Boolean(notes.value || find('#phone').value);
        building = data.building || null;
        selected = restoreService(data.service);
        if (building?.prefill && !primary.value) primary.value = building.prefill;
        parked.hidden = !earlier.length;
    }
    if (draft) restore(draft);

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

    // Save on intentional same-tab trips only. Keep drafts scoped to the
    // submitting service even if the visitor passes through other pages.
    document.addEventListener('click', event => {
        const link = event.target.closest('a[href]');
        if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target === '_blank' ||
            link.origin !== location.origin || link.pathname === location.pathname ||
            !/^\/benchmarking(?:\/|$)/.test(link.pathname)) return;
        if (send.disabled) return event.preventDefault();
        if (hasDetails() || primary.value.trim() || building || earlier.length) save(draftKey, { ...snapshot(), earlier });
    });
    window.addEventListener('pageshow', event => {
        if (event.persisted) take(draftKey);
    });

    function setService(id) {
        selected = restoreService(id);
        service.value = selected;
        const checking = selected === 'check' || selected === 'coverage';
        form.dataset.inquiry = checking ? 'check' : 'quote';
        find('.sf-kind').textContent = label(selected);
        find('.sf-title').textContent = checking ? 'What would you like us to check?' : 'Where should we send your quote?';
        find('.sf-question').hidden = !checking;
        find('.sf-proposal').hidden = checking;
        service.hidden = true;
        find('.sf-switch').setAttribute('aria-expanded', 'false');
    }
    function clearReceipt() {
        receipt.textContent = '';
        receipt.className = 'form-message';
    }
    function editAddress() {
        primaryGroup.hidden = false;
        summary.hidden = true;
    }
    primary.addEventListener('cohi:address-error', editAddress);
    find('.sf-edit').addEventListener('click', () => {
        editAddress();
        primary.focus();
        primary.select();
    });
    primary.addEventListener('input', () => {
        if (building?.prefill && !selectedRecord() && result && !result.hidden) {
            result.hidden = true;
            search.hidden = false;
            search.after(find('#sf-warning'));
        }
    });
    function openQuote(id, trigger) {
        if (send.disabled) return;
        const portfolio = id === 'portfolio';
        // Searches run only while the result is hidden. A restored building
        // can still have another lookup pending when its quote is reopened.
        if (search && (result.hidden || portfolio)) {
            const current = building;
            if (portfolio && current && selected !== 'portfolio') message.value = portfolioText();
            cancelSearch();
            building = current;
        }
        clearReceipt();
        if (trigger) opener = trigger;
        panel.hidden = form.hidden = false;
        conflict.hidden = true;
        const record = selectedRecord();
        const known = Boolean(record) && !portfolio && !primary.hasAttribute('aria-invalid');
        const inline = result && !result.hidden;
        if (inline && record) find('.sf-building').textContent = 'SF filing status';
        primaryGroup.hidden = known;
        summary.hidden = !known;
        // Move the street into the editable summary. The parcel is already
        // shown beside the year on inline results, but a restored selection
        // needs both values to distinguish lots at the same street.
        summary.querySelector('strong').textContent = known
            ? [record.address, !inline && record.apn && 'APN ' + record.apn].filter(Boolean).join(' · ') : '';
        find('.sf-list').hidden = Boolean(building) && !portfolio && !message.value.trim();
        setService(id);
        if (!send.disabled && form.getClientRects().length) {
            window.cohiMeasurement?.stage('quote_opened', record?.comparison ? 'comparison' : inline ? 'address' : 'direct', 'ready');
        }
        request?.setAttribute('aria-expanded', 'true');
        find('.sf-return').textContent = 'Return to my request';
        const field = primary.value ? find('#name') : primary;
        field.focus({ preventScroll: true });
        (inline && panel.offsetHeight < innerHeight - header.offsetHeight - 15 ? panel : form)
            .scrollIntoView({ block: 'start' });
    }
    // A link for a different service or parcel cannot replace a saved
    // inquiry. Keep the earlier draft available even after starting over.
    function conflictsWith(record, query) {
        if (!primary.value.trim()) return Boolean(building && hasDetails() && building.address !== query);
        if (!record) return true;
        const current = selectedRecord();
        if (record.apn && current?.apn && record.apn !== current.apn) return true;
        return primary.value.trim() !== record.prefill && current?.address !== record.address;
    }
    function offerChoice(record, id) {
        incoming = { building: record, building_address: record?.prefill, service: id };
        conflict.querySelector('p').textContent = 'Your draft is for ' + label(selected) +
            (primary.value ? ' at ' + primary.value : '') + '. This link is for ' + label(id) +
            (record?.address ? ' at ' + record.address : '') + '. You can return to your draft later.';
        conflict.hidden = false;
        panel.hidden = true;
        conflict.focus();
    }
    find('.sf-resume').addEventListener('click', () => {
        incoming = null;
        openQuote(selected);
    });
    function parkDraft(next, cycling) {
        // Newly displaced drafts come first. Rotate when returning so a
        // third building cannot overwrite either of two pending requests.
        if (hasDetails() || primary.value.trim() || building) {
            if (cycling) earlier.push(snapshot());
            else earlier.unshift(snapshot());
        }
        if (result && !result.hidden) cancelSearch();
        restoring = true;
        form.reset();
        restoring = false;
        if (typeof resetFieldChecks === 'function') resetFieldChecks();
        restore(next);
        incoming = null;
    }
    function switchDraft(next, cycling = false) {
        if (!next || send.disabled) return;
        if (cycling) earlier.shift();
        parkDraft(next, cycling);
        openQuote(selected);
    }
    find('.sf-start').addEventListener('click', () => switchDraft(incoming));
    parked.querySelector('button').addEventListener('click', () => switchDraft(earlier[0], true));
    find('.sf-close').addEventListener('click', () => {
        form.hidden = true;
        panel.hidden = !building || result.hidden;
        if (!panel.hidden && building.prefill) find('.sf-building').textContent = building.address;
        request?.setAttribute('aria-expanded', 'false');
        const focusTarget = opener?.getClientRects().length ? opener : find('.nav-cta');
        focusTarget.focus();
        if (location.hash.startsWith('#benchmarking-contact')) history.replaceState(null, '', location.pathname + location.search);
    });
    find('.sf-switch').addEventListener('click', event => {
        service.hidden = !service.hidden;
        event.currentTarget.setAttribute('aria-expanded', String(!service.hidden));
        if (!service.hidden) service.focus();
    });
    service.addEventListener('change', () => {
        if (building && service.value === 'portfolio') return openQuote(service.value);
        clearReceipt();
        setService(service.value);
        find('.sf-switch').focus();
    });
    // The shared sender sets disabled after validation and clears it in finally.
    // Keep the same building and draft until its response is accounted for.
    const controls = [...panel.querySelectorAll('input, textarea, select, button:not(.sf-send)'),
        ...parked.querySelectorAll('button'), ...(search ? search.elements : [])];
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
        const lines = [label(selected) + ' requested for ' + address + '.'];
        if (description) lines.push(description);
        const record = selectedRecord();
        if (record?.apn) lines.push('APN ' + record.apn);
        if (record?.alias) lines.push('Entered address: ' + record.alias);
        if (record?.status) lines.push('City record only: ' + record.year + ' · ' + record.status);
        if (building && !building.prefill) lines.push('Original lookup: ' + building.address);
        if (record?.comparison) lines.push('Referred from the SF energy comparison.');
        if (notes.value.trim()) lines.push(notes.value.trim());
        event.formData.set('message', lines.join('\n'));
    });
    form.addEventListener('reset', () => {
        if (restoring) return;
        take(draftKey);
        details.open = false;
        queueMicrotask(() => {
            setService(defaultService);
            find('.sf-return').textContent = 'Request a quote';
            if (building?.prefill && !result.hidden) primary.value = building.prefill;
            else {
                building = null;
                editAddress();
                find('.sf-list').hidden = false;
            }
        });
    });

    if (search) {
        const input = find('#sf-address');
        const warning = find('#sf-warning');
        const initial = find('.sf-progress').textContent;
        const statuses = {
            Complied: ['next', 'Plan my next filing', 'The city shows this reporting year as complete. We can take care of next year’s filing.'],
            Exempt: [null, '', 'The city shows an exemption for this year. Check state requirements separately.'],
            Upcoming: ['next', 'Plan my next filing', 'The city lists this report as upcoming. Now’s a good time to check portal access and utility records.'],
            'Violation - Did Not Report': ['annual', 'Get filing help', 'The city shows no report for this year. If you’ve already sent one, check the year on your receipt before filing again.'],
            'Violation - Insufficient Data': ['correction', 'Get help with a correction', 'The city needs more information. Tell us what it flagged so we can review the report with you.'],
        };
        const limits = {
            not_found: 'We couldn’t match that address or parcel number. Try the address or APN on your notice. We still don’t know whether you need to file.',
            ambiguous: 'Several buildings may match. Try the full street address or the APN on your notice.',
            stale: 'We can’t confirm your current filing status. The available data may be out of date.',
            missing_data: 'We couldn’t confirm a current filing status. Check the city’s record for the year on your notice.',
            limited: 'Please wait a minute before trying again. You can still check directly with the city.',
            invalid: 'Enter a full San Francisco street address or parcel number.',
            unavailable: 'The lookup is temporarily unavailable. Please try again or check directly with the city.',
        };
        function clear() {
            clearReceipt();
            // Discard a bare result, never the identity of an edited request.
            // show() compares both street and parcel before reusing details.
            if (!result.hidden && !hasDetails() && primary.value === (building?.prefill || '')) {
                primary.value = '';
                building = null;
                selected = defaultService;
            }
            panel.hidden = result.hidden = form.hidden = true;
            if (warning.parentNode !== search.parentNode) search.after(warning);
            search.hidden = false;
            find('.sf-progress').textContent = initial;
            request.setAttribute('aria-expanded', 'false');
        }
        function show(data, query) {
            const confirmed = data.outcome === 'matched' && Boolean(data.address && data.year) && Object.hasOwn(statuses, data.status);
            const unlisted = data.outcome === 'not_listed' && data.address && Number.isInteger(data.year) && data.source_date;
            const official = confirmed || data.outcome === 'missing_data';
            const explanation = unlisted
                ? 'We matched this SF address but found no ' + data.year + ' EBO record for it. You may not need to benchmark under city rules. Confirm with SF Environment before relying on this result.'
                : limits[data.outcome] || limits.unavailable;
            const [action, title, text] = confirmed ? statuses[data.status] : ['check', 'Ask Cohi to check', explanation];
            const record = (official || unlisted) && sfRecord(data.address, official && data.apn);
            const normalize = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
            const alias = record && official && ![record.address, record.apn || ''].some(value => normalize(query) === normalize(value)) ? query : '';
            const previous = primary.value;
            if (conflictsWith(record, query)) parkDraft({});
            primary.value = record?.prefill || '';
            if (previous !== primary.value && typeof showFieldError === 'function') showFieldError('building_address', '');
            building = { ...(record || { address: query }), alias, action, year: data.year, status: confirmed ? data.status : null };
            selected = action || defaultService;
            search.hidden = true;
            result.hidden = panel.hidden = false;
            find('.sf-building').textContent = record?.address || 'Filing status unavailable';
            find('.sf-alias').textContent = alias ? 'You entered ' + alias + '. SF Environment lists this parcel under a different address.' : '';
            find('.sf-meta').textContent = [
                record?.apn && 'APN ' + record.apn,
                'SF Environment',
                data.year ? 'Reporting year ' + data.year : 'Reporting year unavailable',
                data.source_date ? 'Updated ' + data.source_date : 'Update date unavailable',
            ].filter(Boolean).join(' · ');
            find('.sf-status').hidden = !confirmed;
            find('.sf-status').toggleAttribute('data-attention', confirmed && data.status.startsWith('Violation'));
            find('.sf-status strong').textContent = confirmed ? data.status : '';
            find('.sf-offer').textContent = text;
            find('.sf-miss').hidden = Boolean(confirmed || unlisted);
            find('.sf-dispute').hidden = !official || data.status === 'Exempt';
            find('.sf-exempt').hidden = !confirmed || data.status !== 'Exempt';
            result.append(warning);
            request.hidden = action === null;
            request.textContent = title;
            result.focus({ preventScroll: true });
            result.scrollIntoView({ block: 'nearest' });
            if (confirmed || unlisted || (data.outcome === 'missing_data' && data.address)) {
                window.cohiMeasurement?.stage('building_matched','address','matched');
            }
            if (confirmed && !result.hidden && !find('.sf-status').hidden) {
                window.cohiMeasurement?.stage('status_displayed','address','current');
            }
        }
        cancelSearch = connectSearch(search, input, 'lookup', clear,
            text => { find('.sf-progress').textContent = text; }, show);
        find('.sf-change').addEventListener('click', () => {
            cancelSearch();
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
            openQuote(type && type !== 'current' ? type : selected, link);
        });
    });
    function followHash() {
        const [anchor, params] = location.hash.split('?');
        if (anchor === '#benchmarking-contact') {
            const intent = new URLSearchParams(params).get('service');
            const explicit = intent !== 'guided' && label(intent) ? intent : null;
            const record = fromComparison();
            comparison = null;
            const otherBuilding = record && conflictsWith(record);
            if (draft && (otherBuilding || (explicit && explicit !== selected))) {
                return offerChoice(record || selectedRecord(), explicit || defaultService);
            }
            if (record && !primary.value.trim()) {
                building = record;
                primary.value = record.prefill;
            }
            openQuote(explicit || selected);
            return;
        }
        const target = document.getElementById(anchor.slice(1));
        if (target?.matches('.sf-questions details')) {
            target.open = true;
            target.scrollIntoView({ block: 'start' });
        } else if (search && target === find('#sf-address') && !search.hidden) {
            target.focus();
        }
    }
    window.addEventListener('hashchange', followHash);
    if (draft?.open && !location.hash && performance.getEntriesByType('navigation')[0]?.type === 'back_forward') {
        openQuote(selected);
    } else followHash();
    find('#quote-by-email').hidden = true;
})();
