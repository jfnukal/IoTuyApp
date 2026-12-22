// /functions/src/index.ts

// firebase-functions v6+ má v kořeni API v2; staré `functions.region(...)` žije pod /v1.
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { posliPush, zkusitZnovu } from './posliPush';
import {
  casUdalosti,
  denVPraze,
  klicOdeslani,
  prijemci,
  splatnePripominky,
  zapisOdeslane,
  type UdalostSPripominkou,
} from './pripominky';
export { parseRecipeUrl } from './parseRecipeUrl';
export { daySummary } from './daySummary';
export { taskReminders } from './taskReminders';
export { prijmiLetaky } from './letaky';
export { hlidaneLetaky } from './hlidaneLetaky';
export { kalendarProjektor } from './kalendarProjektor';
export { domaProjektor } from './domaProjektor';

// ✅ Inicializace Firebase Admin SDK
admin.initializeApp();

/** Pošle připomínku jednomu člověku. Vrací false, když má smysl to za chvíli zkusit znovu. */
async function sendPushNotification(
  db: admin.firestore.Firestore,
  authUid: string,
  title: string,
  body: string,
  messageId: string
): Promise<boolean> {
  try {
    const userSettingsDoc = await db
      .collection('userSettings')
      .doc(authUid)
      .get();
    const tokens = userSettingsDoc.data()?.fcmTokens || [];

    if (tokens.length === 0) {
      console.warn(`⚠️ Žádné FCM tokeny`);
      return true;
    }

    // DATA-ONLY zpráva — browser neukáže notifikaci automaticky,
    // ukáže ji pouze service worker onBackgroundMessage (→ žádné duplikáty)
    const messages = tokens.map((token: string) => ({
      data: {
        type: 'calendar_reminder',
        title,
        body,
        messageId,
        timestamp: Date.now().toString(),
      },
      token,
    }));

    const response = await posliPush(authUid, messages);

    if (response.failureCount > 0) {
      console.warn(`⚠️ Selhalo: ${response.failureCount}`);
    }
    return !zkusitZnovu(response);
  } catch (error) {
    console.error('❌ Chyba Push:', error);
    return false;
  }
}

export const checkReminders = functions
  .region('europe-west1')
  .runWith({ memory: '256MB', timeoutSeconds: 540 })
  .pubsub.schedule('every 5 minutes')
  .timeZone('Europe/Prague')
  .onRun(async () => {

         new Date().toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' });

    const now = Date.now();
    const db = admin.firestore();

    try {
      // Připomínka nikdy není po události, takže z minulosti stačí opakované.
      const events = db.collection('calendarEvents');
      const [upcoming, recurring] = await Promise.all([
        events.where('date', '>=', denVPraze(now - 24 * 60 * 60 * 1000)).get(),
        events.where('recurring.frequency', '!=', null).get(),
      ]);
      const eventDocs = new Map([...upcoming.docs, ...recurring.docs].map((d) => [d.id, d]));
      let authUids: Map<string, string> | null = null; // člen → účet, čte se až když je co poslat

      let sent = 0;

      for (const eventDoc of eventDocs.values()) {
        // Jedna vadná událost nesmí připravit o připomínky všechny ostatní.
        try {
          const event = eventDoc.data() as UdalostSPripominkou;
          let sentReminders = event.sentReminders || [];

          for (const reminder of splatnePripominky(event, eventDoc.updateTime.toMillis(), now)) {
            const title = `Připomínka: ${event.title}`;
            const time = casUdalosti(event);
            const body = time ? `${reminder.den} v ${time}` : reminder.den;
            const messageId = `reminder-${eventDoc.id}-${reminder.id}-${reminder.kdy}`;

            if (!authUids) {
              const members = await db.collection('familyMembers').get();
              authUids = new Map(
                members.docs.filter((d) => d.data().authUid).map((d) => [d.id, d.data().authUid])
              );
            }

            const done: string[] = [];
            for (const authUid of prijemci(event, authUids)) {
              const key = klicOdeslani(reminder, authUid);
              if (sentReminders.includes(key)) continue;
              if (await sendPushNotification(db, authUid, title, body, messageId)) {
                done.push(key);
                sent++;
              }
            }

            if (done.length > 0) {
              sentReminders = zapisOdeslane(sentReminders, reminder, done, now);
              await eventDoc.ref.update({ sentReminders });
            }
          }
        } catch (error) {
          console.error(`❌ Připomínka události ${eventDoc.id}:`, error);
        }
      }

      console.log(`✅ DONE: ${sent} odesláno`);
      return null;
    } catch (error) {
      console.error('❌ ERROR:', error);
      return null;
    }
  });

