// ═══ Service Worker - الأمين (لوحة المدرس) ═══
// مسؤول عن: تفعيل خاصية "تثبيت التطبيق" + تشغيل الصفحة بشكل أساسي بدون نت

const CACHE_NAME = 'alamin-teacher-panel-v2';
const APP_SHELL = [
  './index.html',
  './manifest.json',
  './app-icon-192.png',
  './app-icon-512.png',
  './app-icon-maskable-512.png',
  './apple-touch-icon.png'
];

// عند التثبيت: تخزين الصفحة الأساسية
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// عند التفعيل: تنظيف أي نسخ كاش قديمة
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// استراتيجية الجلب: حاول من الشبكة أولاً (لأن البيانات Live من Firestore)،
// ولو مفيش نت ارجع للنسخة المخزنة محلياً (للصفحة نفسها فقط)
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // متطلبات Firebase/Firestore والخطوط الخارجية تتسيب تروح للنت مباشرة
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        const resClone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
        return res;
      })
      .catch(() => caches.match(req))
  );
});
