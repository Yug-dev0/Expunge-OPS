export function generateOpenApiSpec(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Expunge-OPS Privacy & Data Erasure Orchestration API',
      version: '1.0.0',
      description: 'Autonomous customer data erasure across PostgreSQL and Object Storage with LangGraph AI agents, sandbox rehearsal, human approval gate, and cryptographic proof.',
      contact: {
        name: 'Expunge-OPS Core Team',
        url: 'https://github.com/Yug-dev0/Expunge-OPS',
      },
      license: {
        name: 'MIT',
        url: 'https://github.com/Yug-dev0/Expunge-OPS/blob/main/LICENSE',
      },
    },
    servers: [
      { url: 'http://localhost:3001', description: 'Local Development Server' },
    ],
    paths: {
      '/health': {
        get: {
          summary: 'Liveness check',
          responses: { '200': { description: 'Server is alive' } },
        },
      },
      '/health/ready': {
        get: {
          summary: 'Readiness probe with subsystem diagnostics',
          responses: { '200': { description: 'Subsystems ready' }, '503': { description: 'Subsystems degraded' } },
        },
      },
      '/metrics': {
        get: {
          summary: 'Prometheus metrics scrape target',
          responses: { '200': { description: 'Prometheus text format metrics' } },
        },
      },
      '/api/customers': {
        get: {
          summary: 'List active customers and footprint summary',
          responses: { '200': { description: 'Array of customer profiles and residual counts' } },
        },
      },
      '/api/requests': {
        get: {
          summary: 'List all erasure workflows',
          responses: { '200': { description: 'List of active and historical requests' } },
        },
        post: {
          summary: 'Create and run a new erasure workflow',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['customerId'],
                  properties: {
                    customerId: { type: 'string', pattern: '^CUST-\\d{4}$' },
                    reason: { type: 'string', minLength: 8 },
                    dryRun: { type: 'boolean', default: true },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Created deletion workflow with cryptographic plan' } },
        },
      },
      '/api/requests/{id}/approve': {
        post: {
          summary: 'Authorize a deletion plan via cryptographic approval gate',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['planHash', 'customerId'],
                  properties: {
                    planHash: { type: 'string', minLength: 64, maxLength: 64 },
                    customerId: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Approval granted' } },
        },
      },
      '/api/requests/{id}/execute': {
        post: {
          summary: 'Execute a verified deletion plan',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Execution and verification completed' } },
        },
      },
    },
  };
}

export function renderDocsHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Expunge-OPS API Documentation</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
  <style>
    body { margin: 0; background: #0b0f19; font-family: sans-serif; }
    .swagger-ui .topbar { display: none; }
    .swagger-ui { filter: invert(88%) hue-rotate(180deg); }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: '/api/openapi.json',
      dom_id: '#swagger-ui',
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis],
    });
  </script>
</body>
</html>`;
}
