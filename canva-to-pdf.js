import puppeteer from 'puppeteer';
import readline from 'readline';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const mainUrl = await new Promise(resolve => {
  rl.question('Enter the Canva URL to convert to PDF: ', answer => {
    rl.close();
    resolve(answer.trim());
  });
});

if (!mainUrl) {
  console.error('No URL provided. Exiting.');
  process.exit(1);
}

const browser = await puppeteer.launch({
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-web-security',
    '--allow-running-insecure-content',
    '--disable-features=IsolateOrigins,site-per-process'
  ],
  defaultViewport: { width: 1366, height: 900 }
});

try {
  // --- Step 1: find the real iframe URL ---
  const page = await browser.newPage();
  await page.goto(mainUrl, { waitUntil: 'networkidle2', timeout: 30000 });

  const iframeSrc = await page.evaluate(() => {
    const iframe = document.querySelector('iframe');
    return iframe ? iframe.src : null;
  });

  if (!iframeSrc) {
    throw new Error('Iframe not found on the main page.');
  }

  console.log('Iframe URL found:', iframeSrc);
  await page.close();

  // --- Step 2: open the iframe directly ---
  const iframePage = await browser.newPage();
  await iframePage.goto(iframeSrc, { waitUntil: 'networkidle2', timeout: 30000 });

  // Extra wait for fonts and assets to load
  await new Promise(resolve => setTimeout(resolve, 4000));

  // --- Step 3: progressive scroll to trigger lazy-load ---
  await iframePage.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    let lastHeight = 0;
    for (let i = 0; i < 80; i++) {
      window.scrollBy(0, 300);
      await sleep(200);
      const current = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      if (current === lastHeight && i > 5) break;
      lastHeight = current;
    }

    // Scroll back to top
    window.scrollTo(0, 0);
    await sleep(1000);
  });

  // --- Step 4: remove overflow restrictions and get real dimensions ---
  const { fullHeight, fullWidth } = await iframePage.evaluate(() => {
    window.onscroll = null;
    document.body.style.paddingTop = "80px";
    document.onscroll = null;
    window.addEventListener = () => {};

    document.querySelectorAll('*').forEach(el => {
      const s = el.style;
      s.animationPlayState = 'paused';
      s.transition = 'none';
    });

    document.documentElement.style.overflow = 'visible';
    document.documentElement.style.height = 'auto';
    document.body.style.overflow = 'visible';
    document.body.style.height = 'auto';

    document.querySelectorAll('*').forEach(el => {
      const computed = window.getComputedStyle(el);
      if (['auto', 'scroll', 'hidden'].includes(computed.overflow) ||
          ['auto', 'scroll', 'hidden'].includes(computed.overflowY)) {
        el.style.overflow = 'visible';
        el.style.overflowY = 'visible';
        el.style.maxHeight = 'none';
      }
    });

    return {
      fullHeight: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
      fullWidth: Math.max(document.body.scrollWidth, document.documentElement.scrollWidth)
    };
  });

  console.log('Dimensions: ' + fullWidth + 'x' + fullHeight + 'px');

  // Adjust viewport to full height
  await iframePage.setViewport({ width: fullWidth || 1366, height: fullHeight || 900 });
  await new Promise(resolve => setTimeout(resolve, 2000));

  // --- Step 5: PNG screenshot ---
  await iframePage.screenshot({
    path: 'output.png',
    fullPage: true,
    captureBeyondViewport: true
  });
  console.log('Screenshot saved: output.png');

  // --- Step 6: PDF ---
  await iframePage.emulateMediaType('screen');
  await iframePage.pdf({
    path: 'output.pdf',
    printBackground: true,
    width: (fullWidth || 1366) + 'px',
    height: fullHeight + 'px',
    margin: { top: '0', right: '0', bottom: '0', left: '0' },
    pageRanges: '1'
  });
  console.log('PDF saved: output.pdf');

} catch (error) {
  console.error('Error:', error.message);
} finally {
  await browser.close();
}
