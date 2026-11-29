import express from 'express';
import bodyParser from 'body-parser';
import { fileURLToPath } from 'url';
import path from 'path';

// Importing the modules
import pairRouter from './pair.js';
import qrRouter from './qr.js';
import QRCode from 'qrcode';

const app = express();

// Resolve the current directory path in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8000;

import('events').then(events => {
    events.EventEmitter.defaultMaxListeners = 500;
});

// Middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Never serve node_modules (and block dotfiles like .env)
app.use('/node_modules', (req, res) => res.status(404).end());
app.use(express.static(__dirname, { dotfiles: 'deny' }));

// Health check - ping this URL every 5-10 min (UptimeRobot / cron-job.org)
// so the free Render server doesn't go to sleep
app.get('/health', (req, res) => res.send('ok'));

// Routes
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'pair.html'));
});

app.use('/pair', pairRouter);
app.use('/qr', qrRouter);

app.listen(PORT, () => {
    console.log(`YoutTube: @DEX-BOT-AJOY\n\nGitHub: @DEX-BOT-AJOY\n\nServer running on http://localhost:${PORT}`);
});

export default app;
