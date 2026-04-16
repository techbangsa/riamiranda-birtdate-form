require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3001;

// --- Configuration ---
const SHOPIFY_STORE = process.env.SHOPIFY_STORE;
const SHOPIFY_ADMIN_ACCESS_TOKEN = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
const SHOPIFY_GRAPHQL_URL = `https://${SHOPIFY_STORE}/admin/api/2026-01/graphql.json`;

// --- CORS Setup ---
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (curl, Postman, server-to-server)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    methods: ['POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  })
);

app.use(express.json());

// --- Health Check ---
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// --- Save Birthdate Endpoint ---
app.post('/api/birthdate', async (req, res) => {
  try {
    const { customerId, birthdate } = req.body;

    // Validate required fields
    if (!customerId || !birthdate) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: customerId and birthdate',
      });
    }

    // Validate birthdate format (DD-MM-YYYY)
    const dateRegex = /^\d{2}-\d{2}-\d{4}$/;
    if (!dateRegex.test(birthdate)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid date format. Expected DD-MM-YYYY',
      });
    }

    // Validate the date is actually valid
    const [day, month, year] = birthdate.split('-').map(Number);
    const dateObj = new Date(year, month - 1, day);
    if (
      dateObj.getFullYear() !== year ||
      dateObj.getMonth() !== month - 1 ||
      dateObj.getDate() !== day
    ) {
      return res.status(400).json({
        success: false,
        error: 'Invalid date values',
      });
    }

    // Ensure the customer ID is in the GID format
    const customerGid = customerId.toString().startsWith('gid://')
      ? customerId
      : `gid://shopify/Customer/${customerId}`;

    // GraphQL mutation to update customer metafield
    const mutation = `
      mutation customerUpdate($input: CustomerInput!) {
        customerUpdate(input: $input) {
          customer {
            id
            metafield(namespace: "custom", key: "birthdate") {
              id
              value
            }
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const variables = {
      input: {
        id: customerGid,
        metafields: [
          {
            namespace: 'custom',
            key: 'birthdate',
            value: birthdate,
            type: 'single_line_text_field',
          },
        ],
      },
    };

    // Call Shopify Admin GraphQL API
    const response = await fetch(SHOPIFY_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': SHOPIFY_ADMIN_ACCESS_TOKEN,
      },
      body: JSON.stringify({ query: mutation, variables }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Shopify API HTTP error:', response.status, errorText);
      return res.status(502).json({
        success: false,
        error: 'Failed to communicate with Shopify API',
      });
    }

    const data = await response.json();

    // Check for GraphQL errors
    if (data.errors) {
      console.error('Shopify GraphQL errors:', JSON.stringify(data.errors));
      return res.status(502).json({
        success: false,
        error: 'Shopify API returned errors',
        details: data.errors,
      });
    }

    // Check for user errors from the mutation
    const userErrors = data.data?.customerUpdate?.userErrors;
    if (userErrors && userErrors.length > 0) {
      console.error('Shopify user errors:', JSON.stringify(userErrors));
      return res.status(400).json({
        success: false,
        error: userErrors.map((e) => e.message).join(', '),
      });
    }

    // Success
    const savedMetafield = data.data?.customerUpdate?.customer?.metafield;
    console.log(
      `✅ Birthdate saved for customer ${customerGid}: ${savedMetafield?.value}`
    );

    return res.json({
      success: true,
      message: 'Birthdate saved successfully',
      data: {
        customerId: customerGid,
        birthdate: savedMetafield?.value,
      },
    });
  } catch (error) {
    console.error('Server error:', error);
    return res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
});

// --- Start Server ---
app.listen(PORT, () => {
  console.log(`\n🚀 Birthdate middleware server running on port ${PORT}`);
  console.log(`   Store: ${SHOPIFY_STORE}`);
  console.log(`   Allowed origins: ${allowedOrigins.join(', ') || 'all'}`);
  console.log(`   Health check: http://localhost:${PORT}/api/health\n`);
});
