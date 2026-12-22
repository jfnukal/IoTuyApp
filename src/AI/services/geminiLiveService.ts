// src/AI/services/geminiLiveService.ts
// Gemini HomeMade 2.0 — Live API
// WebSocket streaming: mikrofon → PCM 16kHz → Gemini → PCM 24kHz → reproduktory
// Wake word detection z inputTranscription, function calling, VAD.

import type { Session, LiveServerMessage } from '@google/genai';
import { configService } from '../../services/configService';
import { aiLog } from './aiLogger';
import { executeFunction, SYSTEM_PROMPT } from './geminiApi';
import { toolsDefinition } from '../tools';
import { dnesniDatum } from '../../hooks/useDnes';

// Knihovna je velká (~300 kB) a k zobrazení nástěnky potřeba není → stahuje se až zvlášť
export const loadGenAi = () => import('@google/genai');

// ==================== TYPY ====================

export type LiveState = 'off' | 'dormant' | 'listening' | 'processing' | 'speaking';

export interface GeminiLiveCallbacks {
  onStateChange: (state: LiveState) => void;
  onTranscript: (text: string) => void;       // přepis uživatele
  onResponse: (text: string) => void;         // přepis odpovědi modelu
  onError: (msg: string) => void;
  onAutoOff?: (reason: string) => void;        // auto-vypnutí po nečinnosti / tichých hodinách
  onEnded?: (reason?: string) => void;         // spojení spadlo nebo se start nepovedl → služba je mrtvá
}

// ── Cost-control konfigurace ──────────────────────────────────────────────────
// Tiché hodiny: Gemini se NESPUSTÍ, pokud je čas mimo povolené rozmezí
const QUIET_HOURS_START = 21;  // od 21:00
const QUIET_HOURS_END   = 7;   // do  7:00
// Auto-off: po N minutách dormant bez aktivace → vypne se
const DORMANT_AUTO_OFF_MINUTES = 25;
// Amplitude gate: v dormant módu NEPOSÍLÁME zvuk do Gemini dokud je ticho
// Tím šetříme tokeny — platíme jen za zvuk, ne za ticho
const DORMANT_RMS_THRESHOLD_OPEN  = 0.025;  // nad touto hodnotou → posílej audio
const DORMANT_RMS_THRESHOLD_CLOSE = 0.012;  // pod touto hodnotou po N chuncích → zastav
const DORMANT_SILENCE_CHUNKS_GATE = 100;    // ~800ms ticha → gate zavřen
// Ve stavu 'listening' se posílá všechno, i ticho → bez řeči se vrátíme do dormant.
// Strop platí i když v místnosti pořád někdo mluví (televize).
const LISTEN_IDLE_MS = 30_000;
const LISTEN_MAX_MS = 120_000;
// Po otázce asistenta („Na jaký den?") chvíli posloucháme odpověď i bez „Gemini"
const FOLLOW_UP_IDLE_MS = 12_000;
const FOLLOW_UP_MAX_MS = 30_000;
const FOLLOW_UP_LIMIT = 2;                  // kolikrát po sobě, než je zase potřeba „Gemini"
// Kousky přepisu s delší pauzou už nepatří k sobě
const HEARD_GAP_MS = 5_000;
// ─────────────────────────────────────────────────────────────────────────────

/** Vrátí true pokud jsou aktuálně tiché hodiny */
export function isQuietHours(): boolean {
  const h = new Date().getHours();
  return h >= QUIET_HOURS_START || h < QUIET_HOURS_END;
}

/** Kolik ms zbývá do konce tichých hodin (do nejbližších 7:00) */
export function msUntilQuietHoursEnd(): number {
  const now = new Date();
  const end = new Date(now);
  end.setHours(QUIET_HOURS_END, 0, 0, 0);
  if (end <= now) end.setDate(end.getDate() + 1); // 7:00 už dnes bylo → zítra
  return end.getTime() - now.getTime();
}

// ==================== KONSTANTY ====================

