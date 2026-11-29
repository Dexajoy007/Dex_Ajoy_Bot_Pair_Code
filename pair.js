import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import pino from 'pino';
import {
    makeWASocket,
    useMultiFileAuthState,
    delay,
    makeCacheableSignalKeyStore,
    Browsers,
    jidNormalizedUser,
    fetchLatestBaileysVersion,
    DisconnectReason,
} from '@whiskeysockets/baileys';
import * as apn from 'awesome-phonenumber';

const router = express.Router();

// ───────────────────────── CONFIG ─────────────────────────
// FIXED pairing code - always DEXAJ007 (WhatsApp shows it as DEXA-J007).
// Exactly 8 characters (A-Z / 0-9). Intentionally NOT configurable from env, so it can never change by accident.
const PAIR_CODE = 'DEXAJ007';

// Sessions are stored OUTSIDE the project folder, so express.static can never serve creds.json
const SESSIONS_ROOT = path.join(os.tmpdir(), 'dexaj-sessions');
const PAIR_TIMEOUT_MS = 3 * 60 * 1000;   // give up if user never completes pairing
const CODE_TIMEOUT_MS = 40 * 1000;       // give up if WhatsApp never returns a code
const MAX_RECONNECTS = 5;

// number -> { sock, timer, closed, paired, sent, codeSent, reconnects }
const activeSessions = new Map();

// Returns the number in E.164 form without '+', or null if invalid.
// Works with awesome-phonenumber v5+ (parsePhoneNumber) and older versions (default export).
function normalizeNumber(digits) {
    try {
        if (typeof apn.parsePhoneNumber === 'function') {
            const p = apn.parsePhoneNumber('+' + digits);
            return p?.valid ? String(p.number.e164).replace('+', '') : null;
        }
        const legacy = apn.default;
        const p = legacy('+' + digits);
        return p.isValid() ? p.getNumber('e164').replace('+', '') : null;
    } catch (e) {
        console.error('Phone validation error:', e);
        return null;
    }
}

function removeFile(FilePath) {
    try {
        if (!fs.existsSync(FilePath)) return false;
        fs.rmSync(FilePath, { recursive: true, force: true });
    } catch (e) {
        console.error('Error removing file:', e);
    }
}

