import express from 'express';
import * as apn from 'awesome-phonenumber';
import { rateLimit } from './lib/limit.js';
import { startAttempt, getAttempt, publicState, LinkError } from './lib/linker.js';

const router = express.Router();

const createLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: Number(process.env.RATE_MAX) || 8 });
const statusLimit = rateLimit({ windowMs: 60 * 1000, max: 90 });

// Returns the number in E.164 form without '+', or null if invalid.
// Works with awesome-phonenumber v5+ (parsePhoneNumber) and older versions (default export).
export function normalizeNumber(digits) {
    try {
        if (typeof apn.parsePhoneNumber === 'function') {
            const p = apn.parsePhoneNumber('+' + digits);
            return p?.valid ? String(p.number.e164).replace('+', '') : null;
        }
        const legacy = apn.default;
        const p = legacy('+' + digits);
        return p.isValid() ? p.getNumber('e164').replace('+', '') : null;
    } catch (e) {
        console.error('Phone validation error:', e?.message || e);
        return null;
    }
}

// Page polls this to know when the device is linked. The id is random, so nobody can look up another person's number.
router.get('/status', statusLimit, (req, res) => {
    const a = getAttempt(req.query.id);
    if (!a || a.mode !== 'pair') return res.status(404).send({ status: 'gone', message: 'Session not found. Please generate a new code.' });
    res.set('Cache-Control', 'no-store').send(publicState(a));
});

router.get('/', createLimit, async (req, res) => {
    const digits = String(req.query.number || '').replace(/[^0-9]/g, '').slice(0, 20);
    if (!digits) {
        return res.status(400).send({ code: 'Please enter your WhatsApp number with country code (e.g., 919876543210).' });
    }
    const number = normalizeNumber(digits);
    if (!number) {
        return res.status(400).send({
            code: 'Invalid phone number. Please enter your full international number (e.g., 14155552671 for US, 919876543210 for India) without + or spaces.',
        });
    }

    try {
        const a = await startAttempt({ mode: 'pair', number });
        res.set('Cache-Control', 'no-store').send(publicState(a));
    } catch (e) {
        if (!(e instanceof LinkError)) console.error('Pair route error:', e?.message || e);
        res.status(e?.status || 503).send({ code: e instanceof LinkError ? e.message : 'Service Unavailable' });
    }
});

export default router;