// Gemini 3 Live model (https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-live-preview)
// "High-quality, low-latency Live API model for real-time dialogue and voice-first AI applications"
// Fallback pokud selže: 'gemini-live-2.5-flash-preview' nebo 'gemini-2.0-flash-live-preview-04-09'
const MODEL = 'gemini-3.1-flash-live-preview';

// ── Výběr hlasu ─────────────────────────────────────────────────────────────
// Všech 30 dostupných hlasů (https://ai.google.dev/gemini-api/docs/speech-generation)
// Zkus je postupně, pokud je přízvuk špatný — změň VOICE níže.
//
// Charakter hlasu:
//   Zephyr       — Bright        Puck         — Upbeat
//   Charon       — Informative   Kore         — Firm
//   Fenrir       — Excitable     Leda         — Youthful
//   Orus         — Firm          Aoede        — Breezy       ← původní, špatný přízvuk
//   Callirrhoe   — Easy-going    Autonoe      — Bright
//   Enceladus    — Breathy       Iapetus      — Clear        ← dobrý kandidát pro CZ
//   Umbriel      — Easy-going    Algieba      — Smooth
//   Despina      — Smooth        Erinome      — Clear        ← dobrý kandidát pro CZ
//   Algenib      — Gravelly      Rasalgethi   — Informative
//   Laomedeia    — Upbeat        Achernar     — Soft
//   Alnilam      — Firm          Schedar      — Even
//   Gacrux       — Mature        Pulcherrima  — Forward
//   Achird       — Friendly      Zubenelgenubi— Casual
//   Vindemiatrix — Gentle        Sadachbia    — Lively
//   Sadaltager   — Knowledgeable Sulafat      — Warm
//
// Pro češtinu jsou nejlepší kandidáti: Kore, Iapetus, Erinome, Charon, Sulafat
export const VOICE_KEY = 'gemini.voice';
export const VOICE_DEFAULT = 'Kore';
const getVoice = () => { try { return localStorage.getItem(VOICE_KEY) || VOICE_DEFAULT; } catch { return VOICE_DEFAULT; } };

// Wake word fráze v češtině (Android transkribuje různě)
const WAKE_PHRASES = [
  'gemini', 'hej gemini', 'hey gemini', 'ahoj gemini',
  'hejgemini', 'hegemi', 'hej geminii', 'geminii', 'džemini',
  'ok gemini', 'hele gemini', 'good gemini', 'ej gemini',
];

// Systémový prompt rozšířený o wake-word instrukce
const LIVE_SYSTEM_PROMPT = `${SYSTEM_PROMPT}

WAKE-WORD INSTRUKCE:
Jsi v pohotovostním režimu. Nasloucháš mikrofonu nepřetržitě.
ODPOVÍDEJ POUZE pokud uživatel začne nebo obsahuje slovo "Gemini" nebo "Hej Gemini".
Pokud uživatel mluví bez probuzovacího slova, NEVYDÁVEJ ŽÁDNÝ ZVUK ANI TEXT.
Jakmile zaslechneš "Gemini" + příkaz, okamžitě zpracuj příkaz a odpověz.
`;

// ==================== HELPER: konverze toolsDefinition ====================
// toolsDefinition používá snake_case (function_declarations), Live API chce camelCase
function buildLiveTools() {
  return toolsDefinition.map(td => ({
    functionDeclarations: (td as any).function_declarations ?? (td as any).functionDeclarations ?? [],
  }));
}

// ==================== HELPER: PCM playback ====================

class PcmPlayer {
  private ctx: AudioContext;
  private nextPlayTime = 0;

  constructor() {
    this.ctx = new AudioContext({ sampleRate: 24000 });
  }

  enqueue(base64: string): void {
    try {
      // base64 → binary → Int16Array
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

      // Int16 → Float32
      const int16 = new Int16Array(bytes.buffer);
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768;
      }

      if (float32.length === 0) return;

      const buffer = this.ctx.createBuffer(1, float32.length, 24000);
      buffer.copyToChannel(float32, 0);

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.ctx.destination);

