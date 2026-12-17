import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function startPreviewServer() {
  const viteCli = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteCli, 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Preview server timed out starting'));
    }, 10000);

    const onData = (chunk) => {
      const text = chunk.toString();
      if (text.includes(String(PORT))) {
        clearTimeout(timeout);
        resolve(child);
      }
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

async function run() {
  const server = await startPreviewServer();
  const browser = await puppeteer.launch({ headless: true });

  try {
    // 1. Desktop Home
    {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 800 });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${BASE_URL}/`, { waitUntil: 'load', timeout: 25000 });
      await page.waitForFunction(() => !document.getElementById('app-preloader'), { timeout: 8000 });

      const desktop = await page.evaluate(() => ({
        preloaderExists: !!document.getElementById('app-preloader'),
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        cards: document.querySelectorAll('#products-grid .product-card').length,
        megaRootItems: document.querySelectorAll('.mega-root-btn').length,
        packagesHidden: document.getElementById('packages')?.classList.contains('hidden') || false,
        visibleBrokenImgs: Array.from(document.querySelectorAll('img')).filter(
          (i) => i.offsetParent !== null && i.complete && i.naturalWidth === 0
        ).length
      }));

      assert.deepEqual(pageErrors, [], `Desktop home page errors: ${pageErrors.join('; ')}`);
      assert.equal(desktop.preloaderExists, false, 'Desktop preloader should be removed');
      assert.equal(desktop.docOverflow, false, 'Desktop home should not overflow horizontally');
      assert.ok(desktop.cards > 0, 'Desktop home should render product cards');
      assert.equal(desktop.megaRootItems, 5, 'Desktop mega menu should have 5 root categories');
      assert.equal(desktop.visibleBrokenImgs, 0, 'Desktop home should have no broken visible images');
      console.log('PASS Desktop Home:', desktop);
      await page.close();
    }

    // 2. Mobile Home
    {
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${BASE_URL}/`, { waitUntil: 'load', timeout: 25000 });
      await page.waitForFunction(() => !document.getElementById('app-preloader'), { timeout: 8000 });
      await page.evaluate(() => window.scrollTo(0, 400));
      await new Promise((r) => setTimeout(r, 200));

      const mobile = await page.evaluate(() => ({
        preloaderExists: !!document.getElementById('app-preloader'),
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        cards: document.querySelectorAll('#mobile-products-grid .product-card').length,
        visibleBrokenImgs: Array.from(document.querySelectorAll('img')).filter(
          (i) => i.offsetParent !== null && i.complete && i.naturalWidth === 0
        ).length
      }));

      assert.deepEqual(pageErrors, [], `Mobile home page errors: ${pageErrors.join('; ')}`);
      assert.equal(mobile.preloaderExists, false, 'Mobile preloader should be removed');
      assert.equal(mobile.docOverflow, false, 'Mobile home should not overflow horizontally');
      assert.ok(mobile.cards > 0, 'Mobile home should render Best Sellers cards');
      assert.equal(mobile.visibleBrokenImgs, 0, 'Mobile home should have no broken visible images');
      console.log('PASS Mobile Home:', mobile);
      await page.close();
    }

    // 3. Products Page (Mobile + Desktop search, sort, cart, checkout)
    {
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${BASE_URL}/products.html`, { waitUntil: 'load', timeout: 25000 });
      await new Promise((r) => setTimeout(r, 2500));

      await page.type('#products-inline-search', 'orchid');
      await new Promise((r) => setTimeout(r, 150));
      const searchCount = await page.evaluate(() => document.querySelectorAll('#products-grid .product-card').length);

      await page.evaluate(() => {
        window.RanjitCart.clearFilter();
        window.RanjitCart.addToCart(1);
        window.RanjitCart.openCartDrawer();
      });
      await new Promise((r) => setTimeout(r, 350));
      await page.type('#drawer-pincode', '769001');
      await page.evaluate(() => window.RanjitCart.checkDrawerPincode());
      await new Promise((r) => setTimeout(r, 150));
      await page.click('#cart-checkout-btn');
      await new Promise((r) => setTimeout(r, 350));

      const productsCheck = await page.evaluate(() => ({
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        checkoutOpen: !document.getElementById('checkout-modal').classList.contains('hidden'),
        hasDesktopSearch: !!document.getElementById('products-desktop-search')
      }));

      assert.deepEqual(pageErrors, [], `Products page errors: ${pageErrors.join('; ')}`);
      assert.ok(searchCount > 0, 'Inline search for orchid should match products');
      assert.equal(productsCheck.docOverflow, false, 'Products page should not overflow on mobile');
      assert.equal(productsCheck.checkoutOpen, true, 'Checkout modal should open');
      assert.equal(productsCheck.hasDesktopSearch, true, 'Desktop search bar should exist');
      console.log('PASS Products Page:', { searchCount, ...productsCheck });
      await page.close();
    }

    // 4. Admin & 404 Pages
    {
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`${BASE_URL}/admin.html`, { waitUntil: 'load', timeout: 15000 });
      const adminVisible = await page.evaluate(() => !document.getElementById('admin-login').classList.contains('hidden'));
      assert.equal(adminVisible, true, 'Admin login should be visible');

      await page.goto(`${BASE_URL}/404.html`, { waitUntil: 'load', timeout: 15000 });
      const h1 = await page.evaluate(() => document.querySelector('h1')?.textContent?.trim());
      assert.equal(h1, '404', '404 page should render 404 heading');
      assert.deepEqual(pageErrors, [], `Admin/404 page errors: ${pageErrors.join('; ')}`);
      console.log('PASS Admin & 404 Pages');
      await page.close();
    }
  } finally {
    await browser.close();
    server.kill();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
