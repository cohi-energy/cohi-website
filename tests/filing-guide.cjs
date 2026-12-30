// Run in the frontend image with the same mounts as benchmarking.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { createServer } = require('./serve.cjs');

const chapters = [
  'who-files', 'deadline', 'listing', 'prepare', 'pge', 'property', 'data',
  'parcel', 'report', 'preview', 'send', 'sent-back', 'next', 'resources',
];
const fonts = [
  ['Plus Jakarta Sans', 'plus-jakarta-sans/PlusJakartaSans-Variable.ttf'],
  ['Inter', 'inter/Inter-Variable.ttf'],
  ['Geist Mono', 'geist-mono/GeistMono-Variable.ttf'],
];

(async () => {
  const server = createServer(path.resolve(__dirname, '../../brand/fonts'));
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const guide = origin + '/benchmarking/guide';
    const errors = [];
    const local = async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET') errors.push('Unexpected request to ' + url.pathname);
      if (url.hostname === 'fonts.googleapis.com') {
        const css = fonts.map(([family, file]) =>
          `@font-face { font-family: '${family}'; src: url('${origin}/__fonts/${file}'); font-weight: 100 900; }`
        ).join('\n');
        return route.fulfill({ contentType: 'text/css', body: css });
      }
      if (url.origin !== origin || request.method() !== 'GET') return route.abort();
      if (url.pathname === '/config.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
      return route.continue();
    };
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true });
    page.setDefaultTimeout(3500);
    await page.route('**/*', local);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(guide + '#preview');
    await page.evaluate(() => document.fonts.ready);
    const $ = selector => page.locator(selector);

    assert.equal(await $('link[rel="canonical"]').getAttribute('href'), 'https://cohi.energy/benchmarking/guide');
    assert.deepEqual(await $('article > section').evaluateAll(items => items.map(item => item.id)), chapters);
    assert.deepEqual(await $('#contents a').evaluateAll(links => links.map(link => link.hash.slice(1))), chapters);
    assert.deepEqual(await $('#start-here a').evaluateAll(links => links.map(link => link.hash)),
      ['#prepare', '#report', '#sent-back', '#listing']);
    assert.equal(await $('main form').count(), 0);
    assert.equal(await $('main fieldset').count(), 2);
    assert.equal(await $('#prepare').getByRole('checkbox').count(), 6);
    assert.equal(await $('#preview').getByRole('checkbox').count(), 8);
    assert.equal(await $('main input[type=checkbox]').evaluateAll(items => items.every(item =>
      item.labels.length === 1 && item.labels[0].textContent.trim())), true);
    const quote = '/benchmarking#benchmarking-contact';
    for (const [id, destination] of Object.entries({
      listing: quote + '?service=listing', data: quote + '?service=annual', 'sent-back': quote + '?service=correction',
      'guide-help': quote + '?service=annual', prepare: '/benchmarking#filing-options', next: '/benchmarking#filing-options',
    })) assert.equal(await $('#' + id + ' a[href="' + destination + '"]').count(), 1, id);
    assert.equal(await $('main a[href^="#"]').evaluateAll(links => links.every(link =>
      document.getElementById(link.hash.slice(1)))), true, 'Guide anchors resolve');

    const checkLanding = async id => {
      await page.waitForFunction(target => {
        const top = document.getElementById(target).getBoundingClientRect().top;
        return top >= document.querySelector('.site-header').getBoundingClientRect().bottom && top < innerHeight;
      }, id);
    };
    await checkLanding('preview');
    for (const width of [1440, 1366, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const rail = $('#contents details');
      await page.waitForFunction(wide => document.querySelector('#contents details').open === wide, width >= 960);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
      if (width === 320 || width === 1366) {
        if (width === 320) await rail.locator('summary').tap();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        for (const id of chapters) {
          const link = $('#contents a[href="#' + id + '"]');
          await link.click();
          await checkLanding(id);
          if (width === 1366) await $('#contents a[aria-current="location"][href="#' + id + '"]').waitFor();
        }
        // Back restores the last scroll position. On a phone, choosing from the
        // index scrolls away from the current chapter before the link is followed.
        await page.goto(guide + '#next');
        await checkLanding('next');
        await page.goto(guide + '#resources');
        await checkLanding('resources');
        await page.goBack();
        await checkLanding('next');
        for (const id of ['steps', 'related', 'guide-help']) {
          await page.goto(guide + '#' + id);
          await checkLanding(id);
        }
        if (width === 320) await rail.locator('summary').press('Enter');
      }
    }
    await $('.sf-top .sf-main').tap();
    await checkLanding('contents');
    assert.equal(await $('#contents a:visible').count(), 14);
    await $('#start-here a').first().tap();
    await checkLanding('prepare');
    const first = page.getByRole('checkbox').first();
    await first.press('Space');
    assert.ok(await first.isChecked());
    await $('#preview label').last().tap();
    assert.equal(await $('input:checked').count(), 2);

    // Inspect the same DOM and checked states Chromium will print, without an OS dialog.
    await page.evaluate(() => { window.print = () => { window.printRequested = true; }; });
    await page.getByRole('button', { name: 'Print both checklists' }).last().click();
    assert.equal(await page.evaluate(() => window.printRequested), true);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await $('main input:visible').count(), 14);
    assert.equal(await $('main input:checked:visible').count(), 2);
    assert.equal(await $('main button:visible, .site-header:visible, .site-footer:visible, #data:visible').count(), 0);
    const pdf = await page.pdf({ format: 'Letter', preferCSSPageSize: true });
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 1, 'Both checklists fit one sheet');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.ok(await $('#data').isVisible(), 'Ordinary browser printing still includes the guide');
    await page.emulateMedia({ media: 'screen' });
    await page.reload();
    assert.equal(await $('input:checked').count(), 0, 'Checklists reset on reload');
    // Reload restores the position of the last tapped box. A new visit tests
    // whether a saved link opens the right chapter after the mobile index folds.
    await page.goto('about:blank');
    await page.goto(guide + '#prepare');
    await page.evaluate(() => document.fonts.ready);
    await checkLanding('prepare');
    assert.deepEqual(errors, []);

    const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 320, height: 640 } });
    plain.setDefaultTimeout(3500);
    await plain.route('**/*', local);
    for (const suffix of ['', '.html']) {
      const legacy = origin + '/sf-benchmarking-guide' + suffix;
      for (const id of ['who-files', 'deadline', 'sent-back', 'steps', 'related', 'guide-help']) {
        await page.goto(legacy + '#' + id, { waitUntil: 'commit' });
        await page.waitForURL(guide + '#' + id);
        assert.equal(await page.locator('#' + id).count(), 1);
        await plain.goto(legacy + '#' + id);
        await plain.locator('a[href="/benchmarking/guide#' + id + '"]').click();
        // The URL can update before the script-free guide has finished parsing.
        await plain.waitForURL(guide + '#' + id, { waitUntil: 'domcontentloaded' });
        assert.equal(plain.url(), guide + '#' + id);
        assert.equal(await plain.locator('#' + id).count(), 1);
      }
    }
    await plain.goto(guide + '#sent-back');
    assert.equal(await plain.locator('article > section:visible').count(), 14);
    assert.equal(await plain.getByRole('checkbox').count(), 14);
    assert.equal(await plain.getByRole('button', { name: 'Print both checklists' }).count(), 0);
    const summary = plain.locator('#contents summary');
    await summary.press('Enter');
    assert.equal(await plain.locator('#contents a:visible').count(), 0);
    await summary.press('Enter');
    await plain.locator('#contents a').first().press('Enter');
    assert.equal(new URL(plain.url()).hash, '#who-files');
    await plain.getByRole('checkbox').first().check();
    assert.ok(await plain.getByRole('checkbox').first().isChecked());
    await plain.close();

    // The self-service decision is part of SF filing. Reach it from the guide
    // and verify that both choices remain actionable in a narrow viewport.
    await $('#prepare a[href="/benchmarking#filing-options"]').click();
    await page.waitForURL(origin + '/benchmarking#filing-options');
    await checkLanding('filing-options');
    const choices = $('#filing-options article');
    assert.equal(await choices.count(), 2);
    assert.match(await choices.first().innerText(), /Recommended/i);
    assert.equal(await choices.first().locator('a').getAttribute('data-service'), 'annual');
    assert.equal(await choices.first().locator('a').getAttribute('href'), '#benchmarking-contact');
    assert.equal(await choices.last().locator('a').getAttribute('href'), '/benchmarking/guide');
    for (const width of [320, 390, 768, 1024, 1366, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const [service, diy] = await choices.evaluateAll(items => items.map(item => {
        const rect = item.getBoundingClientRect();
        const button = item.querySelector('a').getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, fits: item.scrollWidth <= item.clientWidth &&
          rect.left >= 0 && rect.right <= innerWidth && button.height >= 44 };
      }));
      assert.ok(service.fits && diy.fits, 'Filing options at ' + width);
      if (width < 400) assert.ok(diy.top >= service.bottom);
      if (width >= 1024) assert.equal(diy.top, service.top);
    }
    const checkService = async id => {
      await $('#contact-form .sf-kind').waitFor();
      assert.equal(await $('.sf-select').inputValue(), id);
      assert.equal(await $('.sf-kind').innerText(), await $('.sf-select option:checked').textContent());
    };
    await choices.first().locator('a').press('Enter');
    await checkService('annual');
    await choices.last().locator('a').click();
    await page.waitForURL(guide);
    await $('#data a[data-cta-destination="contact_form"]').click();
    await checkService('annual');
    await choices.last().locator('a').click();
    await $('#listing a[data-cta-destination="contact_form"]').click();
    await checkService('listing');
    await $('#name').fill('Example Manager');
    await choices.last().locator('a').click();
    await $('#sent-back a[data-cta-destination="contact_form"]').click();
    await $('.sf-conflict .sf-start').click();
    await checkService('correction');
    await $('#name').fill('Example Reviewer');
    await choices.last().locator('a').click();
    await $('#guide-help a[data-cta-destination="contact_form"]').click();
    await $('.sf-conflict .sf-start').click();
    await checkService('annual');
    assert.equal(await $('#name').inputValue(), '', 'Annual request starts separately from a correction');
    await $('.sf-parked button').click();
    await checkService('correction');
    assert.equal(await $('#name').inputValue(), 'Example Reviewer');
    await $('.sf-parked button').click();
    await checkService('listing');
    assert.equal(await $('#name').inputValue(), 'Example Manager', 'The guide trip preserves the earlier draft');
    assert.deepEqual(errors, []);
    console.log('PASS: 14 chapters, four shortcuts, bookmarks, touch, keyboard, Letter checklists, script-free reading, both filing choices and draft recovery');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