function withTimeout(promise, ms, message) {
    let t;
    const timeout = new Promise((_, reject) => {
        t = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

function cleanup(num, dirs) {
    const s = activeSessions.get(num);
    if (s) {
        s.closed = true;
        clearTimeout(s.timer);
        try {
            s.sock?.ev?.removeAllListeners('connection.update');
            s.sock?.end?.(undefined);
        } catch (e) { /* ignore */ }
        activeSessions.delete(num);
    }
    removeFile(dirs);
}

router.get('/', async (req, res) => {
    // 1) Validate the number FIRST (old code used the raw query as a folder name - unsafe + crashed when empty)
    const digits = String(req.query.number || '').replace(/[^0-9]/g, '');
    if (!digits) {
        return res.status(400).send({ code: 'Please enter your WhatsApp number with country code (e.g., 919876543210).' });
    }

    const num = normalizeNumber(digits);
    if (!num) {
        return res.status(400).send({
            code: 'Invalid phone number. Please enter your full international number (e.g., 15551234567 for US, 919876543210 for India) without + or spaces.',
        });
    }
    const dirs = path.join(SESSIONS_ROOT, num);

    // 2) Kill any earlier attempt for the same number (stops duplicate sockets / code regeneration)
    cleanup(num, dirs);
    fs.mkdirSync(SESSIONS_ROOT, { recursive: true });

    const st = {
        sock: null,
        timer: null,
        closed: false,
        paired: false,
        sent: false,
        codeSent: false,
        reconnects: 0,
    };
    activeSessions.set(num, st);
    st.timer = setTimeout(() => {
        console.log(`⏱️ Pairing timeout for ${num}, cleaning up`);
        fail(503, 'Pairing timed out. Please generate a new code.');
        cleanup(num, dirs);
    }, PAIR_TIMEOUT_MS);

    function fail(status, message) {
        if (!res.headersSent) res.status(status).send({ code: message });
    }

    async function sendSession(dexaj) {
        if (st.sent) return;
        st.sent = true;
        console.log('✅ Connected successfully! Sending session file...');

        try {
            await delay(2000); // let creds.json finish writing to disk
            const credsPath = path.join(dirs, 'creds.json');
            const sessiondexaj = fs.readFileSync(credsPath);
            const userJid = jidNormalizedUser(num + '@s.whatsapp.net');

            // Session file (most important - sent first)
            await dexaj.sendMessage(userJid, {
                document: sessiondexaj,
                mimetype: 'application/json',
                fileName: 'creds.json',
            });
            console.log('📄 Session file sent successfully');

            // Optional extras - a failure here must never block the session file
            try {
                await dexaj.sendMessage(userJid, {
                    image: { url: 'https://img.youtube.com/vi/-oz_u1iMgf8/maxresdefault.jpg' },
                    caption: `🎬 *DEX-AJ-BOT V2.0 Full Setup Guide!*\n\n🚀 Bug Fixes + New Commands + Fast AI Chat\n📺 Watch Now: https://youtube.com/@DEX-BOT-AJOY`,
                });
            } catch (e) {
                console.error('Guide image failed (ignored):', e?.message || e);
            }

            try {
                await dexaj.sendMessage(userJid, {
                    text: `⚠️Do not share this file with anybody⚠️\n \n┌┤✑  Thanks for using DEX-AJ-BOT\n│└────────────┈ ⳹        \n│©2026 Mr Ajoy Hacker \n└─────────────────┈ ⳹\n\n`,
                });
            } catch (e) {
                console.error('Warning message failed (ignored):', e?.message || e);
            }

            console.log('🧹 Cleaning up session...');
            await delay(1000);
        } catch (error) {
            console.error('❌ Error sending session:', error);
        } finally {
            cleanup(num, dirs);
            console.log('🎉 Process completed');
        }
    }

    async function connect() {
        if (st.closed) return;

        try {
            const { state, saveCreds } = await useMultiFileAuthState(dirs);
            const { version } = await fetchLatestBaileysVersion();
            const logger = pino({ level: 'fatal' }).child({ level: 'fatal' });

            // NOTE: variable names can't contain "-", so the socket is called `dexaj`
            const dexaj = makeWASocket({
                version,
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, logger),
                },
                printQRInTerminal: false,
                logger,
                browser: Browsers.windows('Chrome'),
                markOnlineOnConnect: false,
                generateHighQualityLinkPreview: false,
                defaultQueryTimeoutMs: 60000,
                connectTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
                retryRequestDelayMs: 250,
                maxRetries: 5,
            });
            st.sock = dexaj;

            // Register BEFORE requesting the pair code so no creds update is ever missed
            dexaj.ev.on('creds.update', saveCreds);

            dexaj.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect, isNewLogin, isOnline } = update;
                if (st.closed) return;

                if (isNewLogin) {
                    st.paired = true;
                    console.log('🔐 New login via pair code');
                }
                if (isOnline) console.log('📶 Client is online');

                if (connection === 'open') {
                    await sendSession(dexaj);
                    return;
                }

                if (connection === 'close') {
                    if (st.sent) return;

                    const statusCode = lastDisconnect?.error?.output?.statusCode;
                    const isPaired = st.paired || !!dexaj.authState.creds.account;

                    if (statusCode === DisconnectReason.loggedOut) {
                        console.log('❌ Logged out from WhatsApp. Generate a new pair code.');
                        fail(401, 'Logged out. Please generate a new code.');
                        cleanup(num, dirs);
                        return;
                    }

                    // After the user enters the code WhatsApp forces a restart (515) - reconnect with saved creds.
                    if (isPaired || statusCode === DisconnectReason.restartRequired) {
                        if (st.reconnects >= MAX_RECONNECTS) {
                            console.log('❌ Too many reconnects, giving up');
                            cleanup(num, dirs);
                            return;
                        }
                        st.reconnects++;
                        console.log(`🔁 Restarting connection after pairing (${st.reconnects}/${MAX_RECONNECTS})...`);
                        await delay(500);
                        connect();
                        return;
                    }

                    // Not paired yet: DO NOT restart. The old code restarted here, which generated a NEW
                    // pair code each time and invalidated the code the user was typing.
                    console.log(`⚠️ Connection closed before pairing (status ${statusCode}). Stopping.`);
                    fail(503, 'Connection closed. Please try again.');
                    cleanup(num, dirs);
                }
            });

            // Ask for a pairing code only once, and only if this device isn't linked yet
            if (!dexaj.authState.creds.registered && !st.codeSent) {
                st.codeSent = true;
                await delay(3000); // let the socket settle before requesting the code

                try {
                    let code = await withTimeout(
                        dexaj.requestPairingCode(num, PAIR_CODE),
                        CODE_TIMEOUT_MS,
                        'Pairing code request timed out'
                    );

                    if (code !== PAIR_CODE) {
                        // Only happens with an old Baileys that ignores custom codes. Show the real code so pairing still works.
                        console.warn('⚠️ Baileys returned a different code - update @whiskeysockets/baileys to ^6.7.21 or newer.');
                    }

                    code = code?.match(/.{1,4}/g)?.join('-') || code;
                    console.log({ num, code });
                    if (!res.headersSent) res.send({ code });
                } catch (error) {
                    console.error('Error requesting pairing code:', error);
                    fail(503, 'Failed to get pairing code. Please check your phone number and try again.');
                    cleanup(num, dirs);
                }
            }
        } catch (err) {
            console.error('Error initializing session:', err);
            fail(503, 'Service Unavailable');
            cleanup(num, dirs);
        }
    }

    await connect();
});

// Keep the server alive on known harmless Baileys errors
process.on('uncaughtException', (err) => {
    const e = String(err);
    const ignorable = [
        'conflict',
        'not-authorized',
        'Socket connection timeout',
        'rate-overlimit',
        'Connection Closed',
        'Timed Out',
        'Value not found',
        'Stream Errored',
        'statusCode: 515',
        'statusCode: 503',
    ];
    if (ignorable.some((s) => e.includes(s))) return;
    console.log('Caught exception: ', err);
});

process.on('unhandledRejection', (reason) => {
    console.log('Unhandled rejection: ', reason);
});

export default router;
