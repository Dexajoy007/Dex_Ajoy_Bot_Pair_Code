import express from 'express';
import { rateLimit } from './lib/limit.js';
import { startAttempt, getAttempt, publicState, LinkError } from './lib/linker.js';

const router = express.Router();

const createLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: Number(process.env.RATE_MAX) || 8 });
const statusLimit = rateLimit({ windowMs: 60 * 1000, max: 90 });

const INSTRUCTIONS = [
    '1. Open WhatsApp on your phone',
    '2. Go to Settings > Linked Devices',
    '3. Tap "Link a Device"',
    '4. Scan the QR code above',
    '5. The QR refreshes by itself - keep this page open until it says Linked',
];

// Page polls this: it returns the newest QR (WhatsApp rotates it) and tells when the device is linked.
router.get('/status', statusLimit, (req, res) => {
    const a = getAttempt(req.query.id);
    if (!a || a.mode !== 'qr') return res.status(404).send({ status: 'gone', message: 'QR not found. Please generate a new one.' });
    res.set('Cache-Control', 'no-store').send(publicState(a));
});

router.get('/', createLimit, async (req, res) => {
    try {
        const a = await startAttempt({ mode: 'qr' });
        res.set('Cache-Control', 'no-store').send({
            ...publicState(a),
            message: 'QR Code Generated! Scan it with your WhatsApp app.',
            instructions: INSTRUCTIONS,
        });
    } catch (e) {
        if (!(e instanceof LinkError)) console.error('QR route error:', e?.message || e);
        res.status(e?.status || 503).send({ code: e instanceof LinkError ? e.message : 'Service Unavailable' });
    }
});

export default router;
