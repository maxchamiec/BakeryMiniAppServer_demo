



const DEBUG = false;


// Derive asset and cache version information from the currently executing script tag
const SCRIPT_VERSION_INFO = (() => {
    const FALLBACK_CACHE_VERSION = '1.0.0';
    const defaults = {
        assetVersion: '',
        assetTimestamp: '',
        cacheVersion: FALLBACK_CACHE_VERSION,
        versionQuery: ''
    };

    try {
        const scriptElement = document.currentScript || document.querySelector('script[src*="/bot-app/script.js"]');
        if (!scriptElement || !scriptElement.src) {
            return defaults;
        }

        const scriptUrl = new URL(scriptElement.src, window.location.href);
        const versionParam = scriptUrl.searchParams.get('v');
        const timestampParam = scriptUrl.searchParams.get('t');

        const assetVersion = versionParam || defaults.assetVersion;
        const assetTimestamp = timestampParam || defaults.assetTimestamp;

        const versionParts = [];
        if (assetVersion) versionParts.push(assetVersion);
        if (assetTimestamp) versionParts.push(assetTimestamp);

        const queryParts = [];
        if (assetVersion) queryParts.push(`v=${encodeURIComponent(assetVersion)}`);
        if (assetTimestamp) queryParts.push(`t=${encodeURIComponent(assetTimestamp)}`);

        return {
            assetVersion,
            assetTimestamp,
            cacheVersion: versionParts.join('-') || defaults.cacheVersion,
            versionQuery: queryParts.join('&')
        };
    } catch (error) {
        logWarning('SCRIPT_VERSION', 'Unable to derive script version info', error);
        return defaults;
    }
})();

const ASSET_VERSION = SCRIPT_VERSION_INFO.assetVersion;
const ASSET_TIMESTAMP = SCRIPT_VERSION_INFO.assetTimestamp;
const CACHE_VERSION = SCRIPT_VERSION_INFO.cacheVersion;
const VERSION_QUERY_STRING = SCRIPT_VERSION_INFO.versionQuery;

function withVersionParams(url) {
    if (!url || !VERSION_QUERY_STRING) {
        return url;
    }

    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}${VERSION_QUERY_STRING}`;
}

// Session storage keys for cross-event coordination
const SESSION_KEYS = {
    ORDER_SUBMITTED_AT: 'bakery_webapp_order_submitted_at'
};

// Centralized logging system
const LOGGING_CONFIG = {
    levels: ['log', 'warn', 'error'],
    remoteLogging: {
        INFO: false,
        WARN: true, 
        ERROR: true
    }
};

// Preserve original console methods
const originalConsole = {};
LOGGING_CONFIG.levels.forEach(level => {
    originalConsole[level] = console[level];
});

// Unified logging function
function logMessage(level, context, message, error = null) {
    const fullMessage = error ? `${context}: ${message}` : message;
    
    originalConsole[level](fullMessage, error || '');
    
    // Send to server if enabled
    if (LOGGING_CONFIG.remoteLogging[level.toUpperCase()]) {
        sendLogToServer(level.toUpperCase(), fullMessage, error);
    }
}

// Context-specific logging functions
function logError(context, error, message = '') {
    logMessage('error', context, message || 'Operation failed', error);
}

function logWarning(context, message, error = null) {
    logMessage('warn', context, message, error);
}

function logInfo(context, message) {
    logMessage('log', context, message);
}

function markOrderSubmitted() {
    const timestamp = Date.now().toString();
    try {
        sessionStorage.setItem(SESSION_KEYS.ORDER_SUBMITTED_AT, timestamp);
    } catch (error) {
        logWarning('ORDER_SUBMIT', 'Unable to persist order submission flag', error);
    }
}

function getOrderSubmittedTimestamp() {
    try {
        const rawValue = sessionStorage.getItem(SESSION_KEYS.ORDER_SUBMITTED_AT);
        if (!rawValue) {
            return null;
        }

        const parsed = parseInt(rawValue, 10);
        if (Number.isNaN(parsed)) {
            return null;
        }

        return parsed;
    } catch (error) {
        logWarning('ORDER_SUBMIT', 'Unable to read order submission flag', error);
        return null;
    }
}

function wasOrderSubmittedRecently(maxAgeMs = 15000) {
    const timestamp = getOrderSubmittedTimestamp();
    if (!timestamp) {
        return false;
    }
    return (Date.now() - timestamp) <= maxAgeMs;
}

function clearOrderSubmittedFlag() {
    try {
        sessionStorage.removeItem(SESSION_KEYS.ORDER_SUBMITTED_AT);
    } catch (error) {
        logWarning('ORDER_SUBMIT', 'Unable to clear order submission flag', error);
    }
}

function cleanupStaleOrderSubmittedFlag(maxAgeMs = 60000) {
    const timestamp = getOrderSubmittedTimestamp();
    if (!timestamp) {
        return;
    }
    if ((Date.now() - timestamp) > maxAgeMs) {
        clearOrderSubmittedFlag();
    }
}


function shouldSendRemoteLog(level) {
    const normalizedLevel = (level || '').toUpperCase();
    return LOGGING_CONFIG.remoteLogging[normalizedLevel] || false;
}

// Send logs to server
async function sendLogToServer(level, message, data = null) {
    const normalizedLevel = (level || 'INFO').toUpperCase();

    if (!shouldSendRemoteLog(normalizedLevel)) {
        return;
    }

    try {
        const logEndpoint = '/bot-app/api/debug-log';
        const logData = {
            level: normalizedLevel,
            message: message,
            data: data,
            timestamp: new Date().toISOString(),
            userAgent: navigator.userAgent,
            url: window.location.href,
            telegramAvailable: !!window.Telegram,
            webAppAvailable: !!(window.Telegram && Telegram.WebApp),
            initDataAvailable: !!(window.Telegram && Telegram.WebApp && Telegram.WebApp.initData)
        };
        
        const payload = JSON.stringify(logData);

        let delivered = false;

        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            try {
                const blob = new Blob([payload], { type: 'application/json' });
                delivered = navigator.sendBeacon(logEndpoint, blob);
            } catch (_) {
                delivered = false;
            }
        }

        if (!delivered) {
            await fetch(logEndpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: payload,
                keepalive: true,
            });
        }
        
        if (normalizedLevel === 'ERROR' && typeof message === 'string' && message.includes('CRITICAL ERROR')) {
            await sendCriticalErrorToTelegram(message, logData);
        }
    } catch (error) {
        if (originalConsoleError) {
            try {
                originalConsoleError.call(console, 'Failed to send log to server:', error);
            } catch (_) {
                // ignored
            }
        }
    }
}

// Send critical errors to Telegram
async function sendCriticalErrorToTelegram(errorMessage, logData) {
    try {
        if (window.Telegram && Telegram.WebApp && Telegram.WebApp.sendData) {
            const errorReport = {
                action: 'critical_error_report',
                error: errorMessage,
                timestamp: logData.timestamp,
                userAgent: logData.userAgent,
                telegramAvailable: logData.telegramAvailable,
                webAppAvailable: logData.webAppAvailable,
                initDataAvailable: logData.initDataAvailable
            };
            
            Telegram.WebApp.sendData(JSON.stringify(errorReport));
        }
    } catch (error) {
        logError('TELEGRAM_ERROR', error, 'Failed to send critical error to Telegram');
    }
}

// Override console methods for server logging
LOGGING_CONFIG.levels.forEach(level => {
    console[level] = function(...args) {
        const message = args.join(' ');
        logMessage(level, 'GENERAL', message);
    };
});

// ===== SECURITY CONFIGURATION =====
// Use Telegram WebApp initData as secret (unique per session)
function getHMACSecret() {
    if (window.Telegram && Telegram.WebApp && Telegram.WebApp.initData) {
        return Telegram.WebApp.initData;
    }
    
    // Fallback for development or when InitData is not available
    // Use a consistent secret for non-Telegram environments
    logWarning('SECURITY', 'InitData not available, using fallback secret');
    return 'webapp-fallback-secret-2024';
}

// ===== HMAC SIGNATURE FUNCTIONS =====
async function generateHMACSignature(data, secret) {
    if (!window.crypto || !window.crypto.subtle) {
        logWarning('CRYPTO', 'Crypto.subtle not available, using fallback');
        return 'fallback-signature';
    }
    
    const encoder = new TextEncoder();
    const keyData = encoder.encode(secret);
    const messageData = encoder.encode(data);
    
    const key = await crypto.subtle.importKey(
        'raw',
        keyData,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    
    const signature = await crypto.subtle.sign('HMAC', key, messageData);
    return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

async function signRequest(method, path, timestamp) {
    const requestData = `${method}:${path}:${timestamp}`;
    const secret = getHMACSecret();
    return await generateHMACSignature(requestData, secret);
}

// ===== AUTHENTICATION TOKEN =====
let authToken = null;
let tokenExpiry = 0;

async function getAuthToken() {
    const now = Date.now() / 1000;
    
    if (authToken && now < tokenExpiry) {
        return authToken;
    }
    
    try {
        const response = await fetch('/bot-app/api/auth/token');
        if (!response.ok) {
            throw new Error(`Token request failed: ${response.status}`);
        }
        
        const tokenData = await response.json();
        authToken = tokenData.token;
        tokenExpiry = now + tokenData.expires_in;
        
        return authToken;
    } catch (error) {
        logError('AUTH_TOKEN', error);
        return null;
    }
}

// Set Telegram MainButton color to brown #b76c4b
function customizeMainButtonColor() {
  if (!window.Telegram || !Telegram.WebApp || !Telegram.WebApp.MainButton) return;
  
  try {
    const mb = Telegram.WebApp.MainButton;
    mb.setParams({
      color: '#b76c4b',
      text_color: '#ffffff'
    });
  } catch (e) {
    logWarning('MAIN_BUTTON', 'Failed to customize MainButton color', e);
  }
}

/* ======= Web cart button removed - using only Telegram MainButton ======= */
/* Web cart button functionality removed to avoid conflicts */
/* MainButton now has custom color #b76c4b and reliable Android updates */

// Reliable Telegram native button update (two-step trick for Android)
function setMainButtonTextReliable(buttonText) {
  if (!window.Telegram || !Telegram.WebApp || !Telegram.WebApp.MainButton) return;
  try {
    const mb = Telegram.WebApp.MainButton;
    const isAndroid = /Android/i.test(navigator.userAgent || '');
    
    customizeMainButtonColor();
    
    if (!isAndroid) {
      mb.setText(buttonText);
      mb.show();
      return;
    }
    // Android: double setup with short pause (without hide/show)
    const ZWSP = '\u200B'; // if problematic, replace with '\u00A0'
    mb.setText(buttonText + ZWSP);
    requestAnimationFrame(() => {
      setTimeout(() => {
        mb.setText(buttonText);
        mb.show();
      }, 8);
    });
  } catch (e) {
    try { Telegram.WebApp.MainButton.setText(buttonText); Telegram.WebApp.MainButton.show(); } catch(_) {}
  }
}

// Initialize custom MainButton color on startup
document.addEventListener('DOMContentLoaded', () => {
  try { 
    customizeMainButtonColor();
    cleanupStaleOrderSubmittedFlag();
  } catch (e) { }
});

// Initialize Telegram WebApp
function markTelegramReady() {
    try {
        // Telegram WebApp initialization
        
        if (window.Telegram && Telegram.WebApp) {
            const currentLaunchId = Telegram.WebApp.initDataUnsafe?.start_param || 
                                  new URLSearchParams(Telegram.WebApp.initData || '').get('launch_id') ||
                                  Date.now().toString();
            
            const lastLaunchId = sessionStorage.getItem('telegram_launch_id');
            const isNewSession = !lastLaunchId || lastLaunchId !== currentLaunchId;
            
            if (isNewSession) {
                sessionStorage.setItem('telegram_launch_id', currentLaunchId);
                sessionStorage.setItem('telegram_session_start', Date.now().toString());
            } else {
            }
            
            Telegram.WebApp.ready();
            Telegram.WebApp.expand();
            
            customizeMainButtonColor();
            Telegram.WebApp.onEvent('main_button_pressed', function() {
                clearCart();
            });
            
            Telegram.WebApp.onEvent('web_app_close', function() {
                clearCart();
            });
            
        } else {
            logWarning('TELEGRAM_INIT', 'Telegram WebApp not available');
        }
    } catch (error) {
        logError('TELEGRAM_INIT', error);
    }
}



// Text abbreviation function for availability-info
function shortenAvailabilityText(text) {
    if (!text || text === 'N/A') return text;
    
    const abbreviations = {
        'десерт украшен сезонными ягодами': 'сезонные ягоды',
        'изготовление по предварительному заказу': 'предзаказ',
        'изготовление по предзаказу': 'предзаказ',
        'изготавливается по предварительному заказу': 'предзаказ',
    };
    
    for (const [fullText, shortText] of Object.entries(abbreviations)) {
        if (text.toLowerCase().includes(fullText.toLowerCase())) {
            return text.replace(new RegExp(fullText, 'gi'), shortText);
        }
    }
    
    let processedText = text;
    
    // Remove "выпекаем" and spaces after it
    processedText = processedText.replace(/(выпекаем\s*)/gi, '');
    
    // Remove "готовим" and spaces after it
    processedText = processedText.replace(/(готовим\s*)/gi, '');
    
    // Remove "изготавливаем" and spaces after it
    processedText = processedText.replace(/(изготавливаем\s*)/gi, '');
    
    // Remove "производим" and spaces after it
    processedText = processedText.replace(/(производим\s*)/gi, '');
    
    // Remove "доступен" and spaces after it (if at start of phrase)
    processedText = processedText.replace(/^(доступен\s*)/gi, '');
    
    // Remove "есть в наличии" and replace with "в наличии"
    processedText = processedText.replace(/(есть\s+в\s+наличии)/gi, 'в наличии');
    
    // Remove "можно заказать" and replace with "по заказу"
    processedText = processedText.replace(/(можно\s+заказать)/gi, 'по заказу');
    
    // Remove "принимаем заказы" and replace with "по заказу"
    processedText = processedText.replace(/(принимаем\s+заказы)/gi, 'по заказу');
    
    return processedText;
}

// Add new abbreviations at runtime
function addAvailabilityAbbreviation(fullText, shortText) {
    if (typeof fullText === 'string' && typeof shortText === 'string') {
        const customAbbreviations = JSON.parse(localStorage.getItem('custom_availability_abbreviations') || '{}');
        customAbbreviations[fullText] = shortText;
        localStorage.setItem('custom_availability_abbreviations', JSON.stringify(customAbbreviations));
        
        return true;
    }
    return false;
}

// Get all abbreviations (including user-defined)
function getAllAvailabilityAbbreviations() {
    const customAbbreviations = JSON.parse(localStorage.getItem('custom_availability_abbreviations') || '{}');
    return {
        ...customAbbreviations,
    };
}

// ===== PHASE 4: BROWSER CACHE API INTEGRATION =====
// Cache versioning and management system
const CACHE_NAME = `bakery-app-v${CACHE_VERSION}`;

// Customer data constants (moved here for scope access)
const CUSTOMER_DATA_KEY = 'customer_data';
const CUSTOMER_DATA_VERSION = '1.0.0';
const CUSTOMER_DATA_EXPIRATION_DAYS = 365; // Keep customer data for 1 year
const CUSTOMER_DATA_EXPIRATION_MS = CUSTOMER_DATA_EXPIRATION_DAYS * 24 * 60 * 60 * 1000;

// Mobile detection for cache strategy
const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
const isIOSDevice = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroidDevice = /Android/i.test(navigator.userAgent);
const isTelegramWebView = window.Telegram && window.Telegram.WebApp;

// Smart cache management functions that preserve cart data
async function clearBrowserCache() {
    try {
        if ('caches' in window) {
            // Clear all caches
            const cacheNames = await caches.keys();
            await Promise.all(
                cacheNames.map(cacheName => caches.delete(cacheName))
            );
        }
        
        // SMART CLEAR: Preserve cart data and essential app data
        const cartData = localStorage.getItem('cart');
        const cartVersion = localStorage.getItem('cart_version');
        const appVersion = localStorage.getItem('app_version');
        
        // Clear sessionStorage completely
        sessionStorage.clear();
        
        // Selectively clear localStorage (preserve cart and customer data)
        const keysToPreserve = ['cart', 'cart_version', 'app_version', CUSTOMER_DATA_KEY];
        const keysToClear = [];
        
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && !keysToPreserve.includes(key)) {
                keysToClear.push(key);
            }
        }
        
        // Clear only non-essential keys
        keysToClear.forEach(key => localStorage.removeItem(key));
        
        if (cartData && !localStorage.getItem('cart')) {
            localStorage.setItem('cart', cartData);
        }
        if (cartVersion && !localStorage.getItem('cart_version')) {
            localStorage.setItem('cart_version', cartVersion);
        }
        if (appVersion && !localStorage.getItem('app_version')) {
            localStorage.setItem('app_version', appVersion);
        }
        
        // Preserve customer data during cache clear
        const customerData = localStorage.getItem(CUSTOMER_DATA_KEY);
        if (customerData) {
        }
        
        return true;
    } catch (error) {
        logError('CACHE_CLEAR', error);
        return false;
    }
}

async function invalidateCacheOnUpdate() {
    try {
        const storedVersion = localStorage.getItem('app_version');
        
        // For mobile devices, use more aggressive cache invalidation
        if (isMobileDevice && isTelegramWebView) {
            
            if (storedVersion !== CACHE_VERSION) {
                
                // Smart clear that preserves cart
                await clearBrowserCache();
                
                // Force reload CSS/JS with timestamps
                // await forceMobileResourceReload();
                
                // Store new version
                localStorage.setItem('app_version', CACHE_VERSION);
                
                // Force reload with cache bypass
                // setTimeout(() => {
                //     const url = window.location.href;
                //     const separator = url.includes('?') ? '&' : '?';
                //     window.location.href = url + separator + '_cache_bust=' + Date.now();
                // }, 500);
                
                return true;
            }
        } else {
            // Desktop logic - less aggressive
            if (storedVersion !== CACHE_VERSION) {
                
                // Smart clear that preserves cart
                await clearBrowserCache();
                
                // Store new version
                localStorage.setItem('app_version', CACHE_VERSION);
                
                // Simple reload for desktop
                // window.location.reload();
                return true;
            }
        }
        
        return false;
    } catch (error) {
        logError('CACHE_INVALIDATE', error);
        return false;
    }
}

// Mobile-specific resource reloading function
async function forceMobileResourceReload() {
    try {
        const timestamp = Date.now();
        
        // Force reload CSS files
        const links = document.querySelectorAll('link[rel="stylesheet"]');
        links.forEach(link => {
            const href = link.getAttribute('href');
            if (href && !href.includes('telegram.org')) {
                const separator = href.includes('?') ? '&' : '?';
                const newHref = href + separator + '_mobile_t=' + timestamp;
                link.setAttribute('href', newHref);
            }
        });
        
        // Force reload script files (except Telegram SDK)
        const scripts = document.querySelectorAll('script[src]');
        scripts.forEach(script => {
            const src = script.getAttribute('src');
            if (src && !src.includes('telegram.org')) {
                const separator = src.includes('?') ? '&' : '?';
                const newSrc = src + separator + '_mobile_t=' + timestamp;
                script.setAttribute('src', newSrc);
            }
        });
        
        // Force reload images
        const images = document.querySelectorAll('img[src]');
        images.forEach(img => {
            const src = img.getAttribute('src');
            if (src) {
                const separator = src.includes('?') ? '&' : '?';
                const newSrc = src + separator + '_mobile_t=' + timestamp;
                img.setAttribute('src', newSrc);
            }
        });
        
        return true;
    } catch (error) {
        logError('MOBILE_RELOAD', error);
        return false;
    }
}

// Telegram WebView specific cache clearing
function forceTelegramCacheClear() {
    try {
        if (isTelegramWebView && isMobileDevice) {
            
            // Preserve cart data before any operations
            const cartData = localStorage.getItem('cart');
            const cartVersion = localStorage.getItem('cart_version');
            
            // Clear browser caches
            if ('caches' in window) {
                caches.keys().then(function(names) {
                    for (let name of names) {
                        caches.delete(name);
                    }
                });
            }
            
            // Clear session storage
            sessionStorage.clear();
            
            // Restore cart data immediately
            if (cartData) {
                localStorage.setItem('cart', cartData);
            }
            if (cartVersion) {
                localStorage.setItem('cart_version', cartVersion);
            }
            
            // Force resource reload
            // forceMobileResourceReload();
            
            return true;
        }
        return false;
    } catch (error) {
        if (DEBUG) logError('TELEGRAM_CACHE_CLEAR', error);
        return false;
    }
}


// Initialize cache management on app start
async function initializeCacheManagement() {
    try {
        // Initializing smart cache management
        
        // Mobile-specific initialization
        if (isMobileDevice && isTelegramWebView) {
            // Mobile Telegram WebView - using smart cache strategy
            // forceTelegramCacheClear();
        }
        
        const checkoutContainerElement = document.getElementById('checkout-container');
        const isCheckoutActive =
            checkoutContainerElement && !checkoutContainerElement.classList.contains('hidden');

        if (!isCheckoutActive) {
            await invalidateCacheOnUpdate();
        } else {
        }
        
        
        setInterval(() => {
            const cartExpired = cartStorage.checkExpiration();
            if (cartExpired) {
                cart = {};
                // Only render cart if data is available
                if (productsData && Object.keys(productsData).length > 0) {
                    renderCart();
                }
                updateMainButtonCartInfo();
            }
        }, 600000);
        
        
    } catch (error) {
        logError('CACHE_INIT', error);
    }
}

async function checkCacheHealth() {
    try {
        if ('caches' in window) {
            const cache = await caches.open(CACHE_NAME);
            return cache !== null;
        }
        return true; // If caches not supported, consider healthy
    } catch (error) {
        logError('CACHE_HEALTH', error);
        return false;
    }
}

// ===== END PHASE 4 =====

// ===== PHASE 5: UNIVERSAL STORAGE BUCKET FACTORY =====
// Cart data structure and versioning
const CART_DATA_VERSION = '1.0.0';
const CART_EXPIRATION_DAYS = 2; // Cart expires after 2 days
const CART_EXPIRATION_MS = CART_EXPIRATION_DAYS * 24 * 60 * 60 * 1000;

/**
 * Creates a storage bucket with metadata management
 * @param {Object} config - Configuration object
 * @param {string} config.key - localStorage key
 * @param {string} config.version - Data version
 * @param {number} config.ttl - Time to live in milliseconds
 * @param {string} config.errorPrefix - Error logging prefix
 * @returns {Object} Storage bucket with methods
 */
function createStorageBucket({ key, version, ttl, errorPrefix }) {
    /**
     * Creates data structure with metadata
     * @param {Object} data - Data to wrap
     * @returns {Object} Data with metadata
     */
    function createWithMetadata(data) {
        return {
            version: version,
            timestamp: Date.now(),
            expiresAt: Date.now() + ttl,
            data: data || {}
        };
    }

    /**
     * Loads data with expiration check and migration
     * @returns {Object} Loaded data or empty object
     */
    function load() {
        try {
            const item = localStorage.getItem(key);
            if (!item) {
                return {};
            }

            let parsedData;
            try {
                parsedData = JSON.parse(item);
            } catch (parseError) {
                logError(`${errorPrefix}_PARSE`, parseError);
                localStorage.removeItem(key);
                return {};
            }

            // Check if this is the new format with metadata
            if (parsedData && typeof parsedData === 'object' && parsedData.version && parsedData.timestamp) {
                
                // Check expiration
                if (Date.now() > parsedData.expiresAt) {
                    localStorage.removeItem(key);
                    return {};
                }
                
                // Check if version needs migration
                if (parsedData.version !== version) {
                    // For now, just clear and start fresh (can be enhanced later)
                    localStorage.removeItem(key);
                    return {};
                }
                
                return parsedData.data;
            } else {
                // Legacy format - migrate to new format
                const migratedData = createWithMetadata(parsedData);
                localStorage.setItem(key, JSON.stringify(migratedData));
                return parsedData;
            }
        } catch (error) {
            logError(`${errorPrefix}_LOAD`, error);
            return {};
        }
    }

    /**
     * Saves data with metadata
     * @param {Object} data - Data to save
     * @returns {boolean} Success status
     */
    function save(data) {
        try {
            const dataWithMetadata = createWithMetadata(data);
            localStorage.setItem(key, JSON.stringify(dataWithMetadata));
            return true;
        } catch (error) {
            logError(`${errorPrefix}_SAVE`, error);
            return false;
        }
    }

    /**
     * Checks expiration and cleans up if needed
     * @returns {boolean} True if data was expired and removed
     */
    function checkExpiration() {
        try {
            const item = localStorage.getItem(key);
            if (!item) return false;
            
            const parsedData = JSON.parse(item);
            if (parsedData && parsedData.expiresAt && Date.now() > parsedData.expiresAt) {
                localStorage.removeItem(key);
                return true;
            }
            return false;
        } catch (error) {
            logError(`${errorPrefix}_EXPIRATION`, error);
            return false;
        }
    }

    /**
     * Gets data age in days
     * @returns {number|null} Age in days or null if not available
     */
    function getAge() {
        try {
            const item = localStorage.getItem(key);
            if (!item) return null;
            
            const parsedData = JSON.parse(item);
            if (parsedData && parsedData.timestamp) {
                const ageMs = Date.now() - parsedData.timestamp;
                const ageDays = ageMs / (24 * 60 * 60 * 1000);
                return Math.round(ageDays * 100) / 100; // Round to 2 decimal places
            }
            return null;
        } catch (error) {
            logError(`${errorPrefix}_AGE`, error);
            return null;
        }
    }

    /**
     * Clears the data from localStorage
     * @returns {boolean} Success status
     */
    function clear() {
        try {
            localStorage.removeItem(key);
            return true;
        } catch (error) {
            logError(`${errorPrefix}_CLEAR`, error);
            return false;
        }
    }

    return {
        createWithMetadata,
        load,
        save,
        checkExpiration,
        getAge,
        clear
    };
}

// ===== STORAGE BUCKETS INITIALIZATION =====
// Cart storage bucket
const cartStorage = createStorageBucket({
    key: 'cart',
    version: CART_DATA_VERSION,
    ttl: CART_EXPIRATION_MS,
    errorPrefix: 'CART'
});

// Customer data storage bucket
const customerDataStorage = createStorageBucket({
    key: CUSTOMER_DATA_KEY,
    version: CUSTOMER_DATA_VERSION,
    ttl: CUSTOMER_DATA_EXPIRATION_MS,
    errorPrefix: 'CUSTOMER_DATA'
});

// ===== LEGACY FUNCTION WRAPPERS (for backward compatibility) =====
// Cart functions
function createCartWithMetadata(cartData) {
    return cartStorage.createWithMetadata(cartData);
}

function loadCartWithExpiration() {
    return cartStorage.load();
}

function saveCartWithMetadata(cartData) {
    return cartStorage.save(cartData);
}

function checkCartExpiration() {
    return cartStorage.checkExpiration();
}

function getCartAge() {
    return cartStorage.getAge();
}

// Customer data functions
function createCustomerDataWithMetadata(customerData) {
    return customerDataStorage.createWithMetadata(customerData);
}

function loadCustomerDataWithExpiration() {
    return customerDataStorage.load();
}

function saveCustomerDataWithMetadata(customerData) {
    return customerDataStorage.save(customerData);
}

function checkCustomerDataExpiration() {
    return customerDataStorage.checkExpiration();
}

function getCustomerDataAge() {
    return customerDataStorage.getAge();
}

function clearCustomerData() {
    return customerDataStorage.clear();
}

// ===== END PHASE 5 =====

// ===== PHASE 6: SERVICE WORKER INTEGRATION =====
// ===== END PHASE 6 =====

// ===== PHASE 7: CUSTOMER DATA PERSISTENCE =====
// Customer data structure and versioning for prepopulated form fields
// Constants moved to Phase 4 for scope access

// Extract customer data from form
function extractCustomerDataFromForm() {
    try {
        const form = document.getElementById('checkout-form');
        if (!form) return {};

        const formData = new FormData(form);
        const customerData = {};

        // Extract only the fields we want to persist
        const fieldsToPersist = ['firstName', 'lastName', 'middleName', 'phoneNumber', 'email', 'city', 'addressLine'];

        fieldsToPersist.forEach((field) => {
            if (!formData.has(field)) {
                customerData[field] = '';
                return;
            }

            const rawValue = formData.get(field);
            if (typeof rawValue === 'string') {
                customerData[field] = rawValue.trim();
            } else {
                customerData[field] = '';
            }
        });

        return customerData;
    } catch (error) {
        logError('CUSTOMER_DATA_EXTRACT', error);
        return {};
    }
}

// Populate form with customer data
function populateFormWithCustomerData(customerData) {
    try {
        if (!customerData || Object.keys(customerData).length === 0) {
            return;
        }

        // Populate each field if data exists
        const fieldMappings = {
            'firstName': 'first-name',
            'lastName': 'last-name', 
            'middleName': 'middle-name',
            'phoneNumber': 'phone-number',
            'email': 'email',
            'city': 'city',
            'addressLine': 'address-line'
        };

        const errorIdMap = {
            firstName: 'first-name-error',
            lastName: 'last-name-error',
            middleName: 'middle-name-error',
            phoneNumber: 'phone-number-error',
            email: 'email-error',
            city: 'city-error',
            addressLine: 'address-line-error'
        };

        for (const [dataKey, elementId] of Object.entries(fieldMappings)) {
            if (!Object.prototype.hasOwnProperty.call(customerData, dataKey)) {
                continue;
            }

            const element = document.getElementById(elementId);
            if (!element) {
                continue;
            }

            const value = typeof customerData[dataKey] === 'string' ? customerData[dataKey] : '';
            element.value = value;

            const errEl = document.getElementById(errorIdMap[dataKey]);
            if (errEl) {
                errEl.classList.remove('show');
                errEl.style.display = 'none';
                errEl.style.color = '';
            }
            element.classList.remove('form-field-error');
        }

    } catch (error) {
        logError('CUSTOMER_DATA_POPULATE', error);
    }
}

// ===== END PHASE 7 =====

// Helper function to create SVG icons
function createIcon(iconName, className = '') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/1999/xlink', 'use');
    
    svg.setAttribute('class', `icon ${className}`);
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'href', `#${iconName}`);
    
    svg.appendChild(use);
    return svg;
}

