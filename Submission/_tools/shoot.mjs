// Takes browser screenshots with the installed Microsoft Edge.
// Usage: node shoot.mjs <out.png> <url> [width] [height] [waitMs] [waitForText]
import puppeteer from 'puppeteer-core';

const [, , out, url, width = '1600', height = '1000', waitMs = '8000', waitForText = ''] = process.argv;
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: Number(width), height: Number(height) });
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  if (waitForText) {
    await page.waitForFunction(text => document.body.innerText.includes(text), { timeout: 45000 }, waitForText)
      .catch(() => console.log(`note: "${waitForText}" did not appear`));
  }
  await new Promise(resolve => setTimeout(resolve, Number(waitMs)));
  await page.screenshot({ path: out });
  console.log(`ok ${out}`);
} finally {
  await browser.close();
}
