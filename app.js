const express = require('express');
const path = require('path');
const cors = require('cors');
const fileUpload = require('express-fileupload');

const initializeRoutesApi = require('./routes/routes_api.js');
const productRoutes = require('./routes/product_routes.js');
const inventoryRoutes = require('./routes/inventory_routes.js');
const orderRoutes = require('./routes/order_routes.js');
const analyticsRoutes = require('./routes/analytics_routes.js');
const adminRoutes = require('./routes/admin_routes.js');
const gstRoutes = require('./routes/gst_routes.js');
const platformRoutes = require('./routes/platform_routes.js');
const blogRoutes = require('./routes/blog_routes.js');
const locationController = require('./controllers/locationController.js');
const ejs = require('ejs');

const app = express();

/* ─────────────────────────────────────────────────────────────
   ✅ CORS CONFIG (CLEAN + SAFE)
───────────────────────────────────────────────────────────── */

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:5173',
  'http://127.0.0.1:3000'
];

const corsOptions = {
  origin: function (origin, callback) {
    console.log("Request Origin:", origin);

    // allow requests with no origin (mobile apps, postman)
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    } else {
      return callback(new Error(`CORS blocked: ${origin}`));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Platform', 'X-Platform-Id', 'X-Access-Token'],
  credentials: false,
  optionsSuccessStatus: 204
};

app.use(cors(corsOptions));

// ✅ handle preflight requests
app.options(/.*/, cors(corsOptions));

/* ─────────────────────────────────────────────────────────────
   ✅ MIDDLEWARE
───────────────────────────────────────────────────────────── */

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(fileUpload());

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static('public'));
app.use('/assets', express.static('assets'));

/* ─────────────────────────────────────────────────────────────
   ✅ HEALTH CHECK
───────────────────────────────────────────────────────────── */

app.get('/health', (req, res) => {
  res.status(200).send('Server is healthy');
});

/* ─────────────────────────────────────────────────────────────
   ✅ API ROUTES
───────────────────────────────────────────────────────────── */

app.use('/api/avh/', initializeRoutesApi);
app.use('/api/products', productRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/gst', gstRoutes);
app.use('/api/platforms', platformRoutes);
app.use('/api/blogs', blogRoutes);
app.get('/api/location/states', locationController.listStates);
app.get('/api/location/cities', locationController.listCities);

/* ─────────────────────────────────────────────────────────────
   ✅ ERROR HANDLER
───────────────────────────────────────────────────────────── */

app.use((error, req, res, next) => {
  console.error("ERROR:", error.message);

  res.status(error.status || 500).json({
    success: false,
    message: error.message || "Internal Server Error"
  });
});
  
module.exports = app;