// Helper function to create icon with specific size
function createIconWithSize(iconName, size = 'normal', className = '') {
    const icon = createIcon(iconName, className);
    
    switch(size) {
        case 'small':
            icon.classList.add('icon--small');
            break;
        case 'large':
            icon.classList.add('icon--large');
            break;
        case 'xl':
            icon.classList.add('icon--xl');
            break;
    }
    
    return icon;
}

// Helper function to create icon with color
function createIconWithColor(iconName, color = 'primary', size = 'normal', className = '') {
    const icon = createIconWithSize(iconName, size, className);
    icon.classList.add(`icon--${color}`);
    return icon;
}

// Common icon creation functions
function createCartIcon(size = 'normal', color = 'primary') {
    return createIconWithColor('cart', color, size);
}

function createCloseIcon(size = 'normal', color = 'dark') {
    return createIconWithColor('close', color, size);
}

function createDeliveryIcon(size = 'normal', color = 'primary') {
    return createIconWithColor('delivery', color, size);
}

function createLocationIcon(size = 'normal', color = 'primary') {
    return createIconWithColor('location', color, size);
}

function createMoneyIcon(size = 'normal', color = 'primary') {
    return createIconWithColor('money', color, size);
}

function createTakeawayIcon(size = 'normal', color = 'primary') {
    return createIconWithColor('takeaway', color, size);
}

// Helper function to replace text with icon
function replaceTextWithIcon(element, iconName, size = 'normal', color = 'primary') {
    const icon = createIconWithColor(iconName, color, size);
    element.innerHTML = '';
    element.appendChild(icon);
}

// Function to initialize icons in the UI
function initializeIcons() {
    
    // Add icons to delivery method labels
    addDeliveryMethodIcons();

    // Add money icon to cart total
    addMoneyIconToCartTotal();
    
    // Add location icons to address fields
}

// Function to add icons to delivery method labels
function addDeliveryMethodIcons() {
    const courierLabel = document.querySelector('label[for="delivery-courier-radio"]');
    const pickupLabel = document.querySelector('label[for="delivery-pickup-radio"]');
    
    if (courierLabel) {
        const icon = createIconWithColor('delivery', 'primary', 'small');
        courierLabel.insertBefore(icon, courierLabel.firstChild);
        courierLabel.classList.add('btn-with-icon');
    }
    
    if (pickupLabel) {
        const icon = createIconWithColor('takeaway', 'primary', 'small');
        pickupLabel.insertBefore(icon, pickupLabel.firstChild);
        pickupLabel.classList.add('btn-with-icon');
    }
}

// Function to add money icon to cart total
function addMoneyIconToCartTotal() {
    const cartTotal = document.getElementById('cart-total');
    if (cartTotal && !cartTotal.querySelector('.icon')) {
        const icon = createIconWithColor('money', 'primary', 'small');
        cartTotal.insertBefore(icon, cartTotal.firstChild);
        cartTotal.classList.add('btn-with-icon');
    }
}

// Function to add location icons to address fields
function addLocationIcons() {
    const cityLabel = document.querySelector('label[for="city"]');
    const addressLabel = document.querySelector('label[for="address-line"]');
    
    if (cityLabel && !cityLabel.querySelector('.icon')) {
        const icon = createIconWithColor('location', 'primary', 'small');
        cityLabel.insertBefore(icon, cityLabel.firstChild);
        cityLabel.classList.add('btn-with-icon');
    }
    
    if (addressLabel && !addressLabel.querySelector('.icon')) {
        const icon = createIconWithColor('location', 'primary', 'small');
        addressLabel.insertBefore(icon, addressLabel.firstChild);
        addressLabel.classList.add('btn-with-icon');
    }
}

// Form validation helper functions
function clearAllErrors() {
    // Remove error styling from all form fields
    document.querySelectorAll('.form-field-error').forEach(field => {
        field.classList.remove('form-field-error');
    });
    
    document.querySelectorAll('.privacy-consent-group.error').forEach(container => {
        container.classList.remove('error');
    });
    
    // Hide all error messages
    document.querySelectorAll('.error-message').forEach(message => {
        message.classList.remove('show');
        // Reset display style to hide the error message
        message.style.display = 'none';
        message.style.color = '';
    });
}

function clearFieldError(fieldName) {
    // Clear error styling from specific field
    const fieldElement = document.getElementById(fieldName) || 
                        document.querySelector(`[name="${fieldName}"]`) ||
                        document.querySelector(`#${fieldName}`);
    
    if (fieldElement) {
        fieldElement.classList.remove('form-field-error');
    }
    
    // Clear container errors for radio groups
    if (fieldName === 'pickupAddress') {
        const pickupContainer = document.getElementById('pickup-radio-group');
        if (pickupContainer) {
            pickupContainer.classList.remove('form-field-error');
        }
    } else if (fieldName === 'paymentMethod') {
        const paymentContainer = document.getElementById('payment-method-section');
        if (paymentContainer) {
            paymentContainer.classList.remove('form-field-error');
        }
    } else if (fieldName === 'paymentMethodPickup') {
        const paymentPickupContainer = document.getElementById('payment-method-section-pickup');
        if (paymentPickupContainer) {
            paymentPickupContainer.classList.remove('form-field-error');
        }
    }
    
    // Hide corresponding error message - handle camelCase and kebab-case IDs
    const toKebab = (s) => s.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    let errorMessageElement = document.getElementById(fieldName + '-error');
    if (!errorMessageElement) {
        // Try camelCase normalized from hyphenated input
        const camelCaseFieldName = fieldName.replace(/-([a-z])/g, (g) => g[1].toUpperCase());
        errorMessageElement = document.getElementById(camelCaseFieldName + '-error');
    }
    if (!errorMessageElement) {
        // Try kebab-case from camelCase input (e.g., deliveryDate -> delivery-date-error)
        const kebabName = toKebab(fieldName);
        errorMessageElement = document.getElementById(kebabName + '-error');
    }
    if (errorMessageElement) {
        errorMessageElement.classList.remove('show');
        // Reset display style to hide the error message
        errorMessageElement.style.display = 'none';
        errorMessageElement.style.color = '';
    }
}

function showValidationErrors(errorFields, errorMessages) {
    
    // Clear previous errors first
    clearAllErrors();
    
    
    // Show error messages and highlight error fields
    errorFields.forEach((errorField, index) => {
        if (errorField.element || errorField.errorContainer) {
            // Add error styling to the field
            // For radio groups, style the container instead of individual radio
            if (errorField.elementType === 'radio' && errorField.errorContainer) {
                // Add visual indicator to radio group container
                errorField.errorContainer.classList.add('form-field-error');
            } else if (errorField.elementType === 'checkbox' && errorField.errorContainer) {
                errorField.errorContainer.classList.add('error');
            } else if (errorField.element && !['paymentMethod', 'paymentMethodPickup', 'pickupAddress', 'deliveryMethod'].includes(errorField.field)) {
                // For regular inputs, add error class
                errorField.element.classList.add('form-field-error');
            }
            
            // Show corresponding error message
            const errorMessageId = errorField.field + '-error';
            const errorMessageElement = document.getElementById(errorMessageId);
            if (errorMessageElement) {
                errorMessageElement.classList.add('show');
                errorMessageElement.style.display = 'block';  // Force display
                errorMessageElement.style.color = '#ff4444';  // Force red color
            } else {
                // Error message element not found, trying alternative selectors
                // Try alternative selectors
                const alternativeElement = document.querySelector(`[id*="${errorField.field}"][id*="error"]`);
                if (alternativeElement) {
                    alternativeElement.classList.add('show');
                    alternativeElement.style.display = 'block';
                    alternativeElement.style.color = '#ff4444';
                }
            }
            
            // Focus behavior for the first error field
            if (index === 0 && errorField.element) {
                const isSelectElement = errorField.element.tagName && errorField.element.tagName.toLowerCase() === 'select';
                const isCitySelect = isSelectElement && errorField.field === 'city';
                const shouldSkipFocus = errorField.field === 'deliveryDate' || !errorField.element.focus || (isCitySelect && isIOSDevice);

                if (!shouldSkipFocus) {
                    try {
                        errorField.element.focus();
                    } catch (e) {
                    }
                } else if (isCitySelect && typeof errorField.element.blur === 'function') {
                    // Blurring ensures the dropdown can be opened on the next user tap.
                    setTimeout(() => {
                        try {
                            errorField.element.blur();
                        } catch (_) {
                        }
                    }, 0);
                }

                // Ensure the field is visible - scroll to container for radio groups
                const scrollTarget = errorField.errorContainer || errorField.element;
                if (scrollTarget && scrollTarget.scrollIntoView) {
                    scrollTarget.scrollIntoView({ 
                        behavior: 'smooth', 
                        block: 'center' 
                    });
                }
            }
        }
    });
    
    // Validation errors logged
}

