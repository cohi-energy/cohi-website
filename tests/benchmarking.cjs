// Run with the existing frontend image via scripts/dc.sh; see website/README.md.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createServer } = require('./serve.cjs');
const path = require('node:path');
const { chromium } = require('playwright');

// Layout is measured in the brand fonts, which are vendored beside website/.
// A fallback font wraps the headings differently, so its numbers prove nothing.
const fontRoot = path.resolve(__dirname, '../../brand/fonts');
const fonts = [
  ['Plus Jakarta Sans', 'plus-jakarta-sans/PlusJakartaSans-Variable.ttf'],
  ['Inter', 'inter/Inter-Variable.ttf'],
  ['Geist Mono', 'geist-mono/GeistMono-Variable.ttf'],
];
const root = path.resolve(__dirname, '..');
const server = createServer(fontRoot);

(async () => {
  let browser;
  try {
    for (const [, file] of fonts) {
      await fs.access(path.join(fontRoot, file)).catch(() => {
        throw new Error(`Brand font ${file} is missing: mount brand/fonts as website/README.md shows`);
      });
    }
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const fontCss = fonts.map(([family, file]) => `@font-face { font-family: '${family}'; src: url('${origin}/__fonts/${file}'); font-weight: 100 900; font-style: normal; }`).join('\n');
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    const submissions = [];
    const checks = [];
    let acceptSubmission = false;
    // Keep smoke checks independent of analytics and optional external services.
    const intercept = async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/benchmarking/')) {
        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        assert.equal(route.request().method(), 'POST');
        assert.equal(url.search, '');
        const { address, purpose } = route.request().postDataJSON();
        if (url.pathname.endsWith('/suggest')) {
          if (address === '1201 Slow') await new Promise(resolve => setTimeout(resolve, 350));
          if (address === '1201 Offline') return route.fulfill({ status: 503, headers });
          const addresses = ['1201 GOLDEN GATE AVE'];
          if (purpose === 'lookup') addresses.push('1201 GOLDEN HILL ST');
          return route.fulfill({ headers, json: { addresses } });
        }
        checks.push(address);
        if (address === 'slow') await new Promise(resolve => setTimeout(resolve, 140));
        let json;
        const record = { address: '100 Test St', apn: '0001/002', year: 2025 };
        if (address === '1201 GOLDEN HILL ST') {
          json = { outcome: 'not_listed', address, source_date: '2026-12-14', year: 2025 };
        } else if (address === '9999/099') {
          json = { outcome: 'not_found' };
        } else if (['not_found', 'missing_data', 'stale', 'unavailable', 'ambiguous'].includes(address)) {
          json = { outcome: address };
          if (['missing_data', 'stale'].includes(address)) Object.assign(json, { year: 2025, source_date: '2026-12-14' });
          if (address === 'missing_data') json.records = [{ address: '101 Test St', apn: '0001/003', eui: null }];
        } else if (url.pathname.endsWith('/compare')) {
          const item = { ...record, eui: 35, percentile: 60.5633802817, group: 'Multifamily', building_type: 'Multifamily' };
          if (address === 'revised') item.percentile = 9;
          if (address === '0001/002-A') item.apn = address;
          if (address === 'no-parcel') delete item.apn;
          json = { outcome: 'matched', records: [item], latest_year: 2025 };
          if (address === 'lots') {
            json.outcome = 'ambiguous';
            json.records.push({ ...item, year: 2024, eui: 1111, percentile: 100, excluded: true, apn: '0001/003', group: 'All SF buildings' });
          }
        } else {
          if (address === '0001/003') record.apn = address;
          if (address === '0001/004') Object.assign(record, { address: '100 N Test Ave SW', apn: address });
          if (address === 'no-parcel') record.apn = null;
          const status = { '0001/002': 'Violation - Insufficient Data', correction: 'Violation - Insufficient Data', done: 'Complied', exempt: 'Exempt', upcoming: 'Upcoming' };
          json = { outcome: 'matched', ...record, source_date: '2026-12-14', status: status[address] || 'Violation - Did Not Report' };
        }
        return route.fulfill({ status: address === 'limited' ? 429 : 200, json, headers });
      }
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: {
          'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST',
        } });
      }
      if (url.pathname === '/api/contact/turnstile') {
        return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { sitekey: 'mock' } });
      }
      if (url.hostname === 'challenges.cloudflare.com') {
        return route.fulfill({ contentType: 'text/javascript', body: `
          window.turnstile = {
            render(node, options) {
              if (!node.isConnected || options.sitekey !== 'mock' ||
                  options.appearance !== 'interaction-only' || options.action !== 'contact') throw Error('Bad widget');
              options.callback('mock-token');
              return 'widget';
            },
            remove() {},
          };
        ` });
      }
      if (url.pathname === '/api/contact/submissions') {
        assert.equal(route.request().postDataJSON().turnstile_token, 'mock-token');
        submissions.push(route.request().postDataJSON());
        return route.fulfill({
          status: acceptSubmission ? 200 : 422,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify(acceptSubmission ? { received: true, submission_id: 'benchmarking-test' } : { detail: 'Rejected test request' }),
        });
      }
      if (url.pathname === '/api/analytics/lead-correlation') {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' });
      }
      if (url.hostname === 'fonts.googleapis.com') return route.fulfill({ contentType: 'text/css', body: fontCss });
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/config.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
      return route.continue();
    };
    await page.route('**/*', intercept);
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    // Reproduce the phone overlap before testing selections. A suggested street
    // must not intercept the action or the official verification link.
    page.setDefaultTimeout(4000);
    const routes = ['/benchmarking', '/benchmarking/ab-802', '/benchmarking/compare'];
    const touch = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    await touch.route('**/*', intercept);
    touch.on('pageerror', error => errors.push(error.message));
    touch.setDefaultTimeout(4000);
    for (const route of [routes[0], routes[2]]) {
      await touch.goto(origin + route);
      const input = touch.locator('.bench-input');
      await input.tap();
      await input.fill('1201 GOLDEN GATE');
      await touch.locator('.bench-options li').first().tap();
      assert.equal(await input.inputValue(), '1201 GOLDEN GATE AVE');
      assert.ok(await input.evaluate(el => document.activeElement === el));
      assert.equal(checks.length, 0, 'A tap fills the field, leaving submission to the visitor');
    }
    // Use synthetic Places predictions on direct quotes. Never load the actual Maps API.
    await touch.route('**/config.js', route => route.fulfill({ contentType: 'text/javascript', body: 'const GOOGLE_MAPS_API_KEY = "mock";' }));
    await touch.route('https://maps.googleapis.com/maps/api/js?*', route => route.fulfill({
      contentType: 'text/javascript', body: `
        window.google = { maps: { places: {
          AutocompleteSessionToken: class {},
          AutocompleteSuggestion: { async fetchAutocompleteSuggestions() {
            return { suggestions: [{placePrediction:{ text: '100 Test St, San Francisco, CA',
              toPlace: () => ({ fetchFields() {}, formattedAddress: '100 Test St, San Francisco, CA 94110' })
            }}] };
          } }
        } } };
        window[new URL(document.currentScript.src).searchParams.get('callback')]();
      `
    }));
    for (const route of routes.slice(0, 2)) {
      await touch.goto(origin + route + '#benchmarking-contact');
      const primary = touch.locator('#building_address');
      await primary.fill('100 Test St');
      const option = touch.locator('#address-suggestions li');
      await option.waitFor();
      const prediction = await option.boundingBox();
      assert.ok(prediction.height >= 44 && prediction.y + prediction.height <= (await touch.locator('#name').boundingBox()).y);
      await option.tap();
      assert.equal(await primary.inputValue(), '100 Test St, San Francisco, CA 94110');
    }
    await touch.close();
    for (const width of [390, 320, 768, 1024, 1366, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const dimensions = [];
      for (const [route, prefix] of [[routes[0], 'sf'], [routes[2], 'eg']]) {
        await page.goto(origin + route);
        await page.evaluate(() => document.fonts.ready);
        const input = page.locator('#' + prefix + '-address');
        await input.fill('1201 GOLDEN GATE');
        const suggestions = page.locator('#' + prefix + '-suggestions');
        await suggestions.waitFor();
        const list = await suggestions.boundingBox();
        const action = await page.locator(prefix === 'sf' ? '.sf-check' : '.eg-search').boundingBox();
        const warning = await page.locator('#' + prefix + '-warning').boundingBox();
        assert.ok(list.y >= action.y + action.height && list.y + list.height <= warning.y,
          route + ' ' + width + ': suggestions leave the button and warning unobstructed');
        assert.ok(action.height >= 44);
        assert.equal(await input.getAttribute('maxlength'), '240');
        assert.equal(await input.evaluate(el => getComputedStyle(el).fontSize), '16px');
        const field = await input.boundingBox();
        const stacked = field.y + field.height <= action.y;
        dimensions.push([field.x, field.height, action.height, stacked]);
        assert.equal(stacked, width === 320, 'Only stack when the full street and action no longer fit');
        await input.press('ArrowDown');
        await input.press('Enter');
        assert.equal(await input.inputValue(), '1201 GOLDEN GATE AVE');
        assert.ok(await input.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Show the selected street at ' + width);
      }
      assert.deepEqual(dimensions[0], dimensions[1], 'Shared address field geometry at ' + width);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const route of routes) {
      await page.goto(origin + route);
      assert.deepEqual(await page.locator('.bm-siblings a').evaluateAll(links => links.map(a => a.pathname)), routes);
      assert.equal(await page.locator('.bm-siblings [aria-current="page"]').evaluate(el => el.pathname), route);
      assert.equal(await page.locator('#site-nav a').getByText('Benchmarking', { exact: true }).evaluate(a => a.pathname), routes[0]);
    }
    const sfSource = 'website_contact_form_benchmarking';
    const sfDraft = 'cohi.draft.' + sfSource;
    const setDraft = (service, building_address = '10 Draft St, San Francisco, CA') =>
      page.evaluate(({ key, service, building_address }) => {
        sessionStorage.setItem(key, JSON.stringify({ expires: Date.now() + 1800000, data: {
          service, building_address, message: 'Keep my other properties', name: 'Board Member', email: 'board@example.com',
        } }));
      }, { key: sfDraft, service, building_address });
    const linkedQuote = async service => {
      await page.goto(origin + '/benchmarking#benchmarking-contact' + (service ? '?service=' + service : ''));
      await page.locator('.sf-kind').waitFor();
      return page.locator('.sf-kind').innerText();
    };
    const legacy = ['Annual filing service', 'Review an incorrect listing', 'Guided first filing',
      'Next annual filing', 'Filing correction', 'Check my building', 'Portfolio quote'];
    for (const [index, label] of legacy.entries()) {
      await page.goto(origin + routes[2]);
      await setDraft(index);
      assert.equal(await linkedQuote(), label, 'Restore the original service for legacy draft ' + index);
      assert.equal(await page.locator('#message').inputValue(), 'Keep my other properties');
      assert.match(await page.locator('#contact-form').evaluate(form => new FormData(form).get('message')), new RegExp(label));
      assert.equal(await page.locator('.sf-select option').getByText('Guided first filing').count(), 0);
    }
    for (const [id, label] of [['listing', legacy[1]], ['correction', legacy[4]], ['unknown', legacy[0]], ['guided', legacy[0]]]) {
      await page.goto(origin + '/');
      assert.equal(await linkedQuote(id), label);
    }
    await page.goto(origin + '/');
    await setDraft('next');
    await page.goto(origin + '/benchmarking#benchmarking-contact?service=correction');
    await page.locator('.sf-start').click();
    assert.equal(await page.locator('.sf-kind').innerText(), legacy[4]);
    assert.equal(await page.locator('#email').inputValue(), '', 'Never combine unrelated drafts');
    await page.locator('.sf-parked button').click();
    assert.equal(await page.locator('.sf-kind').innerText(), legacy[3]);
    assert.equal(await page.locator('#email').inputValue(), 'board@example.com');
    await page.goto(origin + '/');
    await setDraft('portfolio');
    await page.goto(origin + '/benchmarking#benchmarking-contact?service=listing');
    await page.locator('.sf-resume').click({ timeout: 2500 });
    assert.equal(await page.locator('.sf-kind').innerText(), 'Portfolio quote');
    assert.equal(await page.locator('#message').inputValue(), 'Keep my other properties');
    await page.locator('.sf-proposal a').click();
    const pricing = await page.locator('#sf-pricing').boundingBox();
    assert.ok(pricing.y >= (await page.locator('.site-header').boundingBox()).height - 1 && pricing.y < 900);
    await page.locator('#sf-pricing .sf-return').click();
    assert.equal(await page.locator('#message').inputValue(), 'Keep my other properties');
    assert.equal(await page.locator('.sf-kind').innerText(), 'Portfolio quote');
    const training = page.locator('details').filter({ hasText: 'walk me through my first filing' });
    assert.equal(await training.count(), 1);
    assert.equal(await training.locator('a, button').count(), 0, 'Hourly help has no dedicated action');
    assert.equal(await training.getAttribute('open'), null);
    assert.equal(submissions.length, 0, 'Exploring quotes never sends an inquiry');
    const adSuffix = '?utm_source=google&gclid=test-click#benchmarking-contact';
    for (const route of routes) {
      await page.goto(origin + route + '.html' + adSuffix);
      assert.equal(page.url(), origin + route + adSuffix);
      assert.equal(await page.evaluate(() => performance.getEntriesByType('navigation')[0].name.split('?')[0]),
        origin + route + '.html', 'Normalize before analytics without loading a second document');
    }
    const noScript = await browser.newPage({ javaScriptEnabled: false });
    await noScript.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    for (const [alias, target, fragment] of [
      ['/california-ab-802-benchmarking', routes[1], '#benchmarking-contact'],
      ['/ca-benchmarking', routes[1], '#benchmarking-contact'],
      ['/energy-benchmarking', routes[2], '#eg-method'],
    ]) {
      for (const extension of ['', '.html']) {
        const entry = origin + alias + extension;
        await page.goto(entry + '?utm_source=google&gclid=test-click&unsafe=no' + fragment, { waitUntil: 'commit' });
        await page.waitForURL(origin + target + '?utm_source=google' + fragment, { timeout: 5000 });
        assert.equal(await page.locator(fragment).count(), 1);
        await noScript.goto(entry, { waitUntil: 'commit' });
        await noScript.waitForURL(origin + target, { timeout: 5000 });
        assert.equal(await noScript.locator('h1').count(), 1);
      }
    }
    await noScript.close();
    // Bookmarks and printed links may have an explicit quote choice.
    for (const [alias, target, choice] of [
      ['/sf/benchmarking/', routes[0], 'correction'],
      ['/sf/benchmarking/', routes[0], 'portfolio'],
      ['/ca-benchmarking', routes[1], 'coverage'],
      ['/california-ab-802-benchmarking.html', routes[1], 'portfolio'],
    ]) {
      const fragment = '#benchmarking-contact?service=' + choice;
      await page.goto(origin + alias + fragment, { waitUntil: 'commit' });
      await page.waitForURL(url => url.pathname === target, { timeout: 5000 });
      assert.equal(page.url(), origin + target + fragment, 'Preserve the selected service from ' + alias);
      assert.ok(await page.locator('#contact-form').isVisible());
      assert.equal(await page.locator('.sf-select').inputValue(), choice);
    }
    await page.goto(origin + '/sf/benchmarking/#benchmarking-contact?service=portfolio&extra=bad', { waitUntil: 'commit' });
    await page.waitForURL(origin + routes[0], { timeout: 5000 });
    assert.equal(await page.locator('#contact-form').isVisible(), false, 'Reject extra fragment fields');
    await page.goto(origin + '/sf/benchmarking/index.html' + adSuffix, { waitUntil: 'commit' });
    await page.waitForURL(origin + '/benchmarking?utm_source=google#benchmarking-contact');
    assert.equal(await page.locator('h1').textContent(), 'Never worry about San Francisco energy benchmarking again');
    assert.equal(await page.locator('form.sf-search').count(), 1, 'The SF opening starts with a building check');
    assert.equal(await page.locator('#contact-form:visible').count(), 1, 'Direct postcard quote');
    // Opens a page and waits for its fonts, so a measurement is of the final layout.
    const open = async url => {
      await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
    };
    await open(origin);
    assert.ok(
      await page.evaluate(() => ['700 16px "Plus Jakarta Sans"', '400 16px "Inter"'].every(font => document.fonts.check(font))),
      'The brand fonts are loaded before anything is measured',
    );
    assert.equal(await page.getByRole('textbox', { name: 'Building address', exact: true }).count(), 1, 'The homepage keeps its address field');
    // The homepage has no quote panel to lock edits during a slow lookup.
    const homeAddress = page.locator('#building_address');
    await page.locator('#name').fill('Test Manager');
    await page.locator('#email').fill('manager@example.com');
    await page.locator('#message').fill('Check my property');
    await homeAddress.fill('100 Test St, San Francisco, CA');
    const homePath = '**/api/contact/submissions';
    const homeButton = page.locator('#contact-form button[type=submit]');
    await page.route('**/waitlist?from=contact', route => route.fulfill({ contentType: 'text/html', body: 'Waitlist' }));
    for (const detail of ['address_incomplete', 'area_unavailable']) {
      let respond;
      const pending = new Promise(resolve => { respond = resolve; });
      await page.route(homePath, async route => {
        if (route.request().method() !== 'POST') return route.fallback();
        await pending;
        await route.fulfill({ status: 422, headers: { 'Access-Control-Allow-Origin': '*' }, json: { detail } });
      });
      const posted = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/contact/submissions'));
      await homeButton.click();
      const submitted = (await posted).postDataJSON();
      assert.equal(submitted.turnstile_token, 'mock-token');
      await homeAddress.press('End');
      await homeAddress.press('b');
      const during = await homeAddress.inputValue();
      respond();
      assert.equal(during, submitted.building_address, 'A pending response must refer to the visible address');
      if (detail === 'address_incomplete') {
        await page.locator('#building_address-error').waitFor({ state: 'visible' });
        assert.ok(await homeAddress.isEditable());
        await homeAddress.fill('200 Test St, San Francisco, CA');
      } else {
        await page.waitForURL('**/waitlist?from=contact');
      }
      await page.unroute(homePath);
    }
    await open(origin);
    const headingStyle = locator => locator.evaluate(el => {
      const style = getComputedStyle(el);
      return Object.fromEntries(['fontFamily', 'fontWeight', 'fontSize', 'letterSpacing', 'lineHeight'].map(key => [key, style[key]]));
    });
    const homeHeroStyle = await headingStyle(page.locator('h1'));
    const link = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Benchmarking', exact: true });
    assert.equal(await link.count(), 1, 'Homepage topbar must expose the benchmarking service');
    await link.click();
    // A click returns once the next page starts to load. Wait for that page
    // and its stylesheets before reading it.
    await page.waitForURL(`${origin}/benchmarking`);
    assert.match(page.url(), /\/benchmarking$/);
    assert.equal(
      await page.locator('.site-header .nav-cta').getAttribute('href'),
      '#benchmarking-contact',
      'The header button stays on the benchmarking inquiry flow after navigation initializes',
    );
    assert.equal(await page.locator('h1').count(), 1);
    assert.equal(await page.locator('#site-nav [aria-current="page"]').textContent(), 'Benchmarking');
    assert.equal(await page.getByRole('link', { name: /brochure/i }).count(), 0, 'The webpage has no brochure options');
    // The service title is long. At the homepage's size it took four lines and
    // pushed the quote button below a laptop's first screen, so it sets smaller
    // (the first-screen rule below). Family and weight still follow the
    // homepage, and it stays the page's largest heading.
    const serviceHeroStyle = await headingStyle(page.locator('h1'));
    assert.equal(serviceHeroStyle.fontFamily, homeHeroStyle.fontFamily, 'Hero family follows the homepage');
    assert.equal(serviceHeroStyle.fontWeight, homeHeroStyle.fontWeight, 'Hero weight follows the homepage');
    const sf = 'benchmarking';
    const ab = 'benchmarking/ab-802';
    const guide = 'benchmarking/compare';
    const visit = file => open(origin + '/' + file);
    const $ = selector => page.locator(selector);
    const click = selector => $(selector).click();
    const visible = selector => $(selector).waitFor({ state: 'visible' });
    const text = selector => $(selector).innerText();
    const shots = process.env.SCREENSHOT_DIR;
    async function capture(file) {
      if (shots) await page.screenshot({ path: path.join(shots, file.replaceAll('/', '-') + '.png'), fullPage: true });
    }
    const state = () => page.evaluate(() => {
      const read = (selector, prop, pseudo) => getComputedStyle(document.querySelector(selector), pseudo)[prop];
      return {
        menu: [...document.querySelectorAll('#site-nav a')].map(a => a.textContent),
        title: read('h1', 'fontFamily'), copy: read('body', 'fontFamily'),
        cta: read('.nav-cta', 'fontFamily'), header: read('.site-header', 'backgroundColor'),
        dot: read('body', 'backgroundImage', '::before'), pitch: read('body', 'backgroundSize', '::before'),
        logo: document.querySelector('.brand img').src, end: document.querySelector('.footer-brand img').src,
        links: [...document.querySelectorAll('.footer-contact a')].map(a => a.href),
      };
    });
    // Compare the real marketing styles and fonts, including short phone viewports.
    for (const [width, height] of [[1440, 900], [1024, 650], [390, 650], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await open(origin);
      const expected = await state();
      assert.equal(expected.pitch, '14px 14px');
      assert.equal(await $('.footer-copy').count(), 1);
      for (const file of [sf, ab, guide]) {
        await visit(file);
        const label = file + ' at ' + width;
        assert.deepEqual(await state(), expected, label);
        await page.evaluate(() => document.documentElement.style.setProperty('--grain-halftone-size', '17px'));
        assert.equal((await state()).pitch, '17px 17px', label + ' shared style change');
        await page.evaluate(() => document.documentElement.style.removeProperty('--grain-halftone-size'));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, label);
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')]
          .filter(a => !document.getElementById(a.hash.slice(1))).map(a => a.hash)), [], label);
        assert.equal(await $('.footer-copy').count(), 0);
        assert.equal(await page.evaluate(() => document.getAnimations().length), 0, 'Reduced motion');
        if (file !== guide) {
          const cost = $('.sf-flow .sf-actions > a[href="#sf-pricing"]');
          assert.equal(await cost.count(), 1, label + ' exposes pricing before opening the quote');
          assert.ok(await cost.evaluate(a => a.previousElementSibling.matches('[data-cta-location="benchmarking_hero"]')));
          assert.ok((await cost.boundingBox()).height >= 44, label + ' pricing tap target');
          assert.equal(await $('.sf-managed li').count(), 6);
          assert.equal(await $('#cohi-steps li:last-child .sfw-approval-check').count(), 1);
          const boxes = await $('.sf-managed li').evaluateAll(items =>
            items.map(el => [el.offsetTop, Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight))]));
          assert.equal(new Set(boxes.map(box => box[0])).size, width > 640 ? 2 : 6, label);
          if (width > 640) assert.ok(boxes.every(box => box[1] === 2), label + ' company names ' + JSON.stringify(boxes));
          const steps = await $('#cohi-steps li').evaluateAll(items => items.map(el => el.getBoundingClientRect().top));
          assert.equal(new Set(steps).size, width > 640 ? 1 : 4, label);
          assert.ok(await $('.sf-proof').evaluate(el => ['borderTopWidth', 'borderBottomWidth']
            .every(k => getComputedStyle(el)[k] === '0px')));
        }
        if (file === ab) {
          assert.ok(await $('.sf-ab-rules table').evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1), label);
          assert.equal(await $('.sf-ab-rules tr').count(), 6);
        }
        const action = $(file === sf ? '.sf-check' : file === ab ? '.sf-ab-start' : '.eg-search');
        const box = await action.boundingBox();
        assert.ok(box && box.y < height && box.x + box.width <= width, label + ' opening action');
        if (width === 1440 || width === 390) await capture(file + width);
        if (file !== guide) {
          await click('.sf-flow .sf-actions > a[href="#sf-pricing"]');
          const price = await $('#sf-price-title').boundingBox();
          assert.ok(price.y >= (await $('.site-header').boundingBox()).height - 1 && price.y < height, label + ' pricing link');
          await page.evaluate(() => window.scrollTo(0, 0));
        }
        if (width <= 390) {
          await click('.nav-toggle');
          await page.keyboard.press('Escape');
          assert.equal(await $('.nav-toggle').getAttribute('aria-expanded'), 'false');
          assert.ok(await $('.nav-toggle').evaluate(el => document.activeElement === el));
          await click('.nav-toggle');
        }
        await page.getByRole('navigation').getByText('FAQ', { exact: true }).click();
        await visible('.site-header.is-solid');
        assert.equal(await $('.nav-toggle').getAttribute('aria-expanded'), 'false');
        const top = await $(file === guide ? '#eg-faq' : '#benchmarking-faq').boundingBox();
        assert.ok(top.y >= (await $('.site-header').boundingBox()).height - 1, label + ' FAQ anchor');
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        for (const selector of ['.footer-brand img', '.footer-mail', '.footer-legal']) {
          const rect = await $(selector).boundingBox();
          assert.ok(rect && rect.x >= 0 && rect.y > 0 && rect.y + rect.height <= height + 1 &&
            rect.x + rect.width <= width + 1, label + selector + JSON.stringify(rect));
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await $('.site-header.is-solid').waitFor({ state: 'detached' });
      }
    }

    await page.setViewportSize({ width: 390, height: 750 });
    await visit(sf);
    const lookup = async value => {
      await $('#sf-address').fill(value);
      await $('#sf-address').press('Enter');
      await visible('.sf-result');
    };
    const warning = async () => {
      const note = $('.bench-warning:visible');
      assert.match(await note.innerText(), /\*.*best[- ]effort.*confirm/i);
      assert.equal(await note.locator('a').getAttribute('href'), 'https://www.sfenvironment.org/ebo-compliance-lookup');
    };
    await warning();
    const sfInput = $('#sf-address');
    assert.equal(await sfInput.getAttribute('role'), 'combobox');
    // The comparison page also has native building type and contact form options.
    const options = page.locator('.bench-options').getByRole('option');
    const pending = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/suggest'));
    await sfInput.fill('1201 Slow');
    await pending;
    await sfInput.press('Escape');
    await page.waitForTimeout(400);
    assert.equal(await options.count(), 0, 'A late reply must not reopen a dismissed list');
    await sfInput.fill('1201 Gold');
    await options.first().waitFor();
    assert.equal(await options.count(), 2);
    const fieldBox = await $('.bench-control').boundingBox();
    const listBox = await $('#sf-suggestions').boundingBox();
    const gap = listBox.y - fieldBox.y - fieldBox.height;
    assert.ok(gap >= 0 && gap <= 10, 'On phones the menu opens directly beneath the address field');
    assert.equal(await sfInput.getAttribute('aria-expanded'), 'true');
    await sfInput.press('ArrowDown');
    await sfInput.press('ArrowDown');
    assert.equal(await sfInput.getAttribute('aria-activedescendant'), await options.last().getAttribute('id'));
    await sfInput.press('Enter');
    assert.equal(await sfInput.inputValue(), '1201 GOLDEN HILL ST');
    assert.ok(await sfInput.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      'Full selected address is readable on a phone');
    assert.equal(await sfInput.getAttribute('aria-expanded'), 'false');
    assert.equal(checks.length, 0, 'Autocomplete does not request filing data');
    await sfInput.press('Enter');
    await visible('.sf-result');
    await warning();
    assert.match(await text('.sf-offer'), /may not need to benchmark/i);
    assert.match(await text('.sf-offer'), /2025 EBO record/);
    assert.doesNotMatch(await text('.sf-status'), /exempt/i);
    assert.equal(await $('.sf-alias:visible').count(), 0);
    await click('.sf-change');
    const failedSuggestion = page.waitForResponse(r => r.url().endsWith('/suggest') && r.status() === 503);
    await sfInput.fill('1201 Offline');
    await failedSuggestion;
    assert.equal(await options.count(), 0);
    await sfInput.press('Enter');
    await visible('.sf-result');
    assert.equal(checks.at(-1), '1201 Offline', 'Manual entry still works without suggestions');
    await click('.sf-change');
    await $('#sf-address').fill('slow');
    await $('#sf-address').press('Enter');
    await visible('.sf-progress');
    await $('#sf-address').fill('changed');
    await page.waitForTimeout(180);
    assert.equal(await $('.sf-result:visible').count(), 0, 'Late result is discarded');
    const before = checks.length;
    await lookup('77 Side St');
    await $('.sf-result').evaluate(result => result.scrollIntoView({ block: 'start' }));
    assert.ok((await $('.sf-building').boundingBox()).y >= (await $('.site-header').boundingBox()).height,
      'The sticky site menu leaves the result heading visible');
    assert.equal(checks.length, before + 1);
    assert.match(await text('.sf-meta'), /0001\/002.*2026-12-14/);
    assert.match(await text('.sf-alias'), /77 Side St/);
    assert.equal(await text('.sf-status'), 'Violation - Did Not Report');
    assert.match(await text('.sf-meta'), /Reporting year 2025/);
    await warning();
    assert.equal(await $('#contact-form:visible').count(), 0);
    assert.equal(submissions.length, 0);
    await click('.sf-request');
    assert.deepEqual(await $('#contact-form input:visible:not(#reference_code)').evaluateAll(inputs =>
      inputs.map(input => input.id)), ['name', 'email']);
    assert.equal(await $('.sf-summary strong').innerText(), '100 Test St', 'The edit action names its building');
    assert.equal((await text('.sf-message')).split('100 Test St').length, 2, 'Show the selected building once');
    assert.ok((await $('#contact-title').boundingBox()).y >= (await $('.site-header').boundingBox()).height,
      'The sticky site menu leaves the inline quote title visible');
    assert.equal(await $('#contact-form textarea:visible').count(), 0);
    assert.ok(await $('.sf-result').isVisible());
    assert.equal(await $('#contact-form').evaluate(el => el.previousElementSibling.className), 'sf-result');
    await click('.sf-send');
    assert.equal(await $('#name').getAttribute('aria-invalid'), 'true');
    assert.ok(await $('#name').evaluate(el => el === document.activeElement));
    assert.equal(submissions.length, 0);
    const primary = $('#building_address');
    const buildingAddress = '100 Test St, San Francisco, CA';
    assert.equal(await primary.inputValue(), buildingAddress);
    const contact = async () => {
      await $('#name').fill('Test Manager');
      await $('#email').fill('manager@example.com');
    };
    await contact();
    await click('.sf-close');
    await click('.sf-request');
    assert.equal(await $('#name').inputValue(), 'Test Manager');
    await click('.sf-edit');
    assert.equal(await primary.evaluate(el => el === document.activeElement), true);
    const replacement = '200 Sample Ave, Oakland, CA';
    for (const formatted of [buildingAddress + ' 94110', buildingAddress + ', Suite 200',
      '100 TEST ST, Suite 200, San Francisco, CA 94110']) {
      await primary.fill(formatted);
      const sameBuilding = await $('#contact-form').evaluate(form => new FormData(form).get('message'));
      assert.ok(sameBuilding.includes('requested for ' + formatted));
      assert.match(sameBuilding, /APN 0001\/002[\s\S]*Entered address: 77 Side St/);
    }
    for (const unit of ['2nd Floor', 'Bldg B Ste 42', 'Room A-3', 'FL 4', 'Space 7']) {
      await primary.fill('100 Test St, ' + unit + ', San Francisco, CA');
      const quote = await $('#contact-form').evaluate(form => new FormData(form).get('message'));
      assert.ok(quote.includes('APN 0001/002') && quote.includes('Entered address: 77 Side St'),
        'Keep selected parcel and alias with ' + unit);
    }
    await primary.fill('100 Test St, Oakland, CA 94601');
    assert.doesNotMatch(await $('#contact-form').evaluate(form => new FormData(form).get('message')), /APN|City record/);
    await primary.fill(replacement);
    const edited = await $('#contact-form').evaluate(form => Object.fromEntries(new FormData(form)));
    assert.equal(edited.building_address, replacement);
    assert.ok(edited.message.includes('requested for ' + replacement));
    assert.doesNotMatch(edited.message, /100 Test|APN|City record|Entered address/);
    await primary.fill(buildingAddress);
    await capture('quote-390');
    await click('.sf-send');
    await visible('#form-message.error');
    assert.equal(submissions.length, 1);
    // Development hosts never enter acquisition data. The isolated contact
    // tests verify each allowlisted https://cohi.energy service path.
    assert.equal(submissions[0].page_url, '');
    assert.equal(await $('#email').inputValue(), 'manager@example.com');
    acceptSubmission = true;
    await click('.sf-send');
    await visible('#form-message.success');
    assert.equal(submissions.length, 2);
    assert.match(submissions.at(-1).message, /Annual filing service.*100 Test St/);
    assert.match(submissions.at(-1).message, /APN 0001\/002/);
    assert.equal(submissions.at(-1).building_address, buildingAddress);
    assert.equal(submissions.at(-1).source, 'website_contact_form_benchmarking');
    assert.doesNotMatch(submissions.at(-1).page_url, /Side|Test|0001/);
    assert.equal(await $('#email').inputValue(), '');
    assert.ok(!await $('.sf-result').isVisible(), 'Changing streets hides obsolete status and parcel');
    await lookup('correction');
    await click('.sf-request');
    assert.equal(await text('.sf-kind'), 'Filing correction');
    await contact();
    await click('.sf-extra summary');
    await $('.sf-notes').fill('Keep this note');
    await click('.sf-change');
    await lookup('upcoming');
    await click('.sf-request');
    assert.equal(await text('.sf-kind'), 'Next annual filing');
    assert.equal(await $('.sf-notes').inputValue(), 'Keep this note');
    assert.equal(await $('#name').inputValue(), 'Test Manager');
    await click('.sf-dispute a');
    assert.equal(await text('.sf-kind'), 'Review an incorrect listing');
    assert.equal(await $('.sf-guidance').count(), 0, 'No standalone guided help action');
    assert.doesNotMatch(await $('.sf-select').textContent(), /guided/i);
    await click('.sf-switch');
    await $('.sf-select').selectOption({ label: 'Filing correction' });
    assert.equal(await text('.sf-kind'), 'Filing correction');
    for (const [input, pattern] of [
      ['done', /complete/], ['exempt', /exemption/], ['missing_data', /current filing/],
      ['stale', /out of date/], ['unavailable', /temporarily/], ['ambiguous', /Several/],
      ['limited', /minute/], ['not_found', /couldn’t match/],
    ]) {
      await click('.sf-change');
      await lookup(input);
      assert.match(await text('.sf-offer'), pattern);
      assert.doesNotMatch(await text('.sf-offer'), /may not need/i);
      await warning();
      if (['missing_data', 'stale'].includes(input)) {
        assert.match(await text('.sf-meta'), /SF Environment.*Reporting year 2025.*2026-12-14/);
        assert.ok(!await $('.sf-status').isVisible());
        assert.equal(await text('.sf-request'), 'Ask Cohi to check');
      }
      if (input === 'exempt') assert.equal(await $('.sf-request:visible').count(), 0);
    }
    await click('.sf-request');
    assert.equal(await text('.sf-kind'), 'Check my building');
    assert.equal(await primary.inputValue(), '', 'A failed lookup cannot reuse a previous parcel');
    // A different, unidentified building must not inherit another lot's details.
    const problems = [];
    function verify(value, description) {
      if (!value) problems.push(description);
    }
    verify(await $('.sf-notes').inputValue() === '' && await $('#email').inputValue() === '',
      'Unrelated failed search cannot inherit the previous lot’s note or contact');
    await contact();
    if (!await $('.sf-notes').isVisible()) await click('.sf-extra summary');
    await $('.sf-notes').fill('Check this address');
    await primary.fill(buildingAddress);
    await click('.sf-send');
    await visible('#form-message.success');
    assert.match(submissions.at(-1).message, /Check my building requested for 100 Test St.*\nOriginal lookup: not_found\nCheck this address/);
    assert.doesNotMatch(submissions.at(-1).message, /2025|0001/);
    for (const file of [sf, ab]) {
      const count = submissions.length;
      await visit(file);
      await click(file === sf ? '.nav-cta' : '.sf-ab-start');
      assert.ok((await $('#contact-title').boundingBox()).y >= (await $('.site-header').boundingBox()).height,
        'The sticky site menu leaves the direct quote title visible on ' + file);
      assert.equal(await $('#name').inputValue(), '');
      await contact();
      await click('.sf-portfolio');
      await $('#message').fill('1 Sample Ave\n2 Sample Ave');
      await click('.sf-send');
      assert.equal(submissions.length, count, 'A portfolio needs a primary address');
      assert.equal(await primary.getAttribute('aria-invalid'), 'true');
      await primary.fill(buildingAddress);
      await click('.sf-send');
      await visible('#form-message.success');
      assert.equal(submissions.length, count + 1);
      assert.equal(submissions.at(-1).building_address, buildingAddress);
      assert.match(submissions.at(-1).message, /Portfolio quote requested for 100 Test St.*\n1 Sample Ave\n2 Sample Ave/);
      assert.equal(submissions.at(-1).page_url, '', 'No local origins or campaign tokens');
      assert.equal(submissions.at(-1).source, file === sf ? 'website_contact_form_benchmarking' :
        'website_contact_form_california_benchmarking');
    }

    // Going Back through another service restores the same open quote,
    // without combining its contact with the California form.
    await visit(sf);
    await click('.nav-cta');
    await contact();
    await primary.fill('12 Previous St, San Francisco, CA');
    await $('#message').fill('Current year and last year');
    await click('.bm-siblings a[href="/benchmarking/ab-802"]');
    await click('.sf-ab-start');
    assert.equal(await text('.sf-kind'), 'AB 802 filing');
    assert.equal(await $('#email').inputValue(), '');
    await page.goBack();
    await visible('#contact-form');
    assert.equal(await $('#email').inputValue(), 'manager@example.com');
    assert.equal(await primary.inputValue(), '12 Previous St, San Francisco, CA');
    assert.equal(await $('#message').inputValue(), 'Current year and last year');
    // Checking a second building from the same page must not attach an
    // existing request's details to a new parcel or discard the request.
    await click('.sf-switch');
    await $('.sf-select').selectOption({ label: 'Review an incorrect listing' });
    await lookup('0001/002');
    await visible('.sf-parked button');
    await click('.sf-request');
    assert.equal(await primary.inputValue(), buildingAddress);
    assert.equal(await $('#email').inputValue(), '');
    assert.equal(await $('#message').inputValue(), '');
    await click('.sf-parked button');
    assert.equal(await text('.sf-kind'), 'Review an incorrect listing');
    assert.equal(await primary.inputValue(), '12 Previous St, San Francisco, CA');
    assert.equal(await $('#message').inputValue(), 'Current year and last year');
    assert.equal(await $('#email').inputValue(), 'manager@example.com');
    assert.ok(!await $('.sf-result').isVisible(), 'The other building’s status cannot accompany a restored draft');
    await visit(sf);
    await lookup('0001/002');
    await click('.sf-request');
    await contact();
    assert.ok(!await primary.isVisible(), 'Reuse the confirmed street first');
    for (const detail of ['address_incomplete', 'address_check_unavailable', 'area_unavailable']) {
      await page.route(homePath, route => route.request().method() !== 'POST' ? route.fallback() : route.fulfill({
        status: detail === 'address_check_unavailable' ? 503 : 422,
        headers: { 'Access-Control-Allow-Origin': '*' }, json: { detail },
      }));
      await click('.sf-send');
      if (detail === 'area_unavailable') {
        await page.waitForURL('**/waitlist?from=contact');
        assert.equal(new URL(page.url()).search, '?from=contact');
      } else {
        if (detail === 'address_incomplete') {
          await visible('#building_address-error');
          assert.ok(await primary.evaluate(el => document.activeElement === el), 'Follow the verifier to the revealed primary input');
          await primary.fill(buildingAddress + ' 94110');
        } else {
          await visible('#form-message.error');
          assert.match(await text('#form-message'), /try again/i);
        }
        assert.equal(await $('#email').inputValue(), 'manager@example.com');
        assert.equal(await text('.sf-kind'), 'Filing correction');
        assert.ok(await primary.isEditable() && !await $('#form-message.success').isVisible());
      }
      await page.unroute(homePath);
    }
    // The arithmetic and API response cases are independent of layout.
    const compare = async value => {
      await $('#eg-address').fill(value);
      await $('#eg-address').press('Enter');
      await page.waitForFunction(() => !document.querySelector('.eg-search').disabled);
    };
    await visit(guide);
    await visible('.eg-controls');
    await warning();
    await $('#eg-address').fill('1201 Golden');
    await options.first().waitFor();
    assert.equal(await options.count(), 1);
    await options.first().click();
    assert.equal(await $('#eg-address').inputValue(), '1201 GOLDEN GATE AVE');
    assert.equal(await options.count(), 0);
    await visit(guide);
    await click('.eg-compare');
    assert.equal(await text('.eg-rank'), '61st percentile');
    assert.match(await text('.eg-meaning'), /example/i, 'Distinguish the sample from a looked-up score');
    assert.match(await text('.eg-legend'), /Lower is better\s+Higher energy use/);
    const gradient = await $('.eg-scale .eg-track').evaluate(el => getComputedStyle(el).backgroundImage);
    assert.match(gradient, /^linear-gradient\(90deg/);
    await $('.eg-value').fill('1');
    assert.equal(await text('.eg-rank'), 'Below 1st percentile');
    await $('.eg-value').fill('1000');
    assert.equal(await text('.eg-rank'), 'Above 99th percentile');
    await $('.eg-value').fill('');
    assert.equal(await $('.eg-plot:visible').count(), 0);
    await $('.eg-value').fill('1001');
    assert.equal(await $('.eg-plot:visible').count(), 0);
    await $('.eg-value').fill('31.8');
    const peers = JSON.parse(await fs.readFile(path.join(root, 'assets/energy-2025.json'))).Multifamily;
    const expected = peers.reduce((sum, v) => sum + (v < 31.8 ? 1 : v === 31.8 ? 0.5 : 0), 0) * 100 / peers.length;
    assert.equal(await $('.eg-plot').evaluate(el => parseFloat(el.style.getPropertyValue('--rank'))), expected);
    await $('.eg-group').selectOption('Office');
    assert.match(await text('.eg-context'), /Office/);
    await click('.eg-reset');
    await click('.eg-method-link');
    assert.equal(await $('#eg-method').getAttribute('open'), '');
    await compare('100 Test St');
    assert.equal(await text('.eg-rank'), '61st percentile');
    assert.doesNotMatch(await text('.eg-result'), /\d+ reports/);
    assert.equal(await text('.eg-street'), '100 Test St');
    assert.match(await text('.eg-year'), /APN 0001\/002/);
    assert.equal(await text('.eg-change'), 'Change building');
    assert.ok(await $('.eg-result-help .bench-warning').isVisible());
    await warning();
    await $('#eg-address').fill('different');
    assert.equal(await $('.eg-plot:visible').count(), 0);
    await compare('lots');
    assert.equal(await $('.eg-matches button').count(), 2);
    await $('.eg-matches button').last().click();
    assert.match(await text('.eg-year'), /Earlier reading.*2024/);
    assert.match(await text('.eg-context'), /All SF buildings/);
    assert.match(await text('.eg-caution'), /broader group.*outside/);
    for (const [query, pattern] of [['not_found', /couldn’t match/], ['missing_data', /no usable/], ['unavailable', /unavailable/]]) {
      await compare(query);
      assert.match(await text('.eg-note'), pattern);
      assert.equal(await $('.eg-plot:visible').count(), 0);
    }
    await click('.eg-compare');
    await $('.eg-value').fill('35');
    assert.equal(await text('.eg-rank'), '61st percentile');

    // Exercise both layouts, distinct quote links and the mobile close control.
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await visit(guide);
      await visible('.eg-controls');
      await click('.eg-compare');
      await visible('.eg-plot');
      await capture('percentile-' + width);
      await compare('100 Test St');
      await click(width === 390 ? '.eg-help' : '.eg-quote');
      await page.waitForURL(origin + '/benchmarking#benchmarking-contact');
      await visible('#contact-form');
      verify(await primary.inputValue() === buildingAddress && await text('.sf-summary strong') === '100 Test St · APN 0001/002',
        'Keep the matched record and APN at ' + width);
      assert.ok(!await primary.isVisible() && !await $('#message').isVisible());
      await click('.sf-portfolio');
      await $('#message').fill('Existing portfolio');
      await contact();
      if (width === 390) await click('.sf-close');
      await click('.sf-comparison');
      await visible('.eg-controls');
      await compare('100 Test St');
      await click('.nav-cta');
      await visible('#contact-form');
      assert.equal(await $('#message').inputValue(), 'Existing portfolio');
      assert.equal(await $('#name').inputValue(), 'Test Manager');
    }

    await visit(guide);
    await visible('.eg-controls');
    await $('#eg-address').fill('missing_data');
    await click('.eg-search');
    await page.getByText(/no usable Site EUI/).waitFor();
    await click('.eg-compare');
    await $('.eg-value').fill('35');
    assert.doesNotMatch(await text('.eg-meaning'), /example/i, 'A manually supplied value may match the example');
    await click('.eg-help');
    await visible('#contact-form');
    verify(await primary.inputValue() === '101 Test St, San Francisco, CA' &&
      await text('.sf-summary strong') === '101 Test St · APN 0001/003', 'Keep the address and APN even without a reading');

    await contact();
    await click('.sf-comparison');
    await compare('100 Test St');
    await click('.eg-help');
    await visible('.sf-conflict');
    assert.match(await text('.sf-conflict'), /101 Test St.*100 Test St/);
    await click('.sf-start');
    assert.equal(await primary.inputValue(), buildingAddress);
    assert.equal(await $('#email').inputValue(), '');
    await click('.sf-parked button');
    assert.equal(await primary.inputValue(), '101 Test St, San Francisco, CA');
    assert.equal(await $('#email').inputValue(), 'manager@example.com');
    await click('.sf-proposal a');
    await page.goBack();
    verify(!await $('.sf-conflict').isVisible() && await primary.inputValue() === '101 Test St, San Francisco, CA',
    'Back to the quote must not replay an already resolved comparison handoff');

    await visit(guide);
    await compare('100 Test St');
    await page.evaluate(() => Object.defineProperty(window, 'sessionStorage', {
      get() { throw new DOMException('Disabled', 'SecurityError'); },
    }));
    await click('.eg-help');
    await visible('#contact-form');
    assert.equal(await primary.inputValue(), '', 'With storage blocked, ask for a fresh street');
    assert.equal(page.url(), origin + '/benchmarking#benchmarking-contact');

    // Follow a reporting ID directly and verify the intercepted quote, not just the chart.
    await visit(guide);
    await $('#eg-address').fill('0001/002-A');
    await click('.eg-search');
    await visible('.eg-found');
    await click('.eg-quote');
    await visible('#contact-form');
    await contact();
    assert.equal(await primary.inputValue(), buildingAddress, 'Direct reporting ID supplies its complete street');
    await click('.sf-send');
    await visible('#form-message.success');
    const inquiry = submissions.at(-1);
    verify(inquiry.message.includes('APN 0001/002-A') && inquiry.building_address === buildingAddress,
      'Direct reporting ID survives the submitted quote at a shared street address');
    assert.doesNotMatch(inquiry.page_url, /Test|0001/);

    await visit(guide);
    await $('#eg-address').fill('no-parcel');
    await click('.eg-search');
    await visible('.eg-found');
    await click('.eg-help');
    await visible('#contact-form');
    assert.equal(await text('.sf-summary strong'), '100 Test St', 'No parcel label without a returned APN');

    await visit(sf);
    await lookup('0001/002');
    await click('.sf-request');
    await click('.sf-comparison');
    await visible('.eg-controls');
    await click('.eg-help');
    await visible('#contact-form');
    verify(await primary.inputValue() === buildingAddress && await text('.sf-kind') === 'Filing correction',
      'An untouched quote keeps the selected building and service on a comparison round trip');
    assert.equal(await $('#name').inputValue(), '');
    const quoteMessage = () => $('#contact-form').evaluate(form => new FormData(form).get('message'));
    await click('.sf-edit');
    await primary.fill('100 Test Street, San Francisco, CA');
    verify((await quoteMessage()).includes('APN 0001/002'), 'A restored APN survives expanding St to Street');
    await primary.fill(replacement);
    const restored = await quoteMessage();
    verify(restored.includes('requested for ' + replacement) && !/100 Test|0001/.test(restored),
      'Editing a restored quote replaces its parcel');
    await primary.fill(buildingAddress);
    await contact();
    await click('.sf-send');
    await visible('#form-message.success');
    verify(submissions.at(-1).message.includes('Filing correction requested for ' + buildingAddress) &&
      submissions.at(-1).message.includes('APN 0001/002'),
      'A recovered quote sends the parcel selected before comparison');

    await visit(sf);
    await lookup('0001/004');
    await click('.sf-request');
    await click('.sf-edit');
    await primary.fill('100 North Test Avenue Southwest, Apt 9, San Francisco, CA 94110');
    verify((await quoteMessage()).includes('APN 0001/004'), 'Expanded directions and suffix keep the selected APN');
    for (const other of ['102 N Test Ave SW', '100 S Test Ave SW', '100 N Test St SW', '100 N Test Ave SE']) {
      await primary.fill(other + ', San Francisco, CA');
      assert.doesNotMatch(await quoteMessage(), /APN|City record/);
    }

    await visit(sf);
    await lookup('9999/099');
    await click('.sf-request');
    await primary.fill(buildingAddress);
    await click('.sf-comparison');
    await visible('.eg-controls');
    await click('.eg-help');
    await visible('#contact-form');
    verify((await quoteMessage()).includes('Original lookup: 9999/099'), 'Retain failed APN in a draft');
    await click('.sf-portfolio');
    const failedLookup = await quoteMessage();
    verify(failedLookup.includes('requested for ' + buildingAddress) && failedLookup.includes('Original lookup: 9999/099'),
      'Retain failed APN as context in a portfolio');

    await visit(sf);
    await click('.nav-cta');
    await click('.sf-comparison');
    await visible('.eg-controls');
    await click('.eg-help');
    await visible('#contact-form');
    assert.equal(await $('#message').inputValue(), '', 'An empty quote stays empty after a comparison round trip');
    assert.equal(await text('.sf-kind'), 'Annual filing service');
    assert.ok(!await $('#quote-by-email').isVisible(), 'Working form hides the email fallback');

    // A Back restore from the page cache resumes the very same form. Simulate
    // the persisted event since Playwright disables this browser cache by default.
    await contact();
    await click('.sf-extra summary');
    await $('.sf-notes').fill('Earlier notes');
    const saved = await page.evaluate(() => {
      const link = document.querySelector('.sf-comparison');
      link.addEventListener('click', event => event.preventDefault(), { once: true });
      link.click();
      const value = sessionStorage.getItem('cohi.draft.' + document.querySelector('#contact-form').dataset.contactSource);
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      return JSON.parse(value)?.data.notes;
    });
    assert.equal(saved, 'Earlier notes');
    assert.equal(await $('#email').inputValue(), 'manager@example.com', 'Restoring the live page keeps the current form');
    await $('#email').fill('updated@example.com');
    await $('.sf-notes').fill('Newer notes');
    await page.reload();
    verify(await $('#email').inputValue() !== 'manager@example.com' && await $('.sf-notes').inputValue() !== 'Earlier notes',
      'Reload after a cached Back must not restore the superseded comparison draft');

    // Exercise partial asset loads and out-of-order responses without sending real leads.
    async function checkRing(selector) {
      const button = $(selector);
      await button.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      const ratio = await button.evaluate(el => {
        const style = getComputedStyle(el);
        if (!el.matches(':focus-visible') || style.outlineStyle === 'none' || !parseFloat(style.outlineWidth)) return 0;
        const light = color => {
          const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(n => n / 255)
            .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
          return .2126 * r + .7152 * g + .0722 * b;
        };
        const surface = el.closest('.sfw-shell, .sf-outro, .eg-outro, .sf-message, .sf-line');
        const background = surface && getComputedStyle(surface).backgroundColor;
        // The other buttons sit on the light page gradient.
        const bg = background && background !== 'rgba(0, 0, 0, 0)' ? light(background) : light(getComputedStyle(document.body).backgroundColor);
        const fg = light(style.outlineColor);
        return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
      });
      verify(ratio >= 3, selector + ' focus ring contrast ' + ratio.toFixed(2));
    }
    await visit(sf);
    await checkRing('.sf-check');
    await checkRing('.sfw-quote');
    await checkRing('.sf-outro .sf-main');
    await lookup('correction');
    await checkRing('.sf-request');
    await click('.sf-request');
    await checkRing('.sf-send');
    await visit(ab);
    await checkRing('.sf-ab-start');
    await visit(guide);
    await checkRing('.eg-search');
    await checkRing('.eg-outro .sf-main');

    for (const file of [sf, ab, guide]) {
      await visit(file + '?keyboard=1');
      await page.keyboard.press('Tab');
      const skip = await page.evaluate(() => document.activeElement.matches('a[href="#main"]')
        && document.activeElement.getBoundingClientRect().top >= 0);
      verify(skip, file + ' first Tab exposes the skip link');
      if (skip) {
        await page.keyboard.press('Enter');
        verify(await page.evaluate(() => document.activeElement.id === 'main'), file + ' skip link focuses main');
      }
    }
    const brokenAssets = url => ['/script.js', '/benchmarking.css'].includes(url.pathname);
    const blocked = new Set();
    await page.route(brokenAssets, route => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.abort();
    });
    for (const file of [sf, ab]) {
      blocked.clear();
      // A hash-only visit can reuse the previous form and both loaded assets.
      await visit(file + '?offline=1#benchmarking-contact');
      assert.deepEqual([...blocked].sort(), ['/benchmarking.css', '/script.js']);
      assert.equal(await page.evaluate(() => typeof resolveAppOrigin), 'undefined');
      await visible('#contact-form');
      const safe = await $('#contact-form').evaluate(form => {
        const trap = form.querySelector('#reference_code');
        return {
          post: form.method === 'post',
          offscreen: trap.parentElement.style.left === '-9999px' && trap.getBoundingClientRect().right <= 0,
          prevented: !form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
        };
      });
      verify(safe.post && safe.prevented, file + ' must prevent native submission if script.js fails');
      verify(safe.offscreen, file + ' keeps the honeypot offscreen without the page stylesheet');
      verify((await text('#form-message')).includes('contact@cohi.energy'), file + ' offers email if sending is unavailable');
    }
    await page.unroute(brokenAssets);

    await visit(sf);
    await click('.sf-portfolio');
    await $('#message').fill('1 Sample Ave\n2 Sample Ave');
    await lookup('100 Test St');
    await click('.sf-request');
    verify(await $('#message').isVisible() && (await $('#message').inputValue()).includes('2 Sample Ave'),
      'A typed portfolio remains editable when opening a building quote');
    const single = await $('#contact-form').evaluate(form => new FormData(form).get('message'));
    verify(single.includes('Annual filing service requested for 100 Test St') && single.includes('1 Sample Ave\n2 Sample Ave'),
      'A building quote includes the typed description');
    await click('.sf-switch');
    await $('.sf-select').selectOption({ label: 'Portfolio quote' });
    verify(await $('#message').isVisible() && !await $('.sf-result').isVisible(), 'Portfolio switch opens the editable list');
    await contact();
    await click('.sf-send');
    await visible('#form-message.success');
    const portfolio = submissions.at(-1);
    verify(portfolio.message.includes('100 Test St'), 'Portfolio retains the selected address alongside earlier text');
    verify(portfolio.message.includes('1 Sample Ave\n2 Sample Ave') && portfolio.building_address === buildingAddress,
      'Portfolio switch sends the saved list and the primary address');

    await visit(sf);
    await lookup('0001/002');
    await click('.sf-request');
    await click('.sf-switch');
    await $('.sf-select').selectOption({ label: 'Portfolio quote' });
    const firstAddress = await $('#message').inputValue();
    const selectedLot = '100 Test St · APN 0001/002';
    verify(firstAddress === selectedLot, 'The portfolio starts with the selected building and parcel');
    await $('#message').fill(firstAddress + '\n200 Test St');
    await lookup('100 Test St');
    await click('.sf-request');
    await click('.sf-portfolio');
    verify(await $('#message').inputValue() === selectedLot + '\n200 Test St', 'Returning to a portfolio lists each parcel once');
    await contact();
    await click('.sf-send');
    await visible('#form-message.success');
    verify(submissions.at(-1).message.includes(selectedLot + '\n200 Test St'), 'The portfolio sends both buildings and the APN');

    await visit(sf);
    await lookup('no-parcel');
    await click('.sf-portfolio');
    assert.equal(await $('#message').inputValue(), '100 Test St', 'A street-only result has no invented parcel');
    await lookup('0001/002');
    await click('.sf-portfolio');
    verify(await $('#message').inputValue() === selectedLot, 'Fill in a missing parcel without duplicating the address');
    const otherLot = '100 Test St · APN 0001/003';
    await $('#message').fill(otherLot);
    await lookup('0001/002');
    await click('.sf-portfolio');
    verify(await $('#message').inputValue() === selectedLot + '\n' + otherLot,
      'Keep distinct parcels when their street addresses coincide');

    await visit(sf);
    await click('.nav-cta');
    await $('#message').fill('Three buildings on Main');
    await contact();
    await lookup('77 Side St');
    await click('.sf-request');
    await click('.sf-comparison');
    await visible('.eg-controls');
    await click('.eg-help');
    await visible('#contact-form');
    verify((await $('#message').inputValue()).includes('Three buildings on Main'),
      'Comparison round trip preserves typed details after lookup');

    // Current-page navigation must keep all fields, even with campaign parameters.
    for (const file of [sf, ab]) {
      await visit(file + '?utm_source=fixture#benchmarking-contact');
      await contact();
      await primary.fill(buildingAddress);
      await $('#message').fill('Both years');
      await click('.sf-extra summary');
      await $('#phone').fill('4155550101');
      await $('.sf-notes').fill('Manager on site');
      const values = () => $('#contact-form').evaluate(form =>
        [...form.querySelectorAll('input:not([type=hidden]),textarea,select')].map(field => field.value));
      const before = await values();
      await click('.bm-siblings [aria-current="page"]');
      verify(await $('#contact-form').isVisible() && JSON.stringify(before) === JSON.stringify(await values()),
        file + ' keeps the quote on the current page');
    }
    // A street can cover two parcels. Neither a different lot nor a different
    // street should inherit notes. A same-parcel recheck is covered above.
    for (const parcel of ['0001/003', '0001/004']) {
      await visit(sf);
      await lookup('0001/002');
      await click('.sf-request');
      await contact();
      await click('.sf-extra summary');
      await $('.sf-notes').fill('Roof on lot two');
      await click('.sf-change');
      await lookup(parcel);
      await click('.sf-request');
      verify(await $('#email').inputValue() === '' && !(await quoteMessage()).includes('Roof on lot two')
        && (await quoteMessage()).includes('APN ' + parcel), 'Separate notes for ' + parcel);
      if (!await $('.sf-parked button').isVisible()) {
        problems.push('Missing previous lot after changing to ' + parcel);
        continue;
      }
      await click('.sf-parked button');
      verify((await quoteMessage()).includes('APN 0001/002') && await $('.sf-notes').inputValue() === 'Roof on lot two'
        && await text('.sf-kind') === 'Filing correction', 'Recover the original lot and service after ' + parcel);
    }
    await visit(sf);
    await click('.nav-cta');
    await primary.fill('10 Earlier St, San Francisco, CA');
    await $('#message').fill('Earlier request');
    await lookup('0001/002');
    await click('.sf-portfolio');
    await $('#message').fill('Second portfolio');
    await lookup('0001/004');
    await click('.sf-request');
    await click('.sf-parked button');
    verify(await $('#message').inputValue() === 'Second portfolio', 'Recover the second of three requests');
    await click('.sf-parked button');
    verify(await $('#message').inputValue() === 'Earlier request', 'Recover the first of three requests');

    // A late lookup may finish even if the browser has already sent an abort.
    await visit(guide);
    await compare('100 Test St');
    await click('.eg-help');
    await visible('#contact-form');
    await contact();
    await page.evaluate(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = (url, options) => String(url).endsWith('/benchmarking/lookup') ? new Promise(resolve => {
        window.finishLookup = () => resolve(Response.json({
          outcome: 'matched', address: '200 Other St', apn: '0001/004', year: 2025, status: 'Complied',
        }));
      }) : fetch(url, options);
    });
    await $('#sf-address').fill('0001/004');
    await $('#sf-address').press('Enter');
    await page.waitForFunction(() => Boolean(window.finishLookup));
    await click('.nav-cta');
    const pendingContact = '**/api/contact/submissions';
    let releaseQuote;
    const holdQuote = new Promise(resolve => { releaseQuote = resolve; });
    await page.route(pendingContact, async route => {
      if (route.request().method() === 'POST') await holdQuote;
      await route.fallback();
    });
    await click('.sf-send');
    await visible('.sf-send:disabled');
    await page.evaluate(() => window.finishLookup());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    verify(await primary.inputValue() === buildingAddress && await $('#email').inputValue() === 'manager@example.com'
      && !await $('.sf-result').isVisible(), 'Late lookup must leave the pending quote untouched');
    releaseQuote();
    await visible('#form-message.success');
    verify(!await $('.sf-result').isVisible() && submissions.at(-1).building_address === buildingAddress,
      'Confirm only the submitted building');
    await page.unroute(pendingContact);

    await visit(sf);
    await lookup('100 Test St');
    await click('.sf-request');
    await contact();
    let finish;
    const wait = new Promise(resolve => { finish = resolve; });
    const contactPath = '**/api/contact/submissions';
    await page.route(contactPath, async route => {
      if (route.request().method() === 'POST') await wait;
      await route.fallback();
    });
    await click('.sf-send');
    await page.waitForSelector('.sf-send:disabled');
    verify(await $('.sf-change').isDisabled() && await $('.sf-switch').isDisabled() && !await $('#email').isEditable(),
      'Pending quote locks its building, service and draft');
    await $('.sf-portfolio').evaluate(link => link.click());
    verify(await $('.sf-result').isVisible() && await text('.sf-kind') === 'Annual filing service',
      'Portfolio link cannot change a pending quote');
    finish();
    await visible('#form-message.success');
    await page.unroute(contactPath);
    await click('.sf-change');
    await lookup('upcoming');
    await click('.sf-request');
    verify(!await $('#form-message.success').isVisible() && await $('#email').isEditable(),
      'New building must not inherit the last confirmation');

    let release;
    const reference = new Promise(resolve => { release = resolve; });
    const pathToPeers = '**/assets/energy-2025.json?v=2026-12-14';
    await page.route(pathToPeers, async route => {
      await reference;
      await route.fallback();
    });
    await visit(guide);
    await compare('missing_data');
    assert.ok(!await $('.eg-plot').isVisible(), 'Do not display a sample for a missing reading while the reference loads');
    await $('#eg-address').fill('revised');
    await click('.eg-search');
    await visible('.eg-found');
    assert.equal(await text('.eg-rank'), '9th percentile', 'Show the server result while the reference is delayed');
    release();
    await visible('.eg-manual');
    verify(await text('.eg-rank') === '61st percentile', 'Late 2025 reference must update the selected reading');
    verify((await text('.eg-context')).includes('Dec 2026 reference'), 'Identify the fixed reference when a live percentile differs');
    await page.unroute(pathToPeers);
    await $('#eg-address').fill('ambiguous');
    await $('#eg-address').press('Enter');
    await page.waitForFunction(() => !document.querySelector('.eg-search').disabled);
    verify((await text('.eg-note')).includes('couldn’t match'), 'No choices means no invented comparison');
    await $('#eg-address').fill('lots');
    await click('.eg-search');
    await $('.eg-matches button').last().click();
    await click('.eg-help');
    await visible('#contact-form');
    verify((await text('.sf-summary strong')).includes('100 Test St · APN 0001/003'),
      'The selected reporting ID must reach the quote');
    const unavailableLookup = url => url.pathname === '/benchmarking.js';
    await page.route(unavailableLookup, route => route.abort());
    await visit(guide + '?manual-only');
    assert.equal(await page.evaluate(() => typeof window.cohiComparison), 'undefined');
    await warning();
    await visible('.eg-controls').catch(() => problems.push('Manual EUI remains usable without the address script'));
    if (await $('.eg-controls').isVisible()) {
      await click('.eg-compare');
      await $('.eg-value').fill('1');
      verify(await text('.eg-rank') === 'Below 1st percentile', 'Manual EUI works with an unavailable lookup');
    }
    for (const file of [sf, ab]) {
      await visit(file + '?no-form-script#benchmarking-contact');
      verify(await $('#quote-by-email a[href="mailto:contact@cohi.energy"]').isVisible(),
        file + ' quote link provides email when the form script fails');
    }
    await page.unroute(unavailableLookup);
    assert.deepEqual(problems, [], 'Quote and comparison regression checks');

    const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 660 } });
    await plain.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    for (const file of [sf, ab, guide]) {
      await plain.goto(origin + '/' + file);
      assert.ok(await plain.locator('h1').isVisible());
      assert.ok(await plain.locator('.footer-mail').isVisible());
      assert.ok(await plain.locator(file === sf ? '.sf-faqs' : file === ab ? '.sf-ab-rules' : '.eg-figure').isVisible());
      if (file === guide) {
        assert.equal(await plain.locator('.eg-rank').innerText(), '61st percentile');
        assert.match(await plain.locator('.eg-plot').getAttribute('style'), /--rank:60\.56338028%/);
      } else assert.ok(await plain.locator('#quote-by-email').isVisible());
    }
    await plain.close();
    await page.clock.setFixedTime(new Date('2027-01-01T07:59:59Z'));
    await visit(sf);
    assert.ok(await $('.sf-greeting').isVisible());
    await page.clock.setFixedTime(new Date('2027-01-01T08:00:00Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    assert.equal(await $('.sf-greeting').isVisible(), false);
    await visit(ab);
    assert.equal(await $('.sf-greeting').isVisible(), false);
    // The filing guide, and the not-found page opened from a nested path:
    // styled, no sideways scroll at any width, and every local link resolves.
    // 404.html names its files from the root, so from /sf/... its heading
    // still takes the shared heading family.
    for (const [file, url, status] of [
      ['benchmarking/guide.html', `${origin}/benchmarking/guide.html`, 200],
      ['404.html', `${origin}/sf/no-such-page`, 404],
    ]) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      const response = await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
      assert.equal(response.status(), status, `${file}: answers ${status}`);
      if (status === 200) assert.equal(page.url(), url.replace(/\.html$/, ''), `${file}: shows its short address`);
      assert.equal(await page.locator('h1').count(), 1, `${file}: one heading`);
      assert.equal((await headingStyle(page.locator('h1'))).fontFamily, homeHeroStyle.fontFamily, `${file}: styled with the shared heading family`);
      // Every hero carries a blurring glass layer at z-index 0; the copy must
      // be lifted above it or it reads as frosted over.
      const lifted = await page.locator('.hero > *, .sf-guide .sf-flow').first().evaluate(el => {
        const style = getComputedStyle(el);
        return !el.closest('.hero') || (style.position !== 'static' && Number(style.zIndex) >= 1);
      });
      assert.ok(lifted, `${file}: the hero copy sits above the hero's glass layer`);
      for (const width of [1440, 960, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file}: no overflow at ${width}px`);
        // A short page still ends with its footer at the bottom of the window.
        const footerBottom = await page.locator('footer').evaluate(el => el.getBoundingClientRect().bottom + scrollY);
        assert.ok(footerBottom >= 900 - 1, `${file}: footer ends at ${Math.round(footerBottom)}px of a 900px window at ${width}px`);
        if (width === 1440 || width === 390) await capture(file.replace('/', '-').replace('.html', '-') + width);
      }
      // Same-page anchors (the skip link) are not destinations.
      const here = page.url().split('#')[0];
      const pageLinks = await page.locator('a[href]').evaluateAll(links => links.map(link => link.href));
      for (const href of new Set(pageLinks.filter(link => link.startsWith(origin) && link.split('#')[0] !== here).map(link => link.split('#')[0]))) {
        assert.equal((await page.request.get(href)).status(), 200, `${file}: working local destination ${href}`);
      }
    }
    // The phone sits under the email in every footer, in the same text size.
    for (const url of [origin, `${origin}/${sf}`, `${origin}/sf/no-such-page`]) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(url);
        const [mail, phone, legal] = await Promise.all(['.footer-mail', '.footer-phone', '.footer-legal'].map(selector =>
          $(selector).evaluate(el => {
            const box = el.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, right: box.right, left: box.left, size: getComputedStyle(el).fontSize };
          })));
        const label = `${url} at ${width}: `;
        assert.equal(phone.size, mail.size, label + 'phone and email share a text size');
        assert.ok(phone.top >= mail.bottom - 1 && legal.top >= phone.bottom - 1, label + 'email, phone and privacy link stack');
        assert.ok(Math.abs(phone.right - mail.right) < 1 || Math.abs(phone.left - mail.left) < 1, label + 'phone lines up with the email');
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${origin}/benchmarking-brochure.html`);
    assert.equal(await page.locator('.brochure-page').count(), 1, 'Brochure contains one print page');
    assert.equal(await page.locator('.brochure-contact a').getAttribute('href'), 'https://cohi.energy/benchmarking#benchmarking-contact', 'Brochure inquiries reach the dedicated form');
    const brochureHeading = await headingStyle(page.locator('h1'));
    assert.equal(brochureHeading.fontFamily, homeHeroStyle.fontFamily, 'Brochure uses the website heading family');
    assert.equal(brochureHeading.fontWeight, homeHeroStyle.fontWeight, 'Brochure uses the website heading weight');
    async function checkPrograms() {
      const sf = page.getByRole('region', { name: 'San Francisco EBO', exact: true });
      const state = page.getByRole('region', { name: 'California AB 802', exact: true });
      assert.equal(await sf.count(), 1, 'Identify the SF reporting program separately');
      assert.equal(await state.count(), 1, 'Identify the statewide reporting program separately');
      assert.match(await sf.textContent(), /May 1/);
      assert.match(await state.textContent(), /June 1/);
      assert.match(await state.textContent(), /more than 50,000/i, 'State threshold is strictly greater than 50,000 sq ft');
    }
    await checkPrograms();
    const pdfHref = await page.getByRole('link', { name: 'Download PDF' }).getAttribute('href');
    const pdf = await page.request.get(new URL(pdfHref, page.url()).href);
    assert.equal(pdf.status(), 200, 'Brochure PDF is downloadable');
    assert.equal((await pdf.body()).subarray(0, 5).toString(), '%PDF-', 'Download is a PDF');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Brochure fits ${width}px`);
    }
    await page.emulateMedia({ media: 'print' });
    const printHeight = await page.locator('.brochure-page').evaluate(el => el.getBoundingClientRect().height);
    assert.ok(printHeight <= 1056, `Brochure must fit a single Letter page, got ${printHeight}px`);
    assert.deepEqual(errors, [], 'No uncaught browser errors');
    console.log('PASS: heading typography, service page layout, benchmarking form validation/delivery/retry, navigation, responsive menu, destinations, and one-page brochure');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
