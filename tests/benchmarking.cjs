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
    let acceptSubmission = false;
    // Keep smoke checks independent of analytics and optional external services.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/contact/submissions') {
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
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const adSuffix = '?utm_source=google&gclid=test-click#benchmarking-contact';
    for (const slug of ['benchmarking', 'ca-benchmarking']) {
      await page.goto(`${origin}/${slug}.html${adSuffix}`);
      assert.equal(page.url(), `${origin}/${slug}${adSuffix}`, 'Keep ad attribution and the form anchor on legacy URLs');
      assert.equal(await page.evaluate(() => performance.getEntriesByType('navigation')[0].name.split('?')[0]),
        `${origin}/${slug}.html`, 'Normalize before analytics without loading a second document');
    }
    for (const oldPath of ['/california-ab-802-benchmarking', '/california-ab-802-benchmarking.html']) {
      await page.goto(origin + oldPath + adSuffix, { waitUntil: 'commit' });
      await page.waitForURL(origin + '/ca-benchmarking' + adSuffix, { timeout: 5000 });
      assert.equal(await page.locator('h1').textContent(), 'California AB 802 Energy Benchmarking Services');
      assert.equal(await page.locator('#benchmarking-contact').count(), 1);
    }
    const noScript = await browser.newPage({ javaScriptEnabled: false });
    await noScript.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await noScript.goto(origin + '/california-ab-802-benchmarking.html', { waitUntil: 'commit' });
    await noScript.waitForURL(origin + '/ca-benchmarking', { timeout: 5000 });
    await noScript.close();
    await page.goto(origin + '/sf/benchmarking/index.html' + adSuffix, { waitUntil: 'commit' });
    await page.waitForURL(origin + '/benchmarking' + adSuffix);
    assert.equal(await page.locator('h1').textContent(), 'San Francisco Energy Benchmarking Services');
    // The conversion-layout rules are collected, so one run reports every broken one.
    const broken = [];
    const rule = (ok, message) => { if (!ok) broken.push(message); };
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
    assert.equal(await page.getByRole('textbox', { name: 'Address', exact: true }).count(), 1, 'The homepage keeps its address field');
    const homeCardLinkInk = await page.locator('.plan-card-copy a').first().evaluate(el => getComputedStyle(el).color);
    const headingStyle = locator => locator.evaluate(el => {
      const style = getComputedStyle(el);
      return Object.fromEntries(['fontFamily', 'fontWeight', 'fontSize', 'letterSpacing', 'lineHeight'].map(key => [key, style[key]]));
    });
    const homeHeroStyle = await headingStyle(page.locator('h1'));
    const homeSectionStyle = await headingStyle(page.locator('.process-title').first());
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
    assert.equal(await page.locator('nav [aria-current="page"]').textContent(), 'Benchmarking');
    assert.equal(await page.getByRole('link', { name: /brochure/i }).count(), 0, 'The webpage has no brochure options');
    // The service title is long. At the homepage's size it took four lines and
    // pushed the quote button below a laptop's first screen, so it sets smaller
    // (the first-screen rule below). Family and weight still follow the
    // homepage, and it stays the page's largest heading.
    const serviceHeroStyle = await headingStyle(page.locator('h1'));
    assert.equal(serviceHeroStyle.fontFamily, homeHeroStyle.fontFamily, 'Hero family follows the homepage');
    assert.equal(serviceHeroStyle.fontWeight, homeHeroStyle.fontWeight, 'Hero weight follows the homepage');
    assert.deepEqual(await headingStyle(page.locator('#why-title')), homeSectionStyle, 'Section typography follows the homepage');
    const serviceCardLinkInk = await page.locator('.bm-program > .bm-text-link').first().evaluate(el => getComputedStyle(el).color);
    rule(homeCardLinkInk === serviceCardLinkInk, `Homepage card links are ${homeCardLinkInk}, the service pages' card links ${serviceCardLinkInk}`);
    // Side by side, the text beside the form reads as one block centred on the card.
    const contactBlock = () => page.evaluate(() => {
      const form = document.getElementById('contact-form').getBoundingClientRect();
      const checklist = document.querySelector('.bm-quote-checklist').getBoundingClientRect();
      const lastCopy = document.querySelector('.bm-filing-example .plan-card-copy');
      const card = document.getElementById('contact-form');
      const inFlow = [...card.children].filter(child => !['absolute', 'fixed'].includes(getComputedStyle(child).position));
      const contentBottom = Math.max(...inFlow.map(child => child.getBoundingClientRect().bottom + parseFloat(getComputedStyle(child).marginBottom)));
      return {
        blankUnderContent: form.bottom - contentBottom - parseFloat(getComputedStyle(card).paddingBottom),
        above: document.getElementById('contact-title').getBoundingClientRect().top - form.top,
        below: form.bottom - lastCopy.getBoundingClientRect().bottom - parseFloat(getComputedStyle(lastCopy).marginBottom),
        checklistBesideForm: checklist.right <= form.left && checklist.top >= form.top,
      };
    });
    const beside = await contactBlock();
    rule(beside.checklistBesideForm, 'On a desktop the quote checklist no longer sits beside the form');
    rule(
      Math.abs(beside.above - beside.below) < 1,
      `On a desktop the contact text is off the form's centre: ${beside.above}px above it, ${beside.below}px below`,
    );
    // The card keeps its own height: stretched to match taller text, it shows
    // a blank band under the submit button.
    rule(Math.abs(beside.blankUnderContent) < 1, `On a desktop the form card has ${beside.blankUnderContent}px of blank space under its content`);
    // The text is the taller side today. Should the form become the taller
    // one, the heading and the notes must still read as one centred block.
    const tallerForm = await page.addStyleTag({ content: '#contact-form { min-height: 900px; }' });
    const besideTaller = await contactBlock();
    await tallerForm.evaluate(style => style.remove());
    rule(
      besideTaller.above > 1 && Math.abs(besideTaller.above - besideTaller.below) < 1,
      `Beside a taller form the contact text is off its centre: ${besideTaller.above}px above it, ${besideTaller.below}px below`,
    );
    const whyTitleBox = await page.locator('#why-title').boundingBox();
    const whyCopyBox = await page.locator('.bm-prose').boundingBox();
    assert.ok(Math.abs(whyTitleBox.y + whyTitleBox.height / 2 - whyCopyBox.y - whyCopyBox.height / 2) < 1, 'Explainer heading is vertically centered beside its text');
    async function checkFaqHeadingCenter() {
      const titleBox = await page.locator('#faq-title').boundingBox();
      const listBox = await page.locator('#benchmarking-faq .faq-list').boundingBox();
      assert.ok(Math.abs(titleBox.y + titleBox.height / 2 - listBox.y - listBox.height / 2) < 1, 'FAQ heading stays vertically centered beside its answers');
    }
    await checkFaqHeadingCenter();
    const firstQuestion = page.locator('#benchmarking-faq summary').first();
    await firstQuestion.click();
    await checkFaqHeadingCenter();
    await firstQuestion.click();
    const stepTops = await page.locator('.bm-workflow > li').evaluateAll(steps => steps.map(step => step.getBoundingClientRect().top));
    assert.equal(stepTops.length, 4);
    assert.ok(stepTops.every((top, index) => index === 0 || top > stepTops[index - 1]), 'Process cards form a readable vertical stack beside the heading');
    const inquiryLink = page.locator('.hero').getByRole('link', { name: 'Get an SF benchmarking quote', exact: true });
    assert.equal(await inquiryLink.getAttribute('href'), '#benchmarking-contact', 'Benchmarking inquiries stay on this page');
    await inquiryLink.click();
    assert.equal(new URL(page.url()).hash, '#benchmarking-contact');
    const inquiry = page.getByRole('form', { name: 'Let’s take care of the paperwork.' });
    assert.equal(await inquiry.count(), 1, 'Benchmarking has a dedicated, labelled form');
    assert.equal(await inquiry.locator('[name="building_address"]').count(), 0, 'Benchmarking does not ask for a single building address');
    // Found by role alone: the label is checked with the other page copy in
    // scripts/tests/test-website-contact-form.mjs.
    const submit = inquiry.getByRole('button');
    assert.equal(await submit.count(), 1, 'The inquiry form has one button');
    await submit.click();
    assert.equal(submissions.length, 0, 'Required fields prevent an empty inquiry');
    assert.equal(await inquiry.locator('#name').getAttribute('aria-invalid'), 'true');
    assert.ok(await inquiry.locator('#name').evaluate(el => el === document.activeElement));
    await inquiry.getByRole('textbox', { name: 'Name', exact: true }).fill('Benchmarking Preview');
    await inquiry.getByRole('textbox', { name: 'Email', exact: true }).fill('benchmarking@example.com');
    const portfolioDetails = '3 multifamily buildings and 1 commercial building. We received reporting notices.';
    await inquiry.getByRole('textbox', { name: 'Building or portfolio details', exact: true }).fill(portfolioDetails);
    await submit.click();
    await page.waitForFunction(() => document.getElementById('form-message').classList.contains('error'));
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].source, 'website_contact_form_benchmarking');
    assert.equal(submissions[0].page_url, `${origin}/benchmarking#benchmarking-contact`);
    assert.equal(submissions[0].building_address, '', 'The shared submission flow accepts an omitted address');
    assert.equal(submissions[0].message, portfolioDetails);
    assert.match(await inquiry.locator('#form-message').textContent(), /could not submit/);
    assert.equal(await inquiry.locator('#message').inputValue(), portfolioDetails, 'A failed request keeps portfolio details');
    assert.ok(await submit.isEnabled(), 'A failed request allows a retry');
    acceptSubmission = true;
    await submit.click();
    await page.waitForFunction(() => document.getElementById('form-message').classList.contains('success'));
    assert.equal(submissions.length, 2);
    assert.match(await inquiry.locator('#form-message').textContent(), /received your request/);
    assert.equal(await inquiry.locator('#message').inputValue(), '', 'An accepted inquiry clears the form');
    assert.ok(await submit.isEnabled());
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
    for (const width of [1440, 960, 800, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No overflow at ${width}px`);
      const toggle = page.getByRole('button', { name: 'Menu', exact: true });
      if (await toggle.isVisible()) {
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.ok(await page.locator('nav [aria-current="page"]').isVisible());
        await page.keyboard.press('Escape');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.ok(await toggle.evaluate(el => el === document.activeElement));
      }
    }
    const localLinks = await page.locator('a[href]').evaluateAll(links => links.map(link => link.href));
    for (const href of new Set(localLinks.filter(href => href.startsWith(origin)))) {
      const result = await page.request.get(href);
      assert.equal(result.status(), 200, `Working local destination: ${href}`);
    }
    assert.ok(localLinks.some(href => href.startsWith('mailto:contact@cohi.energy')), 'Benchmarking inquiry has a contact destination');
    // Follow the filing decision, then submit a mobile quote on each landing page.
    for (const [file, action, source] of [
      ['ca-benchmarking', 'Get an AB 802 benchmarking quote', 'website_contact_form_california_benchmarking'],
      ['benchmarking', 'Get an SF benchmarking quote', 'website_contact_form_benchmarking'],
    ]) {
      await page.locator(`main a[href="${file}"]`).first().click();
      await page.waitForURL(`${origin}/${file}`);
      assert.equal(new URL(page.url()).pathname, `/${file}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), file);
      // Every link on the two dark bands (the letter band and the steps) must
      // stay legible: its text against its own fill when it has one, otherwise
      // against the band, and its keyboard focus ring against the band. On the
      // steps band only the quote button sits on the band itself: the steps
      // are light cards of their own.
      assert.ok(await page.locator('.bm-why a.bm-text-link').count() >= 2, `${file}: the letter band keeps its official links`);
      assert.equal(await page.locator('.bm-service .bm-band-cta').count(), 1, `${file}: the steps band keeps its quote button`);
      const bandLinks = page.locator('.bm-why a, .bm-service .bm-band-cta');
      const bandLinkCount = await bandLinks.count();
      for (let index = 0; index < bandLinkCount; index += 1) {
        const bandLink = bandLinks.nth(index);
        const label = (await bandLink.textContent()).trim();
        for (const state of ['rest', 'hover', 'focus']) {
          if (state === 'hover') await bandLink.hover();
          if (state === 'focus') {
            await bandLink.focus();
            await page.keyboard.press('Tab');
            await page.keyboard.press('Shift+Tab');
            assert.ok(await bandLink.evaluate(el => el.matches(':focus-visible')));
          }
          const contrast = await bandLink.evaluate((el, state) => {
            // Read the colours a hover or focus settles on, not ones partway
            // through a transition, whatever the motion setting.
            for (const animation of el.getAnimations()) {
              if (animation instanceof CSSTransition) animation.finish();
            }
            const channels = color => color.match(/[0-9.]+/g).map(Number);
            const luminance = color => {
              const [r, g, b] = channels(color).slice(0, 3).map(channel => {
                const v = channel / 255;
                return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            const style = getComputedStyle(el);
            const band = getComputedStyle(el.closest('.bm-why, .bm-service')).backgroundColor;
            if (state === 'focus' && (style.outlineStyle === 'none' || parseFloat(style.outlineWidth) === 0)) return 0;
            const [, , , fillAlpha = 1] = channels(style.backgroundColor);
            const fg = luminance(state === 'focus' ? style.outlineColor : style.color);
            const bg = luminance(state !== 'focus' && fillAlpha === 1 ? style.backgroundColor : band);
            return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          }, state);
          assert.ok(contrast >= (state === 'focus' ? 3 : 4.5), `${file}: band link "${label}" ${state} contrast ${contrast}`);
          console.log(`PASS: ${file} band link "${label}" ${state} contrast ${contrast.toFixed(2)}:1`);
        }
      }
      await page.locator('.hero').getByRole('link', { name: action }).click();
      const form = page.locator('#contact-form');
      await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Preview');
      await form.getByRole('textbox', { name: 'Email', exact: true }).fill('preview@example.com');
      await form.locator('#message').fill('A building owner requesting a quote.');
      const before = submissions.length;
      await form.getByRole('button').click();
      await page.waitForFunction(() => document.querySelector('#form-message').classList.contains('success'));
      assert.equal(submissions.length, before + 1);
      assert.equal(submissions.at(-1).source, source);
      assert.equal(new URL(submissions.at(-1).page_url).pathname, `/${file}`);
    }
    // What a visitor meets before scrolling, and after one tap. The sizes are
    // the visible page, not the screen: browser chrome takes about 120px of a
    // 768px laptop screen and about 180px of an 812px phone.
    const scrollSettled = () => page.evaluate(() => new Promise(resolve => {
      let last = -1;
      const tick = () => {
        if (scrollY === last) { resolve(); return; }
        last = scrollY;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    // The name in each title that must stay on one line.
    const unbroken = { 'benchmarking': 'San Francisco', 'ca-benchmarking': 'AB 802' };
    for (const file of ['benchmarking', 'ca-benchmarking']) {
      for (const [width, height] of [[1366, 650], [1536, 730], [1280, 600], [375, 635], [360, 580]]) {
        await page.setViewportSize({ width, height });
        await open(`${origin}/${file}`);
        const first = await page.evaluate(name => {
          const title = document.querySelector('h1');
          // The lines the name sits on, read through any inline markup.
          const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          const start = title.textContent.indexOf(name);
          const end = start + name.length;
          for (let node = walker.nextNode(), seen = 0; node; seen += node.length, node = walker.nextNode()) {
            if (start >= seen && start < seen + node.length) range.setStart(node, start - seen);
            if (end > seen && end <= seen + node.length) range.setEnd(node, end - seen);
          }
          return {
            buttonBottom: document.querySelector('.hero a[href="#benchmarking-contact"]').getBoundingClientRect().bottom,
            title: parseFloat(getComputedStyle(title).fontSize),
            largestSection: Math.max(...[...document.querySelectorAll('main h2')].map(el => parseFloat(getComputedStyle(el).fontSize))),
            nameLines: start < 0 ? 0 : new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size,
          };
        }, unbroken[file]);
        rule(first.buttonBottom <= height, `${file} at ${width}x${height}: the hero quote button ends at ${Math.round(first.buttonBottom)}px, below the first screen`);
        rule(first.title > first.largestSection, `${file} at ${width}x${height}: the ${first.title}px title is no larger than a ${first.largestSection}px section heading`);
        rule(first.nameLines === 1, `${file} at ${width}x${height}: "${unbroken[file]}" in the title sits on ${first.nameLines} lines`);
      }
      // One load serves the three buttons at each size. Before each tap the
      // page is put back at the top with no fragment in the address, so no
      // tap is measured from where the one before it left the page.
      for (const [width, height] of [[375, 812], [375, 635]]) {
        await page.setViewportSize({ width, height });
        await open(`${origin}/${file}`);
        for (const [name, selector] of [
          ['hero quote button', '.hero a[href="#benchmarking-contact"]'],
          ['letter band button', '.bm-why a[href="#benchmarking-contact"]'],
          ['quote button after the steps', '#our-process a[href="#benchmarking-contact"]'],
        ]) {
          const start = await page.evaluate(() => {
            history.replaceState(null, '', location.pathname + location.search);
            scrollTo(0, 0);
            return { scrollY, fragment: location.hash };
          });
          assert.deepEqual(start, { scrollY: 0, fragment: '' }, `${file} at ${width}x${height}: the ${name} is tapped from the top of the page`);
          const button = page.locator(selector);
          if (await button.count() !== 1) {
            rule(false, `${file} at ${width}x${height}: found ${await button.count()} of: ${name}`);
            continue;
          }
          await button.click();
          await scrollSettled();
          const reach = await page.evaluate(() => {
            const field = document.querySelector('#contact-form .form-group').getBoundingClientRect();
            return { top: field.top, bottom: field.bottom, header: document.querySelector('.site-header').getBoundingClientRect().bottom };
          });
          rule(
            reach.top >= reach.header && reach.bottom <= height,
            `${file} at ${width}x${height}: after the ${name}, the first field spans ${Math.round(reach.top)} to ${Math.round(reach.bottom)}px of a screen showing ${Math.round(reach.header)} to ${height}px`,
          );
        }
      }
    }
    assert.deepEqual(broken, [], 'Conversion layout: the quote button on the first screen and the form one tap away');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${origin}/benchmarking-brochure.html`);
    assert.equal(await page.locator('.brochure-page').count(), 1, 'Brochure contains one print page');
    assert.equal(await page.locator('.brochure-contact a').getAttribute('href'), 'https://cohi.energy/benchmarking#benchmarking-contact', 'Brochure inquiries reach the dedicated form');
    const brochureHeading = await headingStyle(page.locator('h1'));
    assert.equal(brochureHeading.fontFamily, homeHeroStyle.fontFamily, 'Brochure uses the website heading family');
    assert.equal(brochureHeading.fontWeight, homeHeroStyle.fontWeight, 'Brochure uses the website heading weight');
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