// ===== UNIFIED FORM VALIDATION SYSTEM =====
// Add this before the DOMContentLoaded event listener

function validateField(value, validation) {
    if (validation.elementType === 'checkbox') {
        if (validation.customValidation) {
            const customResult = validation.customValidation(value);
            if (!customResult) {
            }
            return customResult;
        }
        return value === true;
    }

    if (!value || value.trim() === '') {
        return false;
    }

    // Regex validation
    if (validation.regex && !validation.regex.test(value)) {
        return false;
    }

    // Custom validation
    if (validation.customValidation) {
        const customResult = validation.customValidation(value);
        if (!customResult) {
        }
        return customResult;
    }

    return true;
}

// Custom validation functions for all field types
function validateNameField(value) {
    if (!value || value.trim() === '') return false;
    // Allow all Cyrillic and Latin letters, spaces, hyphens, and apostrophes
    const nameRegex = /^[\p{Script=Latin}\p{Script=Cyrillic}\s\-']+$/u;
    return nameRegex.test(value.trim());
}

function validatePhoneField(value) {
    if (!value || value.trim() === '') return false;
    const phoneRegex = /^\+?[\d\s\-\(\)]{7,20}$/;
    return phoneRegex.test(value.trim());
}

function validateEmailField(value) {
    if (!value || value.trim() === '') return false;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(value.trim());
}

function validateDeliveryDateField(value) {
    if (!value || value.trim() === '') return false;
    if (value.trim() === 'Выберите дату') return false;

    // Expect DD.MM.YYYY, parse safely instead of relying on Date(string)
    const dateRegex = /^(\d{2})\.(\d{2})\.(\d{4})$/;
    const match = value.trim().match(dateRegex);
    if (!match) return false;

    const day = parseInt(match[1], 10);
    const month = parseInt(match[2], 10) - 1;
    const year = parseInt(match[3], 10);

    const selectedDate = new Date(year, month, day);
    
    // Get current time in Minsk (UTC+3)
    const now = new Date();
    const minskOffset = 3 * 60; // UTC+3 in minutes
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    const minskTime = new Date(utc + (minskOffset * 60000));
    
    const currentHour = minskTime.getHours();
    const isAfter11AM = currentHour >= 11;
    
    // Determine available dates
    const today = new Date(minskTime);
    const tomorrow = new Date(minskTime);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dayAfterTomorrow = new Date(minskTime);
    dayAfterTomorrow.setDate(dayAfterTomorrow.getDate() + 2);
    
    // Reset time for comparison
    today.setHours(0, 0, 0, 0);
    tomorrow.setHours(0, 0, 0, 0);
    dayAfterTomorrow.setHours(0, 0, 0, 0);
    selectedDate.setHours(0, 0, 0, 0);
    
    let valid;
    if (isAfter11AM) {
        // After 11:00 - tomorrow and day after tomorrow available
        valid = selectedDate.getTime() === tomorrow.getTime() || 
                selectedDate.getTime() === dayAfterTomorrow.getTime();
    } else {
        // Before 11:00 - today and tomorrow available
        valid = selectedDate.getTime() === today.getTime() || 
                selectedDate.getTime() === tomorrow.getTime();
    }
    
    // Update dataset.valid to reflect validation state
    try {
        const input = document.getElementById('delivery-date');
        if (input) input.dataset.valid = valid ? 'true' : 'false';
    } catch (e) {}
    return valid;
}

function validateDeliveryMethodField(value) {
    return value === 'courier' || value === 'pickup';
}

function validateCityField(value) {
    if (!value || value.trim() === '') return false;
    // Allow all Cyrillic and Latin letters, spaces, hyphens for city names
    const cityRegex = /^[\p{Script=Latin}\p{Script=Cyrillic}\s\-]+$/u;
    return cityRegex.test(value.trim());
}

function validateAddressField(value) {
    if (!value || value.trim() === '') return false;
    // Allow: Cyrillic/Latin letters, numbers, spaces, hyphens, commas, dots, slash, #, №, parentheses
    const addressRegex = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{N}\s\-\.,\/#№()]+$/u;
    return addressRegex.test(value.trim());
}

function validatePickupAddressField(value) {
    // Fix: Ensure proper validation for pickup address
    if (!value || value.trim() === '') {
        return false;
    }
    return true;
}

function validatePaymentMethodField(value) {
    return value && value.trim() !== '';
}

function validatePrivacyConsentField(value) {
    const result = value === true;
    return result;
}






function validateOrderForm(orderDetails) {
    
    const validationOrder = [
        { 
            field: 'lastName', 
            label: 'фамилию', 
            element: 'last-name',
            customValidation: validateNameField
        },
        { 
            field: 'firstName', 
            label: 'имя', 
            element: 'first-name',
            customValidation: validateNameField
        },
        { 
            field: 'middleName', 
            label: 'отчество', 
            element: 'middle-name',
            customValidation: validateNameField
        },
        { 
            field: 'phoneNumber', 
            label: 'номер телефона', 
            element: 'phone-number',
            customValidation: validatePhoneField
        },
        { 
            field: 'email', 
            label: 'Email', 
            element: 'email',
            customValidation: validateEmailField
        },
        { 
            field: 'deliveryDate', 
            label: 'дату доставки/самовывоза', 
            element: 'delivery-date',
            customValidation: validateDeliveryDateField
        },
        { 
            field: 'deliveryMethod', 
            label: 'способ получения', 
            element: 'delivery-courier-radio',  // This will be handled specially for radio groups
            elementType: 'radio',  // Add type to handle radio buttons specially
            customValidation: validateDeliveryMethodField
        },
        // Conditional fields based on delivery method
        { 
            field: 'city', 
            label: 'город для доставки', 
            element: 'city', 
            condition: () => orderDetails.deliveryMethod === 'courier',
            customValidation: validateCityField
        },
        { 
            field: 'addressLine', 
            label: 'адрес доставки', 
            element: 'address-line', 
            condition: () => orderDetails.deliveryMethod === 'courier',
            customValidation: validateAddressField
        },
        { 
            field: 'paymentMethod', 
            label: 'способ оплаты', 
            element: 'payment-cash-radio',  // Use first radio button ID for focus
            elementType: 'radio',  // Mark as radio group
            errorElement: 'payment-method-section',  // Container for error styling
            condition: () => orderDetails.deliveryMethod === 'courier',
            customValidation: validatePaymentMethodField
        },
        { 
            field: 'pickupAddress', 
            label: 'адрес самовывоза', 
            element: 'pickup_1',  // Use first radio button ID for focus
            elementType: 'radio',  // Mark as radio group
            errorElement: 'pickup-radio-group',  // Container for error styling
            condition: () => orderDetails.deliveryMethod === 'pickup',
            customValidation: validatePickupAddressField
        },
        { 
            field: 'paymentMethodPickup', 
            label: 'способ оплаты', 
            element: 'payment-erip-radio-pickup',  // Use first radio button ID for focus
            elementType: 'radio',  // Mark as radio group
            errorElement: 'payment-method-section-pickup',  // Container for error styling
            condition: () => orderDetails.deliveryMethod === 'pickup',
            customValidation: validatePaymentMethodField
        },
        { 
            field: 'privacyConsent', 
            label: 'согласие на обработку персональных данных', 
            element: 'privacy-consent',
            elementType: 'checkbox',
            errorElement: 'privacy-consent-container',
            customValidation: validatePrivacyConsentField
        }
    ];

    const errors = [];
    const errorFields = [];


    for (const validation of validationOrder) {
        const value = orderDetails[validation.field];
        
        if (validation.condition && !validation.condition()) {
            continue;
        }

        // Perform validation using unified custom validation
        const isValid = validateField(value, validation);
        
        if (!isValid) {
            // For radio groups, handle element reference specially
            let elementRef = document.getElementById(validation.element);
            let errorContainer = null;
            
            if (validation.elementType === 'radio' && validation.errorElement) {
                // For radio groups, get the container for error styling
                errorContainer = document.getElementById(validation.errorElement);
                // But use the first radio for focus
                if (!elementRef) {
                    // Fallback: find first radio in group if specified element not found
                    const radioName = validation.field === 'deliveryMethod' ? 'deliveryMethod' :
                                     validation.field === 'paymentMethod' ? 'paymentMethod' :
                                     validation.field === 'pickupAddress' ? 'pickupAddress' :
                                     validation.field === 'paymentMethodPickup' ? 'paymentMethodPickup' : null;
                    if (radioName) {
                        elementRef = document.querySelector(`input[name="${radioName}"]`);
                    }
                }
            } else if (validation.elementType === 'checkbox' && validation.errorElement) {
                errorContainer = document.getElementById(validation.errorElement);
                if (!elementRef) {
                    elementRef = document.getElementById(validation.element);
                }
            }
            
            if (elementRef) {
            }
            if (errorContainer) {
            }
            
            errors.push(`Пожалуйста, введите ${validation.label}.`);
            errorFields.push({ 
                field: validation.field, 
                element: elementRef,
                errorContainer: errorContainer,  // Add container for error styling
                elementType: validation.elementType  // Pass type for special handling
            });
        }
    }

    if (errors.length > 0) {
    }

    return { isValid: errors.length === 0, errors, errorFields };
}

function collectFormData() {
    // Unified approach: Always collect from actual DOM elements
    // This ensures we get the current values regardless of caching or timing
    const orderDetails = {
        lastName: document.getElementById('last-name')?.value || '',
        firstName: document.getElementById('first-name')?.value || '',
        middleName: document.getElementById('middle-name')?.value || '',
        phoneNumber: document.getElementById('phone-number')?.value || '',
        email: document.getElementById('email')?.value || '',
        deliveryDate: document.getElementById('delivery-date')?.value || '',
        deliveryMethod: document.querySelector('input[name="deliveryMethod"]:checked')?.value || '',
        city: document.getElementById('city')?.value || '',
        addressLine: document.getElementById('address-line')?.value || '',
        pickupAddress: document.querySelector('input[name="pickupAddress"]:checked')?.value || '',
        paymentMethod: document.querySelector('input[name="paymentMethod"]:checked')?.value || '',
        paymentMethodPickup: document.querySelector('input[name="paymentMethodPickup"]:checked')?.value || '',
        commentDelivery: document.getElementById('comment-delivery')?.value || '',
        commentPickup: document.getElementById('comment-pickup')?.value || '',
        privacyConsent: (() => {
            const checkbox = document.getElementById('privacy-consent');
            const checked = checkbox?.checked || false;
            return checked;
        })(),
        saveCustomerData: (() => {
            const checkbox = document.getElementById('save-customer-data');
            const checked = checkbox?.checked || false;
            return checked;
        })()
    };
    
    return orderDetails;
}

// ===== END UNIFIED FORM VALIDATION SYSTEM =====

// Wrap all main code in DOMContentLoaded handler
document.addEventListener('DOMContentLoaded', async () => {


    async function unregisterServiceWorkersOnce() {
        try {
            const flagKey = 'sw_unregistered_once';
            if (!('serviceWorker' in navigator)) return;
            if (localStorage.getItem(flagKey) === '1') return;
            const regs = await navigator.serviceWorker.getRegistrations();
            regs.forEach(reg => reg.unregister());
            localStorage.setItem(flagKey, '1');
        } catch (e) {
        }
    }

    // iOS-only emergency asset cache bust (adds &_=<timestamp> to CSS/JS)
    function iosHardBustAssetsOnce() {
        try {
            const bustFlag = 'ios_hard_bust_done_v1';
            // iOS detection (same logic as below but available earlier)
            const isIOSRuntime = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
            if (!isIOSRuntime) return;
            if (sessionStorage.getItem(bustFlag) === '1') return;

            const stamp = Date.now();
            // Bust stylesheets
            document.querySelectorAll('link[rel="stylesheet"]').forEach(link => {
                const href = link.getAttribute('href');
                if (!href) return;
                const newHref = href + (href.includes('?') ? '&' : '?') + '_=' + stamp;
                link.setAttribute('href', newHref);
            });
            // Bust any additional script tags (JS already running won't re-execute)
            document.querySelectorAll('script[src]').forEach(script => {
                const src = script.getAttribute('src');
                if (!src) return;
                // Skip the currently executing main script to avoid double execution
                if (src.includes('/bot-app/script.js')) return;
                const newSrc = src + (src.includes('?') ? '&' : '?') + '_=' + stamp;
                script.setAttribute('src', newSrc);
            });
            sessionStorage.setItem(bustFlag, '1');
        } catch (e) {
        }
    }

    // Run early to maximize effect
    unregisterServiceWorkersOnce();
    // iosHardBustAssetsOnce();

    const mainPageContainer = document.getElementById('main-page-container');
    const welcomeContainer = document.getElementById('welcome-container');
    const categoriesContainer = document.getElementById('categories-container');
    const productsContainer = document.getElementById('products-container');
    const cartContainer = document.getElementById('cart-container');
    const checkoutContainer = document.getElementById('checkout-container');
    const productScreen = document.getElementById('product-screen');
    const mainCategoryTitle = document.getElementById('main-category-title');
    const loadingLogoContainer = document.getElementById('loading-logo-container');

    const courierInfoText = document.getElementById('courier-text');
    const pickupInfoText = document.getElementById('pickup-text');
    const courierDeliveryFields = document.getElementById('courier-delivery-fields');
    const pickupAddresses = document.getElementById('pickup-addresses');

    const cartItemsList = document.getElementById('cart-items-list');
    const cartTotalElement = document.getElementById('cart-total');
    const productListElement = document.getElementById('product-list');
    const checkoutForm = document.getElementById('checkout-form');
    const deliveryMethodRadios = document.querySelectorAll('input[name="deliveryMethod"]');
    const checkoutTotalElement = document.getElementById('cart-total');
    const checkoutItemsList = document.getElementById('checkout-items-list');

    const continueShoppingButton = document.getElementById('continue-shopping-button');
    const startShoppingButton = document.getElementById('start-shopping-button');

    let cart = cartStorage.load();
    
    let productsData = {};
    let categoriesData = []; // Global variable for categories
    let isSubmitting = false; // Flag to prevent double submission
    let currentProductCategory = null; // Track product category
    let productsDataValid = false; // Flag for product data validity
    let previousProductsData = null; // For product data comparison in auto-refresh
    let fetchAllDataPromise = null; // Protection against multiple fetchAllData() calls
    let previousCategoriesData = null; // For category data comparison in auto-refresh
    let isDataLoading = true; // Flag to prevent clicks during data loading
    let isInitialViewProceeded = false; // Flag to prevent repeated proceedToInitialView calls
    let imagesLoaded = false; // Flag to track image loading
    let dataLoaded = false; // Flag to track data loading
    
    // ===== SCROLL POSITION MANAGEMENT =====
    let scrollPositions = {}; // Store scroll positions for each view
    let isRestoringScroll = false; // Flag to prevent conflicts during scroll restoration
    
    // ===== NAVIGATION SOURCE TRACKING =====
    let navigationSource = null; // Track navigation source ('cart' or 'categories')

    const DEFAULT_IMAGE_PATH = withVersionParams('images/logo.svg');
    const DEFAULT_DARK_IMAGE_PATH = withVersionParams('images/logo-dark.svg');
    const HERO_BACKGROUND_IMAGE = withVersionParams('/bot-app/images/Hleb.jpg');
    const WELCOME_LOGO_IMAGE = withVersionParams('/bot-app/images/logo.svg');

    const CATEGORY_DISPLAY_MAP = {
        "category_16": { name: "Ремесленный хлеб", icon: "images/bread1.svg?v=1.3.117&t=1761137245", image: "images/bread1.svg?v=1.3.117&t=1761137245" },
        "category_17": { name: "Выпечка", icon: "images/bakery.svg?v=1.3.117&t=1761137245", image: "images/bakery.svg?v=1.3.117&t=1761137245" },
        "category_18": { name: "Круассаны", icon: "images/crouasan.svg?v=1.3.117&t=1761137245", image: "images/crouasan.svg?v=1.3.117&t=1761137245" },
        "category_19": { name: "Десерты", icon: "images/cookie.svg?v=1.3.117&t=1761137245", image: "images/cookie.svg?v=1.3.117&t=1761137245" }
    };

    // Get category image URL using consistent logic (same as category-card-item)
    function getCategoryImageUrl(categoryKey) {
        if (!productsData[categoryKey] || productsData[categoryKey].length === 0) {
            return DEFAULT_IMAGE_PATH;
        }
        
        // Sort products by menuindex for correct order (0, 1, 2, 3...)
        const sortedProducts = [...productsData[categoryKey]].sort((a, b) => 
            parseInt(a.menuindex || 0) - parseInt(b.menuindex || 0)
        );
        
        return sortedProducts[0].image; // Take FIRST product after sorting (menuindex = 0)
    }

    // Products data will be loaded when user navigates to categories
    
    // 🔄 SETUP AUTOMATIC CART REFRESH EVERY MINUTE
    let autoRefreshInterval;
    let isUpdatingUI = false; // Flag to prevent multiple simultaneous updates
    
    function setupAutoRefresh() {
        // Clear existing interval if any
        if (autoRefreshInterval) {
            clearInterval(autoRefreshInterval);
        }
        
        // Use global variables for comparison (declared at module level)
        
        // Set up periodic refresh every minute (60000ms)
        autoRefreshInterval = setInterval(async () => {
            // Only refresh if app is active and not currently updating
            if (!document.hidden && !isUpdatingUI) {
                try {
                    // Use new API to get all data
                    const newData = await fetchAllData();
                    
                    if (!newData) {
                        productsDataValid = false;
                        return;
                    }
                    
                    const newProductsData = newData.products || {};
                    const newCategoriesData = newData.categories || [];
                    
                    
                    const hasProductsChanges = checkProductsDataChanges(previousProductsData, newProductsData);
                    const hasCategoriesChanges = checkCategoriesDataChanges(previousCategoriesData, newCategoriesData);
                    
                    
                    if (hasProductsChanges || hasCategoriesChanges) {
                        // Set flag to prevent multiple simultaneous updates
                        isUpdatingUI = true;
                        
                        // 🔄 REFRESH PRODUCT GRID IF ON CATEGORY SCREEN
                        const productsContainer = document.getElementById('products-container');
                        if (productsContainer && !productsContainer.classList.contains('hidden')) {
                            // User is on a category screen, refresh the product grid
                            const currentCategory = localStorage.getItem('lastProductCategory');
                            if (currentCategory) {
                                // Refreshing product grid for category
                                await loadProducts(currentCategory);
                            }
                        }
                        
                        // 🔄 REFRESH CATEGORIES IF ON CATEGORIES SCREEN AND CATEGORIES CHANGED
                        const categoriesContainer = document.getElementById('categories-container');
                        if (categoriesContainer && !categoriesContainer.classList.contains('hidden') && hasCategoriesChanges) {
                            await loadCategories();
                        }
                        
                        // 🔄 REFRESH CART IF ON CART SCREEN (for price/availability changes)
                        const cartContainer = document.getElementById('cart-container');
                        if (cartContainer && !cartContainer.classList.contains('hidden')) {
                            // Update cart display to reflect any price or availability changes
                            // Only render cart if data is available
                            if (productsData && Object.keys(productsData).length > 0) {
                                renderCart();
                            }
                        }
                        
                        // Update local data variables
                        productsData = newProductsData;
                        categoriesData = newCategoriesData;
                        productsDataValid = true;
                        
                        // Update previous data only if we successfully fetched new data
                        previousProductsData = JSON.parse(JSON.stringify(newProductsData));
                        previousCategoriesData = JSON.parse(JSON.stringify(newCategoriesData));
                        
                        // Reset flag after update is complete
                        isUpdatingUI = false;
                    }
                } catch (error) {
                    // Reset flag on error
                    isUpdatingUI = false;
                }
            }
        }, 60000); // 1 minute
        
    }
    
    function checkProductsDataChanges(previousData, newData) {
        if (!previousData || !newData) {
            return true; // First run or missing data, consider as changed
        }
        
        
        try {
            // Compare basic structure - exclude _info entries from comparison
            const previousKeys = Object.keys(previousData).filter(key => !key.endsWith('_info'));
            const newKeys = Object.keys(newData).filter(key => !key.endsWith('_info'));
            
            if (previousKeys.length !== newKeys.length) {
                return true;
            }
            
            // Compare each category (skip _info entries)
            for (const categoryKey in newData) {
                // Skip _info entries
                if (categoryKey.endsWith('_info')) {
                    continue;
                }
                
                if (!previousData[categoryKey]) {
                    return true; // New category added
                }
                
                const previousCategory = previousData[categoryKey];
                const newCategory = newData[categoryKey];
                
                if (!Array.isArray(previousCategory) || !Array.isArray(newCategory)) {
                    return true; // Data structure changed
                }
                
                if (previousCategory.length !== newCategory.length) {
                    return true; // Different number of products in category
                }
                
                // Compare products in category
                for (let i = 0; i < newCategory.length; i++) {
                    const previousProduct = previousCategory[i];
                    const newProduct = newCategory[i];
                    
                    if (!previousProduct || !newProduct) {
                        return true;
                    }
                    
                    // Compare critical product properties that affect UI
                    const criticalFields = [
                        'id',           // Product ID
                        'menuindex',    // Menu order
                        'pagetitle',    // Product name/title
                        'template',     // Template
                        'published',    // Published status
                        'parent_id',    // Parent category
                        'price',        // Price
                        'weight',       // Weight
                        'source',       // Source
                        'image',        // Main image
                        'images',       // All images
                        'product_description',  // Description
                        'product_days_order',   // Order days
                        'product_structure',    // Structure/ingredients
                        'product_calories',     // Calories
                        'product_bgu',          // BGU (Nutritional info)
                        'product_vegan'         // Vegan status
                    ];
                    
                    for (const field of criticalFields) {
                        const prevValue = previousProduct[field];
                        const newValue = newProduct[field];
                        
                        // Handle arrays (like images) - deep comparison
                        if (Array.isArray(prevValue) && Array.isArray(newValue)) {
                            if (prevValue.length !== newValue.length) {
                                return true;
                            }
                            for (let j = 0; j < prevValue.length; j++) {
                                if (prevValue[j] !== newValue[j]) {
                                    return true;
                                }
                            }
                        } else if (prevValue !== newValue) {
                            return true;
                        }
                    }
                }
            }
            
            return false;
        } catch (error) {
            logWarning('DATA_COMPARE', 'Error comparing products data', error);
            return true; // On error, consider as changed for safety
        }
    }

    function checkCategoriesDataChanges(previousData, newData) {
        if (!previousData || !newData) {
            return true; // First run or missing data, consider as changed
        }
        
        
        try {
            // Compare basic structure
            if (!Array.isArray(previousData) || !Array.isArray(newData)) {
                return true;
            }
            
            if (previousData.length !== newData.length) {
                return true; // Different number of categories
            }
            
            // Compare each category
            for (let i = 0; i < newData.length; i++) {
                const previousCategory = previousData[i];
                const newCategory = newData[i];
                
                if (!previousCategory || !newCategory) {
                    return true;
                }
                
                // Compare critical category properties that affect UI
                const criticalFields = [
                    'id',           // Category ID
                    'name',         // Category name
                    'description',  // Category description
                    'uri',          // Category URI
                    'image',        // Category image
                    'key',          // Category key
                    'menuindex'     // Menu order
                ];
                
                for (const field of criticalFields) {
                    const prevValue = previousCategory[field];
                    const newValue = newCategory[field];
                    
                    if (prevValue !== newValue) {
                        return true;
                    }
                }
            }
            
            return false;
        } catch (error) {
            logWarning('DATA_COMPARE', 'Error comparing categories data', error);
            return true; // On error, consider as changed for safety
        }
    }
    
    // Initialize auto-refresh
    setupAutoRefresh();
    
    // Handle page visibility changes to pause/resume auto-refresh
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
        } else {
            setupAutoRefresh(); // Restart interval when app becomes visible
        }
    });
    
    await initializeCacheManagement();
    
    // Check cart expiration on app start
    const cartExpired = cartStorage.checkExpiration();
    if (cartExpired) {
        cart = {};
    }
    
    // Cart rendering will be initialized after data is loaded
    // renderCart(); // Moved to after data loading
    

    

    // Helper function to ensure screen scrolls to top
    function scrollToTop() {
        // Don't scroll to top if restoring position
        if (isRestoringScroll) {
            return;
        }
        
        // Multiple methods to ensure scroll to top works in all contexts
        try {
            // Method 1: Standard scrollTo
            window.scrollTo(0, 0);
            
            // Method 2: Scroll to top of body
            document.body.scrollTop = 0;
            document.documentElement.scrollTop = 0;
            
            // Method 3: Scroll to top of main container
            const mainContainer = document.getElementById('main-page-container');
            if (mainContainer) {
                mainContainer.scrollTop = 0;
            }
            
            // Method 4: Scroll to top of specific containers
            const categoriesContainer = document.getElementById('categories-container');
            if (categoriesContainer) {
                categoriesContainer.scrollTop = 0;
            }
            
            const productsContainer = document.getElementById('products-container');
            if (productsContainer) {
                productsContainer.scrollTop = 0;
            }
            
            const cartContainer = document.getElementById('cart-container');
            if (cartContainer) {
                cartContainer.scrollTop = 0;
            }
            
            const checkoutContainer = document.getElementById('checkout-container');
            if (checkoutContainer) {
                checkoutContainer.scrollTop = 0;
            }
            
            // Method 5: Force scroll after a small delay
            setTimeout(() => {
                window.scrollTo(0, 0);
                document.body.scrollTop = 0;
                document.documentElement.scrollTop = 0;
            }, 100);
            
            // Method 6: Additional scroll reset for cart view
            setTimeout(() => {
                window.scrollTo(0, 0);
                document.body.scrollTop = 0;
                document.documentElement.scrollTop = 0;
                if (mainContainer) mainContainer.scrollTop = 0;
                if (cartContainer) cartContainer.scrollTop = 0;
            }, 200);

        } catch (error) {
            logError('SCROLL_TOP', error);
        }
    }

    // ===== SCROLL POSITION MANAGEMENT FUNCTIONS =====
    
    /**
     * Save current scroll position for specified view
     * @param {string} viewName - View name (e.g. 'products', 'categories')
     * @param {string} categoryKey - Category key (for products view)
     */
    function saveScrollPosition(viewName, categoryKey = null) {
        if (isRestoringScroll) return; // Don't save during restoration
        
        try {
            const scrollKey = categoryKey ? `${viewName}_${categoryKey}` : viewName;
            
            // Get scroll position using different methods
            const pageYOffset = window.pageYOffset;
            const documentElementScrollTop = document.documentElement.scrollTop;
            const bodyScrollTop = document.body.scrollTop;
            
            // Check container scroll
            const productsContainer = document.getElementById('products-container');
            const mainPageContainer = document.getElementById('main-page-container');
            
            
            // Determine where scrolling occurs
            let actualScrollPosition = 0;
            if (mainPageContainer && mainPageContainer.scrollTop > 0) {
                actualScrollPosition = mainPageContainer.scrollTop;
            } else if (productsContainer && productsContainer.scrollTop > 0) {
                actualScrollPosition = productsContainer.scrollTop;
            } else {
                actualScrollPosition = pageYOffset || documentElementScrollTop || bodyScrollTop || 0;
            }
            
            const scrollPosition = {
                window: actualScrollPosition,
                container: mainPageContainer ? mainPageContainer.scrollTop : 0,
                timestamp: Date.now()
            };
            
            scrollPositions[scrollKey] = scrollPosition;
        } catch (error) {
            logError('SCROLL_SAVE', error);
        }
    }
    
    /**
     * Restore scroll position for specified view
     * @param {string} viewName - View name
     * @param {string} categoryKey - Category key (for products view)
     * @param {boolean} smooth - Smooth scroll (default true)
     */
    function restoreScrollPosition(viewName, categoryKey = null, smooth = true) {
        if (isRestoringScroll) return; // Prevent multiple calls
        
        try {
            const scrollKey = categoryKey ? `${viewName}_${categoryKey}` : viewName;
            const savedPosition = scrollPositions[scrollKey];
            
            if (!savedPosition) {
                return;
            }
            
            // Check that position is not too old (not older than 5 minutes)
            const maxAge = 5 * 60 * 1000; // 5 minutes
            if (Date.now() - savedPosition.timestamp > maxAge) {
                delete scrollPositions[scrollKey];
                return;
            }
            
            isRestoringScroll = true;
            const targetPosition = savedPosition.window;
            
            // Smooth scroll to saved position
            
            // Restore scroll in correct container
            const mainPageContainer = document.getElementById('main-page-container');
            const productsContainer = document.getElementById('products-container');
            
            if (mainPageContainer && savedPosition.container > 0) {
                // Scroll occurs in mainPageContainer
                if (smooth) {
                    mainPageContainer.scrollTo({
                        top: targetPosition,
                        behavior: 'smooth'
                    });
                } else {
                    mainPageContainer.scrollTop = targetPosition;
                }
            } else if (productsContainer) {
                // Scroll occurs in productsContainer
                if (smooth) {
                    productsContainer.scrollTo({
                        top: targetPosition,
                        behavior: 'smooth'
                    });
                } else {
                    productsContainer.scrollTop = targetPosition;
                }
            } else {
                // Scroll occurs in window
                if (smooth) {
                    window.scrollTo({
                        top: targetPosition,
                        behavior: 'smooth'
                    });
                } else {
                    window.scrollTo(0, targetPosition);
                }
            }
            
            // Reset flag after animation completion
            setTimeout(() => {
                isRestoringScroll = false;
            }, 500);
            
        } catch (error) {
            logError('SCROLL_RESTORE', error);
            isRestoringScroll = false;
        }
    }
    
    /**
     * Очищает сохраненную позицию скролла для указанного view
     * @param {string} viewName - Название view
     * @param {string} categoryKey - Ключ категории (для products view)
     */
    function clearScrollPosition(viewName, categoryKey = null) {
        const scrollKey = categoryKey ? `${viewName}_${categoryKey}` : viewName;
        if (scrollPositions[scrollKey]) {
            delete scrollPositions[scrollKey];
        }
    }

    async function displayView(viewName, categoryKey = null) {
        // Prevent multiple simultaneous view changes
        if (window.isChangingView) {
            return;
        }
        window.isChangingView = true;
        
        // Scroll position saved in showProductScreen() before product transition

        // Hide all views first
        if (welcomeContainer) welcomeContainer.classList.add('hidden');
        if (categoriesContainer) categoriesContainer.classList.add('hidden');
        if (productsContainer) productsContainer.classList.add('hidden');
        if (cartContainer) cartContainer.classList.add('hidden');
        if (checkoutContainer) checkoutContainer.classList.add('hidden');
        if (productScreen) productScreen.classList.add('hidden');
        if (mainCategoryTitle) {
            mainCategoryTitle.classList.add('hidden');
            // Keep loading text hidden by default
            if (mainCategoryTitle.textContent === 'Загрузка...') {
                mainCategoryTitle.classList.add('hidden');
            }
        }
        if (loadingLogoContainer) loadingLogoContainer.classList.add('hidden');

        if (viewName === 'welcome' || viewName === 'categories') {
            Telegram.WebApp.BackButton.hide();
        } else {
            Telegram.WebApp.BackButton.show();
        }

        // Mobile-optimized view switching
        const showView = async () => {
            switch (viewName) {
                case 'loading':
                    const loadingOverlay = document.getElementById('loading-overlay');
                    if (loadingOverlay) loadingOverlay.classList.remove('hidden');
                    if (mainCategoryTitle) mainCategoryTitle.classList.add('hidden');
                    // Hide all Telegram Web App buttons during loading
                    if (Telegram.WebApp.MainButton) {
                        Telegram.WebApp.MainButton.hide();
                    }
                    if (Telegram.WebApp.BackButton) {
                        Telegram.WebApp.BackButton.hide();
                    }
                    break;
                case 'welcome':
                    if (welcomeContainer) {
                        welcomeContainer.classList.remove('hidden');
                        if (isAndroidDevice) welcomeContainer.style.display = 'block';
                    }
                    if (mainPageContainer) {
                        mainPageContainer.classList.add('hidden');
                        if (isAndroidDevice) mainPageContainer.style.display = 'none';
                    }
                    Telegram.WebApp.MainButton.hide();
                    // Scroll to top of the page when welcome view is displayed
                    scrollToTop();
                    break;
                case 'categories':
                    if (mainPageContainer) {
                        mainPageContainer.classList.remove('hidden');
                        if (isAndroidDevice) mainPageContainer.style.display = 'block';
                    }
                    if (categoriesContainer) {
                        categoriesContainer.classList.remove('hidden');
                    }
                    if (mainCategoryTitle) {
                        mainCategoryTitle.textContent = 'Наше меню';
                        mainCategoryTitle.classList.remove('hidden');
                    }
                    // Load categories immediately for mobile to prevent twitching
                    await loadCategories();
                    // Show basket button for categories view
                    if (Telegram.WebApp.MainButton) {
                        updateMainButtonCartInfo();
                    }
                    // Scroll to top for all transitions to categories
                    setTimeout(() => {
                        scrollToTop();
                    }, 200);
                    break;
                case 'products':
                    if (mainPageContainer) {
                        mainPageContainer.classList.remove('hidden');
                        if (isAndroidDevice) mainPageContainer.style.display = 'block';
                    }
                    if (productsContainer) productsContainer.classList.remove('hidden');
                    if (mainCategoryTitle) {
                        mainCategoryTitle.classList.add('hidden');
                        // Hide main category title on products screen - use category-header-title instead
                    }
                    // Clear product list to hide old cards
                    if (productListElement) {
                        productListElement.innerHTML = '';
                    }
                    
                    // Show loading screen and wait for data
                    if (isDataLoading || !productsData[categoryKey] || productsData[categoryKey].length === 0) {
                        // Show loading screen and wait
                        showProductsLoadingScreen(categoryKey);
                        return;
                    }
                    
                    loadProducts(categoryKey);
                    // Show basket button for products view
                    if (Telegram.WebApp.MainButton) {
                        updateMainButtonCartInfo();
                    }
                    // Restore scroll position or scroll to top
                    setTimeout(() => {
                        if (categoryKey) {
                            restoreScrollPosition('products', categoryKey);
                        } else {
                            scrollToTop();
                        }
                    }, 200);
                    break;
                case 'product':
                    if (productScreen) productScreen.classList.remove('hidden');
                    Telegram.WebApp.MainButton.hide();
                    // Product view always starts from top
                    scrollToTop();
                    break;
                case 'cart':
                    if (mainPageContainer) {
                        mainPageContainer.classList.remove('hidden');
                        if (isAndroidDevice) mainPageContainer.style.display = 'block';
                    }
                    if (cartContainer) cartContainer.classList.remove('hidden');
                    if (mainCategoryTitle) {
                        mainCategoryTitle.textContent = 'Ваша корзина';
                        mainCategoryTitle.classList.remove('hidden');
                    }
                    renderCart();
                    Telegram.WebApp.MainButton.hide();
                    // Clear all form errors when switching to cart
                    clearAllErrors();
                    // Restore scroll position or scroll to top
                    // Add delay to ensure view is fully rendered before scrolling
                    setTimeout(() => {
                        restoreScrollPosition('cart');
                    }, 150);
                    break;
                case 'checkout':
                    if (mainPageContainer) {
                        mainPageContainer.classList.remove('hidden');
                        if (isAndroidDevice) mainPageContainer.style.display = 'block';
                    }
                    if (checkoutContainer) checkoutContainer.classList.remove('hidden');
                    if (mainCategoryTitle) {
                        mainCategoryTitle.textContent = 'Оформление заказа';
                        mainCategoryTitle.classList.remove('hidden');
                    }
                    renderCheckoutSummary();
                    setupDateInput();
                    updateSubmitButtonState();
                    
                    // Load and populate customer data if available
                    const customerData = customerDataStorage.load();
                    if (Object.keys(customerData).length > 0) {
                        populateFormWithCustomerData(customerData);
                    }
                    
                    // Clear all form errors when switching to checkout
                    clearAllErrors();
                    
                    Telegram.WebApp.MainButton.hide();
                    // Scroll to top of the page when checkout view is displayed
                    scrollToTop();
                    break;
            }
            
            // Reset the flag after a short delay
            setTimeout(() => {
                window.isChangingView = false;
            }, isMobile ? 100 : 50);
        };

        // Use requestAnimationFrame for smoother transitions on mobile
        if (isMobile) {
            requestAnimationFrame(showView);
        } else {
            showView();
        }
    }

    Telegram.WebApp.BackButton.onClick(() => {
        const currentView = getCurrentView();
        if (currentView === 'products') {
            displayView('categories');
            // Scroll position now managed in case 'categories'
        } else if (currentView === 'product') {
            // Check navigation source for correct return
            if (navigationSource === 'cart') {
                // Return to cart
                displayView('cart');
                navigationSource = null; // Reset source
            } else {
                // Return to product list in same category
                if (currentProductCategory) {
                    displayView('products', currentProductCategory);
                } else {
                    displayView('categories');
                }
            }
        } else if (currentView === 'cart') {
            const lastProductCategory = localStorage.getItem('lastProductCategory');
            if (lastProductCategory) {
                displayView('products', lastProductCategory);
                localStorage.removeItem('lastProductCategory');
            } else {
                displayView('categories');
            }
        } else if (currentView === 'checkout') {
            displayView('cart');
        } else if (currentView === 'categories') {
            // If we're on categories page, close the app
            Telegram.WebApp.close();
        } else {
            Telegram.WebApp.close();
        }
    });

    function getCurrentView() {
        if (welcomeContainer && !welcomeContainer.classList.contains('hidden')) return 'welcome';
        if (categoriesContainer && !categoriesContainer.classList.contains('hidden')) return 'categories';
        if (productsContainer && !productsContainer.classList.contains('hidden')) return 'products';
        if (productScreen && !productScreen.classList.contains('hidden')) return 'product';
        if (cartContainer && !cartContainer.classList.contains('hidden')) return 'cart';
        if (checkoutContainer && !checkoutContainer.classList.contains('hidden')) return 'checkout';
        return null;
    }

    function getUrlParameter(name) {
        name = name.replace(/[\[]/, '\\[').replace(/[\]]/, '\\]');
        const regex = new RegExp('[\\?&]' + name + '=([^&#]*)');
        const results = regex.exec(location.search);
        return results === null ? '' : decodeURIComponent(results[1].replace(/\+/g, ' '));
    }

    // New function to load ALL data at once
    async function fetchAllData() {
        // Protection against multiple simultaneous calls
        if (fetchAllDataPromise) {
            // fetchAllData() already in progress, returning existing promise
            return fetchAllDataPromise;
        }
        
        fetchAllDataPromise = (async () => {
            try {
                // fetchAllData() started
                
            
            // Get authentication token
            // Getting authentication token
            const token = await getAuthToken();
            if (!token) {
                logError('FETCH_DATA', null, 'Failed to get authentication token');
                throw new Error('Failed to get authentication token');
            }
            // Authentication token obtained
            
            // Generate timestamp and signature
            const timestamp = Math.floor(Date.now() / 1000);
            const path = '/bot-app/api/all';
            const signature = await signRequest('GET', path, timestamp);
            
            // Make signed request
            // Making API request
            
            const response = await fetch(path, {
                method: 'GET',
                headers: {
                    'X-Signature': signature,
                    'X-Timestamp': timestamp.toString(),
                    'X-Telegram-Init-Data': Telegram.WebApp.initData || '',
                    'Authorization': `Bearer ${token}`
                }
            });
            
            // API Response received
            
            if (!response.ok) {
                logError('FETCH_DATA', null, `API request failed: ${response.status} ${response.statusText}`);
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            
            // Parsing API response
            const data = await response.json();
            
            // Save all data to local variables
            productsData = data.products || {};
            categoriesData = data.categories || [];
            productsDataValid = true;
            
            // Initialize previous data for comparison in auto-refresh (only on first load)
            if (!previousProductsData) {
                previousProductsData = JSON.parse(JSON.stringify(productsData));
            }
            if (!previousCategoriesData) {
                previousCategoriesData = JSON.parse(JSON.stringify(categoriesData));
            }
            
            
            // Mark data as loaded to allow category clicks
            isDataLoading = false;
            dataLoaded = true;
            
            // Initialize cart rendering now that data is loaded
            renderCart();
            
            // Check if we can hide loading screen now
            await hideLoadingScreenWhenReady();
            
                return data;
                
            } catch (error) {
                logError('FETCH_ALL_DATA', error, 'CRITICAL ERROR in fetchAllData()');
                logError('FETCH_ALL_DATA', {
                    name: error.name,
                    message: error.message,
                    stack: error.stack
                });
                logError('FETCH_DATA', null, 'Critical error explains why mobile clients show no data');
                productsDataValid = false;
                // Activate categories even if data loading failed
                isDataLoading = false;
                dataLoaded = true; // Mark as loaded even if failed to continue
                await hideLoadingScreenWhenReady();
                setTimeout(() => {
                    activateCategories();
                }, 100);
                throw error;
            } finally {
                // Clear promise after completion (successful or error)
                fetchAllDataPromise = null;
            }
        })();
        
        return fetchAllDataPromise;
    }

    async function fetchProductsData(categoryKey = null) {
        try {
            // Get authentication token
            const token = await getAuthToken();
            if (!token) {
                throw new Error('Failed to get authentication token');
            }
            
            // Generate timestamp and signature
            const timestamp = Math.floor(Date.now() / 1000);
            let path = '/bot-app/api/products';
            let fullPath = path;
            if (categoryKey) {
                fullPath += `?category=${categoryKey}`;
            } else {
            }
            // Sign only the base path without query parameters
            const signature = await signRequest('GET', path, timestamp);
            
            // Make signed request
            const response = await fetch(fullPath, {
                headers: {
                    'X-Signature': signature,
                    'X-Timestamp': timestamp.toString(),
                    'X-Auth-Token': token,
                    'X-Telegram-Init-Data': getHMACSecret()
                }
            });
            
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data = await response.json();
            
            if (categoryKey) {
                // If specific category requested, save data in special format
                productsData[categoryKey] = data.products || data;
                // Save category information for use in loadProducts
                if (data.category) {
                    productsData[`${categoryKey}_info`] = data.category;
                }
                // Mark data as valid for this category
                productsDataValid = true;
            } else {
                // If all products requested, save as before
                productsData = data;
                // Mark data as valid
                productsDataValid = true;
            }
            
            // 🔄 AUTO-REFRESH CART WHEN PRODUCTS CHANGE
            if (Object.keys(cart).length > 0) {
                renderCart();
            }
            
            // Return data for comparison
            return data;
        } catch (error) {
            logError('PRODUCTS_LOAD', error, 'Ошибка при загрузке данных о продуктах');
            logError('PRODUCTS_LOAD', null, 'Failed to load products data. Please try again later.');
            return null;
        }
    }

    async function fetchCategoriesData() {
        try {
            // Get authentication token
            const token = await getAuthToken();
            if (!token) {
                throw new Error('Failed to get authentication token');
            }
            
            // Generate timestamp and signature
            const timestamp = Math.floor(Date.now() / 1000);
            const path = '/bot-app/api/categories';
            const signature = await signRequest('GET', path, timestamp);
            
            // Make signed request
            const response = await fetch(path, {
                headers: {
                    'X-Signature': signature,
                    'X-Timestamp': timestamp.toString(),
                    'X-Auth-Token': token,
                    'X-Telegram-Init-Data': getHMACSecret()
                }
            });
            
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data = await response.json();
            
            return data.categories || data;
        } catch (error) {
            logError('CATEGORIES_LOAD', error);
            return null;
        }
    }

    async function loadCategories() {
        try {
            // Wait for data to be loaded if not ready yet
            if (!categoriesData || categoriesData.length === 0) {
                // Wait for data, but with a shorter timeout
                const maxWait = 2000; // 2 seconds instead of 5
                const startTime = Date.now();
                
                // Waiting for categories data to load
                while ((!categoriesData || categoriesData.length === 0) && (Date.now() - startTime < maxWait)) {
                    await new Promise(resolve => setTimeout(resolve, 50)); // Check more frequently
                }
                
                // If still no data after wait, try to trigger data loading
                if (!categoriesData || categoriesData.length === 0) {
                    // Categories data not available, attempting to fetch
                    try {
                        await fetchAllData();
                    } catch (fetchError) {
                        logError('CATEGORIES_LOAD', fetchError, 'Failed to fetch data');
                    }
                    
                    // Check one more time after fetch attempt
                    if (!categoriesData || categoriesData.length === 0) {
                        throw new Error('No categories data available');
                    }
                }
            }

            if (categoriesContainer) {
                categoriesContainer.innerHTML = '';
            }

            const categoriesGrid = document.createElement('div');
            categoriesGrid.className = 'categories-grid';

            categoriesData.forEach(category => {
                // Use name from API or category key as fallback
                const categoryDisplayName = category.name || category.key;

                // Use consistent image logic
                const categoryImageUrl = getCategoryImageUrl(category.key);

                const categoryCard = document.createElement('div');
                categoryCard.className = 'category-card-item';
                categoryCard.dataset.categoryKey = category.key;

                categoryCard.innerHTML = `
                    <img src="${categoryImageUrl}"
                         alt="${categoryDisplayName}"
                         class="category-image"
                         onerror="this.onerror=null;this.src='i${DEFAULT_IMAGE_PATH}';">
                    <div class="category-text-wrapper">
                        <h3 class="category-title-text">${categoryDisplayName}</h3>
                        <div class="category-link-text">
                            <span>перейти в каталог</span>
                            <svg class="category-arrow-svg" viewBox="0 0 16 16" fill="currentColor">
                                <path d="M10.707 2.293a1 1 0 010 1.414L6.414 8l4.293 4.293a1 1 0 01-1.414 1.414l-5-5a1 1 0 010-1.414l5-5a1 1 0 011.414 0z" transform="rotate(180 8 8)"></path>
                            </svg>
                        </div>
                    </div>
                `;
                            categoryCard.addEventListener('click', () => {
                    // Save scroll position before transition to products
                    saveScrollPosition('categories');
                    displayView('products', category.key);
                    localStorage.setItem('lastProductCategory', category.key);
                });
                
                // Add visual loading indicator
                if (isDataLoading) {
                    categoryCard.style.opacity = '0.6';
                    categoryCard.style.pointerEvents = 'none';
                }
                if (categoriesGrid) categoriesGrid.appendChild(categoryCard);
            });
            if (categoriesContainer) {
                categoriesContainer.appendChild(categoriesGrid);
            }
            
            // Hide loading logo after categories are loaded
            if (loadingLogoContainer) loadingLogoContainer.classList.add('hidden');
            
            // Activate categories after they are created and data is loaded
            activateCategories();
        } catch (error) {
            logError('CATEGORIES_LOAD', error, 'Ошибка при загрузке категорий');
            logError('CATEGORIES_LOAD', null, 'Failed to load categories. Please try again later.');
        }
    }

    // Function to activate categories after data is loaded
    function activateCategories() {
        const categoryCards = document.querySelectorAll('.category-card');
        categoryCards.forEach(card => {
            card.style.opacity = '1';
            card.style.pointerEvents = 'auto';
        });
    }

    // Function to show loading screen for products and wait for data
    async function showProductsLoadingScreen(categoryKey) {
        
        // Show loading indicator
        if (mainCategoryTitle) {
            mainCategoryTitle.textContent = 'Загрузка товаров...';
        }
        
        // Wait for data to load
        const maxWaitTime = 10000; // 10 seconds maximum
        const checkInterval = 100; // Check every 100ms
        let waitedTime = 0;
        
        const checkData = () => {
            return new Promise((resolve) => {
                const interval = setInterval(() => {
                    waitedTime += checkInterval;
                    
                    // If data loaded
                    if (!isDataLoading && productsData[categoryKey] && productsData[categoryKey].length > 0) {
                        clearInterval(interval);
                        resolve(true);
                        return;
                    }
                    
                    // If timeout exceeded
                    if (waitedTime >= maxWaitTime) {
                        clearInterval(interval);
                        resolve(false);
                        return;
                    }
                }, checkInterval);
            });
        };
        
        const dataReady = await checkData();
        
        if (dataReady) {
            // Data loaded, show products
            loadProducts(categoryKey);
        } else {
            // Timeout, show error with buttons
            showProductsErrorScreen(categoryKey);
        }
    }

    // Function to show error screen for products with user options
    function showProductsErrorScreen(categoryKey) {
        
        // Show error message
        if (mainCategoryTitle) {
            mainCategoryTitle.textContent = 'Ошибка загрузки товаров';
        }
        
        // Clear product list
        if (productListElement) {
            productListElement.innerHTML = `
                <div class="products-error-container">
                    <div class="error-message">
                        <h3>Не удалось загрузить товары</h3>
                        <p>Попробуйте обновить страницу или вернуться к меню</p>
                    </div>
                    <div class="error-actions">
                        <button id="retry-products-btn" class="retry-btn">Попробовать снова</button>
                        <button id="back-to-categories-btn" class="back-btn">Вернуться к меню</button>
                    </div>
                </div>
            `;
            
            // Add button handlers
            const retryBtn = document.getElementById('retry-products-btn');
            const backBtn = document.getElementById('back-to-categories-btn');
            
            if (retryBtn) {
                retryBtn.addEventListener('click', () => {
                    showProductsLoadingScreen(categoryKey);
                });
            }
            
            if (backBtn) {
                backBtn.addEventListener('click', () => {
                    displayView('categories');
                });
            }
        }
    }

    async function loadProducts(categoryKey) {
        if (isDataLoading) {
            return;
        }
        
        if (!productsData[categoryKey]) {
            await displayView('categories');
            return;
        }

        const products = productsData[categoryKey];
        
        // 🔄 CLEAR EXISTING PRODUCTS BEFORE RENDERING NEW ONES
        const productListElement = document.getElementById('product-list');
        if (productListElement) {
            productListElement.innerHTML = ''; // Clear existing products
        }
        
        // Update category header image and title - используем информацию из API для названия, но изображения продуктов из category-card-item
        const apiCategoryInfo = productsData[`${categoryKey}_info`];
        const staticCategoryInfo = CATEGORY_DISPLAY_MAP[categoryKey];
        
        if (apiCategoryInfo || staticCategoryInfo) {
            const categoryName = apiCategoryInfo?.name || staticCategoryInfo?.name || 'Продукты';
            
            // Update category header image using product image (same as category-card-item)
            const categoryHeaderImage = document.getElementById('category-header-image');
            const categoryHeaderTitle = document.getElementById('category-header-title');
            
            if (categoryHeaderImage && productsData[categoryKey] && productsData[categoryKey].length > 0) {
                // Use consistent image logic
                const categoryImageUrl = getCategoryImageUrl(categoryKey);
                categoryHeaderImage.src = categoryImageUrl;
                categoryHeaderImage.alt = categoryName;
            }
            
            if (categoryHeaderTitle) {
                categoryHeaderTitle.textContent = categoryName;
            }
        } else {
            const categoryHeaderTitle = document.getElementById('category-header-title');
            if (categoryHeaderTitle) {
                categoryHeaderTitle.textContent = 'Продукты';
            }
        }

        products.forEach(product => {
            const productCard = document.createElement('div');
            productCard.className = 'product-card';
            productCard.dataset.productId = product.id;

            const quantityInCart = cart[product.id] ? cart[product.id].quantity : 0;

            productCard.innerHTML = `
                <div class="product-image-container">
                    <img src="${product.image || DEFAULT_IMAGE_PATH}" 
                         alt="${product.pagetitle}" 
                         class="product-image clickable-image" 
                         data-product-id="${product.id}"
                         loading="lazy" decoding="async"
                         onerror="this.onerror=null;this.src='${DEFAULT_IMAGE_PATH}';">
                    <div class="product-vegan-icon" style="display: ${product.product_vegan && product.product_vegan !== 'N/A' ? 'block' : 'none'};">
                        <svg class="svg svg-vegan">
                            <use xlink:href="sprite.svg#vegan"></use>
                        </svg>
                    </div>
                </div>
                <div class="product-info">
                    <div class="product-name">
                        ${product.pagetitle}
                        ${product.product_days_order && product.product_days_order !== 'N/A' ? 
                            `<span class="availability-info">${shortenAvailabilityText(product.product_days_order)}</span>` : ''}
                    </div>
                    <span class="details-text" data-product-id="${product.id}">
                        Подробнее →
                    </span>
                    <div class="product-bottom-row">
                        <div class="product-weight">
                            ${product.weight && product.weight !== 'N/A' ? `${product.weight} гр.` : ''}
                        </div>
                        <div class="product-controls">
                            <div class="product-price">${parseFloat(product.price).toFixed(2)} р.</div>
                            <div class="quantity-controls">
                                <button data-product-id="${product.id}" data-action="decrease">
                                    <img src="/bot-app/images/minus.svg" alt="-" class="quantity-icon">
                                </button>
                                <span class="quantity-display" id="qty-${product.id}">${quantityInCart}</span>
                                <button data-product-id="${product.id}" data-action="increase">
                                    <img src="/bot-app/images/plus.svg" alt="+" class="quantity-icon">
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            `;
            if (productListElement) productListElement.appendChild(productCard);
        });


        if (productListElement) {
            productListElement.querySelectorAll('.quantity-controls button').forEach(button => {
                button.addEventListener('click', (e) => {

                    
                    const clickedButton = e.target.closest('button[data-product-id]');
                    if (!clickedButton) {
                        logError('CART_BUTTON', null, `ОЧЕНЬ ВАЖНО: Кнопка управления количеством не найдена или не имеет data-product-id. e.target: ${e.target}`);
                        return;
                    }
                    
                    const productId = clickedButton.dataset.productId;
                    const action = clickedButton.dataset.action;
                    


                    if (action === 'increase') {
                        updateProductQuantity(productId, 1);
                    } else if (action === 'decrease') {
                        updateProductQuantity(productId, -1);
                    }
                });
            });

            productListElement.querySelectorAll('.details-text').forEach(text => {
                text.addEventListener('click', async (e) => {
                    const productId = e.target.dataset.productId;
                    saveScrollPosition('products', categoryKey);
                    await showProductScreenFromCategory(productId, categoryKey);
                });
            });

            productListElement.querySelectorAll('.clickable-image').forEach(image => {
                image.addEventListener('click', async (e) => {
                    const productId = e.target.dataset.productId;
                    saveScrollPosition('products', categoryKey);
                    await showProductScreenFromCategory(productId, categoryKey);
                });
            });

            // Добавляем обработчики событий для названий продуктов
            productListElement.querySelectorAll('.product-name').forEach(productName => {
                productName.addEventListener('click', async (e) => {
                    // Не обрабатываем клик если он на availability-info
                    if (e.target.classList.contains('availability-info')) {
                        return;
                    }
                    const productCard = e.target.closest('.product-card');
                    if (productCard) {
                        const productId = productCard.dataset.productId;
                        saveScrollPosition('products', categoryKey);
                        await showProductScreenFromCategory(productId, categoryKey);
                    }
                });
            });
            
            // Hide loading logo after products are loaded
            if (loadingLogoContainer) loadingLogoContainer.classList.add('hidden');
        }
    }

    function updateProductQuantity(productId, change) {
        
        let product = null;
        for (const catKey in productsData) {
            product = productsData[catKey].find(p => p.id === productId);
            if (product) break;
        }

        if (!product) {

            logError('CART_PRODUCT', null, `Продукт не найден: ${productId}`);
            return;
        }

        if (!cart[productId]) {
            cart[productId] = { ...product, quantity: 0 };
        }

        const oldQuantity = cart[productId].quantity;
        cart[productId].quantity += change;
        const newQuantity = cart[productId].quantity;

        if (cart[productId].quantity <= 0) {
            delete cart[productId];
        }

        cartStorage.save(cart);
        
        // Логирование перед вызовом updateProductCardUI
        
        updateProductCardUI(productId);
        updateMainButtonCartInfo();
    }

    function forceRedraw(element) {
        element.style.display = 'none';
        element.offsetHeight; // триггер reflow
        element.style.display = '';
    }

    function updateProductCardUI(productId) {
        
        const quantitySpan = document.getElementById(`qty-${productId}`);
        if (quantitySpan) {
            const currentQuantity = cart[productId] ? cart[productId].quantity : 0;
            const oldText = quantitySpan.textContent;
            
            const parentElement = quantitySpan.parentElement;
            const newQuantitySpan = document.createElement('span');
            newQuantitySpan.className = quantitySpan.className;
            newQuantitySpan.id = quantitySpan.id;
            newQuantitySpan.textContent = currentQuantity;
            parentElement.replaceChild(newQuantitySpan, quantitySpan);
            
            const allElementsWithId = document.querySelectorAll(`#qty-${productId}`);
            setTimeout(() => {
                const updatedSpan = document.getElementById(`qty-${productId}`);
                if (updatedSpan) {
                    forceRedraw(updatedSpan);
                }
            }, 50);
            

        } else {
            // Product card quantity span not found
        }
        
        // Also update product screen counter if it exists
        const productScreenCounter = document.getElementById(`screen-quantity-${productId}`);
        if (productScreenCounter) {
            const currentQuantity = cart[productId] ? cart[productId].quantity : 0;
            const oldValue = productScreenCounter.value;
            productScreenCounter.value = currentQuantity;
            

        } else {
            // Product screen quantity counter not found
        }
        
        if (cartContainer && !cartContainer.classList.contains('hidden')) {
            renderCart();
        }

    }


    function renderCart() {
        if (cartItemsList) cartItemsList.innerHTML = '';
        let total = 0;

        const cartItems = Object.values(cart);
        if (cartItems.length === 0) {
            if (cartItemsList) cartItemsList.innerHTML = '<p class="empty-cart-message">Ваша корзина пуста.</p>';
            if (cartTotalElement) cartTotalElement.textContent = 'Общая сумма: 0.00 р.';
            
            // Скрываем cart-summary-row когда корзина пуста
            const cartSummaryRow = document.querySelector('.cart-summary-row');
            if (cartSummaryRow) cartSummaryRow.classList.add('hidden');
            
            const cartActionsBottom = document.querySelector('.cart-actions-bottom');
            if (cartActionsBottom) cartActionsBottom.classList.add('hidden');
            if (continueShoppingButton) continueShoppingButton.classList.add('hidden');

            // Показываем кнопку "Наше меню" для пустой корзины
            const emptyCartMenuButton = document.getElementById('empty-cart-menu-button');
            if (emptyCartMenuButton) emptyCartMenuButton.classList.remove('hidden');
            
            // Удаляем контейнер с информацией об условиях реализации продуктов когда корзина пуста
            renderAvailabilityInfo(cartItems);
            return;
        } else {
            // Показываем cart-summary-row когда в корзине есть товары
            const cartSummaryRow = document.querySelector('.cart-summary-row');
            if (cartSummaryRow) cartSummaryRow.classList.remove('hidden');
            
            const cartActionsBottom = document.querySelector('.cart-actions-bottom');
            if (cartActionsBottom) cartActionsBottom.classList.remove('hidden');
            if (continueShoppingButton) continueShoppingButton.classList.remove('hidden');

            // Скрываем кнопку "Наше меню" когда в корзине есть товары
            const emptyCartMenuButton = document.getElementById('empty-cart-menu-button');
            if (emptyCartMenuButton) emptyCartMenuButton.classList.add('hidden');
        }

        cartItems.forEach(item => {
            const itemTotal = item.price * item.quantity;
            total += itemTotal;

            // Check if product is still available
            const isAvailable = isProductAvailable(item.id);

            // Find the category for this product to pass to showProductScreen
            let productCategory = null;
            for (const catKey in productsData) {
                if (Array.isArray(productsData[catKey]) && !catKey.endsWith('_info') && productsData[catKey].find(p => p.id === item.id)) {
                    productCategory = catKey;
                    break;
                }
            }

            const cartItemElement = document.createElement('div');
            cartItemElement.className = `cart-item ${!isAvailable ? 'disabled-product' : ''}`;
            cartItemElement.dataset.productId = item.id;

            cartItemElement.innerHTML = `
                <div class="cart-item-image-container" 
                     style="cursor: ${isAvailable ? 'pointer' : 'default'};" 
                     data-product-id="${item.id}" 
                     data-category="${productCategory || ''}">
                    <img src="${item.image || DEFAULT_IMAGE_PATH}" 
                         alt="${item.pagetitle}" class="cart-item-image"
                         onerror="this.onerror=null;this.src='${DEFAULT_IMAGE_PATH}';">
                    ${!isAvailable ? '<div class="unavailable-label">Недоступен</div>' : ''}
                </div>
                <div class="cart-item-details">
                    <h4 class="cart-item-name" 
                        style="cursor: ${isAvailable ? 'pointer' : 'default'};" 
                        data-product-id="${item.id}" 
                        data-category="${productCategory || ''}">${item.pagetitle}</h4>
                    <p class="cart-item-price">
                        <span class="price-per-unit">${item.price} р. за шт.</span>
                        <span class="cart-item-total">${itemTotal.toFixed(2)} р.</span>
                    </p>
                    <div class="cart-item-controls">
                        <div class="input-group input-group-sm d-flex align-items-center justify-content-center justify-content-md-start">
                            <div class="changer count_minus cur-p pos-r w-200 w-xs-300 h-200 h-xs-300 br-50p d-flex align-items-center justify-content-center decrease-cart-quantity" 
                                 data-product-id="${item.id}" 
                                 style="background-color: #d7d7d7; ${!isAvailable ? 'opacity: 0.5; pointer-events: none;' : ''}">
                                <img src="/bot-app/images/minus.svg" alt="-" class="quantity-icon">
                            </div>
                            <input type="number" name="count" value="${item.quantity}" min="1" readonly="" 
                                   class="count mssaleprice-count cur-p form-control ptb-25 fz-175 mlr-50 text-center mx-w-300 cart-item-quantity" 
                                   style="border: none !important; background-color:transparent !important; ${!isAvailable ? 'opacity: 0.5;' : ''}">
                            <div class="changer count_plus cur-p pos-r w-200 w-xs-300 h-200 h-xs-300 br-50p d-flex align-items-center justify-content-center increase-cart-quantity" 
                                 data-product-id="${item.id}" 
                                 style="background-color: #d7d7d7; ${!isAvailable ? 'opacity: 0.5; pointer-events: none;' : ''}">
                                <img src="/bot-app/images/plus.svg" alt="+" class="quantity-icon">
                            </div>
                        </div>
                        <button class="btn--noborder bgc-t fc-1 h-fc h-fc-acc-1 pr-0 remove-btn" data-product-id="${item.id}" type="button">
                            <svg class="svg svg-as_close fz-125">
                                <use xlink:href="#as_close"></use>
                            </svg>
                        </button>
                    </div>
                </div>
            `;
            
            // Добавляем обработчики событий для кликов на продукты из корзины
            if (isAvailable) {
                const imageContainer = cartItemElement.querySelector('.cart-item-image-container');
                const productName = cartItemElement.querySelector('.cart-item-name');
                
                if (imageContainer) {
                    imageContainer.addEventListener('click', async () => {
                        await showProductScreenFromCart(item.id, productCategory);
                    });
                }
                
                if (productName) {
                    productName.addEventListener('click', async () => {
                        await showProductScreenFromCart(item.id, productCategory);
                    });
                }
            }
            
            if (cartItemsList) cartItemsList.appendChild(cartItemElement);
        });

        if (cartTotalElement) cartTotalElement.textContent = `Общая сумма: ${total.toFixed(2)} р.`;

        const disabledProducts = getDisabledProducts(cartItems);
        
        // Добавляем контейнер с информацией об условиях реализации продуктов
        renderAvailabilityInfo(cartItems);
        
        // Render error message AFTER availability info
        renderDisabledProductsError(disabledProducts);
        updateCheckoutButtonState(disabledProducts);

        // Добавляем обработчики для кнопок в корзине
        if (cartItemsList) {
            cartItemsList.querySelectorAll('.increase-cart-quantity').forEach(button => {
                button.addEventListener('click', (e) => {
                    e.preventDefault();
                    updateProductQuantity(e.currentTarget.dataset.productId, 1);
                });
            });
            cartItemsList.querySelectorAll('.decrease-cart-quantity').forEach(button => {
                button.addEventListener('click', (e) => {
                    e.preventDefault();
                    updateProductQuantity(e.currentTarget.dataset.productId, -1);
                });
            });
            cartItemsList.querySelectorAll('.remove-btn').forEach(button => {
                button.addEventListener('click', (e) => {
                    e.preventDefault();
                    const productId = e.currentTarget.dataset.productId;
                    delete cart[productId];
                    cartStorage.save(cart);
                    renderCart();
                    updateMainButtonCartInfo();
                });
            });
        }
        const clearCartButton = document.getElementById('clear-cart-button');
        if (clearCartButton) {
            clearCartButton.addEventListener('click', clearCart);
        } else {
            logError('DOM_ELEMENT', null, 'clear-cart-button element not found');
        }

        const checkoutButton = document.getElementById('checkout-button');
        if (checkoutButton) {
            checkoutButton.addEventListener('click', () => {
                if (Object.keys(cart).length === 0) {
                                    logWarning('CART_CHECKOUT', 'Cart is empty. Add items to checkout.');
                    return;
                }
                displayView('checkout');
            });
        } else {
            logError('DOM_ELEMENT', null, 'checkout-button element not found');
        }
    }

    function getProductById(productId) {
        if (!productsData) return null;
        
        // Поиск продукта во всех категориях
        for (const category of Object.values(productsData)) {
            if (Array.isArray(category)) {
                const product = category.find(p => p.id === productId);
                if (product) return product;
            }
        }
        return null;
    }

    // NEW: Function to check if a product is still available in the catalog
    function isProductAvailable(productId) {
        // If productsData is not valid (API failed), consider all products as unavailable
        if (!productsDataValid) {
            return false;
        }
        
        // If productsData is empty or null, consider all products as unavailable
        if (!productsData || Object.keys(productsData).length === 0) {
            return false;
        }
        
        const product = getProductById(productId);
        return product !== null;
    }

    function getDisabledProducts(cartItems) {
        return cartItems.filter(item => !isProductAvailable(item.id));
    }

    function renderDisabledProductsError(disabledProducts) {
        
        // Remove existing error message if it exists
        const existingError = document.getElementById('disabled-products-error');
        if (existingError) {
            existingError.remove();
        }

        if (disabledProducts.length === 0) {
            return;
        }

        const errorContainer = document.createElement('div');
        errorContainer.id = 'disabled-products-error';
        errorContainer.className = 'disabled-products-error';
        errorContainer.innerHTML = `
            <div class="alert alert-danger d-flex align-items-center" role="alert">
                <svg class="bi flex-shrink-0 me-2" width="24" height="24" role="img" aria-label="Danger:">
                    <use xlink:href="#exclamation-triangle-fill"/>
                </svg>
                <div>
                    Удалите недоступные товары из корзины
                </div>
            </div>
        `;

        // Insert error message between availability-info-container and cart-actions-bottom
        const availabilityInfoContainer = document.getElementById('availability-info-container');
        const cartActionsBottom = document.querySelector('.cart-actions-bottom');
        
        // Availability info container and cart actions bottom
        
        if (availabilityInfoContainer && cartActionsBottom) {
            // Insert AFTER availability info (below it) and BEFORE cart actions
            availabilityInfoContainer.after(errorContainer);
            // Error message inserted after availability info
        } else if (cartActionsBottom) {
            // Fallback: insert above cart actions if availability info doesn't exist
            cartActionsBottom.parentNode.insertBefore(errorContainer, cartActionsBottom);
            // Error message inserted above cart actions (fallback)
        } else {
            logError('DOM_ELEMENT', null, 'Could not find cart-actions-bottom element');
        }
    }

    // NEW: Function to update checkout button state
    function updateCheckoutButtonState(disabledProducts) {
        const checkoutButton = document.getElementById('checkout-button');
        if (checkoutButton) {
            if (disabledProducts.length > 0) {
                checkoutButton.disabled = true;
                checkoutButton.classList.add('disabled');
            } else {
                checkoutButton.disabled = false;
                checkoutButton.classList.remove('disabled');
            }
        }
    }

    function renderAvailabilityInfo(cartItems) {
        const productsWithAvailability = cartItems.filter(item => {
            const product = getProductById(item.id);
            return product && product.product_days_order && product.product_days_order !== 'N/A' && product.product_days_order.trim() !== '';
        });

        const existingContainer = document.getElementById('availability-info-container');

        if (productsWithAvailability.length === 0) {
            if (existingContainer) {
                existingContainer.remove();
            }
            return;
        }

        let productsListHTML = '';
        productsWithAvailability.forEach(item => {
            const product = getProductById(item.id);
            if (product && product.product_days_order) {
                productsListHTML += `<li><strong>${product.pagetitle}:</strong> ${product.product_days_order}</li>`;
            }
        });

        const newHTML = `
            <div class="availability-info-content">
                <p class="availability-info-title">Обратите внимание, что некоторые из продуктов имеют особые условия реализации:</p>
                <ul class="availability-info-list">
                    ${productsListHTML}
                </ul>
            </div>
        `;

        if (existingContainer && existingContainer.innerHTML === newHTML) {
            return;
        }

        if (!existingContainer) {
            const container = document.createElement('div');
            container.id = 'availability-info-container';
            container.className = 'availability-info-container';
            container.innerHTML = newHTML;

            const cartActionsBottom = document.querySelector('.cart-actions-bottom');
            if (cartActionsBottom) {
                cartActionsBottom.parentNode.insertBefore(container, cartActionsBottom);
            }
        } else {
            existingContainer.innerHTML = newHTML;
        }
    }

    function clearCart() {
        cart = {};
        // Clear cart from localStorage using the new storage bucket
        cartStorage.clear();
        
        // The cart will be recreated with fresh metadata when items are added
        
        renderCart();
        updateMainButtonCartInfo();
        
        // 🔄 Refresh product grid and product screen to update availability
        const currentView = getCurrentView();
        if (currentView === 'products') {
            const currentCategory = localStorage.getItem('lastProductCategory');
            if (currentCategory) {
                // Refreshing product grid after cart clear
                loadProducts(currentCategory);
            }
        }
        
    }


    function renderCheckoutSummary() {
        let total = 0;

        Object.values(cart).forEach(item => {
            const itemTotal = item.price * item.quantity;
            total += itemTotal;

            // No per-item list in checkout summary; UI shows only total and form
        });

        if (checkoutTotalElement) checkoutTotalElement.textContent = `${total.toFixed(2)} р.`;

        const selectedDeliveryMethod = document.querySelector('input[name="deliveryMethod"]:checked')?.value;
        toggleDeliveryFields(selectedDeliveryMethod);
        
        // Update button state and minimum order message when total changes
        updateSubmitButtonState();
        updateMinimumOrderMessage();

        const backFromCheckoutToCartButton = document.getElementById('back-from-checkout-to-cart');
        if (backFromCheckoutToCartButton) {
            backFromCheckoutToCartButton.addEventListener('click', (event) => {
                event.preventDefault();
                // Clear all errors before navigating back
                clearAllErrors();
                // Force scroll to top immediately
                window.scrollTo(0, 0);
                document.body.scrollTop = 0;
                document.documentElement.scrollTop = 0;
                displayView('cart');
            });
        } else {
            logError('DOM_ELEMENT', null, 'back-from-checkout-to-cart element not found');
        }

        // Form initialization
        
        if (checkoutForm) {
            // Adding submit event listener to checkoutForm
            checkoutForm.addEventListener('submit', (event) => {
                event.preventDefault();
                
                // Place order button clicked

                // Use unified form data collection
                const orderDetails = collectFormData();
                // Collected form data
                
                // Keep pickup address ID as-is for backend processing
                // The backend _get_pickup_details function expects the numeric ID
                // No conversion needed here - backend will handle the mapping

                const validationResult = validateOrderForm(orderDetails);
                const { isValid, errors: errorMessages, errorFields } = validationResult;

                // Validation is already complete from validateOrderForm()
                // Just handle the validation result
                if (!isValid) {
                    // Form validation failed
                    // Show errors and focus on first error field
                    showValidationErrors(errorFields, errorMessages);
                    return;
                }

                // Check minimum order amount (70.00) only for courier delivery
                let totalAmount;
                try {
                    totalAmount = parseFloat(checkoutTotalElement.textContent.replace(' р.', ''));
                    if (isNaN(totalAmount)) {
                        // Fallback: calculate from cart items
                        totalAmount = Object.values(cart).reduce((sum, item) => sum + (item.price * item.quantity), 0);
                        // Using fallback total amount calculation
                    }
                } catch (error) {
                    // Fallback: calculate from cart items
                    totalAmount = Object.values(cart).reduce((sum, item) => sum + (item.price * item.quantity), 0);
                    // Using fallback total amount calculation due to error
                }
                
                const courierRadio = document.getElementById('delivery-courier-radio');
                const isCourierSelected = courierRadio && courierRadio.checked;
                
                if (isCourierSelected && totalAmount < 70.00) {
                    logError('ORDER_VALIDATION', null, 'Minimum order amount not met for courier delivery');
                    return;
                }

                // Get selected payment method
                let selectedPaymentMethod = '';
                if (orderDetails.deliveryMethod === 'courier') {
                    selectedPaymentMethod = orderDetails.paymentMethod || '';
                } else if (orderDetails.deliveryMethod === 'pickup') {
                    selectedPaymentMethod = orderDetails.paymentMethodPickup || '';
                }




                
                const orderPayload = {
                    action: 'checkout_order',
                    order_details: {
                        lastName: orderDetails.lastName,
                        firstName: orderDetails.firstName,
                        middleName: orderDetails.middleName,
                        phone: orderDetails.phoneNumber,
                        email: orderDetails.email,
                        deliveryDate: orderDetails.deliveryDate,
                        deliveryMethod: orderDetails.deliveryMethod,
                        city: orderDetails.city || '',
                        addressLine: orderDetails.addressLine || '',
                        comment: orderDetails.commentDelivery || '',
                        pickupAddress: orderDetails.pickupAddress || '',
                        commentPickup: orderDetails.commentPickup || '',
                        paymentMethod: selectedPaymentMethod
                    },
                    cart_items: Object.values(cart).map(item => ({
                        id: item.id,
                        name: item.pagetitle,
                        quantity: item.quantity,
                        price: item.price
                    })),
                    total_amount: totalAmount
                };

                let cartBackup = null;
                try {
                    // Сохраняем данные покупателя только если пользователь согласен
                    const saveDataCheckbox = document.getElementById('save-customer-data');
                    if (saveDataCheckbox && saveDataCheckbox.checked) {
                        const customerData = extractCustomerDataFromForm();
                        customerDataStorage.save(customerData);
                        console.log('💾 Customer data saved (user consented)');
                    } else {
                        customerDataStorage.clear();
                        console.log('🗑️ Customer data cleared (user declined)');
                    }

                    // Clear cart BEFORE sending data
                    // Save backup in case of error
                    cartBackup = { ...cart };

                    // Clear cart immediately
                    clearCart();

                    // Send order
                    Telegram.WebApp.sendData(JSON.stringify(orderPayload));
                    markOrderSubmitted();

                    // Give webview chance to deliver event:
                    setTimeout(() => {
                        // Close WebApp after delay to ensure data is sent
                        setTimeout(() => {
                            try {
                                if (Telegram.WebApp.close) {
                                    Telegram.WebApp.close();
                                    // WebApp closed after successful order completion
                                }
                            } catch (closeError) {
                                logWarning('TELEGRAM_WEBAPP', 'Could not close WebApp automatically');
                            } finally {
                                // Очищаем флаг при закрытии
                                sessionStorage.removeItem('order_submitted');
                            }
                        }, 2000);
                    }, 300); // 300ms задержка для мобильных WebView
                    
                } catch (error) {
                    logError('ORDER_SUBMIT', error, 'Ошибка при отправке заказа');
                    
                    // Restore cart on error
                    if (cartBackup && Object.keys(cartBackup).length > 0) {
                        cart = cartBackup;
                        cartStorage.save(cart);
                        renderCart();
                        updateMainButtonCartInfo();
                        // Корзина восстановлена после ошибки отправки заказа
                    }
                    
                    // Show error in console only - no popups
                }
            });
        } else {
            logError('DOM_ELEMENT', null, 'checkout-form element not found');
        }
        
        // Submit button is handled by the form's submit event listener
        // No need for separate click handler to avoid double execution
        const submitButton = document.querySelector('.submit-order-button');
        if (submitButton) {
            // Submit button found, form submission handled by form submit event
        } else {
            logError('DOM_ELEMENT', null, 'Submit button not found');
        }
        
        // Add event listener for privacy consent checkbox to clear error message
        const privacyConsentCheckbox = document.getElementById('privacy-consent');
        if (privacyConsentCheckbox) {
            privacyConsentCheckbox.addEventListener('change', function() {
                if (this.checked) {
                    // Clear error message when checkbox is checked
                    const errorMessage = document.getElementById('privacyConsent-error');
                    if (errorMessage) {
                        errorMessage.classList.remove('show');
                        errorMessage.style.display = 'none';
                    }
                    // Clear error styling from container
                    const container = document.getElementById('privacy-consent-container');
                    if (container) {
                        container.classList.remove('error');
                    }
                }
            });
        }
    }

    function toggleDeliveryFields(method) {
        if (courierDeliveryFields && pickupAddresses) {
            if (method === 'courier') {
                courierDeliveryFields.classList.remove('hidden');
                pickupAddresses.classList.add('hidden');
                document.getElementById('last-name').required = true;
                document.getElementById('first-name').required = true;
                document.getElementById('middle-name').required = true;
                document.getElementById('phone-number').required = true;
                document.getElementById('email').required = true;
                document.getElementById('delivery-date').required = true;
                document.getElementById('city').required = true;
                document.getElementById('address-line').required = true;
                document.querySelectorAll('input[name="pickupAddress"]').forEach(input => input.required = false);

                // Очищаем поля самовывоза при переключении на доставку курьером
                document.querySelectorAll('input[name="pickupAddress"]').forEach(input => input.checked = false);
                document.getElementById('comment-pickup').value = '';
                
                // Show courier payment container, hide pickup addresses
                const courierPaymentContainer = document.getElementById('courier-payment');
                if (courierPaymentContainer) courierPaymentContainer.classList.remove('hidden');
            } else if (method === 'pickup') {
                courierDeliveryFields.classList.add('hidden');
                pickupAddresses.classList.remove('hidden');
                document.getElementById('last-name').required = true;
                document.getElementById('first-name').required = true;
                document.getElementById('middle-name').required = true;
                document.getElementById('phone-number').required = true;
                document.getElementById('email').required = true;
                document.getElementById('delivery-date').required = true;
                document.getElementById('city').required = false;
                document.getElementById('address-line').required = false;
                document.querySelectorAll('input[name="pickupAddress"]').forEach(input => input.required = true);

                document.getElementById('city').value = '';
                document.getElementById('address-line').value = '';
                document.getElementById('comment-delivery').value = '';

                const courierPaymentContainer = document.getElementById('courier-payment');
                if (courierPaymentContainer) courierPaymentContainer.classList.add('hidden');
            } else {
                courierDeliveryFields.classList.add('hidden');
                pickupAddresses.classList.add('hidden');
                document.getElementById('last-name').required = false;
                document.getElementById('first-name').required = false;
                document.getElementById('middle-name').required = false;
                document.getElementById('phone-number').required = false;
                document.getElementById('email').required = false;
                document.getElementById('delivery-date').required = false;
                document.getElementById('city').required = false;
                document.getElementById('address-line').required = false;
                document.querySelectorAll('input[name="pickupAddress"]').forEach(input => input.required = false);
                
                const courierPaymentContainer = document.getElementById('courier-payment');
                if (courierPaymentContainer) courierPaymentContainer.classList.add('hidden');
            }
        }

        if (courierInfoText && pickupInfoText) {
            if (method === 'courier') {
                courierInfoText.classList.remove('hidden');
                pickupInfoText.classList.add('hidden');
            } else if (method === 'pickup') {
                courierInfoText.classList.add('hidden');
                pickupInfoText.classList.remove('hidden');
            } else {
                courierInfoText.classList.add('hidden');
                pickupInfoText.classList.add('hidden');
            }
        }
    }

    if (deliveryMethodRadios.length > 0) {
        deliveryMethodRadios.forEach(radio => {
            radio.addEventListener('change', (event) => {
                // Remove selected class from all delivery method items
                document.querySelectorAll('.delivery-method-item').forEach(item => {
                    item.classList.remove('selected');
                });
                
                // Add selected class to the current delivery method item
                const currentItem = event.target.closest('.delivery-method-item');
                if (currentItem) {
                    currentItem.classList.add('selected');
                }
                
                toggleDeliveryFields(event.target.value);
                updateSubmitButtonState();
                updateMinimumOrderMessage();
            });
        });
        const initialSelectedMethod = document.querySelector('input[name="deliveryMethod"]:checked')?.value;
        toggleDeliveryFields(initialSelectedMethod);
        updateSubmitButtonState();
        updateMinimumOrderMessage();
        
        // Set initial selected state for delivery method
        const initialSelectedRadio = document.querySelector('input[name="deliveryMethod"]:checked');
        if (initialSelectedRadio) {
            const initialItem = initialSelectedRadio.closest('.delivery-method-item');
            if (initialItem) {
                initialItem.classList.add('selected');
            }
        }
    } else {
        logWarning('DOM_ELEMENT', 'Кнопки выбора способа доставки не найдены.');
    }

    // Add pickup address selection functionality
    const pickupAddressRadios = document.querySelectorAll('input[name="pickupAddress"]');
    if (pickupAddressRadios.length > 0) {
        pickupAddressRadios.forEach(radio => {
            radio.addEventListener('change', (event) => {
                // Remove selected class from all items
                document.querySelectorAll('.pickup-address-item').forEach(item => {
                    item.classList.remove('selected');
                });
                
                // Add selected class to the current item
                const currentItem = event.target.closest('.pickup-address-item');
                if (currentItem) {
                    currentItem.classList.add('selected');
                }
                
                // Hide all pickup detail blocks
                document.querySelectorAll('.pickup-details').forEach(block => {
                    block.style.display = 'none';
                });
                
                // Show the selected pickup detail block
                const selectedValue = event.target.value;
                const detailBlock = document.getElementById(`pickup-block_${selectedValue}`);
                if (detailBlock) {
                    detailBlock.style.display = 'block';
                }
            });
        });
        
            // Add click handlers for the entire pickup address item
    const pickupAddressItems = document.querySelectorAll('.pickup-address-item');
    pickupAddressItems.forEach(item => {
        item.addEventListener('click', (event) => {
            const radio = item.querySelector('input[type="radio"]');
            if (radio && !event.target.matches('input[type="radio"]')) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change'));
            }
        });
    });
    
    // Add click handlers for delivery method items
    const deliveryMethodItems = document.querySelectorAll('.delivery-method-item');
    deliveryMethodItems.forEach(item => {
        item.addEventListener('click', (event) => {
            const radio = item.querySelector('input[type="radio"]');
            if (radio && !event.target.matches('input[type="radio"]')) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change'));
            }
        });
    });
    
    // Add payment method functionality
    const paymentMethodRadios = document.querySelectorAll('input[name="paymentMethod"]');
    if (paymentMethodRadios.length > 0) {
        paymentMethodRadios.forEach(radio => {
            radio.addEventListener('change', (event) => {
                // Remove selected class from all payment method items
                document.querySelectorAll('.payment-method-item').forEach(item => {
                    item.classList.remove('selected');
                });
                
                // Add selected class to the current payment method item
                const currentItem = event.target.closest('.payment-method-item');
                if (currentItem) {
                    currentItem.classList.add('selected');
                }
                
                // Clear payment method error when user makes a selection
                clearFieldError('paymentMethod');
            });
        });
        
        // No initial selection for courier delivery payment methods
        // They will be selected by user choice
    }
    
    // Add click handlers for payment method items
    const paymentMethodItems = document.querySelectorAll('.payment-method-item');
    paymentMethodItems.forEach(item => {
        item.addEventListener('click', (event) => {
            const radio = item.querySelector('input[type="radio"]');
            if (radio && !event.target.matches('input[type="radio"]')) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change'));
            }
        });
    });
    
        // Add click handlers for payment method headers specifically
    const paymentMethodHeaders = document.querySelectorAll('.payment-method-header');
    paymentMethodHeaders.forEach(header => {
        header.addEventListener('click', (event) => {
            const radio = header.querySelector('input[type="radio"]');
            if (radio && !event.target.matches('input[type="radio"]')) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change'));
            }
        });
    });
    
    // Add error clearing event listeners to all form fields
    addErrorClearingListeners();
}

