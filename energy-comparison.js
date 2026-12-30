(() => {
    'use strict';

    const get = name => document.querySelector('.eg-' + name);
    const address = get('address');
    const entry = get('value');
    const group = get('group');
    const note = get('note');
    const initial = note.textContent;
    const helper = window.cohiComparison;
    const warning = document.getElementById('eg-warning');
    const resultHelp = get('result-help');
    let selected;
    let readings;
    let active;
    let example = true;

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
        const n = Math.round(percent);
        const proportion = n < 1 ? 'less than 1%' : n >= 100 ? 'more than 99%' : 'about ' + n + '%';
        const subject = !active && example ? 'This example' : 'This building';
        get('meaning').textContent = valid
            ? subject + ' used more energy per square foot than ' + proportion + ' of comparable San Francisco buildings that year.'
            : readings ? 'Enter a Site EUI from 1 to 1,000 to compare your building.' : '';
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
            const source = reference && label(rank) !== label(active.percentile) ? ' · Dec 2026 reference' : '';
            return plot(rank, active.year, active.group + source);
        }
        if (!readings) return;
        const value = entry.valueAsNumber;
        get('reset').hidden = example;
        if (!Number.isFinite(value) || !entry.validity.valid) return plot(null);
        plot(percentile(readings[group.value], value), 2025, group.value);
    }

    function clearChoices() {
        get('matches').replaceChildren();
        get('matches').hidden = true;
    }
    function clearScore() {
        // A missing reading is never the worked example, even if the
        // reference file has not finished loading or cannot be loaded.
        example = false;
        entry.value = '';
        if (readings) compute();
        else plot(null);
    }
    function reset() {
        clearChoices();
        note.textContent = initial;
        selected = null;
        get('retry').hidden = true;
        resultHelp.hidden = true;
        if (resultHelp.contains(warning)) get('lookup').after(warning);
        active = null;
        if (!get('found').hidden) {
            get('found').hidden = true;
            get('street').textContent = '';
            get('try').hidden = false;
            clearScore();
        }
    }
    function fallback(reason) {
        reset();
        clearScore();
        note.textContent = reason + (readings ? ' Enter Site EUI from your 2025 report.' : '');
    }
    function choose(record, latest) {
        clearChoices();
        if (record?.address && record?.apn) window.cohiMeasurement?.stage('building_matched','address','matched');
        // A direct reporting ID can identify one of several records at the same address.
        const identity = record?.address ? { address: record.address, apn: record.apn } : null;
        if (!record || !Number.isFinite(record.eui) || !Number.isFinite(record.percentile)) {
            fallback('We found the building, but there’s no usable Site EUI.');
            selected = identity;
            return;
        }
        active = record;
        selected = identity;
        get('street').textContent = record.address;
        get('year').textContent = [
            record.apn && 'APN ' + record.apn, record.year < latest && 'Earlier reading',
            record.year, record.building_type,
        ].filter(Boolean).join(' · ');
        resultHelp.hidden = false;
        resultHelp.prepend(warning);
        get('score').querySelector('strong').textContent = record.eui;
        const explanation = [];
        if (record.year < latest) {
            explanation.push('The latest reading we found is from ' + record.year + '. We compared it with other reports from that year.');
        }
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
        get('retry').hidden = !['limited', 'unavailable'].includes(outcome);
    }

    const cancel = helper?.connectSearch(get('lookup'), address, 'compare', reset,
        message => { note.textContent = message; }, display) || reset;
    get('retry').addEventListener('click', () => get('lookup').requestSubmit());
    get('change').addEventListener('click', () => {
        cancel();
        address.focus();
        address.select();
    });
    document.querySelectorAll('a[href="/benchmarking#benchmarking-contact"]').forEach(link => {
        link.addEventListener('click', event => {
            if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) helper?.transfer(selected);
        });
    });
    get('method-link').addEventListener('click', () => { document.getElementById('eg-method').open = true; });
    if (location.hash === '#eg-method') document.getElementById('eg-method').open = true;

    function manual(event) {
        event.preventDefault();
        // Using one's own report does not change the building. A new
        // lookup or Change building does clear the address and parcel.
        const building = selected;
        cancel();
        selected = building;
        get('demo').scrollIntoView({ block: 'start' });
        entry.focus({ preventScroll: true });
        entry.select();
    }

    // The reference table and worked example are already in the HTML. The
    // manual tool has no dependency on the lookup service or its availability.
    get('manual').hidden = true;
    fetch('/assets/energy-2025.json?v=2026-12-14')
        .then(response => {
            if (!response.ok) throw new Error('Reference unavailable');
            return response.json();
        })
        .then(data => {
            readings = data;
            group.replaceChildren(...Object.keys(data).map(name => new Option(name, name)));
            get('controls').hidden = get('meta').hidden = get('manual').hidden = false;
            get('prompt').textContent = 'Find Site EUI on your 2025 report. Use the whole building’s value before weather adjustments.';
            get('compare').addEventListener('click', manual);
            get('manual').addEventListener('click', manual);
            function edit() {
                example = false;
                compute();
            }
            entry.addEventListener('input', edit);
            group.addEventListener('change', edit);
            get('reset').addEventListener('click', () => {
                group.selectedIndex = 0;
                entry.value = 35;
                example = true;
                compute();
            });
            compute();
        })
        .catch(() => {
            get('compare').hidden = true;
            get('prompt').textContent = 'The manual calculator is unavailable. You can still look up an address.';
        });
})();
