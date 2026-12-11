const express = require('express');
const session = require('express-session');
const cors = require('cors');
require('dotenv').config({ path: require('path').resolve(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 3000;

const db = require('./db');
const authRoutes = require('./routes/auth');
const postRoutes = require('./routes/posts');
const messageRoutes = require('./routes/messages');
const userRoutes = require('./routes/users');
const orgRoutes = require('./routes/orgs');
const eventRoutes = require('./routes/events');
const adminRoutes = require('./routes/admin');
const path = require('path');
const fs = require('fs');
const uploadRoutes = require('./routes/uploads');
const Stripe = require('stripe');
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);


// Behind nginx (prod) or cloudflared (test) — trust X-Forwarded-Proto so
// secure cookies work when TLS ends at the proxy.
app.set('trust proxy', 1);

// Middleware
// Allowed origins: local dev servers plus FRONTEND_URL and any extra
// comma-separated CORS_ORIGINS (e.g. https://prema.red,https://www.prema.red).
const allowedOrigins = [
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  process.env.FRONTEND_URL,
  ...(process.env.CORS_ORIGINS || '').split(','),
].map(o => (o || '').trim()).filter(Boolean);

app.use(cors({
  origin: [...new Set(allowedOrigins)],
  credentials: true
}));

// Stripe webhook MUST be mounted before express.json() — needs raw body for signature verification
const webhookRoutes = require('./routes/webhooks');
app.use('/api/webhooks', express.raw({ type: 'application/json' }), webhookRoutes);

app.use(express.json());

const uploadsDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);
app.use('/uploads', express.static(uploadsDir));

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    // Set COOKIE_SECURE=true on prema.red and dev.prema.red (HTTPS); leave unset locally.
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: 'lax',
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 * 30 // 30 days
  }
}));

app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);
app.use('/api', messageRoutes);
app.use('/api/users', userRoutes);
app.use('/api/orgs', orgRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/upload', uploadRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Prema backend is running' });
});

// Start server
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
