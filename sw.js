/* 英语学习台 Service Worker
 * 只管理程序外壳缓存，不接触 IndexedDB 学习记录。
 */
'use strict';

const CACHE_NAME = 'english-studio-shell-v3.2.0';
// AUDIO_CACHE_REVISION: 云端生成音频后由工作流更新，用于触发新的离线安装。
const AUDIO_CACHE_REVISION = 'pending';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './data.js',
  './daily-sentences.js',
  './vocabulary-data.js',
  './app.js',
  './audio-manifest.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    try {
      const response = await fetch('./audio/manifest.json', { cache: 'no-store' });
      if (response.ok) {
        const manifest = await response.json();
        if (Array.isArray(manifest.files) && manifest.files.length) {
          await cache.addAll(manifest.files);
        }
      }
    } catch (error) {
      // 音频尚未生成时仍允许安装页面外壳；音频就绪后会触发新的 SW 更新。
      console.warn('音频预缓存尚未就绪', AUDIO_CACHE_REVISION, error);
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith('english-studio-shell-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return response;
      });
    })
  );
});
