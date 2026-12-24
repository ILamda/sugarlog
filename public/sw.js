// 알림 전용 서비스워커. 푸시에는 내용이 없고, 여기서 문구를 가져와 보여 준다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let items = [];
    try {
      const r = await fetch('/api/push/pending', { credentials: 'same-origin' });
      if (r.ok) items = (await r.json()).items || [];
    } catch (_) { /* 아래 기본 문구 */ }
    if (!items.length) items = [{ key: 'generic', body: '기록을 확인해 주세요.' }];
    for (const it of items) {
      await self.registration.showNotification('SugarLog', {
        body: it.body, tag: it.key, data: it, icon: '/icon-192.png', badge: '/icon-192.png',
        actions: it.rxId ? [{ action: 'taken', title: it.inj ? '맞았음' : '먹었음' }, { action: 'skipped', title: it.inj ? '안 맞음' : '안 먹음' }] : [],
      });
    }
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil((async () => {
    if ((e.action === 'taken' || e.action === 'skipped') && d.rxId) {
      try {
        const r = await fetch('/api/quick', {
          method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ rxId: d.rxId, slot: d.slot, status: e.action }),
        });
        if (r.ok) return;
      } catch (_) { /* 앱을 연다 */ }
    }
    const all = await self.clients.matchAll({ type: 'window' });
    if (all.length) return all[0].focus();
    return self.clients.openWindow('/');
  })());
});
