import express from 'express';
import { fileURLToPath } from 'url';
import path from 'path';
import { EventEmitter } from 'events';

import pairRouter from './pair.js';
import qrRouter from './qr.js';
import { stats, shutdownAll } from './lib/linker.js';

EventEmitter.defaultMaxListeners = 500;

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8000;

app.disable('x-powered-by');
// Render runs behind a proxy -> needed to see the real visitor IP (used by the rate limiter)
app.set('trust proxy', 1);

app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// SECURITY: never use express.static(__dirname) here - it would make every project file
// downloadable. pair.html uses no local assets, so only that one page is served.

// Health check - ping this URL every 5-10 min (UptimeRobot / cron-job.org)
// so the free Render server doesn't go to sleep
app.get('/health', (req, res) => res.send('ok'));
app.get('/stats', (req, res) => res.send({ ok: true, uptime: Math.round(process.uptime()), ...stats() }));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'pair.html'));
});

app.use('/pair', pairRouter);
app.use('/qr', qrRouter);

app.use((req, res) => res.status(404).send({ code: 'Not found' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    console.error('Request error:', err?.message || err);
    if (!res.headersSent) res.status(500).send({ code: 'Service Unavailable' });
});

// Keep the server alive on known harmless socket errors (registered ONCE here, not in every route file)
const IGNORABLE = [
    'conflict', 'not-authorized', 'Socket connection timeout', 'rate-overlimit', 'Connection Closed',
    'Timed Out', 'Value not found', 'Stream Errored', 'statusCode: 515', 'statusCode: 503',
];
process.on('uncaughtException', (err) => {
    if (IGNORABLE.some((s) => String(err).includes(s))) return;
    console.log('Caught exception: ', err);
});
process.on('unhandledRejection', (reason) => {
    if (IGNORABLE.some((s) => String(reason).includes(s))) return;
    console.log('Unhandled rejection: ', reason);
});

const server = app.listen(PORT, () => {
    console.log(`YoutTube: @DEX-BOT-AJOY\n\nGitHub: @DEX-BOT-AJOY\n\nServer running on http://localhost:${PORT}`);
});

// Render sends SIGTERM on every redeploy - close sockets and temp sessions cleanly
for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
        shutdownAll();
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 3000).unref();
    });
}

export { server };
export default app;