// ==================== TRIGGER: NOVÁ UDÁLOST ====================

export const onNewCalendarEvent = functions
  .region('europe-west1')
  .firestore.document('calendarEvents/{eventId}')
  .onCreate(
    async (
      snapshot: functions.firestore.QueryDocumentSnapshot,
      context: functions.EventContext
    ) => {
      console.log('📅 Nová událost vytvořena:', context.params.eventId);

      const event = snapshot.data();
      if (!event) {
        return null;
      }

      // Přeskoč osobní události
      if (event.type === 'personal') {
        return null;
      }

      const db = admin.firestore();
      const authorId = event.createdBy;

      // Získej jméno autora
      let authorName = 'Někdo';
      if (authorId) {
        const membersSnapshot = await db
          .collection('familyMembers')
          .where('authUid', '==', authorId)
          .limit(1)
          .get();

        if (!membersSnapshot.empty) {
          authorName = membersSnapshot.docs[0].data().name || 'Někdo';
        }
      }

      // Získej všechny členy rodiny
      const allMembersSnapshot = await db.collection('familyMembers').get();

      let sentCount = 0;

      for (const memberDoc of allMembersSnapshot.docs) {
        const member = memberDoc.data();
        const memberAuthUid = member.authUid;

        // Přeskoč autora - ten notifikaci nedostane
        if (memberAuthUid === authorId) {
          console.log(`⏭️ Přeskakuji autora: ${member.name}`);
          continue;
        }

        // Získej FCM tokeny pro tohoto člena
        if (!memberAuthUid) {
          continue;
        }

        const userSettingsDoc = await db
          .collection('userSettings')
          .doc(memberAuthUid)
          .get();

        const tokens = userSettingsDoc.data()?.fcmTokens || [];

        if (tokens.length === 0) {
          console.log(`⚠️ Člen ${member.name} nemá FCM tokeny`);
          continue;
        }

        // Sestav notifikaci
        const title = '📅 Nová událost v kalendáři';
        // Přidej datum do textu notifikace
        const time = casUdalosti(event);
        const eventDateStr = time
          ? `${event.date} v ${time}`
          : event.date;
        const body = `${event.title} (${eventDateStr}) — přidal/a ${authorName}`;

        // DATA-ONLY zpráva — browser neukáže notifikaci automaticky.
        // Service worker onBackgroundMessage ji ukáže jednou.
        // Stabilní messageId zajistí, že OS deduplikuje případné duplikáty.
        const messageId = `cal-${context.params.eventId}-${memberDoc.id}`;
        const messages = tokens.map((token: string) => ({
          data: {
            type: 'new_calendar_event',
            title,
            body,
            messageId,
            eventId: context.params.eventId,
            timestamp: Date.now().toString(),
          },
          token,
        }));

        try {
          const response = await posliPush(memberAuthUid, messages);
          sentCount += response.successCount;
          
          // Loguj jednotlivé chyby
          if (response.failureCount > 0) {
            response.responses.forEach((resp: any, idx: number) => {
              if (!resp.success) {
                console.error(`❌ Token ${idx} pro ${member.name} selhal:`, resp.error?.message);
              }
            });
          }
        } catch (error) {
          console.error(`❌ Chyba push pro ${member.name}:`, error);
        }
      }

      return null;
    }
  );

// ==================== TRIGGER: NOVÝ VZKAZ / ÚKOL (sticky note) ====================

