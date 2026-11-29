import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import pino from 'pino';
import {
    makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    Browsers,
    jidNormalizedUser,
    fetchLatestBaileysVersion,
    delay,
    DisconnectReason,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';

const router = express.Router();

// Sessions live OUTSIDE the project folder, so express.static can never serve creds.json
const QR_SESSIONS_ROOT = path.join(os.tmpdir(), 'dexaj-qr-sessions');
const QR_TIMEOUT_MS = 30 * 1000;        // give up if WhatsApp never returns a QR
const SCAN_TIMEOUT_MS = 2 * 60 * 1000;  // give up if the QR is never scanned
const MAX_RECONNECTS = 5;

function removeFile(FilePath) {
    try {
        if (!fs.existsSync(FilePath)) return false;
        fs.rmSync(FilePath, { recursive: true, force: true });
        return true;
    } catch (e) {
        console.error('Error removing file:', e);
        return false;
    }
}

router.get('/', async (req, res) => {
    const sessionId = crypto.randomBytes(8).toString('hex');
    const dirs = path.join(QR_SESSIONS_ROOT, `session_${sessionId}`);
    fs.mkdirSync(dirs, { recursive: true });

    const st = {
        sock: null,
        closed: false,
        paired: false,
        sent: false,
        qrSent: false,
        reconnects: 0,
        qrTimer: null,
        scanTimer: null,
    };

    function fail(status, message) {
        if (!res.headersSent) res.status(status).send({ code: message });
    }

    // Close the socket (WITHOUT logging out, so the creds we sent stay valid) and delete the session folder.
    function cleanup() {
        if (st.closed) return;
        st.closed = true;
        clearTimeout(st.qrTimer);
        clearTimeout(st.scanTimer);
        try {
            st.sock?.ev?.removeAllListeners('connection.update');
            st.sock?.end?.(undefined);
        } catch (e) { /* ignore */ }
        removeFile(dirs);
    }

    st.qrTimer = setTimeout(() => {
        if (!st.qrSent) {
            fail(408, 'QR generation timeout');
            cleanup();
        }
    }, QR_TIMEOUT_MS);

    st.scanTimer = setTimeout(() => {
        if (!st.sent) {
            console.log('⏱️ QR not scanned in time, cleaning up');
            fail(408, 'QR expired. Please generate a new one.');
            cleanup();
        }
    }, SCAN_TIMEOUT_MS);

    async function sendSession(sock) {
        if (st.sent) return;
        st.sent = true;
        console.log('✅ Connected successfully! Sending session file...');

        try {
            await delay(2000); // let creds.json finish writing to disk
            const sessiondexaj = fs.readFileSync(path.join(dirs, 'creds.json'));

            const meId = sock.authState.creds.me?.id;
            if (!meId) {
                console.log('❌ Could not determine user JID to send session file');
                return;
            }
            const userJid = jidNormalizedUser(meId);

            // Session file first (most important)
            await sock.sendMessage(userJid, {
                document: sessiondexaj,
                mimetype: 'application/json',
                fileName: 'creds.json',
            });
            console.log('📄 Session file sent successfully to', userJid);

            // Extras - a failure here must never block the session file
            try {
                await sock.sendMessage(userJid, {
                    image: { url: 'https://img.youtube.com/vi/-oz_u1iMgf8/maxresdefault.jpg' },
                    caption: `🎬 *DEX-AJ-BOT V2.0 Full Setup Guide!*\n\n🚀 Bug Fixes + New Commands + Fast AI Chat\n📺 Watch Now: https://youtube.com/@DEX-BOT-AJOY`,
                });
            } catch (e) {
                console.error('Guide image failed (ignored):', e?.message || e);
            }

            try {
                await sock.sendMessage(userJid, {
                    text: `⚠️Do not share this file with anybody⚠️\n \n┌┤✑  Thanks for using DEX-AJ-BOT\n│└────────────┈ ⳹        \n│©2026 Mr Ajoy Hacker \n└─────────────────┈ ⳹\n\n`,
                });
            } catch (e) {
                console.error('Warning message failed (ignored):', e?.message || e);
            }

            await delay(1000);
        } catch (error) {
            console.error('Error sending session file:', error);
        } finally {
            console.log('🧹 Cleaning up session...');
            cleanup();
        }
    }

    async function connect() {
        if (st.closed) return;

        try {
            const { state, saveCreds } = await useMultiFileAuthState(dirs);
            const { version } = await fetchLatestBaileysVersion();
            const logger = pino({ level: 'fatal' }).child({ level: 'fatal' });

            const sock = makeWASocket({
                version,
                logger,
                browser: Browsers.windows('Chrome'),
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, logger),
                },
                markOnlineOnConnect: false,
                generateHighQualityLinkPreview: false,
                defaultQueryTimeoutMs: 60000,
                connectTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
                retryRequestDelayMs: 250,
                maxRetries: 5,
            });
            st.sock = sock;

            sock.ev.on('creds.update', saveCreds);

            sock.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect, qr, isNewLogin } = update;
                if (st.closed) return;

                if (isNewLogin) {
                    st.paired = true;
                    console.log('🔐 QR scanned - new login');
                }

                // Only the first QR is returned to the browser
                if (qr && !st.qrSent) {
                    st.qrSent = true;
                    clearTimeout(st.qrTimer);
                    console.log('🟢 QR Code Generated! Scan it with your WhatsApp app.');
                    try {
                        const qrDataURL = await QRCode.toDataURL(qr, {
                            errorCorrectionLevel: 'M',
                            type: 'image/png',
                            margin: 1,
                            color: { dark: '#000000', light: '#FFFFFF' },
                        });
                        if (!res.headersSent) {
                            res.send({
                                qr: qrDataURL,
                                message: 'QR Code Generated! Scan it with your WhatsApp app.',
                                instructions: [
                                    '1. Open WhatsApp on your phone',
                                    '2. Go to Settings > Linked Devices',
                                    '3. Tap "Link a Device"',
                                    '4. Scan the QR code above',
                                    '5. QR expires in about 1 minute - if it fails, switch tab and generate again',
                                ],
                            });
                        }
                    } catch (qrError) {
                        console.error('Error generating QR code:', qrError);
                        fail(500, 'Failed to generate QR code');
                        cleanup();
                        return;
                    }
                }

                if (connection === 'open') {
                    await sendSession(sock);
                    return;
                }

                if (connection === 'close') {
                    if (st.sent) return;

                    const statusCode = lastDisconnect?.error?.output?.statusCode;
                    const isPaired = st.paired || !!sock.authState.creds.account;

                    if (statusCode === DisconnectReason.loggedOut) {
                        console.log('🔐 Logged out - need new QR code');
                        fail(401, 'Logged out. Please generate a new QR.');
                        cleanup();
                        return;
                    }

                    // After scanning, WhatsApp forces a restart (515) - reconnect with the saved creds
                    if (isPaired || statusCode === DisconnectReason.restartRequired) {
                        if (st.reconnects >= MAX_RECONNECTS) {
                            console.log('❌ Max reconnect attempts reached');
                            fail(503, 'Connection failed after multiple attempts');
                            cleanup();
                            return;
                        }
                        st.reconnects++;
                        console.log(`🔄 Restarting after scan (${st.reconnects}/${MAX_RECONNECTS})...`);
                        await delay(1000);
                        connect();
                        return;
                    }

                    // Not scanned yet and the connection died: stop and clean up
                    console.log(`❌ Connection closed before scan (status ${statusCode}). Stopping.`);
                    fail(503, 'Connection closed. Please try again.');
                    cleanup();
                }
            });
        } catch (err) {
            console.error('Error initializing session:', err);
            fail(503, 'Service Unavailable');
            cleanup();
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

export default router;
