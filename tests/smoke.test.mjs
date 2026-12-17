import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import puppeteer from 'puppeteer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 4189;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function startPreviewServer() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const viteCli = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteCli, 'preview', '--strictPort', '--port', String(port), '--host', '127.0.0.1'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Preview server timed out starting'));
    }, 10000);

    const onData = (chunk) => {
      const text = chunk.toString();
      if (text.includes(String(port))) {
        clearTimeout(timeout);
        resolve();
      }
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  return { child, baseUrl };
}

async function run() {
  const { child: server, baseUrl: BASE_URL } = await startPreviewServer();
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
        const discounted = window.RanjitCart.PRODUCTS.find(
          (p) => p.discount_price && p.discount_price < p.price && (p.stock === undefined || p.stock > 0)
        );
        window.RanjitCart.addToCart(discounted ? discounted.id : 1);
        window.RanjitCart.openCartDrawer();
      });
      await new Promise((r) => setTimeout(r, 350));

      // Verify discounted price used & auto-verification on 6-digit pincode input
      await page.type('#drawer-pincode', '769001');
      await new Promise((r) => setTimeout(r, 200));

      const drawerCheck = await page.evaluate(() => ({
        countVisible: !document.getElementById('cart-drawer-count').classList.contains('hidden'),
        offerVisible: !document.getElementById('cart-offer-progress').classList.contains('hidden'),
        checkoutEnabled: !document.getElementById('cart-checkout-btn').disabled,
        savedPin: localStorage.getItem('ranjit_verified_pincode'),
        usesDiscountPrice: (() => {
          const cart = JSON.parse(localStorage.getItem('ranjitNurseryCart') || '[]');
          const item = cart[0];
          if (!item) return false;
          if (item.discount_price && Number(item.discount_price) < Number(item.originalMrp || item.price)) {
            return Number(item.price) === Number(item.discount_price);
          }
          return true;
        })()
      }));

      await page.click('#cart-checkout-btn');
      await new Promise((r) => setTimeout(r, 350));

      // Switch delivery card, apply & remove eligible coupon, test inline validation
      const initialUpiAmt = await page.$eval('#checkout-upi-amount', (el) => el.textContent.trim());
      await page.$eval('.shipping-option-card[data-shipping="Express (1-2 days)"]', (el) =>
        el.scrollIntoView({ block: 'center' })
      );
      await page.click('.shipping-option-card[data-shipping="Express (1-2 days)"]');
      await new Promise((r) => setTimeout(r, 150));
      const expressUpiAmt = await page.$eval('#checkout-upi-amount', (el) => el.textContent.trim());

      const eligibleCode = await page.evaluate(() => {
        const sub = window.RanjitCart.getCartTotal();
        const found = Object.entries(window.RanjitCart.VALID_COUPONS).find(([, c]) => sub >= (c.minSpend || 0));
        return found ? found[0] : null;
      });
      let pillAfterApply = true;
      let pillAfterRemove = false;
      if (eligibleCode) {
        await page.$eval('#promo-code-input', (el) => el.scrollIntoView({ block: 'center' }));
        await page.type('#promo-code-input', eligibleCode);
        await page.click('#apply-promo-btn');
        await new Promise((r) => setTimeout(r, 150));
        pillAfterApply = await page.evaluate(() => !document.getElementById('applied-coupon-pill').classList.contains('hidden'));
        await page.evaluate(() => window.RanjitCart.removeCoupon());
        await new Promise((r) => setTimeout(r, 100));
        pillAfterRemove = await page.evaluate(() => !document.getElementById('applied-coupon-pill').classList.contains('hidden'));
      }

      await page.$eval('#place-order-btn', (el) => el.scrollIntoView({ block: 'center' }));
      await page.click('#place-order-btn');
      await new Promise((r) => setTimeout(r, 150));

      const productsCheck = await page.evaluate(() => ({
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        checkoutOpen: !document.getElementById('checkout-modal').classList.contains('hidden'),
        hasDesktopSearch: !!document.getElementById('products-desktop-search'),
        defaultShippingOk: document.getElementById('checkout-shipping').value === 'Express (1-2 days)',
        upiDeeplinkHref: document.getElementById('checkout-upi-deeplink')?.getAttribute('href') || '',
        inlineErrorVisible: !document.getElementById('checkout-form-error').classList.contains('hidden')
      }));

      // Verify verified pincode persists across reload
      await page.reload({ waitUntil: 'load', timeout: 25000 });
      await new Promise((r) => setTimeout(r, 2500));
      const restoredPin = await page.$eval('#drawer-pincode', (el) => el.value);

      assert.deepEqual(pageErrors, [], `Products page errors: ${pageErrors.join('; ')}`);
      assert.ok(searchCount > 0, 'Inline search for orchid should match products');
      assert.equal(drawerCheck.countVisible, true, 'Drawer item count pill should be visible');
      assert.equal(drawerCheck.offerVisible, true, 'Drawer offer progress bar should be visible');
      assert.equal(drawerCheck.checkoutEnabled, true, 'Typing 6-digit pincode should auto-verify and enable checkout');
      assert.equal(drawerCheck.savedPin, '769001', 'Verified pincode should persist in localStorage');
      assert.equal(drawerCheck.usesDiscountPrice, true, 'Cart should use discount_price when present');
      assert.notEqual(initialUpiAmt, expressUpiAmt, 'Express shipping card should update UPI payable amount');
      assert.equal(pillAfterApply, true, 'Applied coupon pill should appear after applying coupon');
      assert.equal(pillAfterRemove, false, 'Applied coupon pill should hide after removeCoupon()');
      assert.equal(productsCheck.docOverflow, false, 'Products page should not overflow on mobile');
      assert.equal(productsCheck.checkoutOpen, true, 'Checkout modal should open');
      assert.equal(productsCheck.hasDesktopSearch, true, 'Desktop search bar should exist');
      assert.equal(productsCheck.defaultShippingOk, true, 'Shipping select should sync with clicked card');
      assert.ok(productsCheck.upiDeeplinkHref.includes('am='), 'UPI deep link should include payable amount');
      assert.equal(productsCheck.inlineErrorVisible, true, 'Inline checkout validation error should show without alert');
      assert.equal(restoredPin, '769001', 'Verified pincode should restore on reload');
      console.log('PASS Products & Cart/Checkout:', { searchCount, initialUpiAmt, expressUpiAmt, ...drawerCheck, ...productsCheck });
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