      const startAt = Math.max(this.ctx.currentTime + 0.02, this.nextPlayTime);
      src.start(startAt);
      this.nextPlayTime = startAt + buffer.duration;
    } catch (e) {
      aiLog('WARN', `PcmPlayer.enqueue chyba: ${String(e)}`);
    }
  }

  stop(): void {
    // Zastavíme přehrávání — zavřeme a znovu otevřeme context
    try {
      this.ctx.close();
    } catch (_) { /* ignore */ }
    this.ctx = new AudioContext({ sampleRate: 24000 });
    this.nextPlayTime = 0;
  }

  destroy(): void {
    try { this.ctx.close(); } catch (_) { /* ignore */ }
  }
}

// ==================== HLAVNÍ TŘÍDA ====================

export class GeminiLiveService {
  private callbacks: GeminiLiveCallbacks;
  private session: Session | null = null;
  private micStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private player: PcmPlayer | null = null;
  private state: LiveState = 'off';
  private _destroyed = false;
  private _wsOk = false;   // true po úspěšném onopen, false po onclose/onerror

  // ── Amplitude gate (cost control) ──
  private _silenceGated = false;        // true = audio NEPOSÍLÁME (gate zavřen)
  private _silenceCount = 0;            // počet po sobě jdoucích tichých chunků

  // ── Auto-off timer ──
  private _dormantTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Limit stavu 'listening' ──
  private _listenTimer: ReturnType<typeof setTimeout> | null = null;
  private _listenIdleMs = 0;
  private _listenUntil = 0;

  // ── Návrat do dormant po konci odpovědi ──
  private _returnTimer: ReturnType<typeof setTimeout> | null = null;
  private _followUps = 0;

  private _ended = false;         // spojení spadlo / start se nepovedl → službu už nejde použít
  private _turnOpen = false;      // model ještě nedokončil odpověď (nepřišel turnComplete)
  private _cancelled = false;     // uživatel rozdělanou odpověď zrušil → její funkce neprovádět
  private _interrupted = false;   // uživatel modelu skočil do řeči

  // Přepis uživatele chodí po kouscích (i uprostřed slova) → skládáme je
  private _heard = '';
  private _heardAt = 0;

  // Průběžný přepis modelu
  private modelTranscriptBuf = '';

  constructor(callbacks: GeminiLiveCallbacks) {
    this.callbacks = callbacks;
  }

  // ─────────────────────────────────────────────
  //  PUBLIC API
  // ─────────────────────────────────────────────

  /** Spustí session (mikrofon + WebSocket) */
  async start(): Promise<void> {
    if (this._destroyed) return;
    aiLog('INFO', 'GeminiLive: start()');
    // destroy() může přijít během kteréhokoli await (vypnutí hned po zapnutí, konec tichých
    // hodin v 7:00, dvojí běh efektu ve StrictMode).
    // Co vzniklo před ním, zavřel on sám; co vznikne až po něm, zavírají _openSession/_startMic.
    // Zničená služba pak už nic neotevírá a nic nehlásí.
    try {
      await this._openSession();
      if (this._startAborted()) return;
      // Počkáme krátce — onclose přijde asynchronně těsně po connect()
      await new Promise<void>(r => setTimeout(r, 300));
      if (this._startAborted()) return;
      // Zkontrolujeme, že WebSocket je stále otevřen (mohl selhat s 1011)
      if (!this._wsOk) {
        throw new Error('Session se ihned uzavřela — zkontroluj model a API klíč.');
      }
      await this._startMic();
      if (this._startAborted()) return;
      if (!this._wsOk) throw new Error('Spojení se během spouštění zavřelo.');
      this._setState('dormant');
      this._resetDormantTimer(); // spustíme auto-off odpočet
    } catch (e) {
      if (this._startAborted()) return;   // chyba jen kvůli zničení (třeba zavřený AudioContext)
      const msg = `Nepodařilo se spustit Live API: ${String(e)}`;
      aiLog('ERR', msg);
      this._shutDown();
      this.callbacks.onError(msg);
      this.callbacks.onEnded?.();
    }
  }

