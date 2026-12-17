// ═══════════════════════════════════════════════════════════════
// RANJIT NURSERY — E-Commerce Cart & Checkout Module
// ═══════════════════════════════════════════════════════════════

import { supabase } from './supabase.js';
import { fallbackProducts, fallbackPincodesData } from './fallbackData.js';

// ─── Product Catalog ─────────────────────────────────────────
export let PRODUCTS = [];

// ─── Cart State ──────────────────────────────────────────────
let cart = [];
let appliedCoupon = null;
export let allowedPincodes = [];
export let allowedPincodesData = [];
export let verifiedPincode = null;
const PINCODE_STORAGE_KEY = 'ranjit_verified_pincode';
const UPI_ID = '7735227575@ibl';
const UPI_PAYEE_NAME = 'Ranjit Nursery';

function getEffectivePrice(product, variantPrice = null) {
  if (variantPrice !== null && variantPrice !== undefined && variantPrice !== '' && !isNaN(Number(variantPrice))) {
    return Number(variantPrice);
  }
  const basePrice = Number(product.price) || 0;
  const discPrice = product.discount_price !== undefined && product.discount_price !== null ? Number(product.discount_price) : NaN;
  if (!isNaN(discPrice) && discPrice > 0 && discPrice < basePrice) {
    return discPrice;
  }
  return basePrice;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

// ─── Global Store Settings ───────────────────────────────────
export let orderWhatsapp = '919692905128';
export let inquiryWhatsapp = '917735227575';
export let servicesWhatsapp = '916371900967';
export let checkoutFeatures = {};

export let VALID_COUPONS = {
  'WELCOME10': { type: 'percent', value: 10, minSpend: 0, desc: '10% OFF on all orders' },
  'SAVE10': { type: 'percent', value: 10, minSpend: 700, desc: '10% OFF on orders above ₹700' },
  'MEGA16': { type: 'percent', value: 16, minSpend: 1000, desc: '16% OFF on orders above ₹1000' },
  'FREESHIP': { type: 'shipping', value: 0, minSpend: 1500, desc: 'Free Delivery on orders above ₹1500' }
};

export function setDynamicCoupons(couponsArray) {
  if (!Array.isArray(couponsArray)) return;
  const newCoupons = {};
  couponsArray.forEach(c => {
    if (c.code) {
      const code = String(c.code).trim().toUpperCase();
      let type = c.type;
      let value = c.value !== undefined && c.value !== '' ? parseFloat(c.value) : NaN;
      let minSpend = c.minSpend !== undefined && c.minSpend !== '' ? parseFloat(c.minSpend) : NaN;

      // Infer logic from title/desc if admin hasn't saved explicit logic fields yet
      if (!type) {
        const titleUpper = (c.title || '').toUpperCase();
        if (titleUpper.includes('SHIP')) type = 'shipping';
        else if (titleUpper.includes('₹') || titleUpper.includes('RS')) type = 'flat';
        else type = 'percent';
      }
      if (isNaN(value)) {
        const numMatch = (c.title || '').match(/(\d+(?:\.\d+)?)/);
        value = numMatch ? parseFloat(numMatch[1]) : 0;
      }
      if (isNaN(minSpend)) {
        const minMatch = (c.desc || '').match(/(\d+(?:\.\d+)?)/);
        minSpend = minMatch ? parseFloat(minMatch[1]) : 0;
      }

      newCoupons[code] = {
        type,
        value,
        minSpend,
        desc: c.desc || c.title || ''
      };
    }
  });
  if (Object.keys(newCoupons).length > 0) {
    VALID_COUPONS = newCoupons;
  }
}

export function setPromoCode(code) {
  const inputEl = document.getElementById('promo-code-input');
  if (inputEl) {
    inputEl.value = code;
    applyCoupon();
  }
}

export function applyCoupon() {
  const inputEl = document.getElementById('promo-code-input');
  const msgEl = document.getElementById('promo-message');
  if (!inputEl || !msgEl) return;
  
  const code = inputEl.value.trim().toUpperCase();
  const subtotal = getCartTotal();
  
  msgEl.classList.remove('hidden', 'text-emerald-600', 'text-red-500');
  
  if (!code) {
    appliedCoupon = null;
    msgEl.classList.add('hidden');
    renderCheckoutSummary();
    return;
  }
  
  const coupon = VALID_COUPONS[code];
  if (!coupon) {
    appliedCoupon = null;
    msgEl.textContent = 'Invalid promo code.';
    msgEl.classList.add('text-red-500');
  } else if (subtotal < coupon.minSpend) {
    appliedCoupon = null;
    msgEl.textContent = `Minimum spend of ₹${coupon.minSpend} required.`;
    msgEl.classList.add('text-red-500');
  } else {
    appliedCoupon = { code, ...coupon };
    msgEl.textContent = `Coupon ${code} applied successfully!`;
    msgEl.classList.add('text-emerald-600');
  }
  
  renderCheckoutSummary();
}

export function removeCoupon() {
  appliedCoupon = null;
  const inputEl = document.getElementById('promo-code-input');
  const msgEl = document.getElementById('promo-message');
  if (inputEl) inputEl.value = '';
  if (msgEl) msgEl.classList.add('hidden');
  renderCheckoutSummary();
  showToast('Promo code removed.');
}

function saveCart() {
  localStorage.setItem('ranjitNurseryCart', JSON.stringify(cart));
}

function loadCart() {
  try {
    const saved = localStorage.getItem('ranjitNurseryCart');
    cart = saved ? JSON.parse(saved) : [];
  } catch { cart = []; }
}

export function getCart() { return cart; }

export function addToCart(productId, qty = 1, variantName = null, variantPrice = null) {
  const product = PRODUCTS.find(p => p.id === productId);
  if (!product) return;
  
  const stock = product.stock !== undefined && product.stock !== null ? product.stock : 10;
  if (stock <= 0) {
    showToast(`Sorry, ${product.name} is currently out of stock!`);
    return;
  }
  
  const cId = variantName ? `${productId}_${variantName}` : productId;
  const existing = cart.find(item => (item.cartItemId && item.cartItemId === cId) || (!item.cartItemId && item.id === productId && !variantName));
  
  if (existing) {
    if (existing.qty + qty > stock) {
      showToast(`Cannot add more. Only ${stock} left in stock.`);
      return;
    }
    existing.qty += qty;
  } else {
    if (qty > stock) {
      showToast(`Only ${stock} left in stock.`);
      return;
    }
    const effectivePrice = getEffectivePrice(product, variantName ? variantPrice : null);
    const baseMrp = Number(product.price) || effectivePrice;
    const itemToAdd = {
      ...product,
      price: effectivePrice,
      originalMrp: !variantName && baseMrp > effectivePrice ? baseMrp : undefined,
      qty,
      cartItemId: cId
    };
    if (variantName) {
      itemToAdd.variantName = variantName;
    }
    cart.push(itemToAdd);
  }
  saveCart();
  updateCartUI();
  const vText = variantName ? ` (${variantName})` : '';
  showToast(`${product.name}${vText} added to cart!`);
}

export function removeFromCart(cartItemId) {
  cart = cart.filter(item => (item.cartItemId || item.id) != cartItemId);
  saveCart();
  updateCartUI();
}

export function updateQty(cartItemId, delta) {
  const item = cart.find(i => (i.cartItemId || i.id) == cartItemId);
  if (!item) return;
  
  const product = PRODUCTS.find(p => p.id === item.id);
  if (!product) return;
  
  const stock = product.stock !== undefined && product.stock !== null ? product.stock : 10;
  if (delta > 0 && item.qty + delta > stock) {
    showToast(`Cannot add more. Only ${stock} left in stock.`);
    return;
  }
  
  item.qty += delta;
  if (item.qty <= 0) {
    removeFromCart(cartItemId);
    return;
  }
  saveCart();
  updateCartUI();
}

export function getCartTotal() {
  return cart.reduce((sum, item) => {
    let itemTotal = item.price * item.qty;
    // B2B Wholesale Discount: 20% off if qty >= 50
    if (item.qty >= 50) {
      itemTotal = itemTotal * 0.8;
    }
    return sum + itemTotal;
  }, 0);
}

export function getCartCount() {
  return cart.reduce((sum, item) => sum + item.qty, 0);
}

export function clearCart(silent = true) {
  cart = [];
  appliedCoupon = null;
  saveCart();
  updateCartUI();
  if (!silent) {
    showToast('Cart cleared');
  }
}

// ─── Toast Notification ──────────────────────────────────────
function showToast(message) {
  const existing = document.getElementById('cart-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = 'cart-toast';
  toast.className = 'fixed bottom-20 md:bottom-6 left-4 right-4 md:left-auto md:right-6 z-[200] pointer-events-none bg-emerald-800 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center justify-center md:justify-start gap-3 transform translate-y-4 opacity-0 transition-all duration-300';
  toast.innerHTML = `<i data-lucide="check-circle" class="w-5 h-5 text-green-300 shrink-0"></i><span class="font-medium text-sm truncate">${message}</span>`;
  document.body.appendChild(toast);
  if (typeof lucide !== 'undefined') lucide.createIcons();
  requestAnimationFrame(() => {
    toast.classList.remove('translate-y-4', 'opacity-0');
  });
  setTimeout(() => {
    toast.classList.add('translate-y-4', 'opacity-0');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// ─── Render Product Cards ────────────────────────────────────
let currentCategoryFilter = null;
let currentSearchFilter = null;
let currentSortMode = 'featured';
let isViewAll = false;

export function filterProducts(categoryName) {
  currentCategoryFilter = categoryName;
  currentSearchFilter = null;
  const searchInput = document.getElementById('products-inline-search');
  if (searchInput) searchInput.value = '';
  const desktopSearchInput = document.getElementById('products-desktop-search');
  if (desktopSearchInput) desktopSearchInput.value = '';
  isViewAll = false; // Reset view all state when filtering
  renderProducts();
  
  // Scroll to products section smoothly
  document.getElementById('products')?.scrollIntoView({ behavior: 'smooth' });
}

export function searchProductsInline(query) {
  const q = (query || '').trim();
  currentSearchFilter = q || null;
  renderProducts();
}

export function sortProducts(mode) {
  currentSortMode = mode || 'featured';
  renderProducts();
}

export function clearFilter() {
  currentCategoryFilter = null;
  currentSearchFilter = null;
  const searchInput = document.getElementById('products-inline-search');
  if (searchInput) searchInput.value = '';
  const desktopSearchInput = document.getElementById('products-desktop-search');
  if (desktopSearchInput) desktopSearchInput.value = '';
  const isProductsPage = window.location.pathname.includes('products');
  if (isProductsPage) {
    isViewAll = true;
    window.history.pushState({}, '', 'products.html');
  } else {
    isViewAll = false;
  }
  renderProducts();
}

export function showAllProducts() {
  isViewAll = true;
  currentCategoryFilter = null;
  currentSearchFilter = null;
  renderProducts();
}

export function generateProductHTML(p) {
    const displayCategory = p.categories && p.categories.length > 0 
        ? (typeof p.categories === 'string' ? p.categories.replace(/[\[\]"]/g,'').split(',')[0] : p.categories[0]) 
        : (p.category || 'Plant');
    
    const isOutOfStock = (p.stock !== undefined && p.stock !== null && p.stock <= 0) || p.availability_status === 'Out of Stock' || p.is_available === false;
    const badgeHTML = isOutOfStock 
        ? `<div class="absolute top-2 right-2 bg-red-500/90 text-white text-[9px] md:text-xs font-bold px-2 py-0.5 rounded-full shadow-lg backdrop-blur-sm z-10 animate-pulse">Out of Stock</div>`
        : (p.badge ? `<div class="absolute top-2 right-2 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[9px] md:text-xs font-bold px-2 py-0.5 rounded-full shadow-lg backdrop-blur-sm z-10">${p.badge}</div>` : '');

    let priceHTML = '';
    const isCarpetGrass = p.name.toLowerCase().includes('carpet grass');
    
    if (isCarpetGrass) {
        priceHTML = `<div class="flex flex-col"><span class="text-sm md:text-lg font-outfit font-extrabold text-emerald-600 drop-shadow-sm">₹3 to ₹15</span><span class="text-[9px] md:text-xs font-bold text-gray-500 uppercase tracking-wide">per sq. ft.</span></div>`;
    } else if (p.discount_price && p.discount_price < p.price) {
        const percentOff = Math.round(((p.price - p.discount_price) / p.price) * 100);
        priceHTML = `
            <div class="flex items-baseline gap-1 md:gap-1.5 flex-wrap">
                <span class="text-sm md:text-lg font-outfit font-extrabold text-emerald-600 drop-shadow-sm">₹${p.discount_price}</span>
                <span class="text-[10px] md:text-xs text-gray-400 line-through font-medium">₹${p.price}</span>
                <span class="text-[9px] md:text-[10px] font-bold text-red-500 bg-red-50 px-1 py-0.5 rounded-sm">${percentOff}% OFF</span>
            </div>`;
    } else if (p.mrp && p.mrp > p.price) {
        const percentOff = Math.round(((p.mrp - p.price) / p.mrp) * 100);
        priceHTML = `
            <div class="flex items-baseline gap-1 md:gap-1.5 flex-wrap">
                <span class="text-sm md:text-lg font-outfit font-extrabold text-emerald-600 drop-shadow-sm">₹${p.price}</span>
                <span class="text-[10px] md:text-xs text-gray-400 line-through font-medium">₹${p.mrp}</span>
                <span class="text-[9px] md:text-[10px] font-bold text-red-500 bg-red-50 px-1 py-0.5 rounded-sm">${percentOff}% OFF</span>
            </div>`;
    } else {
        priceHTML = `<span class="text-sm md:text-lg font-outfit font-extrabold text-emerald-600 drop-shadow-sm">₹${p.price}</span>`;
    }

    const quickAddBtn = isCarpetGrass
        ? `<a href="tel:+917978809687" onclick="event.stopPropagation()" class="shrink-0 bg-emerald-50 hover:bg-primary text-primary hover:text-white border border-emerald-200 text-[11px] md:text-xs font-bold px-2.5 py-1.5 rounded-lg transition-colors active:scale-95">Call</a>`
        : isOutOfStock
            ? `<span class="shrink-0 text-[10px] font-bold text-gray-400">Sold Out</span>`
            : `<button type="button" onclick="event.stopPropagation(); window.RanjitCart.addToCart(${p.id})" class="shrink-0 bg-emerald-50 hover:bg-primary text-primary hover:text-white border border-emerald-200 text-[11px] md:text-xs font-bold px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1 active:scale-95 cursor-pointer"><i data-lucide="plus" class="w-3 h-3"></i> Add</button>`;

    return `
    <div class="product-card group relative bg-white rounded-2xl border border-gray-100 hover:border-emerald-200 shadow-sm hover:shadow-xl transition-all duration-500 flex flex-col min-h-[255px] md:h-[360px] overflow-hidden cursor-pointer animate-on-scroll opacity-0 translate-y-8" onclick="window.RanjitCart.openProductModal(${p.id})">
        <div class="relative h-[130px] md:h-[200px] w-full bg-gray-50 overflow-hidden shrink-0">
        <img src="${p.image}" alt="${p.name}" onerror="this.onerror=null;this.src='/images/indoor_cat.png'" class="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700" loading="lazy" />
        ${badgeHTML}
        <div class="hidden md:flex absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity items-center justify-center z-20">
            <span class="bg-white/90 text-gray-900 text-xs font-bold px-3 py-1.5 rounded-full backdrop-blur-sm shadow-sm flex items-center gap-1.5 transform translate-y-4 group-hover:translate-y-0 transition-all"><i data-lucide="eye" class="w-4 h-4 inline"></i> Quick View</span>
        </div>
        <div class="absolute inset-0 bg-gradient-to-t from-black/35 to-transparent pointer-events-none"></div>
        </div>
        <div class="p-3 md:p-4 flex flex-col flex-grow justify-between gap-2">
          <div>
            <div class="flex items-center justify-between gap-1 mb-1">
              <span class="text-[9px] md:text-[11px] font-bold uppercase tracking-wider text-primary/75 truncate">${displayCategory}</span>
              <div class="flex items-center gap-0.5 shrink-0">
                <i data-lucide="star" class="w-3 h-3 text-amber-500 ${p.avgRating > 0 ? 'fill-amber-500' : ''}"></i>
                <span class="text-[10px] md:text-xs font-bold text-gray-700">${p.avgRating > 0 ? p.avgRating.toFixed(1) : 'New'}</span>
              </div>
            </div>
            <h3 class="text-xs md:text-base font-outfit font-bold text-gray-900 leading-snug line-clamp-2">${p.name}</h3>
            <p class="hidden md:block text-gray-500 text-xs mt-1 line-clamp-1">${p.description || ''}</p>
          </div>
          <div class="flex items-center justify-between gap-1.5 pt-2 border-t border-gray-100 mt-auto">
            ${priceHTML}
            ${quickAddBtn}
          </div>
        </div>
    </div>`;
}

export function openProductModal(productId) {
    const product = PRODUCTS.find(p => p.id === productId);
    if (!product) return;

    if (!document.getElementById('product-quickview-modal')) {
        const modalHtml = `
        <div id="product-quickview-modal" class="fixed inset-0 z-[150] hidden flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div id="product-quickview-overlay" class="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity opacity-0 cursor-pointer" onclick="window.RanjitCart.closeProductModal()"></div>
            <div id="product-quickview-content" class="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl relative z-10 transform scale-95 opacity-0 transition-all duration-300">
                <button onclick="window.RanjitCart.closeProductModal()" class="absolute top-3 right-3 bg-white/80 hover:bg-white backdrop-blur-md rounded-full p-2 text-gray-600 transition-colors z-20 shadow-sm">
                    <i data-lucide="x" class="w-5 h-5"></i>
                </button>
                <div class="relative h-56 sm:h-64 w-full bg-gray-50">
                    <span id="pm-badge" class="absolute top-3 left-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs font-bold px-3 py-1 rounded-full shadow-lg z-20 hidden"></span>
                    <img id="pm-image" src="" class="w-full h-full object-cover">
                </div>
                <div class="p-6">
                    <span id="pm-category" class="text-[10px] font-bold uppercase tracking-wider text-primary/70 mb-1 block"></span>
                    <h2 id="pm-name" class="text-2xl font-outfit font-extrabold text-gray-900 mb-2 leading-tight"></h2>
                    <div class="flex items-center gap-1 mb-3">
                        <i data-lucide="star" class="w-4 h-4 text-amber-500 fill-amber-500"></i>
                        <span id="pm-rating" class="text-sm font-bold text-gray-700"></span>
                        <span id="pm-reviews" class="text-xs text-gray-400 ml-1"></span>
                    </div>
                    <div class="flex items-end gap-3 mb-4 flex-wrap" id="pm-price-container">
                        <!-- Prices injected here -->
                    </div>
                    <p id="pm-desc" class="text-sm text-gray-600 mb-5 line-clamp-3 leading-relaxed"></p>
                    <div id="pm-action-container">
                        <button id="pm-add-btn" class="w-full bg-primary hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl shadow-[0_5px_15px_rgba(45,90,39,0.3)] transition-all flex items-center justify-center gap-2 group">
                            <i data-lucide="shopping-bag" class="w-5 h-5 group-hover:scale-110 transition-transform"></i> Add to Cart
                        </button>
                    </div>
                    <a id="pm-details-link" href="#" class="block text-center text-primary text-xs font-bold mt-4 hover:underline">View Full Details →</a>
                </div>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
    }

    document.getElementById('pm-image').src = product.image;
    document.getElementById('pm-name').textContent = product.name;
    document.getElementById('pm-desc').textContent = product.description || 'Beautiful addition for your garden or indoors.';
    document.getElementById('pm-rating').textContent = product.avgRating > 0 ? product.avgRating.toFixed(1) : 'New';
    document.getElementById('pm-reviews').textContent = product.reviewCount > 0 ? `(${product.reviewCount} reviews)` : '';
    
    const cat = product.categories && product.categories.length > 0 
        ? (typeof product.categories === 'string' ? product.categories.replace(/[\[\]"]/g,'').split(',')[0] : product.categories[0]) 
        : (product.category || 'Plant');
    document.getElementById('pm-category').textContent = cat;
    
    const badgeEl = document.getElementById('pm-badge');
    if (product.stock !== undefined && product.stock <= 0) {
        badgeEl.textContent = 'Out of Stock';
        badgeEl.className = 'absolute top-3 left-3 bg-red-500 text-white text-xs font-bold px-3 py-1 rounded-full shadow-lg z-20';
        badgeEl.classList.remove('hidden');
    } else if (product.badge) {
        badgeEl.textContent = product.badge;
        badgeEl.className = 'absolute top-3 left-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs font-bold px-3 py-1 rounded-full shadow-lg z-20';
        badgeEl.classList.remove('hidden');
    } else {
        badgeEl.classList.add('hidden');
    }

    let priceHTML = '';
    const isCarpetGrassModal = product.name.toLowerCase().includes('carpet grass');
    
    if (isCarpetGrassModal) {
        priceHTML = `
            <div class="flex items-end gap-2 w-full border-b border-emerald-100 pb-2 mb-2">
                <span class="text-2xl font-black text-emerald-600 leading-none">₹3 to ₹15</span>
                <span class="text-sm font-bold text-gray-500 uppercase tracking-wider mb-0.5">per square feet !!</span>
            </div>
        `;
    } else if (product.discount_price && product.discount_price < product.price) {
        const percentOff = Math.round(((product.price - product.discount_price) / product.price) * 100);
        priceHTML = `
            <span class="text-3xl font-black text-emerald-600">₹${product.discount_price}</span>
            <span class="text-base text-gray-400 line-through font-medium mb-1">₹${product.price}</span>
            <span class="text-xs font-bold text-red-500 bg-red-50 px-2 py-1 rounded-md mb-1">${percentOff}% OFF</span>
        `;
    } else if (product.mrp && product.mrp > product.price) {
        const percentOff = Math.round(((product.mrp - product.price) / product.mrp) * 100);
        priceHTML = `
            <span class="text-3xl font-black text-emerald-600">₹${product.price}</span>
            <span class="text-base text-gray-400 line-through font-medium mb-1">₹${product.mrp}</span>
            <span class="text-xs font-bold text-red-500 bg-red-50 px-2 py-1 rounded-md mb-1">${percentOff}% OFF</span>
        `;
    } else {
        priceHTML = `<span class="text-3xl font-black text-emerald-600">₹${product.price}</span>`;
    }
    document.getElementById('pm-price-container').innerHTML = priceHTML;

    // Variants Handling
    const variantsContainer = document.getElementById('pm-variants-container');
    let hasVariants = false;
    let variants = [];
    if (!variantsContainer && document.getElementById('pm-price-container')) {
        document.getElementById('pm-price-container').insertAdjacentHTML('beforebegin', '<div id="pm-variants-container" class="mb-3 hidden"></div>');
    }
    const vContainer = document.getElementById('pm-variants-container');
    
    if (vContainer && !isCarpetGrassModal) {
        variants = product.variants || [];
        if (typeof variants === 'string') {
            try { variants = JSON.parse(variants); } catch(e) { variants = []; }
        }
        hasVariants = Array.isArray(variants) && variants.length > 0;
        
        if (hasVariants) {
            let variantsHTML = '<div class="space-y-2">';
            variants.forEach((v, index) => {
                const checked = index === 0 ? 'checked' : '';
                let priceHTML = `<span class="text-sm font-bold text-emerald-600">₹${v.price}</span>`;
                if (v.mrp && v.mrp > v.price) {
                    priceHTML = `
                        <div class="flex flex-col items-end">
                            <span class="text-sm font-bold text-emerald-600">₹${v.price}</span>
                            <span class="text-[10px] text-gray-400 line-through font-medium">₹${v.mrp}</span>
                        </div>
                    `;
                }
                
                variantsHTML += `
                    <label class="flex items-center justify-between p-2.5 border rounded-lg cursor-pointer hover:bg-gray-50 transition-colors ${index===0 ? 'border-primary bg-emerald-50/30' : 'border-gray-200'}">
                        <div class="flex items-center gap-3">
                            <input type="radio" name="product-variant" value="${index}" ${checked} class="w-4 h-4 text-primary focus:ring-primary" onchange="window.RanjitCart.updateVariantPrice(${productId}, ${index})">
                            <span class="text-sm font-semibold text-gray-800">${v.name}</span>
                        </div>
                        ${priceHTML}
                    </label>
                `;
            });
            variantsHTML += '</div>';
            vContainer.innerHTML = variantsHTML;
            vContainer.classList.remove('hidden');
            
            // Initial price setup
            let initPriceHtml = `<span class="text-3xl font-black text-emerald-600">₹${variants[0].price}</span>`;
            if (variants[0].mrp && variants[0].mrp > variants[0].price) {
                const percentOff = Math.round(((variants[0].mrp - variants[0].price) / variants[0].mrp) * 100);
                initPriceHtml = `
                    <span class="text-3xl font-black text-emerald-600">₹${variants[0].price}</span>
                    <span class="text-base text-gray-400 line-through font-medium mb-1">₹${variants[0].mrp}</span>
                    <span class="text-xs font-bold text-red-500 bg-red-50 px-2 py-1 rounded-md mb-1">${percentOff}% OFF</span>
                `;
            }
            document.getElementById('pm-price-container').innerHTML = initPriceHtml;
        } else {
            vContainer.innerHTML = '';
            vContainer.classList.add('hidden');
        }
    } else if (vContainer) {
        vContainer.classList.add('hidden');
    }

    const actionContainer = document.getElementById('pm-action-container');
    if (isCarpetGrassModal) {
        actionContainer.innerHTML = `
            <a href="tel:+917978809687" class="w-full bg-primary hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl shadow-[0_5px_15px_rgba(45,90,39,0.3)] transition-all flex items-center justify-center gap-2 group">
                <i data-lucide="phone" class="w-5 h-5 group-hover:scale-110 transition-transform"></i> Contact Now
            </a>
        `;
    } else if (product.stock !== undefined && product.stock <= 0) {
        actionContainer.innerHTML = `
            <button disabled class="w-full bg-gray-200 text-gray-500 py-3.5 rounded-xl font-bold cursor-not-allowed flex items-center justify-center gap-2">
                <i data-lucide="x-circle" class="w-5 h-5"></i> Out of Stock
            </button>
        `;
    } else {
        actionContainer.innerHTML = `
            <button id="pm-add-btn" class="w-full bg-primary hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl shadow-[0_5px_15px_rgba(45,90,39,0.3)] transition-all flex items-center justify-center gap-2 group">
                <i data-lucide="shopping-bag" class="w-5 h-5 group-hover:scale-110 transition-transform"></i> Add to Cart
            </button>
        `;
        document.getElementById('pm-add-btn').onclick = () => {
            if (hasVariants) {
                const selectedRadio = document.querySelector('input[name="product-variant"]:checked');
                if (selectedRadio) {
                    const variant = variants[parseInt(selectedRadio.value)];
                    window.RanjitCart.addToCart(product.id, 1, variant.name, variant.price);
                } else {
                    window.RanjitCart.addToCart(product.id);
                }
            } else {
                window.RanjitCart.addToCart(product.id);
            }
            window.RanjitCart.closeProductModal();
        };
    }

    document.getElementById('pm-details-link').href = `products.html?id=${product.id}`;

    const modal = document.getElementById('product-quickview-modal');
    const overlay = document.getElementById('product-quickview-overlay');
    const content = document.getElementById('product-quickview-content');
    
    modal.classList.remove('hidden');
    setTimeout(() => {
        overlay.classList.remove('opacity-0');
        content.classList.remove('scale-95', 'opacity-0');
    }, 10);
    document.body.style.overflow = 'hidden';
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

export function closeProductModal() {
    const modal = document.getElementById('product-quickview-modal');
    const overlay = document.getElementById('product-quickview-overlay');
    const content = document.getElementById('product-quickview-content');
    
    if (overlay) overlay.classList.add('opacity-0');
    if (content) content.classList.add('scale-95', 'opacity-0');
    
    setTimeout(() => {
        if (modal) modal.classList.add('hidden');
        document.body.style.overflow = '';
    }, 300);
}

export function renderProducts() {
  const grids = document.querySelectorAll('.products-grid-container');
  const emptyState = document.getElementById('products-empty-state');
  const filterStatus = document.getElementById('filter-status-container');
  const filterBadge = document.getElementById('active-filter-badge');
  
  if (grids.length === 0) return;

  // Filter & Slice products
  let displayProducts = [...PRODUCTS];
  if (currentCategoryFilter) {
    const filterLower = currentCategoryFilter.toLowerCase();
    displayProducts = displayProducts.filter(p => {
      if (!p.categories) return false;
      let cats = p.categories;
      if (typeof cats === 'string') {
        try { cats = JSON.parse(cats); } catch(e) { cats = []; }
      }
      if (Array.isArray(cats)) {
        return cats.some(c => c.toLowerCase().includes(filterLower));
      }
      return false;
    });
  }
  if (currentSearchFilter) {
    const q = currentSearchFilter.toLowerCase();
    displayProducts = displayProducts.filter(p => {
      const nameMatch = p.name && p.name.toLowerCase().includes(q);
      const descMatch = p.description && p.description.toLowerCase().includes(q);
      let cats = p.categories;
      if (typeof cats === 'string') {
        try { cats = JSON.parse(cats); } catch(e) { cats = []; }
      }
      const catMatch = Array.isArray(cats) && cats.some(c => c.toLowerCase().includes(q));
      return nameMatch || descMatch || catMatch;
    });
  }
  if (!currentCategoryFilter && !currentSearchFilter && !isViewAll) {
    displayProducts = displayProducts.slice(0, 8); // Show only top 8 on default landing view
  }

  if (currentSortMode === 'price-asc') {
    displayProducts.sort((a, b) => (parseFloat(a.discount_price || a.price) || 0) - (parseFloat(b.discount_price || b.price) || 0));
  } else if (currentSortMode === 'price-desc') {
    displayProducts.sort((a, b) => (parseFloat(b.discount_price || b.price) || 0) - (parseFloat(a.discount_price || a.price) || 0));
  } else if (currentSortMode === 'name-asc') {
    displayProducts.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }

  // Update View All Button Visibility
  const viewAllContainer = document.getElementById('view-all-container');
  if (viewAllContainer) {
    if (!currentCategoryFilter && !currentSearchFilter && !isViewAll && PRODUCTS.length > 8) {
      viewAllContainer.classList.remove('hidden');
    } else {
      viewAllContainer.classList.add('hidden');
    }
  }

  // Update Filter UI
  const activeParts = [];
  if (currentCategoryFilter) activeParts.push(currentCategoryFilter);
  if (currentSearchFilter) activeParts.push(`"${currentSearchFilter}"`);
  const activeFilterText = activeParts.join(' • ');
  if (activeFilterText) {
    filterStatus?.classList.remove('hidden');
    filterStatus?.classList.add('flex');
    if (filterBadge) filterBadge.textContent = activeFilterText;
  } else {
    filterStatus?.classList.add('hidden');
    filterStatus?.classList.remove('flex');
  }

  if (displayProducts.length === 0) {
    grids.forEach(grid => grid.classList.add('hidden'));
    emptyState?.classList.remove('hidden');
  } else {
    grids.forEach(grid => grid.classList.remove('hidden'));
    emptyState?.classList.add('hidden');
    
    // Render Products per grid
    grids.forEach(grid => {
      let gridProducts = displayProducts;
      if (grid.dataset.category) {
        const catFilter = grid.dataset.category.toLowerCase();
        const filtered = PRODUCTS.filter(p => {
          let cats = p.categories;
          if (typeof cats === 'string') {
            try { cats = JSON.parse(cats); } catch(e) { cats = []; }
          }
          if (Array.isArray(cats)) {
            return cats.some(c => c.toLowerCase().includes(catFilter));
          }
          return false;
        });
        if (filtered.length > 0) gridProducts = filtered;
      }
      grid.innerHTML = gridProducts.map(generateProductHTML).join('');
    });

    // Re-init Lucide icons for the new DOM elements
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // Observe new elements for scroll animation (immediately reveal horizontal carousel cards)
    const observer = new IntersectionObserver((entries, obs) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.remove('opacity-0', 'translate-y-8');
          entry.target.classList.add('opacity-100', 'translate-y-0');
          obs.unobserve(entry.target);
        }
      });
    }, { rootMargin: '50px', threshold: 0.05 });

    grids.forEach(grid => {
      const isHorizontalCarousel = grid.id === 'mobile-products-grid';
      grid.querySelectorAll('.animate-on-scroll').forEach(el => {
        if (isHorizontalCarousel) {
          el.classList.remove('opacity-0', 'translate-y-8');
          el.classList.add('opacity-100', 'translate-y-0');
        } else {
          observer.observe(el);
        }
      });
    });
  }
}

// ─── Cart Badge Update ───────────────────────────────────────
function updateCartUI() {
  // Update all badge elements
  document.querySelectorAll('.cart-badge').forEach(badge => {
    const count = getCartCount();
    badge.textContent = count;
    badge.classList.toggle('hidden', count === 0);
    // Pulse animation
    badge.classList.add('animate-bounce');
    setTimeout(() => badge.classList.remove('animate-bounce'), 500);
  });
  renderCartDrawerItems();
  renderCheckoutSummary();
}

// ─── Cart Drawer Rendering ───────────────────────────────────
function updateDrawerCheckoutButtonState() {
  const checkoutBtn = document.getElementById('cart-checkout-btn');
  if (!checkoutBtn) return;

  if (cart.length === 0) {
    checkoutBtn.disabled = true;
    checkoutBtn.innerHTML = '<i data-lucide="credit-card" class="w-5 h-5"></i> Proceed to Checkout';
  } else if (!verifiedPincode) {
    checkoutBtn.disabled = true;
    checkoutBtn.innerHTML = '<i data-lucide="map-pin" class="w-5 h-5"></i> Verify Pincode to Proceed';
  } else {
    checkoutBtn.disabled = false;
    checkoutBtn.innerHTML = '<i data-lucide="credit-card" class="w-5 h-5"></i> Proceed to Checkout';
  }
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function renderCartOfferProgress(subtotal) {
  const box = document.getElementById('cart-offer-progress');
  if (!box) return;

  if (cart.length === 0) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const tiers = Object.entries(VALID_COUPONS)
    .filter(([, details]) => details.minSpend > 0)
    .sort((a, b) => a[1].minSpend - b[1].minSpend);

  if (tiers.length === 0) {
    box.classList.add('hidden');
    return;
  }

  const nextTier = tiers.find(([, details]) => subtotal < details.minSpend);
  box.classList.remove('hidden');

  if (nextTier) {
    const [code, details] = nextTier;
    const remaining = Math.max(0, Math.ceil(details.minSpend - subtotal));
    const pct = Math.min(100, Math.max(8, Math.round((subtotal / details.minSpend) * 100)));
    box.innerHTML = `
      <div class="bg-emerald-50/80 border border-emerald-100 rounded-xl p-2.5">
        <div class="flex items-center justify-between text-xs font-semibold text-emerald-900 mb-1.5 gap-2">
          <span class="flex items-center gap-1.5 truncate"><i data-lucide="sparkles" class="w-3.5 h-3.5 text-emerald-600 shrink-0"></i>Add ₹${remaining.toLocaleString('en-IN')} for <strong class="text-emerald-700">${escapeHtml(code)}</strong></span>
          <span class="text-[11px] font-bold text-emerald-700 shrink-0">${pct}%</span>
        </div>
        <div class="w-full h-1.5 bg-emerald-100 rounded-full overflow-hidden">
          <div class="h-full bg-emerald-600 rounded-full transition-all duration-300" style="width: ${pct}%"></div>
        </div>
      </div>`;
  } else {
    const topCode = tiers[tiers.length - 1][0];
    box.innerHTML = `
      <div class="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-800">
        <i data-lucide="party-popper" class="w-4 h-4 text-emerald-600 shrink-0"></i>
        <span>All savings unlocked! Apply <strong>${escapeHtml(topCode)}</strong> at checkout.</span>
      </div>`;
  }
}

function renderCartDrawerItems() {
  const list = document.getElementById('cart-items-list');
  const emptyMsg = document.getElementById('cart-empty');
  const subtotalEl = document.getElementById('cart-subtotal');
  const drawerCountEl = document.getElementById('cart-drawer-count');
  const clearBtn = document.getElementById('cart-clear-btn');

  if (!list) return;

  const totalCount = getCartCount();
  if (drawerCountEl) {
    if (totalCount > 0) {
      drawerCountEl.textContent = `${totalCount} ${totalCount === 1 ? 'item' : 'items'}`;
      drawerCountEl.classList.remove('hidden');
    } else {
      drawerCountEl.classList.add('hidden');
    }
  }
  if (clearBtn) {
    clearBtn.classList.toggle('hidden', cart.length === 0);
  }

  if (cart.length === 0) {
    list.innerHTML = '';
    if (emptyMsg) emptyMsg.classList.remove('hidden');
    if (subtotalEl) subtotalEl.textContent = '₹0';
    renderCartOfferProgress(0);
    updateDrawerCheckoutButtonState();
    return;
  }

  if (emptyMsg) emptyMsg.classList.add('hidden');

  const subtotal = getCartTotal();
  renderCartOfferProgress(subtotal);

  list.innerHTML = cart.map(item => {
    const originalPrice = item.price * item.qty;
    let finalPrice = originalPrice;
    let b2bBadge = '';

    if (item.qty >= 50) {
      finalPrice = originalPrice * 0.8;
      b2bBadge = `<span class="bg-amber-100 text-amber-800 text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider block mt-1 w-max shadow-sm">B2B Discount (20% Off)</span>`;
    }

    const mrpBadge = item.originalMrp && item.originalMrp > item.price
      ? `<span class="text-xs text-gray-400 line-through font-normal ml-1">₹${Number(item.originalMrp).toLocaleString('en-IN')}</span>`
      : '';

    const itemKey = String(item.cartItemId || item.id).replace(/'/g, "\\'");

    return `
      <div class="flex items-center gap-3 bg-gray-50 rounded-2xl p-3 border border-gray-100 transition-all hover:border-primary/20">
        <img src="${item.image}" alt="${escapeHtml(item.name)}" onerror="this.onerror=null;this.src='/images/logo.jpg';" class="w-16 h-16 rounded-xl object-cover flex-shrink-0 shadow-sm bg-white" />
        <div class="flex-1 min-w-0">
          <h4 class="font-semibold text-gray-900 text-sm truncate">${escapeHtml(item.name)}</h4>
          ${item.variantName ? `<p class="text-xs text-gray-500 font-medium mb-0.5">Variant: ${escapeHtml(item.variantName)}</p>` : ''}
          <p class="text-primary font-bold text-sm">₹${Number(item.price).toLocaleString('en-IN')}${mrpBadge}</p>
          ${b2bBadge}
          <div class="flex items-center gap-2 mt-1.5">
            <button type="button" onclick="window.RanjitCart.updateQty('${itemKey}', -1)" aria-label="Decrease quantity" class="w-8 h-8 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-700 font-bold text-base flex items-center justify-center transition-colors">−</button>
            <span class="font-bold text-sm w-6 text-center">${item.qty}</span>
            <button type="button" onclick="window.RanjitCart.updateQty('${itemKey}', 1)" aria-label="Increase quantity" class="w-8 h-8 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary font-bold text-base flex items-center justify-center transition-colors">+</button>
          </div>
        </div>
        <div class="text-right flex flex-col items-end gap-1 shrink-0">
          ${item.qty >= 50 ? `<span class="text-xs text-gray-400 line-through font-semibold">₹${originalPrice.toLocaleString('en-IN')}</span>` : ''}
          <span class="font-bold text-gray-900 text-sm">₹${finalPrice.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
          <button type="button" onclick="window.RanjitCart.removeFromCart('${itemKey}')" class="text-red-400 hover:text-red-600 transition-colors p-1.5 rounded-lg hover:bg-red-50" title="Remove">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');

  if (subtotalEl) subtotalEl.textContent = `₹${subtotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  updateDrawerCheckoutButtonState();
}

// ─── Cart Drawer Toggle ──────────────────────────────────────
export function openCartDrawer() {
  const drawer = document.getElementById('cart-drawer');
  const overlay = document.getElementById('cart-overlay');
  if (!drawer) return;
  renderCartDrawerItems();
  drawer.classList.remove('translate-x-full');
  if (overlay) {
    overlay.classList.remove('hidden');
    setTimeout(() => overlay.classList.remove('opacity-0'), 10);
  }
  document.body.style.overflow = 'hidden';
}

export function closeCartDrawer() {
  const drawer = document.getElementById('cart-drawer');
  const overlay = document.getElementById('cart-overlay');
  if (!drawer) return;
  drawer.classList.add('translate-x-full');
  if (overlay) {
    overlay.classList.add('opacity-0');
    setTimeout(() => overlay.classList.add('hidden'), 300);
  }
  document.body.style.overflow = '';
}

// ─── Render Checkout Summary ─────────────────────────────────
function renderCheckoutSummary() {
  const summaryContainer = document.getElementById('checkout-order-summary');
  if (!summaryContainer) return;

  const shippingSelect = document.getElementById('checkout-shipping');
  let shippingCost = 0;
  if (shippingSelect) {
    if (shippingSelect.value.includes('Standard')) shippingCost = 49;
    else if (shippingSelect.value.includes('Express')) shippingCost = 79;
  }

  const subtotal = getCartTotal();
  const dynamicBanner = document.getElementById('dynamic-coupon-banner');
  
  // Smart Coupon Suggestion Engine
  if (dynamicBanner) {
    dynamicBanner.classList.remove('hidden');
    dynamicBanner.className = "mb-4 flex gap-3 overflow-x-auto custom-scrollbar pb-2 snap-x";
    
    const availableCoupons = Object.entries(VALID_COUPONS).map(([code, details]) => {
      const isEligible = subtotal >= details.minSpend;
      const progress = isEligible ? 100 : Math.min(100, (subtotal / details.minSpend) * 100);
      const remaining = isEligible ? 0 : details.minSpend - subtotal;
      
      let icon = 'tag';
      let color = 'blue';
      if (details.type === 'shipping') { icon = 'truck'; color = 'purple'; }
      else if (details.value >= 15) { icon = 'party-popper'; color = 'amber'; }
      else if (details.minSpend > 0) { icon = 'gift'; color = 'emerald'; }
      
      const applyAction = isEligible
        ? `onclick="window.RanjitCart.setPromoCode('${code}')"`
        : `onclick="window.RanjitCart.notifyLockedCoupon('${code}', ${Math.ceil(remaining)})"`;
        
      return `
        <div class="snap-center shrink-0 w-64 bg-white border ${isEligible ? `border-${color}-200` : 'border-gray-200'} rounded-xl p-3 shadow-sm relative overflow-hidden group cursor-pointer transition-all ${isEligible ? 'hover:border-primary hover:shadow-md' : 'opacity-70'}" ${applyAction}>
          <div class="flex items-center justify-between mb-1.5">
            <div class="flex items-center gap-1.5">
              <div class="w-6 h-6 rounded-full bg-${color}-50 flex items-center justify-center border border-${color}-100">
                <i data-lucide="${icon}" class="w-3 h-3 text-${color}-500"></i>
              </div>
              <span class="font-bold text-gray-900 text-sm tracking-wide">${code}</span>
            </div>
            ${isEligible 
              ? `<span class="text-[10px] font-bold text-white bg-primary px-2 py-0.5 rounded-full shadow-sm">APPLY</span>` 
              : `<span class="text-[10px] font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full"><i data-lucide="lock" class="w-3 h-3 inline"></i> LOCKED</span>`
            }
          </div>
          <p class="text-[11px] text-gray-600 font-medium line-clamp-1">${details.desc}</p>
          
          ${!isEligible ? `
            <div class="mt-2">
              <div class="w-full bg-gray-100 rounded-full h-1.5 mb-1 overflow-hidden">
                <div class="bg-gray-400 h-1.5 rounded-full" style="width: ${progress}%"></div>
              </div>
              <p class="text-[9px] text-gray-500 font-bold text-right">Add ₹${remaining.toLocaleString('en-IN')} more</p>
            </div>
          ` : ''}
          
          ${isEligible ? `
            <div class="absolute -right-4 -bottom-4 opacity-5 group-hover:opacity-10 transition-opacity">
              <i data-lucide="${icon}" class="w-16 h-16 text-${color}-600 transform -rotate-12"></i>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
    
    dynamicBanner.innerHTML = availableCoupons;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  let discountAmount = 0;
  
  // Re-verify coupon min-spend
  if (appliedCoupon && subtotal < appliedCoupon.minSpend) {
    appliedCoupon = null;
    const msgEl = document.getElementById('promo-message');
    if (msgEl) {
      msgEl.classList.remove('hidden', 'text-emerald-600');
      msgEl.classList.add('text-red-500');
      msgEl.textContent = 'Coupon removed. Cart total is below minimum spend.';
    }
  }

  let originalShipping = shippingCost;
  if (appliedCoupon) {
    if (appliedCoupon.type === 'percent') discountAmount = (subtotal * appliedCoupon.value) / 100;
    else if (appliedCoupon.type === 'flat') discountAmount = Math.min(subtotal, appliedCoupon.value);
    else if (appliedCoupon.type === 'shipping') shippingCost = 0;
  }

  // Update active coupon pill if present
  const pillEl = document.getElementById('applied-coupon-pill');
  if (pillEl) {
    if (appliedCoupon) {
      pillEl.classList.remove('hidden');
      pillEl.innerHTML = `
        <span class="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800">
          <i data-lucide="badge-check" class="w-4 h-4 text-emerald-600"></i>
          Applied: <span class="tracking-wide">${escapeHtml(appliedCoupon.code)}</span>
        </span>
        <button type="button" onclick="window.RanjitCart.removeCoupon()" class="text-xs font-bold text-red-600 hover:text-red-700 underline underline-offset-2">Remove</button>
      `;
    } else {
      pillEl.classList.add('hidden');
      pillEl.innerHTML = '';
    }
  }

  const total = Math.max(0, (subtotal + shippingCost) - discountAmount);
  
  let giftFee = 0;
  const giftChk = document.getElementById('checkout-is-gift');
  if (giftChk && giftChk.checked && checkoutFeatures.gifting_enabled) {
    giftFee = parseInt(checkoutFeatures.gifting_fee) || 49;
  }
  const finalTotal = Math.max(0, total + giftFee);

  summaryContainer.innerHTML = cart.map(item => {
    const lineTotal = item.qty >= 50 ? item.price * item.qty * 0.8 : item.price * item.qty;
    return `
    <div class="flex flex-col text-sm py-1.5 border-b border-gray-100 last:border-0">
      <div class="flex justify-between items-center gap-2">
        <span class="text-gray-700 truncate">${escapeHtml(item.name)} × ${item.qty}</span>
        <span class="font-bold text-gray-900 shrink-0">₹${lineTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
      </div>
      ${item.variantName ? `<span class="text-xs text-gray-500">Variant: ${escapeHtml(item.variantName)}</span>` : ''}
    </div>
  `;
  }).join('');

  if (appliedCoupon && appliedCoupon.type === 'shipping') {
    summaryContainer.innerHTML += `
    <div class="flex justify-between items-center text-sm py-1.5 border-b border-gray-100 last:border-0">
      <span class="text-gray-600">Delivery Charges</span>
      <span class="font-bold text-emerald-600">Free <span class="text-xs text-emerald-500 opacity-80">(${appliedCoupon.code})</span></span>
    </div>`;
  } else if (shippingCost > 0) {
    summaryContainer.innerHTML += `
    <div class="flex justify-between items-center text-sm py-1.5 border-b border-gray-100 last:border-0">
      <span class="text-gray-600">Delivery Charges</span>
      <span class="font-bold text-gray-900">+₹${shippingCost}</span>
    </div>`;
  } else {
    summaryContainer.innerHTML += `
    <div class="flex justify-between items-center text-sm py-1.5 border-b border-gray-100 last:border-0">
      <span class="text-gray-600">Delivery Charges</span>
      <span class="font-bold text-emerald-600">Free</span>
    </div>`;
  }

  if (discountAmount > 0) {
    summaryContainer.innerHTML += `
    <div class="flex justify-between items-center text-sm py-1.5 border-b border-gray-100 last:border-0">
      <span class="text-emerald-600 flex items-center gap-1"><i data-lucide="tag" class="w-3 h-3"></i> Discount (${appliedCoupon.code})</span>
      <span class="font-bold text-emerald-600">-₹${discountAmount.toLocaleString('en-IN', {maximumFractionDigits: 0})}</span>
    </div>`;
  }

  if (giftFee > 0) {
    summaryContainer.innerHTML += `
    <div class="flex justify-between items-center text-sm py-1.5 border-b border-gray-100 last:border-0">
      <span class="text-amber-600 flex items-center gap-1"><i data-lucide="gift" class="w-3 h-3"></i> Gift Wrapping</span>
      <span class="font-bold text-amber-600">+₹${giftFee}</span>
    </div>`;
  }

  summaryContainer.innerHTML += `
    <div class="flex justify-between items-center text-base pt-3 mt-2 border-t-2 border-primary/20">
      <span class="font-bold text-gray-900">Total Amount</span>
      <span class="font-extrabold text-primary text-xl">₹${finalTotal.toLocaleString('en-IN', {maximumFractionDigits: 0})}</span>
    </div>`;

  // Sync live payable amount & UPI deep link in UPI payment box
  const upiAmountEl = document.getElementById('checkout-upi-amount');
  const upiDeepLink = document.getElementById('checkout-upi-deeplink');
  const roundedTotal = Math.max(0, Math.round(finalTotal));
  if (upiAmountEl) {
    upiAmountEl.textContent = `₹${roundedTotal.toLocaleString('en-IN')}`;
  }
  if (upiDeepLink) {
    upiDeepLink.href = `upi://pay?pa=${encodeURIComponent(UPI_ID)}&pn=${encodeURIComponent(UPI_PAYEE_NAME)}&am=${roundedTotal}&cu=INR&tn=${encodeURIComponent('Ranjit Nursery Order')}`;
  }
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

export function notifyLockedCoupon(code, remaining) {
  showToast(`Add ₹${Number(remaining).toLocaleString('en-IN')} more to unlock ${code}.`);
}

export function syncShippingOptionCards() {
  const shippingSelect = document.getElementById('checkout-shipping');
  if (!shippingSelect) return;
  const val = shippingSelect.value;
  document.querySelectorAll('.shipping-option-card').forEach(card => {
    const isMatch = card.dataset.shipping === val;
    card.classList.toggle('border-primary', isMatch);
    card.classList.toggle('bg-emerald-50/70', isMatch);
    card.classList.toggle('ring-1', isMatch);
    card.classList.toggle('ring-primary/30', isMatch);
    card.classList.toggle('border-gray-200', !isMatch);
    card.classList.toggle('bg-white', !isMatch);
  });
}

export function selectShippingMethod(methodValue) {
  const shippingSelect = document.getElementById('checkout-shipping');
  if (shippingSelect) {
    shippingSelect.value = methodValue;
    syncShippingOptionCards();
    renderCheckoutSummary();
  }
}

export async function copyUpiId() {
  const ok = await copyTextToClipboard(UPI_ID);
  const label = document.getElementById('copy-upi-btn-text');
  if (label) {
    const orig = label.textContent;
    label.textContent = ok ? 'Copied!' : UPI_ID;
    setTimeout(() => { label.textContent = orig; }, 2000);
  }
  showToast(ok ? `UPI ID copied: ${UPI_ID}` : `UPI ID: ${UPI_ID}`);
}

// ─── Checkout Features Logic ─────────────────────────────────
export function toggleGift() {
  const chk = document.getElementById('checkout-is-gift');
  const msg = document.getElementById('gift-message-container');
  const msgInput = document.getElementById('checkout-gift-message');
  if (chk && msg) {
    if (chk.checked) {
      msg.classList.remove('hidden');
    } else {
      msg.classList.add('hidden');
      if (msgInput) msgInput.value = '';
    }
  }
  renderCheckoutSummary();
};

function renderCheckoutAddons() {
  const container = document.getElementById('checkout-addons-container');
  if (!container || !checkoutFeatures.addons_enabled) return;

  const category = (checkoutFeatures.addon_category || '').toLowerCase();
  
  // Find products that match the addon category
  const addonProducts = PRODUCTS.filter(p => {
    let cats = p.categories;
    if (typeof cats === 'string') {
      try { cats = JSON.parse(cats); } catch(e) { cats = []; }
    }
    if (Array.isArray(cats)) {
      return cats.some(c => c.toLowerCase().includes(category));
    }
    return false;
  }).slice(0, 5); // show top 5

  if (addonProducts.length === 0) {
    document.getElementById('checkout-addons-section')?.classList.add('hidden');
    return;
  }

  container.innerHTML = addonProducts.map(p => {
    let variants = [];
    try {
      variants = typeof p.variants === 'string' ? JSON.parse(p.variants) : p.variants;
    } catch(e) {}
    let price = p.price;
    if (variants && variants.length > 0) {
      price = variants[0].selling_price || variants[0].price || p.price;
    }

    const firstVariantName = (variants && variants.length > 0 && variants[0].name) ? variants[0].name.replace(/'/g, "\\'") : '';

    return `
      <div class="snap-start shrink-0 w-36 bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm flex flex-col">
        <img src="${p.image}" class="w-full h-24 object-cover" alt="${p.name}">
        <div class="p-2 flex flex-col flex-1">
          <h5 class="text-xs font-bold text-gray-800 line-clamp-1 mb-1">${p.name}</h5>
          <div class="flex items-center justify-between mt-auto">
            <span class="text-sm font-bold text-primary">₹${price}</span>
            <button type="button" onclick="window.RanjitCart.addToCart(${p.id}, 1, '${firstVariantName || ''}' || null, ${price})" class="bg-primary/10 text-primary hover:bg-primary hover:text-white rounded-full p-1.5 transition-colors">
              <i data-lucide="plus" class="w-3 h-3"></i>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
  
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

// ─── Checkout Modal ──────────────────────────────────────────
export function openCheckoutModal() {
  closeCartDrawer();
  const modal = document.getElementById('checkout-modal');
  const overlay = document.getElementById('checkout-overlay');
  const content = document.getElementById('checkout-content');
  if (!modal) return;

  // Ensure default shipping option is selected cleanly instead of blank placeholder
  const shippingSelect = document.getElementById('checkout-shipping');
  if (shippingSelect && !shippingSelect.value) {
    const stdOpt = Array.from(shippingSelect.options).find(o => !o.disabled && o.value);
    if (stdOpt) shippingSelect.value = stdOpt.value;
  }
  syncShippingOptionCards();
  clearCheckoutFormError();

  // Render order summary inside the modal
  renderCheckoutSummary();

  const checkoutPincodeInput = document.getElementById('checkout-pincode');
  if (checkoutPincodeInput && verifiedPincode) {
    checkoutPincodeInput.value = verifiedPincode;
    checkoutPincodeInput.dispatchEvent(new Event('input'));
  }

  generateCaptcha();

  // Load Saved Details
  let savedDetails = {};
  try {
    savedDetails = JSON.parse(localStorage.getItem('ranjit_saved_details') || '{}');
  } catch (e) {}
  const nameEl = document.getElementById('checkout-name');
  const phoneEl = document.getElementById('checkout-phone');
  const addrEl = document.getElementById('checkout-address');
  if (savedDetails.name && nameEl) nameEl.value = savedDetails.name;
  if (savedDetails.phone && phoneEl) phoneEl.value = savedDetails.phone;
  if (savedDetails.address && addrEl) addrEl.value = savedDetails.address;
  // Let user type pincode or let verifiedPincode take precedence
  
  // Apply Checkout Features
  const addonsSection = document.getElementById('checkout-addons-section');
  const giftingSection = document.getElementById('checkout-gifting-section');
  const dateSection = document.getElementById('checkout-date-section');
  const notesSection = document.getElementById('checkout-notes-section');
  const giftingFeeText = document.getElementById('gifting-fee-text');

  if (checkoutFeatures.addons_enabled && addonsSection) {
    addonsSection.classList.remove('hidden');
    renderCheckoutAddons();
  } else if (addonsSection) {
    addonsSection.classList.add('hidden');
  }

  if (checkoutFeatures.gifting_enabled && giftingSection) {
    giftingSection.classList.remove('hidden');
    if (giftingFeeText) giftingFeeText.textContent = `Add premium gift wrapping (+₹${checkoutFeatures.gifting_fee || 49})`;
    // Reset gift state
    const giftChk = document.getElementById('checkout-is-gift');
    if (giftChk) giftChk.checked = false;
    document.getElementById('gift-message-container')?.classList.add('hidden');
    window.RanjitCart.toggleGift(); // update total
  } else if (giftingSection) {
    giftingSection.classList.add('hidden');
  }

  if (checkoutFeatures.date_picker_enabled && dateSection) {
    dateSection.classList.remove('hidden');
  } else if (dateSection) {
    dateSection.classList.add('hidden');
  }

  if (checkoutFeatures.order_notes_enabled && notesSection) {
    notesSection.classList.remove('hidden');
  } else if (notesSection) {
    notesSection.classList.add('hidden');
  }

  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.classList.remove('opacity-0');
    if (content) {
      content.classList.remove('scale-95');
      content.classList.add('scale-100');
    }
  }, 10);
  document.body.style.overflow = 'hidden';
}

export function closeCheckoutModal() {
  const modal = document.getElementById('checkout-modal');
  const content = document.getElementById('checkout-content');
  if (!modal) return;
  modal.classList.add('opacity-0');
  if (content) {
    content.classList.remove('scale-100');
    content.classList.add('scale-95');
  }
  setTimeout(() => modal.classList.add('hidden'), 300);
  document.body.style.overflow = '';
}

function showCheckoutFormError(message, focusEl = null) {
  const errEl = document.getElementById('checkout-form-error');
  const errText = document.getElementById('checkout-form-error-text');
  if (errEl && errText) {
    errText.textContent = message;
    errEl.classList.remove('hidden');
  } else {
    showToast(message);
  }
  if (focusEl) {
    focusEl.classList.add('ring-2', 'ring-red-400', 'border-red-400');
    const clearRing = () => {
      focusEl.classList.remove('ring-2', 'ring-red-400', 'border-red-400');
      clearCheckoutFormError();
    };
    focusEl.addEventListener('input', clearRing, { once: true });
    focusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    focusEl.focus();
  } else if (errEl) {
    errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function clearCheckoutFormError() {
  const errEl = document.getElementById('checkout-form-error');
  if (errEl) errEl.classList.add('hidden');
}

export function closeOrderConfirmation() {
  const modal = document.getElementById('order-confirmation-modal');
  if (modal) modal.classList.add('hidden');
  document.body.style.overflow = '';
}

export function showOrderConfirmation({ orderId, custName, total, paymentMethod, waUrl }) {
  let modal = document.getElementById('order-confirmation-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'order-confirmation-modal';
    modal.className = 'fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm';
    document.body.appendChild(modal);
  }

  const payLabel = paymentMethod === 'upi' ? 'UPI Payment' : 'Cash on Delivery (COD)';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-emerald-100 text-center relative animate-fade-in">
      <div class="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-4 shadow-sm">
        <i data-lucide="check-circle-2" class="w-9 h-9"></i>
      </div>
      <h3 class="font-display text-2xl font-bold text-gray-900 mb-1">Order Confirmed!</h3>
      <p class="text-sm text-gray-600 mb-5">Thank you, <span class="font-semibold text-gray-900">${escapeHtml(custName)}</span>. Your plants are being prepared with care.</p>

      <div class="bg-gray-50 rounded-2xl p-4 border border-gray-100 mb-5 text-left space-y-2.5 text-sm">
        <div class="flex items-center justify-between gap-2">
          <span class="text-gray-500">Order ID</span>
          <div class="flex items-center gap-2">
            <span class="font-mono font-bold text-gray-900" id="confirm-order-id">${escapeHtml(orderId)}</span>
            <button type="button" id="copy-confirm-order-btn" class="text-xs font-bold text-primary bg-primary/10 hover:bg-primary/20 px-2 py-1 rounded-lg transition-colors">Copy</button>
          </div>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-gray-500">Total Amount</span>
          <span class="font-extrabold text-primary text-base">₹${Math.round(total).toLocaleString('en-IN')}</span>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-gray-500">Payment</span>
          <span class="font-semibold text-gray-800">${payLabel}</span>
        </div>
      </div>

      <div class="space-y-2.5">
        <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="w-full py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all">
          <i data-lucide="message-circle" class="w-5 h-5"></i> Send Order Details on WhatsApp
        </a>
        <div class="grid grid-cols-2 gap-2.5">
          <button type="button" id="confirm-track-btn" class="py-3 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 font-semibold text-sm flex items-center justify-center gap-1.5 transition-colors">
            <i data-lucide="package-search" class="w-4 h-4"></i> Track Order
          </button>
          <button type="button" id="confirm-continue-btn" class="py-3 px-3 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-700 font-semibold text-sm transition-colors">
            Continue Shopping
          </button>
        </div>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  const copyBtn = document.getElementById('copy-confirm-order-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(orderId);
      copyBtn.textContent = ok ? 'Copied!' : 'Copy';
      showToast(ok ? `Order ID copied: ${orderId}` : `Order ID: ${orderId}`);
    });
  }
  const trackBtn = document.getElementById('confirm-track-btn');
  if (trackBtn) {
    trackBtn.addEventListener('click', () => {
      closeOrderConfirmation();
      openTrackModal();
      const input = document.getElementById('track-order-id');
      if (input) input.value = orderId;
    });
  }
  const contBtn = document.getElementById('confirm-continue-btn');
  if (contBtn) {
    contBtn.addEventListener('click', closeOrderConfirmation);
  }
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

// ─── Place Order via WhatsApp & Supabase ──────────────────────
export async function placeOrder() {
  clearCheckoutFormError();

  const nameEl = document.getElementById('checkout-name');
  const addrEl = document.getElementById('checkout-address');
  const phoneEl = document.getElementById('checkout-phone');
  const custName = nameEl?.value?.trim();
  const custAddr = addrEl?.value?.trim();
  const custPhone = phoneEl?.value?.trim();
  const pincodeEl = document.getElementById('checkout-pincode');
  const custPincode = pincodeEl ? pincodeEl.value.trim() : (verifiedPincode || '');
  const shippingEl = document.getElementById('checkout-shipping');
  const shipping = shippingEl?.value || 'Standard (3-5 days)';
  const utr = document.getElementById('checkout-utr')?.value?.trim();

  const pincodeError = document.getElementById('pincode-error');
  if (pincodeError) pincodeError.classList.add('hidden');

  if (!custName) {
    showCheckoutFormError('Please enter your full name.', nameEl);
    return;
  }
  const digitsPhone = (custPhone || '').replace(/\D/g, '');
  if (!custPhone || digitsPhone.length < 10) {
    showCheckoutFormError('Please enter a valid 10-digit WhatsApp / mobile number.', phoneEl);
    return;
  }
  if (!custAddr) {
    showCheckoutFormError('Please enter your full delivery address.', addrEl);
    return;
  }
  if (pincodeEl && !/^\d{6}$/.test(custPincode)) {
    showCheckoutFormError('Please enter a valid 6-digit delivery pincode.', pincodeEl);
    return;
  }

  // Rate Limiting Check (Max 2 orders per 30 mins)
  const rateLimitKey = 'ranjitNursery_orderLogs';
  const logs = JSON.parse(localStorage.getItem(rateLimitKey) || '[]');
  const now = Date.now();
  const recentLogs = logs.filter(time => now - time < 30 * 60 * 1000);
  if (recentLogs.length >= 2) {
    showCheckoutFormError('You have reached the maximum order limit (2 orders per 30 mins). Please try again shortly.');
    return;
  }

  // Captcha Check
  const captchaInput = document.getElementById('captcha-answer');
  const captchaError = document.getElementById('captcha-error');
  if (captchaInput && window.currentCaptchaAnswer) {
    if (parseInt(captchaInput.value) !== window.currentCaptchaAnswer) {
      if (captchaError) captchaError.classList.remove('hidden');
      showCheckoutFormError('Please solve the quick math check correctly.', captchaInput);
      return;
    } else {
      if (captchaError) captchaError.classList.add('hidden');
    }
  }

  const paymentMethod = document.querySelector('input[name="payment-method"]:checked')?.value || 'upi';
  const utrError = document.getElementById('utr-error');

  if (paymentMethod === 'upi') {
    if (!utr || utr.length !== 12 || !/^\d{12}$/.test(utr)) {
      if (utrError) utrError.classList.remove('hidden');
      showCheckoutFormError('Please enter a valid 12-digit UPI Transaction ID / UTR number.', document.getElementById('checkout-utr'));
      return;
    } else {
      if (utrError) utrError.classList.add('hidden');
    }
  }

  // Pincode Validation
  if (allowedPincodes.length > 0 && !allowedPincodes.includes(custPincode)) {
    if (pincodeError) {
      pincodeError.classList.remove('hidden');
    }
    showCheckoutFormError("Sorry, we don't deliver to this pincode yet.", pincodeEl);
    return;
  }

  const btn = document.getElementById('place-order-btn');
  const originalBtnText = btn.innerHTML;
  btn.innerHTML = `<i data-lucide="loader-2" class="w-5 h-5 animate-spin"></i> Processing...`;
  btn.disabled = true;

  try {
    // Log order for rate limiting
    logs.push(now);
    localStorage.setItem(rateLimitKey, JSON.stringify(logs));

    // 1. Calculate Costs
    let shippingCost = 0;
    if (shipping && shipping.includes('Standard')) shippingCost = 49;
    else if (shipping && shipping.includes('Express')) shippingCost = 79;

    const subtotal = getCartTotal();
    let discountAmount = 0;
    if (appliedCoupon) {
      if (appliedCoupon.type === 'percent') discountAmount = (subtotal * appliedCoupon.value) / 100;
      else if (appliedCoupon.type === 'flat') discountAmount = Math.min(subtotal, appliedCoupon.value);
      else if (appliedCoupon.type === 'shipping') shippingCost = 0;
    }

    // New Checkout Features Data
    const isGift = document.getElementById('checkout-is-gift')?.checked || false;
    const giftMessage = document.getElementById('checkout-gift-message')?.value?.trim() || '';
    const giftFee = isGift && checkoutFeatures.gifting_enabled ? (parseInt(checkoutFeatures.gifting_fee) || 49) : 0;
    const deliveryDate = document.getElementById('checkout-delivery-date')?.value || '';
    const deliveryTime = document.getElementById('checkout-delivery-time')?.value || '';
    const orderNotes = document.getElementById('checkout-notes')?.value?.trim() || '';
    const saveDetails = document.getElementById('checkout-save-details')?.checked || false;

    if (saveDetails) {
      localStorage.setItem('ranjit_saved_details', JSON.stringify({
        name: custName,
        phone: custPhone,
        address: custAddr
      }));
    }

    const total = Math.max(0, (subtotal + shippingCost + giftFee) - discountAmount);
    
    // Generate Order ID (Local Time)
    const d = new Date();
    const dateStr = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const randStr = Math.floor(1000 + Math.random() * 9000);
    const orderId = `ORD-${dateStr}-${randStr}`;

    // 2. Insert into Supabase 'orders' table
    if (supabase) {
      const { error } = await supabase.from('orders').insert({
        id: orderId,
        customer_name: custName,
        customer_phone: custPhone,
        customer_address: custAddr,
        pincode: custPincode,
        shipping_method: shipping || 'Standard',
        items: cart,
        total_amount: total,
        payment_method: paymentMethod,
        utr: paymentMethod === 'upi' ? utr : null,
        status: 'Processing'
      });
      if (error) {
        const isNetworkErr = !error.code && (error.message?.includes('Failed to fetch') || error.message?.includes('AbortError') || error.message?.includes('aborted'));
        console.error("Supabase order insert error:", error);
        if (!isNetworkErr) {
          throw new Error("Failed to save order to database.");
        }
      }
    }

    // 3. Build WhatsApp Message
    let msg = `🌿 *NEW ORDER — Ranjit Nursery* 🌿\n`;
    msg += `━━━━━━━━━━━━━━━━━━\n`;
    msg += `*Order ID:* ${orderId}\n`;
    msg += `*Customer:* ${custName}\n`;
    msg += `*Phone:* ${custPhone}\n`;
    msg += `*Address:* ${custAddr}\n`;
    msg += `*Shipping:* ${shipping || 'Standard'}\n`;
    msg += `━━━━━━━━━━━━━━━━━━\n`;
    msg += `*Order Items:*\n`;
    cart.forEach((item, i) => {
      const lineTotal = item.qty >= 50 ? item.price * item.qty * 0.8 : item.price * item.qty;
      msg += `${i + 1}. ${item.name} × ${item.qty} = ₹${lineTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}\n`;
    });
    msg += `━━━━━━━━━━━━━━━━━━\n`;
    msg += `*Subtotal:* ₹${subtotal.toLocaleString('en-IN')}\n`;
    if (appliedCoupon && appliedCoupon.type === 'shipping') {
      msg += `*Delivery Fee:* Free (Promo: ${appliedCoupon.code})\n`;
    } else if (shippingCost > 0) {
      msg += `*Delivery Fee:* ₹${shippingCost}\n`;
    } else {
      msg += `*Delivery Fee:* Free\n`;
    }
    
    if (discountAmount > 0) {
      msg += `*Discount (${appliedCoupon.code}):* -₹${discountAmount.toLocaleString('en-IN', {maximumFractionDigits:0})}\n`;
    }
    
    if (giftFee > 0) {
      msg += `*Gift Wrap Fee:* +₹${giftFee}\n`;
    }

    msg += `*Total Amount: ₹${total.toLocaleString('en-IN', {maximumFractionDigits:0})}*\n`;
    msg += `*Payment Method:* ${paymentMethod === 'upi' ? 'UPI' : 'Cash on Delivery (COD)'}\n`;
    if (paymentMethod === 'upi' && utr) {
      msg += `*UPI Txn Ref / UTR:* ${utr}\n`;
    }
    
    // Additional Details
    if (isGift || deliveryDate || orderNotes) {
      msg += `━━━━━━━━━━━━━━━━━━\n`;
      if (isGift) {
        msg += `🎁 *GIFT ORDER*\n`;
        if (giftMessage) msg += `*Message:* "${giftMessage}"\n`;
      }
      if (deliveryDate) {
        msg += `📅 *Preferred Date:* ${deliveryDate}\n`;
        if (deliveryTime) msg += `🕒 *Time Slot:* ${deliveryTime}\n`;
      }
      if (orderNotes) {
        msg += `📝 *Notes:* ${orderNotes}\n`;
      }
    }

    if (paymentMethod === 'cod') {
      msg += `\n*Note:* Please call me to verify this COD order.\n`;
    }
    msg += `━━━━━━━━━━━━━━━━━━\n`;
    msg += `Thank you for ordering from Ranjit Nursery! 🙏`;

    const encoded = encodeURIComponent(msg);
    const waUrl = `https://wa.me/${orderWhatsapp}?text=${encoded}`;
    try {
      window.open(waUrl, '_blank');
    } catch (e) {}

    // 4. Deduct stock in Supabase
    cart.forEach(async (item) => {
      const product = PRODUCTS.find(p => p.id === item.id);
      if (!product) return;
      
      const currentStock = product.stock !== undefined && product.stock !== null ? product.stock : 10;
      const newStock = Math.max(0, currentStock - item.qty);
      if (supabase) {
        try {
          const { error } = await supabase.from('products').update({ stock: newStock }).eq('id', item.id);
          if (!error) {
            product.stock = newStock;
            renderProducts();
          }
        } catch(err) {
          console.warn("Could not deduct stock", err);
        }
      } else {
        product.stock = newStock;
        renderProducts();
      }
    });

    clearCart(true);
    closeCheckoutModal();
    showOrderConfirmation({ orderId, custName, total, paymentMethod, waUrl });

  } catch (error) {
    showCheckoutFormError(error.message || 'Unable to place order right now. Please try again.');
  } finally {
    btn.innerHTML = originalBtnText;
    btn.disabled = false;
  }
}

// ─── Buy Now (Skip Cart) ────────────────────────────────────
export function buyNow(productId) {
  const product = PRODUCTS.find(p => p.id === productId);
  if (!product) return;
  const stock = product.stock !== undefined && product.stock !== null ? product.stock : 10;
  if (stock <= 0) {
    showToast(`Sorry, ${product.name} is currently out of stock!`);
    return;
  }
  const effectivePrice = getEffectivePrice(product);
  const baseMrp = Number(product.price) || effectivePrice;
  // Clear cart, add only this product using effective price, then open checkout
  cart = [{
    ...product,
    price: effectivePrice,
    originalMrp: baseMrp > effectivePrice ? baseMrp : undefined,
    qty: 1,
    cartItemId: productId
  }];
  saveCart();
  updateCartUI();
  openCheckoutModal();
}

export async function initProducts() {
  if (!supabase) {
    PRODUCTS = [...fallbackProducts];
    return;
  }
  try {
    const [productsRes, reviewsRes] = await Promise.allSettled([
      supabase.from('products').select('*').order('name', { ascending: true }),
      supabase.from('reviews').select('*')
    ]);

    const productsResult = productsRes.status === 'fulfilled' ? productsRes.value : { error: productsRes.reason };
    const reviewsResult = reviewsRes.status === 'fulfilled' ? reviewsRes.value : { data: [] };

    if (productsResult.error) throw productsResult.error;

    const productsData = productsResult.data;
    const reviewsData = reviewsResult.data || [];

    if (productsData && productsData.length > 0) {
      PRODUCTS = productsData.map(p => {
        const pReviews = reviewsData ? reviewsData.filter(r => r.product_id === p.id) : [];
        const reviewCount = pReviews.length;
        const avgRating = reviewCount > 0 
          ? (pReviews.reduce((sum, r) => sum + r.rating, 0) / reviewCount).toFixed(1)
          : 0;
          
        return {
          ...p,
          reviews: pReviews,
          reviewCount: reviewCount,
          avgRating: parseFloat(avgRating)
        };
      });
    } else {
      PRODUCTS = [...fallbackProducts];
    }
  } catch (err) {
    console.error("Failed to fetch products or reviews from Supabase, using fallback catalog:", err);
    if (PRODUCTS.length === 0) {
      PRODUCTS = [...fallbackProducts];
    }
  }
}

let starListenersBound = false;
let authListenerBound = false;

function bindReviewStars() {
  if (starListenersBound) return;
  const starBtns = document.querySelectorAll('.star-btn');
  if (starBtns.length === 0) return;
  starListenersBound = true;
  starBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      const rating = parseInt(e.currentTarget.dataset.rating);
      const ratingEl = document.getElementById('review-rating');
      const errEl = document.getElementById('review-rating-error');
      if (ratingEl) ratingEl.value = rating;
      if (errEl) errEl.classList.add('hidden');
      
      document.querySelectorAll('.star-btn i').forEach((icon, index) => {
        if (index < rating) {
          icon.classList.add('fill-amber-500', 'text-amber-500');
          icon.classList.remove('text-gray-300');
        } else {
          icon.classList.remove('fill-amber-500', 'text-amber-500');
          icon.classList.add('text-gray-300');
        }
      });
    });
  });
}

function bindAuthListener() {
  if (authListenerBound || !supabase) return;
  authListenerBound = true;
  try {
    supabase.auth.onAuthStateChange((event, session) => {
      if (session) {
        currentUser = session.user;
        loadUserProfile();
      } else {
        currentUser = null;
      }
    });
  } catch (err) {
    console.warn("Auth listener setup skipped:", err);
  }
}

// ─── Initialize ──────────────────────────────────────────────
export async function init() {
  loadCart();
  bindReviewStars();
  bindAuthListener();

  // Fetch products, pincodes, and settings in parallel so initialization is fast
  const [, pincodesRes, settingsRes] = await Promise.allSettled([
    initProducts(),
    supabase ? supabase.from('pincodes').select('code, is_cod_available').eq('is_active', true) : Promise.resolve({ data: null }),
    supabase ? supabase.from('store_settings').select('order_whatsapp, inquiry_whatsapp, services_whatsapp, featured_title, featured_subtitle, featured_category, landing_config').eq('id', 1).single() : Promise.resolve({ data: null })
  ]);

  const pincodesVal = pincodesRes.status === 'fulfilled' ? pincodesRes.value : null;
  if (pincodesVal && !pincodesVal.error && pincodesVal.data && pincodesVal.data.length > 0) {
    allowedPincodesData = pincodesVal.data;
    allowedPincodes = pincodesVal.data.map(p => p.code);
  } else {
    allowedPincodesData = [...fallbackPincodesData];
    allowedPincodes = fallbackPincodesData.map(p => p.code);
  }

  let settingsData = null;
  if (settingsRes.status === 'fulfilled' && settingsRes.value && !settingsRes.value.error) {
    settingsData = settingsRes.value.data;
  }

  if (settingsData) {
    orderWhatsapp = settingsData.order_whatsapp || orderWhatsapp;
    inquiryWhatsapp = settingsData.inquiry_whatsapp || inquiryWhatsapp;
    servicesWhatsapp = settingsData.services_whatsapp || servicesWhatsapp;
    
    // Dynamically update UI links that rely on servicesWhatsapp
    document.querySelectorAll('a[href*="916371900967"]').forEach(link => {
        link.href = link.href.replace('916371900967', servicesWhatsapp);
        if (link.textContent.includes('6371900967')) {
            link.textContent = link.textContent.replace('6371900967', servicesWhatsapp.slice(2));
        }
    });

    // Apply featured section settings if on landing page
    const isProductsPage = window.location.pathname.includes('products');
    if (!isProductsPage) {
        const titleEl = document.getElementById('featured-title');
        const subtitleEl = document.getElementById('featured-subtitle');
        if (titleEl && settingsData.featured_title) titleEl.textContent = settingsData.featured_title;
        if (subtitleEl && settingsData.featured_subtitle) subtitleEl.textContent = settingsData.featured_subtitle;
    }

    // Apply checkout features
    if (settingsData.landing_config && settingsData.landing_config.checkout_settings) {
        checkoutFeatures = settingsData.landing_config.checkout_settings;
    }
  }

  // Check URL for category or search filters
  const urlParams = new URLSearchParams(window.location.search);
  const categoryParam = urlParams.get('category');
  const searchParam = urlParams.get('search');
  const isProductsPage = window.location.pathname.includes('products');
  
  if (searchParam) {
    currentSearchFilter = searchParam;
    currentCategoryFilter = null;
    isViewAll = false;
  } else if (categoryParam) {
    currentCategoryFilter = categoryParam;
    currentSearchFilter = null;
    isViewAll = false;
  } else if (isProductsPage) {
    isViewAll = true;
  } else if (settingsData && settingsData.featured_category && settingsData.featured_category.trim() !== '') {
    currentCategoryFilter = settingsData.featured_category.trim();
  }

  // Restore verified pincode from localStorage once allowedPincodes are loaded
  try {
    const savedPin = localStorage.getItem(PINCODE_STORAGE_KEY);
    if (savedPin && /^\d{6}$/.test(savedPin) && allowedPincodes.includes(savedPin)) {
      verifiedPincode = savedPin;
      const drawerPinInput = document.getElementById('drawer-pincode');
      if (drawerPinInput) {
        drawerPinInput.value = savedPin;
        checkDrawerPincode(true);
      }
    }
  } catch (e) {}

  renderProducts();
  updateCartUI();

  // Bind Drawer Pincode auto-verify on 6 digits + Enter key
  const drawerPinInput = document.getElementById('drawer-pincode');
  if (drawerPinInput) {
    drawerPinInput.addEventListener('input', (e) => {
      const cleaned = e.target.value.replace(/\D/g, '').slice(0, 6);
      if (e.target.value !== cleaned) e.target.value = cleaned;
      if (cleaned.length === 6) {
        checkDrawerPincode();
      } else {
        if (verifiedPincode) {
          verifiedPincode = null;
          try { localStorage.removeItem(PINCODE_STORAGE_KEY); } catch (err) {}
          updateDrawerCheckoutButtonState();
        }
        const msg = document.getElementById('drawer-pincode-msg');
        if (msg) {
          msg.textContent = '';
          msg.className = 'text-xs mt-2 font-semibold hidden';
        }
      }
    });
    drawerPinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        checkDrawerPincode();
      }
    });
  }

  // Bind Clear Cart button
  const clearCartBtn = document.getElementById('cart-clear-btn');
  if (clearCartBtn) {
    clearCartBtn.addEventListener('click', () => clearCart(false));
  }

  // Bind Promo input Enter key
  const promoInput = document.getElementById('promo-code-input');
  if (promoInput) {
    promoInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCoupon();
      }
    });
  }

  // Bind cart icon clicks
  document.querySelectorAll('.cart-icon-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      openCartDrawer();
    });
  });

  // Bind drawer close
  const drawerClose = document.getElementById('cart-drawer-close');
  if (drawerClose) drawerClose.addEventListener('click', closeCartDrawer);
  const cartOverlay = document.getElementById('cart-overlay');
  if (cartOverlay) cartOverlay.addEventListener('click', closeCartDrawer);

  // Bind checkout button
  const checkoutBtn = document.getElementById('cart-checkout-btn');
  if (checkoutBtn) checkoutBtn.addEventListener('click', openCheckoutModal);

  // Bind checkout modal close
  const checkoutClose = document.getElementById('checkout-close');
  if (checkoutClose) checkoutClose.addEventListener('click', closeCheckoutModal);
  const checkoutOverlay = document.getElementById('checkout-overlay');
  if (checkoutOverlay) checkoutOverlay.addEventListener('click', closeCheckoutModal);

  // Bind shipping select to update total & sync delivery option cards
  const shippingSelect = document.getElementById('checkout-shipping');
  if (shippingSelect) {
    shippingSelect.addEventListener('change', () => {
      syncShippingOptionCards();
      renderCheckoutSummary();
    });
  }

  // Bind place order
  const placeOrderBtn = document.getElementById('place-order-btn');
  if (placeOrderBtn) placeOrderBtn.addEventListener('click', placeOrder);

  // Real-time Pincode Validation
  const pincodeInput = document.getElementById('checkout-pincode');
  const pincodeIcon = document.getElementById('pincode-status-icon');
  const pincodeErr = document.getElementById('pincode-error');
  const pincodeStatusText = document.getElementById('pincode-status-text');
  
  if (pincodeInput) {
    pincodeInput.addEventListener('input', (e) => {
      const val = e.target.value.replace(/\D/g, '').slice(0, 6);
      if (e.target.value !== val) e.target.value = val;

      if (val.length === 6) {
        if (allowedPincodes.includes(val)) {
          verifiedPincode = val;
          try { localStorage.setItem(PINCODE_STORAGE_KEY, val); } catch (err) {}
          const drawerPinInput = document.getElementById('drawer-pincode');
          if (drawerPinInput && drawerPinInput.value !== val) {
            drawerPinInput.value = val;
            checkDrawerPincode(true);
          }

          if (pincodeIcon) pincodeIcon.innerHTML = '<i data-lucide="check-circle" class="w-5 h-5 text-emerald-500"></i>';
          if (pincodeErr) pincodeErr.classList.add('hidden');
          
          // COD Availability Check
          const pinObj = allowedPincodesData.find(p => p.code === val);
          const codBox = document.getElementById('cod-payment-box');
          const codRadio = document.querySelector('input[name="payment-method"][value="cod"]');
          const codLabel = document.getElementById('cod-payment-label');
          const codSubtext = document.getElementById('cod-payment-subtext');

          if (pincodeStatusText) {
            pincodeStatusText.className = 'text-xs text-emerald-700 font-semibold mt-1 flex items-center gap-1';
            pincodeStatusText.innerHTML = pinObj && !pinObj.is_cod_available
              ? 'Delivery available · Online UPI only (COD unavailable for this pincode)'
              : 'Delivery available · UPI & Cash on Delivery supported';
          }
          
          if (codBox && codRadio && pinObj) {
            if (pinObj.is_cod_available) {
              codBox.classList.remove('opacity-50', 'bg-gray-50');
              codRadio.disabled = false;
              if (codLabel) codLabel.classList.remove('cursor-not-allowed');
              if (codSubtext) codSubtext.classList.add('hidden');
            } else {
              codBox.classList.add('opacity-50', 'bg-gray-50');
              codRadio.disabled = true;
              if (codLabel) codLabel.classList.add('cursor-not-allowed');
              if (codSubtext) codSubtext.classList.remove('hidden');
              // Revert to UPI if they had COD selected somehow
              if (codRadio.checked) {
                document.querySelector('input[name="payment-method"][value="upi"]').checked = true;
                if(window.RanjitCart.togglePaymentMethod) window.RanjitCart.togglePaymentMethod();
              }
            }
          }
        } else {
          if (pincodeIcon) pincodeIcon.innerHTML = '<i data-lucide="x-circle" class="w-5 h-5 text-red-500"></i>';
          if (pincodeErr) pincodeErr.classList.remove('hidden');
          if (pincodeStatusText) {
            pincodeStatusText.className = 'hidden';
            pincodeStatusText.textContent = '';
          }
        }
        if (typeof lucide !== 'undefined') lucide.createIcons();
      } else {
        if (pincodeIcon) pincodeIcon.innerHTML = '';
        if (pincodeErr) pincodeErr.classList.add('hidden');
        if (pincodeStatusText) {
          pincodeStatusText.className = 'hidden';
          pincodeStatusText.textContent = '';
        }
      }
    });
  }

  // Bind Filter UI clear buttons
  const clearFilterBtn = document.getElementById('clear-filter-btn');
  if (clearFilterBtn) clearFilterBtn.addEventListener('click', clearFilter);
  const emptyStateClearBtn = document.getElementById('empty-state-clear-btn');
  if (emptyStateClearBtn) emptyStateClearBtn.addEventListener('click', clearFilter);

  // Bind View All button
  const viewAllBtn = document.getElementById('view-all-btn');
  if (viewAllBtn) viewAllBtn.addEventListener('click', showAllProducts);
}

export function togglePaymentMethod() {
  const method = document.querySelector('input[name="payment-method"]:checked')?.value;
  const upiSec = document.getElementById('upi-payment-section');
  const codSec = document.getElementById('cod-payment-section');
  
  if (!upiSec || !codSec) return;
  
  if (method === 'upi') {
    upiSec.classList.remove('hidden');
    codSec.classList.add('hidden');
  } else if (method === 'cod') {
    upiSec.classList.add('hidden');
    codSec.classList.remove('hidden');
  }
}

export function generateCaptcha() {
  const num1 = Math.floor(Math.random() * 10) + 1;
  const num2 = Math.floor(Math.random() * 10) + 1;
  window.currentCaptchaAnswer = num1 + num2;
  
  const qEl = document.getElementById('captcha-question');
  if (qEl) qEl.textContent = `${num1} + ${num2} = `;
  
  const aEl = document.getElementById('captcha-answer');
  if (aEl) aEl.value = '';
  
  const err = document.getElementById('captcha-error');
  if (err) err.classList.add('hidden');
}

export function checkDrawerPincode(silent = false) {
  const input = document.getElementById('drawer-pincode');
  const msg = document.getElementById('drawer-pincode-msg');
  
  if (!input || !msg) {
    if (!silent) showToast('Pincode checker is unavailable.');
    return;
  }

  const val = input.value.trim();
  if (val.length !== 6 || !/^\d{6}$/.test(val)) {
    msg.textContent = "Please enter a valid 6-digit pincode.";
    msg.className = "text-xs mt-2 font-semibold text-amber-600 block";
    return;
  }

  if (typeof allowedPincodes === 'undefined' || !Array.isArray(allowedPincodes)) {
    msg.textContent = "Still loading delivery areas. Please try again in a few seconds.";
    msg.className = "text-xs mt-2 font-semibold text-amber-600 block";
    return;
  }

  if (allowedPincodes.includes(val)) {
    verifiedPincode = val;
    try { localStorage.setItem(PINCODE_STORAGE_KEY, val); } catch (e) {}
    const pinObj = allowedPincodesData.find(p => p.code === val);
    const codNote = pinObj && !pinObj.is_cod_available ? ' (UPI Prepaid)' : ' (COD & UPI)';
    msg.innerHTML = `<i data-lucide="check-circle" class="w-4 h-4 inline mr-1.5 shrink-0"></i><span>Delivery available to <strong>${val}</strong>${codNote}</span>`;
    msg.className = "text-xs sm:text-sm mt-2.5 font-semibold text-emerald-700 flex items-center bg-emerald-50 p-2 rounded-lg border border-emerald-100";
    renderCartDrawerItems();
  } else {
    verifiedPincode = null;
    try { localStorage.removeItem(PINCODE_STORAGE_KEY); } catch (e) {}
    msg.innerHTML = '<i data-lucide="x-circle" class="w-4 h-4 inline mr-1.5 shrink-0"></i><span>Sorry, we don\'t deliver to this area yet.</span>';
    msg.className = "text-xs sm:text-sm mt-2.5 font-semibold text-red-600 flex items-center bg-red-50 p-2 rounded-lg border border-red-100";
    renderCartDrawerItems();
  }
  
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

// ─── TRACK ORDER & REVIEWS ───────────────────────────────────

export async function openTrackModal() {
  if (typeof window.openModal === 'function') {
    window.openModal('track-order-modal');
  }

  const historyContainer = document.getElementById('track-order-history');
  const manualForm = document.getElementById('track-order-form');
  const resultDiv = document.getElementById('track-order-result');

  if (historyContainer && manualForm) {
    if (currentUser) {
      // User is logged in, show history container, hide manual form
      manualForm.classList.add('hidden');
      if (resultDiv) resultDiv.classList.add('hidden');
      historyContainer.classList.remove('hidden');
      historyContainer.innerHTML = `<div class="py-8 text-center"><i data-lucide="loader-2" class="w-8 h-8 text-primary animate-spin mx-auto mb-2"></i><p class="text-sm text-gray-500 font-medium">Loading your orders...</p></div>`;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      
      await fetchAndRenderOrderHistory(historyContainer);
    } else {
      // User is NOT logged in, show manual form, hide history container
      manualForm.classList.remove('hidden');
      historyContainer.classList.add('hidden');
    }
  }
}

async function fetchAndRenderOrderHistory(container) {
  try {
    // 1. Fetch user profile to get their phone number
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('phone')
      .eq('id', currentUser.id)
      .single();

    if (profileErr || !profile || !profile.phone) {
      container.innerHTML = `
        <div class="text-center py-6 bg-white rounded-xl border border-gray-200">
          <i data-lucide="alert-circle" class="w-10 h-10 text-amber-500 mx-auto mb-2"></i>
          <p class="text-gray-900 font-bold mb-1">Phone Number Required</p>
          <p class="text-sm text-gray-500 mb-4 px-4">Please update your profile with your phone number to automatically view your order history.</p>
          <button type="button" onclick="window.closeModal('track-order-modal'); window.openModal('profile-modal');" class="bg-primary text-white px-4 py-2 rounded-lg text-sm font-bold">Update Profile</button>
        </div>
      `;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      return;
    }

    // 2. Fetch orders matching the phone number
    const { data: orders, error: ordersErr } = await supabase
      .from('orders')
      .select('*')
      .eq('customer_phone', profile.phone)
      .order('created_at', { ascending: false });

    if (ordersErr) throw ordersErr;

    if (!orders || orders.length === 0) {
      container.innerHTML = `
        <div class="text-center py-8 bg-white rounded-xl border border-gray-200 shadow-sm">
          <div class="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-3">
            <i data-lucide="shopping-bag" class="w-8 h-8 text-gray-300"></i>
          </div>
          <p class="text-gray-900 font-bold mb-1">No Orders Found</p>
          <p class="text-sm text-gray-500">Looks like you haven't placed any orders with this phone number yet.</p>
        </div>
      `;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      return;
    }

    // 3. Render the orders
    container.innerHTML = orders.map(order => renderSingleOrderCard(order)).join('');
    if (typeof lucide !== 'undefined') lucide.createIcons();

  } catch (err) {
    console.error("Error fetching order history:", err);
    container.innerHTML = `<p class="text-red-500 font-semibold text-center py-4 bg-red-50 rounded-lg">Failed to load order history.</p>`;
  }
}

function renderSingleOrderCard(order) {
  let statusColor = 'gray';
  if(order.status === 'Processing') statusColor = 'amber';
  if(order.status === 'Shipped') statusColor = 'blue';
  if(order.status === 'Delivered') statusColor = 'emerald';
  if(order.status === 'Cancelled') statusColor = 'red';

  const dateStr = new Date(order.created_at).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });

  const itemsHTML = (order.items || []).map(item => {
    const product = PRODUCTS.find(p => p.id === item.id) || item;
    const productImg = product.image || '';
    
    const reviewBtn = order.status === 'Delivered' 
      ? `<button onclick="window.RanjitCart.openWriteReview(${item.id}, '${item.name.replace(/'/g, "\\'")}', '${(product.categories && product.categories.length > 0 ? product.categories[0] : 'General')}', '${productImg}', '${order.id}', '${order.customer_name.replace(/'/g, "\\'")}')" class="mt-2 text-[10px] font-bold text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2 py-1 rounded transition-colors flex items-center gap-1 w-max"><i data-lucide="star" class="w-3 h-3 fill-amber-600"></i> Write Review</button>` 
      : '';

    return `
      <div class="flex gap-3 py-2 border-b border-gray-50 last:border-0 items-start">
        <img src="${productImg}" class="w-12 h-12 object-cover rounded shadow-sm">
        <div class="flex-1">
          <h4 class="font-bold text-gray-900 text-[13px] leading-tight">${item.name}</h4>
          <p class="text-xs text-gray-500 mt-0.5">Qty: ${item.qty} × ₹${item.price}</p>
          ${reviewBtn}
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
      <div class="p-3 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
        <div>
          <p class="text-[10px] text-gray-500 font-bold uppercase tracking-wider mb-0.5">Order ID: ${order.id}</p>
          <p class="text-xs text-gray-600 font-medium">${dateStr}</p>
        </div>
        <div class="text-right">
          <span class="inline-flex items-center px-2 py-1 rounded text-xs font-bold bg-${statusColor}-100 text-${statusColor}-700">
            ${order.status}
          </span>
        </div>
      </div>
      <div class="p-3 bg-white">
        ${itemsHTML}
      </div>
      <div class="p-3 bg-gray-50 border-t border-gray-100 flex justify-between items-center">
        <span class="text-xs font-bold text-gray-500 uppercase tracking-wider">Total Amount</span>
        <span class="text-sm font-outfit font-bold text-gray-900">₹${order.total_amount}</span>
      </div>
    </div>
  `;
}

export async function trackOrder() {
  const orderId = document.getElementById('track-order-id').value.trim().toUpperCase();
  const phone = document.getElementById('track-order-phone').value.trim();
  const btn = document.getElementById('track-order-btn');
  const resultDiv = document.getElementById('track-order-result');

  if (!orderId || !phone) return;

  btn.innerHTML = `<i data-lucide="loader-2" class="w-5 h-5 animate-spin"></i> Tracking...`;
  btn.disabled = true;

  try {
    const { data: order, error } = await supabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .eq('customer_phone', phone)
      .single();

    if (error || !order) {
      resultDiv.innerHTML = `<p class="text-red-500 font-semibold text-center"><i data-lucide="alert-circle" class="w-5 h-5 inline"></i> Order not found. Check your Order ID and Phone Number.</p>`;
      resultDiv.classList.remove('hidden');
      return;
    }

    // Render Order Details
    let statusColor = 'gray';
    if(order.status === 'Processing') statusColor = 'amber';
    if(order.status === 'Shipped') statusColor = 'blue';
    if(order.status === 'Delivered') statusColor = 'emerald';
    if(order.status === 'Cancelled') statusColor = 'red';

    const itemsHTML = order.items.map(item => {
      // Find the product to get the image
      const product = PRODUCTS.find(p => p.id === item.id) || item;
      const productImg = product.image || '';
      
      const reviewBtn = order.status === 'Delivered' 
        ? `<button onclick="window.RanjitCart.openWriteReview(${item.id}, '${item.name.replace(/'/g, "\\'")}', '${(product.categories && product.categories.length > 0 ? product.categories[0] : 'General')}', '${productImg}', '${order.id}', '${order.customer_name.replace(/'/g, "\\'")}')" class="mt-2 text-xs font-bold text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1"><i data-lucide="star" class="w-3 h-3 fill-amber-600"></i> Write Review</button>` 
        : '';

      return `
        <div class="flex gap-4 p-3 bg-white rounded-lg border border-gray-100 items-center">
          <img src="${productImg}" class="w-16 h-16 object-cover rounded shadow-sm">
          <div class="flex-1">
            <h4 class="font-bold text-gray-900 text-sm">${item.name}</h4>
            <p class="text-xs text-gray-500">Qty: ${item.qty} × ₹${item.price}</p>
            ${reviewBtn}
          </div>
        </div>
      `;
    }).join('');

    resultDiv.innerHTML = `
      <div class="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div class="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
          <div>
            <p class="text-xs text-gray-500 font-semibold uppercase">Order Status</p>
            <h3 class="text-lg font-outfit font-bold text-${statusColor}-600">${order.status}</h3>
          </div>
          <div class="text-right">
            <p class="text-xs text-gray-500 font-semibold uppercase">Total</p>
            <h3 class="text-lg font-outfit font-bold text-gray-900">₹${order.total_amount}</h3>
          </div>
        </div>
        <div class="p-4 space-y-3 max-h-64 overflow-y-auto custom-scrollbar">
          ${itemsHTML}
        </div>
      </div>
    `;
    resultDiv.classList.remove('hidden');

  } catch (err) {
    console.error("Error tracking order", err);
    resultDiv.innerHTML = `<p class="text-red-500 font-semibold text-center">An error occurred.</p>`;
    resultDiv.classList.remove('hidden');
  } finally {
    btn.innerHTML = `<i data-lucide="search" class="w-5 h-5"></i> Track Order`;
    btn.disabled = false;
    if(typeof lucide !== 'undefined') lucide.createIcons();
  }
}

export function openWriteReview(productId, productName, productCat, productImg, orderId, customerName) {
  document.getElementById('review-product-id').value = productId;
  document.getElementById('review-order-id').value = orderId;
  document.getElementById('review-customer-name').value = customerName;
  document.getElementById('review-product-name').textContent = productName;
  document.getElementById('review-product-cat').textContent = productCat;
  document.getElementById('review-product-img').src = productImg;
  
  // Reset stars
  document.getElementById('review-rating').value = '';
  document.querySelectorAll('.star-btn i').forEach(icon => {
    icon.classList.remove('fill-amber-500');
  });
  document.getElementById('review-comment').value = '';
  document.getElementById('review-rating-error').classList.add('hidden');

  if (typeof window.closeModal === 'function') {
    window.closeModal('track-order-modal');
  } else {
    document.getElementById('track-order-modal').classList.add('hidden');
  }
  
  if (typeof window.openModal === 'function') {
    window.openModal('write-review-modal');
  } else {
    document.getElementById('write-review-modal').classList.remove('hidden');
  }
}

export async function submitReview() {
  const productId = document.getElementById('review-product-id').value;
  const orderId = document.getElementById('review-order-id').value;
  const customerName = document.getElementById('review-customer-name').value;
  const rating = document.getElementById('review-rating').value;
  const comment = document.getElementById('review-comment').value.trim();
  
  if (!rating) {
    document.getElementById('review-rating-error').classList.remove('hidden');
    return;
  }

  const btn = document.getElementById('submit-review-btn');
  btn.innerHTML = `<i data-lucide="loader-2" class="w-5 h-5 animate-spin"></i> Submitting...`;
  btn.disabled = true;

  try {
    const { error } = await supabase.from('reviews').insert({
      product_id: parseInt(productId),
      order_id: orderId,
      customer_name: customerName,
      rating: parseInt(rating),
      comment: comment
    });

    if (error) throw error;

    if (typeof window.closeModal === 'function') {
      window.closeModal('write-review-modal');
    } else {
      document.getElementById('write-review-modal').classList.add('hidden');
    }
    showToast("Review submitted successfully! Thank you.");
    
    // Refresh products to show updated rating
    initProducts().then(() => renderProducts());
    
  } catch (err) {
    console.error("Error submitting review", err);
    alert("Failed to submit review.");
  } finally {
    btn.innerHTML = `Submit Review`;
    btn.disabled = false;
  }
}

// Star rating click handlers are bound in init() via bindReviewStars()

export function updateVariantPrice(productId, variantIndex) {
    const product = PRODUCTS.find(p => p.id === productId);
    if (!product) return;
    let variants = product.variants || [];
    if (typeof variants === 'string') {
        try { variants = JSON.parse(variants); } catch(e) { variants = []; }
    }
    const variant = variants[variantIndex];
    if (variant) {
        let priceHtml = `<span class="text-3xl font-black text-emerald-600">₹${variant.price}</span>`;
        if (variant.mrp && variant.mrp > variant.price) {
            const percentOff = Math.round(((variant.mrp - variant.price) / variant.mrp) * 100);
            priceHtml = `
                <span class="text-3xl font-black text-emerald-600">₹${variant.price}</span>
                <span class="text-base text-gray-400 line-through font-medium mb-1">₹${variant.mrp}</span>
                <span class="text-xs font-bold text-red-500 bg-red-50 px-2 py-1 rounded-md mb-1">${percentOff}% OFF</span>
            `;
        }
        document.getElementById('pm-price-container').innerHTML = priceHtml;
    }
}

// ==========================================
// AUTHENTICATION & PROFILE
// ==========================================

let currentUser = null;

export function openAuthModal() {
  if (currentUser) {
    if (typeof window.openModal === 'function') window.openModal('profile-modal');
    else document.getElementById('profile-modal').classList.remove('hidden');
    loadUserProfile();
  } else {
    if (typeof window.openModal === 'function') window.openModal('auth-modal');
    else document.getElementById('auth-modal').classList.remove('hidden');
    resetAuthStep();
  }
}

export function resetAuthStep() {
  const step1 = document.getElementById('auth-step-1');
  const step2 = document.getElementById('auth-step-2');
  if (step1) step1.classList.remove('hidden');
  if (step2) step2.classList.add('hidden');
  const otpInput = document.getElementById('auth-otp');
  if (otpInput) otpInput.value = '';
}

export async function sendOtp() {
  const emailInput = document.getElementById('auth-email');
  if (!emailInput) return;
  const email = emailInput.value.trim();
  if (!email) return;

  const btn = document.getElementById('auth-send-btn');
  const originalHtml = btn.innerHTML;
  btn.innerHTML = `<i data-lucide="loader-2" class="w-5 h-5 animate-spin mx-auto"></i>`;
  btn.disabled = true;

  try {
    const { error } = await supabase.auth.signInWithOtp({ email });
    if (error) throw error;

    document.getElementById('auth-display-email').textContent = email;
    document.getElementById('auth-step-1').classList.add('hidden');
    document.getElementById('auth-step-2').classList.remove('hidden');
    if (typeof showToast === 'function') showToast("OTP sent to your email!");
  } catch (err) {
    console.error("Auth Error:", err);
    alert("Error sending OTP: " + err.message);
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
  }
}

export async function verifyOtp() {
  const email = document.getElementById('auth-email').value.trim();
  const token = document.getElementById('auth-otp').value.trim();
  
  if (!token || token.length < 6 || token.length > 8) {
    alert("Please enter a valid OTP.");
    return;
  }

  const btn = document.getElementById('auth-verify-btn');
  const originalHtml = btn.innerHTML;
  btn.innerHTML = `<i data-lucide="loader-2" class="w-5 h-5 animate-spin mx-auto"></i>`;
  btn.disabled = true;

  try {
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw error;
    
    if (typeof window.closeModal === 'function') window.closeModal('auth-modal');
    else document.getElementById('auth-modal').classList.add('hidden');
    
    if (typeof showToast === 'function') showToast("Successfully logged in!");
    
    // Auth state change will handle profile loading
  } catch (err) {
    console.error("Verification Error:", err);
    alert("Invalid OTP: " + err.message);
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
  }
}

export async function signOut() {
  await supabase.auth.signOut();
  if (typeof window.closeModal === 'function') window.closeModal('profile-modal');
  else document.getElementById('profile-modal').classList.add('hidden');
  if (typeof showToast === 'function') showToast("Logged out successfully.");
}

export async function loadUserProfile() {
  if (!currentUser) return;
  const displayEmail = document.getElementById('profile-display-email');
  if (displayEmail) displayEmail.textContent = currentUser.email;

  const { data, error } = await supabase.from('profiles').select('*').eq('id', currentUser.id).single();
  
  if (data) {
    const nameInput = document.getElementById('profile-name');
    const phoneInput = document.getElementById('profile-phone');
    const addrInput = document.getElementById('profile-address');
    
    if (nameInput) nameInput.value = data.full_name || '';
    if (phoneInput) phoneInput.value = data.phone || '';
    if (addrInput) addrInput.value = data.address || '';
    
    // Auto-fill checkout fields if they exist and are empty
    const checkoutName = document.getElementById('checkout-name');
    const checkoutPhone = document.getElementById('checkout-phone');
    const checkoutAddress = document.getElementById('checkout-address');
    
    if (checkoutName && !checkoutName.value) checkoutName.value = data.full_name || '';
    if (checkoutPhone && !checkoutPhone.value) checkoutPhone.value = data.phone || '';
    if (checkoutAddress && !checkoutAddress.value) checkoutAddress.value = data.address || '';
  }
}

export async function updateProfile() {
  if (!currentUser) return;
  
  const fullName = document.getElementById('profile-name').value.trim();
  const phone = document.getElementById('profile-phone').value.trim();
  const address = document.getElementById('profile-address').value.trim();
  
  const btn = document.getElementById('profile-save-btn');
  const originalHtml = btn.innerHTML;
  btn.innerHTML = `Saving...`;
  btn.disabled = true;

  try {
    const { error } = await supabase.from('profiles').update({
      full_name: fullName,
      phone: phone,
      address: address
    }).eq('id', currentUser.id);
    
    if (error) throw error;
    
    if (typeof showToast === 'function') showToast("Profile updated successfully!");
    
    // Sync with checkout fields
    const checkoutName = document.getElementById('checkout-name');
    const checkoutPhone = document.getElementById('checkout-phone');
    const checkoutAddress = document.getElementById('checkout-address');
    if (checkoutName) checkoutName.value = fullName;
    if (checkoutPhone) checkoutPhone.value = phone;
    if (checkoutAddress) checkoutAddress.value = address;
    
  } catch (err) {
    console.error("Profile Error:", err);
    alert("Error updating profile.");
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
  }
}

// Auth state listener is bound in init() via bindAuthListener()

