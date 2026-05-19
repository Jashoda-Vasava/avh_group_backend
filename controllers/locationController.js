const { executeQuery } = require('../function/executeQuery');
const con = require('../config/database');

// Plain table names — connected to stage_avh_admin
const STATE_TABLE = 'states';
const CITY_TABLE  = 'cities';

/* ══════════════════════════════════════════════════════════════════════════
   STATES — list with search + pagination
   GET /api/location/states?page=1&limit=10&search=
══════════════════════════════════════════════════════════════════════════ */
const listStates = async (req, res) => {
  try {
    const page   = Math.max(1, Number(req.query.page)  || 1);
    const limit  = Math.max(1, Number(req.query.limit) || 10);
    const search = (req.query.search || req.query.name || '').trim();
    const offset = (page - 1) * limit;

    let where = '';
    if (search) {
      where += ` AND name LIKE ${con.escape('%' + search + '%')}`;
    }

    const countRes = await executeQuery(
      `SELECT COUNT(*) AS total FROM ${STATE_TABLE} WHERE 1${where}`
    );
    const total = Number(countRes[0]?.total || 0);

    const rows = await executeQuery(
      `SELECT id, name, country_id
         FROM ${STATE_TABLE}
        WHERE 1${where}
        ORDER BY name ASC
        LIMIT ${offset}, ${limit}`
    );

    return res.json({
      status: true,
      message: 'States fetched',
      data: rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
};

/* ══════════════════════════════════════════════════════════════════════════
   CITIES — list with search + pagination + state_id filter
   GET /api/location/cities?page=1&limit=10&search=&state_id=
══════════════════════════════════════════════════════════════════════════ */
const listCities = async (req, res) => {
  try {
    const page     = Math.max(1, Number(req.query.page)  || 1);
    const limit    = Math.max(1, Number(req.query.limit) || 10);
    const search   = (req.query.search || req.query.name || '').trim();
    const state_id = req.query.state_id || '';
    const offset   = (page - 1) * limit;

    let where = '';
    if (state_id) {
      where += ` AND c.state_id = ${con.escape(state_id)}`;
    }
    if (search) {
      where += ` AND c.city LIKE ${con.escape('%' + search + '%')}`;
    }

    const countRes = await executeQuery(
      `SELECT COUNT(*) AS total FROM ${CITY_TABLE} c WHERE 1${where}`
    );
    const total = Number(countRes[0]?.total || 0);

    const rows = await executeQuery(
      `SELECT c.id, c.city, c.state_id, s.name AS state_name
         FROM ${CITY_TABLE} c
         LEFT JOIN ${STATE_TABLE} s ON s.id = c.state_id
        WHERE 1${where}
        ORDER BY c.city ASC
        LIMIT ${offset}, ${limit}`
    );

    return res.json({
      status: true,
      message: 'Cities fetched',
      data: rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
};

module.exports = { listStates, listCities };