export const onNewStickyNote = functions
  .region('europe-west1')
  .firestore.document('stickyNotes/{noteId}')
  .onCreate(
    async (
      snapshot: functions.firestore.QueryDocumentSnapshot,
      context: functions.EventContext
    ) => {
      const note = snapshot.data();
      if (!note) return null;

      const db = admin.firestore();

      // Přepínač v nastavení (appSettings/main → widgets.stickyNotes.notifyOnNew)
      try {
        const settingsDoc = await db.collection('appSettings').doc('main').get();
        const notifyOnNew =
          settingsDoc.data()?.widgets?.stickyNotes?.notifyOnNew;
        if (notifyOnNew === false) {
          console.log('🔕 Notifikace vzkazů vypnuté v nastavení');
          return null;
        }
      } catch (err) {
        console.warn('⚠️ Nelze načíst nastavení, pokračuji s notifikací:', err);
      }

      // Komu je vzkaz určen = note.author (jméno člena rodiny)
      const targetName: string = note.author;
      if (!targetName) return null;

      const membersSnapshot = await db
        .collection('familyMembers')
        .where('name', '==', targetName)
        .limit(1)
        .get();

      if (membersSnapshot.empty) {
        console.log(`⚠️ Člen "${targetName}" nenalezen`);
        return null;
      }

      const authUid = membersSnapshot.docs[0].data().authUid;
      if (!authUid) {
        console.log(`⚠️ Člen "${targetName}" nemá authUid`);
        return null;
      }

      const userSettingsDoc = await db.collection('userSettings').doc(authUid).get();
      const tokens = userSettingsDoc.data()?.fcmTokens || [];
      if (tokens.length === 0) {
        console.log(`⚠️ "${targetName}" nemá FCM tokeny`);
        return null;
      }

      const title = '📝 Nový vzkaz pro tebe';
      const body =
        (note.content || '').length > 80
          ? `${note.content.substring(0, 80)}…`
          : note.content || 'Máš nový vzkaz.';

      const messageId = `note-${context.params.noteId}`;
      const messages = tokens.map((token: string) => ({
        data: {
          type: 'new_sticky_note',
          title,
          body,
          messageId,
          noteId: context.params.noteId,
          timestamp: Date.now().toString(),
        },
        token,
      }));

      try {
        const response = await posliPush(authUid, messages);
        console.log(`✅ Vzkaz pro "${targetName}": odesláno ${response.successCount}`);
      } catch (error) {
        console.error(`❌ Chyba push vzkazu pro "${targetName}":`, error);
      }

      return null;
    }
  );

// ==================== TRIGGER: NOVÁ ZPRÁVA (familyMessages) ====================
// Obnoveno: funkce se v říjnu 2025 omylem ztratila ze zdrojáku při přepisu
// index.ts, ale v produkci běžela dál stará verze. Tato verze posílá
// DATA-ONLY zprávy (stejný formát jako ostatní triggery po opravě duplicit).

export const sendPushOnNewMessage = functions
  .region('europe-west1')
  .firestore.document('familyMessages/{messageId}')
  .onCreate(
    async (
      snapshot: functions.firestore.QueryDocumentSnapshot,
      context: functions.EventContext
    ) => {
      const messageData = snapshot.data();
      if (!messageData) return null;

      const db = admin.firestore();

      // Příjemci bez odesílatele
      const recipientsIds: string[] = (messageData.recipients || []).filter(
        (id: string) => id !== messageData.senderId
      );
      if (recipientsIds.length === 0) return null;

      // familyMember id → authUid
      const authUids = (
        await Promise.all(
          recipientsIds.map(async (memberId) => {
            const memberDoc = await db
              .collection('familyMembers')
              .doc(memberId)
              .get();
            return memberDoc.exists ? memberDoc.data()?.authUid : null;
          })
        )
      ).filter((uid): uid is string => !!uid);

      if (authUids.length === 0) {
        console.warn('⚠️ Žádné authUid pro příjemce', recipientsIds);
        return null;
      }

      // authUid → FCM tokeny
      const settingsDocs = await Promise.all(
        authUids.map((uid) => db.collection('userSettings').doc(uid).get())
      );
      let successCount = 0;
      let tokenCount = 0;
      for (const settingsDoc of settingsDocs) {
        const tokens: string[] = (settingsDoc.data()?.fcmTokens || []).filter((t: string) => !!t);
        if (tokens.length === 0) continue;
        tokenCount += tokens.length;

        // DATA-ONLY zpráva — notifikaci zobrazí jen service worker,
        // stabilní tag (messageId) brání duplikátům
        const messages = tokens.map((token) => ({
          data: {
            type: 'family_message',
            title: `💬 Nová zpráva od ${messageData.senderName}`,
            body: String(messageData.message || ''),
            messageId: context.params.messageId,
            senderId: String(messageData.senderId || ''),
            senderName: String(messageData.senderName || ''),
            urgent: messageData.urgent ? 'true' : 'false',
            timestamp: Date.now().toString(),
          },
          token,
        }));

        try {
          successCount += (await posliPush(settingsDoc.id, messages)).successCount;
        } catch (error) {
          console.error('❌ Chyba push zprávy:', error);
        }
      }

      if (tokenCount === 0) {
        console.log('Nenalezeny žádné FCM tokeny pro příjemce.');
        return null;
      }
      console.log(
        `✅ Zpráva ${context.params.messageId}: notifikace ${successCount}/${tokenCount}`
      );
      return null;
    }
  );