// Function to add error clearing event listeners to form fields
function addErrorClearingListeners() {
    // Text input fields
    const textInputs = ['last-name', 'first-name', 'middle-name', 'phone-number', 'email', 'address-line'];
    textInputs.forEach(inputId => {
        const input = document.getElementById(inputId);
        if (input) {
            input.addEventListener('input', () => clearFieldError(inputId));
            input.addEventListener('focus', () => clearFieldError(inputId));
        }
    });
    
    // Textarea fields
    const textareaInputs = ['comment-delivery', 'comment-pickup'];
    textareaInputs.forEach(inputId => {
        const input = document.getElementById(inputId);
        if (input) {
            input.addEventListener('input', () => clearFieldError(inputId));
            input.addEventListener('focus', () => clearFieldError(inputId));
        }
    });
    
    // Select fields
    const selectInputs = ['city'];
    selectInputs.forEach(inputId => {
        const input = document.getElementById(inputId);
        if (input) {
            input.addEventListener('change', () => clearFieldError(inputId));
            input.addEventListener('focus', () => clearFieldError(inputId));
        }
    });
    
    // Date field
    const dateInput = document.getElementById('delivery-date');
    if (dateInput) {
        dateInput.addEventListener('focus', () => clearFieldError('deliveryDate'));
        // Also clear error when date is selected via calendar
        dateInput.addEventListener('change', () => {
            clearFieldError('deliveryDate');
            const value = dateInput.value || '';
            const re = /^(\d{2})\.(\d{2})\.(\d{4})$/;
            const match = value.trim().match(re);
            if (!match) {
                try { dateInput.dataset.valid = 'false'; } catch (e) {}
            }
        });
    }
    
    // Delivery method radios
    const deliveryRadios = document.querySelectorAll('input[name="deliveryMethod"]');
    deliveryRadios.forEach(radio => {
        radio.addEventListener('change', () => {
            clearFieldError('deliveryMethod');
            updateSubmitButtonState();
            updateMinimumOrderMessage();
        });
    });
    
    // Pickup address radios
    const pickupRadios = document.querySelectorAll('input[name="pickupAddress"]');
    pickupRadios.forEach(radio => {
        radio.addEventListener('change', () => clearFieldError('pickupAddress'));
    });
    
    // Payment method radios for pickup
    const pickupPaymentRadios = document.querySelectorAll('input[name="paymentMethodPickup"]');
    pickupPaymentRadios.forEach(radio => {
        radio.addEventListener('change', () => clearFieldError('paymentMethodPickup'));
    });
    
    // Payment method radios for courier delivery
    const courierPaymentRadios = document.querySelectorAll('input[name="paymentMethod"]');
    courierPaymentRadios.forEach(radio => {
        radio.addEventListener('change', () => clearFieldError('paymentMethod'));
    });
}



    function updateMainButtonCartInfo() {
        const currentView = getCurrentView();
        
        // Update page title
        updatePageTitle();
        
        // Hide the main button if we're on cart or checkout screens
        if (currentView === 'cart' || currentView === 'checkout') {
            Telegram.WebApp.MainButton.hide();
            return;
        }
        
        const totalItems = Object.values(cart).reduce((sum, item) => sum + item.quantity, 0);
        const totalPrice = Object.values(cart).reduce((sum, item) => sum + (item.price * item.quantity), 0);

        if (totalItems > 0) {
            const buttonText = `Корзина (${totalItems}) - ${totalPrice.toFixed(2)} р.`;
            
            try {
                setMainButtonTextReliable(buttonText);
            } catch (e) {
            }
        } else {
            // Web-кнопка больше не используется
            
            Telegram.WebApp.MainButton.hide();
        }
    }

    window.updateSubmitButtonState = updateSubmitButtonState;
    window.updateMinimumOrderMessage = updateMinimumOrderMessage;

    function updateSubmitButtonState() {
        const submitButton = document.querySelector('.submit-order-button');
        const checkoutTotalElement = document.getElementById('cart-total');
        if (submitButton && checkoutTotalElement) {
            const totalAmount = parseFloat(checkoutTotalElement.textContent.replace(' р.', ''));
            const courierRadio = document.getElementById('delivery-courier-radio');
            const pickupRadio = document.getElementById('delivery-pickup-radio');
            
            // Check if courier delivery is selected
            const isCourierSelected = courierRadio && courierRadio.checked;
            
            // Disable button only if courier is selected AND total is less than 70.00
            if (isCourierSelected && totalAmount < 70.00) {
                submitButton.disabled = true;
                submitButton.title = 'Минимальная сумма заказа для доставки курьером составляет 70.00 р.';
            } else {
                submitButton.disabled = false;
                submitButton.title = '';
            }
        }
    }

    function updateMinimumOrderMessage() {
        const checkoutTotalElement = document.getElementById('cart-total');
        const courierRadio = document.getElementById('delivery-courier-radio');
        const messageElement = document.getElementById('minimum-order-message');
        
        // updateMinimumOrderMessage called
        
        if (checkoutTotalElement && courierRadio && messageElement) {
            const totalAmount = parseFloat(checkoutTotalElement.textContent.replace(' р.', ''));
            const isCourierSelected = courierRadio.checked;
            
            // Minimum order check
            
            if (isCourierSelected && totalAmount < 70.00) {
                // Show message with smooth transition
                // Showing minimum order message
                messageElement.style.display = 'block';
                messageElement.classList.add('show');
            } else {
                // Hide message with smooth transition
                // Hiding minimum order message
                messageElement.classList.remove('show');
                // Hide after transition completes
                setTimeout(() => {
                    if (!messageElement.classList.contains('show')) {
                        messageElement.style.display = 'none';
                    }
                }, 200);
            }
        } else {
            logWarning('MIN_ORDER', `Missing elements: checkoutTotalElement=${!!checkoutTotalElement}, courierRadio=${!!courierRadio}, messageElement=${!!messageElement}`);
        }
    }

    function setupDateInput() {
        // Keep this function for compatibility with existing calls.
        return;
    }

    const initialCategory = getUrlParameter('category');
    const initialView = getUrlParameter('view');

    // Show loading overlay first - critical for preventing FOUC (Flash of Unstyled Content)
    const loadingOverlay = document.getElementById('loading-overlay');
    if (loadingOverlay) {
        loadingOverlay.classList.remove('hidden');
        loadingOverlay.style.display = 'flex'; // Force display
    }

    // Hide all content initially - CSS will handle this, but ensure it's hidden
    if (mainPageContainer) {
        mainPageContainer.classList.add('hidden');
    }
    if (welcomeContainer) {
        welcomeContainer.classList.add('hidden');
    }

    // Hide Telegram Web App buttons during loading
    if (Telegram.WebApp.MainButton) {
        Telegram.WebApp.MainButton.hide();
    }
    if (Telegram.WebApp.BackButton) {
        Telegram.WebApp.BackButton.hide();
    }

    // Single function to hide loading screen when ready
    async function hideLoadingScreenWhenReady() {
        if (imagesLoaded && dataLoaded && !isInitialViewProceeded) {
            await proceedToInitialView();
        }
    }

    // Helper to proceed to initial view and hide loading overlay
    async function proceedToInitialView() {
        if (isInitialViewProceeded) {
            return;
        }
        isInitialViewProceeded = true;
        
        
        // Hide loading overlay (loaded class already added in checkAllImagesLoaded)
        if (loadingOverlay) {
            loadingOverlay.classList.add('hidden');
        }
        
        // Show appropriate view AFTER data is loaded
        if (initialView === 'checkout') {
            await displayView('checkout');
        } else if (initialView === 'cart' || initialCategory === 'cart') {
            await displayView('cart');
        } else if (initialView === 'categories') {
            await displayView('categories');
        } else if (initialCategory) {
            await displayView('products', initialCategory);
        } else {
            await displayView('welcome');
        }
        markTelegramReady();
    }

    // Wait for all critical images to load (background + welcome logo)
    const backgroundImg = new Image();
    const welcomeLogoImg = new Image();
    
    let backgroundLoaded = false;
    let welcomeLogoLoaded = false;
    
    const checkAllImagesLoaded = async () => {
        if (backgroundLoaded && welcomeLogoLoaded) {
            // Add loaded class to body to show background
            document.body.classList.add('loaded');
            // Mark images as loaded and check if we can hide loading screen
            imagesLoaded = true;
            await hideLoadingScreenWhenReady();
        }
    };
    
    // Load background image
    backgroundImg.src = HERO_BACKGROUND_IMAGE;
    backgroundImg.onload = () => {
        backgroundLoaded = true;
        checkAllImagesLoaded();
    };
    backgroundImg.onerror = () => {
        backgroundLoaded = true; // Continue anyway
        checkAllImagesLoaded();
    };
    
    // Load welcome logo
    welcomeLogoImg.src = WELCOME_LOGO_IMAGE;
    welcomeLogoImg.onload = () => {
        welcomeLogoLoaded = true;
        checkAllImagesLoaded();
    };
    welcomeLogoImg.onerror = () => {
        welcomeLogoLoaded = true; // Continue anyway
        checkAllImagesLoaded();
    };
    
    // Safety timeout in case images never load
    const loadingSafetyTimeout = setTimeout(async () => {
        // Force both flags to true to ensure loading screen is hidden
        imagesLoaded = true;
        dataLoaded = true;
        await hideLoadingScreenWhenReady();
    }, 3000); // Reduced timeout to 3 seconds

    if (Telegram.WebApp.MainButton) {
        Telegram.WebApp.MainButton.onClick(() => {
            displayView('cart');
        });
        // Don't show the button during loading - it will be shown when appropriate views are displayed
    }

    if (continueShoppingButton) {
        continueShoppingButton.addEventListener('click', () => {
            displayView('categories');
        });
    } else {
            logError('DOM_ELEMENT', null, 'continue-shopping-button element not found');
    }

    if (startShoppingButton) {
        startShoppingButton.addEventListener('click', () => {
            
            // Redirect to bot chat immediately
            try {
                Telegram.WebApp.openTelegramLink('https://t.me/drazhin_bot');
            } catch (redirectError) {
                logWarning('TELEGRAM_REDIRECT', 'Could not redirect to bot chat', redirectError);
                // Fallback: try to open in new window/tab
                window.open('https://t.me/drazhin_bot', '_blank');
            }
            
            // Close the WebApp after half a second delay
            setTimeout(() => {
                try {
                    if (Telegram.WebApp.close) {
                        Telegram.WebApp.close();
                    }
                } catch (closeError) {
                    logWarning('TELEGRAM_WEBAPP', 'Could not close WebApp automatically', closeError);
                }
            }, 500); // 500ms = half a second
        });
    } else {
        logError('DOM_ELEMENT', null, 'start-shopping-button element not found');
    }

    // Инициализация кнопки "Наше меню" для пустой корзины
    const emptyCartMenuButton = document.getElementById('empty-cart-menu-button');
    if (emptyCartMenuButton) {
        emptyCartMenuButton.addEventListener('click', () => {
            displayView('categories');
        });
    } else {
        logError('DOM_ELEMENT', null, 'empty-cart-menu-button element not found');
    }

    // Cart rendering is now initialized earlier after products data is loaded

    // Функция для показа экрана с информацией о продукте из корзины
    async function showProductScreenFromCart(productId, categoryKey) {
        // Сохраняем источник навигации
        navigationSource = 'cart';
        await showProductScreen(productId, categoryKey);
    }

    // Функция для показа экрана с информацией о продукте из категории
    async function showProductScreenFromCategory(productId, categoryKey) {
        // Сохраняем источник навигации
        navigationSource = 'categories';
        await showProductScreen(productId, categoryKey);
    }

    // Функция для показа экрана с информацией о продукте
    async function showProductScreen(productId, categoryKey) {
        let product = null;

        // Ищем продукт во всех категориях
        for (const catKey in productsData) {
            product = productsData[catKey].find(p => p.id === productId);
            if (product) break;
        }

        if (!product) {
            logError('CART_PRODUCT', null, `Продукт не найден: ${productId}`);
            return;
        }

        // Сохраняем текущую категорию для возврата
        currentProductCategory = categoryKey;

        const screenBody = document.getElementById('product-screen-body');
        if (!screenBody) {
            logError('DOM_ELEMENT', null, 'product-screen-body element not found');
            return;
        }

        // Формируем HTML для экрана продукта
        let screenHTML = `
            <div class="product-screen-image-container">
                ${product.images && Array.isArray(product.images) && product.images.length > 1 ? `
                    <div class="swiper product-screen-swiper" id="product-swiper-${product.id}">
                        <div class="swiper-wrapper">
                            ${product.images.map((img, index) => `
                                <div class="swiper-slide">
                                    <img src="${img}" 
                                         alt="${product.pagetitle}" 
                                         onerror="this.onerror=null;this.src='${DEFAULT_DARK_IMAGE_PATH}';">
                                </div>
                            `).join('')}
                        </div>
                    </div>
                ` : `
                    <div class="product-screen-single-image">
                        <img src="${(product.images && product.images[0]) || product.image || '${DEFAULT_DARK_IMAGE_PATH}'}" 
                             alt="${product.pagetitle}" 
                             class="product-screen-image"
                             onerror="this.onerror=null;this.src='${DEFAULT_DARK_IMAGE_PATH}';">
                    </div>
                `}
            </div>

            <div class="product-screen-name">${product.pagetitle}</div>
            <div class="product-screen-price">${parseFloat(product.price).toFixed(2)} р.</div>
            
            <!-- Кнопки управления количеством -->
            <div class="input-group input-group-sm d-flex align-items-center justify-content-center justify-content-md-start">
                <div class="changer count_minus cur-p pos-r w-200 w-xs-300 h-200 h-xs-300 br-50p d-flex align-items-center justify-content-center screen-decrease-quantity" data-product-id="${product.id}" style="background-color: #d7d7d7;">
                    <img src="/bot-app/images/minus.svg" alt="-" class="quantity-icon">
                </div>
                <input type="number" name="count" value="0" min="0" readonly="" class="count mssaleprice-count cur-p form-control ptb-25 fz-175 mlr-50 text-center mx-w-300 product-screen-quantity-display" id="screen-quantity-${product.id}" style="border: none !important; background-color:transparent !important;">
                <div class="changer count_plus cur-p pos-r w-200 w-xs-300 h-200 h-xs-300 br-50p d-flex align-items-center justify-content-center screen-increase-quantity" data-product-id="${product.id}" style="background-color: #d7d7d7;">
                    <img src="/bot-app/images/plus.svg" alt="+" class="quantity-icon">
                </div>
            </div>

            <div class="product-screen-info">`;

                        // Добавляем информацию о доступности
                if (product.product_days_order && product.product_days_order !== 'N/A') {
                    screenHTML += `
                        <div class="product-screen-info-item product-screen-info-item-availability">
                            <div class="availability fz-100" style="color: #b76c4b; text-align: center;">
                                ${product.product_days_order}
                            </div>
                        </div>`;
                }

                        // Добавляем краткое описание
                if (product.product_description && product.product_description !== 'N/A') {
                    screenHTML += `
                        <div class="product-screen-info-item product-screen-info-item-short-description">
                            <div class="short-description fz-100">
                                ${product.product_description}
                            </div>
                        </div>`;
                }

                        // Добавляем информацию о весе
                if (product.weight && product.weight !== 'N/A') {
                    screenHTML += `
                        <div class="product-screen-info-item product-screen-info-item-weight">
                            <div class="wight fz-100">
                                <span class="weight-label">Вес:</span>
                                ${product.weight} гр
                            </div>
                        </div>`;
                }

                        // Добавляем информацию о веганстве
                if (product.product_vegan && product.product_vegan !== 'N/A') {
                    screenHTML += `
                        <div class="product-screen-info-item product-screen-info-item-vegan">
                            <div class="vegan fz-100">
                                <span class="vegan-label">Подходит веганам</span>
                                <svg class="svg svg-vegan fz-150 ml-50">
                                    <use xlink:href="sprite.svg#vegan"></use>
                                </svg>
                            </div>
                        </div>`;
                }

        screenHTML += `</div>`;

                        // Добавляем состав (ингредиенты)
                if (product.product_structure && product.product_structure !== 'N/A') {
                    screenHTML += `
                        <div class="product-screen-ingredients">
                            <div class="structure fz-100">
                                <span class="ingredients-label">Состав:</span>
                                ${product.product_structure}
                            </div>
                        </div>`;
                }

                        // Добавляем пищевую ценность
                if (product.product_calories && product.product_calories !== 'N/A') {
                    screenHTML += `
                        <div class="product-screen-nutrition">
                            <div class="product-screen-nutrition-value">
                                <div class="calories fz-100">
                                    <span class="calories-label">Калорийность:</span>
                                    ${product.product_calories}
                                </div>`;

                    if (product.product_bgu && product.product_bgu !== 'N/A') {
                        screenHTML += `<div class="energy-value fz-100">
                                    <span class="energy-label">Энергетическая ценность:</span>
                                    ${product.product_bgu}
                                </div>`;
                    }

                    screenHTML += `
                            </div>
                        </div>`;
                }

        screenBody.innerHTML = screenHTML;

        // Инициализируем Swiper для множественных изображений
        if (product.images && Array.isArray(product.images) && product.images.length > 1) {
            setTimeout(() => {
                const swiperElement = document.getElementById(`product-swiper-${product.id}`);
                if (swiperElement && typeof Swiper !== 'undefined') {
                    new Swiper(swiperElement, {
                        effect: "cards",
                        grabCursor: true,
                        cardsEffect: {
                            perSlideOffset: 9,
                            perSlideRotate: 0,
                            rotate: false,
                            slideShadows: true,
                            transformEl: '.swiper-slide',
                        },
                        autoplay: false,
                        loop: false,
                        speed: 300,
                        allowTouchMove: true,
                        resistance: true,
                        resistanceRatio: 0.25,
                        watchSlidesProgress: true,
                        watchSlidesVisibility: true,
                        threshold: 10,
                        touchRatio: 1,
                        touchAngle: 45,
                        simulateTouch: true,
                        shortSwipes: true,
                        longSwipes: true,
                        longSwipesRatio: 0.5,
                        longSwipesMs: 300,
                        followFinger: true
                    });
                }
            }, 100);
        }

        // Обновляем счетчик количества в экране продукта   
        const quantityDisplay = document.getElementById(`screen-quantity-${product.id}`);
        if (quantityDisplay) {
            const currentQuantity = cart[product.id] ? cart[product.id].quantity : 0;
            quantityDisplay.value = currentQuantity;
        }

        // Показываем экран продукта
        await displayView('product');

        // Добавляем обработчики для кнопок управления количеством в экране продукта
        const decreaseButton = screenBody.querySelector('.screen-decrease-quantity');
        const increaseButton = screenBody.querySelector('.screen-increase-quantity');
        
        if (decreaseButton) {
            decreaseButton.addEventListener('click', (e) => {
                
                e.preventDefault();
                e.stopPropagation();
                const productId = e.currentTarget.dataset.productId;
                updateProductQuantity(productId, -1);
                // Обновляем счетчик в экране продукта
                const quantityDisplay = document.getElementById(`screen-quantity-${productId}`);
                if (quantityDisplay) {
                    quantityDisplay.value = cart[productId] ? cart[productId].quantity : 0;
                }
            });
        }
        
        if (increaseButton) {
            increaseButton.addEventListener('click', (e) => {

                
                e.preventDefault();
                e.stopPropagation();
                const productId = e.currentTarget.dataset.productId;
                updateProductQuantity(productId, 1);
                // Обновляем счетчик в экране продукта
                const quantityDisplay = document.getElementById(`screen-quantity-${productId}`);
                if (quantityDisplay) {
                    quantityDisplay.value = cart[productId] ? cart[productId].quantity : 0;
                }
            });
        }
    }

    // Делаем функции доступными глобально
    window.showProductScreen = showProductScreen;
    
    window.CACHE_VERSION = CACHE_VERSION;
    window.APP_ASSET_VERSION = ASSET_VERSION;
    window.APP_ASSET_TIMESTAMP = ASSET_TIMESTAMP;
    
    window.CART_DATA_VERSION = CART_DATA_VERSION;
    window.CART_EXPIRATION_DAYS = CART_EXPIRATION_DAYS;
    
    window.createCustomerDataWithMetadata = createCustomerDataWithMetadata;
    window.loadCustomerDataWithExpiration = loadCustomerDataWithExpiration;
    window.saveCustomerDataWithMetadata = saveCustomerDataWithMetadata;
    window.extractCustomerDataFromForm = extractCustomerDataFromForm;
    window.populateFormWithCustomerData = populateFormWithCustomerData;
    window.clearCustomerData = clearCustomerData;
    window.checkCustomerDataExpiration = checkCustomerDataExpiration;
    window.getCustomerDataAge = getCustomerDataAge;
    window.CUSTOMER_DATA_KEY = CUSTOMER_DATA_KEY;
    window.CUSTOMER_DATA_VERSION = CUSTOMER_DATA_VERSION;
    window.CUSTOMER_DATA_EXPIRATION_DAYS = CUSTOMER_DATA_EXPIRATION_DAYS;
    

    // ===== CLASSICAL CALENDAR IMPLEMENTATION =====
    class ClassicalCalendar {
        constructor() {
            this.dateInput = document.getElementById('delivery-date');
            this.calendarIcon = document.getElementById('calendar-icon');
            this.calendarOverlay = document.getElementById('calendar-overlay');
            this.calendarClose = document.getElementById('calendar-close');
            this.calendarMonthYear = document.getElementById('calendar-month-year');
            this.calendarDates = document.getElementById('calendar-dates');

            this.appContainer = document.getElementById('main-page-container');
            this.savedScrollTop = null;
            this.previousBodyOverflow = '';
            
            this.selectedDate = null;
            this.currentDate = new Date();
            this.viewDate = new Date();
            
            this.monthNames = [
                'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
            ];
            
            this.init();
        }
        
        init() {
            if (!this.dateInput || !this.calendarOverlay) return;
            
            // Ensure the overlay is attached directly to <body> to avoid iOS position:fixed bugs
            if (this.calendarOverlay.parentElement && this.calendarOverlay.parentElement !== document.body) {
                try {
                    document.body.appendChild(this.calendarOverlay);
                } catch (error) {
                    logWarning('CALENDAR_OVERLAY', 'Unable to move calendar overlay to <body>', error);
                }
            }

            // Ensure field starts empty
            this.dateInput.value = '';
            
            // Add event listeners
            this.dateInput.addEventListener('click', () => this.openCalendar());
            // Restore original behavior if needed: open on focus as well
            this.dateInput.addEventListener('focus', () => this.openCalendar());
            this.calendarIcon.addEventListener('click', () => this.openCalendar());
            this.calendarClose.addEventListener('click', () => this.closeCalendar());
            this.calendarOverlay.addEventListener('click', (e) => {
                if (e.target === this.calendarOverlay) {
                    this.closeCalendar();
                }
            });
            
            // Initialize calendar view
            this.renderCalendar();
            
        }
        
        // Получить текущее время в Минске (UTC+3)
        getMinskTime() {
            const now = new Date();
            const minskOffset = 3 * 60; // UTC+3 в минутах
            const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
            return new Date(utc + (minskOffset * 60000));
        }
        
        formatDate(date) {
            const day = String(date.getDate()).padStart(2, '0');
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const year = date.getFullYear();
            return `${day}.${month}.${year}`;
        }
        
        isDateEnabled(date) {
            // Получаем текущее время в Минске (UTC+3)
            const minskTime = this.getMinskTime();
            
            // Проверяем, прошло ли 11:00 утра в Минске
            const currentHour = minskTime.getHours();
            const isAfter11AM = currentHour >= 11;
            
            // Определяем доступные даты
            const today = new Date(minskTime);
            const tomorrow = new Date(minskTime);
            tomorrow.setDate(tomorrow.getDate() + 1);
            const dayAfterTomorrow = new Date(minskTime);
            dayAfterTomorrow.setDate(dayAfterTomorrow.getDate() + 2);
            
            // Сбрасываем время для сравнения
            today.setHours(0, 0, 0, 0);
            tomorrow.setHours(0, 0, 0, 0);
            dayAfterTomorrow.setHours(0, 0, 0, 0);
            
            const checkDate = new Date(date);
            checkDate.setHours(0, 0, 0, 0);
            
            if (isAfter11AM) {
                // После 11:00 - доступны завтра и послезавтра
                return checkDate.getTime() === tomorrow.getTime() || 
                       checkDate.getTime() === dayAfterTomorrow.getTime();
            } else {
                // До 11:00 - доступны сегодня и завтра
                return checkDate.getTime() === today.getTime() || 
                       checkDate.getTime() === tomorrow.getTime();
            }
        }
        
        renderCalendar() {
            // Update month/year display
            this.calendarMonthYear.textContent = `${this.monthNames[this.viewDate.getMonth()]} ${this.viewDate.getFullYear()}`;
            
            // Clear previous dates
            this.calendarDates.innerHTML = '';
            
            // Get first day of the month
            const firstDay = new Date(this.viewDate.getFullYear(), this.viewDate.getMonth(), 1);
            const lastDay = new Date(this.viewDate.getFullYear(), this.viewDate.getMonth() + 1, 0);
            
            // Get first Monday of the calendar (might be from previous month)
            const startDate = new Date(firstDay);
            const dayOfWeek = firstDay.getDay();
            const daysToSubtract = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // Monday = 0
            startDate.setDate(firstDay.getDate() - daysToSubtract);
            
            // Generate 6 weeks (42 days)
            for (let i = 0; i < 42; i++) {
                const currentDate = new Date(startDate);
                currentDate.setDate(startDate.getDate() + i);
                
                const dateElement = document.createElement('div');
                dateElement.className = 'calendar-date';
                dateElement.textContent = currentDate.getDate();
                
                // Add classes based on date status
                const isCurrentMonth = currentDate.getMonth() === this.viewDate.getMonth();
                const isEnabled = this.isDateEnabled(currentDate);
                const isSelected = this.selectedDate && 
                    currentDate.getTime() === this.selectedDate.getTime();
                
                if (!isCurrentMonth) {
                    dateElement.classList.add('other-month');
                }
                
                if (isEnabled) {
                    dateElement.classList.add('enabled');
                    dateElement.addEventListener('click', () => this.selectDate(currentDate));
                } else {
                    dateElement.classList.add('disabled');
                }
                
                if (isSelected) {
                    dateElement.classList.add('selected');
                }
                
                this.calendarDates.appendChild(dateElement);
            }
        }
        
        selectDate(date) {
            if (!this.isDateEnabled(date)) return;
            
            // Update selected date
            this.selectedDate = new Date(date);
            this.selectedDate.setHours(0, 0, 0, 0);
            
            // Update input field
            const formattedDate = this.formatDate(date);
            this.dateInput.value = formattedDate;
            // Mark as valid selection for state-based checks
            try { this.dateInput.dataset.valid = 'true'; } catch (e) {}
            
            // Clear any error and sync validity state
            const errorElement = document.getElementById('deliveryDate-error');
            if (errorElement) {
                errorElement.style.display = 'none';
            }
            try { this.dateInput.dataset.valid = 'true'; } catch (e) {}
            
            // Re-render calendar to show selection
            this.renderCalendar();
            
            // Close calendar after short delay for better UX
            setTimeout(() => {
                this.closeCalendar();
            }, 300);
            

        }
        
        
        openCalendar() {
            if (!this.calendarOverlay) return;

            // Получаем текущее время в Минске
            const minskTime = this.getMinskTime();
            
            // Проверяем, прошло ли 11:00 утра в Минске
            const currentHour = minskTime.getHours();
            const isAfter11AM = currentHour >= 11;
            
            if (isAfter11AM) {
                // После 11:00 - показываем месяц с завтрашним днем
                this.viewDate = new Date(minskTime);
                this.viewDate.setDate(this.viewDate.getDate() + 1);
            } else {
                // До 11:00 - показываем текущий месяц
                this.viewDate = new Date(minskTime);
            }
            
            this.renderCalendar();
            
            if (this.appContainer) {
                this.savedScrollTop = this.appContainer.scrollTop;
            } else {
                this.savedScrollTop = window.scrollY || document.documentElement.scrollTop || 0;
            }

            if (!document.body.classList.contains('calendar-open')) {
                this.previousBodyOverflow = document.body.style.overflow;
            }
            document.body.classList.add('calendar-open');
            document.body.style.overflow = 'hidden';
            this.calendarOverlay.classList.add('active');
        }
        
        closeCalendar() {
            if (!this.calendarOverlay) return;

            this.calendarOverlay.classList.remove('active');
            
            if (document.body.classList.contains('calendar-open')) {
                document.body.classList.remove('calendar-open');
            }
            document.body.style.overflow = this.previousBodyOverflow || '';
            this.previousBodyOverflow = '';

            if (this.appContainer && typeof this.savedScrollTop === 'number') {
                this.appContainer.scrollTop = this.savedScrollTop;
            } else if (typeof this.savedScrollTop === 'number') {
                window.scrollTo(0, this.savedScrollTop);
            }

            this.savedScrollTop = null;
        }
        
        getSelectedDate() {
            return this.selectedDate;
        }
        
        getFormattedDate() {
            return this.dateInput.value;
        }
        
        reset() {
            this.dateInput.value = '';
            this.selectedDate = null;
            this.renderCalendar();
            try { this.dateInput.dataset.valid = 'false'; } catch (e) {}
        }
    }
    
    
    // Initialize classical calendar
    let classicalCalendar;
    
    // Initialize calendar when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            classicalCalendar = new ClassicalCalendar();
        });
    } else {
        classicalCalendar = new ClassicalCalendar();
    }
    
    
    // ===== END CUSTOM CALENDAR IMPLEMENTATION =====

    // Mobile detection for animation optimization
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth <= 768;
    
    // iOS detection
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || 
                  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);



    // Update page title with cart status
    function updatePageTitle() {
        const totalItems = Object.values(cart).reduce((sum, item) => sum + item.quantity, 0);
        const totalPrice = Object.values(cart).reduce((sum, item) => sum + (item.price * item.quantity), 0);
        
        if (totalItems > 0) {
            document.title = `Корзина: ${totalItems} товаров - ${totalPrice.toFixed(2)} р.`;
        } else {
            document.title = 'Пекарня Дражина';
        }
    }


    // ===== ПЕРВОНАЧАЛЬНАЯ ЗАГРУЗКА ДАННЫХ =====
    // Загружаем данные только один раз при инициализации
    try {
        // Starting initial data load
        
        // App initialization started
        
        await fetchAllData();
        // Initial data load completed
        
        // ===== ОБРАБОТКА URL ПАРАМЕТРОВ =====
        // Проверяем параметры URL для определения начального view
        const urlParams = new URLSearchParams(window.location.search);
        const viewParam = urlParams.get("view");
        
        if (viewParam) {
            // URL parameter detected
            
            switch (viewParam) {
                case "cart":
                    // Opening cart view from URL parameter
                    displayView('cart');
                    break;
                case "categories":
                    // Opening categories view from URL parameter
                    displayView('categories');
                    break;
                default:
                    // Unknown view parameter, using default
                    displayView('categories');
                    break;
            }
        } else {
            // No view parameter, using default categories view
            displayView('categories');
        }
        
    } catch (error) {
        logError('INITIAL_DATA_LOAD', error);
        // Продолжаем даже при ошибке
    }
});