  /** Zastaví session a mikrofon */
  stop(): void {
    aiLog('INFO', 'GeminiLive: stop()');
    this._clearTimers();
    this._closeMic();
    this._closeSession();
    this.player?.stop();
    this._setState('off');
  }

  /** Zruší aktuální odpověď (interrupt) */
  cancel(): void {
    if (this.state === 'off') return;
    aiLog('INFO', 'GeminiLive: cancel()');
    this._clearReturnTimer();
    this._cancelled = this._turnOpen;
    this._heard = '';
    this.player?.stop();
    this._setState('dormant');
    this.modelTranscriptBuf = '';
  }

  /** Manuálně aktivuje poslouchání (klik na orb) */
  activateManually(): void {
    if (this.state === 'dormant') {
      aiLog('INFO', 'GeminiLive: manuální aktivace');
      this._activate();
    }
  }

  /** true = spojení skončilo nebo se start nepovedl; je potřeba nová instance */
  isEnded(): boolean {
    return this._ended;
  }

  /** Zničí instanci (cleanup při unmount) */
  destroy(): void {
    this._destroyed = true;
    this._release();
  }

  /** Pustí mikrofon, spojení, přehrávač i časovače */
  private _release(): void {
    this._clearTimers();
    this._closeMic();
    this._closeSession();
    this.player?.destroy();
    this.player = null;
  }

  /** Spojení spadlo nebo se start nepovedl → uklidit a přiznat, že služba neběží */
  private _shutDown(): void {
    this._ended = true;
    this._release();
    this._setState('off');
  }

  // ─────────────────────────────────────────────
  //  PRIVATE: COST CONTROL
  // ─────────────────────────────────────────────

  /** Spustí / resetuje auto-off timer pro dormant režim */
  private _resetDormantTimer(): void {
    this._clearDormantTimer();
    this._dormantTimer = setTimeout(() => {
      if (this._destroyed || this.state === 'off') return;
      if (this.state !== 'dormant') { this._resetDormantTimer(); return; }   // zrovna se mluví → zkusit později
      const mins = DORMANT_AUTO_OFF_MINUTES;
      aiLog('INFO', `GeminiLive: ${mins} min bez aktivace → auto-vypnutí`);
      this.callbacks.onAutoOff?.(`${mins} minut nečinnosti — Gemini se vypnul.`);
      this.stop();
    }, DORMANT_AUTO_OFF_MINUTES * 60 * 1000);
  }

  private _clearDormantTimer(): void {
    if (this._dormantTimer) { clearTimeout(this._dormantTimer); this._dormantTimer = null; }
  }

  private _clearListenTimer(): void {
    if (this._listenTimer) { clearTimeout(this._listenTimer); this._listenTimer = null; }
  }

  private _clearReturnTimer(): void {
    if (this._returnTimer) { clearTimeout(this._returnTimer); this._returnTimer = null; }
  }

  private _clearTimers(): void {
    this._clearDormantTimer();
    this._clearListenTimer();
    this._clearReturnTimer();
  }

  /** Uživatel asistenta oslovil („Gemini" nebo klepnutí na kouli) */
  private _activate(): void {
    this._clearReturnTimer();
    this._resetDormantTimer(); // reset auto-off (uživatel je aktivní)
    this._cancelled = false;
    this._followUps = 0;
    this._listen(LISTEN_IDLE_MS, LISTEN_MAX_MS);
  }

  /** Přejde do 'listening', ale jen na omezenou dobu */
  private _listen(idleMs: number, maxMs: number): void {
    this._silenceGated = false; // otevři gate pro aktivní konverzaci
    this._silenceCount = 0;
    this._listenIdleMs = idleMs;
    this._listenUntil = Date.now() + maxMs;
    this._setState('listening');
    this._armListenTimer();
  }

