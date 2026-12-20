import { chromium } from 'playwright';

const targetUrl = process.argv[2] || 'https://main.inzan-crm.pages.dev';
const widths = [320, 360, 375, 390, 412, 430, 440, 768, 1024, 1280];

async function run() {
  const browser = await chromium.launch({ headless: true });
  let failed = false;

  try {
    console.log(`Checking responsive layout on: ${targetUrl}`);
    for (const width of widths) {
      const height = width <= 440 ? 844 : 900;
      const context = await browser.newContext({
        viewport: { width, height },
      });
      const page = await context.newPage();

      try {
        await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30000 });
      } catch {
        // Fall back if long-lived connections keep networkidle from resolving.
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      }

      await page.waitForTimeout(1200);

      const metrics = await page.evaluate(() => {
        const scrollWidth = document.documentElement.scrollWidth;
        const innerWidth = window.innerWidth;
        const overflowPx = scrollWidth - innerWidth;

        const isInsideHorizontalScroller = (el) => {
          let node = el.parentElement;
          while (node && node !== document.body && node !== document.documentElement) {
            const style = window.getComputedStyle(node);
            const overflowX = style.overflowX;
            if ((overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth) {
              return true;
            }
            node = node.parentElement;
          }
          return false;
        };

        const controls = Array.from(document.querySelectorAll('button, a, input, select'));
        const clippedControls = [];

        for (const el of controls) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
            continue;
          }
          if (isInsideHorizontalScroller(el)) continue;

          if (rect.right > innerWidth + 2) {
            clippedControls.push({
              tag: el.tagName.toLowerCase(),
              text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 40),
              right: Math.round(rect.right),
            });
          }
        }

        const h1 = document.querySelector('h1');
        const headingText = (h1?.innerText || document.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);

        return {
          scrollWidth,
          innerWidth,
          overflowPx,
          clippedCount: clippedControls.length,
          clippedSample: clippedControls.slice(0, 3),
          headingText,
        };
      });

      const status = metrics.overflowPx <= 1 ? 'PASS' : 'FAIL';
      if (metrics.overflowPx > 1) {
        failed = true;
      }

      console.log(
        `[${status}] ${width}x${height} | scrollWidth=${metrics.scrollWidth}/${metrics.innerWidth} (overflow=${metrics.overflowPx}px) | clippedControls=${metrics.clippedCount} | heading="${metrics.headingText}"`
      );
      if (metrics.clippedCount > 0) {
        console.log(`       clipped sample: ${JSON.stringify(metrics.clippedSample)}`);
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  if (failed) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
