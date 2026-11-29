import express from 'express';
import bodyParser from 'body-parser';
import { fileURLToPath } from 'url';
import path from 'path';

// Importing the modules
import pairRouter from './pair.js';
import qrRouter from './qr.js';

const app = express();

// Resolve the current directory path in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8000;

import('events').then(events => {
    events.EventEmitter.defaultMaxListeners = 500;
});

// Render runs behind a proxy -> needed to see the real visitor IP (used by the rate limiter)
app.set('trust proxy', 1);

// Simple in-memory rate limiter (stops spam / WhatsApp "too many attempts" blocks)
function rateLimit({ windowMs, max }) {
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [ip, times] of hits) {
            const keep = times.filter((t) => now - t < windowMs);
            if (keep.length) hits.set(ip, keep);
            else hits.delete(ip);
        }
    }, windowMs).unref();

    return (req, res, next) => {
        const now = Date.now();
        const times = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
        if (times.length >= max) {
            return res.status(429).send({ code: 'Too many attempts. Please wait a few minutes and try again.' });
        }
        times.push(now);
        hits.set(req.ip, times);
        next();
    };
}

// Middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// SECURITY: the old code did express.static(__dirname), which made EVERY file of the project
// downloadable (e.g. /mega.js with the Mega password). pair.html uses no local assets,
// so we only serve that one page.

// Health check - ping this URL every 5-10 min (UptimeRobot / cron-job.org)
// so the free Render server doesn't go to sleep
app.get('/health', (req, res) => res.send('ok'));

// Routes
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'pair.html'));
});

const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 8 });
app.use('/pair', limiter, pairRouter);
app.use('/qr', limiter, qrRouter);

app.listen(PORT, () => {
    console.log(`YoutTube: @DEX-BOT-AJOY\n\nGitHub: @DEX-BOT-AJOY\n\nServer running on http://localhost:${PORT}`);
});

export default app;
