// /functions/src/posliPush.ts
// Jediné místo, odkud se posílají upozornění na telefony. Adresy zařízení, o kterých
// Google řekne, že už neexistují, rovnou odebere z userSettings/{authUid}.fcmTokens.
import * as admin from 'firebase-admin';

/** Jen odhlášené zařízení. Ostatní chyby bývají dočasné nebo jsou vinou zprávy, ne adresy. */
const jeMrtvy = (r: admin.messaging.SendResponse): boolean =>
  r.error?.code === 'messaging/registration-token-not-registered';

export async function posliPush(
  authUid: string,
  zpravy: admin.messaging.TokenMessage[]
): Promise<admin.messaging.BatchResponse> {
  const vysledek = await admin.messaging().sendEach(zpravy);
  const mrtve = zpravy.filter((_, i) => jeMrtvy(vysledek.responses[i])).map((z) => z.token);
  if (mrtve.length > 0) {
    try {
      await admin.firestore().collection('userSettings').doc(authUid).update({
        fcmTokens: admin.firestore.FieldValue.arrayRemove(...mrtve),
      });
      console.log(`🧹 Odebráno neplatných adres zařízení: ${mrtve.length}`);
    } catch (e) {
      console.warn('⚠️ Neplatné adresy zařízení se nepodařilo odebrat:', e);
    }
  }
  return vysledek;
}

/** Má smysl to zkusit znovu? Jen když nedošlo nikam a aspoň jedno zařízení ještě existuje. */
export const zkusitZnovu = (v: admin.messaging.BatchResponse): boolean =>
  v.successCount === 0 && v.responses.some((r) => !jeMrtvy(r));
