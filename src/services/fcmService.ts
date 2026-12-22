// src/services/fcmService.ts

import { deleteToken, getToken, onMessage, type Messaging } from 'firebase/messaging';
import { arrayRemove, doc, updateDoc } from 'firebase/firestore';
import { db, getMessagingInstance } from '../config/firebase';
import { firestoreService } from './firestoreService';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY;

class FCMService {
  private currentToken: string | null = null;
  private messageUnsubscribe: (() => void) | null = null; // ← PŘIDEJ PROMĚNNOU

  /**
   * Požádá uživatele o povolení notifikací a získá FCM token
   */
  async requestPermissionAndGetToken(userId: string): Promise<string | null> {
    try {
      let messaging = getMessagingInstance();
      let attempts = 0;
      while (!messaging && attempts < 30) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        attempts++;
        messaging = getMessagingInstance(); // ← Zkus znovu
      }

      if (!messaging) {
        console.warn('⚠️ Firebase Messaging není k dispozici');
        return null;
      }

      // Zkontroluj, jestli je messaging inicializováno
      if (!messaging) {
        console.warn('⚠️ Firebase Messaging není k dispozici');
        return null;
      }

      // Požádej o povolení
      const permission = await Notification.requestPermission();

      if (permission !== 'granted') {
        console.log('ℹ️ Uživatel nepovolil notifikace');
        return null;
      }

      console.log('✅ Povolení pro notifikace uděleno');

      // Zaregistruj service worker
      let registration: ServiceWorkerRegistration;

      try {
        registration = await navigator.serviceWorker.register(
          '/firebase-messaging-sw.js',
          {
            scope: '/',
            type: 'classic',
          }
        );

        await navigator.serviceWorker.ready;
      } catch (swError) {
        return null;
      }

      // Získej FCM token
      try {
        const token = await getToken(messaging as Messaging, {
          vapidKey: VAPID_KEY,
          serviceWorkerRegistration: registration,
        });

        if (token) {
          console.log('✅ FCM Token získán:', token.substring(0, 30) + '...');
          this.currentToken = token;

          // Ulož token do Firestore
          await firestoreService.saveFCMToken(userId, token);

          return token;
        } else {
          console.warn('⚠️ Nepodařilo se získat FCM token');
          return null;
        }
      } catch (tokenError) {
        console.error('❌ Chyba při získávání FCM tokenu:', tokenError);
        return null;
      }
    } catch (error) {
      console.error(
        '❌ Neočekávaná chyba v requestPermissionAndGetToken:',
        error
      );
      return null;
    }
  }

  /**
   * Naslouchá zprávám, když je aplikace v popředí
   */
   async listenForMessages(callback: (payload: any) => void): Promise<void> {
     const messaging = getMessagingInstance();
   
     if (!messaging) {
       console.warn('⚠️ Firebase Messaging není k dispozici pro listening');
       return;
     }
   
     // ✅ Odregistruj starý listener pokud existuje
     if (this.messageUnsubscribe) {
       console.log('🔌 Odregistruji starý listener');
       this.messageUnsubscribe();
     }
   
     // ✅ Zaregistruj nový listener
     this.messageUnsubscribe = onMessage(messaging, (payload) => {
       console.log('📨 Zpráva přijata v popředí:', payload);
       callback(payload);
     });
   }

  /**
   * Při odhlášení: tohle zařízení už nemá dostávat notifikace odhlášeného člena.
   * Zneplatnění tokenu platí i pro jeho kopie u ostatních členů.
   * Bez internetu nemusí nikdy skončit — volat s časovým limitem.
   */
  async odhlasit(userId: string): Promise<void> {
    const messaging = getMessagingInstance();
    // Bez uděleného povolení by se getToken při odhlašování ptal na notifikace
    if (!messaging || Notification.permission !== 'granted') return;

    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) return;

    // Stejný klíč i service worker jako výš, jinak by vznikl nový token.
    // Bez internetu se zjistit nemusí → další kroky na něj nesmí čekat.
    const token =
      this.currentToken ??
      (await Promise.race([
        getToken(messaging, {
          vapidKey: VAPID_KEY,
          serviceWorkerRegistration: registration,
        }).catch(() => null),
        new Promise<null>((hotovo) => setTimeout(() => hotovo(null), 2000)),
      ]));
    this.currentToken = null;

    await Promise.allSettled([
      token
        ? updateDoc(doc(db, 'userSettings', userId), {
            fcmTokens: arrayRemove(token),
          })
        : null,
      deleteToken(messaging),
      // Bez internetu se deleteToken zastaví dřív, než odběr v prohlížeči zruší.
      // Zrušený odběr = starý token nic nedoručí a další přihlášení dostane nový.
      registration.pushManager
        .getSubscription()
        .then((odber) => odber?.unsubscribe()),
    ]);
  }

  /**
   * Vrátí aktuální token (pokud existuje)
   */
  getCurrentToken(): string | null {
    return this.currentToken;
  }
}

export const fcmService = new FCMService();