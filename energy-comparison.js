(() => {
    'use strict';

    const get = name => document.querySelector('.eg-' + name);
    const address = get('address');
    const entry = get('value');
    const group = get('group');
    const note = get('note');
    const initial = note.textContent;
    const helper = window.cohiComparison;
    let selected = '';
    let readings;
    let active;

    function label(percent) {
        const n = Math.round(percent);
        if (!n) return 'Below 1st percentile';
        if (n === 100) return 'Above 99th percentile';
        const ending = n >= 11 && n <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
        return n + ending + ' percentile';
    }

    function plot(percent, year, name) {
        const valid = Number.isFinite(percent);
        get('rank').textContent = valid ? label(percent) : '';
        get('context').textContent = valid ? year + ' · ' + name : '';
        get('plot').style.setProperty('--rank', (valid ? percent : 0) + '%');
        get('plot').hidden = get('rank').hidden = get('context').hidden = !valid;
        get('meaning').hidden = valid;
        get('meaning').textContent = valid ? '' : 'Enter a Site EUI from 1 to 1,000 to compare your building.';
    }

    function percentile(peers, value) {
        let weight = 0;
        for (const n of peers) {
            if (n > value) break;
            weight += n === value ? 0.5 : 1;
        }
        return 100 * weight / peers.length;
    }

    function compute() {
        if (active) {
            // Reconcile a late reference load without changing focus or scrolling.
            const reference = active.year === 2025 && readings?.[active.group];
            const rank = reference ? percentile(reference, active.eui) : active.percentile;
            const source = reference && label(rank) !== label(active.percentile) ? ' · Nov 2026 reference' : '';
            return plot(rank, active.year, active.group + source);
        }
        if (!readings) return;
        const value = entry.valueAsNumber;
        get('reset').hidden = group.selectedIndex === 0 && value === 35;
        if (!Number.isFinite(value) || !entry.validity.valid) return plot(null);
        plot(percentile(readings[group.value], value), 2025, group.value);
    }

    function clearChoices() {
        get('matches').replaceChildren();
        get('matches').hidden = true;
    }
    function reset() {
        clearChoices();
        note.textContent = initial;
        selected = '';
        active = null;
        if (!get('found').hidden) {
            get('found').hidden = true;
            get('street').textContent = '';
            get('try').hidden = false;
            entry.value = '';
            compute();
            if (!readings) plot(61.0294117647, 2025, 'Multifamily');
        }
    }
    function fallback(reason) {
        reset();
        if (readings) {
            entry.value = '';
            compute();
        }
        note.textContent = reason + (readings ? ' Enter Site EUI from your 2025 report.' : '');
    }
    function choose(record, latest) {
        clearChoices();
        // A direct reporting ID can identify one of several records at the same address.
        const identity = (record?.address || '') + (record?.apn ? ' · APN ' + record.apn : '');
        if (!record || !Number.isFinite(record.eui) || !Number.isFinite(record.percentile)) {
            fallback('We found the building, but there’s no usable Site EUI.');
            selected = identity;
            return;
        }
        active = record;
        selected = identity;
        get('street').textContent = identity;
        get('year').textContent = (record.year < latest ? 'Earlier reading · ' : '') +
            record.year + ' · ' + record.building_type;
        get('score').querySelector('strong').textContent = record.eui;
        const explanation = [];
        if (record.group !== record.building_type) {
            explanation.push('Too few similar reports. We used a broader group for the same year.');
        }
        if (record.excluded) {
            explanation.push('This reading falls outside the comparison criteria. Check the original report.');
        }
        get('caution').textContent = explanation.join(' ');
        get('caution').hidden = !explanation.length;
        note.textContent = 'Reading found for ' + record.year + '. See your percentile below.';
        get('try').hidden = true;
        get('found').hidden = false;
        compute();
        get('demo').focus({ preventScroll: true });
        get('demo').scrollIntoView({ block: 'start' });
    }
    function display({ outcome, records, latest_year: latest }) {
        if (outcome === 'matched' || outcome === 'missing_data') return choose(records?.[0], latest);
        if (outcome === 'ambiguous') {
            if (!records?.length) return fallback('We couldn’t match a specific lot. Try the parcel number on your notice.');
            note.textContent = 'Several city records share this address. Choose the lot on your notice.';
            for (const record of records) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'APN ' + record.apn;
                button.addEventListener('click', () => choose(record, latest));
                get('matches').append(button);
            }
            get('matches').hidden = false;
            get('matches').firstElementChild.focus();
            return;
        }
        fallback({
            not_found: 'We couldn’t match the address. Try the street address on your notice.',
            limited: 'Too many checks. Try again in a minute.',
            invalid: 'Check the street address and try again.',
        }[outcome] || 'The address service is temporarily unavailable.');
    }

    const cancel = helper?.connectSearch(get('lookup'), address, 'compare', reset,
        message => { note.textContent = message; }, display) || reset;
    get('change').addEventListener('click', () => {
        cancel();
        address.focus();
        address.select();
    });
    document.querySelectorAll('a[href="benchmarking#benchmarking-contact"]').forEach(link => {
        link.addEventListener('click', () => helper?.transfer(selected));
    });
    get('method-link').addEventListener('click', () => { document.getElementById('eg-method').open = true; });
    if (location.hash === '#eg-method') document.getElementById('eg-method').open = true;

    function manual(event) {
        event.preventDefault();
        cancel();
        get('demo').scrollIntoView({ block: 'start' });
        entry.focus({ preventScroll: true });
        entry.select();
    }

    // The reference table and worked example are already in the HTML. The
    // manual tool has no dependency on the lookup service or its availability.
    get('manual').hidden = true;
    fetch('assets/energy-2025.json')
        .then(response => {
            if (!response.ok) throw new Error('Reference unavailable');
            return response.json();
        })
        .then(data => {
            readings = data;
            group.replaceChildren(...Object.keys(data).map(name => new Option(name, name)));
            get('controls').hidden = get('meta').hidden = get('manual').hidden = false;
            get('prompt').textContent = 'Try the example or your 2025 EUI.';
            get('compare').textContent = 'Enter Site EUI';
            get('compare').addEventListener('click', manual);
            get('manual').addEventListener('click', manual);
            entry.addEventListener('input', compute);
            group.addEventListener('change', compute);
            get('reset').addEventListener('click', () => {
                group.selectedIndex = 0;
                entry.value = 35;
                compute();
            });
            compute();
        })
        .catch(() => { get('compare').textContent = 'See an example'; });
})();
