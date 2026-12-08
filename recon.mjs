import { chromium } from 'playwright';
import fs from 'node:fs';
import util from 'node:util';

const LOG_FILE = 'recon-output.log';
fs.writeFileSync(LOG_FILE, '');
const origLog = console.log;
const origErr = console.error;
console.log = (...args) => {
  const line = util.format(...args);
  fs.appendFileSync(LOG_FILE, line + '\n');
  origLog(...args);
};
console.error = (...args) => {
  const line = util.format(...args);
  fs.appendFileSync(LOG_FILE, '[ERR] ' + line + '\n');
  origErr(...args);
};

const BASE_URL = 'https://elearning.undiksha.ac.id';

async function main() {
  console.log('Launching Chromium in headed mode...');
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // 1. Open /my/ and wait for manual SSO login
    console.log(`\n[1] Opening ${BASE_URL}/my/ ...`);
    await page.goto(`${BASE_URL}/my/`, { waitUntil: 'domcontentloaded' });

    const currentUrl = page.url();
    if (!currentUrl.startsWith(`${BASE_URL}/my/`)) {
      console.log(`Redirected to: ${currentUrl}`);
      console.log('Please log in manually via SSO Undiksha in the opened browser window.');
      console.log('Waiting up to 5 minutes for redirect back to /my/ ...');
      await page.waitForURL(
        (url) => url.hostname === 'elearning.undiksha.ac.id' && url.pathname.startsWith('/my/'),
        { timeout: 300000 }
      );
    }

    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(3000);
    console.log(`Logged in! Current URL: ${page.url()} | Title: ${await page.title()}`);

    // 2. Save storageState
    console.log('\n[2] Saving session storageState to auth-state.json ...');
    const state = await context.storageState({ path: 'auth-state.json' });
    console.log(
      'Saved auth-state.json. Cookies:',
      state.cookies.map((c) => `${c.name} (${c.domain}, httpOnly=${c.httpOnly})`).join(', ')
    );

    // 3A. Test Path 1: Mobile API launch.php
    console.log('\n[3A] Testing Path 1: Mobile API (launch.php)...');
    const captured = [];

    const onRequest = (req) => {
      if (req.url().startsWith('moodlemobile://') || req.url().includes('launch.php')) {
        captured.push({ type: 'request', url: req.url() });
      }
    };
    const onRequestFailed = (req) => {
      if (req.url().startsWith('moodlemobile://')) {
        captured.push({
          type: 'requestfailed',
          url: req.url(),
          error: req.failure()?.errorText || 'unknown',
        });
      }
    };
    const onResponse = (res) => {
      const loc = res.headers()['location'];
      if (loc) {
        captured.push({ type: 'redirect-header', status: res.status(), from: res.url(), location: loc });
      }
    };
    const onFrameNavigated = (frame) => {
      if (frame === page.mainFrame()) {
        captured.push({ type: 'navigated', url: frame.url() });
      }
    };

    page.on('request', onRequest);
    page.on('requestfailed', onRequestFailed);
    page.on('response', onResponse);
    page.on('framenavigated', onFrameNavigated);

    const launchUrl = `${BASE_URL}/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=12345`;
    try {
      await page.goto(launchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } catch (err) {
      console.log('Navigation note (expected if custom scheme aborted):', err.message);
    }
    await page.waitForTimeout(2000);

    page.off('request', onRequest);
    page.off('requestfailed', onRequestFailed);
    page.off('response', onResponse);
    page.off('framenavigated', onFrameNavigated);

    const launchPageInfo = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href'));
      return {
        url: window.location.href,
        title: document.title,
        text: (document.body?.innerText || '').trim().slice(0, 1000),
        html: document.documentElement.outerHTML.slice(0, 4000),
        mobileLinks: links.filter((h) => h && h.includes('moodlemobile://')),
      };
    }).catch((e) => ({ error: e.message }));

    console.log('Captured Mobile events:', JSON.stringify(captured, null, 2));
    console.log('Launch page info:', {
      url: launchPageInfo.url,
      title: launchPageInfo.title,
      mobileLinks: launchPageInfo.mobileLinks,
      textSnippet: launchPageInfo.text?.slice(0, 400),
    });

    // Search for moodlemobile://token=...
    const allStrings = [
      ...captured.map((c) => c.url || c.location || ''),
      ...(launchPageInfo.mobileLinks || []),
      launchPageInfo.html || '',
      launchPageInfo.url || '',
    ];
    let tokenMatch = null;
    for (const s of allStrings) {
      const m = s.match(/moodlemobile:\/\/token=([A-Za-z0-9+/=_-]+)/i);
      if (m) {
        tokenMatch = m[1];
        break;
      }
    }

    if (tokenMatch) {
      const decoded = Buffer.from(tokenMatch, 'base64').toString('utf8');
      const parts = decoded.split(':::');
      const wstoken = parts.length >= 2 ? parts[1] : parts[0];
      console.log(`Decoded token parts count: ${parts.length}, wstoken length: ${wstoken.length}`);

      const siteInfoUrl = `${BASE_URL}/webservice/rest/server.php?wstoken=${encodeURIComponent(
        wstoken
      )}&wsfunction=core_webservice_get_site_info&moodlewsrestformat=json`;
      const siteInfoRes = await context.request.get(siteInfoUrl);
      const siteInfoJson = await siteInfoRes.json().catch(() => null);
      console.log('core_webservice_get_site_info status:', siteInfoRes.status());
      if (siteInfoJson) {
        const { functions, ...summary } = siteInfoJson;
        console.log('site_info summary:', JSON.stringify(summary, null, 2));
        console.log('available functions count:', Array.isArray(functions) ? functions.length : 'N/A');
      }

      const assignUrl = `${BASE_URL}/webservice/rest/server.php?wstoken=${encodeURIComponent(
        wstoken
      )}&wsfunction=mod_assign_get_assignments&moodlewsrestformat=json`;
      const assignRes = await context.request.get(assignUrl);
      const assignJson = await assignRes.json().catch(() => null);
      console.log('mod_assign_get_assignments status:', assignRes.status());
      if (assignJson) {
        if (assignJson.exception) {
          console.log('mod_assign_get_assignments error:', assignJson);
        } else {
          console.log(
            'mod_assign_get_assignments courses count:',
            Array.isArray(assignJson.courses) ? assignJson.courses.length : 'N/A'
          );
        }
      }
    } else {
      console.log('No moodlemobile://token=... found.');
    }

    // 3B. Test Path 2: Calendar ICS export.php
    console.log('\n[3B] Testing Path 2: Calendar ICS (/calendar/export.php)...');
    await page.goto(`${BASE_URL}/calendar/export.php`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(() => {});

    const calInfo = await page.evaluate(() => {
      const form = document.querySelector('form');
      const inputs = Array.from(document.querySelectorAll('input, button, select')).map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type'),
        name: el.getAttribute('name'),
        id: el.id,
        value: el.getAttribute('value'),
        text: el.textContent?.trim(),
      }));
      return {
        url: window.location.href,
        title: document.title,
        hasForm: !!form,
        bodySnippet: (document.body?.innerText || '').trim().slice(0, 800),
        inputs: inputs.slice(0, 30),
      };
    });
    console.log('Calendar export page:', JSON.stringify(calInfo, null, 2));

    // Try selecting radio buttons & clicking "Get calendar URL" if present
    const genBtn = page.locator('#id_generateurl, input[name="generateurl"], button:has-text("Get calendar URL")').first();
    if ((await genBtn.count()) > 0) {
      // Select first radio in each group if none checked
      await page.evaluate(() => {
        const groups = new Set(
          Array.from(document.querySelectorAll('input[type="radio"]')).map((r) => r.name)
        );
        for (const name of groups) {
          const radios = Array.from(document.querySelectorAll(`input[type="radio"][name="${name}"]`));
          if (radios.length > 0 && !radios.some((r) => r.checked)) {
            radios[0].checked = true;
          }
        }
      });
      await Promise.all([
        page.waitForLoadState('domcontentloaded').catch(() => {}),
        genBtn.click(),
      ]);
      await page.waitForTimeout(1500);

      const generatedUrl = await page.evaluate(() => {
        const text = document.body?.innerText || '';
        const match = text.match(/https?:\/\/[^\s"'<>]+export_execute\.php[^\s"'<>]*/i);
        const inputVal = Array.from(document.querySelectorAll('input[type="text"], textarea'))
          .map((el) => el.value)
          .find((v) => v && v.includes('export_execute.php'));
        const linkHref = Array.from(document.querySelectorAll('a[href*="export_execute.php"]'))
          .map((a) => a.href)
          .find(Boolean);
        return {
          foundUrl: inputVal || linkHref || (match ? match[0] : null),
          textSnippet: text.slice(0, 800),
        };
      });
      console.log('Calendar URL generation result:', generatedUrl);

      if (generatedUrl.foundUrl) {
        const icsRes = await context.request.get(generatedUrl.foundUrl);
        const icsText = await icsRes.text();
        console.log('ICS fetch status:', icsRes.status(), '| Starts with BEGIN:VCALENDAR:', icsText.trim().startsWith('BEGIN:VCALENDAR'));
        console.log('ICS preview:\n', icsText.slice(0, 500));
      }
    } else {
      console.log('No "Get calendar URL" button found on /calendar/export.php.');
    }

    // 4. Return to /my/ and inspect DOM selectors for course list & timeline
    console.log('\n[4] Returning to /my/ to inspect DOM & CSS selectors...');
    await page.goto(`${BASE_URL}/my/`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(3500);

    const domInspect = await page.evaluate(() => {
      const probe = (selectors) => {
        const results = {};
        for (const sel of selectors) {
          const els = Array.from(document.querySelectorAll(sel));
          if (els.length > 0) {
            results[sel] = {
              count: els.length,
              samples: els.slice(0, 3).map((el) => ({
                tag: el.tagName.toLowerCase(),
                classes: el.className,
                text: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 140),
                href: el.getAttribute('href') || el.querySelector('a')?.getAttribute('href') || null,
                dataAttrs: Object.fromEntries(
                  Array.from(el.attributes)
                    .filter((a) => a.name.startsWith('data-'))
                    .map((a) => [a.name, a.value])
                ),
              })),
            };
          }
        }
        return results;
      };

      const courseSelectors = [
        '[data-region="course-overview"]',
        '[data-region="courses-view"]',
        '.course-listitem',
        '.dashboard-card',
        '[data-region="course-content"]',
        '[data-course-id]',
        'a[href*="/course/view.php"]',
      ];

      const timelineSelectors = [
        '[data-region="timeline"]',
        '[data-region="event-list-container"]',
        '[data-region="event-list-item"]',
        '.event-name',
        '[data-action="view-event"]',
        'a[href*="/mod/assign/view.php"]',
        'a[href*="/mod/quiz/view.php"]',
      ];

      const blocks = Array.from(document.querySelectorAll('section.block, [data-block]')).map((b) => ({
        id: b.id,
        dataBlock: b.getAttribute('data-block'),
        classes: b.className,
        heading: b.querySelector('h2, h3, h5, .card-title')?.textContent?.trim(),
      }));

      return {
        url: window.location.href,
        title: document.title,
        blocks,
        courses: probe(courseSelectors),
        timeline: probe(timelineSelectors),
      };
    });

    console.log('Dashboard DOM inspection:\n', JSON.stringify(domInspect, null, 2));
  } finally {
    console.log('\nClosing browser...');
    await browser.close();
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