  private _armListenTimer(): void {
    this._clearListenTimer();
    const ms = Math.max(0, Math.min(this._listenIdleMs, this._listenUntil - Date.now()));
    this._listenTimer = setTimeout(() => {
      if (this._destroyed || this.state !== 'listening') return;
      aiLog('INFO', 'GeminiLive: nikdo nemluví → zpět do dormant');
      this._heard = '';
      this._setState('dormant');
      this._resetDormantTimer();
    }, ms);
  }

  /** RMS amplituda Int16Array — pro silence gate */
  private _rms(int16: Int16Array): number {
    if (int16.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < int16.length; i++) {
      const s = int16[i] / 32768;
      sum += s * s;
    }
    return Math.sqrt(sum / int16.length);
  }

  getState(): LiveState {
    return this.state;
  }

  // ─────────────────────────────────────────────
  //  PRIVATE: SESSION
  // ─────────────────────────────────────────────

  private async _openSession(): Promise<void> {
    const key = await configService.getApiKey('gemini');
    if (this._destroyed) return;   // zničeno během načítání klíče → vůbec se nepřipojujeme
    if (!key) throw new Error('Chybí Gemini API klíč (Firestore: appConfig/apiKeys/gemini)');

    const { GoogleGenAI, Modality, EndSensitivity, StartSensitivity } = await loadGenAi().catch(e => {
      aiLog('ERR', `GeminiLive: knihovna se nenačetla: ${String(e)}`);
      throw new Error('hlasová knihovna se nenačetla — zkontroluj internet nebo obnov stránku.');
    });
    if (this._destroyed) return;

    const ai = new GoogleGenAI({ apiKey: key });

    const voice = getVoice();
    aiLog('INFO', `GeminiLive: připojuji k modelu ${MODEL}, hlas: ${voice}`);

    // Dnešek do instrukce patří až tady: stránka běží na tabletu i přes půlnoc
    const now = new Date().toLocaleString('cs-CZ', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    const systemText = `${LIVE_SYSTEM_PROMPT}
AKTUÁLNÍ DATUM A ČAS: ${now} (dnes je ${dnesniDatum()}). Pro dnešek a zítřek předávej funkcím "today" a "tomorrow".
`;

    // connect() čeká jen na otevření; když se spojení nepovede, nevrátil by se nikdy
    let failOpen: (e: Error) => void = () => {};
    const openFailed = new Promise<never>((_, reject) => { failOpen = reject; });

    const session = await Promise.race([openFailed, ai.live.connect({
      model: MODEL,
      config: {
        responseModalities: [Modality.AUDIO],   // Live API: jen AUDIO; přepis přes outputAudioTranscription
        systemInstruction: { parts: [{ text: systemText }] },
        tools: buildLiveTools() as any,
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
        },
        inputAudioTranscription: {},   // chceme přepis vstupu
        outputAudioTranscription: {},  // chceme přepis výstupu
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
            endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
            prefixPaddingMs: 200,
            silenceDurationMs: 1500,
          },
        },
      },
      callbacks: {
        onopen: () => {
          this._wsOk = true;
          aiLog('INFO', 'GeminiLive: WebSocket otevřen');
        },
        onmessage: (msg: LiveServerMessage) => this._handleMessage(msg),
        onerror: (e: ErrorEvent) => {
          this._wsOk = false;
          aiLog('ERR', `GeminiLive WS error: ${e.message ?? String(e)}`);
          if (this._destroyed) return;   // zničená služba do UI nesahá (stejně jako onclose)
          this.callbacks.onError(`Chyba spojení: ${e.message ?? 'neznámá chyba'}`);
        },
        onclose: (e: CloseEvent) => {
          this._wsOk = false;
          const hint = e.code === 1011
            ? ' (1011 = server error — zkus jiný model nebo zkontroluj API klíč)'
            : e.code === 1008
            ? ' (1008 = policy violation — zkontroluj API klíč / quota)'
            : '';
          aiLog('INFO', `GeminiLive: WS uzavřen (code=${e.code}, reason=${e.reason})${hint}`);
          this.session = null;   // explicitně nullujeme
          failOpen(new Error('spojení se nepodařilo otevřít.'));   // po otevření už nic nedělá
          // Během startu je stav ještě 'off' → tam uklidí a chybu ohlásí start()
          if (!this._destroyed && this.state !== 'off') {
            this._shutDown();
            this.callbacks.onEnded?.('Spojení s Gemini skončilo — klepni na kouli.');
          }
        },
      },
    })]);

    if (this._destroyed) {
      // destroy() přišel během připojování a o session nevěděl → zavřeme ji sami
      try { session.close(); } catch { /* ignore */ }
      return;
    }
    this.session = session;
    aiLog('INFO', 'GeminiLive: session vytvořena');
  }

  private _closeSession(): void {
    if (this.session) {
      try { this.session.close(); } catch (_) { /* ignore */ }
      this.session = null;
    }
  }

  // ─────────────────────────────────────────────
  //  PRIVATE: MIKROFON + WORKLET
  // ─────────────────────────────────────────────

  private async _startMic(): Promise<void> {
    // Požadujeme mono, 16kHz
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: 16000,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (this._destroyed) {
      // destroy() přišel během žádosti o mikrofon a o streamu nevěděl → zastavíme ho sami
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    this.micStream = stream;

    // AudioContext na 16kHz — Chrome bude resamplovate interně
    this.audioCtx = new AudioContext({ sampleRate: 16000 });

    // Načteme AudioWorklet procesor
    await this.audioCtx.audioWorklet.addModule('/ai-pcm-processor.js');
    if (this._destroyed) return;   // mikrofon i AudioContext už zavřel destroy()

    const sourceNode = this.audioCtx.createMediaStreamSource(this.micStream);
    this.workletNode = new AudioWorkletNode(this.audioCtx, 'ai-pcm-processor');

    // Přijímáme Int16 chunky a posíláme do Gemini
    this.workletNode.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      if (!this.session || this._destroyed) return;
      const int16 = new Int16Array(ev.data);

      // ── Amplitude gate: v dormant šetříme tokeny ───────────────────────────
      if (this.state === 'dormant') {
        const rms = this._rms(int16);

        if (rms < DORMANT_RMS_THRESHOLD_CLOSE) {
          // Ticho
          this._silenceCount++;
          if (this._silenceCount >= DORMANT_SILENCE_CHUNKS_GATE && !this._silenceGated) {
            // Přešli jsme do ticha — pauza streamu
            this._silenceGated = true;
            try { this.session.sendRealtimeInput({ audioStreamEnd: true }); } catch (_) {}
          }
          if (this._silenceGated) return; // nepřenášej ticho
        } else if (rms >= DORMANT_RMS_THRESHOLD_OPEN) {
          // Zvuk detekován — otevři gate
          this._silenceCount = 0;
          if (this._silenceGated) {
            this._silenceGated = false;
            // Gemini automaticky resumuje po prvním audio chunku
          }
        }
        // Pokud jsme gated a rms je mezi thresholds — nepřenášej (hystereze)
        if (this._silenceGated) return;
      } else {
        // V aktivním stavu vždy otevřený gate
        this._silenceCount = 0;
        this._silenceGated = false;
      }
      // ── Konec amplitude gate ───────────────────────────────────────────────

      const base64 = btoa(String.fromCharCode(...new Uint8Array(int16.buffer)));
      try {
        this.session.sendRealtimeInput({
          audio: { data: base64, mimeType: 'audio/pcm;rate=16000' },
        });
      } catch (_) {
        // Session může být momentálně uzavřena
      }
    };

    sourceNode.connect(this.workletNode);
    // workletNode NENÍ připojen k destination — chceme jen zpracovávat, ne přehrávat zpět
    aiLog('INFO', 'GeminiLive: mikrofon spuštěn, AudioWorklet aktivní');
  }

  private _closeMic(): void {
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach(t => t.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch (_) { /* ignore */ }
      this.audioCtx = null;
    }
  }

  // ─────────────────────────────────────────────
  //  PRIVATE: MESSAGE HANDLER
  // ─────────────────────────────────────────────

  private async _handleMessage(msg: LiveServerMessage): Promise<void> {
    if (this._destroyed) return;

    const sc = msg.serverContent;

    // ── Přepis vstupu (co uživatel řekl) ──
    if (sc?.inputTranscription?.text) {
      const piece = sc.inputTranscription.text;
      if (piece.trim()) aiLog('INFO', `Transcript: "${piece.trim()}"`);

      if (Date.now() - this._heardAt > HEARD_GAP_MS) this._heard = '';
      this._heardAt = Date.now();
      this._heard = (this._heard + piece).slice(-300);

      // Wake word detekce — v dormant stavu, těsně po konci odpovědi a po skočení do řeči
      const canWake = this.state === 'dormant'
        || (this.state !== 'off' && this._returnTimer !== null)
        || (this.state === 'speaking' && this._interrupted);
      if (canWake && this._containsWakeWord(this._heard)) {
        aiLog('INFO', `Wake word detekován: "${this._fromWakeWord(this._heard)}"`);
        this._activate();
        this.callbacks.onTranscript(this._fromWakeWord(this._heard));
      } else if (this.state !== 'dormant' && this.state !== 'off' && this._heard.trim()) {
        if (this.state === 'listening') this._armListenTimer();
        this.callbacks.onTranscript(this._fromWakeWord(this._heard));
      }
      // Bez wake word v dormant — ignorujeme
      if (sc.inputTranscription.finished) this._heard = '';
    }

    // ── Zvuk od modelu ──
    if (sc?.modelTurn?.parts) {
      this._turnOpen = true;
      let hasAudio = false;
      for (const part of sc.modelTurn.parts) {
        const inlineData = (part as any).inlineData;
        if (inlineData?.data && inlineData.mimeType?.startsWith('audio/')) {
          // Přehráváme audio jen pokud jsme v aktivním stavu
          if (this.state === 'listening' || this.state === 'processing' || this.state === 'speaking') {
            if (!this.player) this.player = new PcmPlayer();
            this.player.enqueue(inlineData.data);
            hasAudio = true;
          }
        }
      }
      if (hasAudio && this.state !== 'speaking') {
        this._heard = '';   // předchozí věta je vyřízená; co přijde teď, je skočení do řeči
        this._setState('speaking');
      }
    }

    // ── Přepis výstupu (co model řekl) ──
    if (sc?.outputTranscription?.text) {
      const text = sc.outputTranscription.text;
      this._turnOpen = true;
      this.modelTranscriptBuf += text;
      // Průběžně aktualizujeme response
      if (this.state === 'processing' || this.state === 'speaking') {
        this.callbacks.onResponse(this.modelTranscriptBuf);
      }
    }

    // ── Konec turnu modelu ──
    if (sc?.turnComplete) {
      aiLog('INFO', 'GeminiLive: turnComplete');
      const reply = this.modelTranscriptBuf;
      // Skočil do řeči a už zase mluví k nám → konec staré odpovědi ho nesmí uspat
      const keepListening = this._interrupted && this.state === 'listening';
      if (!this._interrupted) this._heard = '';
      this._turnOpen = false;
      this._cancelled = false;
      this._interrupted = false;
      if (this.modelTranscriptBuf) {
        this.callbacks.onResponse(this.modelTranscriptBuf);
        this.modelTranscriptBuf = '';
      }
      // Vrátíme se do dormant po krátkém zpoždění (aby se dohrál zvuk)
      this._clearReturnTimer();
      if (!keepListening) this._returnTimer = setTimeout(() => {
        this._returnTimer = null;
        if (this._destroyed || this.state === 'off') return;
        // Přepis odpovědi může dorazit až po turnComplete
        const asked = /\?["“”\s]*$/.test(reply + this.modelTranscriptBuf);
        this.modelTranscriptBuf = '';
        if (asked && this.state === 'speaking' && this._followUps < FOLLOW_UP_LIMIT) {
          this._followUps++;
          this._listen(FOLLOW_UP_IDLE_MS, FOLLOW_UP_MAX_MS);
        } else {
          this._setState('dormant');
        }
      }, 800);
    }

    // ── Interrupted (model byl přerušen) ──
    if (sc?.interrupted) {
      aiLog('INFO', 'GeminiLive: interrupted');
      this.player?.stop();
      this.modelTranscriptBuf = '';
      this._cancelled = false;
      this._interrupted = !sc.turnComplete;   // ve stejné zprávě s koncem už není co hlídat
      if (this.state === 'speaking' && this._containsWakeWord(this._heard)) this._activate();
    }

    // ── Tool calls (function calling) ──
    if (msg.toolCall?.functionCalls?.length) {
      await this._handleToolCalls(msg.toolCall.functionCalls);
    }
  }

  // ─────────────────────────────────────────────
  //  PRIVATE: TOOL CALLING
  // ─────────────────────────────────────────────

  private async _handleToolCalls(
    functionCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>
  ): Promise<void> {
    if (!this.session) return;
    aiLog('INFO', `GeminiLive: tool calls (${functionCalls.length}): ${functionCalls.map(f => f.name).join(', ')}`);
    this._turnOpen = true;
    if (this._cancelled) {
      // Uživatel odpověď zrušil klepnutím → nic nezapisovat a nerozmluvit se znovu
      aiLog('INFO', 'GeminiLive: tool calls neprovedeny — uživatel odpověď zrušil');
      try {
        this.session.sendToolResponse({
          functionResponses: functionCalls.map(fc => ({
            id: fc.id ?? '', name: fc.name ?? '', response: { error: 'Uživatel to zrušil, nic se neprovedlo.' },
          })),
        });
      } catch (e) {
        aiLog('ERR', `sendToolResponse chyba: ${String(e)}`);
      }
      return;
    }
    this._clearReturnTimer();
    this._setState('processing');

    const responses = await Promise.all(
      functionCalls.map(async fc => {
        const name = fc.name ?? '';
        const args = (fc.args ?? {}) as Record<string, any>;
        try {
          const result = await executeFunction(name, args);
          aiLog('INFO', `Tool ${name} → ${result.slice(0, 80)}`);
          return { id: fc.id ?? '', name, response: { output: result } };
        } catch (e) {
          aiLog('ERR', `Tool ${name} chyba: ${String(e)}`);
          return { id: fc.id ?? '', name, response: { error: String(e) } };
        }
      })
    );

    try {
      this.session.sendToolResponse({ functionResponses: responses });
    } catch (e) {
      aiLog('ERR', `sendToolResponse chyba: ${String(e)}`);
    }
  }

  // ─────────────────────────────────────────────
  //  PRIVATE: HELPERS
  // ─────────────────────────────────────────────

  /** true = služba byla během startu zničena → start končí potichu (bez stavu a chyb) */
  private _startAborted(): boolean {
    if (!this._destroyed) return false;
    aiLog('INFO', 'GeminiLive: start přerušen — služba byla mezitím zničena');
    return true;
  }

  private _setState(newState: LiveState): void {
    if (this.state === newState) return;
    aiLog('INFO', `GeminiLive: stav ${this.state} → ${newState}`);
    this.state = newState;
    if (newState !== 'listening') this._clearListenTimer();
    this.callbacks.onStateChange(newState);
  }

  private _containsWakeWord(text: string): boolean {
    const lower = text.toLowerCase().replace(/[,!?.]/g, '').trim();
    return WAKE_PHRASES.some(phrase => lower.includes(phrase));
  }

  /** Text od posledního oslovení — co se mluvilo před ním, do bubliny nepatří */
  private _fromWakeWord(text: string): string {
    const at = Math.max(...['gemini', 'hegemi', 'džemini'].map(w => text.toLowerCase().lastIndexOf(w)));
    return text.slice(Math.max(0, at)).trim();
  }
}
