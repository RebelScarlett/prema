const express = require('express');
const router = express.Router();
const db = require('../db');

/*
  Cross-org event feed — the events homepage.

  Events are only reachable per-org elsewhere; this is the one place that
  looks across every active org. Sorted soonest-first. Distance is left to
  the client (same haversine the board uses) so the Near me / Further away
  split can flip tabs without a refetch.
*/

const DEFAULT_HORIZON_DAYS = 90;

// GET /api/events?days=90&scope=local|global
router.get('/', async (req, res) => {
  const { days, scope } = req.query;

  // Clamp the horizon so a bad query can't ask for the whole table.
  let horizon = parseInt(days, 10);
  if (!Number.isFinite(horizon) || horizon < 1) horizon = DEFAULT_HORIZON_DAYS;
  if (horizon > 365) horizon = 365;

  const viewerId = req.session.userId || null;
  const params = [viewerId, horizon];
  let scopeFilter = '';

  if (scope === 'local' || scope === 'global') {
    params.push(scope);
    scopeFilter = ` AND orgs.scope = $${params.length}`;
  }

  try {
    const result = await db.query(
      `SELECT
         events.id,
         events.title,
         events.description,
         events.starts_at,
         events.location,
         events.latitude,
         events.longitude,
         events.capacity,
         events.type,
         events.org_id,
         orgs.name  AS org_name,
         orgs.slug  AS org_slug,
         orgs.scope AS org_scope,
         COUNT(DISTINCT event_rsvps.id)::int AS rsvp_count,
         BOOL_OR(event_rsvps.user_id = $1) AS is_attending
       FROM events
       JOIN orgs ON events.org_id = orgs.id
       LEFT JOIN event_rsvps ON event_rsvps.event_id = events.id
       WHERE events.is_removed = FALSE
         AND orgs.is_removed = FALSE
         AND orgs.status = 'active'
         AND events.starts_at IS NOT NULL
         AND events.starts_at >= NOW()
         AND events.starts_at < NOW() + ($2 || ' days')::interval
         ${scopeFilter}
       GROUP BY events.id, orgs.name, orgs.slug, orgs.scope
       ORDER BY events.starts_at ASC`,
      params
    );

    res.json({ events: result.rows });

  } catch (err) {
    console.error('Get events error:', err.message);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

module.exports = router;
